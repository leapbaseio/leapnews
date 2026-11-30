CREATE TABLE studio_connections (
  provider TEXT PRIMARY KEY CHECK (provider IN ('resend', 'openai')),
  encrypted_key TEXT NOT NULL,
  configuration TEXT NOT NULL
);

CREATE TABLE resend_connection_test (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  request_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  receipt TEXT,
  status TEXT NOT NULL CHECK (status IN ('sending', 'accepted', 'delivered', 'failed', 'unconfirmed'))
);
