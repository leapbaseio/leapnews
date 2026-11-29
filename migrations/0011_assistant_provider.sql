ALTER TABLE assistant_history ADD COLUMN provider TEXT NOT NULL DEFAULT 'capture';
CREATE INDEX assistant_issue_provider ON assistant_history(issue_id, provider);
