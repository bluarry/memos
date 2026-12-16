package test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	apipb "github.com/usememos/memos/proto/gen/api"
)

func TestPrivateMemoBookmarks(t *testing.T) {
	ts := NewTestService(t)
	defer ts.Cleanup()
	ctx := context.Background()
	author, err := ts.CreateRegularUser(ctx, "bookmark-author")
	require.NoError(t, err)
	reader, err := ts.CreateRegularUser(ctx, "bookmark-reader")
	require.NoError(t, err)
	a, b := ts.CreateUserContext(ctx, author.ID), ts.CreateUserContext(ctx, reader.ID)
	makePost := func(content string, visibility apipb.Visibility) *apipb.Memo {
		m, err := ts.Service.CreateMemo(a, &apipb.CreateMemoRequest{Memo: &apipb.Memo{Content: content, Visibility: visibility}})
		require.NoError(t, err)
		return m
	}
	one := makePost("first post", apipb.Visibility_PUBLIC)
	two := makePost("second post", apipb.Visibility_PUBLIC)
	hidden := makePost("private", apipb.Visibility_PRIVATE)
	update := func(c context.Context, m *apipb.Memo, saved bool, paths ...string) (*apipb.Memo, error) {
		return ts.Service.UpdateMemo(c, &apipb.UpdateMemoRequest{Memo: &apipb.Memo{Name: m.Name, Bookmarked: saved, Content: "forbidden", Visibility: apipb.Visibility_PRIVATE}, UpdateMask: &fieldmaskpb.FieldMask{Paths: paths}})
	}
	for range 2 {
		got, err := update(b, one, true, "bookmarked")
		require.NoError(t, err)
		require.True(t, got.Bookmarked)
		require.Equal(t, one.Content, got.Content)
		require.Equal(t, one.UpdateTime.AsTime(), got.UpdateTime.AsTime())
		require.Empty(t, got.Reactions)
	}
	_, err = update(b, one, true, "bookmarked", "content")
	require.Equal(t, codes.InvalidArgument, status.Code(err))
	_, err = update(b, hidden, true, "bookmarked")
	require.Error(t, err)
	_, err = update(ctx, one, true, "bookmarked")
	require.Equal(t, codes.Unauthenticated, status.Code(err))
	_, err = ts.Service.ListMemos(ctx, &apipb.ListMemosRequest{BookmarkedOnly: true})
	require.Equal(t, codes.Unauthenticated, status.Code(err))
	for _, viewer := range []context.Context{a, ctx} {
		got, err := ts.Service.GetMemo(viewer, &apipb.GetMemoRequest{Name: one.Name})
		require.NoError(t, err)
		require.False(t, got.Bookmarked)
	}
	_, err = update(b, two, true, "bookmarked")
	require.NoError(t, err)
	list := func(c context.Context, token string) *apipb.ListMemosResponse {
		page, err := ts.Service.ListMemos(c, &apipb.ListMemosRequest{BookmarkedOnly: true, PageSize: 1, PageToken: token, Filter: "parent == null"})
		require.NoError(t, err)
		return page
	}
	require.Empty(t, list(a, "").Memos)
	first := list(b, "")
	require.Len(t, first.Memos, 1)
	require.True(t, first.Memos[0].Bookmarked)
	require.NotEmpty(t, first.NextPageToken)
	second := list(b, first.NextPageToken)
	require.Len(t, second.Memos, 1)
	require.NotEqual(t, first.Memos[0].Name, second.Memos[0].Name)
	require.Empty(t, second.NextPageToken)
	_, err = update(a, two, false, "visibility")
	require.NoError(t, err)
	require.Equal(t, one.Name, list(b, "").Memos[0].Name)
	for range 2 {
		got, err := update(b, one, false, "bookmarked")
		require.NoError(t, err)
		require.False(t, got.Bookmarked)
	}
	require.Empty(t, list(b, "").Memos)
}

func TestMemoBookmarkSnapshotSurvivesPrivateEditsAndDeletion(t *testing.T) {
	ts := NewTestService(t)
	defer ts.Cleanup()
	ctx := context.Background()
	author, err := ts.CreateRegularUser(ctx, "snapshot-author")
	require.NoError(t, err)
	reader, err := ts.CreateRegularUser(ctx, "snapshot-reader")
	require.NoError(t, err)
	a, b := ts.CreateUserContext(ctx, author.ID), ts.CreateUserContext(ctx, reader.ID)
	original, err := ts.Service.CreateMemo(a, &apipb.CreateMemoRequest{Memo: &apipb.Memo{
		Content: "published before saving", Visibility: apipb.Visibility_PUBLIC,
	}})
	require.NoError(t, err)
	save := &apipb.UpdateMemoRequest{
		Memo:       &apipb.Memo{Name: original.Name, Bookmarked: true},
		UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"bookmarked"}},
	}
	_, err = ts.Service.UpdateMemo(b, save)
	require.NoError(t, err)
	edit := func(content string, visibility apipb.Visibility) {
		_, err := ts.Service.UpdateMemo(a, &apipb.UpdateMemoRequest{
			Memo:       &apipb.Memo{Name: original.Name, Content: content, Visibility: visibility},
			UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"content", "visibility"}},
		})
		require.NoError(t, err)
	}
	list := func(c context.Context, query string) []*apipb.MemoBookmarkSnapshot {
		page, err := ts.Service.ListMemoBookmarkSnapshots(c, &apipb.ListMemoBookmarkSnapshotsRequest{Query: query})
		require.NoError(t, err)
		return page.Snapshots
	}

	edit("later public update", apipb.Visibility_PUBLIC)
	live, err := ts.Service.GetMemo(b, &apipb.GetMemoRequest{Name: original.Name})
	require.NoError(t, err)
	require.Equal(t, "later public update", live.Content)
	_, err = ts.Service.UpdateMemo(b, save)
	require.NoError(t, err)
	require.Empty(t, list(a, ""))

	edit("private revision", apipb.Visibility_PRIVATE)
	_, err = ts.Service.GetMemo(b, &apipb.GetMemoRequest{Name: original.Name})
	require.Error(t, err)
	require.Empty(t, list(b, "private"))
	saved := list(b, "before saving")
	require.Len(t, saved, 1)
	require.Equal(t, original.Content, saved[0].Content)
	require.False(t, saved[0].LiveOnly)

	_, err = ts.Service.UpdateMemo(a, save)
	require.NoError(t, err)
	require.Len(t, list(a, ""), 1)
	_, err = ts.Service.DeleteMemo(a, &apipb.DeleteMemoRequest{Name: original.Name})
	require.NoError(t, err)
	require.Len(t, list(b, ""), 1)
	_, err = ts.Service.DeleteMemoBookmarkSnapshot(ctx, &apipb.DeleteMemoBookmarkSnapshotRequest{Name: original.Name})
	require.Equal(t, codes.Unauthenticated, status.Code(err))
	_, err = ts.Service.DeleteMemoBookmarkSnapshot(a, &apipb.DeleteMemoBookmarkSnapshotRequest{Name: original.Name})
	require.NoError(t, err)
	require.Empty(t, list(a, ""))
	require.Len(t, list(b, ""), 1)
	_, err = ts.Service.DeleteMemoBookmarkSnapshot(b, &apipb.DeleteMemoBookmarkSnapshotRequest{Name: original.Name})
	require.NoError(t, err)
	require.Empty(t, list(b, ""))
}
