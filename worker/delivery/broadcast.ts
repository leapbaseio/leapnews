import { dmarcCheck, domainAssessment, liveMail } from '../provider/resend';
import { requireWebhook, webhookSigningSecret } from '../provider/tracking';
import { getIssue, getSettings, readNow, senderReadiness } from '../core/store';
import { renderEmail } from '../core/render';
import type { Issue } from '../../shared/model';
import {
  inactivityEligible,
  inactivityGraceStart,
  inactivityHealth,
  reengagementStillNeeded,
} from './inactivity';
import {
  addTime,
  audienceExists,
  clock,
  conflict,
  DAY,
  eligibility,
  GRACE_DAYS,
  intentEligible,
  invalid,
  maySend,
  MINUTE,
  missing,
  uid,
  unavailable,
  type Job,
  type Snapshot,
  type Sender,
} from './store';

type Schedule = {
  issue_id: string;
  job_id: string;
  audience_id: string;
  sender_email: string;
  origin: string;
  at: string;
};

async function recipientRules(
  db: D1Database,
  issueId: string,
  audienceId: string,
  now: string,
) {
  const segment = await db
    .prepare(
      'SELECT audience_id,inactivity_days AS days FROM issues WHERE id=? AND inactivity_days IS NOT NULL',
    )
    .bind(issueId)
    .first<{ audience_id: string; days: number }>();
  if (!segment)
    return {
      where: eligibility('m'),
      ruleArgs: [now, now],
      segment: false,
      reason: undefined,
    };
  if (segment.audience_id !== audienceId)
    throw conflict('This draft is restricted to its re-engagement audience.');
  const health = await inactivityHealth(db, now, segment.days);
  return {
    where: health.ready ? inactivityEligible('m') : '0',
    ruleArgs: [addTime(now, -segment.days * DAY), health.trackingAt],
    segment: true,
    reason: health.reason,
  };
}

export async function accountBlocked(db: D1Database) {
  return Boolean(
    await db
      .prepare("SELECT 1 FROM delivery_faults WHERE mode='account' LIMIT 1")
      .first(),
  );
}

async function senderFor(db: D1Database, from?: string) {
  const settings = await getSettings(db);
  const ready = senderReadiness(settings, from);
  if (liveMail() && ready.status === 'ready') {
    const domain = await domainAssessment(ready.sender.email).catch(() => ({
      status: 'unavailable' as const,
      detail: 'Resend domain verification is unavailable.',
    }));
    return { settings, sender: ready.sender, ...domain };
  }
  const blocked = !liveMail() && (await accountBlocked(db));
  return {
    settings,
    ...ready,
    status: blocked ? 'unavailable' : ready.status,
    detail: blocked
      ? 'The simulated transport account is temporarily unavailable.'
      : ready.detail,
  } as const;
}

export async function requireSendingSetup(db: D1Database, from?: string) {
  await requireWebhook(db);
  const sender = await senderFor(db, from);
  if (sender.status === 'unavailable') throw unavailable(sender.detail);
  if (sender.status !== 'ready' || !sender.sender)
    throw conflict(sender.detail);
  return { settings: sender.settings, sender: sender.sender };
}

export async function sendingSnapshot(
  db: D1Database,
  issue: Issue,
  origin: string,
  from?: string,
): Promise<Snapshot> {
  return { issue, origin, ...(await requireSendingSetup(db, from)) };
}

export async function preflight(
  db: D1Database,
  issue: Issue,
  audienceId: string | undefined,
  origin: string,
  from?: string,
) {
  const sender = await senderFor(db, from);
  const checks: {
    label: string;
    status: 'pass' | 'warn' | 'error';
    detail: string;
  }[] = [
    {
      label: 'Sender and domain',
      status:
        sender.status !== 'ready'
          ? 'error'
          : 'domainCheck' in sender
            ? 'warn'
            : 'pass',
      detail: sender.detail,
    },
    {
      label: 'Email content',
      status: maySend(issue) ? 'pass' : 'error',
      detail: maySend(issue)
        ? 'Content is ready for an inbox preview.'
        : 'Add content before sending.',
    },
  ];
  if (liveMail() && sender.sender) {
    if (!(await webhookSigningSecret(db))) {
      checks.push({
        label: 'Resend webhook',
        status: 'error',
        detail: 'Set up signed delivery events under Settings → Integrations.',
      });
    }
    checks.push(await dmarcCheck(sender.sender.email));
    if ('records' in sender && Array.isArray(sender.records)) {
      for (const record of sender.records.filter((r) =>
        /SPF|DKIM/i.test(r.record),
      )) {
        checks.push({
          label: record.record,
          status: record.status === 'verified' ? 'pass' : 'warn',
          detail: 'Resend reports ' + record.status + '.',
        });
      }
      if (
        'clickTracking' in sender &&
        sender.settings.tracking &&
        sender.clickTracking === false
      ) {
        checks.push({
          label: 'Click tracking',
          status: 'warn',
          detail:
            'Enable click tracking on the Resend sending domain to record clicks.',
        });
      }
    }
  }
  const html = renderEmail(issue, sender.settings, undefined, { origin });
  const bytes = new TextEncoder().encode(html).byteLength;
  checks.push({
    label: 'Message size',
    status: bytes >= 85_000 ? 'warn' : 'pass',
    detail:
      bytes >= 102_400
        ? 'This message is large enough for some inboxes to clip its footer.'
        : bytes >= 85_000
          ? 'This message is approaching the inbox clipping threshold.'
          : 'The rendered message is below the clipping warning threshold.',
  });
  const inline =
    /<img\b[^>]+src=["'](?:data:|cid:)/i.test(html) ||
    issue.content.blocks.some(
      (block) =>
        /^(?:data:|cid:)/i.test(block.url ?? '') ||
        /<img\b[^>]+src=['"](?:data:|cid:)/i.test(block.text),
    );
  checks.push({
    label: 'Embedded images',
    status: inline ? 'warn' : 'pass',
    detail: inline
      ? 'Embedded images may be blocked. Use an image URL or upload to the local library.'
      : 'The message has no embedded image attachments.',
  });
  let eligible = 0;
  let pending = 0;
  let confirmed = 0;
  if (audienceId) {
    await audienceExists(db, audienceId);
    const now = await readNow(db);
    const rules = await recipientRules(db, issue.id, audienceId, now);
    const totals = await db
      .prepare(
        `SELECT count(CASE WHEN ${rules.where} THEN 1 END) AS eligible,
      count(CASE WHEN m.status='pending' THEN 1 END) AS pending, count(CASE WHEN m.status='subscribed' THEN 1 END) AS confirmed
      FROM members m CROSS JOIN (SELECT ? AS cutoff, ? AS tracking_at) rules WHERE m.audience_id=?`,
      )
      .bind(...rules.ruleArgs, audienceId)
      .first<{ eligible: number; pending: number; confirmed: number }>();
    eligible = totals?.eligible ?? 0;
    pending = totals?.pending ?? 0;
    confirmed = totals?.confirmed ?? 0;
    checks.push({
      label: 'Audience',
      status: eligible ? 'pass' : 'warn',
      detail:
        rules.reason ??
        (eligible
          ? `${eligible} eligible; ${pending} pending confirmation.`
          : 'No confirmed eligible readers. You can schedule a regular issue while confirmations are pending.'),
    });
  } else {
    checks.push({
      label: 'Audience',
      status: 'warn',
      detail: 'Choose an audience for this issue.',
    });
  }
  return { checks, eligible, pending, confirmed };
}

export async function scheduleBroadcast(
  db: D1Database,
  issue: Issue,
  audienceId: string,
  at: string,
  origin: string,
  from?: string,
) {
  if (issue.flowId)
    throw conflict(
      'Flow emails can only be sent by their flow or sent as tests.',
    );
  if (!['draft', 'scheduled'].includes(issue.status))
    throw conflict('This issue cannot be scheduled in its current state.');
  const now = await clock(db);
  if (at <= now) throw invalid('Schedule this issue for a future time.');
  await audienceExists(db, audienceId);
  const rules = await recipientRules(db, issue.id, audienceId, now);
  if (rules.reason) throw conflict(rules.reason);
  const sender = await senderFor(db, from);
  if (!sender.sender || !['ready', 'unavailable'].includes(sender.status))
    throw conflict(sender.detail);
  const jobId = 'schedule-' + uid();
  const guard =
    "EXISTS (SELECT 1 FROM issues i WHERE i.id=? AND i.revision=? AND i.status IN ('draft','scheduled') AND i.flow_id IS NULL)";
  const out = await db.batch([
    db
      .prepare(
        `UPDATE delivery_jobs SET status='cancelled',detail='Superseded by a new booking.'
      WHERE id=(SELECT job_id FROM issue_schedules WHERE issue_id=?) AND status='queued' AND ${guard}`,
      )
      .bind(issue.id, issue.id, issue.revision),
    db
      .prepare(
        `INSERT INTO issue_schedules (issue_id,job_id,audience_id,sender_email,origin,at)
      SELECT ?,?,?,?,?,? WHERE ${guard}
      ON CONFLICT(issue_id) DO UPDATE SET job_id=excluded.job_id,audience_id=excluded.audience_id,
      sender_email=excluded.sender_email,origin=excluded.origin,at=excluded.at`,
      )
      .bind(
        issue.id,
        jobId,
        audienceId,
        sender.sender.email,
        origin,
        at,
        issue.id,
        issue.revision,
      ),
    db
      .prepare(
        `INSERT INTO delivery_jobs (id,kind,ref,due_at)
      SELECT ?,'schedule',?,? WHERE EXISTS (SELECT 1 FROM issue_schedules WHERE issue_id=? AND job_id=?)`,
      )
      .bind(jobId, issue.id, at, issue.id, jobId),
    db
      .prepare(
        `UPDATE issues SET status='scheduled',scheduled_at=?,audience_id=?,revision=revision+1,updated_at=?,delivery_detail=NULL
      WHERE id=? AND EXISTS (SELECT 1 FROM issue_schedules WHERE issue_id=? AND job_id=?)`,
      )
      .bind(at, audienceId, now, issue.id, issue.id, jobId),
  ]);
  if (!out[3].meta.changes)
    throw conflict(
      'This issue changed while you were scheduling it. Reload and try again.',
    );
  return { jobId, at };
}

export async function unscheduleBroadcast(db: D1Database, issue: Issue) {
  if (issue.flowId) throw conflict('Flow emails cannot be scheduled.');
  if (issue.status === 'draft') return issue;
  if (issue.status !== 'scheduled')
    throw conflict('This issue has already started sending.');
  const now = await clock(db);
  const out = await db.batch([
    db
      .prepare(
        `UPDATE delivery_jobs SET status='cancelled',detail='Cancelled before sending.'
      WHERE status='queued' AND id=(SELECT s.job_id FROM issue_schedules s JOIN issues i ON i.id=s.issue_id
        WHERE s.issue_id=? AND i.status='scheduled' AND i.revision=?)`,
      )
      .bind(issue.id, issue.revision),
    db
      .prepare(
        "UPDATE issues SET status='draft',scheduled_at=NULL,revision=revision+1,updated_at=?,delivery_detail=NULL WHERE id=? AND status='scheduled' AND revision=?",
      )
      .bind(now, issue.id, issue.revision),
    db
      .prepare(
        `DELETE FROM issue_schedules WHERE issue_id=? AND EXISTS (SELECT 1 FROM issues
      WHERE id=? AND status='draft' AND revision=?)`,
      )
      .bind(issue.id, issue.id, issue.revision + 1),
  ]);
  if (!out[1].meta.changes)
    throw conflict(
      'This issue changed before the schedule could be cancelled.',
    );
  return await getIssue(db, issue.id);
}

export async function startBroadcast(
  db: D1Database,
  issue: Issue,
  audienceId: string,
  origin: string,
  from?: string,
  scheduledJob?: Job,
) {
  if (issue.flowId)
    throw conflict(
      'Flow emails can only be sent by their flow or sent as tests.',
    );
  if (!['draft', 'scheduled'].includes(issue.status)) {
    const existing = await db
      .prepare('SELECT issue_id FROM broadcasts WHERE issue_id=?')
      .bind(issue.id)
      .first();
    if (existing)
      return {
        ...(await getIssue(db, issue.id)),
        issue: await getIssue(db, issue.id),
        queued: 0,
        duplicate: true,
      };
    throw conflict('This issue cannot be sent in its current state.');
  }
  await audienceExists(db, audienceId);
  const now = await clock(db);
  if (!maySend(issue)) throw conflict('Add content before sending.');
  const snapshot = await sendingSnapshot(db, issue, origin, from);
  const rules = await recipientRules(db, issue.id, audienceId, now);
  if (rules.reason) throw conflict(rules.reason);
  const selected = `FROM members m CROSS JOIN (SELECT ? AS cutoff, ? AS tracking_at) rules
    WHERE m.audience_id=? AND ${rules.where}`;
  const token = uid();
  const generation = scheduledJob
    ? `AND EXISTS (
    SELECT 1 FROM issue_schedules s JOIN delivery_jobs j ON j.id=s.job_id
    WHERE s.issue_id=i.id AND j.id=? AND j.status='queued' AND s.at<=?
  )`
    : '';
  const result = await db.batch<{ total: number }>([
    db
      .prepare(
        `INSERT OR IGNORE INTO broadcasts (issue_id,start_token,audience_id,snapshot,began_at)
      SELECT i.id,?,?,?,? FROM issues i WHERE i.id=? AND i.revision=? AND i.status IN ('draft','scheduled') AND i.flow_id IS NULL
      ${generation} AND EXISTS (SELECT 1 ${selected})`,
      )
      .bind(
        token,
        audienceId,
        JSON.stringify(snapshot),
        now,
        issue.id,
        issue.revision,
        ...(scheduledJob ? [scheduledJob.id, now] : []),
        ...rules.ruleArgs,
        audienceId,
      ),
    db
      .prepare(
        `INSERT INTO deliveries (id,issue_id,audience_id,member_id,kind,email,first_name,last_name,unsubscribe_token,keep_token,snapshot,created_at)
      SELECT lower(hex(randomblob(16))),?,m.audience_id,m.id,'broadcast',m.email,m.first_name,m.last_name,
        m.unsubscribe_token,CASE WHEN ?=1 THEN lower(hex(randomblob(24))) ELSE NULL END,
        (SELECT snapshot FROM broadcasts WHERE issue_id=?),?
      ${selected} AND EXISTS (SELECT 1 FROM broadcasts WHERE issue_id=? AND start_token=?)`,
      )
      .bind(
        issue.id,
        Number(rules.segment),
        issue.id,
        now,
        ...rules.ruleArgs,
        audienceId,
        issue.id,
        token,
      ),
    db
      .prepare(
        `UPDATE delivery_jobs SET status=?,detail=? WHERE status='queued'
      AND id=(SELECT job_id FROM issue_schedules WHERE issue_id=?)
      AND EXISTS (SELECT 1 FROM broadcasts WHERE issue_id=? AND start_token=?)`,
      )
      .bind(
        scheduledJob ? 'done' : 'cancelled',
        scheduledJob ? null : 'Started immediately.',
        issue.id,
        issue.id,
        token,
      ),
    db
      .prepare(
        `UPDATE issues SET status='sending',scheduled_at=NULL,audience_id=?,revision=revision+1,updated_at=?,delivery_detail=NULL
      WHERE id=? AND EXISTS (SELECT 1 FROM broadcasts WHERE issue_id=? AND start_token=?)`,
      )
      .bind(audienceId, now, issue.id, issue.id, token),
    db
      .prepare(
        `DELETE FROM issue_schedules WHERE issue_id=?
      AND EXISTS (SELECT 1 FROM broadcasts WHERE issue_id=? AND start_token=?)`,
      )
      .bind(issue.id, issue.id, token),
    db
      .prepare('SELECT count(*) AS total FROM deliveries WHERE issue_id=?')
      .bind(issue.id),
  ]);
  if (!result[0].meta.changes) {
    const current = await getIssue(db, issue.id);
    if (
      await db
        .prepare('SELECT issue_id FROM broadcasts WHERE issue_id=?')
        .bind(issue.id)
        .first()
    ) {
      return { ...current, issue: current, queued: 0, duplicate: true };
    }
    if (current?.revision !== issue.revision)
      throw conflict(
        'This issue changed before sending. Review the latest revision and try again.',
      );
    const eligible = await db
      .prepare(`SELECT count(*) AS total ${selected}`)
      .bind(...rules.ruleArgs, audienceId)
      .first<number>('total');
    if (!eligible) throw conflict('This audience has no eligible readers.');
    throw conflict('This booking is no longer current.');
  }
  const current = await getIssue(db, issue.id);
  return {
    ...current,
    issue: current,
    queued: result[5].results[0].total,
    duplicate: false,
  };
}

export async function runSchedule(db: D1Database, job: Job, now: string) {
  const booking = await db
    .prepare('SELECT * FROM issue_schedules WHERE issue_id=? AND job_id=?')
    .bind(job.ref, job.id)
    .first<Schedule>();
  const issue = await getIssue(db, job.ref);
  if (!booking || issue?.status !== 'scheduled' || booking.at > now) return;
  try {
    await startBroadcast(
      db,
      issue,
      booking.audience_id,
      booking.origin,
      booking.sender_email,
      job,
    );
  } catch (error) {
    if (!(error instanceof Error) || !('status' in error)) throw error;
    if (
      error.status === 503 ||
      (await getIssue(db, issue.id))?.revision !== issue.revision
    ) {
      await db.batch([
        db
          .prepare(
            "UPDATE delivery_jobs SET due_at=?,detail=? WHERE id=? AND status='queued'",
          )
          .bind(addTime(now, MINUTE), error.message, job.id),
        db
          .prepare(
            `UPDATE issues SET delivery_detail=? WHERE id=? AND status='scheduled' AND revision=?
          AND EXISTS (SELECT 1 FROM issue_schedules WHERE issue_id=? AND job_id=?)`,
          )
          .bind(
            'Scheduled send is waiting. ' + error.message,
            issue.id,
            issue.revision,
            issue.id,
            job.id,
          ),
      ]);
      return;
    }
    const current =
      'EXISTS (SELECT 1 FROM issue_schedules WHERE issue_id=? AND job_id=?)';
    await db.batch([
      db
        .prepare(
          `UPDATE issues SET status='draft',scheduled_at=NULL,revision=revision+1,updated_at=?,delivery_detail=?
        WHERE id=? AND status='scheduled' AND revision=? AND ${current}`,
        )
        .bind(now, error.message, issue.id, issue.revision, issue.id, job.id),
      db
        .prepare(
          `UPDATE delivery_jobs SET status='failed',detail=? WHERE id=? AND status='queued' AND EXISTS (
        SELECT 1 FROM issues WHERE id=? AND status='draft' AND revision=?
      ) AND ${current}`,
        )
        .bind(
          error.message,
          job.id,
          issue.id,
          issue.revision + 1,
          issue.id,
          job.id,
        ),
      db
        .prepare(
          "DELETE FROM issue_schedules WHERE issue_id=? AND job_id=? AND EXISTS (SELECT 1 FROM delivery_jobs WHERE id=? AND status='failed')",
        )
        .bind(issue.id, job.id, job.id),
    ]);
  }
}

export async function finalizeBroadcast(
  db: D1Database,
  issueId: string,
  now: string,
) {
  const noneAccepted = liveMail()
    ? 'Resend accepted no recipients. Open Results to see each outcome.'
    : 'The simulated transport accepted no recipients. Open Results to see each outcome.';
  const partial =
    'Some recipients still have failed or uncertain handoffs. Open Results for details.';
  await db.batch([
    db
      .prepare(
        `UPDATE broadcasts SET completed_at=? WHERE issue_id=? AND completed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM deliveries d JOIN delivery_jobs j ON j.id='delivery-'||d.id
        WHERE d.issue_id=broadcasts.issue_id AND j.status='queued')`,
      )
      .bind(now, issueId),
    db
      .prepare(
        `UPDATE delivery_jobs SET status='queued',due_at=(
      SELECT strftime('%Y-%m-%dT%H:%M:%fZ',min(${inactivityGraceStart('b', 'd')}),'+${GRACE_DAYS} days')
      FROM inactivity_asks a JOIN deliveries d ON d.id=a.delivery_id JOIN broadcasts b ON b.issue_id=a.issue_id
      WHERE a.issue_id=? AND a.status='waiting' AND d.status IN ('accepted','uncertain')
    ) WHERE id='inactivity-'||? AND status='done' AND EXISTS (
      SELECT 1 FROM inactivity_asks a JOIN deliveries d ON d.id=a.delivery_id
      WHERE a.issue_id=? AND a.status='waiting' AND d.status IN ('accepted','uncertain')
    )`,
      )
      .bind(issueId, issueId, issueId),
    db
      .prepare(
        `WITH outcomes AS (
      SELECT count(CASE WHEN status='accepted' THEN 1 END) AS accepted,
        count(CASE WHEN status IN ('failed','uncertain') THEN 1 END) AS incomplete
      FROM deliveries WHERE issue_id=?
    ), settled AS (
      SELECT CASE WHEN accepted>0 THEN 'sent' ELSE 'failed' END AS status,
        CASE WHEN accepted=0 THEN ? WHEN incomplete>0 THEN ? END AS detail,
        (accepted>0 AND incomplete>0) AS partial FROM outcomes
    )
    UPDATE issues SET status=s.status,delivery_detail=s.detail,delivery_partial=s.partial,updated_at=?,revision=revision+1
    FROM settled s WHERE id=? AND issues.status IN ('sending','sent','failed')
      AND (issues.status!=s.status OR delivery_detail IS NOT s.detail OR delivery_partial!=s.partial)
      AND EXISTS (SELECT 1 FROM broadcasts b WHERE b.issue_id=issues.id AND b.completed_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM deliveries d JOIN delivery_jobs j ON j.id='delivery-'||d.id
        WHERE d.issue_id=issues.id AND j.status='queued')`,
      )
      .bind(issueId, noneAccepted, partial, now, issueId),
  ]);
}

export async function retryBroadcast(
  db: D1Database,
  issue: Issue,
  from?: string,
) {
  if (issue.flowId)
    throw conflict('Flow delivery retries are controlled by the flow.');
  const originalSender = await db
    .prepare(
      "SELECT json_extract(snapshot,'$.sender.email') AS email FROM broadcasts WHERE issue_id=?",
    )
    .bind(issue.id)
    .first<{ email: string }>();
  if (!originalSender) throw missing('This issue has no broadcast to retry.');
  const canRetry = `issue_id=? AND status='failed' AND ${intentEligible('deliveries')} AND ${reengagementStillNeeded('deliveries')}`;
  if (
    !(await db
      .prepare('SELECT 1 FROM deliveries WHERE ' + canRetry + ' LIMIT 1')
      .bind(issue.id)
      .first())
  ) {
    return { issue: await getIssue(db, issue.id), queued: 0 };
  }
  let sender: Sender | undefined;
  if (liveMail()) {
    await requireWebhook(db);
    const settings = await getSettings(db);
    const configured = [
      settings.senderEmail,
      ...(settings.senders ?? []).map((person) => person.email),
    ];
    const selection =
      from ??
      (configured.includes(originalSender.email)
        ? originalSender.email
        : undefined);
    const assessment = await senderFor(db, selection);
    if (assessment.status === 'unavailable')
      throw unavailable(assessment.detail);
    if (assessment.status !== 'ready' || !assessment.sender)
      throw conflict(assessment.detail);
    sender = assessment.sender;
  }
  const now = await clock(db);
  const token = uid();
  const refresh = sender
    ? `,snapshot=json_set(snapshot,'$.sender',json(?)),resend_key=lower(hex(randomblob(16))),
    subject=NULL,html=NULL,headers=NULL`
    : '';
  const out = await db.batch([
    db
      .prepare(
        `UPDATE deliveries SET status='queued',detail='Explicit retry requested.',write_token=?,cycle_attempts=0,first_attempt_at=NULL
      ${refresh} WHERE ${canRetry}`,
      )
      .bind(token, ...(sender ? [JSON.stringify(sender)] : []), issue.id),
    db
      .prepare(
        `UPDATE delivery_jobs SET status='queued',due_at=?,detail=NULL WHERE kind='delivery'
      AND ref IN (SELECT id FROM deliveries WHERE issue_id=? AND write_token=?)`,
      )
      .bind(now, issue.id, token),
    db
      .prepare(
        `UPDATE issues SET status='sending',updated_at=?,revision=revision+1,delivery_detail=NULL,delivery_partial=0 WHERE id=? AND status!='sending'
      AND EXISTS (SELECT 1 FROM deliveries WHERE issue_id=? AND write_token=?)`,
      )
      .bind(now, issue.id, issue.id, token),
    db
      .prepare(
        `UPDATE inactivity_asks SET status='waiting' WHERE status='excluded'
      AND delivery_id IN (SELECT id FROM deliveries WHERE issue_id=? AND write_token=?)`,
      )
      .bind(issue.id, token),
  ]);
  return { issue: await getIssue(db, issue.id), queued: out[0].meta.changes };
}
