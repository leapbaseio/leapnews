import { sendViaResend } from './resend';
import { eligiblePending } from '../core/consent';
import { addTime, MINUTE } from '../delivery/store';

type Notice = { id: string; subject: string; html: string; headers: string; message_key: string; notice_member: string; notice_token: string; provider_attempts: number; provider_first_at: string };
export async function dispatchNotice(db: D1Database, id: string, now: string) {
  const active = `EXISTS (SELECT 1 FROM members m WHERE m.id=mailbox.notice_member AND m.confirmation_token=mailbox.notice_token
    AND m.confirmation_expires_at>? AND ${eligiblePending('m')})`;
  const due = "id=? AND kind='confirmation' AND result IN ('queued','pending-response') AND provider_due_at<=?";
  // A lost response can only be replayed within Resend's idempotency window.
  const [claimed] = await db.batch<Notice>([
    db.prepare(`UPDATE mailbox SET provider_due_at=?,provider_attempts=provider_attempts+1,
      provider_first_at=coalesce(provider_first_at,?),result='pending-response'
      WHERE ${due} AND ${active} AND (provider_first_at IS NULL OR provider_first_at>?) AND provider_attempts<5 RETURNING *`)
      .bind(addTime(now, 2*MINUTE), now, id, now, now, addTime(now, -23*60*MINUTE)),
    db.prepare(`UPDATE mailbox SET result='superseded',provider_due_at=NULL WHERE ${due} AND NOT ${active}`).bind(id, now, now),
    db.prepare(`UPDATE mailbox SET result='unresolved',provider_due_at=NULL WHERE ${due}
      AND (provider_attempts>=5 OR provider_first_at<=?)`).bind(id,now,addTime(now,-23*60*MINUTE)),
    db.prepare(`UPDATE members SET confirmation_error='Confirmation handoff could not be verified. Review before resending.'
      WHERE id=(SELECT notice_member FROM mailbox WHERE id=? AND result='unresolved') AND confirmation_token=(SELECT notice_token FROM mailbox WHERE id=?)`).bind(id,id)
  ]);
  const item = claimed.results[0];
  if (!item) return false;
  const ownsNotice = await db.prepare(`SELECT 1 FROM mailbox WHERE id=? AND result='pending-response'
    AND provider_attempts=? AND provider_due_at>? AND ${active}`)
    .bind(id, item.provider_attempts, new Date().toISOString(), now).first();
  if (!ownsNotice) return false;
  const result = await sendViaResend(item, item.message_key, item.id);
  const accepted = result.state === 'accepted';
  const pending = result.state === 'retry' || result.state === 'uncertain';
  const outcome = accepted ? 'accepted' : pending ? 'pending-response' : 'failed';
  await db.batch([
    db.prepare(`UPDATE mailbox SET result=?,receipt=?,provider_due_at=? WHERE id=? AND result='pending-response' AND provider_attempts=?`)
      .bind(outcome, result.state === 'accepted' ? result.receipt : null, pending ? addTime(now, Math.min(60,2 ** item.provider_attempts)*MINUTE) : null, id, item.provider_attempts),
    db.prepare(`UPDATE members SET confirmation_error=? WHERE id=? AND confirmation_token=? AND EXISTS
      (SELECT 1 FROM mailbox WHERE id=? AND result=? AND provider_attempts=?)`)
      .bind(result.state === 'accepted' ? null : result.detail, item.notice_member, item.notice_token,id,outcome,item.provider_attempts)
  ]);
  return accepted;
}

export async function processNotices(db: D1Database, now: string) {
  const notices = await db.prepare(`SELECT id FROM mailbox WHERE kind='confirmation' AND provider_due_at<=?
    ORDER BY provider_due_at,id LIMIT 20`).bind(now).all<{id:string}>();
  for (const row of notices.results) await dispatchNotice(db,row.id,now);
}
