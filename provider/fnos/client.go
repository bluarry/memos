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
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/pkg/errors"
)

// MaxSize bounds a single gateway upload, including chunked requests.
const MaxSize = 64 << 20

// Enabled selects the gateway for all new managed attachments.
func Enabled() bool { return os.Getenv("MEMOS_FNOS_GATEWAY_TLS") != "" }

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

// Request authenticates an application request. Callers close the response body.
func Request(ctx context.Context, data, subject, method, route string, q url.Values, body io.Reader, headers http.Header) (*http.Response, error) {
	dir := os.Getenv("MEMOS_FNOS_GATEWAY_TLS")
	if dir == "" || subject == "" {
		return nil, errors.New("fnOS gateway is not configured")
	}
	address, err := os.ReadFile(AddressPath(data))
	if err != nil {
		return nil, errors.Wrap(err, "read gateway configuration")
	}
	base, err := url.Parse(strings.TrimSpace(string(address)))
	if err != nil || base.Scheme != "https" || base.Hostname() == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" || strings.Trim(base.Path, "/") != "" {
		return nil, errors.New("invalid gateway address")
	}
	cert, err := tls.LoadX509KeyPair(filepath.Join(dir, "client.crt"), filepath.Join(dir, "client.key"))
	if err != nil {
		return nil, errors.Wrap(err, "load gateway client certificate")
	}
	ca, err := os.ReadFile(filepath.Join(dir, "server-ca.crt"))
	pool := x509.NewCertPool()
	if err != nil || !pool.AppendCertsFromPEM(ca) {
		return nil, errors.New("gateway trust configuration unavailable")
	}
	transport := &http.Transport{DisableKeepAlives: true, DisableCompression: true, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}, RootCAs: pool}}
	client := &http.Client{Transport: transport, Timeout: 4 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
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
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New("gateway connection failed")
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
