import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, Bindings } from '../env';
import { normalizeEmail, validEmail } from '../core/values';
import { getSettings } from '../core/store';
import { withWorkspaceBindings } from '../workspace';
import {
  defaultOpenAIModel,
  openAIConfig,
  verifyOpenAIConnection,
} from './openai';
import {
  formatPublicationSender,
  reserveResendSlot,
  sendViaResend,
  senderDomainAllowed,
} from './resend';
import { encryptProviderKey, hasEncryptionKey } from './studio-connections';
import type { ConnectionTestStatus } from '../../shared/model';

const connections = new Hono<AppEnv>();
const path = '/api/settings/connections';

connections.use(path + '/*', async (c, next) => {
  if (c.get('operator')?.role !== 'owner')
    return c.json(
      { error: 'Only the workspace owner can manage provider connections.' },
      403,
    );
  if (
    c.req.method !== 'GET' &&
    c.req.header('Origin') !== new URL(c.req.url).origin
  )
    return c.json({ error: 'Open this action from the studio.' }, 403);
  await next();
});

connections.get(path, async (c) => {
  const env = c.env;
  const openai = openAIConfig(env);
  const resend = !!env.RESEND_API_KEY;
  const test = await env.DB.prepare(
    'SELECT status, started_at FROM resend_connection_test WHERE id=1',
  ).first<{ status: ConnectionTestStatus; started_at: number }>();
  return c.json({
    available: hasEncryptionKey(env),
    openai: {
      source: env.STUDIO_OPENAI_CONNECTION
        ? 'studio'
        : openai
          ? 'installation'
          : null,
      model: openai?.model ?? env.OPENAI_MODEL ?? defaultOpenAIModel,
      ...(env.STUDIO_OPENAI_CONNECTION && !openai && { needsReconnect: true }),
    },
    resend: {
      source: env.STUDIO_RESEND_CONNECTION
        ? 'studio'
        : resend
          ? 'installation'
          : null,
      domain: env.STUDIO_RESEND_CONNECTION ? env.RESEND_SENDER_DOMAINS : null,
      ...(env.STUDIO_RESEND_CONNECTION && !resend && { needsReconnect: true }),
      test:
        test?.status === 'sending' && Date.now() - test.started_at >= 60_000
          ? 'unconfirmed'
          : (test?.status ?? null),
    },
  });
});

connections.put(path + '/openai', async (c) => {
  const env = c.env;
  if (env.OPENAI_API_KEY && !env.STUDIO_OPENAI_CONNECTION)
    return c.json(
      { error: 'The installation manages this OpenAI connection.' },
      409,
    );
  const workspace = c.get('workspaceId');
  const body = await c.req.json<{ key?: unknown; model?: unknown }>();
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  const model = typeof body?.model === 'string' ? body.model.trim() : '';
  if (
    !/^sk-[A-Za-z0-9_-]{12,500}$/.test(key) ||
    !/^[A-Za-z0-9][A-Za-z0-9_:.\-]{0,99}$/.test(model)
  )
    return c.json({ error: 'Enter an OpenAI project key and model ID.' }, 400);
  const encrypted = await encryptProviderKey(env, workspace, 'openai', key);
  await verifyOpenAIConnection({ key, model });
  await saveConnection(env.DB, 'openai', encrypted, model).run();
  return c.json({ ok: true });
});

connections.delete(path + '/openai', async (c) => {
  if (!c.env.STUDIO_OPENAI_CONNECTION)
    return c.json(
      { error: 'There is no workspace-managed OpenAI connection.' },
      409,
    );
  await c.env.DB.prepare(
    "DELETE FROM studio_connections WHERE provider='openai'",
  ).run();
  return c.json({ ok: true });
});

connections.put(path + '/resend', async (c) => {
  const env = c.env;
  if (env.RESEND_API_KEY && !env.STUDIO_RESEND_CONNECTION)
    return c.json(
      { error: 'The installation manages this Resend connection.' },
      409,
    );
  const body = await c.req.json<{ key?: unknown; email?: unknown }>();
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  const email = normalizeEmail(body?.email);
  if (!/^re_[A-Za-z0-9_-]{12,250}$/.test(key) || !validEmail(email))
    return c.json(
      {
        error:
          'Enter a Resend key and the email on your verified sending domain.',
      },
      400,
    );
  const workspace = c.get('workspaceId');
  const domain = email.split('@')[1];
  const domainLimit = env.STUDIO_RESEND_CONNECTION
    ? env.STUDIO_RESEND_DOMAIN_LIMIT
    : env.RESEND_SENDER_DOMAINS;
  if (
    domainLimit !== undefined &&
    !domainLimit
      .split(',')
      .some((value) => value.trim().toLowerCase() === domain)
  )
    return c.json(
      {
        error:
          'This domain is outside the workspace’s sending domain assignment.',
      },
      400,
    );
  const encrypted = await encryptProviderKey(env, workspace, 'resend', key);
  const current = await getSettings(env.DB);
  const candidate = {
    ...env,
    RESEND_API_KEY: key,
    RESEND_SENDER_DOMAINS: domain,
  };
  await withWorkspaceBindings(workspace, candidate, () =>
    sendConnectionTest(
      candidate,
      current.senderName || current.publication,
      email,
      c.get('operator').email,
      [
        saveConnection(env.DB, 'resend', encrypted, domain),
        env.DB.prepare('UPDATE settings SET sender_email=? WHERE id=1').bind(
          email,
        ),
      ],
    ),
  );
  return c.json({ ok: true });
});

connections.post(path + '/resend/test', async (c) => {
  const env = c.env;
  if (!env.RESEND_API_KEY)
    return c.json({ error: 'Connect Resend before sending a test.' }, 409);
  const settings = await getSettings(env.DB);
  await sendConnectionTest(
    env,
    settings.senderName || settings.publication,
    settings.senderEmail,
    c.get('operator').email,
  );
  return c.json({ ok: true });
});

function saveConnection(
  db: D1Database,
  provider: string,
  key: string,
  configuration: string,
) {
  return db
    .prepare(
      `INSERT INTO studio_connections (provider, encrypted_key, configuration)
    VALUES (?,?,?) ON CONFLICT(provider) DO UPDATE SET
      encrypted_key=excluded.encrypted_key, configuration=excluded.configuration`,
    )
    .bind(provider, key, configuration);
}

async function sendConnectionTest(
  env: Bindings,
  name: string,
  email: string,
  recipient: string,
  onAccepted: D1PreparedStatement[] = [],
) {
  if (!senderDomainAllowed(email))
    throw new HTTPException(400, {
      message: 'Choose a sender on this workspace’s assigned domain.',
    });
  if (await reserveResendSlot(env.DB))
    throw new HTTPException(429, {
      message: 'Resend is busy. Try again shortly.',
    });
  const requestId = 'connection-' + crypto.randomUUID();
  const now = Date.now();
  const claim = await env.DB.prepare(
    `
    INSERT INTO resend_connection_test (id, request_id, recipient, started_at, status)
    VALUES (1,?,?,?,'sending') ON CONFLICT(id) DO UPDATE SET
    request_id=excluded.request_id, recipient=excluded.recipient, started_at=excluded.started_at,
    receipt=NULL, status='sending' WHERE resend_connection_test.started_at<=?
  `,
  )
    .bind(requestId, recipient, now, now - 60_000)
    .run();
  if (!claim.meta.changes)
    throw new HTTPException(429, {
      message: 'Wait a minute before sending another test.',
    });
  const result = await sendViaResend(
    env.DB,
    {
      subject: 'LeapNews sending test',
      html: '<p>Your workspace sent this email through Resend.</p>',
      headers: JSON.stringify({
        From: formatPublicationSender(name, email),
        To: recipient,
      }),
    },
    requestId,
    requestId,
  );
  if (result.state !== 'accepted') {
    await env.DB.prepare(
      "UPDATE resend_connection_test SET status=? WHERE request_id=? AND status='sending'",
    )
      .bind(result.state === 'uncertain' ? 'unconfirmed' : 'failed', requestId)
      .run();
    throw new HTTPException(503, {
      message:
        result.state === 'uncertain'
          ? 'Resend did not confirm the test. Check your inbox before trying again.'
          : 'Resend could not send the test. Check the key and verified sender in Resend.',
    });
  }
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE resend_connection_test SET receipt=coalesce(receipt,?),
      status=CASE WHEN status='sending' THEN 'accepted' ELSE status END WHERE request_id=?`,
    ).bind(result.receipt, requestId),
    ...onAccepted,
  ]);
}

export default connections;
