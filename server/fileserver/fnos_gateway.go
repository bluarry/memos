package fileserver

import (
	"context"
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
	for _, route := range []string{"GET status", "GET capabilities", "GET albums", "GET album-photos", "GET catalog", "POST catalog", "GET directories", "GET photos", "GET preview", "POST resolve", "POST bindings", "DELETE bindings/current"} {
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

func gatewayError(code int) error {
	switch code {
	case 400, 403, 404, 409, 413, 415, 416, 429:
	default:
		code = 503
	}
	return &httphandler.Error{Code: code, Message: "fnOS resource unavailable"}
}

func (s *FileServerService) serveFnOSObject(w http.ResponseWriter, r *http.Request, a *store.Attachment) error {
	setSecurityHeaders(w)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-FnOS-Storage", "1")
	user, err := s.getCurrentUser(r.Context(), r)
	if err != nil || !access.IsActiveUser(user) {
		return fnosNotConfigured()
	}
	q := url.Values{"ref": {a.Reference}}
	if r.URL.Query().Get("thumbnail") == "true" && strings.HasPrefix(a.Type, "image/") {
		q.Set("thumbnail", "true")
	}
	if r.URL.Query().Get("motion") == "true" {
		return fnosNotConfigured()
	}
	resp, err := fnos.Request(r.Context(), s.Profile.Data, fnos.Subject(user.ID, user.CreatedTs), r.Method, "content", q, nil, r.Header)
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
