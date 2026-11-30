import assert from 'node:assert/strict';
import test from 'node:test';
import { Webhook } from 'standardwebhooks';
import { fixture, WorkerResponse } from './fixture.mjs';

test('only an owner can connect providers, and signed delivery results stay in their workspace', async (t) => {
  const f = await fixture(t, {
    workspace: true,
    studioConnections: true,
    northResendKey: false,
  });
  const path = '/api/w/north/settings/connections';
  const original = '/api/w/default/settings/connections';
  const status = () => f.read(path);
  assert.equal((await status()).available, true);
  assert.equal((await status()).resend.source, null);
  assert.equal((await f.read(original)).resend.source, 'installation');

  const key = 'sk-studio_fixture_key_only';
  const model = 'fixture-model';
  const unknown = { key, model };
  assert.equal(
    (
      await f.post(path + '/openai', unknown, 'PUT', {
        origin: 'https://foreign.example.org',
      })
    ).status,
    403,
  );
  const editor = 'editor@example.org';
  await f.read('/api/w/north/studio/team', { email: editor });
  const editorCookie = f.sessionToken(await f.confirm(f.link(editor).code));
  const editorHeaders = { cookie: editorCookie };
  assert.equal(
    (await f.post(path, undefined, 'GET', editorHeaders)).status,
    403,
  );
  assert.equal(
    (await f.post(path + '/openai', unknown, 'PUT', editorHeaders)).status,
    403,
  );

  f.controls.openAIResponse = () => WorkerResponse.json({}, { status: 401 });
  const invalid = await f.post(path + '/openai', unknown, 'PUT');
  assert.equal(invalid.status, 503, await invalid.text());
  assert.equal((await status()).openai.source, null);
  f.controls.openAIResponse = () =>
    WorkerResponse.json({ status: 'completed' });
  await f.read(path + '/openai', unknown, 'PUT');
  assert.deepEqual((await status()).openai, { model, source: 'studio' });
  assert.equal(JSON.stringify(await status()).includes(key), false);
  assert.equal(
    await f.northDb
      .prepare(
        "SELECT encrypted_key FROM studio_connections WHERE provider='openai'",
      )
      .first('encrypted_key')
      .then((value) => value.includes(key)),
    false,
  );
  assert.equal((await f.read('/api/w/north/settings')).assistantModel, model);
  assert.equal((await f.read(original)).openai.source, null);
  const otherCipher = await f.northDb
    .prepare(
      "SELECT encrypted_key FROM studio_connections WHERE provider='openai'",
    )
    .first('encrypted_key');
  await f.db
    .prepare(
      "INSERT INTO studio_connections(provider,encrypted_key,configuration) VALUES('openai',?,?)",
    )
    .bind(otherCipher, model)
    .run();
  assert.equal((await f.read(original)).openai.needsReconnect, true);
  assert.equal(
    (await f.read('/api/w/default/settings')).assistantProvider,
    null,
  );
  assert.equal(f.controls.openAIRequests.at(-1).store, false);
  assert.equal(
    f.controls.openAIRequests.at(-1).text.format.type,
    'json_schema',
  );

  const resend = {
    key: 're_studio_fixture_key_only',
    email: 'letters@north.example.org',
    recipient: 'forged@example.org',
  };
  assert.equal(
    (
      await f.post(
        path + '/resend',
        { ...resend, email: 'letters@other.example.org' },
        'PUT',
      )
    ).status,
    400,
  );
  assert.equal((await f.post(original + '/resend', resend, 'PUT')).status, 409);
  await f.read(path + '/resend', resend, 'PUT');
  assert.equal((await status()).resend.test, 'accepted');
  assert.equal((await status()).resend.source, 'studio');
  const { key: requestKey, body, providerKey } = f.attempts.at(-1);
  assert.equal(providerKey, resend.key);
  assert.deepEqual(body.to, [f.owner]);
  assert.match(body.from, /letters@north\.example\.org/);
  assert.equal(
    (await f.read('/api/w/north/settings')).senderEmail,
    resend.email,
  );
  assert.equal((await f.post(path + '/resend/test', {})).status, 429);

  const eventId = 'connection-test-event';
  const now = new Date();
  const event = JSON.stringify({
    type: 'email.delivered',
    created_at: now.toISOString(),
    data: {
      email_id: f.captured.get(requestKey).id,
      to: body.to,
      tags: body.tags,
    },
  });
  const webhook = (signature) =>
    f.mf.dispatchFetch(f.origin + '/p/north/api/resend/webhook', {
      method: 'POST',
      body: event,
      headers: {
        'svix-id': eventId,
        'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
        'svix-signature': signature,
      },
    });
  assert.equal((await webhook('invalid')).status, 401);
  assert.equal(
    (await webhook(new Webhook(f.northSecret).sign(eventId, now, event)))
      .status,
    200,
  );
  assert.equal((await status()).resend.test, 'delivered');
  assert.equal((await f.read(original)).resend.test, null);
});

test('account photos use the signed-in account across workspaces and can be removed', async (t) => {
  const f = await fixture(t, { workspace: true });
  const patch = async (form) => {
    const encoded = new Request(f.origin + '/api/studio/profile', {
      method: 'PATCH',
      body: form,
    });
    return f.mf.dispatchFetch(encoded.url, {
      method: 'PATCH',
      headers: {
        cookie: f.auth,
        origin: f.origin,
        'content-type': encoded.headers.get('content-type'),
      },
      body: await encoded.arrayBuffer(),
    });
  };
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lfoAAAAASUVORK5CYII=',
    'base64',
  );
  const upload = new FormData();
  upload.append('name', 'North Owner');
  upload.append(
    'photo',
    new File([image], 'profile.png', { type: 'image/png' }),
  );
  const response = await patch(upload);
  assert.equal(response.status, 200, await response.clone().text());
  const { photo } = await response.json();
  assert.equal((await f.read('/api/w/north/studio/session')).photo, photo);
  const file = await f.mf.dispatchFetch(f.origin + photo, {
    headers: { cookie: f.auth },
  });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), image);
  assert.equal((await f.mf.dispatchFetch(f.origin + photo)).status, 401);
  const remove = new FormData();
  remove.append('name', 'North Owner');
  remove.append('removePhoto', 'true');
  assert.equal((await patch(remove)).status, 200);
  assert.equal(
    (await f.read('/api/w/default/studio/session')).photo,
    undefined,
  );
  assert.equal(
    (
      await f.mf.dispatchFetch(f.origin + photo, {
        headers: { cookie: f.auth },
      })
    ).status,
    404,
  );
});
