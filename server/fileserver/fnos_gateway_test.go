package fileserver

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	apipb "github.com/usememos/memos/proto/gen/api"
	storepb "github.com/usememos/memos/proto/gen/store"
	"github.com/usememos/memos/provider/fnos"
	"github.com/usememos/memos/server/auth"
	"github.com/usememos/memos/store"
)

// selectFnOSStorage makes the gateway the default attachment storage. The
// gateway itself is enabled by its environment credentials; routing follows the
// storage registry, so a test must choose this storage explicitly.
func selectFnOSStorage(t *testing.T, stores *store.Store) {
	t.Helper()
	_, err := stores.UpsertInstanceSetting(context.Background(), &storepb.InstanceSetting{
		Key: storepb.InstanceSettingKey_STORAGE,
		Value: &storepb.InstanceSetting_StorageSetting{StorageSetting: &storepb.InstanceStorageSetting{
			FilepathTemplate: "assets/{timestamp}_{uuid}_{filename}",
			Storages:         []*storepb.Storage{{Id: "fnos", Name: "fnOS NAS", Type: storepb.StorageType_STORAGE_TYPE_FNOS}},
			DefaultStorageId: "fnos",
		}},
	})
	require.NoError(t, err)
}
func TestFnOSGatewayAttachmentLifecycle(t *testing.T) {
	svc, fs, stores, cleanup := newShareAttachmentTestServices(t.Context(), t)
	defer cleanup()
	defer svc.CloseUploads()
	fs.FnOSPhotos = svc
	owner, err := stores.CreateUser(t.Context(), &store.User{Username: "nasadmin", Role: store.RoleAdmin})
	require.NoError(t, err)
	selectFnOSStorage(t, stores)
	ctx := auth.SetUserInContext(t.Context(), owner, "")
	tlsDir := t.TempDir()
	t.Setenv("MEMOS_FNOS_GATEWAY_TLS", tlsDir)
	clientPub, clientKey, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)
	cert := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth}}
	der, err := x509.CreateCertificate(rand.Reader, cert, cert, clientPub, clientKey)
	require.NoError(t, err)
	key, err := x509.MarshalPKCS8PrivateKey(clientKey)
	require.NoError(t, err)
	write := func(name, kind string, b []byte) []byte {
		data := pem.EncodeToMemory(&pem.Block{Type: kind, Bytes: b})
		require.NoError(t, os.WriteFile(filepath.Join(tlsDir, name), data, 0600))
		return data
	}
	pool := x509.NewCertPool()
	require.True(t, pool.AppendCertsFromPEM(write("client.crt", "CERTIFICATE", der)))
	write("client.key", "PRIVATE KEY", key)
	ref := strings.Repeat("a", 64)
	var uploads atomic.Int32
	var revoked atomic.Bool
	gateway := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-App-Subject") != fnos.Subject(owner.ID, owner.CreatedTs) || revoked.Load() {
			w.WriteHeader(403)
			return
		}
		switch r.URL.Path {
		case "/v1/transfers":
			if r.Method == "PATCH" {
				data, _ := io.ReadAll(r.Body)
				offset := len(data)
				if r.URL.Query().Get("offset") == "3" {
					offset += 3
				}
				_ = json.NewEncoder(w).Encode(map[string]int{"offset": offset})
				return
			}
			_, _ = w.Write([]byte(`{"offset":0}`))
		case "/v1/uploads":
			b, err := io.ReadAll(r.Body)
			if err != nil || string(b) != "abcdef" || r.Header.Get("Idempotency-Key") == "" {
				w.WriteHeader(400)
				return
			}
			uploads.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{"objectRef": ref, "size": 6})
		case "/v1/resolve":
			_ = json.NewEncoder(w).Encode(map[string]any{"objectRef": ref, "size": 6, "name": "existing.png", "type": "image/png"})
		case "/v1/content":
			if r.URL.Query().Get("ref") != ref {
				w.WriteHeader(404)
				return
			}
			http.ServeContent(w, r, "a.txt", time.Time{}, strings.NewReader("abcdef"))
		default:
			w.WriteHeader(404)
		}
	}))
	gateway.TLS = &tls.Config{ClientAuth: tls.RequireAndVerifyClientCert, ClientCAs: pool, MinVersion: tls.VersionTLS13}
	gateway.StartTLS()
	defer gateway.Close()
	write("server-ca.crt", "CERTIFICATE", gateway.Certificate().Raw)
	mux := http.NewServeMux()
	fs.RegisterRoutes(mux, http.NotFoundHandler())
	require.NoError(t, fs.RegisterFnOSRoutes(mux))
	token, _, err := auth.GenerateAccessTokenV2(owner.ID, owner.Username, string(owner.Role), string(owner.RowStatus), owner.PasswordHash, []byte(svc.Secret))
	require.NoError(t, err)
	send := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		r.Header.Set("Authorization", "Bearer "+token)
		if method == "GET" {
			r.Header.Set("Range", "bytes=1-3")
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	require.Equal(t, 200, send("PUT", "/file/fnos/config", `{"url":"`+gateway.URL+`"}`).Code)
	start, err := svc.UploadAttachment(ctx, &apipb.UploadAttachmentRequest{Upload: &apipb.UploadAttachmentRequest_Spec{Spec: &apipb.UploadAttachmentSpec{Attachment: &apipb.Attachment{Filename: "a.txt"}, TotalSize: 6}}, Data: []byte("abc")})
	require.NoError(t, err)
	entries, err := os.ReadDir(fs.Profile.Data)
	require.NoError(t, err)
	require.Len(t, entries, 1)
	require.Equal(t, "fnos-gateway-url", entries[0].Name())
	finish := &apipb.UploadAttachmentRequest{Upload: &apipb.UploadAttachmentRequest_UploadId{UploadId: start.UploadId}, Data: []byte("def"), WriteOffset: 3, FinishWrite: true}
	result, err := svc.UploadAttachment(ctx, finish)
	require.NoError(t, err)
	_, err = svc.UploadAttachment(ctx, finish)
	require.NoError(t, err)
	uid := strings.TrimPrefix(result.Attachment.Name, "attachments/")
	stored, err := stores.GetAttachment(ctx, &store.FindAttachment{UID: &uid, GetBlob: true})
	require.NoError(t, err)
	require.Equal(t, storepb.AttachmentStorageType_FNOS, stored.StorageType)
	require.Empty(t, stored.Blob)
	require.Equal(t, ref, stored.Reference)
	got := send("GET", "/file/attachments/"+uid, "")
	require.Equal(t, 206, got.Code)
	require.Equal(t, "bcd", got.Body.String())
	require.Contains(t, got.Header().Get("Cache-Control"), "no-store")
	resolved := send("POST", "/file/fnos/resolve?dir=d&name=a.png&ref=1", "")
	require.Equal(t, 200, resolved.Code)
	require.NotContains(t, resolved.Body.String(), ref)
	require.Contains(t, resolved.Body.String(), "existing.png")
	require.EqualValues(t, 1, uploads.Load())
	revoked.Store(true)
	require.Equal(t, 403, send("GET", "/file/attachments/"+uid, "").Code)
	_, err = svc.CreateAttachment(ctx, &apipb.CreateAttachmentRequest{Attachment: &apipb.Attachment{Filename: "denied.txt", Content: []byte("abcdef")}})
	require.Error(t, err)
	require.NoError(t, stores.DeleteAttachment(ctx, &store.DeleteAttachment{ID: stored.ID}))
}

func TestFnOSGatewayHTTPModeLifecycle(t *testing.T) {
	svc, fs, stores, cleanup := newShareAttachmentTestServices(t.Context(), t)
	defer cleanup()
	defer svc.CloseUploads()
	fs.FnOSPhotos = svc
	selectFnOSStorage(t, stores)
	owner, err := stores.CreateUser(t.Context(), &store.User{Username: "nashttp", Role: store.RoleAdmin})
	require.NoError(t, err)
	ctx := auth.SetUserInContext(t.Context(), owner, "")

	httpKey := strings.Repeat("ab", 32)
	t.Setenv("MEMOS_FNOS_GATEWAY_TLS", "")
	t.Setenv("MEMOS_FNOS_GATEWAY_HTTP_KEY", httpKey)

	ref := strings.Repeat("b", 64)
	var revoked atomic.Bool
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+httpKey ||
			r.Header.Get("X-App-Subject") != fnos.Subject(owner.ID, owner.CreatedTs) ||
			revoked.Load() {
			w.WriteHeader(403)
			return
		}
		switch r.URL.Path {
		case "/v1/transfers":
			if r.Method == "PATCH" {
				data, _ := io.ReadAll(r.Body)
				offset := len(data)
				if r.URL.Query().Get("offset") == "3" {
					offset += 3
				}
				_ = json.NewEncoder(w).Encode(map[string]int{"offset": offset})
				return
			}
			_, _ = w.Write([]byte(`{"offset":0}`))
		case "/v1/uploads":
			b, err := io.ReadAll(r.Body)
			if err != nil || string(b) != "abcdef" || r.Header.Get("Idempotency-Key") == "" {
				w.WriteHeader(400)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"objectRef": ref, "size": 6})
		case "/v1/resolve":
			_ = json.NewEncoder(w).Encode(map[string]any{"objectRef": ref, "size": 6, "name": "existing.png", "type": "image/png"})
		case "/v1/content":
			http.ServeContent(w, r, "a.txt", time.Time{}, strings.NewReader("abcdef"))
		default:
			w.WriteHeader(404)
		}
	}))
	defer gateway.Close()

	mux := http.NewServeMux()
	fs.RegisterRoutes(mux, http.NotFoundHandler())
	require.NoError(t, fs.RegisterFnOSRoutes(mux))
	token, _, err := auth.GenerateAccessTokenV2(owner.ID, owner.Username, string(owner.Role), string(owner.RowStatus), owner.PasswordHash, []byte(svc.Secret))
	require.NoError(t, err)
	send := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		r.Header.Set("Authorization", "Bearer "+token)
		if method == "GET" {
			r.Header.Set("Range", "bytes=1-3")
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}

	// Reject mismatched scheme and verify mode metadata in config.
	require.Equal(t, 400, send("PUT", "/file/fnos/config", `{"url":"https://192.168.1.20:18543/"}`).Code)
	require.Equal(t, 200, send("PUT", "/file/fnos/config", `{"url":"`+gateway.URL+`"}`).Code)
	cfgResp := send("GET", "/file/fnos/config", "")
	require.Equal(t, 200, cfgResp.Code)
	require.Contains(t, cfgResp.Body.String(), `"mode":"http"`)

	// Reject overlong filename upfront before allocating a chunked transfer.
	_, err = svc.UploadAttachment(ctx, &apipb.UploadAttachmentRequest{
		Upload: &apipb.UploadAttachmentRequest_Spec{
			Spec: &apipb.UploadAttachmentSpec{
				Attachment: &apipb.Attachment{Filename: strings.Repeat("a", fnos.MaxFilenameBytes+1) + ".txt"},
				TotalSize:  6,
			},
		},
		Data: []byte("abc"),
	})
	require.Error(t, err)

	start, err := svc.UploadAttachment(ctx, &apipb.UploadAttachmentRequest{
		Upload: &apipb.UploadAttachmentRequest_Spec{Spec: &apipb.UploadAttachmentSpec{Attachment: &apipb.Attachment{Filename: "a.txt"}, TotalSize: 6}},
		Data:   []byte("abc"),
	})
	require.NoError(t, err)
	finish := &apipb.UploadAttachmentRequest{Upload: &apipb.UploadAttachmentRequest_UploadId{UploadId: start.UploadId}, Data: []byte("def"), WriteOffset: 3, FinishWrite: true}
	result, err := svc.UploadAttachment(ctx, finish)
	require.NoError(t, err)
	uid := strings.TrimPrefix(result.Attachment.Name, "attachments/")
	got := send("GET", "/file/attachments/"+uid, "")
	require.Equal(t, 206, got.Code)
	require.Equal(t, "bcd", got.Body.String())

	revoked.Store(true)
	require.Equal(t, 403, send("GET", "/file/attachments/"+uid, "").Code)
}

func TestFnOSPublishedAttachmentUsesCreatorBinding(t *testing.T) {
	ctx := t.Context()
	svc, fs, stores, cleanup := newShareAttachmentTestServices(ctx, t)
	defer cleanup()
	creator, err := stores.CreateUser(ctx, &store.User{Username: "fnos-attachment-creator", Role: store.RoleAdmin})
	require.NoError(t, err)
	author, err := stores.CreateUser(ctx, &store.User{Username: "fnos-memo-author", Role: store.RoleUser})
	require.NoError(t, err)
	viewer, err := stores.CreateUser(ctx, &store.User{Username: "fnos-memo-viewer", Role: store.RoleUser})
	require.NoError(t, err)
	viewerCookie := newRefreshTokenCookie(ctx, t, stores, viewer.ID, svc.Secret)

	httpKey := strings.Repeat("ab", 32)
	t.Setenv("MEMOS_FNOS_GATEWAY_TLS", "")
	t.Setenv("MEMOS_FNOS_GATEWAY_HTTP_KEY", httpKey)
	ref := strings.Repeat("c", 64)
	var requests atomic.Int32
	var revoked atomic.Bool
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Header.Get("Authorization") != "Bearer "+httpKey ||
			r.Header.Get("X-App-Subject") != fnos.Subject(creator.ID, creator.CreatedTs) || revoked.Load() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.URL.Path != "/v1/content" || r.URL.Query().Get("ref") != ref {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		if r.URL.Query().Get("thumbnail") == "true" {
			_, _ = io.WriteString(w, "thumbnail")
			return
		}
		_, _ = io.WriteString(w, "original")
	}))
	defer gateway.Close()
	require.NoError(t, os.WriteFile(fnos.AddressPath(fs.Profile.Data), []byte(gateway.URL), 0600))

	// The memo author and attachment creator can differ (an admin can bind
	// their own attachment to another user's memo).
	memo, err := stores.CreateMemo(ctx, &store.Memo{UID: "fnos-published-memo", CreatorID: author.ID, Visibility: store.Public})
	require.NoError(t, err)
	attachment, err := stores.CreateAttachment(ctx, &store.Attachment{
		UID: "fnos-shared-photo", CreatorID: creator.ID, MemoID: &memo.ID, Filename: "photo.jpg", Type: "image/jpeg",
		StorageType: storepb.AttachmentStorageType_FNOS, Reference: ref,
	})
	require.NoError(t, err)
	share, err := stores.CreateMemoShare(ctx, &store.MemoShare{UID: "fnos-test-share", MemoID: memo.ID, CreatorID: author.ID})
	require.NoError(t, err)
	unlinked, err := stores.CreateAttachment(ctx, &store.Attachment{
		UID: "fnos-unlinked-photo", CreatorID: creator.ID, Filename: "unlinked.jpg", Type: "image/jpeg",
		StorageType: storepb.AttachmentStorageType_FNOS, Reference: ref,
	})
	require.NoError(t, err)
	mux := http.NewServeMux()
	fs.RegisterRoutes(mux, http.NotFoundHandler())
	get := func(uid, query string, signedIn bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/file/attachments/"+uid+query, nil)
		if signedIn {
			r.AddCookie(viewerCookie)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	for _, tc := range []struct{ query, body string }{{"", "original"}, {"?thumbnail=true", "thumbnail"}} {
		w := get(attachment.UID, tc.query, true)
		require.Equal(t, http.StatusOK, w.Code)
		require.Equal(t, tc.body, w.Body.String())
		require.Equal(t, privateAttachmentCacheControl, w.Header().Get("Cache-Control"))
	}
	before := requests.Load()
	require.Equal(t, http.StatusNotFound, get(attachment.UID, "", false).Code)
	require.Equal(t, before, requests.Load())
	protected := store.Protected
	require.NoError(t, stores.UpdateMemo(ctx, &store.UpdateMemo{ID: memo.ID, Visibility: &protected}))
	require.Equal(t, http.StatusOK, get(attachment.UID, "", true).Code)
	revoked.Store(true)
	require.Equal(t, http.StatusForbidden, get(attachment.UID, "", true).Code)
	revoked.Store(false)

	before = requests.Load()
	require.Equal(t, http.StatusNotFound, get(attachment.UID, "?share_token="+share.UID, false).Code)
	require.Equal(t, http.StatusForbidden, get(unlinked.UID, "", true).Code)
	private := store.Private
	require.NoError(t, stores.UpdateMemo(ctx, &store.UpdateMemo{ID: memo.ID, Visibility: &private}))
	require.Equal(t, http.StatusForbidden, get(attachment.UID, "", true).Code)
	require.Equal(t, before, requests.Load(), "denied requests must not reach the gateway")
	// A signed-in holder of a private memo share keeps the old NAS checks.
	require.Equal(t, http.StatusForbidden, get(attachment.UID, "?share_token="+share.UID, true).Code)
}
