import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import core from './core/routes';
import delivery from './delivery/routes';
import type { AppEnv } from './env';

const app = new Hono<AppEnv>();
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin');
  if (origin && origin !== new URL(c.req.url).origin && c.req.path !== '/api/subscribe') {
    return c.json({ error: 'Open this action from the local studio.' }, 403);
  }
  await next();
});
app.get('/api/health', c => c.json({ ok: true }));
app.route('/', core);
app.route('/', delivery);
app.all('/api/*', c => c.json({ error: 'Unknown API route.' }, 404));
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.res ?? c.json({ error: err.message }, err.status);
  if (err instanceof SyntaxError) return c.json({ error: 'The request contains invalid data.' }, 400);
  console.error(err);
  return c.json({ error: 'The operation could not be completed.' }, 500);
});
app.get('*', c => c.env.ASSETS.fetch(c.req.raw));

export default app;
