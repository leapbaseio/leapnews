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

const app = new Hono<AppEnv>();
const publicPaths = new Set([
  '/signup',
  '/widget.js',
  '/api/subscribe',
  '/api/confirm',
  '/api/unsubscribe',
  '/api/keep',
  '/api/resend/webhook',
  '/api/health',
]);
app.use('*', async (c, next) => {
  const path = c.req.path;
  const config = liveMail();
  const read = c.req.method === 'GET' || c.req.method === 'HEAD';
  const url = new URL(c.req.url);
  if (url.protocol !== 'https:') {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD')
      return c.text('Use HTTPS for this request.', 400);
    const destination = new URL(publicationOrigin(''));
    destination.pathname = url.pathname;
    destination.search = url.search;
    return c.redirect(destination.href, 308);
  }
  const localOnly =
    /^\/api\/(?:lab|crm)(?:\/|$)|^\/api\/audiences\/[^/]+\/import-crm\/?$/;
  const assistant =
    /^\/api\/assistant(?:\/|$)|^\/api\/issues\/[^/]+\/assistant\/?$/;
  if (
    path === '/api/provider/events' ||
    localOnly.test(path) ||
    path.startsWith('/studio/lab') ||
    (/^\/api\/sources(?:\/|$)/.test(path) && !githubSourcesConfig(config)) ||
    (assistant.test(path) && !openAIConfig(config))
  )
    return c.notFound();
  const isAuth = studioAuthPublic(path) || path === '/api/studio/sign-out';
  const isPublic =
    publicPaths.has(path) ||
    /^\/(confirm|unsubscribe|keep|media|brand|images|assets)\//.test(path);
  if (isAuth || !isPublic) {
    if (isAuth) {
      await next();
      c.header('Referrer-Policy', 'no-referrer');
    } else {
      const operator = await signedInOperator(c.env, c.req.raw.headers);
      if (operator) {
        c.set('operator', operator);
        if (path.startsWith('/api/') && !path.startsWith('/api/studio/'))
          await prepareRuntime(c.env, !read);
        await next();
      } else {
        c.res = path.startsWith('/api/')
          ? c.json({ error: 'Sign in to the studio.' }, 401)
          : c.redirect('/sign-in', 302);
      }
    }
    c.header('Cache-Control', 'private, no-store');
    if (!c.res.headers.has('X-Frame-Options'))
      c.header('X-Frame-Options', 'DENY');
    return;
  }
  if (
    path.startsWith('/api/') ||
    /^\/(confirm|unsubscribe|keep)\//.test(path) ||
    path === '/signup'
  ) {
    // A keep link changes consent on GET.
    await prepareRuntime(c.env, !read || path.startsWith('/keep/'));
  }
  await next();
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
    if (new URL(request.url).protocol !== 'https:') return response;
    const headers = new Headers(response.headers);
    headers.set('Strict-Transport-Security', 'max-age=31536000');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
  async scheduled(_event: ScheduledController, bindings: Bindings) {
    await prepareRuntime(bindings, true);
    const now = new Date().toISOString();
    if (await webhookSigningSecret(bindings.DB))
      await processNotices(bindings.DB, now);
    await runDueWork(bindings.DB, now, 30);
  },
};
