CREATE TABLE legacy_keep_links (
  token TEXT PRIMARY KEY,
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  email TEXT NOT NULL,
  member_id TEXT NOT NULL,
  inactive_at TEXT,
  kept_at TEXT,
  write_token TEXT
);
CREATE INDEX legacy_keep_address ON legacy_keep_links(email, kept_at);
