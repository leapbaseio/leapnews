import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  verify,
} from 'node:crypto';

const require = createRequire(import.meta.url);
const { unstable_splitSqlQuery } = require('wrangler');
const {
  Miniflare,
  convertV4MiniflareOptions,
  Response: WorkerResponse,
} = createRequire(require.resolve('wrangler'))('miniflare');

export { WorkerResponse };

export async function fixture(
  t,
  {
    workerSecret = true,
    openAI = false,
    gitHub = false,
    authenticate = true,
    mailMode,
    resendKey = true,
    workspace = false,
    northResendKey = true,
    studioConnections = false,
    beforeWorkspaceMigration,
    origin = 'https://newsletter.example.org',
    assetService,
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'leapnews-resend-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/wrangler/bin/wrangler.js'),
      'deploy',
      '--env',
      'production',
      '--dry-run',
      '--outdir',
      dir,
    ],
    {
      stdio: 'pipe',
      env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
    },
  );
  // Invoke exactly the deployed cron export. This test-only entry is outside the shipped Worker.
  const entry = join(dir, 'test-entry.mjs');
  await writeFile(
    entry,
    `import app from './index.js'; export default {async fetch(request,env,ctx){
    if(new URL(request.url).pathname==='/test-cron'){await app.scheduled({},env,ctx);return Response.json({ok:true})}
    return app.fetch(request,env,ctx)
  }}`,
  );
  const captured = new Map();
  const attempts = [];
  const controls = {
    domainStatus: 200,
    webhookStatus: 200,
    webhook: null,
    registrations: 0,
    recent: [],
    emailFailure: () => null,
    openAIRequests: [],
    openAIResponse: null,
    githubVisits: [],
    githubStatus: 200,
    authMail: [],
  };
  const appKeys = gitHub
    ? generateKeyPairSync('rsa', { modulusLength: 2048 })
    : null;
  const repo = 'example-org/newsletter';
  const githubCommit = {
    sha: 'a'.repeat(40),
    commit: {
      message: 'Add the office hours signup\n\nPrivate commit explanation',
      committer: {
        date: '2026-11-28T12:00:00Z',
        email: 'github-author@example.net',
      },
    },
  };
  const secret = 'whsec_' + randomBytes(32).toString('base64');
  const northSecret = 'whsec_' + randomBytes(32).toString('base64');
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: Number(new URL(origin).port),
      cf: false,
      workers: [
        {
          name: 'app',
          modules: [
            {
              type: 'ESModule',
              path: entry,
              contents: await readFile(entry, 'utf8'),
            },
            {
              type: 'ESModule',
              path: join(dir, 'index.js'),
              contents: await readFile(join(dir, 'index.js'), 'utf8'),
            },
          ],
          modulesRoot: dir,
          compatibilityDate: '2026-06-01',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: workspace ? ['DB', 'WS_NORTH_DB'] : ['DB'],
          r2Buckets: workspace ? ['IMAGES', 'WS_NORTH_IMAGES'] : ['IMAGES'],
          serviceBindings: {
            ASSETS:
              assetService ??
              (() =>
                new WorkerResponse('<!doctype html><title>Studio</title>', {
                  headers: {
                    'Content-Type': 'text/html',
                    'Cache-Control': 'public, max-age=0, must-revalidate',
                  },
                })),
          },
          bindings: {
            ...(mailMode && { MAIL_MODE: mailMode }),
            PUBLIC_ORIGIN: origin,
            BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
            ...(studioConnections && {
              INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
            }),
            ...(resendKey && { RESEND_API_KEY: 'fixture-only' }),
            ...(workspace && {
              RESEND_SENDER_DOMAINS: 'example.org',
              WS_NORTH_RESEND_SENDER_DOMAINS: 'north.example.org',
              WS_NORTH_RESEND_WEBHOOK_SECRET: northSecret,
              ...(northResendKey && {
                WS_NORTH_RESEND_API_KEY: 'north-fixture-only',
              }),
            }),
            STUDIO_AUTH_FROM: 'studio@example.org',
            ...(workerSecret ? { RESEND_WEBHOOK_SECRET: secret } : {}),
            ...(openAI ? { OPENAI_API_KEY: 'openai-fixture-only' } : {}),
            ...(appKeys
              ? {
                  GITHUB_SOURCES_REPO: repo,
                  GITHUB_SOURCES_APP_ID: '123',
                  GITHUB_SOURCES_INSTALLATION_ID: '456',
                  GITHUB_SOURCES_PRIVATE_KEY: appKeys.privateKey.export({
                    format: 'pem',
                    type: 'pkcs1',
                  }),
                }
              : {}),
          },
          outboundService: async (req) => {
            const url = new URL(req.url);
            if (url.hostname === 'cloudflare-dns.com')
              return WorkerResponse.json({
                Status: 0,
                Answer: [{ type: 16, data: '"v=DMARC1; p=reject"' }],
              });
            if (url.origin === 'https://api.github.com') {
              assert.ok(appKeys);
              const bearer = req.headers.get('Authorization');
              controls.githubVisits.push([req.method, url.pathname]);
              if (url.pathname === '/app/installations/456/access_tokens') {
                assert.equal(req.method, 'POST');
                const [header, claims, signature] = bearer
                  .slice('Bearer '.length)
                  .split('.');
                assert.equal(
                  JSON.parse(Buffer.from(claims, 'base64url')).iss,
                  '123',
                );
                assert.ok(
                  verify(
                    'RSA-SHA256',
                    Buffer.from(header + '.' + claims),
                    appKeys.publicKey,
                    Buffer.from(signature, 'base64url'),
                  ),
                );
                assert.deepEqual(await req.json(), {
                  repositories: ['newsletter'],
                  permissions: { contents: 'read' },
                });
                return WorkerResponse.json({
                  token: 'github-installation-fixture',
                  expires_at: new Date(Date.now() + 3600000).toISOString(),
                  permissions: { contents: 'read', metadata: 'read' },
                });
              }
              assert.equal(req.method, 'GET');
              assert.equal(url.pathname, '/repos/' + repo + '/commits');
              assert.equal(bearer, 'Bearer github-installation-fixture');
              assert.equal(url.searchParams.get('sha'), 'refs/heads/main');
              assert.ok(
                ['1', '5', '20'].includes(url.searchParams.get('per_page')),
              );
              return WorkerResponse.json(
                controls.githubStatus === 200 ? [githubCommit] : {},
                { status: controls.githubStatus },
              );
            }
            if (url.origin === 'https://api.openai.com') {
              assert.ok(openAI || studioConnections);
              assert.equal(url.pathname, '/v1/responses');
              assert.equal(req.method, 'POST');
              assert.ok(
                req.headers.get('Authorization') ===
                  'Bearer openai-fixture-only' ||
                  (studioConnections &&
                    req.headers.get('Authorization') ===
                      'Bearer sk-studio_fixture_key_only'),
              );

              controls.openAIRequests.push(await req.json());
              return controls.openAIResponse();
            }
            assert.equal(url.origin, 'https://api.resend.com');
            const providerKey = req.headers
              .get('Authorization')
              ?.replace(/^Bearer /, '');
            const north = workspace && providerKey === 'north-fixture-only';
            assert.ok(
              north ||
                providerKey === 'fixture-only' ||
                (studioConnections &&
                  providerKey === 're_studio_fixture_key_only'),
            );
            assert.match(req.headers.get('User-Agent'), /^LeapNews\//);
            if (url.pathname === '/domains') {
              if (controls.domainStatus !== 200)
                return WorkerResponse.json(
                  { name: 'restricted_api_key' },
                  { status: controls.domainStatus },
                );
              return WorkerResponse.json({
                data: [
                  { id: 'domain-id', name: 'example.org', status: 'verified' },
                  ...(workspace
                    ? [
                        {
                          id: 'north-domain-id',
                          name: 'north.example.org',
                          status: 'verified',
                        },
                      ]
                    : []),
                ],
              });
            }
            if (
              ['/domains/domain-id', '/domains/north-domain-id'].includes(
                url.pathname,
              )
            )
              return WorkerResponse.json({
                records: [{ record: 'DKIM', status: 'verified' }],
                click_tracking: true,
              });
            if (url.pathname.startsWith('/webhooks')) {
              if (controls.webhookStatus !== 200)
                return WorkerResponse.json(
                  { name: 'restricted_api_key' },
                  { status: controls.webhookStatus },
                );
              if (req.method === 'POST') {
                const supplied = await req.json();
                controls.webhook = {
                  id: 'webhook-fixture',
                  ...supplied,
                  status: 'enabled',
                  signing_secret: secret,
                };
                controls.registrations += 1;
              }
              if (req.method === 'GET' && url.pathname === '/webhooks') {
                return WorkerResponse.json({
                  data: controls.webhook ? [controls.webhook] : [],
                });
              }
              return WorkerResponse.json(controls.webhook);
            }
            assert.equal(url.pathname, '/emails');
            const body = await req.json(),
              key = req.headers.get('Idempotency-Key');
            assert.ok(key);
            if (
              body.subject === 'Your LeapNews setup code' ||
              body.subject === 'You’re invited to the LeapNews studio'
            ) {
              controls.authMail.push(body);
              return WorkerResponse.json({ id: randomUUID() });
            }
            attempts.push({ body, key, providerKey });
            if (controls.rateLimit) {
              const now = performance.now();
              controls.recent = controls.recent.filter((at) => now - at < 1000);
              if (controls.recent.length >= controls.rateLimit) {
                return WorkerResponse.json(
                  { name: 'rate_limit_exceeded' },
                  { status: 429, headers: { 'Retry-After': '1' } },
                );
              }
              controls.recent.push(now);
            }
            const failure = controls.emailFailure(body, providerKey);
            if (failure)
              return WorkerResponse.json(
                { name: failure.name },
                { status: failure.status, headers: failure.headers },
              );
            let message = captured.get(key);
            if (message) assert.deepEqual(body, message.body);
            else {
              message = { body, id: randomUUID() };
              captured.set(key, message);
            }
            if (
              body.tags?.length &&
              body.subject === 'Ambiguous handoff' &&
              attempts.filter((a) => a.key === key).length === 1
            )
              return WorkerResponse.json(
                { name: 'server_error' },
                { status: 503 },
              );
            return WorkerResponse.json({ id: message.id });
          },
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  const owner = 'owner@example.org';
  const db = await mf.getD1Database('DB');
  const northDb = workspace ? await mf.getD1Database('WS_NORTH_DB') : undefined;
  for (const name of (await readdir('migrations'))
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    if (name.startsWith('0013_')) {
      await db
        .prepare(
          "INSERT INTO studio_members(email,role,invited_at) VALUES(?,'owner',?)",
        )
        .bind(owner, Date.now())
        .run();
      if (beforeWorkspaceMigration)
        await beforeWorkspaceMigration(db, await mf.getR2Bucket('IMAGES'));
    }
    const sql = await readFile(join('migrations', name), 'utf8');
    for (const target of northDb ? [db, northDb] : [db]) {
      await target.batch(
        unstable_splitSqlQuery(sql).map((s) => target.prepare(s)),
      );
    }
  }
  if (northDb) {
    await northDb
      .prepare(
        "UPDATE settings SET publication='North Journal',sender_name='North Journal',sender_email='studio@north.example.org',senders='[]' WHERE id=1",
      )
      .run();
    await db.batch([
      db.prepare(
        "INSERT INTO organization(id,slug,name,createdAt) VALUES('north','north','North Journal',strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
      ),
      db
        .prepare(
          "INSERT INTO member(id,organizationId,userId,role,createdAt) SELECT lower(hex(randomblob(16))),'north',id,'owner',? FROM user WHERE email=?",
        )
        .bind(new Date().toISOString(), owner),
    ]);
  }
  const account = (path, data, cookie, from = origin) =>
    mf.dispatchFetch(origin + path, {
      method: 'POST',
      headers: {
        origin: from,
        'Content-Type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(data),
    });
  const link = (email) => {
    const invitation = controls.authMail.findLast((notice) =>
      notice.to.includes(email),
    ).html;
    return {
      url: new URL(invitation.match(/href="([^"]+)"/)[1]),
      code: invitation.match(/<strong>([A-Z0-9]{12})<\/strong>/)[1],
    };
  };
  const verifyCode = (token) => account('/api/studio/confirm', { token });
  const sessionToken = (response) => {
    assert.equal(response.ok, true);
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.includes('session_token='));
    assert.match(cookie, /Secure/i);
    return cookie.split(';')[0];
  };
  if (!authenticate) return { mf, db, origin, controls, attempts, owner, link };
  const issued = await account('/api/studio/sign-in', { email: owner });
  assert.equal(issued.status, 200, await issued.text());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route(origin + '/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Studio passkey test</title>',
    }),
  );
  await page.goto(origin);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const deviceOptions = {
    protocol: 'ctap2',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
  };
  const addDevice = () =>
    cdp.send('WebAuthn.addVirtualAuthenticator', { options: deviceOptions });
  const device = await addDevice();
  async function ceremony(mode, cookie = '', name = 'First passkey') {
    const path = '/api/studio/passkeys/' + mode;
    const options = await account(path + '/options', {}, cookie);
    assert.equal(options.status, 200, await options.clone().text());
    const challenge = options.headers
      .getSetCookie()
      .map((item) => item.split(';')[0]);
    const response = await page.evaluate(
      async ({ mode, optionsJSON }) => {
        if (mode === 'register')
          return (
            await navigator.credentials.create({
              publicKey:
                PublicKeyCredential.parseCreationOptionsFromJSON(optionsJSON),
            })
          ).toJSON();
        return (
          await navigator.credentials.get({
            publicKey:
              PublicKeyCredential.parseRequestOptionsFromJSON(optionsJSON),
          })
        ).toJSON();
      },
      { mode, optionsJSON: await options.json() },
    );
    return account(
      path,
      { response, name },
      [cookie, ...challenge].filter(Boolean).join('; '),
    );
  }
  const confirm = async (token) => {
    const setup = await verifyCode(token);
    if (!setup.ok) return setup;
    const cookie = sessionToken(setup);
    const locked = await mf.dispatchFetch(origin + '/api/studio/workspaces', {
      headers: { cookie },
    });
    assert.equal(
      locked.status,
      401,
      'Email verification alone cannot open the studio',
    );
    return ceremony('register', cookie);
  };
  const auth = sessionToken(await confirm(link(owner).code));
  const post = (path, input, method = 'POST', headers = {}) =>
    mf.dispatchFetch(origin + path, {
      method,
      headers: {
        cookie: auth,
        origin,
        'content-type': 'application/json',
        ...headers,
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
  const read = async (
    path,
    input,
    method = input === undefined ? 'GET' : 'POST',
  ) => {
    const r = await post(path, input, method);
    const json = await r.json();
    assert.ok(r.ok, path + ' ' + JSON.stringify(json));
    return json;
  };
  const cron = () => read('/test-cron', {});
  return {
    northDb,
    northSecret,
    captured,
    attempts,
    controls,
    secret,
    origin,
    mf,
    db,
    post,
    read,
    cron,
    account,
    verifyCode,
    ceremony,
    cdp,
    device,
    addDevice,
    confirm,
    link,
    sessionToken,
    auth,
    owner,
  };
}
