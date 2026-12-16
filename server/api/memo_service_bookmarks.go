package api

import (
	"context"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/usememos/memos/internal/ratelimit"
	apipb "github.com/usememos/memos/proto/gen/api"
	"github.com/usememos/memos/store"
)

func (s *APIService) setMemoBookmark(ctx context.Context, userID int32, memo *store.Memo, saved bool) error {
	if !saved {
		return s.Store.SetMemoBookmark(ctx, userID, memo.ID, false)
	}
	creator, err := s.Store.GetUser(ctx, &store.FindUser{ID: &memo.CreatorID})
	if err != nil {
		return err
	}
	author := ""
	if creator != nil {
		author = creator.Nickname
		if author == "" {
			author = creator.Username
		}
	}
	return s.Store.SaveMemoBookmarkSnapshot(ctx, userID, memo.ID, store.MemoBookmarkSnapshot{
		MemoUID: memo.UID, Content: memo.Content, Creator: author, CreatedTs: memo.CreatedTs,
		Metadata: store.MemoBookmarkSnapshotMetadata{Tags: memo.Payload.GetTags(), UpdatedTs: memo.UpdatedTs},
	})
}

// ListMemoBookmarkSnapshots returns only the requesting user's saved versions.
func (s *APIService) ListMemoBookmarkSnapshots(ctx context.Context, request *apipb.ListMemoBookmarkSnapshotsRequest) (*apipb.ListMemoBookmarkSnapshotsResponse, error) {
	user, err := s.fetchCurrentUser(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to get current user")
	}
	if user == nil {
		return nil, status.Errorf(codes.Unauthenticated, "bookmarks require authentication")
	}
	limit, offset := min(normalizePageSize(request.PageSize), 50), 0
	if request.PageToken != "" {
		token := &apipb.PageToken{}
		if err := unmarshalPageToken(request.PageToken, token); err != nil || token.Offset < 0 || token.Limit != int32(limit) {
			return nil, status.Errorf(codes.InvalidArgument, "invalid bookmark page token")
		}
		offset = int(token.Offset)
	}
	query := strings.TrimSpace(request.Query)
	rows, err := s.Store.ListMemoBookmarkSnapshots(ctx, user.ID, query, limit+1, offset)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to list bookmarks")
	}
	response := &apipb.ListMemoBookmarkSnapshotsResponse{}
	if len(rows) > limit {
		response.NextPageToken, err = getPageToken(limit, offset+limit)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to encode bookmark page token")
		}
		rows = rows[:limit]
	}
	for _, row := range rows {
		entry := &apipb.MemoBookmarkSnapshot{
			Name: buildMemoName(row.MemoUID), Content: row.Content, CreatorName: row.Creator,
			CreateTime: timestamppb.New(time.Unix(row.CreatedTs, 0)), LiveOnly: row.LiveOnly,
			Tags: row.Metadata.Tags, UpdateTime: timestamppb.New(time.Unix(row.Metadata.UpdatedTs, 0)),
		}
		if row.LiveOnly {
			memo, err := s.GetMemo(ctx, &apipb.GetMemoRequest{Name: entry.Name})
			if status.Code(err) == codes.NotFound || status.Code(err) == codes.PermissionDenied {
				continue
			}
			if err != nil {
				return nil, err
			}
			if query != "" && !strings.Contains(strings.ToLower(memo.Content), strings.ToLower(query)) {
				continue
			}
			entry.Content, entry.CreatorName, entry.CreateTime = memo.Content, strings.TrimPrefix(memo.Creator, "users/"), memo.CreateTime
			entry.Tags, entry.UpdateTime = memo.Tags, memo.UpdateTime
		}
		response.Snapshots = append(response.Snapshots, entry)
	}
	return response, nil
}

// DeleteMemoBookmarkSnapshot removes the requesting user's own saved version.
func (s *APIService) DeleteMemoBookmarkSnapshot(ctx context.Context, request *apipb.DeleteMemoBookmarkSnapshotRequest) (*emptypb.Empty, error) {
	uid, err := ExtractMemoUIDFromName(request.Name)
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "invalid memo name: %v", err)
	}
	user, err := s.fetchCurrentUser(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to get current user")
	}
	if user == nil {
		return nil, status.Errorf(codes.Unauthenticated, "bookmarks require authentication")
	}
	if err := s.throttleAndCharge(ratelimit.ScopeWriteUser, userKey(user.ID), 1); err != nil {
		return nil, err
	}
	if err := s.Store.DeleteMemoBookmarkSnapshot(ctx, user.ID, uid); err != nil {
		return nil, status.Errorf(codes.Internal, "failed to remove bookmark")
	}
	return &emptypb.Empty{}, nil
}
