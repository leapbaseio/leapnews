import { renderEmail, renderSubject } from '../core/render';
import { finalizeBroadcast, sendingSnapshot } from './broadcast';
import { reengagementStillNeeded } from './inactivity';
import { addTime, clock, conflict, DEDUP_WINDOW, intentActive, intentEligible, MINUTE, RETRY_LIMIT, uid, unavailable,
  type DeliveryStatus, type Intent, type Job, type Snapshot } from './store';
import type { Issue } from '../../shared/model';

export const faultModes = ['reject-once', 'reject', 'timeout-after-accept', 'throttle-once', 'account', 'none'] as const;
type FaultMode = typeof faultModes[number];
const escapeHeader = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const receiptId = (id: string) => 'local-' + id;
const actionUrl = (origin: string, path: string, token: string) => new URL(path + encodeURIComponent(token), origin).href;

function renderPayload(snapshot: Snapshot, recipient: { email: string; firstName: string; lastName: string }, key: string, unsubscribe: string, keep?: string) {
  const headers: Record<string, string> = {
    From: `${escapeHeader(snapshot.sender.name)} <${snapshot.sender.email}>`,
    To: recipient.email,
    'List-Unsubscribe': `<${unsubscribe}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    'X-Pilot-Idempotency-Key': key,
    'X-Pilot-Provider-Receipt': receiptId(key),
    'X-Pilot-Transport': 'Local simulation'
  };
  return {
    html: renderEmail(snapshot.issue, snapshot.settings, recipient, { origin: snapshot.origin, unsubscribe, keep }),
    subject: renderSubject(snapshot.issue, recipient),
    headers: JSON.stringify(headers)
  };
}

export async function configureFault(db: D1Database, email: string, mode: FaultMode) {
  if (mode === 'none') {
    await db.prepare('DELETE FROM delivery_faults WHERE email=?').bind(email).run();
  } else {
    await db.prepare('INSERT INTO delivery_faults (email,mode) VALUES (?,?) ON CONFLICT(email) DO UPDATE SET mode=excluded.mode')
      .bind(email, mode).run();
  }
}

export async function sendTest(db: D1Database, issue: Issue, email: string, origin: string, from?: string) {
  const snapshot = await sendingSnapshot(db, issue, origin, from);
  const id = 'test-' + uid();
  const now = await clock(db);
  const member = await db.prepare(`SELECT first_name AS firstName,last_name AS lastName FROM members WHERE email=?
    ORDER BY CASE WHEN audience_id=? THEN 0 ELSE 1 END,created_at,id LIMIT 1`)
    .bind(email, issue.audienceId).first<{ firstName: string | null; lastName: string | null }>();
  const recipient = { email, firstName: member ? member.firstName ?? '' : 'Sample', lastName: member ? member.lastName ?? '' : 'Reader' };
  const payload = renderPayload(snapshot, recipient, id, actionUrl(origin, '/unsubscribe/', 'test-preview'));
  const mode = await db.prepare('SELECT mode FROM delivery_faults WHERE email=?').bind(email).first<FaultMode>('mode');
  if (mode === 'reject' || mode === 'reject-once' || mode === 'throttle-once') {
    if (mode !== 'reject') await db.prepare('DELETE FROM delivery_faults WHERE email=? AND mode=?').bind(email, mode).run();
    if (mode === 'throttle-once') throw unavailable('The simulated transport throttled this test. Try again.');
    throw conflict('The simulated transport refused this test address.');
  }
  await db.prepare(`INSERT INTO mailbox (id,kind,recipient,subject,html,headers,created_at,sender,receipt,message_key)
    VALUES (?,'test',?,?,?,?,?,?,?,?)`).bind(id, email, payload.subject, payload.html, payload.headers, now,
      snapshot.sender.email, receiptId(id), id).run();
  if (mode === 'timeout-after-accept') throw unavailable('The test response timed out. Check the local mailbox for an accepted copy.');
  return { id, providerId: receiptId(id), recipient: email, status: 'accepted' };
}

export async function dispatchDelivery(db: D1Database, job: Job, now: string) {
  const intent = await db.prepare(`SELECT d.*, (${intentEligible('d')} AND ${reengagementStillNeeded('d')}) AS eligible,
    ${intentActive('d')} AS active,
    coalesce((SELECT mode FROM delivery_faults WHERE email=d.email),'none') AS mode,
    EXISTS (SELECT 1 FROM delivery_faults WHERE mode='account') AS blocked
    FROM deliveries d WHERE d.id=?`).bind(job.ref).first<Intent & { eligible: number; active: number; mode: FaultMode; blocked: number }>();
  if (!intent || !intent.active || !['queued','uncertain'].includes(intent.status)) return;
  const snapshot = JSON.parse(intent.snapshot) as Snapshot;
  const state = await db.prepare('SELECT transport FROM settings LIMIT 1').first<string>('transport');
  const temporaryAccount = intent.blocked || (state !== null && state !== 'connected');
  const priorAcceptance = intent.status === 'uncertain' ? await db.prepare('SELECT created_at FROM mailbox WHERE delivery_id=?')
    .bind(intent.id).first<string>('created_at') : null;
  const payload = intent.html === null ? renderPayload(snapshot, {
    email: intent.email, firstName: intent.first_name ?? '', lastName: intent.last_name ?? ''
  }, intent.id, actionUrl(snapshot.origin, '/unsubscribe/', intent.unsubscribe_token),
    intent.keep_token ? actionUrl(snapshot.origin, '/keep/', intent.keep_token) : undefined) : null;

  let status: DeliveryStatus = intent.status;
  let detail: string | null = null;
  let again = false;
  let attempted = true;
  let accepts = false;
  const attempts = intent.cycle_attempts + 1;
  const dedupExpired = Boolean(intent.first_attempt_at && addTime(intent.first_attempt_at, DEDUP_WINDOW) <= now);
  if (!intent.eligible) {
    attempted = false;
    status = intent.status === 'uncertain' ? 'uncertain' : 'skipped';
    detail = status === 'uncertain' ? 'Acceptance is uncertain. Reader eligibility changed before reconciliation.' : 'Reader eligibility changed before handoff.';
  } else if (intent.status === 'uncertain' && (dedupExpired || attempts > RETRY_LIMIT)) {
    attempted = false;
    detail = 'Acceptance could not be confirmed within the simulated deduplication window.';
  } else if (intent.status === 'uncertain' && !temporaryAccount) {
    status = 'accepted';
    accepts = true;
  } else if (temporaryAccount || intent.mode === 'throttle-once') {
    again = attempts < RETRY_LIMIT && !dedupExpired;
    status = intent.status === 'uncertain' ? 'uncertain' : again ? 'queued' : 'failed';
    detail = temporaryAccount ? 'The simulated transport account is unavailable.' : 'The simulated transport temporarily throttled this address.';
  } else if (intent.mode === 'reject' || intent.mode === 'reject-once') {
    status = 'failed';
    detail = 'The simulated transport refused this address.';
  } else if (intent.mode === 'timeout-after-accept') {
    status = 'uncertain';
    accepts = true;
    again = true;
    detail = 'The response timed out after provider handoff. The same receipt will be reconciled on retry.';
  } else {
    status = 'accepted';
    accepts = true;
  }
  const token = uid();
  const attemptsAdded = Number(attempted);
  const providerId = accepts ? receiptId(intent.id) : null;
  const statements = [
    db.prepare(`UPDATE deliveries SET status=?,detail=?,attempts=attempts+?,cycle_attempts=cycle_attempts+?,
      first_attempt_at=coalesce(first_attempt_at,?),attempted_at=coalesce(?,attempted_at),
      provider_id=coalesce(provider_id,?),accepted_at=coalesce(accepted_at,?),
      subject=coalesce(subject,?),html=coalesce(html,?),headers=coalesce(headers,?),write_token=?
      WHERE id=? AND status=? AND attempts=? AND ${intentActive('deliveries')}
        AND (${intentEligible('deliveries')} AND ${reengagementStillNeeded('deliveries')})=?
        AND coalesce((SELECT mode FROM delivery_faults WHERE email=deliveries.email),'none')=?
        AND (EXISTS (SELECT 1 FROM delivery_faults WHERE mode='account'))=?
        AND coalesce((SELECT transport FROM settings LIMIT 1),'connected')=?
        AND EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.id=? AND j.status='queued' AND j.due_at<=?)`)
      .bind(status, detail, attemptsAdded, attemptsAdded, attempted ? now : null, attempted ? now : null, providerId,
        status === 'accepted' ? priorAcceptance ?? now : null, payload?.subject ?? null, payload?.html ?? null, payload?.headers ?? null, token,
        intent.id, intent.status, intent.attempts, intent.eligible, intent.mode, intent.blocked, state ?? 'connected', job.id, now),
    db.prepare(`UPDATE delivery_jobs SET due_at=?,status=?,detail=? WHERE id=?
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.id=? AND d.write_token=?)`)
      .bind(again ? addTime(now, MINUTE) : job.due_at, again ? 'queued' : 'done', detail, job.id, intent.id, token)
  ];
  if (accepts) {
    statements.push(db.prepare(`INSERT OR IGNORE INTO mailbox (id,kind,recipient,subject,html,headers,created_at,delivery_id,sender,receipt,message_key)
      SELECT 'mail-'||id,kind,email,subject,html,headers,?,id,json_extract(snapshot,'$.sender.email'),provider_id,id FROM deliveries
      WHERE id=? AND write_token=? AND ${intentEligible('deliveries')} AND ${intentActive('deliveries')}`)
      .bind(now, intent.id, token));
  }
  if (status === 'failed' || status === 'skipped') {
    statements.push(db.prepare(`UPDATE inactivity_asks SET status='excluded' WHERE delivery_id=? AND status='waiting'
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.id=? AND d.write_token=?)`).bind(intent.id, intent.id, token));
  }
  if (attempted && !temporaryAccount && intent.status !== 'uncertain' && ['reject-once','throttle-once'].includes(intent.mode)) {
    statements.push(db.prepare(`DELETE FROM delivery_faults WHERE email=? AND mode=?
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.id=? AND d.write_token=?)`)
      .bind(intent.email, intent.mode, intent.id, token));
  }
  const [updated] = await db.batch(statements);
  if (!updated.meta.changes) return;
  if (intent.kind === 'broadcast') await finalizeBroadcast(db, intent.issue_id, now);
  if (intent.enrollment_id && !again) {
    await db.prepare(`UPDATE delivery_jobs SET due_at=? WHERE kind='flow' AND ref=? AND status='queued'`)
      .bind(now, intent.enrollment_id).run();
  }
}
