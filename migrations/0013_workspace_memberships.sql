-- Better Auth's organization plugin uses this registry and these membership tables.
CREATE TABLE organization (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id) BETWEEN 1 AND 31 AND id GLOB '[a-z]*' AND id NOT GLOB '*[^a-z0-9]*'),
  slug TEXT NOT NULL UNIQUE CHECK(slug=id),
  name TEXT NOT NULL, logo TEXT, metadata TEXT, createdAt TEXT NOT NULL
);
INSERT INTO organization(id,slug,name,createdAt)
SELECT 'default','default',publication,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM settings WHERE id=1;
ALTER TABLE session ADD COLUMN activeOrganizationId TEXT REFERENCES organization(id) ON DELETE SET NULL;

CREATE TABLE member (
  id TEXT PRIMARY KEY NOT NULL,
  organizationId TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner','editor')), createdAt TEXT NOT NULL,
  UNIQUE(organizationId,userId)
);
CREATE UNIQUE INDEX member_one_owner ON member(organizationId) WHERE role='owner';
CREATE INDEX member_user ON member(userId,organizationId);
CREATE TABLE invitation (
  id TEXT PRIMARY KEY NOT NULL,
  organizationId TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE, role TEXT NOT NULL CHECK(role='editor'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','canceled')),
  expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL,
  -- The old allow-list did not record an inviter. New invitations use the plugin's inviterId.
  inviterId TEXT REFERENCES user(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX invitation_pending ON invitation(organizationId,email) WHERE status='pending';
CREATE INDEX invitation_recipient ON invitation(email,status,expiresAt);

-- Better Auth compares a normalized sign-in address to user.email exactly.
-- Retain the user ID referenced by existing sessions and provider accounts.
UPDATE user SET email=lower(email) WHERE email<>lower(email);

-- Assign a member to every existing owner and joined editor. An owner provisioned
-- before first sign-in gets an unverified user and must still verify their mailbox.
INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt)
SELECT lower(hex(randomblob(16))),'',lower(s.email),0,
  strftime('%Y-%m-%dT%H:%M:%fZ',s.invited_at/1000.0,'unixepoch'),
  strftime('%Y-%m-%dT%H:%M:%fZ',s.invited_at/1000.0,'unixepoch')
FROM studio_members s WHERE (s.role='owner' OR s.joined_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM user u WHERE u.email=s.email COLLATE NOCASE);
INSERT INTO member(id,organizationId,userId,role,createdAt)
SELECT lower(hex(randomblob(16))), 'default', u.id, s.role,
  strftime('%Y-%m-%dT%H:%M:%fZ',coalesce(s.joined_at,s.invited_at)/1000.0,'unixepoch')
FROM studio_members s JOIN user u ON u.email=s.email COLLATE NOCASE
WHERE s.role='owner' OR s.joined_at IS NOT NULL;
INSERT INTO invitation(id,organizationId,email,role,status,expiresAt,createdAt)
SELECT lower(hex(randomblob(16))),'default',lower(email),'editor','pending',
  strftime('%Y-%m-%dT%H:%M:%fZ',coalesce(expires_at,0)/1000.0,'unixepoch'),
  strftime('%Y-%m-%dT%H:%M:%fZ',invited_at/1000.0,'unixepoch')
FROM studio_members WHERE role='editor' AND joined_at IS NULL;
DROP TABLE studio_members;
