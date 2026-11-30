DROP INDEX member_one_owner;
CREATE INDEX member_owners ON member(organizationId) WHERE role='owner';

CREATE TRIGGER member_keep_owner_on_update
BEFORE UPDATE OF role, organizationId ON member
WHEN OLD.role='owner' AND (NEW.role<>'owner' OR NEW.organizationId<>OLD.organizationId)
  AND NOT EXISTS (
    SELECT 1 FROM member JOIN user ON user.id=member.userId
    WHERE organizationId=OLD.organizationId AND member.id<>OLD.id
      AND role='owner' AND user.emailVerified=1
  )
BEGIN
  SELECT RAISE(ABORT, 'workspace_last_owner');
END;

CREATE TRIGGER member_keep_owner_on_delete
BEFORE DELETE ON member
WHEN OLD.role='owner'
  AND EXISTS (SELECT 1 FROM organization WHERE id=OLD.organizationId)
  AND NOT EXISTS (
    SELECT 1 FROM member JOIN user ON user.id=member.userId
    WHERE organizationId=OLD.organizationId AND member.id<>OLD.id
      AND role='owner' AND user.emailVerified=1
  )
BEGIN
  SELECT RAISE(ABORT, 'workspace_last_owner');
END;

CREATE TABLE workspace_role_changes (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  member_email TEXT NOT NULL,
  previous_role TEXT NOT NULL CHECK(previous_role IN ('owner','editor')),
  next_role TEXT CHECK(next_role IN ('owner','editor')),
  changed_at TEXT NOT NULL
);
CREATE INDEX workspace_role_changes_recent ON workspace_role_changes(organization_id, changed_at DESC);
