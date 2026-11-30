import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { organization } from 'better-auth/plugins/organization';
import { memberAc, ownerAc } from 'better-auth/plugins/organization/access';
import { magicLink } from 'better-auth/plugins/magic-link';
import { passkey } from '@better-auth/passkey';
import { HTTPException } from 'hono/http-exception';
import type { Bindings } from './env';
import { workspaceBindings } from './workspace';
import { escapeHtml } from './core/render';
import { validEmail } from './core/values';
import {
  publicationOrigin,
  reserveResendSlot,
  sendStudioMail,
} from './provider/resend';

const accessWindow = 24 * 60 * 60 * 1000;
const linkMinutes = 15;
const codeAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const setupMinutes = 10;

export function enrollmentGrant(
  db: D1Database,
  sessionId: string,
  userId: string,
) {
  return db
    .prepare(
      'SELECT 1 FROM studio_passkey_setup WHERE sessionId=? AND userId=? AND expiresAt>?',
    )
    .bind(sessionId, userId, Date.now())
    .first();
}

export function enrolled(db: D1Database, email: string) {
  return db
    .prepare(
      'SELECT 1 FROM passkey JOIN user ON user.id=passkey.userId WHERE user.email=? COLLATE NOCASE LIMIT 1',
    )
    .bind(email)
    .first();
}

export async function sendSetupMail(
  env: Bindings,
  email: string,
  token: string | null,
  publication?: string,
) {
  const url = new URL(
    token ? '/sign-in/confirm' : '/sign-in',
    publicationOrigin(''),
  );
  const subject = publication
    ? 'You’re invited to the LeapNews studio'
    : 'Your LeapNews setup code';
  const intro = publication
    ? 'You’ve been invited to manage ' + escapeHtml(publication) + '.'
    : 'Set up your LeapNews studio passkey.';
  const instruction = token
    ? 'Your setup code is <strong>' +
      escapeHtml(token) +
      '</strong>. It expires in ' +
      linkMinutes +
      ' minutes.'
    : 'Sign in with your existing passkey to open the workspace.';
  const html =
    '<p>' +
    intro +
    '</p><p>' +
    instruction +
    '</p><p><a href="' +
    escapeHtml(url.href) +
    '">' +
    (token ? 'Set up passkey' : 'Open studio') +
    '</a></p>';
  const sender = env.STUDIO_AUTH_FROM;
  if (!sender || !validEmail(sender))
    throw new Error('Studio email sender is unavailable.');
  if (await reserveResendSlot(env.DB))
    throw new Error('Studio email is temporarily busy.');
  const result = await sendStudioMail(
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
}

export function permitted(db: D1Database, email: string) {
  return db
    .prepare(
      `SELECT 1 FROM member JOIN user ON user.id=member.userId WHERE user.email=? COLLATE NOCASE
     UNION ALL
     SELECT 1 FROM invitation WHERE email=? AND status='pending' AND expiresAt>? LIMIT 1`,
    )
    .bind(email, email, new Date().toISOString())
    .first();
}

// Accept invitations for this verified mailbox in one D1 transaction. Multiple
// tabs may arrive together. The session's activeOrganizationId is never needed.
export async function claimInvitations(
  db: D1Database,
  account: { id: string; email: string },
) {
  const now = new Date().toISOString();
  const pending = "email=? AND status='pending' AND expiresAt>?";
  if (
    !(await db
      .prepare(`SELECT 1 FROM invitation WHERE ${pending} LIMIT 1`)
      .bind(account.email, now)
      .first())
  )
    return;
  await db.batch([
    db
      .prepare(
        `INSERT INTO member(id,organizationId,userId,role,createdAt)
      SELECT lower(hex(randomblob(16))),organizationId,?,role,? FROM invitation WHERE ${pending}
      ON CONFLICT(organizationId,userId) DO NOTHING`,
      )
      .bind(account.id, now, account.email, now),
    db
      .prepare(`UPDATE invitation SET status='accepted' WHERE ${pending}`)
      .bind(account.email, now),
  ]);
}

export async function publicationName(
  env: Bindings,
  id: string,
): Promise<string> {
  const name = await workspaceBindings(env, id)
    .DB.prepare('SELECT publication FROM settings WHERE id=1')
    .first<string>('publication');
  if (!name)
    throw new HTTPException(503, {
      message: 'Publication settings are unavailable.',
    });
  return name;
}

export function studioAuth(env: Bindings) {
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
    advanced: {
      cookiePrefix: 'leapnews',
      useSecureCookies: new URL(origin).protocol === 'https:',
    },
    session: {
      expiresIn: 8 * 3600,
      disableSessionRefresh: true,
      freshAge: setupMinutes * 60,
      cookieCache: { enabled: false },
      additionalFields: {
        studioPasskey: {
          type: 'boolean',
          defaultValue: false,
          required: false,
          input: false,
        },
      },
    },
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
      passkey({
        rpID: new URL(origin).hostname,
        rpName: 'LeapNews',
        origin,
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required',
        },
        registration: {
          async afterVerification({ ctx, user, context }) {
            const current = ctx.context.session;
            if (
              !current ||
              current.session.id !== context ||
              current.user.id !== user.id
            )
              throw new APIError('FORBIDDEN', {
                message: 'Start passkey setup again.',
              });
            if (!current.session.studioPasskey) {
              // Consume the single enrollment grant only after the device has verified.
              const grant = await env.DB.prepare(
                `DELETE FROM studio_passkey_setup WHERE userId=? AND sessionId=?
                AND expiresAt>? AND NOT EXISTS (SELECT 1 FROM passkey WHERE userId=?) RETURNING userId`,
              )
                .bind(user.id, context, Date.now(), user.id)
                .first();
              if (!grant)
                throw new APIError('FORBIDDEN', {
                  message: 'Start passkey setup again.',
                });
            }
          },
        },
      }),
      organization({
        allowUserToCreateOrganization: false,
        roles: { owner: ownerAc, editor: memberAc },
        invitationExpiresIn: accessWindow / 1000,
        requireEmailVerificationOnInvitation: true,
      }),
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
          const invite = metadata?.invitation === true;
          const publication = invite
            ? await publicationName(env, String(metadata?.workspaceId))
            : undefined;
          await sendSetupMail(env, email, token, publication);
        },
      }),
    ],
  });
}

export async function underLimit(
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

export async function keyFor(value: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
