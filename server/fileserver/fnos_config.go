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
)

type fnosConfiguration struct {
	mu        sync.RWMutex
	root      *url.URL
	filename  string
	library   fnosLibrary
	transfers *semaphore.Weighted
}

type fnosAddress struct {
	URL string `json:"url"`
}

// RegisterFnOSRoutes exposes fnOS configuration and photos to authorized users.
func (s *FileServerService) RegisterFnOSRoutes(mux *http.ServeMux) error {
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
		transfers: semaphore.NewWeighted(3),
		library: fnosLibrary{username: username, password: password, client: &http.Client{
			Timeout: fnosRequestBudget,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}},
	}
	stored, err := os.ReadFile(config.filename)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.Wrap(err, "failed to read fnOS WebDAV address")
	}
	config.root, err = parseFnOSAddress(string(stored))
	if err != nil {
		return errors.Wrap(err, "invalid saved fnOS WebDAV address")
	}
	mux.Handle("GET "+fnosRoute+"/config", s.withFnOSUser(0, config.get))
	mux.Handle("PUT "+fnosRoute+"/config", s.withFnOSUser(0, config.save))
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
	return httphandler.JSON(w, http.StatusOK, fnosAddress{URL: fnosAddressString(c.readRoot())})
}

func (c *fnosConfiguration) status(w http.ResponseWriter, _ *http.Request) error {
	if c.readRoot() == nil {
		return fnosNotConfigured()
	}
	return httphandler.JSON(w, http.StatusOK, true)
}

func (c *fnosConfiguration) save(w http.ResponseWriter, r *http.Request) error {
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(10 * time.Second))
	defer rc.SetReadDeadline(time.Time{})
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	var input struct {
		URL *string `json:"url"`
	}
	if err != nil || json.Unmarshal(data, &input) != nil || input.URL == nil {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: "invalid fnOS WebDAV address"}
	}
	root, err := parseFnOSAddress(*input.URL)
	if err != nil {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: err.Error()}
	}
	address := fnosAddress{URL: fnosAddressString(root)}
	if err := c.replace(root, address.URL); err != nil {
		return &httphandler.Error{Code: http.StatusInternalServerError, Message: "could not save fnOS WebDAV address", Cause: err}
	}
	return httphandler.JSON(w, http.StatusOK, address)
}

func (c *fnosConfiguration) replace(root *url.URL, value string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	file, err := os.CreateTemp(filepath.Dir(c.filename), ".fnos-webdav-*")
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
	return func(w http.ResponseWriter, r *http.Request) error {
		library := c.library
		library.root = c.readRoot()
		if library.root == nil {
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
		return handle(&library, w, r.WithContext(ctx))
	}
}

func (c *fnosConfiguration) readRoot() *url.URL {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.root
}

func parseFnOSAddress(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	root, err := url.Parse(raw)
	if err != nil || root.Hostname() == "" || (root.Scheme != "https" && root.Scheme != "http") || root.User != nil ||
		root.RawQuery != "" || root.ForceQuery || root.Fragment != "" || !validFnOSPath(strings.Trim(root.Path, "/")) {
		return nil, errors.New("enter an HTTP(S) WebDAV URL for a photo directory without credentials")
	}
	root.Path, root.RawPath = strings.TrimRight(root.Path, "/")+"/", ""
	return root, nil
}

func fnosAddressString(root *url.URL) string {
	if root == nil {
		return ""
	}
	return root.String()
}

func fnosNotConfigured() error {
	return &httphandler.Error{Code: http.StatusNotFound, Message: "fnOS photo directory not found"}
}
