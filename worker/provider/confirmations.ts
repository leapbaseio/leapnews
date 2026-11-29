import { reserveResendSlot, sendViaResend } from './resend';
import { eligiblePending } from '../core/consent';
import { addTime, MINUTE } from '../delivery/store';

type Notice = {
  id: string;
  subject: string;
  html: string;
  headers: string;
  message_key: string;
  notice_member: string;
  notice_token: string;
  provider_attempts: number;
  provider_first_at: string;
};

const active =
  () => `EXISTS (SELECT 1 FROM members m WHERE m.id=mailbox.notice_member AND m.confirmation_token=mailbox.notice_token
  AND m.confirmation_expires_at>? AND ${eligiblePending('m')})`;
const due =
  "id=? AND kind='confirmation' AND result IN ('queued','pending-response') AND provider_due_at<=?";
const replayWindow = 23 * 60 * MINUTE;

export async function dispatchNotice(
  db: D1Database,
  id: string,
  now: string,
): Promise<'accepted' | 'queued' | 'failed'> {
  const [superseded, exhausted] = await db.batch([
    db
      .prepare(
        `UPDATE mailbox SET result='superseded',provider_due_at=NULL WHERE ${due} AND NOT ${active()}`,
      )
      .bind(id, now, now),
    db
      .prepare(
        `UPDATE mailbox SET result='unresolved',provider_due_at=NULL WHERE ${due}
      AND (provider_attempts>=5 OR provider_first_at<=?)`,
      )
      .bind(id, now, addTime(now, -replayWindow)),
    db
      .prepare(
        `UPDATE members SET confirmation_error='Confirmation handoff could not be verified. Review before resending.'
      WHERE id=(SELECT notice_member FROM mailbox WHERE id=? AND result='unresolved')
        AND confirmation_token=(SELECT notice_token FROM mailbox WHERE id=?)`,
      )
      .bind(id, id),
  ]);
  if (superseded.meta.changes || exhausted.meta.changes) return 'failed';

  const slot = await reserveResendSlot(db);
  now = new Date().toISOString();
  if (slot) {
    await db
      .prepare(
        `UPDATE mailbox SET provider_due_at=? WHERE ${due} AND ${active()}`,
      )
      .bind(slot, id, now, now)
      .run();
    return 'queued';
  }
  const lease = addTime(now, 2 * MINUTE);
  const item = await db
    .prepare(
      `UPDATE mailbox SET provider_due_at=?,provider_attempts=provider_attempts+1,
    provider_first_at=coalesce(provider_first_at,?),result='pending-response'
    WHERE ${due} AND ${active()} AND (provider_first_at IS NULL OR provider_first_at>?) AND provider_attempts<5 RETURNING *`,
    )
    .bind(lease, now, id, now, now, addTime(now, -replayWindow))
    .first<Notice>();
  if (!item) {
    const result = await db
      .prepare('SELECT result FROM mailbox WHERE id=?')
      .bind(id)
      .first<string>('result');
    return result === 'accepted'
      ? 'accepted'
      : result === 'queued' || result === 'pending-response'
        ? 'queued'
        : 'failed';
  }
  const ownsNotice = await db
    .prepare(
      `SELECT 1 FROM mailbox WHERE id=? AND result='pending-response'
    AND provider_attempts=? AND provider_due_at=? AND ${active()}`,
    )
    .bind(id, item.provider_attempts, lease, new Date().toISOString())
    .first();
  if (!ownsNotice || Date.now() >= Date.parse(lease)) return 'queued';
  const result = await sendViaResend(db, item, item.message_key, item.id);
  if (result.state === 'accepted') {
    await db
      .prepare(
        `UPDATE mailbox SET result='accepted',receipt=?,provider_due_at=NULL,provider_accepted_at=?
      WHERE id=? AND result='pending-response' AND provider_attempts=? AND provider_due_at=?`,
      )
      .bind(
        result.receipt,
        new Date().toISOString(),
        id,
        item.provider_attempts,
        lease,
      )
      .run();
    return 'accepted';
  }

  const throttled = result.state === 'throttled';
  const pending = throttled || result.state === 'uncertain';
  // A definitive refusal during replay does not prove an earlier response was lost before acceptance.
  const outcome = pending
    ? 'pending-response'
    : item.provider_attempts > 1
      ? 'unresolved'
      : 'failed';
  const retryAt = throttled
    ? result.retryAt
    : pending
      ? addTime(now, Math.min(60, 2 ** item.provider_attempts) * MINUTE)
      : null;
  await db.batch([
    db
      .prepare(
        `UPDATE mailbox SET result=?,provider_due_at=?,provider_attempts=provider_attempts-?,
      provider_first_at=CASE WHEN ? THEN NULL ELSE provider_first_at END
      WHERE id=? AND result='pending-response' AND provider_attempts=? AND provider_due_at=?`,
      )
      .bind(
        outcome,
        retryAt,
        Number(throttled),
        Number(throttled && item.provider_attempts === 1),
        id,
        item.provider_attempts,
        lease,
      ),
    db
      .prepare(
        `UPDATE members SET confirmation_error=? WHERE id=? AND confirmation_token=? AND EXISTS
      (SELECT 1 FROM mailbox WHERE id=? AND result=? AND provider_due_at IS ? AND provider_attempts=?)`,
      )
      .bind(
        result.detail,
        item.notice_member,
        item.notice_token,
        id,
        outcome,
        retryAt,
        item.provider_attempts - Number(throttled),
      ),
  ]);
  return pending ? 'queued' : 'failed';
}

export async function processNotices(db: D1Database, now: string) {
  const notices = await db
    .prepare(
      `SELECT id FROM mailbox WHERE kind='confirmation' AND provider_due_at<=?
    ORDER BY provider_due_at,id LIMIT 20`,
    )
    .bind(now)
    .all<{ id: string }>();
  for (const row of notices.results) await dispatchNotice(db, row.id, now);
}
