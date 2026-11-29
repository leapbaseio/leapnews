import { createIssue, getSettings } from '../core/store';
import { addTime, audienceExists, clock, DAY, eligibility, GRACE_DAYS, invalid, conflict, type Job } from './store';

export function inactivityDays(value: unknown) {
  if (value === null || value === undefined || value === '') return 90;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 30 || days > 365) throw invalid('Choose 30 to 365 days of inactivity.');
  return days;
}

export const engagementSince = (email: string, since: string) => `(
  EXISTS (
    SELECT 1 FROM provider_events engagement_event JOIN deliveries tracked_mail ON tracked_mail.id=engagement_event.delivery_id
    WHERE tracked_mail.email=${email} AND engagement_event.type IN ('open','click') AND engagement_event.occurred_at>=${since}
  ) OR EXISTS (
    SELECT 1 FROM inactivity_asks k WHERE k.email=${email} AND k.kept_at>=${since}
  )
)`;

export const reengagementStillNeeded = (delivery: string) => `(
  ${delivery}.keep_token IS NULL OR (
    NOT ${engagementSince(`${delivery}.email`, `${delivery}.created_at`)}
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
        ),''),coalesce((SELECT max(k.kept_at) FROM inactivity_asks k WHERE k.email=${member}.email),''))
    )>=5
  `;
}

export async function inactivityHealth(db: D1Database, now: string) {
  const settings = await getSettings(db);
  const trackingAt = await db.prepare('SELECT tracking_started_at FROM settings LIMIT 1').first<string>('tracking_started_at');
  if (!settings.tracking || !trackingAt) {
    return { ready: false, trackingAt: trackingAt ?? now, reason: 'Enable simulated tracking before reviewing inactive readers.' };
  }
  const recent = await db.prepare(`SELECT 1 FROM provider_events p JOIN deliveries d ON d.id=p.delivery_id
    WHERE p.type IN ('open','click') AND p.occurred_at>=max(?,?) AND p.occurred_at<=? LIMIT 1`)
    .bind(trackingAt, addTime(now, -30 * DAY), now).first();
  return { ready: Boolean(recent), trackingAt, reason: recent ? undefined : 'Record a recent tracked open or click to establish that tracking is active.' };
}

export async function inactivityReview(db: D1Database, audienceId: string, days: number) {
  await audienceExists(db, audienceId);
  const now = await clock(db);
  const health = await inactivityHealth(db, now);
  const qualified = health.ready ? await db.prepare(`SELECT count(*) AS count FROM members m
    CROSS JOIN (SELECT ? AS cutoff, ? AS tracking_at) rules WHERE m.audience_id=? AND ${inactivityEligible('m')}`)
    .bind(addTime(now, -days * DAY), health.trackingAt, audienceId).first<number>('count') : 0;
  const summary = await db.prepare(`SELECT
    count(CASE WHEN a.status='waiting' THEN 1 END) AS waiting,
    count(CASE WHEN a.status='removed' THEN 1 END) AS removed,
    min(CASE WHEN a.status='waiting' THEN max(b.completed_at,coalesce(d.accepted_at,b.completed_at)) END) AS earliest
    FROM inactivity_asks a JOIN broadcasts b ON b.issue_id=a.issue_id JOIN deliveries d ON d.id=a.delivery_id WHERE a.audience_id=?`)
    .bind(audienceId).first<{ waiting: number; removed: number; earliest: string | null }>();
  return { eligible: qualified ?? 0, waiting: summary?.waiting ?? 0, removed: summary?.removed ?? 0,
    ready: health.ready, reason: health.reason, earliest: summary?.earliest ? addTime(summary.earliest, GRACE_DAYS * DAY) : null };
}

export async function createInactivityIssue(db: D1Database, audienceId: string, days: number) {
  const review = await inactivityReview(db, audienceId, days);
  if (!review.ready) throw conflict(review.reason ?? 'Tracking cannot establish this segment.');
  if (!review.eligible) throw conflict('There are no eligible inactive readers for this window.');
  return await createIssue(db, {
    audienceId, subject: 'Would you like to keep receiving these letters?',
    content: { eyebrow: '', title: 'Would you like to stay on the list?', deck: '',
      blocks: [{ id: 'inactivity-note', kind: 'text',
        text: 'It has been a while since we heard from you. Use the link below within ten days if you would like us to keep sending these letters.' }] },
    inactivityDays: days
  });
}

export async function sweepInactivity(db: D1Database, job: Job, now: string) {
  const completed = await db.prepare('SELECT completed_at FROM broadcasts WHERE issue_id=?')
    .bind(job.ref).first<string>('completed_at');
  if (!completed || addTime(completed, GRACE_DAYS * DAY) > now) return;
  const current = `EXISTS (
    SELECT 1 FROM members m WHERE m.id=inactivity_asks.member_id AND m.audience_id=inactivity_asks.audience_id
      AND m.email=inactivity_asks.email AND ${eligibility('m')} AND coalesce(m.consent_at,'')<inactivity_asks.began_at
  )`;
  const completedForReader = `(SELECT max(b.completed_at,coalesce(d.accepted_at,b.completed_at))
    FROM deliveries d JOIN broadcasts b ON b.issue_id=d.issue_id WHERE d.id=inactivity_asks.delivery_id)`;
  const cutoff = addTime(now, -GRACE_DAYS * DAY);
  await db.batch([
    db.prepare(`UPDATE inactivity_asks SET status='excluded' WHERE issue_id=? AND status='waiting'
      AND (
        NOT ${current} OR ${engagementSince('inactivity_asks.email', 'inactivity_asks.began_at')}
        OR EXISTS (SELECT 1 FROM deliveries d WHERE d.id=inactivity_asks.delivery_id AND d.status IN ('failed','skipped'))
        OR EXISTS (SELECT 1 FROM provider_events e WHERE e.delivery_id=inactivity_asks.delivery_id AND e.type IN ('soft-bounce','hard-bounce','complaint'))
      )`).bind(job.ref),
    db.prepare(`UPDATE inactivity_asks SET status='removed',removed_at=? WHERE issue_id=? AND status='waiting'
      AND ${current} AND ${completedForReader}<=?
      AND EXISTS (SELECT 1 FROM provider_events e WHERE e.delivery_id=inactivity_asks.delivery_id AND e.type='delivered')`).bind(now, job.ref, cutoff),
    db.prepare(`UPDATE members SET status='unsubscribed' WHERE status='subscribed' AND EXISTS (
      SELECT 1 FROM inactivity_asks a WHERE a.issue_id=? AND a.member_id=members.id
        AND a.audience_id=members.audience_id AND a.email=members.email AND a.status='removed' AND a.removed_at=?
    )`).bind(job.ref, now),
    db.prepare(`UPDATE delivery_jobs SET status='done' WHERE id=? AND status='queued'`).bind(job.id),
    db.prepare(`UPDATE delivery_jobs SET status='queued',due_at=(
        SELECT strftime('%Y-%m-%dT%H:%M:%fZ',min(${completedForReader}),'+10 days')
        FROM inactivity_asks WHERE issue_id=? AND status='waiting' AND ${completedForReader}>?
      ) WHERE id=? AND status='done' AND EXISTS (
        SELECT 1 FROM inactivity_asks WHERE issue_id=? AND status='waiting' AND ${completedForReader}>?
      )`).bind(job.ref, cutoff, job.id, job.ref, cutoff)
  ]);
}

export async function keepMembership(db: D1Database, token: string, now: string) {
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
    db.prepare(`UPDATE inactivity_asks SET status='kept',kept_at=coalesce(kept_at,?) WHERE delivery_id=(
      SELECT d.id FROM deliveries d JOIN mailbox b ON b.delivery_id=d.id WHERE d.keep_token=?
    ) AND ${current}`).bind(now, token),
    db.prepare(`UPDATE members SET status='subscribed' WHERE status='unsubscribed' AND EXISTS (
      SELECT 1 FROM inactivity_asks a JOIN deliveries d ON d.id=a.delivery_id WHERE d.keep_token=?
      AND a.member_id=members.id AND a.email=members.email AND a.audience_id=members.audience_id
      AND a.status='kept' AND a.removed_at IS NOT NULL AND a.kept_at=? AND coalesce(members.consent_at,'')<=a.began_at
      AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=a.email)
      AND NOT EXISTS (SELECT 1 FROM list_optouts o WHERE o.email=a.email AND o.audience_id=a.audience_id)
    )`).bind(token, now)
  ]);
  return Boolean(updates[0].meta.changes);
}
