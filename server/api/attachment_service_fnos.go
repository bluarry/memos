package api

import (
	"context"
	"io"
	"net/http"
	"net/url"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/usememos/memos/internal/ratelimit"
	apipb "github.com/usememos/memos/proto/gen/api"
	storepb "github.com/usememos/memos/proto/gen/store"
	"github.com/usememos/memos/provider/fnos"
	"github.com/usememos/memos/store"
)

// fnosStorage reports whether new attachments belong to the fnOS gateway. The
// gateway is one storage instance among the others: enabling it no longer
// takes over uploads while Local, Database or S3 stays the default.
func fnosStorage(setting *storepb.InstanceStorageSetting) bool {
	storage := store.GetDefaultStorage(setting)
	return storage != nil && storage.Type == storepb.StorageType_STORAGE_TYPE_FNOS
}

func (s *APIService) saveFnOS(ctx context.Context, create *store.Attachment, source io.Reader) error {
	user, err := s.fetchCurrentUser(ctx)
	if err != nil || user == nil || user.ID != create.CreatorID {
		return status.Errorf(codes.PermissionDenied, "fnOS identity required")
	}
	if len(create.Filename) > fnos.MaxFilenameBytes {
		return status.Errorf(codes.InvalidArgument, "filename exceeds fnOS gateway limit (%d bytes)", fnos.MaxFilenameBytes)
	}
	if create.Size > fnos.MaxSize {
		return status.Errorf(codes.ResourceExhausted, "fnOS attachment too large")
	}
	headers := http.Header{}
	headers.Set("Idempotency-Key", create.UID)
	query := url.Values{"name": {create.Filename}}
	// An instance-wide subdirectory keeps uploads out of the gateway's default
	// folder without changing each user's root. Empty means the default folder.
	if path := fnos.ReadUploadPath(s.Profile.Data); path != "" {
		query.Set("path", path)
	}
	resp, err := fnos.Request(ctx, s.Profile.Data, fnos.Subject(user.ID, user.CreatedTs), "POST", "uploads", query, source, headers)
	if err != nil {
		return status.Errorf(codes.Unavailable, "fnOS gateway unavailable")
	}
	if resp.StatusCode == 403 {
		resp.Body.Close()
		return status.Errorf(codes.PermissionDenied, "connect fnOS and choose a writable directory")
	}
	obj, err := fnos.ReadObject(resp)
	if err != nil || obj.Size != create.Size {
		return status.Errorf(codes.FailedPrecondition, "fnOS did not confirm attachment")
	}
	create.StorageType = storepb.AttachmentStorageType_FNOS
	create.Reference = obj.ObjectRef
	create.Blob = nil
	return nil
}

// ReferenceFnOSPhoto registers a verified existing image without uploading its bytes.
func (s *APIService) ReferenceFnOSPhoto(ctx context.Context, q url.Values) (*apipb.Attachment, error) {
	user, err := s.requireCurrentSpaceUser(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.throttleAndCharge(ratelimit.ScopeUploadUser, userKey(user.ID), 1); err != nil {
		return nil, err
	}
	resp, err := fnos.Request(ctx, s.Profile.Data, fnos.Subject(user.ID, user.CreatedTs), "POST", "resolve", q, nil, nil)
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "fnOS unavailable")
	}
	obj, err := fnos.ReadObject(resp)
	if err != nil {
		return nil, status.Errorf(codes.NotFound, "photo unavailable")
	}
	if obj.Type != "image/jpeg" && obj.Type != "image/png" && obj.Type != "image/gif" {
		return nil, status.Errorf(codes.InvalidArgument, "invalid photo")
	}
	create, err := s.prepareAttachment(ctx, &apipb.CreateAttachmentRequest{Attachment: &apipb.Attachment{Filename: obj.Name, Type: obj.Type}})
	if err != nil {
		return nil, err
	}
	if err := s.checkUploadQuota(ctx, user.ID, obj.Size); err != nil {
		return nil, err
	}
	create.Size = obj.Size
	create.StorageType = storepb.AttachmentStorageType_FNOS
	create.Reference = obj.ObjectRef
	return s.persistAttachment(ctx, create, nil)
}
