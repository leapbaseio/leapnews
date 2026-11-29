import { HTTPException } from 'hono/http-exception';
import { finalizeBroadcast } from './broadcast';
import {
  addTime,
  DAY,
  GRACE_DAYS,
  instant,
  invalid,
  MINUTE,
  missing,
  textValue,
  uid,
  type Snapshot,
} from './store';

const eventTypes = [
  'delivered',
  'open',
  'click',
  'soft-bounce',
  'hard-bounce',
  'complaint',
];
const key = 'opennewsletter.local.adapter.v1';
const encode = new TextEncoder();

export function eventSignature(timestamp: string, body: string) {
  return crypto.subtle
    .importKey(
      'raw',
      encode.encode(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    .then(async (hmac) => {
      const digest = new Uint8Array(
        await crypto.subtle.sign(
          'HMAC',
          hmac,
          encode.encode(timestamp + '.' + body),
        ),
      );
      return Array.from(digest, (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
    });
}

function equalDigest(signature: string, expected: string) {
  if (!/^[a-f\d]{64}$/i.test(signature)) return false;
  const lowercase = signature.toLowerCase();
  let different = 0;
  for (let position = 0; position < expected.length; position++)
    different |= lowercase.charCodeAt(position) ^ expected.charCodeAt(position);
  return different === 0;
}

export async function acceptEvent(
  db: D1Database,
  body: string,
  timestamp: string,
  signature: string,
  now: string,
) {
  const signedTime = Date.parse(timestamp);
  if (
    !Number.isFinite(signedTime) ||
    Math.abs(signedTime - Date.parse(now)) > 5 * MINUTE ||
    !equalDigest(
      signature.replace(/^sha256=/, ''),
      await eventSignature(timestamp, body),
    )
  ) {
    throw new HTTPException(401, {
      message: 'The simulated provider signature is invalid or expired.',
    });
  }
  return recordEvent(db, JSON.parse(body), now);
}

export async function recordEvent(db: D1Database, input: unknown, now: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw invalid('Provide a provider event object.');
  const data = input as Record<string, unknown>;
  const id = textValue(data.eventId);
  const correlation = textValue(data.deliveryId) || textValue(data.providerId);
  const type = textValue(data.type);
  if (!id || id.length > 160 || !correlation || !eventTypes.includes(type))
    throw invalid(
      'Provide a known event type, an event ID and a delivery correlation.',
    );
  const at = data.at === undefined ? now : instant(data.at);
  if (at > now) throw invalid('The event occurrence cannot be in the future.');
  const delivery = await db
    .prepare(
      `SELECT d.id,d.issue_id,d.email,d.snapshot,d.kind,b.created_at AS handed_at
    FROM deliveries d JOIN mailbox b ON b.delivery_id=d.id
    WHERE (d.id=? OR d.provider_id=?) AND d.attempts>0`,
    )
    .bind(correlation, correlation)
    .first<{
      id: string;
      issue_id: string;
      email: string;
      snapshot: string;
      kind: string;
      handed_at: string;
    }>();
  if (!delivery)
    throw missing(
      'The simulated provider could not match an accepted message.',
    );
  if (at < delivery.handed_at)
    throw invalid('The event occurrence predates handoff of this message.');
  if (
    ['open', 'click'].includes(type) &&
    !(JSON.parse(delivery.snapshot) as Snapshot).settings.tracking
  ) {
    return {
      eventId: id,
      deliveryId: delivery.id,
      duplicate: false,
      ignored: true,
    };
  }

  const token = uid();
  const recorded =
    'EXISTS (SELECT 1 FROM provider_events WHERE id=? AND receive_token=?)';
  const permanent = type === 'hard-bounce' || type === 'complaint';
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'INSERT OR IGNORE INTO provider_events (id,delivery_id,type,occurred_at,received_at,receive_token) VALUES (?,?,?,?,?,?)',
      )
      .bind(id, delivery.id, type, at, now, token),
    db
      .prepare(
        `UPDATE deliveries SET status='accepted',accepted_at=coalesce(accepted_at,?),detail=NULL WHERE id=? AND status='uncertain'
      AND ${recorded}`,
      )
      .bind(delivery.handed_at, delivery.id, id, token),
    db
      .prepare(
        `UPDATE delivery_jobs SET status='done',detail=NULL WHERE id=? AND status='queued' AND ${recorded}`,
      )
      .bind('delivery-' + delivery.id, id, token),
  ];
  if (permanent) {
    statements.push(
      db
        .prepare(
          `INSERT INTO suppressions (email,reason,created_at)
        SELECT ?,?,? WHERE ${recorded}
        ON CONFLICT(email) DO UPDATE SET
          reason=CASE WHEN suppressions.reason='complaint' OR excluded.reason='complaint' THEN 'complaint' ELSE 'hard-bounce' END,
          created_at=min(suppressions.created_at,excluded.created_at)`,
        )
        .bind(delivery.email, type, at, id, token),
      db
        .prepare(
          `UPDATE members SET status=CASE WHEN (SELECT reason FROM suppressions WHERE email=members.email)='complaint'
          THEN 'unsubscribed' ELSE 'bounced' END,
        withdrawn_at=coalesce(withdrawn_at,?),confirmation_token=NULL,confirmation_expires_at=NULL,confirmation_error=NULL
        WHERE email=? AND ${recorded}`,
        )
        .bind(at, delivery.email, id, token),
    );
  }
  if (type === 'delivered') {
    statements.push(
      db
        .prepare(
          `UPDATE delivery_jobs SET status='queued',due_at=?,detail=NULL WHERE kind='inactivity'
      AND ref=? AND EXISTS (SELECT 1 FROM inactivity_asks WHERE delivery_id=? AND status='waiting')
      AND EXISTS (SELECT 1 FROM broadcasts b WHERE b.issue_id=? AND b.completed_at<=?)
      AND status='done' AND ${recorded}`,
        )
        .bind(
          now,
          delivery.issue_id,
          delivery.id,
          delivery.issue_id,
          addTime(now, -GRACE_DAYS * DAY),
          id,
          token,
        ),
    );
  }
  const outcome = await db.batch(statements);
  if (outcome[0].meta.changes && delivery.kind === 'broadcast') {
    await finalizeBroadcast(db, delivery.issue_id, now);
  }
  return {
    eventId: id,
    deliveryId: delivery.id,
    duplicate: !outcome[0].meta.changes,
  };
}

type ReportRow = {
  id: string;
  member_id: string;
  email: string;
  status: string;
  detail: string | null;
  attempts: number;
  provider_id: string | null;
  accepted_at: string | null;
  attempted_at: string | null;
  delivered: string | null;
  opened: string | null;
  clicked: string | null;
  soft_bounce: string | null;
  hard_bounce: string | null;
  complained: string | null;
};

export async function report(db: D1Database, id: string) {
  const [records, facts] = await db.batch<ReportRow>([
    db
      .prepare(
        `SELECT d.id,d.member_id,d.email,d.status,d.detail,d.attempts,d.provider_id,d.accepted_at,d.attempted_at,
      min(CASE WHEN e.type='delivered' THEN e.occurred_at END) AS delivered,
      min(CASE WHEN e.type='open' THEN e.occurred_at END) AS opened,
      min(CASE WHEN e.type='click' THEN e.occurred_at END) AS clicked,
      min(CASE WHEN e.type='soft-bounce' THEN e.occurred_at END) AS soft_bounce,
      min(CASE WHEN e.type='hard-bounce' THEN e.occurred_at END) AS hard_bounce,
      min(CASE WHEN e.type='complaint' THEN e.occurred_at END) AS complained
      FROM deliveries d LEFT JOIN provider_events e ON e.delivery_id=d.id WHERE d.issue_id=?
      GROUP BY d.id ORDER BY d.email,d.id`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT json_extract(snapshot,'$.settings.tracking') AS tracking,json_extract(snapshot,'$.sender.email') AS senderEmail,
      began_at AS beganAt,completed_at AS completedAt
      FROM broadcasts WHERE issue_id=?`,
      )
      .bind(id),
  ]);
  const counts = {
    total: records.results.length,
    queued: 0,
    accepted: 0,
    skipped: 0,
    failed: 0,
    uncertain: 0,
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    complained: 0,
  };
  const recipients = records.results.map((row) => {
    counts[
      row.status as 'queued' | 'accepted' | 'skipped' | 'failed' | 'uncertain'
    ]++;
    counts.delivered += Number(Boolean(row.delivered));
    counts.opened += Number(Boolean(row.opened));
    counts.clicked += Number(Boolean(row.clicked));
    counts.bounced += Number(Boolean(row.soft_bounce || row.hard_bounce));
    counts.complained += Number(Boolean(row.complained));
    return {
      id: row.id,
      email: row.email,
      memberId: row.member_id,
      status: row.status,
      attempts: row.attempts,
      detail: row.detail,
      providerId: row.provider_id,
      attemptedAt: row.attempted_at,
      acceptedAt: row.accepted_at,
      deliveredAt: row.delivered,
      openedAt: row.opened,
      clickedAt: row.clicked,
      softBouncedAt: row.soft_bounce,
      hardBouncedAt: row.hard_bounce,
      complainedAt: row.complained,
      bounceType: row.hard_bounce
        ? 'hard-bounce'
        : row.soft_bounce
          ? 'soft-bounce'
          : null,
    };
  });
  const broadcast = facts.results[0] as unknown as
    | {
        tracking: number;
        senderEmail: string;
        beganAt: string;
        completedAt: string | null;
      }
    | undefined;
  return {
    counts,
    recipients,
    beganAt: broadcast?.beganAt ?? null,
    completedAt: broadcast?.completedAt ?? null,
    senderEmail: broadcast?.senderEmail ?? null,
    tracking: Boolean(broadcast?.tracking),
    trackingDetail: broadcast?.tracking
      ? 'Opens depend on image loading and can be triggered by privacy software.'
      : 'Open and click tracking was off for this broadcast.',
  };
}
