import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins/magic-link';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, Bindings, StudioOperator } from './env';
import { getSettings } from './core/store';
import { escapeHtml } from './core/render';
import { normalizeEmail, validEmail } from './core/values';
import {
  publicationOrigin,
  reserveResendSlot,
  sendViaResend,
} from './provider/resend';

const accessWindow = 24 * 60 * 60 * 1000;
const linkMinutes = 15;
const codeAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const authPages = new Set(['/sign-in', '/sign-in/confirm']);
const entryPoints = new Set(['/api/studio/sign-in', '/api/studio/confirm']);
export const studioAuthPublic = (path: string) =>
  authPages.has(path) || entryPoints.has(path);

function permitted(db: D1Database, email: string, now = Date.now()) {
  return db
    .prepare(
      `SELECT email,role,joined_at FROM studio_members WHERE email=?
    AND (role='owner' OR joined_at IS NOT NULL OR expires_at>?)`,
    )
    .bind(email, now)
    .first<StudioOperator & { joined_at: number | null }>();
}

function studioAuth(env: Bindings) {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new HTTPException(503, { message: 'Studio sign-in is unavailable.' });
  const origin = publicationOrigin('');
  return betterAuth({
    appName: 'LeapNews',
    baseURL: origin,
    secret,
    database: env.DB,
    telemetry: { enabled: false },
    logger: { disabled: true },
    trustedOrigins: [origin],
    advanced: { useSecureCookies: true },
    session: { expiresIn: 8 * 3600, disableSessionRefresh: true },
    databaseHooks: {
      user: {
        create: {
          before: async (user) =>
            (await permitted(env.DB, user.email)) ? undefined : false,
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = await env.DB.prepare(
              'SELECT email FROM user WHERE id=?',
            )
              .bind(session.userId)
              .first<{ email: string }>();
            return user && (await permitted(env.DB, user.email))
              ? undefined
              : false;
          },
        },
      },
    },
    plugins: [
      magicLink({
        expiresIn: linkMinutes * 60,
        storeToken: 'hashed',
        generateToken: async () =>
          [...crypto.getRandomValues(new Uint8Array(12))]
            .map((byte) => codeAlphabet[byte & 31])
            .join(''),
        sendMagicLink: async ({ email, token, metadata }) => {
          if (!(await permitted(env.DB, email)))
            throw new Error('Studio access is unavailable.');
          const sender = env.STUDIO_AUTH_FROM;
          if (!sender || !validEmail(sender))
            throw new Error('Studio email sender is unavailable.');
          const invite = metadata?.invitation === true;
          const verify = new URL('/sign-in/confirm', origin);
          const subject = invite
            ? 'You’re invited to the LeapNews studio'
            : 'Your LeapNews sign-in code';
          const action = invite ? 'Join the studio' : 'Open sign-in';
          const publication = invite
            ? (await getSettings(env.DB)).publication
            : '';
          const html =
            '<p>' +
            (invite
              ? 'You’ve been invited to manage ' + escapeHtml(publication) + '.'
              : 'Use this code to sign in to the newsletter studio.') +
            '</p><p>Your sign-in code is <strong>' +
            escapeHtml(token) +
            '</strong>.</p><p><a href="' +
            escapeHtml(verify.href) +
            '">' +
            action +
            '</a></p><p>The code expires in ' +
            linkMinutes +
            ' minutes. You can request a new code from the studio sign-in page while your invitation is active.</p>';
          if (await reserveResendSlot(env.DB))
            throw new Error('Studio email is temporarily busy.');
          const result = await sendViaResend(
            env.DB,
            {
              subject,
              html,
              headers: JSON.stringify({ From: sender, To: email }),
            },
            crypto.randomUUID(),
          );
          if (result.state !== 'accepted')
            throw new Error('Studio email is temporarily unavailable.');
        },
      }),
    ],
  });
}

export async function signedInOperator(
  env: Bindings,
  headers: Headers,
): Promise<StudioOperator | null> {
  if (!headers.has('Cookie')) return null;
  const session = await studioAuth(env).api.getSession({ headers });
  if (!session?.user.emailVerified) return null;
  const now = Date.now();
  const operator = await permitted(env.DB, session.user.email, now);
  if (!operator) return null;
  const membership =
    operator.joined_at != null
      ? { email: operator.email, role: operator.role }
      : await env.DB.prepare(
          `UPDATE studio_members SET joined_at=coalesce(joined_at, ?),expires_at=NULL
    WHERE email=? AND (role='owner' OR joined_at IS NOT NULL OR expires_at>?) RETURNING email,role`,
        )
          .bind(now, operator.email, now)
          .first<StudioOperator>();
  return (
    membership && {
      ...membership,
      ...(session.user.name && { name: session.user.name }),
    }
  );
}

async function underLimit(
  db: D1Database,
  scope: string,
  max: number,
  window: number,
) {
  const now = Date.now();
  const result = await db
    .prepare(
      `INSERT INTO studio_signin_limits(scope,attempts,expires_at) VALUES(?,1,?)
    ON CONFLICT(scope) DO UPDATE SET
      attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
    WHERE expires_at<=? OR attempts<?`,
    )
    .bind(scope, now + window, now, now, now, max)
    .run();
  return !!result.meta.changes;
}

async function keyFor(value: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function owner(operator: StudioOperator) {
  if (operator.role !== 'owner')
    throw new HTTPException(403, {
      message: 'Only the publication owner can manage the team.',
    });
}

export const studioAccounts = new Hono<AppEnv>();
studioAccounts.use('/api/studio/*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  if (
    c.req.method !== 'GET' &&
    c.req.header('Origin') !== publicationOrigin('')
  ) {
    return c.json({ error: 'Open this action from the studio.' }, 403);
  }
  await next();
});

studioAccounts.post('/api/studio/sign-in', async (c) => {
  const auth = studioAuth(c.env);
  const input = await c.req.json();
  const email = normalizeEmail(input?.email);
  if (!validEmail(email))
    return c.json({ error: 'Enter a valid email address.' }, 400);
  const db = c.env.DB;
  const network = (c.req.header('CF-Connecting-IP') || 'unknown').slice(0, 128);
  if (
    !(await underLimit(db, 'network:' + (await keyFor(network)), 5, 60_000))
  ) {
    return c.json(
      { error: 'Wait a minute before requesting another code.' },
      429,
    );
  }
  await db
    .prepare('DELETE FROM studio_signin_limits WHERE expires_at<=?')
    .bind(Date.now())
    .run();
  if (
    (await permitted(db, email)) &&
    (await underLimit(db, 'email:' + (await keyFor(email)), 1, 60_000)) &&
    (await underLimit(db, 'sign-in', 20, 60_000))
  ) {
    try {
      await auth.api.signInMagicLink({
        body: { email },
        headers: c.req.raw.headers,
      });
    } catch {
      return c.json(
        { error: 'The sign-in email could not be sent. Try again shortly.' },
        503,
      );
    }
  }
  return c.json({ ok: true });
});

studioAccounts.post('/api/studio/confirm', async (c) => {
  const { token } = (await c.req.json()) ?? {};
  const invalid = {
    error:
      'This code is invalid, expired, or already used. Request a new code.',
  };
  if (typeof token !== 'string' || !/^[0-9A-HJKMNP-TV-Z]{12}$/.test(token))
    return c.json(invalid, 400);
  const network = (c.req.header('CF-Connecting-IP') || 'unknown').slice(0, 128);
  if (
    !(await underLimit(
      c.env.DB,
      'verify:' + (await keyFor(network)),
      15,
      60_000,
    ))
  )
    return c.json({ error: 'Too many attempts. Try again shortly.' }, 429);
  const response = await studioAuth(c.env).api.magicLinkVerify({
    query: { token },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!response.ok || !response.headers.has('Set-Cookie'))
    return c.json(invalid, 400);
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const cookie of response.headers.getSetCookie())
    headers.append('Set-Cookie', cookie);
  return Response.json({ ok: true }, { headers });
});

studioAccounts.post('/api/studio/sign-out', (c) =>
  studioAuth(c.env).api.signOut({
    headers: c.req.raw.headers,
    asResponse: true,
  }),
);
studioAccounts.get('/api/studio/session', (c) => c.json(c.get('operator')));

studioAccounts.patch('/api/studio/profile', async (c) => {
  const input = await c.req.json();
  if (typeof input?.name !== 'string' || input.name.trim().length > 80)
    return c.json(
      { error: 'Enter a display name of up to 80 characters.' },
      400,
    );
  const name = input.name.trim();
  const { email, role } = c.get('operator');
  const response = await studioAuth(c.env).api.updateUser({
    headers: c.req.raw.headers,
    body: { name },
    asResponse: true,
  });
  if (!response.ok) return response;
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const cookie of response.headers.getSetCookie())
    headers.append('Set-Cookie', cookie);
  return Response.json({ email, role, ...(name && { name }) }, { headers });
});

studioAccounts.get('/api/studio/team', async (c) => {
  owner(c.get('operator'));
  const { results } = await c.env.DB.prepare(
    `SELECT email,role,
    CASE WHEN joined_at IS NOT NULL THEN 'active' WHEN expires_at<=? THEN 'expired' ELSE 'invited' END AS status
    FROM studio_members ORDER BY role DESC, email`,
  )
    .bind(Date.now())
    .all();
  return c.json(results);
});

studioAccounts.post('/api/studio/team', async (c) => {
  owner(c.get('operator'));
  const input = await c.req.json();
  const email = normalizeEmail(input?.email);
  if (!validEmail(email))
    return c.json({ error: 'Enter a valid email address.' }, 400);
  const db = c.env.DB;
  const now = Date.now();
  if (!(await underLimit(db, 'invite:' + (await keyFor(email)), 1, 60_000))) {
    return c.json(
      { error: 'Wait a minute before resending this invitation.' },
      429,
    );
  }
  if (!(await underLimit(db, 'invites', 12, 60_000)))
    return c.json(
      { error: 'Wait a minute before sending more invitations.' },
      429,
    );
  const result = await db
    .prepare(
      `INSERT INTO studio_members(email,role,invited_at,expires_at) VALUES(?,'editor',?,?)
    ON CONFLICT(email) DO UPDATE SET invited_at=excluded.invited_at,expires_at=excluded.expires_at
    WHERE role='editor' AND joined_at IS NULL`,
    )
    .bind(email, now, now + accessWindow)
    .run();
  if (!result.meta.changes)
    return c.json({ error: 'This person already has studio access.' }, 409);
  try {
    await studioAuth(c.env).api.signInMagicLink({
      body: { email, metadata: { invitation: true } },
      headers: c.req.raw.headers,
    });
  } catch {
    return c.json(
      {
        error:
          'The invitation is saved. The email could not be sent. Resend it shortly.',
      },
      503,
    );
  }
  return c.json({ ok: true }, 201);
});

studioAccounts.delete('/api/studio/team/:email', async (c) => {
  owner(c.get('operator'));
  const email = normalizeEmail(c.req.param('email'));
  const [removed] = await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM studio_members WHERE email=? AND role='editor'",
    ).bind(email),
    c.env.DB.prepare(
      'DELETE FROM session WHERE userId IN (SELECT id FROM user WHERE email=?) AND NOT EXISTS (SELECT 1 FROM studio_members WHERE email=?)',
    ).bind(email, email),
  ]);
  if (!removed.meta.changes)
    return c.json({ error: 'That teammate could not be removed.' }, 404);
  return c.json({ ok: true });
});
