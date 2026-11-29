import { eligiblePending } from './consent';
import { audienceExists, getNow } from './store';
import {
  CoreError,
  normalizeEmail,
  nowOffset,
  object,
  validEmail,
} from './values';

export const originalContactId = /^con_[a-f0-9]{32}$/;

function time(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
    throw new CoreError('Provide an original event timestamp in ISO format.');
  return new Date(value).toISOString();
}

export async function importLegacyLinks(
  db: D1Database,
  audience: string,
  input: Record<string, unknown>,
) {
  await audienceExists(db, audience);
  if (
    !Array.isArray(input.links) ||
    !input.links.length ||
    input.links.length > 500
  ) {
    throw new CoreError('Provide 1 to 500 legacy link records.');
  }
  const now = await getNow(db);
  const contactIds = new Set<string>();
  const addresses = new Set<string>();
  const confirmationTokens = new Set<string>();
  const data = input.links.map((item) => {
    const link = object(item);
    const email = normalizeEmail(link.email);
    if (
      !validEmail(email) ||
      typeof link.contactId !== 'string' ||
      !originalContactId.test(link.contactId)
    ) {
      throw new CoreError(
        'Provide a matching email and contact ID from the original publication for each record.',
      );
    }
    if (contactIds.has(link.contactId) || addresses.has(email))
      throw new CoreError('List each contact and email once per batch.');
    contactIds.add(link.contactId);
    addresses.add(email);

    let confirmation = null;
    if (link.confirmation != null) {
      const row = object(link.confirmation);
      if (
        typeof row.token !== 'string' ||
        !/^[a-f0-9]{32}$/.test(row.token) ||
        confirmationTokens.has(row.token) ||
        typeof row.count !== 'number' ||
        !Number.isSafeInteger(row.count) ||
        row.count < 1
      ) {
        throw new CoreError(
          'Provide a unique original confirmation token and its accepted notice count.',
        );
      }
      confirmationTokens.add(row.token);
      const sentAt = time(row.sentAt);
      if (sentAt > now)
        throw new CoreError(
          'A confirmation timestamp cannot be in the future.',
        );
      confirmation = {
        token: row.token,
        sentAt,
        expires: nowOffset(sentAt, 7 * 86400000),
        count: row.count,
      };
    }

    if (link.keep !== undefined && typeof link.keep !== 'boolean')
      throw new CoreError('Choose whether the original keep link was issued.');
    if (link.inactiveAt != null && link.keep !== true)
      throw new CoreError(
        'An inactivity withdrawal must belong to an issued keep link.',
      );
    const inactiveAt = link.inactiveAt == null ? null : time(link.inactiveAt);
    if (inactiveAt && inactiveAt > now)
      throw new CoreError('A withdrawal timestamp cannot be in the future.');
    return {
      email,
      contactId: link.contactId,
      confirmation,
      keep: link.keep === true,
      inactiveAt,
    };
  });

  const values = JSON.stringify(data);
  const incoming = `WITH incoming AS (
    SELECT json_extract(value,'$.email') AS email,json_extract(value,'$.contactId') AS token,
      json_extract(value,'$.confirmation.token') AS confirm_token,json_extract(value,'$.confirmation.expires') AS expires,
      json_extract(value,'$.confirmation.sentAt') AS sent_at,json_extract(value,'$.confirmation.count') AS count,
      json_extract(value,'$.keep') AS keep,json_extract(value,'$.inactiveAt') AS inactive_at
    FROM json_each(?)
  )`;
  const owns = `EXISTS (SELECT 1 FROM unsubscribe_links u WHERE u.token=i.token AND u.email=m.email AND u.audience_id=m.audience_id)`;
  const [matched, unsubscribe, confirm, keep] = await db.batch<{ n: number }>([
    db
      .prepare(
        `${incoming} SELECT count(*) AS n FROM members m JOIN incoming i ON i.email=m.email WHERE m.audience_id=?`,
      )
      .bind(values, audience),
    db
      .prepare(
        `${incoming} INSERT OR IGNORE INTO unsubscribe_links(token,audience_id,email)
      SELECT i.token,m.audience_id,m.email FROM incoming i JOIN members m ON m.email=i.email WHERE m.audience_id=?`,
      )
      .bind(values, audience),
    db
      .prepare(
        `${incoming} UPDATE members AS m SET confirmation_token=i.confirm_token,confirmation_expires_at=i.expires,
      confirmation_count=max(confirmation_count,i.count),last_confirmation_at=max(coalesce(last_confirmation_at,''),i.sent_at),
      source=CASE WHEN source='signup_form' THEN 'signup-pending' ELSE source END,
      imported_pending=CASE WHEN source='signup_form' THEN 0 ELSE imported_pending END
      FROM incoming i WHERE m.email=i.email AND m.audience_id=? AND i.expires>? AND m.confirmation_token IS NULL
        AND ${eligiblePending('m')} AND ${owns}
        AND NOT EXISTS (SELECT 1 FROM members other WHERE other.confirmation_token=i.confirm_token)`,
      )
      .bind(values, audience, now),
    db
      .prepare(
        `${incoming} INSERT OR IGNORE INTO legacy_keep_links(token,audience_id,email,member_id,inactive_at)
      SELECT i.token,m.audience_id,m.email,m.id,i.inactive_at FROM incoming i JOIN members m ON m.email=i.email
      WHERE m.audience_id=? AND i.keep=1 AND ${owns} AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=m.email)
        AND (m.status='subscribed' OR (m.status='unsubscribed' AND m.withdrawn_at=i.inactive_at AND EXISTS (
          SELECT 1 FROM list_optouts o WHERE o.audience_id=m.audience_id AND o.email=m.email
            AND o.reason='import-withdrawal' AND o.created_at=i.inactive_at
        )))`,
      )
      .bind(values, audience),
  ]);
  return {
    matched: Number(matched.results[0].n),
    unsubscribeLinks: unsubscribe.meta.changes,
    confirmationLinks: confirm.meta.changes,
    keepLinks: keep.meta.changes,
  };
}

export async function keepLegacyMembership(
  db: D1Database,
  token: string,
  now: string,
) {
  const write = crypto.randomUUID();
  const [kept] = await db.batch([
    db
      .prepare(
        `UPDATE legacy_keep_links AS l SET kept_at=?,write_token=? WHERE l.token=? AND EXISTS (
      SELECT 1 FROM members m LEFT JOIN list_optouts o ON o.audience_id=m.audience_id AND o.email=m.email
      WHERE m.id=l.member_id AND m.audience_id=l.audience_id AND m.email=l.email
        AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=m.email)
        AND ((m.status='subscribed' AND o.email IS NULL) OR (m.status='unsubscribed' AND m.withdrawn_at=l.inactive_at
          AND o.reason='import-withdrawal' AND o.created_at=l.inactive_at))
    )`,
      )
      .bind(now, write, token),
    db
      .prepare(
        `UPDATE members AS m SET status='subscribed',withdrawn_at=NULL WHERE m.status='unsubscribed' AND EXISTS (
      SELECT 1 FROM legacy_keep_links l WHERE l.token=? AND l.write_token=? AND l.member_id=m.id AND l.inactive_at=m.withdrawn_at
    )`,
      )
      .bind(token, write),
    db
      .prepare(
        `DELETE FROM list_optouts AS o WHERE o.reason='import-withdrawal' AND EXISTS (
      SELECT 1 FROM legacy_keep_links l WHERE l.token=? AND l.write_token=?
        AND l.audience_id=o.audience_id AND l.email=o.email AND l.inactive_at=o.created_at
    )`,
      )
      .bind(token, write),
  ]);
  return Boolean(kept.meta.changes);
}
