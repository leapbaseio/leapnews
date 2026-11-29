import { publicationOrigin } from '../provider/resend';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../env';
import { getIssue } from '../core/store';
import { publicPage, subscriptionPagePolicy } from '../core/consent';
import { keepLegacyMembership, originalContactId } from '../core/legacy-links';
import {
  finalizeBroadcast,
  preflight,
  retryBroadcast,
  runSchedule,
  scheduleBroadcast,
  startBroadcast,
  unscheduleBroadcast,
} from './broadcast';
import { acceptEvent, eventSignature, report } from './events';
import {
  createFlow,
  flowActivity,
  getFlow,
  insertStep,
  listFlows,
  runFlow,
  updateFlow,
} from './flows';
import {
  createInactivityIssue,
  inactivityDays,
  inactivityReview,
  keepMembership,
  sweepInactivity,
} from './inactivity';
import {
  clock,
  emailAddress,
  instant,
  invalid,
  missing,
  requestBody,
  textValue,
  type Job,
} from './store';
import {
  configureFault,
  dispatchDelivery,
  faultModes,
  sendTest,
} from './transport';

const app = new Hono<AppEnv>();
app.onError((error, c) => {
  if (error instanceof HTTPException)
    return c.json({ error: error.message }, error.status);
  if (error instanceof SyntaxError)
    return c.json({ error: 'The request contains invalid data.' }, 400);
  console.error(error);
  return c.json(
    { error: 'The delivery operation could not be completed.' },
    500,
  );
});

async function issueFor(db: D1Database, id: string) {
  const issue = await getIssue(db, id);
  if (!issue) throw missing('This issue could not be found.');
  return issue;
}

function senderOverride(value: unknown) {
  return value === undefined || value === null || value === ''
    ? undefined
    : emailAddress(value);
}

app.get('/api/issues/:id/preflight', async (c) => {
  const issue = await issueFor(c.env.DB, c.req.param('id'));
  return c.json(
    await preflight(
      c.env.DB,
      issue,
      c.req.query('audienceId') ?? issue.audienceId ?? undefined,
      publicationOrigin(new URL(c.req.url).origin),
      senderOverride(c.req.query('from')),
    ),
  );
});

app.post('/api/issues/:id/test', async (c) => {
  const issue = await issueFor(c.env.DB, c.req.param('id'));
  const body = await requestBody(c);
  return c.json(
    await sendTest(
      c.env.DB,
      issue,
      emailAddress(body.email),
      publicationOrigin(new URL(c.req.url).origin),
      senderOverride(body.from),
    ),
  );
});

app.post('/api/issues/:id/send', async (c) => {
  const issue = await issueFor(c.env.DB, c.req.param('id'));
  const body = await requestBody(c);
  return c.json(
    await startBroadcast(
      c.env.DB,
      issue,
      textValue(body.audienceId) || issue.audienceId || '',
      publicationOrigin(new URL(c.req.url).origin),
      senderOverride(body.from),
    ),
  );
});

app.post('/api/issues/:id/schedule', async (c) => {
  const issue = await issueFor(c.env.DB, c.req.param('id'));
  const body = await requestBody(c);
  return c.json(
    await scheduleBroadcast(
      c.env.DB,
      issue,
      textValue(body.audienceId) || issue.audienceId || '',
      instant(body.at),
      publicationOrigin(new URL(c.req.url).origin),
      senderOverride(body.from),
    ),
  );
});

app.post('/api/issues/:id/unschedule', async (c) => {
  const issue = await issueFor(c.env.DB, c.req.param('id'));
  return c.json(await unscheduleBroadcast(c.env.DB, issue));
});

app.post('/api/issues/:id/retry', async (c) => {
  const body = await requestBody(c);
  return c.json(
    await retryBroadcast(
      c.env.DB,
      await issueFor(c.env.DB, c.req.param('id')),
      senderOverride(body.from),
    ),
  );
});

app.get('/api/issues/:id/report', async (c) => {
  await issueFor(c.env.DB, c.req.param('id'));
  return c.json(await report(c.env.DB, c.req.param('id')));
});

app.get('/api/flows', async (c) => c.json(await listFlows(c.env.DB)));
app.post('/api/flows', async (c) =>
  c.json(
    await createFlow(
      c.env.DB,
      await requestBody(c),
      publicationOrigin(new URL(c.req.url).origin),
    ),
    201,
  ),
);
app.get('/api/flows/:id', async (c) =>
  c.json(await getFlow(c.env.DB, c.req.param('id'))),
);
app.patch('/api/flows/:id', async (c) =>
  c.json(await updateFlow(c.env.DB, c.req.param('id'), await requestBody(c))),
);
app.post('/api/flows/:id/steps', async (c) =>
  c.json(
    await insertStep(c.env.DB, c.req.param('id'), await requestBody(c)),
    201,
  ),
);
app.get('/api/flows/:id/activity', async (c) =>
  c.json(await flowActivity(c.env.DB, c.req.param('id'))),
);

app.get('/api/audiences/:id/inactivity', async (c) =>
  c.json(
    await inactivityReview(
      c.env.DB,
      c.req.param('id'),
      inactivityDays(c.req.query('days')),
    ),
  ),
);
app.post('/api/audiences/:id/inactivity', async (c) => {
  const body = await requestBody(c);
  return c.json(
    await createInactivityIssue(
      c.env.DB,
      c.req.param('id'),
      inactivityDays(body.days ?? c.req.query('days')),
    ),
    201,
  );
});

app.get('/keep/:token', async (c) => {
  const token = c.req.param('token');
  const now = await clock(c.env.DB);
  const kept = originalContactId.test(token)
    ? await keepLegacyMembership(c.env.DB, token, now)
    : await keepMembership(c.env.DB, token, now);
  const title = kept
    ? 'You’re staying on the list'
    : 'This keep link could not update your subscription';
  const detail = kept
    ? 'We recorded that you want to keep receiving these letters.'
    : 'This link may have been superseded by a later subscription change.';
  c.header('Cache-Control', 'no-store');
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  return c.html(
    await publicPage(c.env.DB, title, `<p>${detail}</p>`),
    kept ? 200 : 410,
  );
});
app.get('/api/keep', (c) => {
  const value = c.req.query('c') ?? '';
  const token = originalContactId.test(value) ? value : 'expired';
  return c.redirect('/keep/' + encodeURIComponent(token), 307);
});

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

async function runJob(db: D1Database, job: Job, now: string) {
  if (job.status !== 'queued' || job.due_at > now) return;
  switch (job.kind) {
    case 'schedule':
      await runSchedule(db, job, now);
      break;
    case 'delivery':
      await dispatchDelivery(db, job, now);
      break;
    case 'flow':
      await runFlow(db, job, now);
      break;
    case 'inactivity':
      await sweepInactivity(db, job, now);
      break;
  }
}

async function recoverCompletions(db: D1Database, now: string) {
  const unfinished = await db
    .prepare(
      `SELECT b.issue_id FROM broadcasts b JOIN issues i ON i.id=b.issue_id
    WHERE i.status='sending' AND NOT EXISTS (SELECT 1 FROM deliveries d JOIN delivery_jobs j ON j.id='delivery-'||d.id
      WHERE d.issue_id=i.id AND j.status='queued')`,
    )
    .all<{ issue_id: string }>();
  for (const pending of unfinished.results)
    await finalizeBroadcast(db, pending.issue_id, now);
  await db
    .prepare(
      `UPDATE delivery_jobs SET due_at=? WHERE kind='flow' AND status='queued' AND due_at>?
    AND EXISTS (SELECT 1 FROM flow_enrollments n JOIN delivery_jobs j ON j.id='delivery-'||n.delivery_id
      JOIN flows f ON f.id=n.flow_id
      WHERE n.id=delivery_jobs.ref AND n.status='waiting' AND j.status!='queued' AND f.status='live')`,
    )
    .bind(now, now)
    .run();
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

export async function runDueWork(db: D1Database, now: string, limit: number) {
  await recoverCompletions(db, now);
  let processed = 0;
  const unchanged = new Set<string>();
  while (processed < limit) {
    const due = await db
      .prepare(
        `SELECT j.* FROM delivery_jobs j WHERE j.status='queued' AND j.due_at<=?
      AND (j.kind!='flow' OR EXISTS (SELECT 1 FROM flow_enrollments n JOIN flows f ON f.id=n.flow_id
        WHERE n.id=j.ref AND n.status='waiting' AND f.status='live'))
      AND (j.kind!='delivery' OR EXISTS (SELECT 1 FROM deliveries d WHERE d.id=j.ref AND (
        d.kind='broadcast' OR EXISTS (SELECT 1 FROM flow_enrollments n JOIN flows f ON f.id=n.flow_id
          WHERE n.id=d.enrollment_id AND n.status='waiting' AND f.status='live'))))
      AND NOT EXISTS (SELECT 1 FROM json_each(?) WHERE value=j.id)
      ORDER BY j.due_at,
        CASE j.kind WHEN 'schedule' THEN 0 WHEN 'delivery' THEN 1 WHEN 'flow' THEN 2 ELSE 3 END,
        (SELECT d.email FROM deliveries d WHERE j.kind='delivery' AND d.id=j.ref), j.rowid LIMIT 1`,
      )
      .bind(now, JSON.stringify([...unchanged]))
      .first<Job>();
    if (!due) break;
    const priorFlow =
      due.kind === 'flow'
        ? await db
            .prepare('SELECT revision FROM flow_enrollments WHERE id=?')
            .bind(due.ref)
            .first<number>('revision')
        : null;
    await runJob(db, due, now);
    processed++;
    const current = await db
      .prepare('SELECT status,due_at FROM delivery_jobs WHERE id=?')
      .bind(due.id)
      .first<{ status: string; due_at: string }>();
    if (current?.status === 'queued' && current.due_at === due.due_at) {
      // Several successful flow transitions can share the same due time.
      const updatedFlow =
        due.kind === 'flow'
          ? await db
              .prepare('SELECT revision FROM flow_enrollments WHERE id=?')
              .bind(due.ref)
              .first<number>('revision')
          : null;
      if (priorFlow === updatedFlow) unchanged.add(due.id);
    }
  }
  await recoverCompletions(db, now);
  return { now, processed };
}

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

export default app;
