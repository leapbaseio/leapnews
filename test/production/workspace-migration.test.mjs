import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

test('workspace migration preserves installed publication and identity records', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  for (const file of (await readdir('migrations'))
    .filter((name) => /^00(?:0[1-9]|1[0-2])_/.test(name))
    .sort())
    db.exec(await readFile('migrations/' + file, 'utf8'));
  db.exec(await readFile('test/fixtures/publication.sql', 'utf8'));
  db.exec(`
    INSERT INTO studio_members VALUES
      ('Owner@example.org','owner',10,NULL,11),
      ('active@example.org','editor',20,NULL,21),
      ('pending@example.org','editor',30,40,NULL),
      ('expired@example.org','editor',1,2,NULL);
    INSERT INTO user VALUES ('user-1','First owner','Owner@example.org',1,NULL,1,1);
    INSERT INTO user VALUES ('user-2','Active editor','active@example.org',1,NULL,1,1);
    INSERT INTO session VALUES ('session-1',999,'existing-session',1,1,NULL,NULL,'user-1');
    INSERT INTO verification VALUES ('verify-1','existing-code','value',999,1,1);
    INSERT INTO deliveries
      (id,issue_id,audience_id,member_id,kind,email,unsubscribe_token,keep_token,snapshot,status,provider_id,created_at)
      VALUES('delivery-1','issue-shelf','fieldnotes-readers','sample-mira','broadcast','mira@example.test',
        'fixture-optout-mira','existing-keep','{}','accepted','receipt-1','2030-04-01');
    INSERT INTO provider_events VALUES('event-1','delivery-1','delivered','2030-04-01','2030-04-01','receive-1');
    UPDATE issues SET status='scheduled',scheduled_at='2030-04-17' WHERE id='issue-print-table';
    INSERT INTO issue_schedules(issue_id,job_id,audience_id,sender_email,origin,at)
      VALUES('issue-print-table','booking-1','fieldnotes-readers','letters@example.org','https://news.example.org','2030-04-17');
    INSERT INTO delivery_jobs(id,kind,ref,due_at) VALUES
      ('booking-1','schedule','issue-print-table','2030-04-17');
    INSERT INTO deliveries
      (id,issue_id,audience_id,member_id,kind,email,unsubscribe_token,snapshot,status,attempts,resend_key,first_attempt_at,html,headers,created_at)
      VALUES('delivery-2','issue-shelf','fieldnotes-readers','sample-theo','broadcast','theo@example.test',
        'fixture-optout-theo','{}','uncertain',1,'existing-retry-key','2030-04-14','<p>Existing copy</p>','{"To":"theo@example.test"}','2030-04-14');
    UPDATE delivery_jobs SET due_at='2030-04-15' WHERE id='delivery-delivery-2';
    UPDATE settings SET logo='/media/existing-logo.png' WHERE id=1;
  `);
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name<>'studio_members'",
    )
    .all()
    .map((row) => row.name);
  const selects = tables.map((name) => {
    const columns = db
      .prepare('PRAGMA table_info("' + name + '")')
      .all()
      .map((r) => '"' + r.name + '"');
    return [
      name,
      db.prepare(
        'SELECT ' + columns.join(',') + ' FROM "' + name + '" ORDER BY rowid',
      ),
    ];
  });
  const snapshot = () =>
    Object.fromEntries(selects.map(([name, query]) => [name, query.all()]));
  const before = snapshot();
  before.user[0].email = 'owner@example.org';
  db.exec(await readFile('migrations/0013_workspace_memberships.sql', 'utf8'));
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(
    db
      .prepare('SELECT id FROM organization')
      .all()
      .map((r) => r.id),
    ['default'],
  );
  assert.deepEqual(
    db
      .prepare('SELECT userId,role,createdAt FROM member ORDER BY userId')
      .all()
      .map(Object.values),
    [
      ['user-1', 'owner', new Date(11).toISOString()],
      ['user-2', 'editor', new Date(21).toISOString()],
    ],
  );
  assert.deepEqual(
    db
      .prepare(
        'SELECT email,role,status,createdAt,expiresAt FROM invitation ORDER BY email',
      )
      .all()
      .map(Object.values),
    [
      [
        'expired@example.org',
        'editor',
        'pending',
        new Date(1).toISOString(),
        new Date(2).toISOString(),
      ],
      [
        'pending@example.org',
        'editor',
        'pending',
        new Date(30).toISOString(),
        new Date(40).toISOString(),
      ],
    ],
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS n FROM sqlite_master WHERE name='studio_members'",
      )
      .get().n,
    0,
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.exec(
    "INSERT INTO organization(id,slug,name,createdAt) VALUES('north','north','North','2026-11-29')",
  );
  db.exec(
    "INSERT INTO member VALUES('m-n1','north','user-1','editor','2026-11-29'),('m-n2','north','user-2','owner','2026-11-29')",
  );
  assert.throws(
    () => db.exec("UPDATE member SET role='owner' WHERE id='m-n1'"),
    /UNIQUE/,
  );
  assert.throws(
    () =>
      db.exec(
        "INSERT INTO member VALUES('m-x','unknown','user-1','editor','2026-11-29')",
      ),
    /FOREIGN KEY/,
  );
});
