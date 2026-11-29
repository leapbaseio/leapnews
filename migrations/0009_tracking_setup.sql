CREATE TABLE resend_tracking (
  id INTEGER PRIMARY KEY CHECK (id=1),
  signing_secret TEXT,
  setup_lease TEXT,
  setup_until INTEGER NOT NULL DEFAULT 0
);
INSERT INTO resend_tracking (id) VALUES (1);
