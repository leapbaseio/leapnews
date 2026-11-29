CREATE TABLE mail_runtime (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode TEXT NOT NULL CHECK (mode IN ('capture','resend'))
);

ALTER TABLE mailbox ADD COLUMN notice_member TEXT;
ALTER TABLE mailbox ADD COLUMN notice_token TEXT;
ALTER TABLE mailbox ADD COLUMN provider_due_at TEXT;
ALTER TABLE mailbox ADD COLUMN provider_first_at TEXT;
ALTER TABLE mailbox ADD COLUMN provider_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX mailbox_pending_notice ON mailbox(provider_due_at) WHERE kind='confirmation' AND provider_due_at IS NOT NULL;
CREATE INDEX mailbox_receipt ON mailbox(receipt) WHERE receipt IS NOT NULL;
