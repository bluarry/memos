CREATE TABLE IF NOT EXISTS memo_bookmark (
  user_id INTEGER NOT NULL,
  memo_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, memo_id)
);

CREATE INDEX IF NOT EXISTS idx_memo_bookmark_memo_id ON memo_bookmark (memo_id);
