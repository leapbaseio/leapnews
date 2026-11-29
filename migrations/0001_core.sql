CREATE TABLE pilot_clock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  now TEXT NOT NULL
);
INSERT INTO pilot_clock VALUES (1, '2030-04-15T09:00:00.000Z');

CREATE TABLE audiences (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  created_at TEXT NOT NULL DEFAULT ''
);
INSERT INTO audiences VALUES ('fieldnotes-readers', 'Fieldnotes readers', '2030-04-15T09:00:00.000Z');

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  publication TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  footer TEXT NOT NULL,
  tracking INTEGER NOT NULL DEFAULT 1,
  crm_enabled INTEGER NOT NULL DEFAULT 1,
  logo TEXT NOT NULL DEFAULT '',
  default_audience_id TEXT REFERENCES audiences(id),
  senders TEXT NOT NULL DEFAULT '[]',
  transport TEXT NOT NULL DEFAULT 'connected',
  assistant_enabled INTEGER NOT NULL DEFAULT 1,
  assistant_available INTEGER NOT NULL DEFAULT 1,
  github_enabled INTEGER NOT NULL DEFAULT 1,
  crm_available INTEGER NOT NULL DEFAULT 1,
  tracking_started_at TEXT NOT NULL DEFAULT '2030-04-15T09:00:00.000Z'
);
INSERT INTO settings (id, publication, sender_name, sender_email, footer, default_audience_id, senders) VALUES (
  1, 'The Fieldnotes', 'The Fieldnotes', 'studio@example.test',
  'The Fieldnotes is a small publication about design and everyday objects.',
  'fieldnotes-readers',
  '[{"name":"Fieldnotes Dispatch","email":"dispatch@example.test"},{"name":"Unverified studio","email":"notes@unverified.test"}]'
);

CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  built_in INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  theme TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE issues (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL DEFAULT 'Untitled issue',
  preheader TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '{"eyebrow":"","title":"","deck":"","blocks":[]}',
  theme TEXT NOT NULL DEFAULT '{"paper":"#f4f0e8","surface":"#fffdf8","ink":"#25241f","accent":"#40533c","font":"serif","width":640}',
  mobile_theme TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','sending','sent','failed')),
  audience_id TEXT REFERENCES audiences(id),
  template_id TEXT REFERENCES templates(id) ON DELETE SET NULL,
  scheduled_at TEXT,
  flow_id TEXT,
  inactivity_days INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX issues_recent ON issues(flow_id, updated_at DESC, id);

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  email TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','subscribed','unsubscribed','bounced')),
  source TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  consent_at TEXT,
  withdrawn_at TEXT,
  unsubscribe_token TEXT NOT NULL UNIQUE,
  confirmation_token TEXT UNIQUE,
  confirmation_expires_at TEXT,
  confirmation_count INTEGER NOT NULL DEFAULT 0,
  last_confirmation_at TEXT,
  confirmation_error TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(audience_id, email)
);
CREATE INDEX members_list_status ON members(audience_id, status, email);
CREATE INDEX members_address ON members(email);

CREATE TABLE suppressions (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('hard-bounce','complaint','bounced')),
  created_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE list_optouts (
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT 'unsubscribe',
  PRIMARY KEY (audience_id, email)
);
CREATE TABLE unsubscribe_links (
  token TEXT PRIMARY KEY,
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  email TEXT NOT NULL
);
CREATE TRIGGER register_unsubscribe_link AFTER INSERT ON members
BEGIN
  INSERT OR IGNORE INTO unsubscribe_links(token, audience_id, email)
  VALUES (NEW.unsubscribe_token, NEW.audience_id, NEW.email);
END;
CREATE TABLE consent_history (
  id TEXT PRIMARY KEY,
  member_id TEXT,
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  email TEXT NOT NULL,
  action TEXT NOT NULL,
  source TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX consent_history_address ON consent_history(audience_id, email, created_at);
CREATE TABLE consent_events (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX consent_event_audience ON consent_events(audience_id, created_at);

CREATE TABLE mailbox (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  headers TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  delivery_id TEXT,
  sender TEXT NOT NULL DEFAULT '',
  receipt TEXT,
  message_key TEXT,
  result TEXT NOT NULL DEFAULT 'accepted'
);
CREATE TABLE signup_limits (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX signup_limits_window ON signup_limits(network, created_at);
CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  repo TEXT COLLATE NOCASE UNIQUE NOT NULL,
  branch TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE assistant_history (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  reply TEXT NOT NULL,
  sources TEXT NOT NULL,
  operation TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE crm_associations (
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  email TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (audience_id, email)
);
CREATE TABLE crm_activity (
  id TEXT PRIMARY KEY,
  audience_id TEXT NOT NULL REFERENCES audiences(id),
  contact_id TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL
);
