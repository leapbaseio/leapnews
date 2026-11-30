import { currentWorkspace } from '../workspace';
import { Webhook } from 'standardwebhooks';
import { HTTPException } from 'hono/http-exception';
import { recordEvent } from '../delivery/events';
import { finalizeBroadcast } from '../delivery/broadcast';
import { webhookSigningSecret } from './tracking';

type ResendEvent = {
  type?: string;
  created_at?: string;
  data?: {
    email_id?: string;
    to?: string[];
    bounce?: { type?: string };
    tags?: { name: string; value: string }[] | Record<string, string>;
  };
};
function trackingType(event: ResendEvent) {
  if (event.type === 'email.bounced')
    return event.data?.bounce?.type?.toLowerCase() === 'permanent'
      ? 'hard-bounce'
      : 'soft-bounce';
  return (
    {
      'email.opened': 'open',
      'email.clicked': 'click',
      'email.delivered': 'delivered',
      'email.complained': 'complaint',
    } as Record<string, string>
  )[event.type ?? ''];
}

export async function resendWebhook(db: D1Database, request: Request) {
  const secret = await webhookSigningSecret(db);
  if (!secret)
    throw new HTTPException(404, { message: 'Webhook unavailable.' });
  const body = await request.text();
  if (body.length > 128_000) throw new HTTPException(413);
  const id = request.headers.get('svix-id') ?? '';
  let event: ResendEvent;
  try {
    event = new Webhook(secret).verify(body, {
      'webhook-id': id,
      'webhook-timestamp': request.headers.get('svix-timestamp') ?? '',
      'webhook-signature': request.headers.get('svix-signature') ?? '',
    }) as ResendEvent;
  } catch {
    throw new HTTPException(401, {
      message: 'Invalid Resend webhook signature or timestamp.',
    });
  }
  const type = trackingType(event);
  const receipt = event.data?.email_id;
  if (!type || !receipt) return { ignored: true };
  const tags = event.data?.tags;
  const readTag = (name: string) =>
    Array.isArray(tags)
      ? tags.find((t) => t.name === name)?.value
      : tags?.[name];
  const workspace = currentWorkspace()?.id ?? 'default';
  const taggedWorkspace = readTag('workspace');
  if (taggedWorkspace !== undefined && taggedWorkspace !== workspace)
    return { ignored: true };
  // Shared Resend teams send each endpoint events for the whole team. Only reconcile
  // a missing receipt by delivery tag when the sending workspace also matches.
  const tag =
    (taggedWorkspace ?? 'default') === workspace
      ? readTag('delivery')
      : undefined;
  const now = new Date().toISOString();
  const date = new Date(event.created_at || now);
  if (!Number.isFinite(date.getTime()))
    throw new HTTPException(400, { message: 'Invalid event occurrence.' });
  const at = date.toISOString();
  if (
    type === 'delivered' ||
    type === 'hard-bounce' ||
    type === 'soft-bounce' ||
    type === 'complaint'
  ) {
    const recipients = event.data?.to ?? [];
    const check = await db
      .prepare(
        `
      SELECT request_id,recipient FROM resend_connection_test
      WHERE id=1 AND (receipt=? OR (receipt IS NULL AND request_id=?))
    `,
      )
      .bind(receipt, tag || '')
      .first<{ request_id: string; recipient: string }>();
    if (
      check &&
      recipients.some((email) => email.toLowerCase() === check.recipient)
    ) {
      await db
        .prepare(
          `
        UPDATE resend_connection_test SET receipt=coalesce(receipt,?),
          status=CASE WHEN status='failed' THEN status ELSE ? END
        WHERE request_id=? AND (receipt IS NULL OR receipt=?)
      `,
        )
        .bind(
          receipt,
          type === 'delivered' ? 'delivered' : 'failed',
          check.request_id,
          receipt,
        )
        .run();
      return { received: true };
    }
  }
  const delivery = await db
    .prepare(
      `SELECT id,email,issue_id,kind,provider_id,first_attempt_at FROM deliveries
    WHERE attempts>0 AND first_attempt_at IS NOT NULL AND (provider_id=? OR (provider_id IS NULL AND id=?)) ORDER BY provider_id IS NOT NULL DESC LIMIT 1`,
    )
    .bind(receipt, tag || '')
    .first<{
      id: string;
      email: string;
      issue_id: string;
      kind: string;
      provider_id: string | null;
      first_attempt_at: string;
    }>();
  if (!delivery) {
    // Only a notice actually submitted from this installation may suppress a pending subscriber.
    const notice = await db
      .prepare(
        `SELECT id,recipient FROM mailbox WHERE kind='confirmation' AND provider_attempts>0
      AND (receipt=? OR (id=? AND receipt IS NULL))`,
      )
      .bind(receipt, tag || '')
      .first<{ id: string; recipient: string }>();
    if (
      !notice ||
      !event.data?.to?.some((email) => email.toLowerCase() === notice.recipient)
    )
      return { ignored: true };
    const changes = [
      db
        .prepare(
          `UPDATE mailbox SET receipt=?,result='accepted',provider_due_at=NULL,
      provider_accepted_at=coalesce(provider_accepted_at,?) WHERE id=? AND (receipt IS NULL OR receipt=?)`,
        )
        .bind(receipt, now, notice.id, receipt),
    ];
    if (type === 'complaint' || type === 'hard-bounce') {
      changes.push(
        db
          .prepare(
            `INSERT INTO suppressions(email,reason,created_at) VALUES(?,?,?)
        ON CONFLICT(email) DO UPDATE SET reason=CASE WHEN suppressions.reason='complaint' THEN 'complaint' ELSE excluded.reason END`,
          )
          .bind(notice.recipient, type, at),
        db
          .prepare(
            `UPDATE members SET status=CASE WHEN (SELECT reason FROM suppressions WHERE email=members.email)='complaint' THEN 'unsubscribed' ELSE 'bounced' END,
        withdrawn_at=coalesce(withdrawn_at,?),confirmation_token=NULL,confirmation_expires_at=NULL WHERE email=?`,
          )
          .bind(at, notice.recipient),
      );
    }
    await db.batch(changes);
    return { received: true };
  }
  if (
    (delivery.provider_id && delivery.provider_id !== receipt) ||
    !event.data?.to?.some((email) => email.toLowerCase() === delivery.email)
  )
    return { ignored: true };
  // A signed provider receipt can arrive before the dispatch request returns, or after its response was lost.
  if (!delivery.provider_id) {
    await db.batch([
      db
        .prepare(
          `UPDATE deliveries SET status='accepted',provider_id=?,accepted_at=coalesce(accepted_at,first_attempt_at),detail=NULL
        WHERE id=? AND provider_id IS NULL AND status='uncertain' AND html IS NOT NULL`,
        )
        .bind(receipt, delivery.id),
      db
        .prepare(
          `INSERT OR IGNORE INTO mailbox(id,kind,recipient,subject,html,headers,created_at,delivery_id,sender,receipt,message_key)
        SELECT 'mail-'||id,kind,email,subject,html,headers,first_attempt_at,id,json_extract(snapshot,'$.sender.email'),provider_id,coalesce(resend_key,id)
        FROM deliveries WHERE id=? AND provider_id=?`,
        )
        .bind(delivery.id, receipt),
      db
        .prepare(
          `UPDATE delivery_jobs SET status='done',detail=NULL WHERE id=? AND EXISTS (SELECT 1 FROM deliveries WHERE id=? AND provider_id=?)`,
        )
        .bind('delivery-' + delivery.id, delivery.id, receipt),
      db
        .prepare(
          `UPDATE delivery_jobs SET due_at=? WHERE kind='flow' AND status='queued' AND ref=(SELECT enrollment_id FROM deliveries WHERE id=? AND provider_id=?)`,
        )
        .bind(now, delivery.id, receipt),
    ]);
    if (delivery.kind === 'broadcast')
      await finalizeBroadcast(db, delivery.issue_id, now);
  }
  // Provider timestamps may be truncated to whole seconds while the Worker records milliseconds.
  const occurredAt =
    at.slice(0, 19) === delivery.first_attempt_at.slice(0, 19) &&
    at < delivery.first_attempt_at
      ? delivery.first_attempt_at
      : at;
  return recordEvent(
    db,
    { eventId: id, providerId: receipt, type, at: occurredAt },
    now,
  );
}
