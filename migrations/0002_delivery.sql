CREATE TABLE delivery_faults (
  email TEXT PRIMARY KEY,
  mode TEXT NOT NULL
);

CREATE TABLE delivery_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('schedule','delivery','flow','inactivity')),
  ref TEXT NOT NULL,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','done','cancelled','failed')),
  detail TEXT
);
CREATE INDEX delivery_jobs_due ON delivery_jobs(status, due_at, kind, id);

CREATE TABLE issue_schedules (
  issue_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE,
  audience_id TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  origin TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE broadcasts (
  issue_id TEXT PRIMARY KEY,
  start_token TEXT NOT NULL,
  audience_id TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  began_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE flows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  audience_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused','archived')),
  steps TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  origin TEXT NOT NULL,
  write_token TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE flow_enrollments (
  id TEXT PRIMARY KEY,
  flow_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','completed','exited')),
  cursor_step_id TEXT,
  booked_revision INTEGER,
  booked_target_id TEXT,
  delivery_id TEXT,
  due_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  enrolled_at TEXT NOT NULL,
  UNIQUE (flow_id, email)
);
CREATE INDEX flow_enrollments_state ON flow_enrollments(flow_id, status);

CREATE TABLE flow_activity (
  id TEXT PRIMARY KEY,
  flow_id TEXT NOT NULL,
  enrollment_id TEXT NOT NULL,
  email TEXT NOT NULL,
  step_id TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX flow_activity_flow ON flow_activity(flow_id, at DESC);

CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL,
  audience_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('broadcast','welcome')),
  enrollment_id TEXT,
  step_id TEXT,
  email TEXT NOT NULL,
  first_name TEXT,
  last_name TEXT,
  unsubscribe_token TEXT NOT NULL,
  keep_token TEXT UNIQUE,
  snapshot TEXT NOT NULL,
  subject TEXT,
  html TEXT,
  headers TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','accepted','skipped','failed','uncertain')),
  detail TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  cycle_attempts INTEGER NOT NULL DEFAULT 0,
  provider_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  first_attempt_at TEXT,
  attempted_at TEXT,
  accepted_at TEXT,
  write_token TEXT,
  UNIQUE (issue_id, member_id)
);
CREATE INDEX deliveries_issue_state ON deliveries(issue_id, status);
CREATE INDEX deliveries_address ON deliveries(email, audience_id, kind);

CREATE TABLE provider_events (
  id TEXT PRIMARY KEY,
  delivery_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('delivered','open','click','soft-bounce','hard-bounce','complaint')),
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  receive_token TEXT NOT NULL
);
CREATE INDEX provider_events_delivery ON provider_events(delivery_id, type, occurred_at);
CREATE INDEX provider_events_recent ON provider_events(type, occurred_at);

CREATE TABLE inactivity_asks (
  delivery_id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL,
  audience_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  email TEXT NOT NULL,
  began_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','kept','removed','excluded')),
  kept_at TEXT,
  removed_at TEXT
);
CREATE INDEX inactivity_asks_audience ON inactivity_asks(audience_id, status, email);
CREATE INDEX inactivity_asks_issue ON inactivity_asks(issue_id, status);
CREATE INDEX inactivity_asks_address ON inactivity_asks(email, kept_at);

CREATE TRIGGER delivery_job_on_intent AFTER INSERT ON deliveries
BEGIN
  INSERT INTO delivery_jobs (id,kind,ref,due_at)
  VALUES ('delivery-' || NEW.id, 'delivery', NEW.id, NEW.created_at);
  INSERT INTO inactivity_asks (delivery_id,issue_id,audience_id,member_id,email,began_at)
  SELECT NEW.id,NEW.issue_id,NEW.audience_id,NEW.member_id,NEW.email,NEW.created_at
  WHERE NEW.keep_token IS NOT NULL;
END;

CREATE TRIGGER flow_on_consent AFTER INSERT ON consent_events
WHEN NEW.source IN ('signup','operator-confirmation')
BEGIN
  INSERT OR IGNORE INTO flow_enrollments
    (id,flow_id,member_id,email,due_at,enrolled_at)
  SELECT f.id || ':' || m.id,f.id,m.id,m.email,NEW.created_at,NEW.created_at
  FROM flows f JOIN members m ON m.id=NEW.member_id AND m.audience_id=f.audience_id
  WHERE f.status='live' AND f.audience_id=NEW.audience_id AND m.status='subscribed'
    AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=m.email)
    AND NOT EXISTS (SELECT 1 FROM list_optouts o WHERE o.email=m.email AND o.audience_id=m.audience_id);
END;

CREATE TRIGGER flow_job_on_enrollment AFTER INSERT ON flow_enrollments
BEGIN
  INSERT INTO delivery_jobs (id,kind,ref,due_at)
    VALUES ('flow-' || NEW.id,'flow',NEW.id,NEW.due_at);
  INSERT INTO flow_activity (id,flow_id,enrollment_id,email,action,at)
    VALUES (NEW.id || ':enrolled',NEW.flow_id,NEW.id,NEW.email,'enrolled',NEW.enrolled_at);
END;

CREATE TRIGGER inactivity_job_on_completion AFTER UPDATE OF completed_at ON broadcasts
WHEN OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM issues i WHERE i.id=NEW.issue_id AND i.inactivity_days IS NOT NULL)
BEGIN
  INSERT OR IGNORE INTO delivery_jobs (id,kind,ref,due_at)
  VALUES ('inactivity-' || NEW.issue_id,'inactivity',NEW.issue_id,
    strftime('%Y-%m-%dT%H:%M:%fZ', NEW.completed_at,'+10 days'));
END;

ALTER TABLE issues ADD COLUMN delivery_detail TEXT;
