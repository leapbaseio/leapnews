import { welcomeSeries } from '../../shared/welcome-series';
import { HTTPException } from 'hono/http-exception';
import { requireSendingSetup } from './broadcast';
import type { Flow, Issue } from '../../shared/model';
import {
  createIssue,
  getIssue,
  getSettings,
  senderReadiness,
} from '../core/store';
import {
  addTime,
  audienceExists,
  clock,
  conflict,
  eligibility,
  invalid,
  maySend,
  MINUTE,
  missing,
  textValue,
  uid,
  type FlowRow,
  type Job,
  type Snapshot,
  type Step,
} from './store';

type Enrollment = {
  id: string;
  flow_id: string;
  member_id: string;
  email: string;
  status: 'waiting' | 'completed' | 'exited';
  cursor_step_id: string | null;
  booked_revision: number | null;
  booked_target_id: string | null;
  delivery_id: string | null;
  due_at: string;
  revision: number;
};
type FlowPatch = {
  name?: unknown;
  audienceId?: unknown;
  steps?: unknown;
  status?: unknown;
  revision?: unknown;
};
const flowStatuses = ['draft', 'live', 'paused', 'archived'];

function flowName(value: unknown) {
  const name = textValue(value);
  if (!name || name.length > 100)
    throw invalid('Give the flow a name of 1 to 100 characters.');
  return name;
}

function delayMinutes(value: unknown) {
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 365 * 24 * 60)
    throw invalid('Waits must be between one minute and 365 days.');
  return minutes;
}

function stepsOf(row: FlowRow) {
  return JSON.parse(row.steps) as Step[];
}

async function flowRow(db: D1Database, id: string) {
  const flow = await db
    .prepare('SELECT * FROM flows WHERE id=?')
    .bind(id)
    .first<FlowRow>();
  if (!flow) throw missing('This flow could not be found.');
  return flow;
}

async function serializeFlow(db: D1Database, row: FlowRow) {
  const [enrollments, activity] = await db.batch<
    Record<string, string | number | null>
  >([
    db
      .prepare(
        `SELECT count(*) AS enrolled,count(CASE WHEN status='waiting' THEN 1 END) AS waiting,
      count(CASE WHEN status='completed' THEN 1 END) AS completed,count(CASE WHEN status='exited' THEN 1 END) AS exited
      FROM flow_enrollments WHERE flow_id=?`,
      )
      .bind(row.id),
    db
      .prepare(
        `SELECT step_id, sum(sent) AS sent,sum(skipped) AS skipped,sum(waiting) AS waiting FROM (
        SELECT step_id,count(CASE WHEN action='sent' THEN 1 END) AS sent,
          count(CASE WHEN action IN ('skipped','failed','uncertain') THEN 1 END) AS skipped,0 AS waiting
          FROM flow_activity WHERE flow_id=? AND step_id IS NOT NULL GROUP BY step_id
        UNION ALL
        SELECT coalesce(d.step_id,n.booked_target_id) AS step_id,0 AS sent,0 AS skipped,count(*) AS waiting
          FROM flow_enrollments n LEFT JOIN deliveries d ON d.id=n.delivery_id
          WHERE n.flow_id=? AND n.status='waiting' GROUP BY coalesce(d.step_id,n.booked_target_id)
      ) GROUP BY step_id`,
      )
      .bind(row.id, row.id),
  ]);
  const byStep = new Map(
    activity.results.map((entry) => [entry.step_id, entry]),
  );
  const counts = enrollments.results[0];
  return {
    id: row.id,
    name: row.name,
    audienceId: row.audience_id,
    status: row.status,
    revision: row.revision,
    enrolled: Number(counts.enrolled),
    completed: Number(counts.completed),
    waiting: Number(counts.waiting),
    exited: Number(counts.exited),
    steps: stepsOf(row).map(({ createdRevision, ...step }) => {
      const summary = byStep.get(step.id);
      return {
        ...step,
        sent: Number(summary?.sent ?? 0),
        skipped: Number(summary?.skipped ?? 0),
        waiting: Number(summary?.waiting ?? 0),
      };
    }),
  };
}

type EmailChecks = Map<
  string,
  { emailSubject: string; emailProblem: string | null }
>;

export async function getFlow(
  db: D1Database,
  id: string,
  checks?: EmailChecks,
) {
  const flow = await serializeFlow(db, await flowRow(db, id));
  const emails = checks ?? (await inspectFlowEmails(db, id));
  return {
    ...flow,
    steps: flow.steps.map((step) =>
      step.kind === 'email'
        ? {
            ...step,
            ...(emails.get(step.issueId ?? '') ?? {
              emailProblem: 'The linked email is missing.',
            }),
          }
        : step,
    ),
  };
}

export async function listFlows(db: D1Database) {
  const rows = await db
    .prepare('SELECT * FROM flows ORDER BY created_at DESC,name,id')
    .all<FlowRow>();
  return await Promise.all(rows.results.map((row) => serializeFlow(db, row)));
}

export async function flowActivity(db: D1Database, id: string) {
  await flowRow(db, id);
  const rows = await db
    .prepare(
      `SELECT id,email,action,at,step_id AS stepId,detail FROM flow_activity
    WHERE flow_id=? ORDER BY at DESC,id DESC`,
    )
    .bind(id)
    .all();
  return rows.results;
}

export async function createFlow(
  db: D1Database,
  input: Record<string, unknown>,
  origin: string,
) {
  const name = flowName(input.name);
  const audienceId = textValue(input.audienceId);
  await audienceExists(db, audienceId);
  if (
    input.starter !== undefined &&
    input.starter !== 'welcome' &&
    input.starter !== 'welcome-outline' &&
    input.starter !== 'blank'
  )
    throw invalid('Choose a blank or welcome flow.');
  const id = uid();
  const now = await clock(db);
  const steps: Step[] = [];
  try {
    const outline = input.starter === 'welcome-outline';
    if (outline || input.starter === 'welcome') {
      for (const note of welcomeSeries) {
        if (note.waitDays)
          steps.push({
            id: uid(),
            kind: 'delay',
            minutes: note.waitDays * 1440,
            createdRevision: 1,
          });
        const issue = await createIssue(db, {
          audienceId,
          flowId: id,
          subject: outline ? note.subject : note.title,
          content: outline
            ? undefined
            : {
                eyebrow: '',
                title: note.title,
                deck: '',
                blocks: [{ id: uid(), kind: 'text', text: note.text }],
              },
        });
        steps.push({
          id: uid(),
          kind: 'email',
          issueId: issue.id,
          ready: true,
          createdRevision: 1,
        });
      }
    }
    steps.push({ id: uid(), kind: 'end', createdRevision: 1 });
    await db
      .prepare(
        `INSERT INTO flows (id,name,audience_id,steps,origin,write_token,created_at) VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(id, name, audienceId, JSON.stringify(steps), origin, uid(), now)
      .run();
  } catch (error) {
    await db
      .prepare(
        'DELETE FROM issues WHERE flow_id=? AND NOT EXISTS (SELECT 1 FROM flows WHERE id=?)',
      )
      .bind(id, id)
      .run();
    throw error;
  }
  return await getFlow(db, id);
}

function validateSteps(value: unknown, base: Step[]) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50)
    throw invalid('A flow must have between 1 and 50 steps.');
  const indexed = new Map(base.map((step) => [step.id, step]));
  const seen = new Set<string>();
  const steps = value.map((entry) => {
    if (!entry || typeof entry !== 'object')
      throw invalid('Every flow step must be an object.');
    const saved = indexed.get(entry.id);
    if (!saved || seen.has(saved.id) || entry.kind !== saved.kind)
      throw invalid('Use the step insertion action to add a new step.');
    seen.add(saved.id);
    if (saved.kind === 'delay')
      return {
        ...saved,
        minutes: delayMinutes(entry.minutes ?? saved.minutes),
      };
    if (saved.kind === 'email')
      return {
        ...saved,
        ready: typeof entry.ready === 'boolean' ? entry.ready : saved.ready,
      };
    return saved;
  });
  if (steps[steps.length - 1]?.kind !== 'end')
    throw invalid('Keep the End step last.');
  return steps;
}

function contentProblem(issue: Pick<Issue, 'subject' | 'content'>) {
  if (!issue.subject.trim() || issue.subject.trim() === 'Untitled issue')
    return 'Add a subject to this email.';
  return maySend(issue) ? null : 'Add content to this email.';
}

async function inspectFlowEmails(
  db: D1Database,
  flowId: string,
): Promise<EmailChecks> {
  const issues = await db
    .prepare('SELECT id, subject, content FROM issues WHERE flow_id=?')
    .bind(flowId)
    .all<{ id: string; subject: string; content: string }>();
  const emails: EmailChecks = new Map();
  for (const { id, subject, content } of issues.results)
    emails.set(id, {
      emailSubject: subject,
      emailProblem: contentProblem({ subject, content: JSON.parse(content) }),
    });
  if (Array.from(emails.values()).some((email) => !email.emailProblem)) {
    try {
      await requireSendingSetup(db);
    } catch (error) {
      if (!(error instanceof HTTPException)) throw error;
      for (const email of emails.values()) email.emailProblem ??= error.message;
    }
  }
  return emails;
}

async function saveFlow(
  db: D1Database,
  current: FlowRow,
  input: {
    name: string;
    audienceId: string;
    status: Flow['status'];
    steps: Step[];
  },
  checks?: EmailChecks,
) {
  const now = await clock(db);
  const token = uid();
  const saved =
    'EXISTS (SELECT 1 FROM flows f WHERE f.id=? AND f.write_token=?)';
  const oldSteps = stepsOf(current);
  const kept = new Set(input.steps.map((step) => step.id));
  const changes: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE flows SET name=?,audience_id=?,status=?,steps=?,revision=revision+1,write_token=?
    WHERE id=? AND revision=? AND (audience_id=? OR NOT EXISTS (SELECT 1 FROM flow_enrollments n WHERE n.flow_id=flows.id))`,
      )
      .bind(
        input.name,
        input.audienceId,
        input.status,
        JSON.stringify(input.steps),
        token,
        current.id,
        current.revision,
        input.audienceId,
      ),
  ];
  const oldIds = new Set(oldSteps.map((step) => step.id));
  const previousOrder = oldSteps.filter((step) => kept.has(step.id));
  const newOrder = input.steps.filter((step) => oldIds.has(step.id));
  const reordered = previousOrder.some(
    (step, index) => step.id !== newOrder[index].id,
  );
  if (reordered) {
    // Keep the earliest still-pending position when an edit moves work before the cursor.
    changes.push(
      db
        .prepare(
          `WITH old_positions AS (
      SELECT json_extract(value,'$.id') AS id,key AS position FROM json_each(?)
    ), new_positions AS (
      SELECT json_extract(value,'$.id') AS id,key AS position FROM json_each(?)
    ), pending AS (
      SELECT n.id,min(updated.position) AS position FROM flow_enrollments n
      LEFT JOIN old_positions cursor ON cursor.id=n.cursor_step_id
      JOIN old_positions previous ON previous.position>coalesce(cursor.position,-1)
      JOIN new_positions updated ON updated.id=previous.id
      WHERE n.flow_id=? AND n.status='waiting' GROUP BY n.id
    ) UPDATE flow_enrollments
    SET cursor_step_id=(SELECT id FROM new_positions WHERE position=pending.position-1),revision=revision+1
    FROM pending WHERE flow_enrollments.id=pending.id AND ${saved}`,
        )
        .bind(
          current.steps,
          JSON.stringify(input.steps),
          current.id,
          current.id,
          token,
        ),
    );
  }
  const removed = oldSteps.flatMap((step, index) =>
    kept.has(step.id)
      ? []
      : [
          {
            id: step.id,
            issueId: step.issueId ?? null,
            previous:
              oldSteps
                .slice(0, index)
                .reverse()
                .find((item) => kept.has(item.id))?.id ?? null,
            next:
              oldSteps.slice(index + 1).find((item) => kept.has(item.id))?.id ??
              null,
          },
        ],
  );
  const draftIds = input.steps
    .filter(
      (step) =>
        step.kind === 'email' &&
        !step.ready &&
        oldSteps.some((previous) => previous.id === step.id && previous.ready),
    )
    .map((step) => step.id);
  const retirements = [
    {
      ids: removed.map((step) => step.id),
      detail: 'Step removed before handoff.',
    },
    { ids: draftIds, detail: 'The email was marked draft before handoff.' },
  ];
  for (const { ids, detail } of retirements) {
    if (!ids.length) continue;
    const stepIds = JSON.stringify(ids);
    const unhanded = `d.kind='welcome' AND d.status='queued' AND d.step_id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM mailbox b WHERE b.delivery_id=d.id)`;
    changes.push(
      db
        .prepare(
          `UPDATE delivery_jobs SET status='cancelled',detail=? WHERE kind='delivery' AND status='queued' AND ref IN (
        SELECT d.id FROM deliveries d JOIN flow_enrollments n ON n.id=d.enrollment_id
        WHERE n.flow_id=? AND ${unhanded}
      ) AND ${saved}`,
        )
        .bind(detail, current.id, stepIds, current.id, token),
      db
        .prepare(
          `UPDATE delivery_jobs SET due_at=min(due_at,?) WHERE kind='flow' AND status='queued' AND ref IN (
        SELECT n.id FROM flow_enrollments n JOIN deliveries d ON d.id=n.delivery_id
        WHERE n.flow_id=? AND n.status='waiting' AND ${unhanded}
      ) AND ${saved}`,
        )
        .bind(now, current.id, stepIds, current.id, token),
      db
        .prepare(
          `UPDATE deliveries AS d SET status='skipped',detail=?,write_token=? WHERE ${unhanded}
        AND enrollment_id IN (SELECT id FROM flow_enrollments WHERE flow_id=?) AND ${saved}`,
        )
        .bind(detail, token, stepIds, current.id, current.id, token),
    );
  }
  if (removed.length) {
    const removedIds = JSON.stringify(removed.map((step) => step.id));
    changes.push(
      db
        .prepare(
          `INSERT INTO flow_activity (id,flow_id,enrollment_id,email,action,step_id,at,detail)
        SELECT d.id||':removed',n.flow_id,n.id,n.email,'skipped',d.step_id,?,d.detail
        FROM deliveries d JOIN flow_enrollments n ON n.id=d.enrollment_id
        WHERE n.flow_id=? AND d.write_token=? AND d.step_id IN (SELECT value FROM json_each(?))`,
        )
        .bind(now, current.id, token, removedIds),
      db
        .prepare(
          `WITH removed AS (
        SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.previous') AS previous,
          json_extract(value,'$.next') AS next FROM json_each(?)
      ), affected AS (
        SELECT n.id,
          CASE WHEN cursor.id IS NOT NULL THEN cursor.previous ELSE n.cursor_step_id END AS cursor,
          CASE WHEN target.id IS NOT NULL THEN target.next ELSE n.booked_target_id END AS target,
          CASE WHEN d.write_token=? THEN NULL ELSE n.delivery_id END AS delivery
        FROM flow_enrollments n
        LEFT JOIN deliveries d ON d.id=n.delivery_id
        LEFT JOIN removed active ON active.id=d.step_id
        LEFT JOIN removed cursor ON cursor.id=n.cursor_step_id
        LEFT JOIN removed target ON target.id=n.booked_target_id
        WHERE n.flow_id=? AND n.status='waiting' AND (active.id IS NOT NULL OR cursor.id IS NOT NULL OR target.id IS NOT NULL)
      ) UPDATE flow_enrollments SET cursor_step_id=affected.cursor,booked_target_id=affected.target,
        delivery_id=affected.delivery,revision=revision+1
        FROM affected WHERE flow_enrollments.id=affected.id AND ${saved}`,
        )
        .bind(JSON.stringify(removed), token, current.id, current.id, token),
      db
        .prepare(
          `DELETE FROM issues WHERE flow_id=? AND id IN (SELECT value FROM json_each(?)) AND ${saved}`,
        )
        .bind(
          current.id,
          JSON.stringify(
            removed.flatMap((step) => (step.issueId ? [step.issueId] : [])),
          ),
          current.id,
          token,
        ),
    );
  }
  if (current.audience_id !== input.audienceId) {
    changes.push(
      db
        .prepare(
          `UPDATE issues SET audience_id=?,revision=revision+1,updated_at=? WHERE flow_id=? AND ${saved}`,
        )
        .bind(input.audienceId, now, current.id, current.id, token),
    );
  }
  if (input.status === 'archived' && current.status !== 'archived') {
    changes.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO flow_activity (id,flow_id,enrollment_id,email,action,at,detail)
        SELECT n.id||':archived',n.flow_id,n.id,n.email,'exited',?,'Flow archived.'
        FROM flow_enrollments n WHERE n.flow_id=? AND n.status='waiting' AND ${saved}`,
        )
        .bind(now, current.id, current.id, token),
      db
        .prepare(
          `UPDATE delivery_jobs SET status='cancelled',detail='Flow archived.' WHERE status='queued' AND (
        (kind='flow' AND ref IN (SELECT id FROM flow_enrollments WHERE flow_id=? AND status='waiting'))
        OR (kind='delivery' AND ref IN (SELECT d.id FROM deliveries d JOIN flow_enrollments n ON n.id=d.enrollment_id WHERE n.flow_id=? AND n.status='waiting'))
        ) AND ${saved}`,
        )
        .bind(current.id, current.id, current.id, token),
      db
        .prepare(
          `UPDATE deliveries SET status='skipped',detail='Flow archived before handoff.' WHERE status='queued'
        AND enrollment_id IN (SELECT id FROM flow_enrollments WHERE flow_id=? AND status='waiting') AND ${saved}`,
        )
        .bind(current.id, current.id, token),
      db
        .prepare(
          `UPDATE flow_enrollments SET status='exited',revision=revision+1 WHERE flow_id=? AND status='waiting' AND ${saved}`,
        )
        .bind(current.id, current.id, token),
    );
  }
  const out = await db.batch(changes);
  if (!out[0].meta.changes)
    throw conflict(
      'This flow changed, or enrollment locked its audience. Reload and try again.',
    );
  return await getFlow(db, current.id, checks);
}

export async function updateFlow(db: D1Database, id: string, patch: FlowPatch) {
  const current = await flowRow(db, id);
  if (patch.revision !== undefined && patch.revision !== current.revision)
    throw conflict('This flow has a newer revision. Reload it before saving.');
  const status =
    patch.status === undefined
      ? current.status
      : (patch.status as Flow['status']);
  if (!flowStatuses.includes(status))
    throw invalid('Choose a valid flow status.');
  if (
    current.status === 'archived' &&
    status !== 'draft' &&
    status !== 'archived'
  )
    throw conflict('Restore this archived flow to draft first.');
  if (
    current.status === 'archived' &&
    (patch.steps !== undefined ||
      patch.audienceId !== undefined ||
      patch.name !== undefined)
  ) {
    throw conflict('Restore this archived flow before editing it.');
  }
  if (current.status === 'draft' && status === 'paused')
    throw conflict('Activate the flow before pausing it.');
  if (['live', 'paused'].includes(current.status) && status === 'draft')
    throw conflict('Pause or archive this active flow.');
  const name = patch.name === undefined ? current.name : flowName(patch.name);
  const audienceId =
    patch.audienceId === undefined
      ? current.audience_id
      : textValue(patch.audienceId);
  await audienceExists(db, audienceId);
  const original = stepsOf(current);
  const steps =
    patch.steps === undefined ? original : validateSteps(patch.steps, original);
  const activating = current.status !== 'live' && status === 'live';
  const toValidate = steps.filter(
    (step) =>
      step.kind === 'email' &&
      step.ready &&
      (activating ||
        !original.some((before) => before.id === step.id && before.ready)),
  );
  if (activating && !toValidate.length)
    throw conflict(
      'Enable at least one ready email before activating the flow.',
    );
  let checks: EmailChecks | undefined;
  if (toValidate.length) {
    checks = await inspectFlowEmails(db, id);
    for (const step of toValidate) {
      const email = checks.get(step.issueId ?? '');
      if (!email) throw conflict('The linked email is missing.');
      if (email.emailProblem) throw conflict(email.emailProblem);
    }
  }
  return await saveFlow(
    db,
    current,
    { name, audienceId, status, steps },
    checks,
  );
}

export async function insertStep(
  db: D1Database,
  id: string,
  input: Record<string, unknown>,
) {
  const current = await flowRow(db, id);
  if (current.status === 'archived')
    throw conflict('Restore this archived flow before editing it.');
  if (input.revision !== undefined && input.revision !== current.revision)
    throw conflict(
      'This flow has a newer revision. Reload it before inserting a step.',
    );
  const steps = stepsOf(current);
  if (steps.length >= 50) throw invalid('A flow can contain at most 50 steps.');
  const afterId = textValue(input.afterId);
  const index =
    input.afterId === null
      ? -1
      : afterId
        ? steps.findIndex((step) => step.id === afterId && step.kind !== 'end')
        : steps.length - 2;
  if (afterId && index < 0)
    throw invalid('Choose a step before End as the insertion point.');
  const step: Step = {
    id: uid(),
    kind: 'delay',
    createdRevision: current.revision + 1,
  };
  let created: Issue | null = null;
  if (input.kind === 'email') {
    const email = await createIssue(db, {
      audienceId: current.audience_id,
      flowId: id,
    });
    created = email;
    Object.assign(step, {
      kind: 'email',
      issueId: email.id,
      ready: current.status !== 'live',
    });
  } else if (input.kind === 'delay' || input.kind === 'wait') {
    step.minutes = delayMinutes(input.minutes ?? 1440);
  } else {
    throw invalid('Choose Email or Wait.');
  }
  steps.splice(index + 1, 0, step);
  try {
    return await saveFlow(db, current, {
      name: current.name,
      audienceId: current.audience_id,
      status: current.status,
      steps,
    });
  } catch (error) {
    if (created)
      await db
        .prepare(
          'DELETE FROM issues WHERE id=? AND flow_id=? AND NOT EXISTS (SELECT 1 FROM flows WHERE id=? AND instr(steps,?)>0)',
        )
        .bind(created.id, id, id, created.id)
        .run();
    throw error;
  }
}

type Advance = {
  status?: Enrollment['status'];
  cursor?: string | null;
  bookedRevision?: number | null;
  bookedTarget?: string | null;
  delivery?: string | null;
  due: string;
  stepId?: string;
  action: string;
  detail?: string | null;
  activityId?: string;
  intent?: { id: string; ask: Snapshot };
};

async function advance(
  db: D1Database,
  n: Enrollment,
  flow: FlowRow,
  now: string,
  update: Advance,
  eligible: boolean,
) {
  const token = uid();
  const status = update.status ?? 'waiting';
  const eligibleSql = `EXISTS (SELECT 1 FROM members m WHERE m.id=flow_enrollments.member_id
    AND m.email=flow_enrollments.email AND m.audience_id=? AND ${eligibility('m')})`;
  const extraGuard =
    update.intent && eligible
      ? 'AND EXISTS (SELECT 1 FROM issues WHERE id=? AND revision=?)'
      : '';
  const guardArguments =
    update.intent && eligible
      ? [update.intent.ask.issue.id, update.intent.ask.issue.revision]
      : [];
  const statements = [
    db
      .prepare(
        `UPDATE flow_enrollments SET status=?,cursor_step_id=?,booked_revision=?,booked_target_id=?,delivery_id=?,
      due_at=?,revision=revision+1,write_token=? WHERE id=? AND status='waiting' AND revision=? AND due_at<=?
      AND EXISTS (SELECT 1 FROM flows f WHERE f.id=? AND f.status='live' AND f.revision=?)
      AND (${eligibleSql})=? ${extraGuard}`,
      )
      .bind(
        status,
        update.cursor === undefined ? n.cursor_step_id : update.cursor,
        update.bookedRevision === undefined
          ? n.booked_revision
          : update.bookedRevision,
        update.bookedTarget === undefined
          ? n.booked_target_id
          : update.bookedTarget,
        update.delivery === undefined ? n.delivery_id : update.delivery,
        update.due,
        token,
        n.id,
        n.revision,
        now,
        flow.id,
        flow.revision,
        flow.audience_id,
        Number(eligible),
        ...guardArguments,
      ),
    db
      .prepare(
        `UPDATE delivery_jobs SET status=?,due_at=?,detail=? WHERE id=? AND status='queued'
      AND EXISTS (SELECT 1 FROM flow_enrollments n WHERE n.id=? AND n.write_token=?)`,
      )
      .bind(
        status === 'waiting' ? 'queued' : 'done',
        update.due,
        update.detail ?? null,
        'flow-' + n.id,
        n.id,
        token,
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO flow_activity (id,flow_id,enrollment_id,email,action,step_id,at,detail)
      SELECT ?,n.flow_id,n.id,n.email,?,?,?,? FROM flow_enrollments n WHERE n.id=? AND n.write_token=?`,
      )
      .bind(
        update.activityId ?? token,
        update.action,
        update.stepId ?? null,
        now,
        update.detail ?? null,
        n.id,
        token,
      ),
  ];
  if (update.intent) {
    const { id, ask } = update.intent;
    statements.push(
      db
        .prepare(
          `INSERT INTO deliveries (id,issue_id,audience_id,member_id,kind,enrollment_id,step_id,email,
        first_name,last_name,unsubscribe_token,snapshot,created_at)
      SELECT ?,?,m.audience_id,m.id,'welcome',n.id,?,m.email,m.first_name,m.last_name,m.unsubscribe_token,?,?
      FROM flow_enrollments n JOIN members m ON m.id=n.member_id
      WHERE n.id=? AND n.write_token=? AND m.audience_id=? AND ${eligibility('m')}`,
        )
        .bind(
          id,
          ask.issue.id,
          update.stepId ?? null,
          JSON.stringify(ask),
          now,
          n.id,
          token,
          flow.audience_id,
        ),
    );
  }
  if (status === 'exited' && n.delivery_id) {
    statements.push(
      db
        .prepare(
          `UPDATE deliveries SET status='skipped',detail=? WHERE id=? AND status='queued'
      AND EXISTS (SELECT 1 FROM flow_enrollments n WHERE n.id=? AND n.write_token=?)`,
        )
        .bind(update.detail ?? null, n.delivery_id, n.id, token),
      db
        .prepare(
          `UPDATE delivery_jobs SET status='cancelled',detail=? WHERE id=? AND status='queued'
      AND EXISTS (SELECT 1 FROM flow_enrollments n WHERE n.id=? AND n.write_token=?)`,
        )
        .bind(update.detail ?? null, 'delivery-' + n.delivery_id, n.id, token),
    );
  }
  await db.batch(statements);
}

export async function runFlow(db: D1Database, job: Job, now: string) {
  const enrollment = await db
    .prepare('SELECT * FROM flow_enrollments WHERE id=?')
    .bind(job.ref)
    .first<Enrollment>();
  if (!enrollment || enrollment.status !== 'waiting' || enrollment.due_at > now)
    return;
  const flow = await flowRow(db, enrollment.flow_id);
  if (flow.status !== 'live') return;
  const steps = stepsOf(flow);
  const eligible = await db
    .prepare(
      `SELECT 1 FROM members m WHERE m.id=? AND m.audience_id=? AND m.email=? AND ${eligibility('m')}`,
    )
    .bind(enrollment.member_id, flow.audience_id, enrollment.email)
    .first();
  if (!eligible) {
    await advance(
      db,
      enrollment,
      flow,
      now,
      {
        due: now,
        status: 'exited',
        action: 'exited',
        detail: 'Consent or address eligibility changed.',
      },
      false,
    );
    return;
  }
  if (enrollment.delivery_id) {
    const delivery = await db
      .prepare(
        `SELECT d.status,d.step_id,d.detail,j.status AS job_status,j.due_at FROM deliveries d
      JOIN delivery_jobs j ON j.id='delivery-'||d.id WHERE d.id=?`,
      )
      .bind(enrollment.delivery_id)
      .first<{
        status: string;
        step_id: string;
        detail: string | null;
        job_status: string;
        due_at: string;
      }>();
    if (!delivery) return;
    if (delivery.job_status === 'queued') {
      await db
        .prepare(
          `UPDATE delivery_jobs SET due_at=? WHERE id=? AND status='queued'
        AND EXISTS (SELECT 1 FROM delivery_jobs d WHERE d.id=? AND d.status='queued' AND d.due_at=?)
        AND EXISTS (SELECT 1 FROM flow_enrollments n WHERE n.id=? AND n.revision=?)`,
        )
        .bind(
          delivery.due_at,
          job.id,
          'delivery-' + enrollment.delivery_id,
          delivery.due_at,
          enrollment.id,
          enrollment.revision,
        )
        .run();
      return;
    }
    // Keep the traversal position while recording the queued email's outcome. The email may have moved.
    await advance(
      db,
      enrollment,
      flow,
      now,
      {
        due: now,
        delivery: null,
        stepId: delivery.step_id,
        action: delivery.status === 'accepted' ? 'sent' : delivery.status,
        activityId:
          delivery.status === 'accepted'
            ? 'sent:' + enrollment.delivery_id
            : undefined,
        detail: delivery.detail,
      },
      true,
    );
    return;
  }
  const index = steps.findIndex(
    (step) => step.id === enrollment.cursor_step_id,
  );
  const outcomes = await db
    .prepare(
      'SELECT step_id FROM flow_activity WHERE flow_id=? AND enrollment_id=? AND step_id IS NOT NULL',
    )
    .bind(flow.id, enrollment.id)
    .all<{ step_id: string }>();
  const handled = new Set(outcomes.results.map((entry) => entry.step_id));
  const pending = steps
    .slice(index + 1)
    .filter(
      (step) =>
        !handled.has(step.id) &&
        (step.kind !== 'delay' ||
          enrollment.booked_revision === null ||
          (step.createdRevision ?? 0) <= enrollment.booked_revision),
    );
  const next = pending[0];
  if (
    !next ||
    next.kind === 'end' ||
    (next.kind === 'delay' && !pending.some((step) => step.kind === 'email'))
  ) {
    const end = pending.find((step) => step.kind === 'end');
    await advance(
      db,
      enrollment,
      flow,
      now,
      { due: now, status: 'completed', action: 'completed', stepId: end?.id },
      true,
    );
    return;
  }
  if (next.kind === 'delay') {
    const following = pending[1];
    await advance(
      db,
      enrollment,
      flow,
      now,
      {
        due: addTime(now, (next.minutes ?? 1) * MINUTE),
        cursor: next.id,
        bookedRevision: flow.revision,
        bookedTarget: following?.id ?? null,
        stepId: next.id,
        action: 'waiting',
      },
      true,
    );
    return;
  }
  const reset =
    enrollment.booked_target_id === next.id
      ? { bookedRevision: null, bookedTarget: null }
      : {};
  const issue =
    next.ready && next.issueId ? await getIssue(db, next.issueId) : null;
  const settings = issue ? await getSettings(db) : null;
  const sender = settings ? senderReadiness(settings) : null;
  const problem = issue
    ? contentProblem(issue)
    : 'The linked email is missing.';
  if (
    !issue ||
    !settings ||
    !sender?.sender ||
    !['ready', 'unavailable'].includes(sender.status) ||
    problem
  ) {
    await advance(
      db,
      enrollment,
      flow,
      now,
      {
        due: now,
        cursor: next.id,
        ...reset,
        action: 'skipped',
        stepId: next.id,
        detail: next.ready
          ? (problem ?? sender?.detail ?? 'Email could not be prepared.')
          : 'The email was still a draft.',
      },
      true,
    );
    return;
  }
  const id = uid();
  await advance(
    db,
    enrollment,
    flow,
    now,
    {
      due: now,
      cursor: next.id,
      delivery: id,
      ...reset,
      action: 'queued',
      stepId: next.id,
      intent: {
        id,
        ask: { issue, settings, sender: sender.sender, origin: flow.origin },
      },
    },
    true,
  );
}
