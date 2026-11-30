import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import publication from './app';
import { runDueWork } from './delivery/routes';
import { prepareRuntime } from './provider/runtime';
import { openAIConfig } from './provider/openai';
import { githubSourcesConfig } from './provider/github';
import { liveMail, publicationOrigin } from './provider/resend';
import { processNotices } from './provider/confirmations';
import { resendWebhook } from './provider/webhook';
import { webhookSigningSecret } from './provider/tracking';
import {
  signedInOperator,
  studioAccounts,
  studioAuthPublic,
} from './studio-auth';
import type { AppEnv, Bindings } from './env';
import { withWorkspace } from './workspace';
import { workspaceRoute, workspaceRouterOptions } from './workspace-route';

const app = new Hono<AppEnv>(workspaceRouterOptions);
const globalPrivate = new Set([
  '/api/studio/workspaces',
  '/api/studio/profile',
  '/api/studio/photo',
]);
const fixtureRoute =
  /^\/api\/(?:lab|crm)(?:\/|$)|^\/api\/audiences\/[^/]+\/import-crm\/?$|^\/api\/provider\/events$|^\/studio\/lab(?:\/|$)/;
const assistant =
  /^\/api\/assistant(?:\/|$)|^\/api\/issues\/[^/]+\/assistant\/?$/;

function unavailableIntegration(path: string, config: Bindings) {
  return (
    (/^\/api\/sources(?:\/|$)/.test(path) && !githubSourcesConfig(config)) ||
    (assistant.test(path) && !openAIConfig(config))
  );
}

function installationAsset(path: string) {
  return /^\/(brand|images|assets)\//.test(path) || path === '/api/health';
}

app.use('*', async (c, next) => {
  const installationConfig = liveMail();
  const url = new URL(c.req.url);
  const read = c.req.method === 'GET' || c.req.method === 'HEAD';
  if (
    url.protocol !== 'https:' &&
    !(url.hostname === 'localhost' && url.origin === publicationOrigin(''))
  ) {
    if (!read) return c.text('Use HTTPS for this request.', 400);
    const destination = new URL(publicationOrigin(''));
    destination.pathname = url.pathname;
    destination.search = url.search;
    return c.redirect(destination.href, 308);
  }

  const { id, kind, path } = workspaceRoute(c.req.raw);
  if (kind === 'invalid' || fixtureRoute.test(path)) return c.notFound();
  if (
    kind === 'legacy' &&
    !installationConfig.INTEGRATION_ENCRYPTION_KEY &&
    unavailableIntegration(path, installationConfig)
  )
    return c.notFound();
  if (kind === 'legacy' && installationAsset(path)) return next();

  const isPublic = kind === 'public';
  if (studioAuthPublic(path) || path === '/api/studio/sign-out') return next();

  const installation = c.env;
  const api = path.startsWith('/api/');
  const global =
    path === '/api/studio/passkeys' ||
    path.startsWith('/api/studio/passkeys/') ||
    globalPrivate.has(path) ||
    (!api && kind === 'legacy');
  // Global account routes use the installation's identity and sign-in mail.
  // Scoped team management also needs the installation DB to change membership.
  if (!isPublic) {
    const operator = await signedInOperator(
      installation,
      c.req.raw.headers,
      global ? undefined : id,
    );
    if (!operator) {
      if (!global && (await signedInOperator(installation, c.req.raw.headers)))
        return c.json(
          { error: 'You do not have access to this workspace.' },
          403,
        );
      return api
        ? c.json({ error: 'Sign in to the studio.' }, 401)
        : c.redirect('/sign-in', 302);
    }
    c.set('operator', operator);
  }
  if (global) return next();
  c.set('workspaceId', id);

  if (
    isPublic &&
    !(await installation.DB.prepare('SELECT id FROM organization WHERE id=?')
      .bind(id)
      .first())
  )
    return c.notFound();
  if (path.startsWith('/api/studio/') || kind === 'studio') return next();

  return withWorkspace(installation, id, async (bindings) => {
    c.env = bindings;
    const config = liveMail();
    if (unavailableIntegration(path, config)) return c.notFound();
    if (
      api ||
      /^\/(confirm|unsubscribe|keep)\//.test(path) ||
      path === '/signup'
    ) {
      await prepareRuntime(bindings, !read || path.startsWith('/keep/'));
    }
    await next();
  });
});
app.post('/api/resend/webhook', async (c) =>
  c.json(await resendWebhook(c.env.DB, c.req.raw)),
);
app.route('/', studioAccounts);
app.route('/', publication);
app.onError((err, c) => {
  if (err instanceof HTTPException)
    return err.res ?? c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'The operation could not be completed.' }, 500);
});

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    const response = await app.fetch(request, env, ctx);
    const secure = new URL(request.url).protocol === 'https:';
    const headers = new Headers(response.headers);
    // Apply private caching even when an asset response supplies its own headers.
    const { kind, path } = workspaceRoute(request);
    if (kind !== 'public' && !(kind === 'legacy' && installationAsset(path))) {
      headers.set('Cache-Control', 'private, no-store');
      if (!headers.has('X-Frame-Options'))
        headers.set('X-Frame-Options', 'DENY');
      if (studioAuthPublic(path) || path === '/api/studio/sign-out')
        headers.set('Referrer-Policy', 'no-referrer');
    }
    if (secure) headers.set('Strict-Transport-Security', 'max-age=31536000');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
  async scheduled(_event: ScheduledController, env: Bindings) {
    const { results } = await env.DB.prepare(
      'SELECT id FROM organization ORDER BY id',
    ).all<{ id: string }>();
    const failed: string[] = [];
    for (const { id } of results) {
      try {
        await withWorkspace(env, id, async (bindings) => {
          if (!bindings.RESEND_API_KEY) return;
          await prepareRuntime(bindings, true);
          const now = new Date().toISOString();
          if (await webhookSigningSecret(bindings.DB))
            await processNotices(bindings.DB, now);
          await runDueWork(bindings.DB, now, 30);
        });
      } catch (error) {
        console.error(
          'Workspace scheduler failed',
          id,
          error instanceof Error ? error.name : 'Error',
        );
        failed.push(id);
      }
    }
    if (failed.length)
      throw new Error('Workspace scheduler failed for ' + failed.join(', '));
  },
};
