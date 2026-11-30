import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './env';
import { readNow } from './core/store';
import { CoreError } from './core/values';
import core from './core/routes';
import delivery from './delivery/routes';
import connections from './provider/connection-routes';

const app = new Hono<AppEnv>();
app.get('/api/clock', async (c) => c.json({ now: await readNow(c.env.DB) }));
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin');
  if (
    origin &&
    origin !== new URL(c.req.url).origin &&
    c.req.path !== '/api/subscribe'
  ) {
    return c.json({ error: 'Open this action from the studio.' }, 403);
  }
  await next();
});
app.get('/api/health', (c) => c.json({ ok: true }));
app.route('/', connections);
app.route('/', core);
app.route('/', delivery);
app.all('/api/*', (c) => c.json({ error: 'Unknown API route.' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException)
    return err.res ?? c.json({ error: err.message }, err.status);
  if (err instanceof CoreError)
    return c.json({ error: err.message }, err.status);
  if (err instanceof SyntaxError)
    return c.json({ error: 'The request contains invalid data.' }, 400);
  console.error(err);
  return c.json({ error: 'The operation could not be completed.' }, 500);
});
app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
