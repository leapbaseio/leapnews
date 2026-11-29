ALTER TABLE assistant_history ADD COLUMN effective_prompt TEXT;
ALTER TABLE assistant_history ADD COLUMN block_ids TEXT NOT NULL DEFAULT '[]';
