import { currentWorkspace, publicPath } from '../workspace';
import {
  decryptProviderKey,
  encryptProviderKey,
  hasEncryptionKey,
} from './studio-connections';
import { HTTPException } from 'hono/http-exception';
import {
  liveMail,
  providerFetch,
  publicationOrigin,
  ResendConfigurationError,
  resendPages,
} from './resend';

const events = [
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.opened',
  'email.clicked',
];
type ProviderWebhook = {
  id: string;
  endpoint: string;
  status: string;
  events: string[];
  signing_secret?: string;
};
const configureHint =
  'Configure the Resend webhook under Settings → Integrations before sending live mail.';

export async function webhookSigningSecret(db: D1Database) {
  const config = liveMail();
  if (!config) return null;
  if (config.RESEND_WEBHOOK_SECRET) return config.RESEND_WEBHOOK_SECRET;
  const value = await db
    .prepare('SELECT signing_secret FROM resend_tracking WHERE id=1')
    .first<string>('signing_secret');
  return value?.startsWith('enc:v1:')
    ? decryptProviderKey(
        config,
        currentWorkspace()?.id ?? 'default',
        'resend-webhook',
        value.slice(7),
      )
    : value;
}

export async function requireWebhook(db: D1Database) {
  const config = liveMail();
  if (config && !config.RESEND_API_KEY)
    throw new HTTPException(503, {
      message: 'Configure this workspace’s Resend API key.',
    });
  if (config && !(await webhookSigningSecret(db)))
    throw new HTTPException(503, { message: configureHint });
}

function endpoint(origin: string) {
  return publicationOrigin(origin) + publicPath('/api/resend/webhook');
}

export async function trackingSetup(db: D1Database, origin: string) {
  const source = liveMail()?.RESEND_WEBHOOK_SECRET
    ? 'worker'
    : (await webhookSigningSecret(db))
      ? 'studio'
      : null;
  return { source, endpoint: endpoint(origin), events };
}

function validSecret(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^whsec_[A-Za-z0-9+/_-]{16,172}={0,2}$/.test(value)
  );
}

async function providerWebhook(url: string) {
  for await (const page of resendPages<ProviderWebhook>(
    '/webhooks',
    'list webhooks',
  )) {
    const existing = page.find((hook) => hook.endpoint === url);
    if (!existing) continue;
    const path = '/webhooks/' + encodeURIComponent(existing.id);
    const subscribed = [...new Set([...existing.events, ...events])];
    if (
      existing.status !== 'enabled' ||
      subscribed.length !== existing.events.length
    ) {
      const updated = await providerFetch(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'enabled', events: subscribed }),
      });
      if (!updated.ok)
        throw new ResendConfigurationError(
          updated.status,
          'update the webhook',
        );
    }
    const response = await providerFetch(path);
    if (!response.ok)
      throw new ResendConfigurationError(
        response.status,
        'read the webhook signing secret',
      );
    return await response.json<ProviderWebhook>();
  }
  const response = await providerFetch('/webhooks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: url, events }),
  });
  if (!response.ok)
    throw new ResendConfigurationError(response.status, 'register the webhook');
  return await response.json<ProviderWebhook>();
}

export async function configureTracking(
  db: D1Database,
  origin: string,
  manual?: { secret: unknown },
) {
  const config = liveMail();
  if (!config) throw new HTTPException(404);
  if (config.RESEND_WEBHOOK_SECRET) {
    if (manual)
      throw new HTTPException(409, {
        message:
          'Update the Worker’s webhook secret to rotate the active signing key.',
      });
    return trackingSetup(db, origin);
  }
  if (manual && !validSecret(manual.secret))
    throw new HTTPException(400, {
      message: 'Enter the Resend webhook signing secret beginning with whsec_.',
    });
  const lease = crypto.randomUUID();
  const now = Date.now();
  const claim = await db
    .prepare(
      'UPDATE resend_tracking SET setup_lease=?,setup_until=? WHERE id=1 AND setup_until<=?',
    )
    .bind(lease, now + 120_000, now)
    .run();
  if (!claim.meta.changes)
    throw new HTTPException(409, {
      message: 'Another webhook setup is in progress. Try again shortly.',
    });
  try {
    let secret = manual?.secret;
    if (!manual) {
      try {
        secret = (await providerWebhook(endpoint(origin))).signing_secret;
      } catch (error) {
        if (
          error instanceof ResendConfigurationError &&
          [401, 403].includes(error.providerStatus)
        ) {
          throw new HTTPException(409, {
            message:
              'This Resend key cannot manage webhooks. Create the webhook in Resend and enter its signing secret here.',
          });
        }
        if (error instanceof HTTPException) throw error;
        throw new HTTPException(503, {
          message: 'Resend webhook setup is temporarily unavailable.',
        });
      }
    }
    if (!validSecret(secret))
      throw new HTTPException(503, {
        message:
          'Resend did not return a webhook signing secret. Use manual setup.',
      });
    const storedSecret = hasEncryptionKey(config)
      ? 'enc:v1:' +
        (await encryptProviderKey(
          config,
          currentWorkspace()?.id ?? 'default',
          'resend-webhook',
          secret,
        ))
      : secret;
    const [, stored] = await db.batch([
      db
        .prepare(
          `UPDATE settings SET tracking_started_at=(SELECT now FROM pilot_clock WHERE id=1) WHERE id=1
        AND EXISTS (SELECT 1 FROM resend_tracking WHERE id=1 AND setup_lease=? AND signing_secret IS NULL)`,
        )
        .bind(lease),
      db
        .prepare(
          'UPDATE resend_tracking SET signing_secret=? WHERE id=1 AND setup_lease=?',
        )
        .bind(storedSecret, lease),
    ]);
    if (!stored.meta.changes)
      throw new HTTPException(409, {
        message: 'The webhook setup expired. Try again.',
      });
  } finally {
    await db
      .prepare(
        'UPDATE resend_tracking SET setup_lease=NULL,setup_until=0 WHERE id=1 AND setup_lease=?',
      )
      .bind(lease)
      .run();
  }
  return trackingSetup(db, origin);
}
