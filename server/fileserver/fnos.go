package fileserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/pkg/errors"

	"github.com/usememos/memos/internal/httphandler"
	"github.com/usememos/memos/internal/random"
)

const (
	fnosRoute         = "/file/fnos"
	fnosImageLimit    = 32 << 20
	fnosListingLimit  = 4 << 20
	fnosRequestBudget = 2 * time.Minute
)

type fnosLibrary struct {
	root     *url.URL
	username string
	password string
	client   *http.Client
}

type fnosEntry struct {
	Name      string `json:"name"`
	Directory bool   `json:"directory"`
	PhotoID   string `json:"photoId,omitempty"`
}

type fnosMultiStatus struct {
	XMLName   xml.Name `xml:"DAV: multistatus"`
	Responses []struct {
		Href       string `xml:"DAV: href"`
		Properties []struct {
			Status   string `xml:"DAV: status"`
			Resource *struct {
				Collection *struct{} `xml:"DAV: collection"`
			} `xml:"DAV: prop>resourcetype"`
		} `xml:"DAV: propstat"`
	} `xml:"DAV: response"`
}

func (n *fnosLibrary) list(w http.ResponseWriter, r *http.Request) error {
	dir := r.URL.Query().Get("path")
	if dir != "" && !validFnOSPath(dir) {
		return invalidFnOSPath()
	}
	target := n.target(dir, true)
	body := strings.NewReader(`<propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>`)
	response, err := n.request(r.Context(), "PROPFIND", target, body, map[string]string{"Depth": "1", "Content-Type": "application/xml"})
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return &httphandler.Error{Code: http.StatusNotFound, Message: "photo directory not found"}
	}
	if response.StatusCode != http.StatusMultiStatus {
		return fnosUnavailable()
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, fnosListingLimit+1))
	var listing fnosMultiStatus
	if err != nil || len(data) > fnosListingLimit || xml.Unmarshal(data, &listing) != nil {
		return fnosUnavailable()
	}
	entries := make([]fnosEntry, 0, len(listing.Responses))
	seen := make(map[string]bool)
	for _, item := range listing.Responses {
		href, err := url.Parse(item.Href)
		if err != nil || (href.Host != "" && !strings.EqualFold(href.Host, target.Host)) {
			continue
		}
		name, ok := strings.CutPrefix(strings.TrimSuffix(target.ResolveReference(href).Path, "/"), target.Path)
		if !ok || !validFnOSPath(name) || strings.Contains(name, "/") || strings.HasPrefix(name, ".") || seen[name] {
			continue
		}
		for _, props := range item.Properties {
			status := strings.Fields(props.Status)
			if len(status) < 2 || status[1] != "200" || props.Resource == nil {
				continue
			}
			isDir := props.Resource.Collection != nil
			if isDir || fnosImageType(name) != "" {
				entries = append(entries, fnosEntry{Name: name, Directory: isDir})
				seen[name] = true
			}
			break
		}
	}
	slices.SortFunc(entries, func(left, right fnosEntry) int {
		if left.Directory != right.Directory {
			if left.Directory {
				return -1
			}
			return 1
		}
		return strings.Compare(left.Name, right.Name)
	})
	return httphandler.JSON(w, http.StatusOK, entries)
}

func (n *fnosLibrary) image(w http.ResponseWriter, r *http.Request) error {
	name := r.URL.Query().Get("path")
	contentType := fnosImageType(name)
	if !validFnOSPath(name) || contentType == "" {
		return invalidFnOSPath()
	}
	data, err := n.readImage(r.Context(), n.target(name, false))
	if err != nil {
		return err
	}
	if http.DetectContentType(data) != contentType {
		return invalidFnOSImage()
	}
	return httphandler.Blob(w, http.StatusOK, contentType, data)
}

func (n *fnosLibrary) upload(w http.ResponseWriter, r *http.Request) error {
	dir := r.URL.Query().Get("path")
	if dir != "" && !validFnOSPath(dir) {
		return invalidFnOSPath()
	}
	name := r.URL.Query().Get("name")
	contentType := fnosImageType(name)
	if !validFnOSPath(name) || strings.Contains(name, "/") || strings.HasPrefix(name, ".") || len(name) > 220 || contentType == "" {
		return invalidFnOSImage()
	}
	data, err := readFnOSUpload(w, r)
	if err != nil {
		return err
	}
	if http.DetectContentType(data) != contentType {
		return invalidFnOSImage()
	}
	name, digest := fnosUploadName(name, data)
	target := n.target(path.Join(dir, name), false)
	staged := n.target(path.Join(dir, ".memos-upload-"+random.UUID()+".part"), false)
	var moved bool
	defer func() {
		if moved {
			return
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		if response, err := n.request(ctx, http.MethodDelete, staged, nil, nil); err == nil {
			response.Body.Close()
		}
	}()
	response, err := n.request(r.Context(), http.MethodPut, staged, bytes.NewReader(data), map[string]string{
		"Content-Type": contentType, "If-None-Match": "*",
	})
	if err != nil {
		return err
	}
	response.Body.Close()
	if response.StatusCode != http.StatusCreated && response.StatusCode != http.StatusNoContent && response.StatusCode != http.StatusOK {
		return fnosUnavailable()
	}
	response, err = n.request(r.Context(), "MOVE", staged, nil, map[string]string{"Destination": target.String(), "Overwrite": "F"})
	if err != nil {
		return err
	}
	response.Body.Close()
	if response.StatusCode == http.StatusPreconditionFailed {
		// A retry after a lost reply uses the same name and must never overwrite a file.
		existing, err := n.readImage(r.Context(), target)
		if err != nil || sha256.Sum256(existing) != digest {
			return fnosUploadConflict()
		}
	} else if response.StatusCode == http.StatusCreated || response.StatusCode == http.StatusNoContent {
		moved = true
	} else {
		return fnosUnavailable()
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func readFnOSUpload(w http.ResponseWriter, r *http.Request) ([]byte, error) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, fnosImageLimit))
	if err == nil {
		return data, nil
	}
	var limitError *http.MaxBytesError
	if errors.As(err, &limitError) {
		return nil, fnosImageTooLarge()
	}
	return nil, &httphandler.Error{Code: http.StatusBadRequest, Message: "could not read the image"}
}

func fnosUploadName(name string, data []byte) (string, [sha256.Size]byte) {
	digest := sha256.Sum256(data)
	ext := path.Ext(name)
	return strings.TrimSuffix(name, ext) + "_" + hex.EncodeToString(digest[:12]) + ext, digest
}

func fnosUploadConflict() error {
	return &httphandler.Error{Code: http.StatusConflict, Message: "a different image already exists at the upload destination"}
}

func (n *fnosLibrary) target(name string, directory bool) *url.URL {
	target := *n.root
	target.Path += name
	if directory && name != "" {
		target.Path += "/"
	}
	return &target
}

func (n *fnosLibrary) request(ctx context.Context, method string, target *url.URL, body io.Reader, headers map[string]string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, target.String(), body)
	if err != nil {
		return nil, fnosUnavailable()
	}
	req.SetBasicAuth(n.username, n.password)
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	response, err := n.client.Do(req)
	if err != nil {
		return nil, fnosUnavailable()
	}
	return response, nil
}

func (n *fnosLibrary) readImage(ctx context.Context, target *url.URL) ([]byte, error) {
	response, err := n.request(ctx, http.MethodGet, target, nil, nil)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return nil, &httphandler.Error{Code: http.StatusNotFound, Message: "photo not found"}
	}
	if response.StatusCode != http.StatusOK {
		return nil, fnosUnavailable()
	}
	if response.ContentLength > fnosImageLimit {
		return nil, fnosImageTooLarge()
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, fnosImageLimit+1))
	if err != nil {
		return nil, fnosUnavailable()
	}
	if len(data) > fnosImageLimit {
		return nil, fnosImageTooLarge()
	}
	return data, nil
}

func validFnOSPath(name string) bool {
	return name != "." && fs.ValidPath(name) && !strings.ContainsRune(name, '\\') && strings.IndexFunc(name, unicode.IsControl) < 0
}

func fnosImageType(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	default:
		return ""
	}
}

func fnosUnavailable() error {
	return &httphandler.Error{Code: http.StatusFailedDependency, Message: "could not access the fnOS photo directory"}
}

func invalidFnOSPath() error {
	return &httphandler.Error{Code: http.StatusBadRequest, Message: "invalid photo path"}
}

func invalidFnOSImage() error {
	return &httphandler.Error{Code: http.StatusUnsupportedMediaType, Message: "expected a JPEG, PNG, GIF, or WebP image"}
}

func fnosImageTooLarge() error {
	return &httphandler.Error{Code: http.StatusRequestEntityTooLarge, Message: "photo exceeds 32 MiB"}
}
