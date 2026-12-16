ALTER TABLE memo_bookmark ADD COLUMN memo_uid TEXT NULL;
ALTER TABLE memo_bookmark ADD COLUMN saved_content TEXT NULL;
ALTER TABLE memo_bookmark ADD COLUMN saved_creator TEXT NULL;
ALTER TABLE memo_bookmark ADD COLUMN saved_created_ts BIGINT NULL;
ALTER TABLE memo_bookmark ADD COLUMN saved_metadata TEXT NULL;
