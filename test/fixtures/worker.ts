import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import publication from '../../worker/app';
import {
  workspaceRoute,
  workspaceRouterOptions,
} from '../../worker/workspace-route';
import { withWorkspace, workspaceBindings } from '../../worker/workspace';
import type { AppEnv } from '../../worker/env';
import {
  runJob,
  recoverCompletions,
  runDueWork,
} from '../../worker/delivery/routes';
import { acceptEvent, eventSignature } from '../../worker/delivery/events';
import { configureFault, faultModes } from '../../worker/delivery/transport';
import {
  clock,
  emailAddress,
  invalid,
  missing,
  requestBody,
  textValue,
  type Job,
} from '../../worker/delivery/store';
import { importCrm, listCrm } from './crm';
import { CoreError, object } from '../../worker/core/values';

const app = new Hono<AppEnv>(workspaceRouterOptions);
app.use('*', async (c, next) => {
  if (new URL(c.req.url).hostname !== '127.0.0.1') return c.notFound();
  const { id, path, kind } = workspaceRoute(c.req.raw);
  if (kind === 'invalid' || !['default', 'north'].includes(id))
    return c.notFound();
  const member = c.req
    .header('Cookie')
    ?.match(/(?:^|;\s*)leapnews_fixture_memberships=(both|north)(?:;|$)/)?.[1];
  const ids =
    member === 'both'
      ? ['default', 'north']
      : [member === 'north' ? 'north' : 'default'];
  if (path === '/api/studio/passkeys' && c.req.method === 'GET')
    return c.json([{ id: 'fixture-key', name: 'First passkey' }]);
  if (path === '/api/studio/workspaces') {
    return c.json(
      await Promise.all(
        ids.map(async (id) => ({
          id,
          role: 'owner',
          publication: await workspaceBindings(c.env, id)
            .DB.prepare('SELECT publication FROM settings WHERE id=1')
            .first<string>('publication'),
        })),
      ),
    );
  }
  if (
    (kind === 'studio' ||
      kind === 'api' ||
      (kind === 'legacy' && path.startsWith('/api/'))) &&
    !ids.includes(id)
  )
    return c.json({ error: 'You do not have access to this workspace.' }, 403);
  return withWorkspace(c.env, id, async (bindings) => {
    c.env = bindings;
    c.set('workspaceId', id);
    c.set('operator', { email: 'owner@example.test', role: 'owner' });
    await next();
  });
});
app.onError((err, c) => {
  if (err instanceof HTTPException || err instanceof CoreError)
    return c.json({ error: err.message }, err.status);
  throw err;
});
app.get('/api/crm/contacts', async (c) =>
  c.json(await listCrm(c.env.DB, c.req.query())),
);
app.post('/api/audiences/:id/import-crm', async (c) =>
  c.json(
    await importCrm(c.env.DB, c.req.param('id'), object(await c.req.json())),
  ),
);
app.get('/api/lab', async (c) => {
  const db = c.env.DB;
  const [messages, work] = await db.batch<Record<string, string | null>>([
    db.prepare(`SELECT id,kind,recipient,subject,html,headers,created_at AS createdAt,delivery_id AS deliveryId,
      sender, receipt AS providerId, message_key AS key, result AS status FROM mailbox ORDER BY created_at DESC,rowid DESC`),
    db.prepare(
      `SELECT id,kind,status,due_at AS dueAt,detail,ref FROM delivery_jobs ORDER BY due_at DESC,rowid DESC`,
    ),
  ]);
  const mailbox = messages.results.map((item) => {
    const headers = JSON.parse(String(item.headers)) as Record<string, string>;
    return {
      ...item,
      headers,
      sender: item.sender || headers.From || null,
      providerId:
        item.providerId ?? headers['X-Pilot-Provider-Receipt'] ?? null,
      key: item.key ?? headers['X-Pilot-Idempotency-Key'] ?? null,
    };
  });
  return c.json({ now: await clock(db), mailbox, jobs: work.results });
});

function boundedInteger(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  label: string,
) {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    throw invalid(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

app.post('/api/lab/tick', async (c) => {
  const db = c.env.DB;
  const body = await requestBody(c);
  const minutes = boundedInteger(body.minutes, 0, 0, 5_256_000, 'Minutes');
  const limit = boundedInteger(body.limit, 250, 0, 5000, 'Limit');
  if (minutes)
    await db
      .prepare(
        `UPDATE pilot_clock SET now=strftime('%Y-%m-%dT%H:%M:%fZ', now, '+'||?||' minutes') WHERE id=1`,
      )
      .bind(minutes)
      .run();
  const now = await clock(db);
  if (textValue(body.jobId)) {
    const id = textValue(body.jobId);
    const before = await db
      .prepare('SELECT * FROM delivery_jobs WHERE id=?')
      .bind(id)
      .first<Job>();
    if (!before) throw missing('This job could not be found.');
    await runJob(db, before, now);
    await recoverCompletions(db, now);
    const job = await db
      .prepare(
        'SELECT id,kind,status,due_at AS dueAt,detail,ref FROM delivery_jobs WHERE id=?',
      )
      .bind(id)
      .first();
    return c.json({
      now,
      job,
      early: before.due_at > now,
      processed: before.status === 'queued' && before.due_at <= now ? 1 : 0,
    });
  }
  return c.json(await runDueWork(db, now, limit));
});

app.post('/api/lab/fault', async (c) => {
  const data = await requestBody(c);
  const email = emailAddress(data.email);
  const mode = faultModes.find((value) => value === data.mode);
  if (!mode) throw invalid('Choose a supported local transport fault.');
  await configureFault(c.env.DB, email, mode);
  return c.json({ email, mode });
});

app.post('/api/provider/events', async (c) => {
  const db = c.env.DB;
  const body = await c.req.text();
  if (body.length > 16_384) throw invalid('This provider event is too large.');
  return c.json(
    await acceptEvent(
      db,
      body,
      c.req.header('X-Pilot-Timestamp') ?? '',
      c.req.header('X-Pilot-Signature') ?? '',
      await clock(db),
    ),
  );
});

app.post('/api/lab/event', async (c) => {
  const db = c.env.DB;
  const body = JSON.stringify(await requestBody(c));
  const now = await clock(db);
  const signature = await eventSignature(now, body);
  return c.json(await acceptEvent(db, body, now, signature, now));
});

app.route('/', publication);
export default app;
