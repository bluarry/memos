package fileserver

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/pkg/errors"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"

	"github.com/usememos/memos/core/access"
	"github.com/usememos/memos/internal/httphandler"
	apipb "github.com/usememos/memos/proto/gen/api"
	storepb "github.com/usememos/memos/proto/gen/store"
	"github.com/usememos/memos/provider/fnos"
	"github.com/usememos/memos/server/auth"
	"github.com/usememos/memos/store"
)

// FnOSPhotoRegistrar applies the same quota and metadata checks as the attachment service.
type FnOSPhotoRegistrar interface {
	ReferenceFnOSPhoto(context.Context, url.Values) (*apipb.Attachment, error)
}

func (s *FileServerService) registerGateway(mux *http.ServeMux) error {
	if err := fnos.ValidateConfiguration(); err != nil {
		return err
	}
	cfg := &fnosConfiguration{gateway: true, filename: fnos.AddressPath(s.Profile.Data)}
	raw, err := os.ReadFile(cfg.filename)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	cfg.root, err = fnos.ParseGatewayAddress(string(raw))
	if err != nil {
		return err
	}
	mux.Handle("GET "+fnosRoute+"/config", s.withFnOSUser(0, cfg.get))
	mux.Handle("PUT "+fnosRoute+"/config", s.withFnOSUser(0, cfg.save))
	for _, route := range []string{"GET status", "GET capabilities", "GET albums", "GET album-photos", "GET library", "GET catalog", "POST catalog", "GET directories", "GET photos", "GET preview", "POST resolve", "POST bindings", "DELETE bindings/current", "POST direct"} {
		method, path, _ := strings.Cut(route, " ")
		mux.Handle(method+" "+fnosRoute+"/"+path, httphandler.Func(func(w http.ResponseWriter, r *http.Request) error {
			setSecurityHeaders(w)
			w.Header().Set("Cache-Control", "private, no-store")
			user, err := s.authenticator.AuthenticateToUser(r.Context(), r.Header.Get("Authorization"), "")
			if err != nil || !access.IsActiveUser(user) {
				return fnosNotConfigured()
			}
			if path == "status" {
				return httphandler.JSON(w, 200, "gateway")
			}
			if cfg.readRoot() == nil {
				return &httphandler.Error{Code: 503, Message: "fnOS gateway address is not saved; open Settings → Storage → fnOS NAS and save the gateway URL first"}
			}
			ctx := auth.SetUserInContext(r.Context(), user, "")
			q := r.URL.Query()
			if path == "resolve" {
				if s.FnOSPhotos == nil {
					return fnosNotConfigured()
				}
				photo, err := s.FnOSPhotos.ReferenceFnOSPhoto(ctx, q)
				if err != nil {
					code := http.StatusNotFound
					switch status.Code(err) {
					case codes.Unavailable:
						code = 503
					case codes.ResourceExhausted:
						code = 429
					case codes.PermissionDenied:
						code = 403
					}
					return &httphandler.Error{Code: code, Message: "unable to reference fnOS photo", Cause: err}
				}
				data, err := protojson.Marshal(photo)
				if err != nil {
					return err
				}
				return httphandler.Blob(w, 200, "application/json", data)
			}
			var body io.Reader
			if path == "bindings" {
				body = http.MaxBytesReader(w, r.Body, 512)
			}
			if path == "direct" {
				return s.fnOSDirectLink(w, r, ctx, user, cfg)
			}
			resp, err := fnos.Request(ctx, s.Profile.Data, fnos.Subject(user.ID, user.CreatedTs), method, path, q, body, nil)
			if err != nil {
				return &httphandler.Error{Code: 503, Message: "fnOS gateway unavailable", Cause: err}
			}
			defer resp.Body.Close()
			if resp.StatusCode != 200 {
				return gatewayError(resp.StatusCode)
			}
			typ := "application/json"
			if path == "preview" {
				typ = "image/jpeg"
			}
			w.Header().Set("Content-Type", typ)
			_, err = io.Copy(w, io.LimitReader(resp.Body, 4<<20))
			return err
		}))
	}
	return nil
}

// fnOSDirectLink turns a picker selection into a browser-usable gateway URL.
// The memo stores an external image instead of an attachment, so the caller
// asks the gateway for a signed link rather than proxying the bytes here.
func (s *FileServerService) fnOSDirectLink(w http.ResponseWriter, r *http.Request, ctx context.Context, user *store.User, cfg *fnosConfiguration) error {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
	if err != nil {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: "invalid direct link request"}
	}
	var input struct {
		Ref        string `json:"ref"`
		Object     string `json:"object"`
		Attachment string `json:"attachment"`
		Size       string `json:"size"`
		TTL        int    `json:"ttl"`
		Durable    bool   `json:"durable"`
	}
	if json.Unmarshal(raw, &input) != nil {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: "invalid direct link request"}
	}
	// An uploaded file is addressed by its Memos attachment: the gateway learns
	// the opaque object reference and serves the file directly. Picker
	// selections keep using their own reference.
	forward := map[string]any{"size": input.Size, "ttl": input.TTL, "durable": input.Durable}
	switch {
	case input.Attachment != "":
		uid := strings.TrimPrefix(input.Attachment, "attachments/")
		attachment, err := s.Store.GetAttachment(ctx, &store.FindAttachment{UID: &uid})
		if err != nil || attachment == nil || attachment.CreatorID != user.ID ||
			attachment.StorageType != storepb.AttachmentStorageType_FNOS || attachment.Reference == "" {
			return &httphandler.Error{Code: http.StatusNotFound, Message: "fnOS attachment not found"}
		}
		forward["object"] = attachment.Reference
	case input.Object != "":
		forward["object"] = input.Object
	case input.Ref != "":
		forward["ref"] = input.Ref
	default:
		return &httphandler.Error{Code: http.StatusBadRequest, Message: "invalid direct link request"}
	}
	body, err := json.Marshal(forward)
	if err != nil {
		return &httphandler.Error{Code: http.StatusInternalServerError, Message: "could not build direct link request", Cause: err}
	}
	resp, err := fnos.Request(ctx, s.Profile.Data, fnos.Subject(user.ID, user.CreatedTs), "POST", "direct", nil, bytes.NewReader(body), nil)
	if err != nil {
		return &httphandler.Error{Code: 503, Message: "fnOS gateway unavailable", Cause: err}
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return gatewayError(resp.StatusCode)
	}
	var link struct {
		URL       string `json:"url"`
		ExpiresAt int64  `json:"expiresAt"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&link); err != nil || !strings.HasPrefix(link.URL, "/d/") {
		return &httphandler.Error{Code: 503, Message: "fnOS gateway returned no direct link"}
	}
	base, err := fnosDirectBase(cfg)
	if err != nil {
		return &httphandler.Error{Code: 503, Message: "fnOS direct link base is not configured", Cause: err}
	}
	return httphandler.JSON(w, http.StatusOK, map[string]any{"url": base + link.URL, "path": link.URL, "expiresAt": link.ExpiresAt})
}

// fnosDirectBase is the browser-facing origin for direct links: the explicit
// override first, then the gateway address this instance already saved.
func fnosDirectBase(cfg *fnosConfiguration) (string, error) {
	if raw := strings.TrimSpace(os.Getenv("MEMOS_FNOS_DIRECT_BASE")); raw != "" {
		base, err := url.Parse(raw)
		if err != nil || base.Hostname() == "" || (base.Scheme != "http" && base.Scheme != "https") ||
			base.User != nil || base.Path != "" || base.RawQuery != "" || base.Fragment != "" {
			return "", errors.New("MEMOS_FNOS_DIRECT_BASE must be an HTTP(S) origin without a path")
		}
		return strings.TrimRight(base.String(), "/"), nil
	}
	root := cfg.readRoot()
	if root == nil {
		return "", errors.New("fnOS gateway address is not saved")
	}
	return strings.TrimRight(root.String(), "/"), nil
}

func gatewayError(code int) error {
	switch code {
	case 400, 403, 404, 409, 413, 415, 416, 429:
	default:
		code = 503
	}
	return &httphandler.Error{Code: code, Message: "fnOS resource unavailable"}
}

// serveFnOSObject streams one stored reference after the attachment permission check.
func (s *FileServerService) serveFnOSObject(w http.ResponseWriter, r *http.Request, a *store.Attachment, useCreator bool) error {
	setSecurityHeaders(w)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-FnOS-Storage", "1")
	ctx := r.Context()
	viewer, err := s.getCurrentUser(ctx, r)
	if err != nil || !access.IsActiveUser(viewer) {
		return fnosNotConfigured()
	}
	q := url.Values{"ref": {a.Reference}}
	if r.URL.Query().Get("thumbnail") == "true" && strings.HasPrefix(a.Type, "image/") {
		q.Set("thumbnail", "true")
	}
	if r.URL.Query().Get("motion") == "true" {
		return fnosNotConfigured()
	}
	// Publishing an attachment shares that object, not the creator's NAS
	// library. The gateway still rechecks the creator's access to the source.
	source := viewer
	if useCreator && viewer.ID != a.CreatorID {
		source, err = s.Store.GetUser(ctx, &store.FindUser{ID: &a.CreatorID})
		if err != nil {
			return &httphandler.Error{Code: 500, Message: "fnOS resource unavailable", Cause: err}
		}
		if !access.IsActiveUser(source) {
			return gatewayError(http.StatusNotFound)
		}
	}
	resp, err := fnos.Request(ctx, s.Profile.Data, fnos.Subject(source.ID, source.CreatedTs), r.Method, "content", q, nil, r.Header)
	if err != nil {
		return &httphandler.Error{Code: 503, Message: "fnOS resource unavailable", Cause: err}
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 && resp.StatusCode != 206 {
		return gatewayError(resp.StatusCode)
	}
	typ := sanitizeContentType(a.Type)
	if q.Get("thumbnail") != "" && resp.Header.Get("Content-Type") == "image/jpeg" {
		typ = "image/jpeg"
	}
	setMediaHeaders(w, typ, a.Type)
	w.Header().Set("Content-Type", typ)
	if !strings.HasPrefix(typ, "image/") && !isMediaType(typ) && typ != "application/pdf" || typ == "image/svg+xml" {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": a.Filename}))
	}
	for _, key := range []string{"Accept-Ranges", "Content-Range", "Content-Length"} {
		if v := resp.Header.Get(key); v != "" {
			w.Header().Set(key, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, err = io.Copy(w, resp.Body)
	return err
}
