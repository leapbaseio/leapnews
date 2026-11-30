import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Webhook } from 'standardwebhooks';
import { fixture } from './fixture.mjs';

const reader = 'shared-reader@example.net';

async function campaign(f, workspace, db) {
  const api = '/api/w/' + workspace;
  const list = await f.read(api + '/audiences', { name: 'Dispatch' });
  await f.read(api + '/audiences/' + list.id + '/members', {
    email: reader,
    status: 'subscribed',
    evidence: 'Confirmed at the synthetic test registration.',
  });
  const issue = await f.read(api + '/issues', {
    audienceId: list.id,
    subject: 'Ambiguous handoff',
  });
  const path = api + '/issues/' + issue.id;
  await f.read(
    path,
    {
      revision: issue.revision,
      content: {
        title: workspace + ' edition',
        eyebrow: '',
        deck: '',
        blocks: [
          { id: 'note', kind: 'text', text: workspace + ' editorial copy' },
        ],
      },
    },
    'PATCH',
  );
  await f.read(path + '/send', {});
  // Both databases can legitimately hold the same local delivery identifier.
  const id = await db
    .prepare('SELECT id FROM deliveries WHERE issue_id=?')
    .bind(issue.id)
    .first('id');
  await db.batch([
    db.prepare("UPDATE deliveries SET id='same-delivery' WHERE id=?").bind(id),
    db
      .prepare(
        "UPDATE delivery_jobs SET id='delivery-same-delivery',ref='same-delivery' WHERE kind='delivery' AND ref=?",
      )
      .bind(id),
  ]);
  return path;
}

function callback(f, path, secret, message, eventId) {
  const now = new Date();
  const body = JSON.stringify({
    type: 'email.bounced',
    created_at: now.toISOString(),
    data: {
      to: message.body.to,
      email_id: message.id,
      tags: message.body.tags,
      bounce: { type: 'Permanent' },
    },
  });
  return f.mf.dispatchFetch(f.origin + path, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'svix-id': eventId,
      'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
      'svix-signature': new Webhook(secret).sign(eventId, now, body),
    },
  });
}

test('publication jobs with identical recipient and local ID isolate provider keys, callbacks and retries', async (t) => {
  const f = await fixture(t, { workspace: true, openAI: true, gitHub: true });
  const base = '/api/w/default';
  const north = '/api/w/north';
  const hook = '/api/resend/webhook';
  const northHook = '/p/north' + hook;
  assert.deepEqual(await f.read(base + '/settings/senders'), {
    domains: ['example.org'],
  });
  assert.deepEqual(await f.read(north + '/settings/senders'), {
    domains: ['north.example.org'],
  });
  assert.equal(
    (await f.read(north + '/tracking')).endpoint,
    f.origin + northHook,
  );
  assert.equal((await f.read(base + '/tracking')).endpoint, f.origin + hook);
  const settings = await f.read(north + '/settings');
  assert.equal(settings.assistantAvailable, false);
  assert.equal(settings.githubSourceRepo, null);
  assert.equal(
    (await f.post(north + '/sources', undefined, 'GET')).status,
    404,
  );
  assert.equal((await f.post(north + '/assistant', {}, 'POST')).status, 404);

  await f.read(
    base + '/settings',
    { senderName: 'Original', senderEmail: 'letters@example.org' },
    'PATCH',
  );
  const [baseIssue, northIssue] = await Promise.all([
    campaign(f, 'default', f.db),
    campaign(f, 'north', f.northDb),
  ]);
  // A broken installation-publication mail runtime must not starve the next publication.
  await f.db.prepare("UPDATE mail_runtime SET mode='capture' WHERE id=1").run();
  const broken = await f.post('/test-cron', {});
  assert.equal(broken.status, 500);
  assert.deepEqual(
    f.attempts.map((a) => a.providerKey),
    ['north-fixture-only'],
  );
  await f.db.prepare("UPDATE mail_runtime SET mode='resend' WHERE id=1").run();
  await f.cron();
  assert.equal(f.attempts.length, 2);
  const first = f.attempts.find((r) => r.providerKey === 'fixture-only');
  const second = f.attempts.find((r) => r.providerKey === 'north-fixture-only');
  assert.match(first.body.from, /<letters@example\.org>$/);
  assert.match(second.body.from, /<studio@north\.example\.org>$/);
  assert.match(first.body.html, /default editorial copy/);
  assert.match(second.body.html, /north editorial copy/);
  assert.match(first.body.headers['List-Unsubscribe'], /\.org\/unsubscribe\//);
  assert.match(
    second.body.headers['List-Unsubscribe'],
    /\.org\/p\/north\/unsubscribe\//,
  );
  assert.equal(first.key, 'same-delivery');
  assert.notEqual(second.key, first.key);
  const report = async (path) => (await f.read(path + '/report')).recipients[0];
  assert.equal((await report(baseIssue)).status, 'uncertain');
  assert.equal((await report(northIssue)).status, 'uncertain');
  const sentNorth = f.captured.get(second.key);
  const sentDefault = f.captured.get(first.key);
  assert.notEqual(sentNorth.id, sentDefault.id);

  const event = 'msg_' + randomUUID();
  assert.equal(
    (await callback(f, hook, f.northSecret, sentNorth, event)).status,
    401,
  );
  // A shared team can sign the same broadcast event for each of its endpoints.
  assert.deepEqual(
    await (await callback(f, hook, f.secret, sentNorth, event)).json(),
    { ignored: true },
  );
  assert.deepEqual(
    await (
      await callback(f, northHook, f.northSecret, sentDefault, event)
    ).json(),
    { ignored: true },
  );
  assert.equal((await report(baseIssue)).providerId, null);
  assert.equal((await report(northIssue)).providerId, null);
  for (let replay = 0; replay < 2; replay++) {
    assert.equal(
      (await callback(f, northHook, f.northSecret, sentNorth, event)).status,
      200,
    );
  }
  assert.equal((await report(northIssue)).providerId, sentNorth.id);
  assert.equal(
    await f.northDb
      .prepare('SELECT count(*) AS n FROM provider_events')
      .first('n'),
    1,
  );
  assert.equal(
    await f.db.prepare('SELECT count(*) AS n FROM suppressions').first('n'),
    0,
  );
  assert.equal(
    await f.northDb
      .prepare('SELECT reason FROM suppressions WHERE email=?')
      .bind(reader)
      .first('reason'),
    'hard-bounce',
  );

  await f.db
    .prepare(
      "UPDATE delivery_jobs SET due_at='2000-01-01T00:00:00.000Z' WHERE id='delivery-same-delivery'",
    )
    .run();
  await f.cron();
  assert.deepEqual(
    f.attempts.filter((a) => a.providerKey === first.providerKey),
    [first, first],
  );
  assert.deepEqual(
    f.attempts.filter((a) => a.providerKey === second.providerKey),
    [second],
  );
  assert.equal((await report(baseIssue)).providerId, sentDefault.id);

  // Even a full-access shared Resend team key cannot send the other publication’s domain.
  await f.read(
    north + '/settings',
    { senderName: 'North', senderEmail: 'letters@example.org' },
    'PATCH',
  );
  const denied = await f.post(northIssue + '/test', { email: reader });
  assert.equal(denied.status, 409);
  assert.match((await denied.json()).error, /not assigned/);
  const signup = await f.post('/p/north/api/subscribe', {
    email: 'new-reader@example.net',
  });
  assert.equal(signup.status, 200, await signup.text());
  assert.equal(f.attempts.length, 3);
  assert.equal(
    await f.northDb
      .prepare("SELECT count(*) AS n FROM mailbox WHERE kind='confirmation'")
      .first('n'),
    0,
  );
});

test('a publication without a Resend key can edit drafts and cannot hand off mail', async (t) => {
  const f = await fixture(t, { workspace: true, northResendKey: false });
  const api = '/api/w/north';
  const settings = await f.read(api + '/settings');
  assert.equal(settings.transport, 'disconnected');
  const issue = await f.read(api + '/issues', {
    subject: 'Draft before onboarding',
  });
  const send = await f.post(api + '/issues/' + issue.id + '/test', {
    email: reader,
  });
  assert.equal(send.status, 503);
  const signup = await f.post('/p/north/api/subscribe', { email: reader });
  assert.equal(signup.status, 200, await signup.text());
  await f.cron();
  assert.equal(f.attempts.length, 0);
  assert.equal(
    await f.northDb.prepare('SELECT count(*) AS n FROM mailbox').first('n'),
    0,
  );
});

test('enabling workspace sender limits preserves a frozen legacy handoff and rejects a second From address', async (t) => {
  const f = await fixture(t, { workspace: true });
  await f.read(
    '/api/settings',
    { senderName: 'Fieldnotes, Inc.', senderEmail: 'letters@example.org' },
    'PATCH',
  );
  const [original, north] = await Promise.all([
    campaign(f, 'default', f.db),
    campaign(f, 'north', f.northDb),
  ]);

  // This payload was frozen and accepted by Resend before workspace sender lists existed.
  // Locally the original response was lost, so the same provider key and bytes must be replayed.
  const from = 'Fieldnotes, Inc. <letters@example.org>';
  const subject = 'Prior edition';
  const html = '<p>Original saved copy.</p>';
  const headers = {
    'List-Unsubscribe': '<https://newsletter.example.org/unsubscribe/original>',
  };
  const key = 'same-delivery';
  const receipt = randomUUID();
  const prior = {
    from,
    to: [reader],
    subject,
    html,
    headers,
    tags: [{ name: 'delivery', value: key }],
  };
  f.captured.set(key, { id: receipt, body: prior });
  const stageRetry = (db, from) =>
    db
      .prepare(
        "UPDATE deliveries SET status='uncertain',attempts=1,cycle_attempts=1,first_attempt_at=?,subject=?,html=?,headers=? WHERE id=?",
      )
      .bind(
        new Date().toISOString(),
        subject,
        html,
        JSON.stringify({ From: from, To: reader, ...headers }),
        key,
      )
      .run();
  await Promise.all([
    stageRetry(f.db, from),
    stageRetry(
      f.northDb,
      'letters@example.org, North Journal <letters@north.example.org>',
    ),
  ]);
  await f.cron();
  assert.deepEqual(f.attempts, [
    { body: prior, key, providerKey: 'fixture-only' },
  ]);
  assert.equal(
    (await f.read(original + '/report')).recipients[0].providerId,
    receipt,
  );
  const rejected = (await f.read(north + '/report')).recipients[0];
  assert.equal(rejected.providerId, null);
  assert.match(rejected.detail, /not assigned/);
});
