package fileserver

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"
	"golang.org/x/net/webdav"

	"github.com/usememos/memos/server/auth"
	"github.com/usememos/memos/store"
)

func TestFnOSPhotos(t *testing.T) {
	const (
		folder = "家庭 相册"
		photo  = "夏天 #1.png"
	)
	var pngData bytes.Buffer
	require.NoError(t, png.Encode(&pngData, image.NewRGBA(image.Rect(0, 0, 2, 2))))
	disk := t.TempDir()
	dir := filepath.Join(disk, "photos", folder)
	require.NoError(t, os.MkdirAll(dir, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dir, photo), pngData.Bytes(), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("not an image"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "fake.png"), []byte("<html>"), 0o600))
	dav := &webdav.Handler{FileSystem: webdav.Dir(disk), LockSystem: webdav.NewMemLS()}
	nas := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if user, password, ok := r.BasicAuth(); !ok || user != "photos" || password != "password" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		dav.ServeHTTP(w, r)
	}))
	defer nas.Close()

	svc, files, stores, cleanup := newShareAttachmentTestServices(t.Context(), t)
	defer cleanup()
	owner, err := stores.CreateUser(t.Context(), &store.User{Username: "photo-owner", Role: store.RoleUser})
	require.NoError(t, err)
	other, err := stores.CreateUser(t.Context(), &store.User{Username: "photo-admin", Role: store.RoleAdmin})
	require.NoError(t, err)
	t.Setenv("MEMOS_FNOS_WEBDAV_USERNAME", "photos")
	t.Setenv("MEMOS_FNOS_WEBDAV_PASSWORD", "password")
	t.Setenv("MEMOS_FNOS_MEMOS_USER_ID", strconv.Itoa(int(owner.ID)))
	mux := http.NewServeMux()
	require.NoError(t, files.RegisterFnOSRoutes(mux))

	request := func(method, endpoint string, query url.Values, user *store.User, body []byte) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, fnosRoute+endpoint+"?"+query.Encode(), bytes.NewReader(body))
		if user != nil {
			token, _, err := auth.GenerateAccessTokenV2(user.ID, user.Username, string(user.Role), string(user.RowStatus), user.PasswordHash, []byte(svc.Secret))
			require.NoError(t, err)
			r.Header.Set("Authorization", "Bearer "+token)
		}
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, r)
		return response
	}
	require.Equal(t, http.StatusNotFound, request(http.MethodGet, "/status", nil, nil, nil).Code)
	require.Equal(t, http.StatusNotFound, request(http.MethodGet, "/entries", nil, other, nil).Code)
	require.Equal(t, http.StatusNotFound, request(http.MethodGet, "/status", nil, owner, nil).Code)
	address, err := json.Marshal(fnosAddress{URL: nas.URL + "/photos"})
	require.NoError(t, err)
	require.Equal(t, http.StatusNotFound, request(http.MethodPut, "/config", nil, owner, address).Code)
	require.Equal(t, http.StatusBadRequest, request(http.MethodPut, "/config", nil, other, []byte(`{}`)).Code)
	require.Equal(t, http.StatusBadRequest,
		request(http.MethodPut, "/config", nil, other, []byte(`{"url":"http://user:pass@example.com/photos/"}`)).Code)
	saved := request(http.MethodPut, "/config", nil, other, address)
	require.Equal(t, http.StatusOK, saved.Code, saved.Body.String())
	require.JSONEq(t, `{"url":"`+nas.URL+`/photos/"}`, saved.Body.String())
	// A new server reloads the address from its data directory.
	mux = http.NewServeMux()
	require.NoError(t, files.RegisterFnOSRoutes(mux))
	require.JSONEq(t, saved.Body.String(), request(http.MethodGet, "/config", nil, other, nil).Body.String())
	require.Equal(t, http.StatusOK, request(http.MethodGet, "/status", nil, owner, nil).Code)

	root := request(http.MethodGet, "/entries", nil, owner, nil)
	require.Equal(t, http.StatusOK, root.Code, root.Body.String())
	var entries []fnosEntry
	require.NoError(t, json.Unmarshal(root.Body.Bytes(), &entries))
	require.Equal(t, []fnosEntry{{Name: folder, Directory: true}}, entries)
	listing := request(http.MethodGet, "/entries", url.Values{"path": {folder}}, owner, nil)
	require.Equal(t, http.StatusOK, listing.Code, listing.Body.String())
	require.NoError(t, json.Unmarshal(listing.Body.Bytes(), &entries))
	require.Equal(t, []fnosEntry{{Name: "fake.png"}, {Name: photo}}, entries)

	original := request(http.MethodGet, "/image", url.Values{"path": {folder + "/" + photo}}, owner, nil)
	require.Equal(t, http.StatusOK, original.Code, original.Body.String())
	require.Equal(t, pngData.Bytes(), original.Body.Bytes())
	require.Equal(t, privateAttachmentCacheControl, original.Header().Get("Cache-Control"))
	require.Equal(t, http.StatusUnsupportedMediaType,
		request(http.MethodGet, "/image", url.Values{"path": {folder + "/fake.png"}}, owner, nil).Code)
	require.Equal(t, http.StatusBadRequest, request(http.MethodGet, "/image", url.Values{"path": {"../outside.png"}}, owner, nil).Code)

	upload := url.Values{"name": {photo}, "path": {folder}}
	for range 2 {
		response := request(http.MethodPut, "/image", upload, owner, pngData.Bytes())
		require.Equal(t, http.StatusNoContent, response.Code, response.Body.String())
	}
	photos, err := filepath.Glob(filepath.Join(dir, "夏天 #1_*.png"))
	require.NoError(t, err)
	require.Len(t, photos, 1)
	stored, err := os.ReadFile(photos[0])
	require.NoError(t, err)
	require.Equal(t, pngData.Bytes(), stored)
	staged, err := filepath.Glob(filepath.Join(dir, ".memos-upload-*.part"))
	require.NoError(t, err)
	require.Empty(t, staged)

	require.Equal(t, http.StatusOK, request(http.MethodPut, "/config", nil, other, []byte(`{"url":""}`)).Code)
	require.Equal(t, http.StatusNotFound, request(http.MethodGet, "/status", nil, owner, nil).Code)
}
