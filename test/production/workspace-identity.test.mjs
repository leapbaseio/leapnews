import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './fixture.mjs';

test('one verified identity receives scoped invitations, roles and revocation', async (t) => {
  const {
    db,
    mf,
    origin,
    auth,
    owner,
    read,
    post,
    controls,
    link,
    confirm,
    sessionToken,
  } = await fixture(t, { workspace: true });
  const spaces = '/api/studio/workspaces';
  const north = '/api/w/north/studio';
  const original = '/api/w/default/studio';
  assert.deepEqual(await read(spaces), [
    { id: 'default', publication: 'The Fieldnotes', role: 'owner' },
    { id: 'north', publication: 'North Journal', role: 'owner' },
  ]);
  // The plugin handler is server-only. Clients cannot enroll in an organization
  // or give themselves a role through the underlying Better Auth endpoints.
  for (const action of [
    'create',
    'add-member',
    'update-member-role',
    'invite-member',
    'set-active',
  ]) {
    assert.equal(
      (
        await post('/api/auth/organization/' + action, {
          organizationId: 'north',
          role: 'owner',
        })
      ).status,
      404,
    );
  }

  const editor = 'north-editor@example.org';
  assert.equal((await post(north + '/team', { email: editor })).status, 201);
  assert.match(controls.authMail.at(-1).html, /North Journal/);
  const cookie = sessionToken(await confirm(link(editor).code));
  const get = (path) =>
    mf.dispatchFetch(origin + path, { headers: { cookie } });
  assert.deepEqual(await (await get(spaces)).json(), [
    { id: 'north', publication: 'North Journal', role: 'editor' },
  ]);
  assert.deepEqual(await (await get(north + '/session')).json(), {
    email: editor,
    role: 'editor',
  });
  assert.equal((await get('/api/issues')).status, 403);
  assert.equal((await get(original + '/session')).status, 403);
  assert.equal((await get(north + '/team')).status, 403);
  assert.deepEqual(await read(original + '/team'), [
    { email: owner, role: 'owner', status: 'active' },
  ]);
  assert.ok(
    (await read(north + '/team')).some(
      (m) => m.email === editor && m.status === 'active',
    ),
  );

  // The same account can be an owner in one workspace and an editor in another.
  await db.batch([
    db
      .prepare(
        "UPDATE member SET role='editor' WHERE organizationId='north' AND userId=(SELECT id FROM user WHERE email=?)",
      )
      .bind(owner),
    db
      .prepare(
        "UPDATE member SET role='owner' WHERE organizationId='north' AND userId=(SELECT id FROM user WHERE email=?)",
      )
      .bind(editor),
  ]);
  assert.equal((await get(north + '/team')).status, 200);
  assert.equal((await post(north + '/team', undefined, 'GET')).status, 403);
  assert.equal((await post(original + '/team', { email: editor })).status, 201);
  assert.match(controls.authMail.at(-1).html, /The Fieldnotes/);
  const profile = await post(
    '/api/studio/profile',
    { name: 'Morgan' },
    'PATCH',
    { cookie },
  );
  assert.equal(profile.status, 200);
  assert.deepEqual(await (await get(north + '/session')).json(), {
    email: editor,
    role: 'owner',
    name: 'Morgan',
  });
  assert.deepEqual(await (await get(original + '/session')).json(), {
    email: editor,
    role: 'editor',
    name: 'Morgan',
  });
  assert.equal(
    (await post(original + '/team/' + editor, undefined, 'DELETE')).status,
    200,
  );
  assert.equal((await get(original + '/session')).status, 403);
  assert.equal((await get(north + '/team')).status, 200);
  assert.deepEqual(
    (await (await get(spaces)).json()).map((w) => w.id),
    ['north'],
  );

  const pending = 'invited@example.org';
  assert.equal(
    (await post(north + '/team', { email: pending }, 'POST', { cookie }))
      .status,
    201,
  );
  await db
    .prepare(
      "UPDATE invitation SET expiresAt=? WHERE organizationId='north' AND email=?",
    )
    .bind(new Date(Date.now() - 1000).toISOString(), pending)
    .run();
  assert.equal((await confirm(link(pending).code)).ok, false);
  const team = await (await get(north + '/team')).json();
  assert.ok(team.some((m) => m.email === pending && m.status === 'expired'));
  assert.equal(
    (await post(north + '/team/' + owner, undefined, 'DELETE', { cookie }))
      .status,
    200,
  );
  assert.equal(
    (await post(north + '/session', undefined, 'GET', { cookie: auth })).status,
    403,
  );
  assert.equal(
    (await post(original + '/team', undefined, 'GET', { cookie: auth })).status,
    200,
  );
});

test('code sign-in reuses a migrated mixed-case owner account and its profile', async (t) => {
  const { db, read } = await fixture(t, {
    beforeWorkspaceMigration: async (database) => {
      const now = new Date().toISOString();
      await database
        .prepare(
          "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES('original-owner','Morgan','Owner@example.org',1,?,?)",
        )
        .bind(now, now)
        .run();
    },
  });
  assert.deepEqual(await read('/api/w/default/studio/session'), {
    email: 'owner@example.org',
    role: 'owner',
    name: 'Morgan',
  });
  assert.deepEqual(
    (await db.prepare('SELECT id,email FROM user').all()).results,
    [{ id: 'original-owner', email: 'owner@example.org' }],
  );
});
