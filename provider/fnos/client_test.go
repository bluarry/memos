package fnos

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestHTTPGatewayRequest(t *testing.T) {
	key := strings.Repeat("ab", 32)
	t.Setenv("MEMOS_FNOS_GATEWAY_HTTP_KEY", key)
	t.Setenv("MEMOS_FNOS_GATEWAY_TLS", "")
	data := t.TempDir()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+key || r.Header.Get("X-App-Subject") != "test-subject" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.URL.Path != "/v1/capabilities" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	require.NoError(t, os.WriteFile(AddressPath(data), []byte(server.URL), 0600))
	require.True(t, Enabled())
	response, err := Request(context.Background(), data, "test-subject", http.MethodGet, "capabilities", nil, nil, nil)
	require.NoError(t, err)
	defer response.Body.Close()
	require.Equal(t, http.StatusOK, response.StatusCode)
	for _, address := range []string{"http://198.51.100.10:18543/", "http://nas.example.test:18543/", "http://192.168.1.20:18543/v1"} {
		_, err := ParseGatewayAddress(address)
		require.Error(t, err)
	}
}

func TestNormalizeUploadPath(t *testing.T) {
	for _, tc := range []struct{ in, want string }{
		{"", ""},
		{"memos", "memos"},
		{"/memos/2026/", "memos/2026"},
		{" memos/2026 ", "memos/2026"},
		{"../escape", ""},
		{"/etc", "etc"},
		{"a/../b", ""},
		{"a//b", ""},
		{"a\\b", ""},
		{".hidden", ".hidden"},
	} {
		if got := NormalizeUploadPath(tc.in); got != tc.want {
			t.Errorf("NormalizeUploadPath(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
