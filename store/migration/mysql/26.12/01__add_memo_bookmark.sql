CREATE TABLE IF NOT EXISTS memo_bookmark (
  user_id INTEGER NOT NULL,
  memo_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, memo_id),
  INDEX idx_memo_bookmark_memo_id (memo_id)
);
