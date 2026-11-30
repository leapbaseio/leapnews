import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './fixture.mjs';

test('scoped signup, confirmation, withdrawal and notice replay respect the publication', async (t) => {
  const f = await fixture(t, { workspace: true });
  const email = 'shared-reader@example.net';
  await f.read(
    '/api/w/default/settings',
    { senderName: 'Original', senderEmail: 'mail@example.org' },
    'PATCH',
  );
  await f.read('/api/w/north/settings', { senderName: 'North, Inc.' }, 'PATCH');
  const send = (prefix, address) =>
    f.mf.dispatchFetch(f.origin + prefix + '/api/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: address }),
    });
  const status = (db) =>
    db
      .prepare('SELECT status FROM members WHERE email=?')
      .bind(email)
      .first('status');
  assert.equal((await send('', email)).status, 200);
  assert.equal((await send('/p/north', email)).status, 200);
  const [original, north] = f.attempts.map((attempt) => attempt.body);
  assert.match(north.from, /^"North, Inc\." <studio@north\.example\.org>$/);
  const confirm = (mail) => new URL(mail.html.match(/href="([^"]+)"/)[1]);
  const withdraw = (mail) =>
    new URL(mail.headers['List-Unsubscribe'].slice(1, -1));
  assert.match(confirm(original).pathname, /^\/confirm\//);
  assert.match(confirm(north).pathname, /^\/p\/north\/confirm\//);
  assert.match(withdraw(north).pathname, /^\/p\/north\/unsubscribe\//);
  const landing = await f.mf.dispatchFetch(confirm(north).href);
  assert.ok(
    (await landing.text()).includes('action="' + confirm(north).pathname + '"'),
  );
  assert.equal(
    (await f.mf.dispatchFetch(confirm(north).href, { method: 'POST' })).status,
    200,
  );
  assert.equal(await status(f.northDb), 'subscribed');
  assert.equal(await status(f.db), 'pending');
  assert.equal(
    (await f.mf.dispatchFetch(withdraw(north).href, { method: 'POST' })).status,
    200,
  );
  assert.equal(await status(f.northDb), 'unsubscribed');
  assert.equal(await status(f.db), 'pending');
  assert.equal(
    (await f.mf.dispatchFetch(confirm(original).href, { method: 'POST' }))
      .status,
    200,
  );
  assert.equal(await status(f.db), 'subscribed');

  // Simulate reloading a previously attempted notice after the installation
  // reassigned its former sender domain. The original handoff is still uncertain.
  f.controls.emailFailure = () => ({ status: 503, name: 'server_error' });
  const later = 'retry-reader@example.net';
  assert.equal((await send('/p/north', later)).status, 200);
  const notice = await f.northDb
    .prepare('SELECT id,headers,result FROM mailbox WHERE recipient=?')
    .bind(later)
    .first();
  assert.equal(notice.result, 'pending-response');
  const headers = {
    ...JSON.parse(notice.headers),
    From: 'Earlier sender <former@example.org>',
  };
  await f.northDb
    .prepare('UPDATE mailbox SET headers=?,provider_due_at=? WHERE id=?')
    .bind(
      JSON.stringify(headers),
      new Date(Date.now() - 60000).toISOString(),
      notice.id,
    )
    .run();
  const count = f.attempts.length;
  await f.cron();
  assert.equal(f.attempts.length, count);
  const replay = await f.northDb
    .prepare('SELECT result,provider_due_at FROM mailbox WHERE id=?')
    .bind(notice.id)
    .first();
  assert.deepEqual(replay, { result: 'unresolved', provider_due_at: null });
});
