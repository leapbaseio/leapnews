import { Hono, type Context } from 'hono';
import type { AuthenticationResponseJSON } from '@simplewebauthn/browser';
import { APIError } from 'better-auth/api';
import type { AppEnv } from './env';
import {
  permitted,
  enrollmentGrant,
  claimInvitations,
  setupMinutes,
  studioAuth,
  underLimit,
  keyFor,
} from './studio-identity';
import { HTTPException } from 'hono/http-exception';

const prefix = '/api/studio/passkeys';
export const passkeyEntryPoints = new Set(
  ['/sign-in/options', '/sign-in', '/register/options', '/register'].map(
    (path) => prefix + path,
  ),
);
function appendCookies(c: Context<AppEnv>, headers: Headers) {
  for (const cookie of headers.getSetCookie())
    c.header('Set-Cookie', cookie, { append: true });
}

export const passkeyRoutes = new Hono<AppEnv>();

async function registrationSession(c: Context<AppEnv>) {
  const auth = studioAuth(c.env);
  const current = await auth.api.getSession({ headers: c.req.raw.headers });
  if (
    !current?.user.emailVerified ||
    !(await permitted(c.env.DB, current.user.email))
  ) {
    throw new HTTPException(401, {
      message: 'Sign in before setting up a passkey.',
    });
  }
  const setup = !current.session.studioPasskey;
  if (
    setup &&
    !(await enrollmentGrant(c.env.DB, current.session.id, current.user.id))
  ) {
    throw new HTTPException(401, {
      message: 'Passkey setup has expired. Start sign-in again.',
    });
  }
  if (
    !setup &&
    Date.now() - new Date(current.session.createdAt).getTime() >=
      setupMinutes * 60_000
  ) {
    throw new HTTPException(403, {
      message:
        'Sign out and sign in with your passkey before changing passkeys.',
    });
  }
  return { auth, current, setup };
}

async function assertion(c: Context<AppEnv>) {
  const { response, name } = await c.req.json();
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new HTTPException(400, {
      message: 'Use your browser’s passkey prompt and try again.',
    });
  }
  return { response, name };
}

async function finishSession(
  c: Context<AppEnv>,
  id: string,
  user: { id: string; email: string; emailVerified: boolean },
) {
  if (!user.emailVerified)
    throw new HTTPException(401, {
      message: 'This account does not have workspace access.',
    });
  await claimInvitations(c.env.DB, user);
  const marked = await c.env.DB.prepare(
    `UPDATE session SET studioPasskey=1 WHERE id=? AND userId=?
    AND EXISTS (SELECT 1 FROM member WHERE userId=?) RETURNING id`,
  )
    .bind(id, user.id, user.id)
    .first();
  if (!marked) {
    await c.env.DB.prepare('DELETE FROM session WHERE id=?').bind(id).run();
    throw new HTTPException(401, {
      message: 'This account does not have workspace access.',
    });
  }
}

passkeyRoutes.post('/register/options', async (c) => {
  const { auth, current } = await registrationSession(c);
  const { headers, response } =
    await auth.api.generatePasskeyRegistrationOptions({
      headers: c.req.raw.headers,
      query: { name: current.user.email, context: current.session.id },
      returnHeaders: true,
    });
  appendCookies(c, headers);
  return c.json(response);
});

passkeyRoutes.post('/register', async (c) => {
  const { auth, setup, current } = await registrationSession(c);
  const { response, name } = await assertion(c);
  const label = typeof name === 'string' ? name.trim() : '';
  if (!label || label.length > 80)
    throw new HTTPException(400, {
      message: 'Enter a passkey name of up to 80 characters.',
    });
  try {
    const result = await auth.api.verifyPasskeyRegistration({
      headers: c.req.raw.headers,
      body: { response, name: label, createSession: setup },
      returnHeaders: true,
    });
    if (setup) {
      // The plugin supplements its registration response when createSession is true.
      const registered = result.response as {
        session?: { id: string };
        user?: { id: string; email: string; emailVerified: boolean };
      };
      if (!registered.session || !registered.user) {
        throw new HTTPException(503, {
          message: 'Your passkey was saved. Sign in with it to continue.',
        });
      }
      await finishSession(c, registered.session.id, registered.user);
      await c.env.DB.prepare('DELETE FROM session WHERE id=?')
        .bind(current.session.id)
        .run();
    }
    appendCookies(c, result.headers);
    return c.json({ ok: true });
  } catch (error) {
    if (error instanceof APIError && error.statusCode < 500)
      throw new HTTPException(400, {
        message: 'LeapNews could not save that passkey. Try again.',
      });
    throw error;
  }
});

async function throttleSignIn(c: Context<AppEnv>) {
  const ip = c.req.header('CF-Connecting-IP') || 'unknown';
  if (
    !(await underLimit(c.env.DB, 'passkey:' + (await keyFor(ip)), 90, 60_000))
  ) {
    throw new HTTPException(429, {
      message: 'Too many attempts. Try again in a few minutes.',
    });
  }
}

passkeyRoutes.post('/sign-in/options', async (c) => {
  await throttleSignIn(c);
  const { headers, response } = await studioAuth(
    c.env,
  ).api.generatePasskeyAuthenticationOptions({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  appendCookies(c, headers);
  return c.json(response);
});

passkeyRoutes.post('/sign-in', async (c) => {
  await throttleSignIn(c);
  const { response } = await assertion(c);
  try {
    const result = await studioAuth(c.env).api.verifyPasskeyAuthentication({
      headers: c.req.raw.headers,
      body: { response: response as AuthenticationResponseJSON },
      returnHeaders: true,
    });
    await finishSession(c, result.response.session.id, result.response.user);
    appendCookies(c, result.headers);
    return c.json({ ok: true });
  } catch (error) {
    if (error instanceof APIError && error.statusCode < 500)
      throw new HTTPException(401, {
        message: 'LeapNews could not verify that passkey. Try again.',
      });
    throw error;
  }
});

passkeyRoutes.get('/', async (c) => {
  const current = await studioAuth(c.env).api.getSession({
    headers: c.req.raw.headers,
  });
  if (!current?.user.emailVerified || !current.session.studioPasskey) {
    throw new HTTPException(401, {
      message: 'Sign in with a passkey to manage your passkeys.',
    });
  }
  const { results } = await c.env.DB.prepare(
    'SELECT id,name,createdAt FROM passkey WHERE userId=? ORDER BY createdAt,id',
  )
    .bind(current.user.id)
    .all<{ id: string; name: string; createdAt: string }>();
  return c.json(results);
});

passkeyRoutes.delete('/:id', async (c) => {
  const { current, setup } = await registrationSession(c);
  if (setup)
    throw new HTTPException(401, {
      message: 'Sign in with a passkey to manage your passkeys.',
    });
  const deleted = await c.env.DB.prepare(
    `DELETE FROM passkey WHERE id=? AND userId=?
    AND (SELECT count(*) FROM passkey AS other WHERE other.userId=?)>1 RETURNING id`,
  )
    .bind(c.req.param('id'), current.user.id, current.user.id)
    .first();
  if (!deleted)
    throw new HTTPException(409, {
      message: 'Keep at least one registered passkey on your account.',
    });
  return c.json({ ok: true });
});
