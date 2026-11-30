import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, WorkerResponse } from './fixture.mjs';

test('the studio accepts one passkey, supports an independent backup and requires a passkey on return', async (t) => {
  const {
    mf,
    origin,
    db,
    controls,
    owner,
    account,
    post,
    read,
    auth,
    ceremony,
    cdp,
    addDevice,
    device,
    sessionToken,
  } = await fixture(t);
  const base = '/api/studio/passkeys';
  const [first] = await read(base);
  assert.equal(first.name, 'First passkey');
  assert.equal(
    (await post(base + '/' + first.id, undefined, 'DELETE')).status,
    409,
  );
  // Skip the request cooldown to check email setup eligibility after enrollment.
  await db.prepare('DELETE FROM studio_signin_limits').run();
  const deliveries = controls.authMail.length;
  assert.equal(
    (await account('/api/studio/sign-in', { email: owner })).status,
    200,
  );
  assert.equal(controls.authMail.length, deliveries);

  await cdp.send('WebAuthn.removeVirtualAuthenticator', {
    authenticatorId: device.authenticatorId,
  });
  await addDevice();
  const backup = await ceremony('register', auth, 'Backup security key');
  assert.equal(backup.status, 200, await backup.text());
  assert.equal((await read(base)).length, 2);
  assert.equal((await account('/api/studio/sign-out', {}, auth)).status, 200);
  assert.equal(
    (await post('/api/studio/workspaces', undefined, 'GET')).status,
    401,
  );
  const next = sessionToken(await ceremony('sign-in'));
  const signedIn = await mf.dispatchFetch(origin + '/api/studio/session', {
    headers: { cookie: next },
  });
  assert.deepEqual(await signedIn.json(), { email: owner, role: 'owner' });
  assert.equal(
    (await post(base + '/' + first.id, undefined, 'DELETE', { cookie: next }))
      .status,
    200,
  );
  const [remaining] = await (
    await post(base, undefined, 'GET', { cookie: next })
  ).json();
  assert.equal(remaining.name, 'Backup security key');
  assert.equal(
    (
      await post(base + '/' + remaining.id, undefined, 'DELETE', {
        cookie: next,
      })
    ).status,
    409,
  );
});

test('an expired email setup session cannot open a workspace or register its first passkey', async (t) => {
  const { account, post, read, verifyCode, sessionToken, link, db, ceremony } =
    await fixture(t);
  const email = 'first-time-editor@example.org';
  await read('/api/studio/team', { email });
  const setup = sessionToken(await verifyCode(link(email).code));
  await db
    .prepare(
      'UPDATE studio_passkey_setup SET expiresAt=0 WHERE userId=(SELECT id FROM user WHERE email=?)',
    )
    .bind(email)
    .run();
  assert.equal(
    (await post('/api/studio/workspaces', undefined, 'GET', { cookie: setup }))
      .status,
    401,
  );
  assert.equal(
    (await account('/api/studio/passkeys/register/options', {}, setup)).status,
    401,
  );
  assert.equal((await account('/api/studio/sign-in', { email })).status, 200);
  const fresh = sessionToken(await verifyCode(link(email).code));
  const editor = sessionToken(await ceremony('register', fresh));
  assert.deepEqual(
    await (
      await post('/api/studio/session', undefined, 'GET', { cookie: editor })
    ).json(),
    { email, role: 'editor' },
  );
  assert.equal(
    (await account('/api/studio/passkeys/register/options', {}, setup)).status,
    401,
  );
});

test('an operator sets up a passkey and returns through the local sign-in screens', async (t) => {
  const { createServer } = await import('node:net');
  const { preview } = await import('vite');
  const { chromium, expect } = await import('@playwright/test');
  const assetServer = await preview({
    preview: { port: 0, host: '127.0.0.1', open: false },
    logLevel: 'silent',
  });
  t.after(() => assetServer.close());
  const assetOrigin = assetServer.resolvedUrls.local[0];
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://localhost:' + server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const f = await fixture(t, {
    origin,
    authenticate: false,
    assetService: async (request) => {
      const resource = await fetch(
        new URL(new URL(request.url).pathname, assetOrigin),
      );
      return new WorkerResponse(await resource.arrayBuffer(), {
        status: resource.status,
        headers: { 'content-type': resource.headers.get('content-type') },
      });
    },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  await page.goto(origin + '/studio');
  await page.getByRole('link', { name: 'Set up my first passkey' }).click();
  await page.getByLabel('Work email').fill(f.owner);
  await page.getByRole('button', { name: 'Send setup code' }).click();
  await page.getByLabel('Setup code').waitFor();
  await page.getByLabel('Setup code').fill(f.link(f.owner).code);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await page.getByRole('button', { name: 'Create passkey' }).waitFor();
  await page.goto(origin + '/sign-in');
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await page.getByRole('button', { name: 'Continue to studio' }).click();
  await page.goto(origin + '/studio/settings/profile');
  await expect(page.getByRole('region', { name: 'Passkeys' })).toContainText(
    'First passkey',
  );
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(
    page.getByRole('button', { name: 'Account menu' }),
  ).toBeVisible();
  assert.equal(f.controls.authMail.length, 1);
});
