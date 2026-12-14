package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/url"
	"strconv"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"

	"github.com/usememos/memos/provider/fnos"
)

func (s *APIService) gatewayChunk(ctx context.Context, u *attachmentUpload, method string, offset int64, chunk []byte) error {
	user, err := s.fetchCurrentUser(ctx)
	if err != nil || user == nil || user.ID != u.ownerID {
		return status.Errorf(codes.PermissionDenied, "fnOS owner required")
	}
	raw, err := proto.MarshalOptions{Deterministic: true}.Marshal(u.state.metadata)
	if err != nil {
		return status.Errorf(codes.InvalidArgument, "invalid attachment metadata")
	}
	sum := sha256.Sum256(raw)
	q := url.Values{"key": {u.state.uid}, "total": {strconv.FormatInt(u.totalSize, 10)}, "offset": {strconv.FormatInt(offset, 10)}, "spec": {hex.EncodeToString(sum[:])}}
	resp, err := fnos.Request(ctx, s.Profile.Data, fnos.Subject(user.ID, user.CreatedTs), method, "transfers", q, bytes.NewReader(chunk), nil)
	if err != nil {
		return status.Errorf(codes.Unavailable, "fnOS upload service unavailable")
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 200:
	case 403:
		return status.Errorf(codes.PermissionDenied, "fnOS directory permission required")
	case 409:
		return status.Errorf(codes.FailedPrecondition, "fnOS upload changed")
	case 429:
		return status.Errorf(codes.ResourceExhausted, "too many fnOS uploads")
	default:
		return status.Errorf(codes.Unavailable, "fnOS upload unavailable")
	}
	if method == "DELETE" {
		return nil
	}
	if method == "GET" {
		if resp.ContentLength != offset {
			return status.Errorf(codes.Aborted, "fnOS upload changed")
		}
		if _, err := io.ReadFull(resp.Body, u.buffer[:offset]); err != nil {
			return status.Errorf(codes.Unavailable, "fnOS resume interrupted")
		}
		u.committedSize = offset
		return nil
	}
	var progress struct{ Offset *int64 }
	if json.NewDecoder(io.LimitReader(resp.Body, 512)).Decode(&progress) != nil || progress.Offset == nil || *progress.Offset < 0 || *progress.Offset > u.totalSize {
		return status.Errorf(codes.DataLoss, "invalid fnOS offset")
	}
	if method == "POST" && *progress.Offset > 0 {
		return s.gatewayChunk(ctx, u, "GET", *progress.Offset, nil)
	}
	if method == "PATCH" && *progress.Offset != offset+int64(len(chunk)) {
		return status.Errorf(codes.Aborted, "unexpected fnOS offset")
	}
	return nil
}
