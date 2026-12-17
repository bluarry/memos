// Package fnos implements the native file gateway protocol.
package fnos

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pkg/errors"
)

// MaxSize bounds a single gateway upload, including chunked requests.
const MaxSize = 64 << 20

// MaxFilenameBytes bounds the filename accepted by the gateway upload endpoint.
const MaxFilenameBytes = 190

// Enabled selects the gateway for all new managed attachments.
func Enabled() bool {
	return os.Getenv("MEMOS_FNOS_GATEWAY_TLS") != "" || os.Getenv("MEMOS_FNOS_GATEWAY_HTTP_KEY") != ""
}

// ValidateConfiguration verifies that any configured gateway credentials are well-formed.
func ValidateConfiguration() error {
	if raw := os.Getenv("MEMOS_FNOS_GATEWAY_HTTP_KEY"); raw != "" {
		key := strings.TrimSpace(raw)
		if decoded, err := hex.DecodeString(key); err != nil || len(decoded) != 32 {
			return errors.New("MEMOS_FNOS_GATEWAY_HTTP_KEY must contain 64 hexadecimal characters")
		}
	}
	return nil
}

// ValidateModeAddress verifies that the gateway URL scheme matches the configured credentials.
func ValidateModeAddress(base *url.URL) error {
	if base == nil {
		return nil
	}
	if base.Scheme == "http" {
		if os.Getenv("MEMOS_FNOS_GATEWAY_HTTP_KEY") == "" {
			return errors.New("HTTP gateway requires MEMOS_FNOS_GATEWAY_HTTP_KEY")
		}
		return ValidateConfiguration()
	}
	if base.Scheme == "https" && os.Getenv("MEMOS_FNOS_GATEWAY_TLS") == "" {
		return errors.New("HTTPS gateway requires MEMOS_FNOS_GATEWAY_TLS")
	}
	return nil
}

// Mode returns the configured gateway transport mode ("http", "https", or "").
func Mode() string {
	hasHTTP := os.Getenv("MEMOS_FNOS_GATEWAY_HTTP_KEY") != ""
	hasTLS := os.Getenv("MEMOS_FNOS_GATEWAY_TLS") != ""
	switch {
	case hasTLS && !hasHTTP:
		return "https"
	case hasHTTP && !hasTLS:
		return "http"
	case hasTLS:
		return "https"
	default:
		return ""
	}
}

// ParseGatewayAddress validates the application gateway's root URL.
func ParseGatewayAddress(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	base, err := url.Parse(raw)
	if err != nil || base.Hostname() == "" || base.User != nil || base.RawQuery != "" || base.ForceQuery ||
		base.Fragment != "" || (base.Path != "" && base.Path != "/") {
		return nil, errors.New("enter an HTTP(S) gateway root URL without credentials, query, or fragment")
	}
	switch base.Scheme {
	case "http":
		ip, err := netip.ParseAddr(base.Hostname())
		if err != nil || (!ip.Unmap().IsPrivate() && !ip.Unmap().IsLoopback()) {
			return nil, errors.New("HTTP gateway requires a private IP address")
		}
	case "https":
	default:
		return nil, errors.New("enter an HTTP(S) gateway root URL")
	}
	base.Path, base.RawPath = "/", ""
	return base, nil
}

// AddressPath is separate from legacy WebDAV and CLI settings.
func AddressPath(data string) string { return filepath.Join(data, "fnos-gateway-url") }

// Subject is scoped by the calling application's client key.
func Subject(id int32, created int64) string {
	return strconv.FormatInt(int64(id), 10) + "-" + strconv.FormatInt(created, 10)
}

// Object is returned by the gateway after publication or resolution.
type Object struct {
	ObjectRef string
	Name      string
	Size      int64
	Type      string
}

type gatewayClientKey struct {
	scheme string
	source string
	certMT int64
	keyMT  int64
	caMT   int64
}

var gatewayClientPool struct {
	mu     sync.Mutex
	key    gatewayClientKey
	client *http.Client
}

func sharedHTTPClient(scheme, dir string) (*http.Client, error) {
	var key gatewayClientKey
	if scheme == "http" {
		key = gatewayClientKey{scheme: "http"}
	} else {
		certInfo, err := os.Stat(filepath.Join(dir, "client.crt"))
		if err != nil {
			return nil, errors.Wrap(err, "stat gateway client certificate")
		}
		keyInfo, err := os.Stat(filepath.Join(dir, "client.key"))
		if err != nil {
			return nil, errors.Wrap(err, "stat gateway client key")
		}
		caInfo, err := os.Stat(filepath.Join(dir, "server-ca.crt"))
		if err != nil {
			return nil, errors.Wrap(err, "stat gateway server CA")
		}
		key = gatewayClientKey{
			scheme: "https",
			source: dir,
			certMT: certInfo.ModTime().UnixNano(),
			keyMT:  keyInfo.ModTime().UnixNano(),
			caMT:   caInfo.ModTime().UnixNano(),
		}
	}

	gatewayClientPool.mu.Lock()
	defer gatewayClientPool.mu.Unlock()
	if gatewayClientPool.client != nil && gatewayClientPool.key == key {
		return gatewayClientPool.client, nil
	}

	transport := &http.Transport{
		DisableCompression:  true,
		MaxIdleConns:        32,
		MaxIdleConnsPerHost: 16,
		IdleConnTimeout:     30 * time.Second,
	}
	if scheme == "https" {
		cert, err := tls.LoadX509KeyPair(filepath.Join(dir, "client.crt"), filepath.Join(dir, "client.key"))
		if err != nil {
			return nil, errors.Wrap(err, "load gateway client certificate")
		}
		ca, err := os.ReadFile(filepath.Join(dir, "server-ca.crt"))
		pool := x509.NewCertPool()
		if err != nil || !pool.AppendCertsFromPEM(ca) {
			return nil, errors.New("gateway trust configuration unavailable")
		}
		transport.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}, RootCAs: pool}
	}
	if gatewayClientPool.client != nil {
		gatewayClientPool.client.CloseIdleConnections()
	}
	gatewayClientPool.key = key
	gatewayClientPool.client = &http.Client{
		Transport:     transport,
		Timeout:       4 * time.Minute,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return gatewayClientPool.client, nil
}

// Request authenticates an application request. Callers close the response body.
func Request(ctx context.Context, data, subject, method, route string, q url.Values, body io.Reader, headers http.Header) (*http.Response, error) {
	if !Enabled() || subject == "" {
		return nil, errors.New("fnOS gateway is not configured")
	}
	address, err := os.ReadFile(AddressPath(data))
	if err != nil {
		return nil, errors.Wrap(err, "read gateway configuration")
	}
	base, err := ParseGatewayAddress(string(address))
	if err != nil || base == nil {
		return nil, errors.New("invalid gateway address")
	}
	var key, tlsDir string
	if base.Scheme == "http" {
		key = strings.TrimSpace(os.Getenv("MEMOS_FNOS_GATEWAY_HTTP_KEY"))
		if decoded, err := hex.DecodeString(key); err != nil || len(decoded) != 32 {
			return nil, errors.New("HTTP gateway key must contain 64 hexadecimal characters")
		}
	} else {
		tlsDir = os.Getenv("MEMOS_FNOS_GATEWAY_TLS")
		if tlsDir == "" {
			return nil, errors.New("HTTPS gateway certificate directory not configured")
		}
	}
	client, err := sharedHTTPClient(base.Scheme, tlsDir)
	if err != nil {
		return nil, err
	}
	base.Path = "/v1/" + route
	base.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(ctx, method, base.String(), body)
	if err != nil {
		return nil, err
	}
	for _, k := range []string{"Range", "Idempotency-Key"} {
		if v := headers.Get(k); v != "" {
			req.Header.Set(k, v)
		}
	}
	req.Header.Set("X-App-Subject", subject)
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.Wrap(err, "gateway connection failed")
	}
	return resp, nil
}

// ReadObject requires a final receipt, never just an accepted operation.
func ReadObject(resp *http.Response) (Object, error) {
	defer resp.Body.Close()
	var obj Object
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&obj) != nil || obj.Size < 0 || obj.Size > MaxSize {
		return Object{}, errors.New("gateway did not confirm object")
	}
	if b, err := hex.DecodeString(obj.ObjectRef); err != nil || len(b) != 32 {
		return Object{}, errors.New("invalid gateway reference")
	}
	return obj, nil
}

// Open returns an authorized stream for the requesting user.
func Open(ctx context.Context, data, subject, ref string) (io.ReadCloser, error) {
	resp, err := Request(ctx, data, subject, "GET", "content", url.Values{"ref": {ref}}, nil, nil)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != 200 {
		resp.Body.Close()
		return nil, errors.New("gateway content unavailable")
	}
	return resp.Body, nil
}

// UploadPathPath stores the optional relative upload subdirectory. It is a
// separate file so a failed path update never disturbs the gateway address.
func UploadPathPath(data string) string { return filepath.Join(data, "fnos-upload-path") }

// ReadUploadPath returns the saved upload subdirectory, or "" for the gateway
// default. An invalid saved value degrades to the default instead of failing
// uploads.
func ReadUploadPath(data string) string {
	raw, err := os.ReadFile(UploadPathPath(data))
	if err != nil {
		return ""
	}
	return NormalizeUploadPath(string(raw))
}

// NormalizeUploadPath trims a slash-separated relative path and rejects empty
// segments, "..", absolute paths and Windows separators.
func NormalizeUploadPath(raw string) string {
	path := strings.Trim(strings.TrimSpace(raw), "/")
	if path == "" || len(path) > 190 || strings.Contains(path, "\\") {
		return ""
	}
	if !filepath.IsLocal(filepath.FromSlash(path)) {
		return ""
	}
	for _, segment := range strings.Split(path, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return ""
		}
	}
	return path
}
