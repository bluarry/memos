package fileserver

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pkg/errors"
	"golang.org/x/sync/semaphore"

	"github.com/usememos/memos/core/access"
	"github.com/usememos/memos/internal/httphandler"
	"github.com/usememos/memos/provider/fnos"
)

type fnosConfiguration struct {
	mu        sync.RWMutex
	root      *url.URL
	filename  string
	library   fnosLibrary
	native    *fnosNativePhotos
	gateway   bool
	transfers *semaphore.Weighted
}

type fnosAddress struct {
	URL string `json:"url"`
	// UploadPath is the relative subdirectory used for new attachments.
	UploadPath string `json:"uploadPath,omitempty"`
	Source     string `json:"source,omitempty"`
	Mode       string `json:"mode,omitempty"`
}

// RegisterFnOSRoutes exposes fnOS configuration and photos to authorized users.
func (s *FileServerService) RegisterFnOSRoutes(mux *http.ServeMux) error {
	if fnos.Enabled() {
		return s.registerGateway(mux)
	}
	native, err := configureFnOSNativePhotos()
	if err != nil {
		return err
	}
	return s.registerFnOSRoutes(mux, native)
}

func (s *FileServerService) registerFnOSRoutes(mux *http.ServeMux, native *fnosNativePhotos) error {
	username, password := os.Getenv("MEMOS_FNOS_WEBDAV_USERNAME"), os.Getenv("MEMOS_FNOS_WEBDAV_PASSWORD")
	if (username == "") != (password == "") || strings.Contains(username, ":") {
		return errors.New("MEMOS_FNOS_WEBDAV_USERNAME and MEMOS_FNOS_WEBDAV_PASSWORD must be set")
	}
	var userID int64
	if id := os.Getenv("MEMOS_FNOS_MEMOS_USER_ID"); id != "" {
		var err error
		userID, err = strconv.ParseInt(id, 10, 32)
		if err != nil || userID <= 0 {
			return errors.New("MEMOS_FNOS_MEMOS_USER_ID must be a positive Memos user ID")
		}
	}
	config := &fnosConfiguration{
		filename:  filepath.Join(s.Profile.Data, "fnos-webdav-url"),
		native:    native,
		transfers: semaphore.NewWeighted(3),
		library: fnosLibrary{username: username, password: password, client: &http.Client{
			Timeout: fnosRequestBudget,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}},
	}
	if native != nil {
		config.filename = filepath.Join(s.Profile.Data, "fnos-photos-url")
	}
	stored, err := os.ReadFile(config.filename)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.Wrap(err, "failed to read fnOS address")
	}
	config.root, err = parseFnOSAddress(string(stored), native != nil)
	if err != nil {
		return errors.Wrap(err, "invalid saved fnOS address")
	}
	mux.Handle("GET "+fnosRoute+"/config", s.withFnOSUser(0, config.get))
	mux.Handle("PUT "+fnosRoute+"/config", s.withFnOSUser(0, config.save))
	if native != nil {
		mux.Handle("GET "+fnosRoute+"/status", s.withFnOSUser(int32(userID), config.status))
		mux.Handle("GET "+fnosRoute+"/entries", s.withFnOSUser(int32(userID), config.withTransfer(native.list)))
		mux.Handle("GET "+fnosRoute+"/search", s.withFnOSUser(int32(userID), config.withTransfer(native.search)))
		mux.Handle("GET "+fnosRoute+"/image", s.withFnOSUser(int32(userID), config.withTransfer(native.image)))
		if native.uploadDir != "" {
			mux.Handle("PUT "+fnosRoute+"/image", s.withFnOSUser(int32(userID), config.withTransfer(native.upload)))
		}
		return nil
	}
	if username == "" {
		return nil
	}
	mux.Handle("GET "+fnosRoute+"/status", s.withFnOSUser(int32(userID), config.status))
	mux.Handle("GET "+fnosRoute+"/entries", s.withFnOSUser(int32(userID), config.withLibrary((*fnosLibrary).list)))
	mux.Handle("GET "+fnosRoute+"/image", s.withFnOSUser(int32(userID), config.withLibrary((*fnosLibrary).image)))
	mux.Handle("PUT "+fnosRoute+"/image", s.withFnOSUser(int32(userID), config.withLibrary((*fnosLibrary).upload)))
	return nil
}

func (s *FileServerService) withFnOSUser(userID int32, handler httphandler.Func) http.Handler {
	return httphandler.Func(func(w http.ResponseWriter, r *http.Request) error {
		setSecurityHeaders(w)
		w.Header().Set("Cache-Control", privateAttachmentCacheControl)
		user, err := s.authenticator.AuthenticateToUser(r.Context(), r.Header.Get("Authorization"), "")
		if err != nil || !access.IsActiveUser(user) || (userID == 0 && !access.IsInstanceAdmin(user)) || (userID != 0 && user.ID != userID) {
			return fnosNotConfigured()
		}
		return handler(w, r)
	})
}

func (c *fnosConfiguration) get(w http.ResponseWriter, _ *http.Request) error {
	address := c.address(c.readRoot())
	if c.gateway {
		address.UploadPath = fnos.ReadUploadPath(filepath.Dir(c.filename))
	}
	return httphandler.JSON(w, http.StatusOK, address)
}

func (c *fnosConfiguration) status(w http.ResponseWriter, _ *http.Request) error {
	if c.readRoot() == nil {
		return fnosNotConfigured()
	}
	if c.native != nil {
		if c.native.uploadDir != "" {
			return httphandler.JSON(w, http.StatusOK, "photos-upload")
		}
		return httphandler.JSON(w, http.StatusOK, "photos")
	}
	return httphandler.JSON(w, http.StatusOK, true)
}

func (c *fnosConfiguration) save(w http.ResponseWriter, r *http.Request) error {
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(10 * time.Second))
	defer rc.SetReadDeadline(time.Time{})
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	var input struct {
		URL        *string `json:"url"`
		UploadPath *string `json:"uploadPath"`
	}
	if err != nil || json.Unmarshal(data, &input) != nil || input.URL == nil {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: "invalid fnOS address"}
	}
	if input.UploadPath != nil {
		raw := strings.TrimSpace(*input.UploadPath)
		if raw != "" && fnos.NormalizeUploadPath(raw) == "" {
			return &httphandler.Error{Code: http.StatusBadRequest, Message: "upload path must be a relative directory"}
		}
		if err := c.saveUploadPath(fnos.NormalizeUploadPath(raw)); err != nil {
			return &httphandler.Error{Code: http.StatusInternalServerError, Message: "could not save upload path", Cause: err}
		}
	}
	root, err := c.parseAddress(*input.URL)
	if err != nil {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: err.Error()}
	}
	address := c.address(root)
	if err := c.replace(root, address.URL); err != nil {
		return &httphandler.Error{Code: http.StatusInternalServerError, Message: "could not save fnOS address", Cause: err}
	}
	return httphandler.JSON(w, http.StatusOK, address)
}

// saveUploadPath writes the relative upload subdirectory atomically. An empty
// value removes it, which restores the gateway's default upload folder.
func (c *fnosConfiguration) saveUploadPath(value string) error {
	path := fnos.UploadPathPath(filepath.Dir(c.filename))
	if value == "" {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".fnos-upload-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if _, err = file.WriteString(value + "\n"); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func (c *fnosConfiguration) replace(root *url.URL, value string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	file, err := os.CreateTemp(filepath.Dir(c.filename), ".fnos-address-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.WriteString(value + "\n")
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err := os.Rename(file.Name(), c.filename); err != nil {
		return err
	}
	c.root = root
	return nil
}

func (c *fnosConfiguration) withLibrary(handle func(*fnosLibrary, http.ResponseWriter, *http.Request) error) httphandler.Func {
	return c.withTransfer(func(root *url.URL, w http.ResponseWriter, r *http.Request) error {
		library := c.library
		library.root = root
		return handle(&library, w, r)
	})
}

func (c *fnosConfiguration) withTransfer(handle func(*url.URL, http.ResponseWriter, *http.Request) error) httphandler.Func {
	return func(w http.ResponseWriter, r *http.Request) error {
		root := c.readRoot()
		if root == nil {
			return fnosNotConfigured()
		}
		if !c.transfers.TryAcquire(1) {
			return &httphandler.Error{Code: http.StatusTooManyRequests, Message: "photo directory is busy"}
		}
		defer c.transfers.Release(1)
		ctx, cancel := context.WithTimeout(r.Context(), fnosRequestBudget)
		defer cancel()
		rc := http.NewResponseController(w)
		deadline, _ := ctx.Deadline()
		_ = rc.SetReadDeadline(deadline)
		defer rc.SetReadDeadline(time.Time{})
		return handle(root, w, r.WithContext(ctx))
	}
}

func (c *fnosConfiguration) readRoot() *url.URL {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.root
}

func (c *fnosConfiguration) parseAddress(raw string) (*url.URL, error) {
	if c.gateway {
		base, err := fnos.ParseGatewayAddress(raw)
		if err != nil {
			return nil, err
		}
		if err := fnos.ValidateModeAddress(base); err != nil {
			return nil, err
		}
		return base, nil
	}
	return parseFnOSAddress(raw, c.native != nil)
}

func parseFnOSAddress(raw string, native bool) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	root, err := url.Parse(raw)
	if err != nil || root.Hostname() == "" || (root.Scheme != "https" && root.Scheme != "http") || root.User != nil ||
		root.RawQuery != "" || root.ForceQuery || root.Fragment != "" {
		return nil, errors.New("enter an HTTP(S) URL without credentials, query, or fragment")
	}
	if native {
		if root.Scheme != "https" || (root.Path != "" && root.Path != "/") {
			return nil, errors.New("enter the HTTPS address of the fnOS management interface")
		}
	} else if !validFnOSPath(strings.Trim(root.Path, "/")) {
		return nil, errors.New("enter the WebDAV URL of a photo directory")
	}
	root.Path, root.RawPath = strings.TrimRight(root.Path, "/")+"/", ""
	return root, nil
}

func (c *fnosConfiguration) address(root *url.URL) fnosAddress {
	var address fnosAddress
	if root != nil {
		address.URL = root.String()
	}
	if c.native != nil {
		address.Source = "photos"
	}
	if c.gateway {
		address.Source = "gateway"
		address.Mode = fnos.Mode()
	}
	return address
}

func fnosNotConfigured() error {
	return &httphandler.Error{Code: http.StatusNotFound, Message: "fnOS photo directory not found"}
}
