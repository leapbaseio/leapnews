import { createIssue, getSettings, readNow } from '../core/store';
import {
  addTime,
  audienceExists,
  DAY,
  eligibility,
  GRACE_DAYS,
  invalid,
  conflict,
  type Job,
} from './store';

export function inactivityDays(value: unknown) {
  if (value === null || value === undefined || value === '') return 90;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 30 || days > 365)
    throw invalid('Choose 30 to 365 days of inactivity.');
  return days;
}

export const engagementSince = (email: string, since: string) => `(
  EXISTS (
    SELECT 1 FROM provider_events engagement_event JOIN deliveries tracked_mail ON tracked_mail.id=engagement_event.delivery_id
    WHERE tracked_mail.email=${email} AND engagement_event.type IN ('open','click') AND engagement_event.occurred_at>=${since}
  ) OR EXISTS (
    SELECT 1 FROM inactivity_asks k WHERE k.email=${email} AND k.kept_at>=${since}
  ) OR EXISTS (
    SELECT 1 FROM legacy_keep_links k WHERE k.email=${email} AND k.kept_at>=${since}
  )
)`;

function sendEligibilityCutoff(delivery: string) {
  return `strftime('%Y-%m-%dT%H:%M:%fZ',${delivery}.created_at,printf('-%d days',
    coalesce(json_extract(${delivery}.snapshot,'$.issue.inactivityDays'),
      (SELECT i.inactivity_days FROM issues i WHERE i.id=${delivery}.issue_id),90)))`;
}

export const reengagementStillNeeded = (delivery: string) => `(
  ${delivery}.keep_token IS NULL OR (
    NOT ${engagementSince(`${delivery}.email`, sendEligibilityCutoff(delivery))}
    AND NOT EXISTS (SELECT 1 FROM members m WHERE m.id=${delivery}.member_id AND m.consent_at>=${delivery}.created_at)
    AND EXISTS (SELECT 1 FROM settings WHERE tracking=1 AND tracking_started_at<=${delivery}.created_at)
  )
)`;

export function inactivityEligible(member: string) {
  return `${eligibility(member)}
    AND max(${member}.created_at,coalesce(${member}.consent_at,''),rules.tracking_at)<=rules.cutoff
    AND NOT ${engagementSince(`${member}.email`, 'rules.cutoff')}
    AND NOT EXISTS (SELECT 1 FROM inactivity_asks a WHERE a.audience_id=${member}.audience_id AND a.email=${member}.email AND a.status='waiting')
    AND (
      SELECT count(DISTINCT d.issue_id) FROM deliveries d
      JOIN provider_events p ON p.delivery_id=d.id AND p.type='delivered'
      WHERE d.audience_id=${member}.audience_id AND d.email=${member}.email AND d.kind='broadcast'
        AND p.occurred_at>=max(${member}.created_at,coalesce(${member}.consent_at,''),rules.tracking_at,coalesce((
          SELECT max(e.occurred_at) FROM provider_events e JOIN deliveries tracked ON tracked.id=e.delivery_id
          WHERE tracked.email=${member}.email AND e.type IN ('open','click')
        ),''),coalesce((SELECT max(k.kept_at) FROM inactivity_asks k WHERE k.email=${member}.email),''),
          coalesce((SELECT max(k.kept_at) FROM legacy_keep_links k WHERE k.email=${member}.email),''))
    )>=5
  `;
}

const askStillEligible = (ask: string) => `(
  EXISTS (
    SELECT 1 FROM members m WHERE m.id=${ask}.member_id AND m.audience_id=${ask}.audience_id
      AND m.email=${ask}.email AND ${eligibility('m')} AND coalesce(m.consent_at,'')<${ask}.began_at
  ) AND NOT ${engagementSince(`${ask}.email`, `(SELECT ${sendEligibilityCutoff('prior')} FROM deliveries prior WHERE prior.id=${ask}.delivery_id)`)}
  AND NOT EXISTS (
    SELECT 1 FROM provider_events e WHERE e.delivery_id=${ask}.delivery_id AND e.type IN ('soft-bounce','hard-bounce','complaint')
  )
)`;

const askWasDelivered = (
  delivery: string,
) => `(${delivery}.status='accepted' AND EXISTS (
  SELECT 1 FROM provider_events e WHERE e.delivery_id=${delivery}.id AND e.type='delivered'
))`;

export const inactivityGraceStart = (
  broadcast: string,
  delivery: string,
) => `max(${broadcast}.completed_at,
  coalesce(${delivery}.accepted_at,${delivery}.attempted_at,${broadcast}.completed_at),coalesce((
    SELECT min(e.occurred_at) FROM provider_events e WHERE e.delivery_id=${delivery}.id AND e.type='delivered'
  ),${broadcast}.completed_at))`;

export async function inactivityHealth(
  db: D1Database,
  now: string,
  days: number,
) {
  const settings = await getSettings(db);
  const trackingAt = await db
    .prepare('SELECT tracking_started_at FROM settings LIMIT 1')
    .first<string>('tracking_started_at');
  if (!settings.tracking || !trackingAt) {
    return {
      ready: false,
      trackingAt: trackingAt ?? now,
      reason: 'Enable delivery tracking before reviewing inactive readers.',
    };
  }
  const recent = await db
    .prepare(
      `SELECT 1 FROM provider_events p JOIN deliveries d ON d.id=p.delivery_id
    WHERE p.type IN ('open','click') AND p.occurred_at>=max(?,?) AND p.occurred_at<=? LIMIT 1`,
    )
    .bind(trackingAt, addTime(now, -days * DAY), now)
    .first();
  return {
    ready: Boolean(recent),
    trackingAt,
    reason: recent
      ? undefined
      : `No tracked open or click has been recorded in the last ${days} days.`,
  };
}

export async function inactivityReview(
  db: D1Database,
  audienceId: string,
  days: number,
) {
  await audienceExists(db, audienceId);
  const now = await readNow(db);
  const health = await inactivityHealth(db, now, days);
  const qualified = health.ready
    ? await db
        .prepare(
          `SELECT count(*) AS count FROM members m
    CROSS JOIN (SELECT ? AS cutoff, ? AS tracking_at) rules WHERE m.audience_id=? AND ${inactivityEligible('m')}`,
        )
        .bind(addTime(now, -days * DAY), health.trackingAt, audienceId)
        .first<number>('count')
    : 0;
  const summary = await db
    .prepare(
      `WITH review AS (
    SELECT a.status, (a.status='waiting' AND ${askWasDelivered('d')} AND ${askStillEligible('a')}) AS awaiting,
      ${inactivityGraceStart('b', 'd')} AS grace_start
    FROM inactivity_asks a JOIN broadcasts b ON b.issue_id=a.issue_id JOIN deliveries d ON d.id=a.delivery_id
    WHERE a.audience_id=?
  ) SELECT count(CASE WHEN awaiting THEN 1 END) AS waiting,count(CASE WHEN status='removed' THEN 1 END) AS removed,
    min(CASE WHEN awaiting THEN grace_start END) AS earliest FROM review`,
    )
    .bind(audienceId)
    .first<{ waiting: number; removed: number; earliest: string | null }>();
  return {
    eligible: qualified ?? 0,
    waiting: summary?.waiting ?? 0,
    removed: summary?.removed ?? 0,
    ready: health.ready,
    reason: health.reason,
    earliest: summary?.earliest
      ? addTime(summary.earliest, GRACE_DAYS * DAY)
      : null,
  };
}

export async function createInactivityIssue(
  db: D1Database,
  audienceId: string,
  days: number,
) {
  const review = await inactivityReview(db, audienceId, days);
  if (!review.ready)
    throw conflict(review.reason ?? 'Tracking cannot establish this segment.');
  if (!review.eligible)
    throw conflict('There are no eligible inactive readers for this window.');
  return await createIssue(db, {
    audienceId,
    subject: 'Would you like to keep receiving these letters?',
    content: {
      eyebrow: '',
      title: 'Would you like to stay on the list?',
      deck: '',
      blocks: [
        {
          id: 'inactivity-note',
          kind: 'text',
          text: 'It has been a while since we heard from you. Use the link below within ten days if you would like us to keep sending these letters.',
        },
      ],
    },
    inactivityDays: days,
  });
}

export async function sweepInactivity(db: D1Database, job: Job, now: string) {
  const completed = await db
    .prepare('SELECT completed_at FROM broadcasts WHERE issue_id=?')
    .bind(job.ref)
    .first<string>('completed_at');
  if (!completed || addTime(completed, GRACE_DAYS * DAY) > now) return;
  const graceStart = `(SELECT ${inactivityGraceStart('b', 'd')}
    FROM deliveries d JOIN broadcasts b ON b.issue_id=d.issue_id WHERE d.id=inactivity_asks.delivery_id)`;
  const delivered = `EXISTS (SELECT 1 FROM deliveries d WHERE d.id=inactivity_asks.delivery_id AND ${askWasDelivered('d')})`;
  const cutoff = addTime(now, -GRACE_DAYS * DAY);
  await db.batch([
    db
      .prepare(
        `UPDATE inactivity_asks SET status='excluded' WHERE issue_id=? AND status='waiting'
      AND (NOT ${askStillEligible('inactivity_asks')} OR (
        ${graceStart}<=? AND NOT ${delivered}
        AND NOT EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.id='delivery-'||inactivity_asks.delivery_id AND j.status='queued')
      ))`,
      )
      .bind(job.ref, cutoff),
    db
      .prepare(
        `UPDATE inactivity_asks SET status='removed',removed_at=? WHERE issue_id=? AND status='waiting'
      AND ${graceStart}<=? AND ${delivered}`,
      )
      .bind(now, job.ref, cutoff),
    db
      .prepare(
        `UPDATE members SET status='unsubscribed' WHERE status='subscribed' AND EXISTS (
      SELECT 1 FROM inactivity_asks a WHERE a.issue_id=? AND a.member_id=members.id
        AND a.audience_id=members.audience_id AND a.email=members.email AND a.status='removed' AND a.removed_at=?
    )`,
      )
      .bind(job.ref, now),
    db
      .prepare(
        `UPDATE delivery_jobs SET status='done' WHERE id=? AND status='queued'`,
      )
      .bind(job.id),
    db
      .prepare(
        `UPDATE delivery_jobs SET status='queued',due_at=(
        SELECT strftime('%Y-%m-%dT%H:%M:%fZ',min(${graceStart}),'+${GRACE_DAYS} days')
        FROM inactivity_asks WHERE issue_id=? AND status='waiting' AND ${graceStart}>?
      ) WHERE id=? AND status='done' AND EXISTS (
        SELECT 1 FROM inactivity_asks WHERE issue_id=? AND status='waiting' AND ${graceStart}>?
      )`,
      )
      .bind(job.ref, cutoff, job.id, job.ref, cutoff),
  ]);
}

export async function keepMembership(
  db: D1Database,
  token: string,
  now: string,
) {
  const current = `EXISTS (
    SELECT 1 FROM members m WHERE m.id=inactivity_asks.member_id
      AND m.audience_id=inactivity_asks.audience_id AND m.email=inactivity_asks.email
      AND (
        (inactivity_asks.status='removed' AND m.status='unsubscribed' AND coalesce(m.consent_at,'')<=inactivity_asks.began_at)
        OR (inactivity_asks.status IN ('waiting','kept','excluded') AND m.status='subscribed')
      )
  ) AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=inactivity_asks.email)
    AND NOT EXISTS (SELECT 1 FROM list_optouts o WHERE o.email=inactivity_asks.email AND o.audience_id=inactivity_asks.audience_id)`;
  const updates = await db.batch([
    db
      .prepare(
        `UPDATE inactivity_asks SET status='kept',kept_at=coalesce(kept_at,?) WHERE delivery_id=(
      SELECT d.id FROM deliveries d JOIN mailbox b ON b.delivery_id=d.id WHERE d.keep_token=?
    ) AND ${current}`,
      )
      .bind(now, token),
    db
      .prepare(
        `UPDATE members SET status='subscribed' WHERE status='unsubscribed' AND EXISTS (
      SELECT 1 FROM inactivity_asks a JOIN deliveries d ON d.id=a.delivery_id WHERE d.keep_token=?
      AND a.member_id=members.id AND a.email=members.email AND a.audience_id=members.audience_id
      AND a.status='kept' AND a.removed_at IS NOT NULL AND a.kept_at=? AND coalesce(members.consent_at,'')<=a.began_at
      AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=a.email)
      AND NOT EXISTS (SELECT 1 FROM list_optouts o WHERE o.email=a.email AND o.audience_id=a.audience_id)
    )`,
      )
      .bind(token, now),
  ]);
  return Boolean(updates[0].meta.changes);
}
