import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { organization } from 'better-auth/plugins/organization';
import { memberAc, ownerAc } from 'better-auth/plugins/organization/access';
import { magicLink } from 'better-auth/plugins/magic-link';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, Bindings, StudioOperator } from './env';
import type { StudioWorkspace, WorkspaceRoleChange } from '../shared/model';
import { workspaceBindings } from './workspace';
import { escapeHtml } from './core/render';
import { formData, uploadedImage } from './core/images';
import { CoreError, normalizeEmail, validEmail } from './core/values';
import {
  publicationOrigin,
  reserveResendSlot,
  sendStudioMail,
} from './provider/resend';

const accessWindow = 24 * 60 * 60 * 1000;
const linkMinutes = 15;
const codeAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const authPages = new Set(['/sign-in', '/sign-in/confirm']);
const entryPoints = new Set(['/api/studio/sign-in', '/api/studio/confirm']);
export const studioAuthPublic = (path: string) =>
  authPages.has(path) || entryPoints.has(path);

function permitted(db: D1Database, email: string) {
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
async function claimInvitations(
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

async function publicationName(env: Bindings, id: string): Promise<string> {
  const name = await workspaceBindings(env, id)
    .DB.prepare('SELECT publication FROM settings WHERE id=1')
    .first<string>('publication');
  if (!name)
    throw new HTTPException(503, {
      message: 'Publication settings are unavailable.',
    });
  return name;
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
            ? await publicationName(env, String(metadata?.workspaceId))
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
        },
      }),
    ],
  });
}

export async function signedInOperator(
  env: Bindings,
  headers: Headers,
  workspaceId?: string,
): Promise<StudioOperator | null> {
  if (!headers.has('Cookie')) return null;
  const session = await studioAuth(env).api.getSession({ headers });
  if (!session?.user.emailVerified) return null;
  await claimInvitations(env.DB, session.user);
  const membership = await env.DB.prepare(
    `SELECT role FROM member WHERE userId=? ${workspaceId === undefined ? '' : 'AND organizationId=?'}
     ORDER BY (organizationId='default') DESC,organizationId LIMIT 1`,
  )
    .bind(session.user.id, ...(workspaceId === undefined ? [] : [workspaceId]))
    .first<StudioOperator['role']>('role');
  return (
    membership && {
      email: session.user.email,
      role: membership,
      ...(session.user.name && { name: session.user.name }),
      ...(photoKey(session.user.image) && { photo: session.user.image! }),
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

const workspaceOwner = `SELECT 1 FROM member JOIN user ON user.id=member.userId
  WHERE organizationId=? AND user.email=? COLLATE NOCASE AND role='owner'
    AND user.emailVerified=1`;

async function requireCurrentOwner(
  db: D1Database,
  workspaceId: string,
  actor: string,
) {
  if (!(await db.prepare(workspaceOwner).bind(workspaceId, actor).first()))
    throw new HTTPException(403, {
      message: 'Only a workspace owner can change team access.',
    });
}

// Stage the audit entry and mutate its exact membership in the same D1 batch.
// Recheck the actor's role inside that batch to serialize concurrent owner changes.
function recordRoleChange(
  db: D1Database,
  id: string,
  workspaceId: string,
  actor: string,
  email: string,
  role: WorkspaceRoleChange['nextRole'],
) {
  return db
    .prepare(
      `INSERT INTO workspace_role_changes
      (id,organization_id,member_id,actor_email,member_email,previous_role,next_role,changed_at)
     SELECT ?,organizationId,member.id,?,user.email,member.role,?,?
     FROM member JOIN user ON user.id=member.userId
     WHERE organizationId=? AND user.email=? COLLATE NOCASE
       AND (? IS NULL OR (user.emailVerified=1 AND member.role<>?))
       AND EXISTS (${workspaceOwner})`,
    )
    .bind(
      id,
      actor,
      role,
      new Date().toISOString(),
      workspaceId,
      email,
      role,
      role,
      workspaceId,
      actor,
    );
}

async function mutateTeam(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('workspace_last_owner')
    )
      throw new HTTPException(409, {
        message: 'This workspace must keep at least one verified owner.',
      });
    throw error;
  }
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

function photoKey(value: string | null | undefined) {
  return value?.match(
    /^\/api\/studio\/photo\?v=([a-f0-9-]{36}\.(?:png|jpg|gif|webp|avif))$/,
  )?.[1];
}

studioAccounts.get('/api/studio/photo', async (c) => {
  const key = photoKey(c.get('operator').photo);
  if (!key || c.req.query('v') !== key) return c.notFound();
  const image = await c.env.IMAGES.get('account/' + key);
  if (!image) return c.notFound();
  const headers = new Headers({ 'X-Content-Type-Options': 'nosniff' });
  image.writeHttpMetadata(headers);
  return new Response(image.body, { headers });
});

studioAccounts.patch('/api/studio/profile', async (c) => {
  const multipart = c.req
    .header('Content-Type')
    ?.startsWith('multipart/form-data');
  const { email, role, photo } = c.get('operator');
  let input: unknown;
  let image: Awaited<ReturnType<typeof uploadedImage>> | undefined;
  let remove = false;
  try {
    if (multipart) {
      const form = await formData(c.req.raw);
      input = form.get('name');
      remove = form.get('removePhoto') === 'true';
      const file = form.get('photo');
      if (file) image = await uploadedImage(file);
    } else {
      input = (await c.req.json())?.name;
    }
  } catch (error) {
    if (error instanceof CoreError)
      return c.json({ error: error.message }, error.status);
    throw error;
  }
  if (typeof input !== 'string' || input.trim().length > 80)
    return c.json(
      { error: 'Enter a display name of up to 80 characters.' },
      400,
    );
  const name = input.trim();
  const key = image && `${crypto.randomUUID()}.${image.extension}`;
  if (key && image)
    await c.env.IMAGES.put('account/' + key, image.bytes, {
      httpMetadata: { contentType: image.type },
    });
  const next = key ? '/api/studio/photo?v=' + key : remove ? null : photo;
  let response: Response;
  try {
    response = await studioAuth(c.env).api.updateUser({
      headers: c.req.raw.headers,
      body: { name, ...(next !== photo && { image: next }) },
      asResponse: true,
    });
  } catch (error) {
    if (key) await c.env.IMAGES.delete('account/' + key).catch(() => {});
    throw error;
  }
  if (!response.ok) {
    if (key) await c.env.IMAGES.delete('account/' + key).catch(() => {});
    return response;
  }
  const old = photoKey(photo);
  if (old && next !== photo)
    await c.env.IMAGES.delete('account/' + old).catch(() => {});
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const cookie of response.headers.getSetCookie())
    headers.append('Set-Cookie', cookie);
  return Response.json(
    { email, role, ...(name && { name }), ...(next && { photo: next }) },
    { headers },
  );
});

studioAccounts.get('/api/studio/workspaces', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT organization.id,organization.name AS publication,member.role FROM member
     JOIN organization ON organization.id=member.organizationId JOIN user ON user.id=member.userId
     WHERE user.email=? ORDER BY (organizationId='default') DESC,organizationId`,
  )
    .bind(c.get('operator').email)
    .all<StudioWorkspace>();
  return c.json(
    await Promise.all(
      results.map(async (workspace) => ({
        ...workspace,
        publication: await publicationName(c.env, workspace.id).catch(
          () => workspace.publication,
        ),
      })),
    ),
  );
});

studioAccounts.get('/api/studio/team', async (c) => {
  owner(c.get('operator'));
  const { results } = await c.env.DB.prepare(
    `SELECT user.email,member.role,CASE WHEN user.emailVerified=1 THEN 'active' ELSE 'invited' END AS status
     FROM member JOIN user ON user.id=member.userId WHERE organizationId=?
     UNION ALL
     SELECT email,role,CASE WHEN expiresAt<=? THEN 'expired' ELSE 'invited' END FROM invitation
     WHERE organizationId=? AND status='pending' ORDER BY role DESC,email`,
  )
    .bind(c.get('workspaceId'), new Date().toISOString(), c.get('workspaceId'))
    .all();
  return c.json(results);
});

studioAccounts.get('/api/studio/team/role-history', async (c) => {
  owner(c.get('operator'));
  const { results } = await c.env.DB.prepare(
    `SELECT id, actor_email AS actorEmail, member_email AS memberEmail,
      previous_role AS previousRole, next_role AS nextRole, changed_at AS changedAt
     FROM workspace_role_changes WHERE organization_id=?
     ORDER BY changed_at DESC, rowid DESC LIMIT 20`,
  )
    .bind(c.get('workspaceId'))
    .all<WorkspaceRoleChange>();
  return c.json(results);
});

studioAccounts.post('/api/studio/team', async (c) => {
  owner(c.get('operator'));
  const input = await c.req.json();
  const email = normalizeEmail(input?.email);
  if (!validEmail(email))
    return c.json({ error: 'Enter a valid email address.' }, 400);
  const db = c.env.DB;
  const workspaceId = c.get('workspaceId');
  if (
    !(await underLimit(
      db,
      'invite:' + workspaceId + ':' + (await keyFor(email)),
      1,
      60_000,
    ))
  ) {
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
  // The plugin resends current invitations. Retire expired ones before reissuing.
  await db
    .prepare(
      "UPDATE invitation SET status='canceled' WHERE organizationId=? AND email=? AND status='pending' AND expiresAt<=?",
    )
    .bind(workspaceId, email, new Date().toISOString())
    .run();
  try {
    await studioAuth(c.env).api.createInvitation({
      headers: c.req.raw.headers,
      body: {
        organizationId: workspaceId,
        email,
        role: 'editor',
        resend: true,
      },
    });
  } catch (error) {
    if (error instanceof APIError && error.statusCode < 500) {
      if (error.body?.code === 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION')
        return c.json({ error: 'This person already has studio access.' }, 409);
      return c.json(
        { error: 'The invitation could not be created.' },
        error.statusCode === 403 ? 403 : 400,
      );
    }
    throw error;
  }
  try {
    await studioAuth(c.env).api.signInMagicLink({
      body: { email, metadata: { invitation: true, workspaceId } },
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

studioAccounts.patch('/api/studio/team/:email', async (c) => {
  const operator = c.get('operator');
  owner(operator);
  const email = normalizeEmail(c.req.param('email'));
  const input = await c.req.json<{ role?: unknown }>().catch(() => null);
  const role = input?.role;
  if (role !== 'owner' && role !== 'editor')
    return c.json({ error: 'Choose Owner or Editor.' }, 400);
  if (!validEmail(email))
    return c.json({ error: 'Enter a valid email address.' }, 400);
  const workspaceId = c.get('workspaceId');
  const { DB: db } = c.env;
  const change = crypto.randomUUID();
  const [recorded] = await mutateTeam(db, [
    recordRoleChange(db, change, workspaceId, operator.email, email, role),
    db
      .prepare(
        `UPDATE member SET role=? WHERE id=(
        SELECT member_id FROM workspace_role_changes WHERE id=?
      )`,
      )
      .bind(role, change),
  ]);
  if (!recorded.meta.changes) {
    await requireCurrentOwner(db, workspaceId, operator.email);
    const current = await db
      .prepare(
        `SELECT member.role FROM member JOIN user ON user.id=member.userId
       WHERE organizationId=? AND user.email=? COLLATE NOCASE AND user.emailVerified=1`,
      )
      .bind(workspaceId, email)
      .first<StudioOperator['role']>('role');
    if (!current)
      return c.json({ error: 'Only active teammates can change roles.' }, 404);
    if (current !== role)
      return c.json({ error: 'The teammate’s role changed. Try again.' }, 409);
  }
  return c.json({ ok: true });
});

studioAccounts.delete('/api/studio/team/:email', async (c) => {
  const operator = c.get('operator');
  owner(operator);
  const email = normalizeEmail(c.req.param('email'));
  if (!validEmail(email))
    return c.json({ error: 'Enter a valid email address.' }, 400);
  const workspaceId = c.get('workspaceId');
  const { DB: db } = c.env;
  const change = crypto.randomUUID();
  // Revoke invitations and seats inside the same transaction as invitation acceptance.
  const [invitation, recorded] = await mutateTeam(db, [
    db
      .prepare(
        `UPDATE invitation SET status='canceled'
       WHERE organizationId=? AND email=? AND status='pending'
         AND EXISTS (${workspaceOwner})`,
      )
      .bind(workspaceId, email, workspaceId, operator.email),
    recordRoleChange(db, change, workspaceId, operator.email, email, null),
    db
      .prepare(
        `DELETE FROM member WHERE id=(
        SELECT member_id FROM workspace_role_changes WHERE id=?
      )`,
      )
      .bind(change),
  ]);
  if (!invitation.meta.changes && !recorded.meta.changes) {
    await requireCurrentOwner(db, workspaceId, operator.email);
    return c.json({ error: 'That teammate could not be removed.' }, 404);
  }
  await db
    .prepare(
      `DELETE FROM session WHERE userId IN (SELECT id FROM user WHERE email=? COLLATE NOCASE)
    AND NOT EXISTS(SELECT 1 FROM member WHERE member.userId=session.userId)
    AND NOT EXISTS(SELECT 1 FROM invitation WHERE email=? AND status='pending' AND expiresAt>?)`,
    )
    .bind(email, email, new Date().toISOString())
    .run();
  return c.json({ ok: true });
});
