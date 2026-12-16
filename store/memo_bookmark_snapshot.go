package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strconv"
	"strings"

	"github.com/pkg/errors"
)

// MemoBookmarkSnapshot holds the text and attribution a reader saved.
type MemoBookmarkSnapshot struct {
	MemoUID   string
	Content   string
	Creator   string
	CreatedTs int64
	LiveOnly  bool
	Metadata  MemoBookmarkSnapshotMetadata
}

// MemoBookmarkSnapshotMetadata holds version and display attributes of the saved memo.
type MemoBookmarkSnapshotMetadata struct {
	Tags      []string `json:"tags,omitempty"`
	UpdatedTs int64    `json:"updatedTs"`
}

func (s *Store) bookmarkSnapshotSQL(query string) string {
	if s.profile.Driver != "postgres" {
		return query
	}
	var index int
	var out strings.Builder
	for _, c := range query {
		if c == '?' {
			index++
			out.WriteByte('$')
			out.WriteString(strconv.Itoa(index))
		} else {
			out.WriteRune(c)
		}
	}
	return out.String()
}

// SaveMemoBookmarkSnapshot creates a bookmark or adds a copy to an older bookmark.
// The caller passes the memo version it checked for read access.
func (s *Store) SaveMemoBookmarkSnapshot(ctx context.Context, userID, memoID int32, snapshot MemoBookmarkSnapshot) error {
	metadata, err := json.Marshal(snapshot.Metadata)
	if err != nil {
		return errors.Wrap(err, "encode memo bookmark snapshot metadata")
	}
	stmt := `INSERT INTO memo_bookmark (user_id, memo_id, memo_uid, saved_content, saved_creator, saved_created_ts, saved_metadata) VALUES (?, ?, ?, ?, ?, ?, ?)`
	if s.profile.Driver == "mysql" {
		stmt += ` ON DUPLICATE KEY UPDATE
			saved_content = COALESCE(saved_content, VALUES(saved_content)),
			saved_creator = COALESCE(saved_creator, VALUES(saved_creator)),
			saved_created_ts = COALESCE(saved_created_ts, VALUES(saved_created_ts)),
			saved_metadata = COALESCE(saved_metadata, VALUES(saved_metadata)),
			memo_uid = COALESCE(memo_uid, VALUES(memo_uid))`
	} else {
		stmt += ` ON CONFLICT (user_id, memo_id) DO UPDATE SET memo_uid = excluded.memo_uid,
			saved_content = excluded.saved_content, saved_creator = excluded.saved_creator,
			saved_created_ts = excluded.saved_created_ts, saved_metadata = excluded.saved_metadata WHERE memo_bookmark.memo_uid IS NULL`
	}
	_, err = s.driver.GetDB().ExecContext(ctx, s.bookmarkSnapshotSQL(stmt), userID, memoID, snapshot.MemoUID, snapshot.Content, snapshot.Creator, snapshot.CreatedTs, string(metadata))
	return errors.Wrap(err, "save memo bookmark snapshot")
}

// ListMemoBookmarkSnapshots returns saved copies and the UIDs of legacy bookmarks.
// A legacy record must be resolved through the original memo's current access check.
func (s *Store) ListMemoBookmarkSnapshots(ctx context.Context, userID int32, query string, limit, offset int) ([]MemoBookmarkSnapshot, error) {
	created := "m.created_ts"
	if s.profile.Driver == "mysql" {
		created = "UNIX_TIMESTAMP(m.created_ts)"
	}
	stmt := `SELECT COALESCE(b.memo_uid, m.uid), b.saved_content, b.saved_creator, b.saved_metadata, COALESCE(b.saved_created_ts, ` + created + `)
		FROM memo_bookmark b LEFT JOIN memo m ON m.id = b.memo_id
		WHERE b.user_id = ? AND (b.memo_uid IS NOT NULL OR m.uid IS NOT NULL)`
	args := []any{userID}
	if query != "" {
		escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(query))
		stmt += ` AND (b.memo_uid IS NULL OR LOWER(b.saved_content) LIKE ? ESCAPE '!')`
		args = append(args, "%"+escaped+"%")
	}
	stmt += ` ORDER BY COALESCE(b.saved_created_ts, ` + created + `) DESC, b.memo_id DESC LIMIT ? OFFSET ?`
	args = append(args, limit, offset)
	rows, err := s.driver.GetDB().QueryContext(ctx, s.bookmarkSnapshotSQL(stmt), args...)
	if err != nil {
		return nil, errors.Wrap(err, "list memo bookmark snapshots")
	}
	defer rows.Close()
	var snapshots []MemoBookmarkSnapshot
	for rows.Next() {
		var snapshot MemoBookmarkSnapshot
		var content, creator, metadata sql.NullString
		if err := rows.Scan(&snapshot.MemoUID, &content, &creator, &metadata, &snapshot.CreatedTs); err != nil {
			return nil, errors.Wrap(err, "scan memo bookmark snapshot")
		}
		snapshot.Content, snapshot.Creator = content.String, creator.String
		snapshot.LiveOnly = !content.Valid
		if metadata.Valid {
			if err := json.Unmarshal([]byte(metadata.String), &snapshot.Metadata); err != nil {
				return nil, errors.Wrap(err, "decode memo bookmark snapshot metadata")
			}
		}
		snapshots = append(snapshots, snapshot)
	}
	return snapshots, errors.Wrap(rows.Err(), "read memo bookmark snapshots")
}

// DeleteMemoBookmarkSnapshot removes the caller's bookmark even if its memo was deleted.
func (s *Store) DeleteMemoBookmarkSnapshot(ctx context.Context, userID int32, memoUID string) error {
	stmt := `DELETE FROM memo_bookmark WHERE user_id = ? AND
		(memo_uid = ? OR (memo_uid IS NULL AND memo_id IN (SELECT id FROM memo WHERE uid = ?)))`
	_, err := s.driver.GetDB().ExecContext(ctx, s.bookmarkSnapshotSQL(stmt), userID, memoUID, memoUID)
	return errors.Wrap(err, "delete memo bookmark snapshot")
}
