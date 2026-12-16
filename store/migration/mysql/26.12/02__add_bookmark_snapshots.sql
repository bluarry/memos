ALTER TABLE memo_bookmark
  ADD COLUMN memo_uid VARCHAR(256) NULL,
  ADD COLUMN saved_content MEDIUMTEXT NULL,
  ADD COLUMN saved_creator VARCHAR(256) NULL,
  ADD COLUMN saved_created_ts BIGINT NULL,
  ADD COLUMN saved_metadata TEXT NULL;
