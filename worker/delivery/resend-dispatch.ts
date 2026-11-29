import {
  reserveResendSlot,
  sendViaResend,
  type Envelope,
  type Handoff,
} from '../provider/resend';
import { webhookSigningSecret } from '../provider/tracking';
import { finalizeBroadcast } from './broadcast';
import { reengagementStillNeeded } from './inactivity';
import {
  addTime,
  DEDUP_WINDOW,
  intentActive,
  intentEligible,
  intentMayHandOff,
  MINUTE,
  RETRY_LIMIT,
  uid,
  type DeliveryStatus,
  type Intent,
  type Job,
} from './store';

type DueIntent = Intent & { eligible: number; ready: number };
type Outcome = {
  status: DeliveryStatus;
  detail: string | null;
  retryAt?: string;
  receipt?: string;
  rateLimited?: boolean;
};

const eligible = (delivery: string) =>
  '(' +
  intentEligible(delivery) +
  ' AND ' +
  reengagementStillNeeded(delivery) +
  ')';
const matchesDue = `id=? AND status=? AND attempts=? AND write_token IS ? AND ${intentActive('deliveries')}
  AND ${eligible('deliveries')}=? AND ${intentMayHandOff('deliveries')}=?
  AND EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.id=? AND j.status='queued' AND j.due_at<=?)`;

function guardArguments(intent: DueIntent, job: Job, now: string) {
  return [
    intent.id,
    intent.status,
    intent.attempts,
    intent.write_token,
    intent.eligible,
    intent.ready,
    job.id,
    now,
  ];
}

function closeWithoutAttempt(
  intent: DueIntent,
  now: string,
): Outcome | undefined {
  const uncertain = intent.status === 'uncertain';
  if (!intent.eligible || !intent.ready) {
    const reason = intent.eligible
      ? 'The welcome email is no longer ready.'
      : 'Reader eligibility changed.';
    return {
      status: uncertain ? 'uncertain' : 'skipped',
      detail: uncertain ? 'Resend acceptance is uncertain. ' + reason : reason,
    };
  }
  // Leave one lease interval inside the documented provider idempotency window.
  const expired =
    intent.first_attempt_at &&
    addTime(intent.first_attempt_at, DEDUP_WINDOW - MINUTE) <= now;
  if (expired || intent.cycle_attempts >= RETRY_LIMIT) {
    return {
      status: uncertain ? 'uncertain' : 'failed',
      detail: uncertain
        ? 'Resend acceptance could not be confirmed within the retry window.'
        : 'Resend did not accept this delivery within the retry window.',
    };
  }
}

function handoffOutcome(
  handoff: Handoff,
  intent: DueIntent,
  now: string,
): Outcome {
  if (handoff.state === 'accepted')
    return { status: 'accepted', detail: null, receipt: handoff.receipt };
  if (handoff.state === 'throttled') {
    const deadline =
      intent.first_attempt_at &&
      addTime(intent.first_attempt_at, DEDUP_WINDOW - MINUTE);
    const retryAt =
      intent.status === 'uncertain' && deadline && deadline < handoff.retryAt
        ? deadline
        : handoff.retryAt;
    return {
      status: intent.status,
      detail: handoff.detail,
      retryAt,
      rateLimited: true,
    };
  }
  const uncertain =
    handoff.state === 'uncertain' || intent.status === 'uncertain';
  const canRetry =
    intent.cycle_attempts + 1 < RETRY_LIMIT && handoff.state !== 'failed';
  const retryAt = canRetry
    ? addTime(now, (intent.cycle_attempts + 1) * MINUTE)
    : undefined;
  return {
    status: uncertain ? 'uncertain' : canRetry ? 'queued' : 'failed',
    detail: handoff.detail,
    retryAt,
  };
}

async function settle(
  db: D1Database,
  job: Job,
  intent: DueIntent,
  now: string,
  outcome: Outcome,
  claim?: string,
) {
  const token = uid();
  const settled =
    'EXISTS (SELECT 1 FROM deliveries d WHERE d.id=? AND d.write_token=?)';
  const condition = claim
    ? "id=? AND status='uncertain' AND write_token=?"
    : matchesDue;
  const result = await db.batch([
    db
      .prepare(
        `UPDATE deliveries SET status=?,detail=?,provider_id=coalesce(provider_id,?),
      accepted_at=coalesce(accepted_at,?),write_token=?,cycle_attempts=cycle_attempts-?,
      first_attempt_at=CASE WHEN ? THEN NULL ELSE first_attempt_at END WHERE ${condition}`,
      )
      .bind(
        outcome.status,
        outcome.detail,
        outcome.receipt ?? null,
        outcome.receipt ? now : null,
        token,
        Number(Boolean(outcome.rateLimited)),
        Number(Boolean(outcome.rateLimited) && intent.status === 'queued'),
        ...(claim ? [intent.id, claim] : guardArguments(intent, job, now)),
      ),
    db
      .prepare(
        `UPDATE delivery_jobs SET status=?,due_at=?,detail=? WHERE id=? AND status='queued' AND ${settled}`,
      )
      .bind(
        outcome.retryAt ? 'queued' : 'done',
        outcome.retryAt ?? job.due_at,
        outcome.detail,
        job.id,
        intent.id,
        token,
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO mailbox (id,kind,recipient,subject,html,headers,created_at,delivery_id,sender,receipt,message_key)
      SELECT 'mail-'||id,kind,email,subject,html,headers,first_attempt_at,id,json_extract(snapshot,'$.sender.email'),provider_id,coalesce(resend_key,id)
      FROM deliveries WHERE id=? AND write_token=? AND status='accepted' AND provider_id IS NOT NULL`,
      )
      .bind(intent.id, token),
    db
      .prepare(
        `UPDATE inactivity_asks SET status='excluded' WHERE delivery_id=? AND status='waiting'
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.id=? AND d.write_token=? AND d.status IN ('skipped','failed'))`,
      )
      .bind(intent.id, intent.id, token),
    db
      .prepare(
        `UPDATE delivery_jobs SET due_at=min(due_at,?) WHERE id=? AND status='queued' AND ? AND ${settled}`,
      )
      .bind(
        now,
        'flow-' + (intent.enrollment_id ?? ''),
        Number(!outcome.retryAt),
        intent.id,
        token,
      ),
  ]);
  if (
    result[0].meta.changes &&
    intent.kind === 'broadcast' &&
    !outcome.retryAt
  ) {
    await finalizeBroadcast(db, intent.issue_id, now);
  }
}

export async function dispatchResend(
  db: D1Database,
  job: Job,
  intent: DueIntent,
  envelope: Envelope,
) {
  let now = new Date().toISOString();
  const closed = closeWithoutAttempt(intent, now);
  if (closed) return await settle(db, job, intent, now, closed);
  const signing = await webhookSigningSecret(db);
  const retryAt = signing ? await reserveResendSlot(db) : addTime(now, MINUTE);
  now = new Date().toISOString();
  const expired = closeWithoutAttempt(intent, now);
  if (expired) return await settle(db, job, intent, now, expired);
  if (retryAt) {
    const deadline =
      intent.status === 'uncertain' &&
      intent.first_attempt_at &&
      addTime(intent.first_attempt_at, DEDUP_WINDOW - MINUTE);
    const resumeAt = deadline && deadline < retryAt ? deadline : retryAt;
    const detail = signing
      ? 'Waiting for Resend’s request limit.'
      : 'Set up signed delivery events under Settings → Integrations.';
    await db
      .prepare(
        `UPDATE delivery_jobs SET due_at=?,detail=? WHERE id=? AND status='queued' AND due_at=?
      AND EXISTS (SELECT 1 FROM deliveries WHERE ${matchesDue})`,
      )
      .bind(
        resumeAt,
        detail,
        job.id,
        job.due_at,
        ...guardArguments(intent, job, now),
      )
      .run();
    return;
  }
  const token = uid();
  const leaseEnd = addTime(now, MINUTE);
  // A pre-network claim freezes the payload and treats process loss as uncertain acceptance.
  const [claimed] = await db.batch([
    db
      .prepare(
        `UPDATE deliveries SET status='uncertain',detail='Awaiting Resend handoff response.',
      attempts=attempts+1,cycle_attempts=cycle_attempts+1,first_attempt_at=coalesce(first_attempt_at,?),attempted_at=?,
      subject=coalesce(subject,?),html=coalesce(html,?),headers=coalesce(headers,?),write_token=? WHERE ${matchesDue}`,
      )
      .bind(
        now,
        now,
        envelope.subject,
        envelope.html,
        envelope.headers,
        token,
        ...guardArguments(intent, job, now),
      ),
    db
      .prepare(
        `UPDATE delivery_jobs SET due_at=? WHERE id=? AND status='queued'
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.id=? AND d.write_token=?)`,
      )
      .bind(leaseEnd, job.id, intent.id, token),
  ]);
  if (!claimed.meta.changes) return;
  const liveClaim = await db
    .prepare(
      `SELECT 1 FROM delivery_jobs j JOIN deliveries d ON d.id=j.ref
    WHERE j.id=? AND j.status='queued' AND j.due_at=? AND d.status='uncertain' AND d.write_token=?
      AND ${intentActive('d')} AND ${eligible('d')} AND ${intentMayHandOff('d')}`,
    )
    .bind(job.id, leaseEnd, token)
    .first();
  if (!liveClaim || Date.now() >= Date.parse(leaseEnd)) return;
  const handoff = await sendViaResend(
    db,
    envelope,
    intent.resend_key ?? intent.id,
    intent.id,
  );
  await settle(
    db,
    job,
    intent,
    now,
    handoffOutcome(handoff, intent, now),
    token,
  );
}
