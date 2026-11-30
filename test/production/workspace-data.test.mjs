import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './fixture.mjs';

const audience = 'fieldnotes-readers';
const email = 'reader@example.net';
const originalContact = 'con_' + 'a'.repeat(32);
const confirmation = 'b'.repeat(32);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aI4sAAAAASUVORK5CYII=',
  'base64',
);

async function seedOriginalPublication(db, images) {
  const created = new Date().toISOString();
  const expiry = new Date(Date.now() + 86400_000).toISOString();
  await db.batch([
    db.prepare("INSERT INTO mail_runtime(id,mode) VALUES(1,'resend')"),
    db
      .prepare(
        "INSERT INTO members(id,audience_id,email,source,unsubscribe_token,confirmation_token,confirmation_expires_at,created_at) VALUES('reader',?,?,'signup-pending',?,?,?,?)",
      )
      .bind(audience, email, originalContact, confirmation, expiry, created),
    db
      .prepare(
        'INSERT INTO legacy_keep_links(token,audience_id,email,member_id) VALUES(?,?,?,?)',
      )
      .bind(originalContact, audience, email, 'reader'),
  ]);
  await images.put('before-upgrade.png', png, {
    httpMetadata: { contentType: 'image/png' },
  });
}

test('old subscriber actions and media still belong to the original publication after upgrade', async (t) => {
  const { mf, origin, read, auth, db } = await fixture(t, {
    workspace: true,
    beforeWorkspaceMigration: seedOriginalPublication,
  });
  const publicFetch = (path, init) => mf.dispatchFetch(origin + path, init);
  const north = '/api/w/north';
  const list = '/audiences/' + audience + '/members';
  await read(north + list, {
    email,
    status: 'subscribed',
    evidence: 'Permission recorded at the North Journal desk.',
  });
  const status = async (id) =>
    (await read('/api/w/' + id + list)).find((row) => row.email === email)
      .status;

  for (const [query, target] of [
    ['/api/confirm?token=' + confirmation, '/confirm/' + confirmation],
    ['/api/keep?c=' + originalContact, '/keep/' + originalContact],
    [
      '/api/unsubscribe?c=' + originalContact,
      '/unsubscribe/' + originalContact,
    ],
  ]) {
    const redirect = await publicFetch(query, { redirect: 'manual' });
    assert.equal(redirect.status, 307);
    assert.equal(redirect.headers.get('location'), target);
    assert.equal((await publicFetch(target)).status, 200);
    if (target.startsWith('/confirm/')) {
      assert.equal(await status('default'), 'pending');
      assert.equal((await publicFetch(target, { method: 'POST' })).status, 200);
      assert.equal(await status('default'), 'subscribed');
    }
  }
  assert.equal(
    (await publicFetch('/unsubscribe/' + originalContact, { method: 'POST' }))
      .status,
    200,
  );
  assert.equal(await status('default'), 'unsubscribed');
  assert.equal(await status('north'), 'subscribed');

  for (const prefix of ['', '/p/north']) {
    const widget = await publicFetch(prefix + '/widget.js');
    assert.equal(widget.status, 200);
    assert.ok((await widget.text()).includes(prefix + '/signup'));
    const page = await publicFetch(prefix + '/signup?audienceId=' + audience);
    assert.ok(
      (await page.text()).includes('action="' + prefix + '/api/subscribe"'),
    );
  }
  const legacyImage = await publicFetch('/media/before-upgrade.png');
  assert.equal(legacyImage.status, 200);
  assert.deepEqual(Buffer.from(await legacyImage.arrayBuffer()), png);
  assert.equal(
    (await publicFetch('/p/north/media/before-upgrade.png')).status,
    404,
  );
  const form = new FormData();
  form.set('file', new Blob([png], { type: 'image/png' }), 'proof.png');
  const multipart = new Response(form);
  const uploaded = await publicFetch(north + '/images', {
    method: 'POST',
    headers: {
      cookie: auth,
      'content-type': multipart.headers.get('content-type'),
    },
    body: await multipart.arrayBuffer(),
  });
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const { url } = await uploaded.json();
  assert.match(url, /^\/p\/north\/media\//);
  assert.deepEqual(
    Buffer.from(await (await publicFetch(url)).arrayBuffer()),
    png,
  );
  assert.equal((await publicFetch(url.slice('/p/north'.length))).status, 404);

  await db.prepare("DELETE FROM organization WHERE id='default'").run();
  assert.equal((await publicFetch('/signup')).status, 404);
  assert.equal((await publicFetch('/media/before-upgrade.png')).status, 404);
  assert.equal((await publicFetch('/p/north/signup')).status, 200);
});

test('private publication routes resolve the requested workspace for every resource', async (t) => {
  const { read, post, origin, mf } = await fixture(t, {
    workspace: true,
    openAI: true,
    gitHub: true,
  });
  const home = '/api/w/default',
    north = '/api/w/north';
  const [defaultSettings, northSettings] = await Promise.all([
    read(home + '/settings'),
    read(north + '/settings'),
  ]);
  assert.equal(defaultSettings.assistantProvider, 'openai');
  assert.ok(defaultSettings.githubSourceRepo);
  assert.equal(northSettings.assistantProvider, null);
  assert.equal(northSettings.githubSourceRepo, null);
  assert.equal(
    (await post(north + '/assistant', { prompt: 'Draft a title' })).status,
    404,
  );
  assert.equal((await post(north + '/sources', undefined, 'GET')).status, 404);

  const list = await read(home + '/audiences', { name: 'Original audience' });
  const issue = await read(home + '/issues', {
    audienceId: list.id,
    subject: 'Original edition',
  });
  const template = await read(home + '/templates', {
    issueId: issue.id,
    name: 'Original layout',
  });
  const flow = await read(home + '/flows', {
    name: 'Original welcome',
    audienceId: list.id,
  });
  for (const suffix of [
    '/issues/' + issue.id,
    '/issues/' + issue.id + '/report',
    '/templates/' + template.id + '/preview',
    '/audiences/' + list.id + '/export',
    '/flows/' + flow.id,
  ]) {
    assert.equal(
      (await post(home + suffix, undefined, 'GET')).status,
      200,
      suffix,
    );
    assert.equal(
      (await post(north + suffix, undefined, 'GET')).status,
      404,
      suffix,
    );
  }
  assert.equal(
    (await post(north + '/issues', { audienceId: list.id })).status,
    404,
  );
  assert.equal(
    (await read(north + '/templates')).some((row) => row.id === template.id),
    false,
  );
  assert.equal((await read(north + '/issues')).length, 0);
  for (const path of [
    '/p/north/api/settings',
    '/p/north/api/studio/team',
    '/p/north/api/issues/' + issue.id,
  ]) {
    assert.equal((await mf.dispatchFetch(origin + path)).status, 404);
  }
});
