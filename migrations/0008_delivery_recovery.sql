CREATE TABLE resend_dispatch_gate (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_at INTEGER NOT NULL DEFAULT 0,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
INSERT INTO resend_dispatch_gate (id) VALUES (1);

ALTER TABLE deliveries ADD COLUMN resend_key TEXT;
ALTER TABLE issues ADD COLUMN delivery_partial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mailbox ADD COLUMN provider_accepted_at TEXT;
ALTER TABLE members ADD COLUMN imported_pending INTEGER NOT NULL DEFAULT 0;
CREATE INDEX mailbox_confirmation_member ON mailbox(notice_member, created_at)
WHERE kind='confirmation';

UPDATE members AS m SET imported_pending=1
WHERE m.status='pending' AND m.source!='signup-pending' AND (
  m.source IN ('csv','import','crm_sync') OR EXISTS (
    SELECT 1 FROM consent_history h WHERE h.member_id=m.id
      AND h.action='imported-pending' AND h.created_at=m.created_at
  )
);

-- Older live releases counted queued and rejected notices as sends.
UPDATE members AS m SET (confirmation_count,last_confirmation_at)=(
  SELECT count(*),max(coalesce(b.provider_accepted_at,b.created_at)) FROM mailbox b
  WHERE b.kind='confirmation' AND b.notice_member=m.id AND b.result='accepted'
    AND (m.withdrawn_at IS NULL OR b.created_at>m.withdrawn_at)
)
WHERE m.status='pending' AND EXISTS (SELECT 1 FROM mail_runtime WHERE mode='resend')
  AND EXISTS (
    SELECT 1 FROM mailbox b WHERE b.kind='confirmation' AND b.notice_member=m.id
      AND (m.withdrawn_at IS NULL OR b.created_at>m.withdrawn_at)
  );

-- Restore an earlier link still within its original validity after a rejected reminder.
WITH prior AS (
  SELECT b.notice_member,b.notice_token,
    strftime('%Y-%m-%dT%H:%M:%fZ',b.created_at,'+7 days') AS expires,
    row_number() OVER (PARTITION BY b.notice_member ORDER BY b.created_at DESC,b.rowid DESC) AS latest
  FROM mailbox b WHERE b.kind='confirmation' AND b.result='accepted' AND b.notice_token IS NOT NULL
)
UPDATE members AS m SET confirmation_token=p.notice_token,confirmation_expires_at=p.expires
FROM prior p WHERE p.notice_member=m.id AND p.latest=1 AND m.status='pending'
  AND p.expires>strftime('%Y-%m-%dT%H:%M:%fZ','now')
  AND (m.withdrawn_at IS NULL OR m.last_confirmation_at>m.withdrawn_at)
  AND EXISTS (SELECT 1 FROM mail_runtime WHERE mode='resend')
  AND EXISTS (
    SELECT 1 FROM mailbox b WHERE b.notice_member=m.id AND b.notice_token=m.confirmation_token
      AND b.result='failed'
  )
  AND NOT EXISTS (
    SELECT 1 FROM mailbox b WHERE b.notice_member=m.id AND b.notice_token=m.confirmation_token
      AND b.result IN ('accepted','queued','pending-response','unresolved')
  );

CREATE TRIGGER count_accepted_confirmation AFTER UPDATE OF result ON mailbox
WHEN NEW.kind='confirmation' AND NEW.result='accepted' AND OLD.result!='accepted'
BEGIN
  UPDATE members SET confirmation_count=confirmation_count+1,
    last_confirmation_at=NEW.provider_accepted_at,
    confirmation_expires_at=strftime('%Y-%m-%dT%H:%M:%fZ',NEW.provider_accepted_at,'+7 days'),
    confirmation_error=NULL
  WHERE id=NEW.notice_member AND status='pending' AND confirmation_token=NEW.notice_token;
END;

UPDATE issues AS i SET delivery_partial=1,delivery_detail='Some recipients still have failed or uncertain handoffs. Open Results for details.'
WHERE i.status='sent' AND EXISTS (
  SELECT 1 FROM deliveries d WHERE d.issue_id=i.id AND d.status IN ('failed','uncertain')
);

-- Preserve provider acceptance in the step history even if consent ends before the flow wakes.
CREATE TRIGGER record_accepted_welcome AFTER UPDATE OF status ON deliveries
WHEN NEW.kind='welcome' AND NEW.status='accepted' AND OLD.status!='accepted'
BEGIN
  INSERT OR IGNORE INTO flow_activity (id,flow_id,enrollment_id,email,step_id,action,at)
  SELECT 'sent:'||NEW.id,n.flow_id,n.id,n.email,NEW.step_id,'sent',NEW.accepted_at
  FROM flow_enrollments n WHERE n.id=NEW.enrollment_id;
END;

INSERT OR IGNORE INTO flow_activity (id,flow_id,enrollment_id,email,step_id,action,at)
SELECT 'sent:'||d.id,n.flow_id,n.id,n.email,d.step_id,'sent',d.accepted_at
FROM deliveries d JOIN flow_enrollments n ON n.id=d.enrollment_id
WHERE d.kind='welcome' AND d.status='accepted' AND d.accepted_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM flow_activity a WHERE a.enrollment_id=n.id AND a.step_id=d.step_id AND a.action='sent'
  );
