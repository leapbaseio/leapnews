import { publicPath } from '../workspace';
import { formatPublicationSender, liveMail } from '../provider/resend';
import { dispatchNotice } from '../provider/confirmations';
import { webhookSigningSecret } from '../provider/tracking';
import type { Audience, Member, MemberState } from '../../shared/model';
import { escapeHtml, safeUrl } from './render';
import {
  audienceExists,
  firstAudience,
  getNow,
  getSettings,
  readNow,
  senderReadiness,
} from './store';
import {
  CoreError,
  field,
  normalizeEmail,
  nowOffset,
  validEmail,
} from './values';

export interface MemberRow {
  id: string;
  audience_id: string;
  email: string;
  first_name: string;
  last_name: string;
  status: MemberState;
  source: string;
  evidence: string;
  created_at: string;
  consent_at: string | null;
  withdrawn_at: string | null;
  confirmation_count: number;
  last_confirmation_at: string | null;
  confirmation_error: string | null;
  confirmation_due?: 'first' | 'reminder' | null;
}

interface AudienceRow {
  id: string;
  name: string;
  subscribed: number;
  total: number;
  pending: number;
  first_due: number;
  reminder_due: number;
}

export const eligiblePending = (alias: string) => `${alias}.status = 'pending'
  AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email = ${alias}.email)
  AND ((${alias}.source='signup-pending' AND ${alias}.imported_pending=0) OR NOT EXISTS
    (SELECT 1 FROM list_optouts o WHERE o.audience_id = ${alias}.audience_id AND o.email = ${alias}.email))`;

function asMember(row: MemberRow) {
  return {
    id: row.id,
    audienceId: row.audience_id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    status: row.status,
    source: row.source,
    evidence: row.evidence,
    createdAt: row.created_at,
    confirmationCount: row.confirmation_count,
    lastConfirmationAt: row.last_confirmation_at,
    confirmationError: row.confirmation_error,
    confirmationDue: row.confirmation_due ?? null,
    consentAt: row.consent_at,
    withdrawnAt: row.withdrawn_at,
    optedOutAt: row.withdrawn_at,
  } satisfies Member & Record<string, unknown>;
}

function asAudience(row: AudienceRow) {
  return {
    id: row.id,
    name: row.name,
    subscribed: row.subscribed,
    total: row.total,
    pending: row.pending,
    firstDue: row.first_due,
    reminderDue: row.reminder_due,
  } satisfies Audience & Record<string, unknown>;
}

const noOutstandingNotice = `NOT EXISTS (SELECT 1 FROM mailbox b
  WHERE b.kind='confirmation' AND b.notice_member=m.id AND b.notice_token=m.confirmation_token
    AND b.result IN ('queued','pending-response'))`;
const operatorDue = `m.confirmation_count < 3 AND (m.last_confirmation_at IS NULL OR m.last_confirmation_at <= ?)
  AND ${noOutstandingNotice}`;

export async function listAudiences(db: D1Database) {
  const yesterday = nowOffset(await readNow(db), -86400000);
  const { results } = await db
    .prepare(
      `SELECT a.id, a.name, count(m.id) AS total,
    count(CASE WHEN m.status = 'subscribed' THEN 1 END) AS subscribed,
    count(CASE WHEN m.status = 'pending' THEN 1 END) AS pending,
    count(CASE WHEN ${eligiblePending('m')} AND m.confirmation_count = 0 AND ${noOutstandingNotice} THEN 1 END) AS first_due,
    count(CASE WHEN ${eligiblePending('m')} AND m.confirmation_count > 0 AND ${operatorDue} THEN 1 END) AS reminder_due
    FROM audiences a LEFT JOIN members m ON m.audience_id = a.id GROUP BY a.id ORDER BY a.rowid`,
    )
    .bind(yesterday)
    .all<AudienceRow>();
  return results.map(asAudience);
}

export async function createAudience(db: D1Database, value: unknown) {
  const name = field(value, 120);
  if (!name) throw new CoreError('Enter an audience name.');
  const id = crypto.randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO audiences(id,name,created_at)
    VALUES(?,?,(SELECT now FROM pilot_clock WHERE id = 1)) ON CONFLICT(name) DO NOTHING`,
    )
    .bind(id, name)
    .run();
  if (!result.meta.changes)
    throw new CoreError('An audience already uses that name.', 409);
  return asAudience({
    id,
    name,
    subscribed: 0,
    total: 0,
    pending: 0,
    first_due: 0,
    reminder_due: 0,
  });
}

export async function listMembers(
  db: D1Database,
  audience: string,
  query: Record<string, string | undefined>,
) {
  await audienceExists(db, audience);
  const filters = ['m.audience_id = ?'];
  const bind: (number | string)[] = [audience];
  if (query.q?.trim()) {
    filters.push(
      "instr(lower(m.email || ' ' || m.first_name || ' ' || m.last_name), lower(?)) > 0",
    );
    bind.push(query.q.trim().slice(0, 140));
  }
  if (query.status && query.status !== 'all') {
    const status = query.status === 'confirmed' ? 'subscribed' : query.status;
    if (!['pending', 'subscribed', 'unsubscribed', 'bounced'].includes(status))
      throw new CoreError('Unknown contact status.');
    filters.push('m.status = ?');
    bind.push(status);
  }
  const numeric = (
    input: string | undefined,
    fallback: number,
    min: number,
    max: number,
  ) => {
    const value = Number(input);
    return Number.isInteger(value)
      ? Math.max(min, Math.min(max, value))
      : fallback;
  };
  const limit = numeric(query.limit ?? query.pageSize, 200, 1, 500);
  const page = numeric(query.page, 1, 1, 10000);
  const offset = numeric(query.offset, (page - 1) * limit, 0, 5000000);
  const where = filters.join(' AND ');
  const yesterday = nowOffset(await readNow(db), -86400000);
  const [rows, count] = await db.batch<MemberRow>([
    db
      .prepare(
        `SELECT m.*, CASE WHEN ${eligiblePending('m')} AND ${operatorDue}
      THEN CASE WHEN m.confirmation_count = 0 THEN 'first' ELSE 'reminder' END END AS confirmation_due
      FROM members m WHERE ${where} ORDER BY m.email, m.id LIMIT ? OFFSET ?`,
      )
      .bind(yesterday, ...bind, limit, offset),
    db
      .prepare(`SELECT count(*) AS total FROM members m WHERE ${where}`)
      .bind(...bind),
  ]);
  return {
    members: rows.results.map(asMember),
    total: (count.results[0] as unknown as { total: number }).total,
  };
}

export async function createMember(
  db: D1Database,
  audience: string,
  input: Record<string, unknown>,
) {
  await audienceExists(db, audience);
  const email = normalizeEmail(input.email);
  if (!validEmail(email)) throw new CoreError('Enter a valid email address.');
  const id = crypto.randomUUID();
  const evidence = field(input.evidence, 2000);
  if (
    input.status != null &&
    !['pending', 'subscribed', 'confirmed'].includes(String(input.status))
  ) {
    throw new CoreError(
      'A manually added contact may be pending or subscribed.',
    );
  }
  if (
    (input.status === 'subscribed' || input.status === 'confirmed') &&
    evidence.length < 12
  ) {
    throw new CoreError(
      'Provide at least 12 characters of existing consent evidence.',
    );
  }
  const documented =
    input.status !== 'pending' && evidence.length >= 12 ? 1 : 0;
  const [created] = await db.batch<MemberRow>([
    db
      .prepare(
        `INSERT INTO members(id,audience_id,email,first_name,last_name,status,source,evidence,
        unsubscribe_token,created_at,withdrawn_at,consent_at)
      SELECT ?,?,?,?,?,CASE WHEN s.reason = 'complaint' THEN 'unsubscribed'
        WHEN s.email IS NOT NULL OR o.reason = 'import-bounce' THEN 'bounced'
        WHEN o.email IS NOT NULL THEN 'unsubscribed' WHEN ? THEN 'subscribed' ELSE 'pending' END,
        'manual',?,?,pilot_clock.now,COALESCE(s.created_at,o.created_at),
        CASE WHEN ? AND s.email IS NULL AND o.email IS NULL THEN pilot_clock.now END
      FROM pilot_clock LEFT JOIN suppressions s ON s.email = ?
      LEFT JOIN list_optouts o ON o.email = ? AND o.audience_id = ?
      WHERE pilot_clock.id = 1 ON CONFLICT(audience_id,email) DO NOTHING RETURNING *`,
      )
      .bind(
        id,
        audience,
        email,
        field(input.firstName, 140),
        field(input.lastName, 140),
        documented,
        evidence,
        token(),
        documented,
        email,
        email,
        audience,
      ),
    db
      .prepare(
        `INSERT INTO consent_history(id,member_id,audience_id,email,action,source,evidence,created_at)
      SELECT ?,id,audience_id,email,'documented',source,evidence,consent_at FROM members WHERE id = ? AND status = 'subscribed'`,
      )
      .bind(crypto.randomUUID(), id),
  ]);
  const row = created.results[0];
  if (!row)
    throw new CoreError(
      'This address already has a membership in the audience.',
      409,
    );
  return asMember({
    ...row,
    confirmation_due: row.status === 'pending' ? 'first' : null,
  });
}

export async function removeMember(
  db: D1Database,
  audience: string,
  member: string,
) {
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO consent_history(id,member_id,audience_id,email,action,source,created_at)
      SELECT ?,members.id,members.audience_id,members.email,'removed','operator',pilot_clock.now FROM members CROSS JOIN pilot_clock
      WHERE members.id = ? AND audience_id = ? AND pilot_clock.id = 1`,
      )
      .bind(crypto.randomUUID(), member, audience),
    db
      .prepare('DELETE FROM members WHERE audience_id = ? AND id = ?')
      .bind(audience, member),
  ]);
  if (!results[1].meta.changes)
    throw new CoreError(
      'This contact could not be found in the audience.',
      404,
    );
}

function token(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (part) =>
    part.toString(16).padStart(2, '0'),
  ).join('');
}

async function confirmationFault(
  db: D1Database,
  email: string,
  sender: string,
) {
  const exists = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE name = 'delivery_faults' AND type = 'table'",
    )
    .first();
  if (!exists) return '';
  const fault = await db
    .prepare(
      `SELECT email,mode FROM delivery_faults WHERE mode = 'account' OR email = ? OR email = ?
    ORDER BY mode = 'account' DESC, email = ? DESC LIMIT 1`,
    )
    .bind(email, sender, email)
    .first<{ email: string; mode: string }>();
  if (!fault) return '';
  if (fault.mode === 'reject-once' || fault.mode === 'throttle-once') {
    const consumed = await db
      .prepare('DELETE FROM delivery_faults WHERE email = ? AND mode = ?')
      .bind(fault.email, fault.mode)
      .run();
    if (!consumed.meta.changes) return '';
  }
  if (fault.mode === 'account')
    return 'The simulated provider refused the account. Check the provider fault in the Lab.';
  if (fault.mode === 'reject' || fault.mode === 'reject-once')
    return 'The simulated provider rejected the recipient. Review the Lab fault before trying again.';
  if (fault.mode === 'throttle-once')
    return 'The simulated provider throttled this notice. Try again.';
  return '';
}

type PendingMember = {
  id: string;
  email: string;
  unsubscribe_token: string;
  confirmation_token: string | null;
  confirmation_expires_at: string | null;
};
const pendingFields =
  'id,email,unsubscribe_token,confirmation_token,confirmation_expires_at';

async function sendConfirmations(
  db: D1Database,
  members: PendingMember[],
  origin: string,
  operator: boolean,
  now: string,
) {
  const totals = { sent: 0, failed: 0, queued: 0, due: members.length };
  if (!members.length) return totals;
  const settings = await getSettings(db);
  const readiness = senderReadiness(settings);
  const live = liveMail();
  const setupError =
    live && !live.RESEND_API_KEY
      ? 'Configure the Resend API key before sending confirmations.'
      : live && !(await webhookSigningSecret(db))
        ? 'Configure the Resend webhook under Settings before sending confirmations.'
        : null;
  if (readiness.status !== 'ready' || setupError) {
    await db
      .prepare(
        `UPDATE members AS m SET confirmation_error=? WHERE id IN (SELECT value FROM json_each(?))
      AND ${eligiblePending('m')}`,
      )
      .bind(
        setupError || readiness.detail,
        JSON.stringify(members.map((m) => m.id)),
      )
      .run();
    return { ...totals, failed: members.length };
  }
  const { sender } = readiness;
  const title = `Confirm your email for ${settings.publication.replace(/[\r\n]+/g, ' ')}`;
  const notices = [];
  for (const member of members) {
    const error = live
      ? ''
      : await confirmationFault(db, member.email, sender.email);
    if (error) {
      await db
        .prepare(
          `UPDATE members AS m SET confirmation_error=? WHERE id=? AND ${eligiblePending('m')}`,
        )
        .bind(error, member.id)
        .run();
      continue;
    }
    const value =
      member.confirmation_token &&
      member.confirmation_expires_at &&
      member.confirmation_expires_at > now
        ? member.confirmation_token
        : token();
    const id = crypto.randomUUID();
    const action = new URL(publicPath('/confirm/' + value), origin).toString();
    const html = `<p>Confirm that you want to receive ${escapeHtml(settings.publication)}.</p><p><a href="${escapeHtml(action)}">Confirm subscription</a></p><p>This link expires seven days after a notice is sent.</p>`;
    const headers = JSON.stringify({
      'List-Unsubscribe':
        '<' +
        new URL(
          publicPath(
            '/unsubscribe/' + encodeURIComponent(member.unsubscribe_token),
          ),
          origin,
        ).href +
        '>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      From: formatPublicationSender(sender.name, sender.email),
      To: member.email,
      Subject: title,
    });
    notices.push({
      id,
      member: member.id,
      value,
      previous: member.confirmation_token,
      expires: member.confirmation_expires_at,
      html,
      headers,
    });
  }
  if (!notices.length) return { ...totals, failed: members.length };
  const limit = operator
    ? operatorDue
    : `(m.last_confirmation_at IS NULL OR m.last_confirmation_at<=?)
    AND ${noOutstandingNotice} AND NOT EXISTS (SELECT 1 FROM mailbox b
      WHERE b.kind='confirmation' AND b.notice_member=m.id AND b.notice_token=m.confirmation_token AND b.created_at>?)`;
  const cooldown = nowOffset(now, operator ? -86400000 : -600000);
  const input = JSON.stringify(notices);
  const [intent] = await db.batch<{ id: string }>([
    db
      .prepare(
        `INSERT INTO mailbox(id,kind,recipient,subject,html,headers,created_at,sender,receipt,message_key,result,notice_member,notice_token,provider_due_at)
      SELECT json_extract(n.value,'$.id'),'confirmation',m.email,?,json_extract(n.value,'$.html'),json_extract(n.value,'$.headers'),
        ?,?,CASE WHEN ?=0 THEN 'local-'||json_extract(n.value,'$.id') END,'confirmation:'||json_extract(n.value,'$.id'),
        ?,m.id,json_extract(n.value,'$.value'),?
      FROM json_each(?) n JOIN members m ON m.id=json_extract(n.value,'$.member')
      WHERE m.confirmation_token IS json_extract(n.value,'$.previous') AND m.confirmation_expires_at IS json_extract(n.value,'$.expires')
        AND ${eligiblePending('m')} AND ${limit}
      RETURNING id`,
      )
      .bind(
        title,
        now,
        sender.email,
        Number(!!live),
        live ? 'queued' : 'accepted',
        live ? now : null,
        input,
        cooldown,
        ...(operator ? [] : [cooldown]),
      ),
    db
      .prepare(
        `UPDATE members SET confirmation_token=b.notice_token,
      confirmation_expires_at=CASE WHEN b.result='accepted' OR confirmation_token IS NOT b.notice_token THEN ? ELSE confirmation_expires_at END,
      last_confirmation_at=CASE WHEN b.result='accepted' THEN b.created_at ELSE last_confirmation_at END,
      confirmation_count=confirmation_count+(b.result='accepted'),confirmation_error=NULL
      FROM mailbox b WHERE b.notice_member=members.id
        AND b.id IN (SELECT json_extract(value,'$.id') FROM json_each(?))`,
      )
      .bind(nowOffset(now, 7 * 86400000), input),
  ]);
  const inserted = intent.results.length;
  if (live && inserted === 1 && members.length === 1) {
    const result = await dispatchNotice(db, intent.results[0].id, now);
    totals.sent = Number(result === 'accepted');
    totals.queued = Number(result === 'queued');
  } else if (live) {
    totals.queued = inserted;
  } else {
    totals.sent = inserted;
  }
  totals.failed = totals.due - totals.sent - totals.queued;
  return totals;
}

export async function sendReminders(
  db: D1Database,
  audience: string,
  origin: string,
  memberId?: string,
) {
  await audienceExists(db, audience);
  const now = await getNow(db);
  const where = memberId ? ' AND m.id = ?' : '';
  const rows = await db
    .prepare(
      `SELECT ${pendingFields} FROM members m WHERE audience_id = ?
    AND ${eligiblePending('m')} AND ${operatorDue}${where}
    ORDER BY m.last_confirmation_at, m.created_at, m.id LIMIT 500`,
    )
    .bind(audience, nowOffset(now, -86400000), ...(memberId ? [memberId] : []))
    .all<PendingMember>();
  return sendConfirmations(db, rows.results, origin, true, now);
}

export function signupAudienceId(input: Record<string, unknown>) {
  const ids = [input.audienceId, input.audience_id].flatMap((value) => {
    if (value == null || value === '') return [];
    if (typeof value !== 'string' || !value.trim() || value.length > 128)
      throw new CoreError('Choose a valid signup audience.');
    return [value.trim()];
  });
  if (ids.length === 2 && ids[0] !== ids[1])
    throw new CoreError('The signup lists do not match.');
  return ids[0];
}

export async function signup(
  db: D1Database,
  input: Record<string, unknown>,
  origin: string,
  network: string,
) {
  if (input.website || input.company) return;
  const email = normalizeEmail(input.email);
  if (!validEmail(email)) throw new CoreError('Enter a valid email address.');
  const audience = signupAudienceId(input) ?? (await firstAudience(db));
  await audienceExists(db, audience);
  const now = await getNow(db);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`signup-network:${network.slice(0, 128)}`),
  );
  const client = Array.from(new Uint8Array(digest), (part) =>
    part.toString(16).padStart(2, '0'),
  ).join('');
  const cutoff = nowOffset(now, -3600000);
  const [, counter] = await db.batch([
    db.prepare('DELETE FROM signup_limits WHERE created_at <= ?').bind(cutoff),
    db
      .prepare(
        `INSERT INTO signup_limits(id,network,created_at)
      SELECT ?,?,? WHERE (SELECT count(*) FROM signup_limits WHERE network = ? AND created_at > ?) < 10`,
      )
      .bind(crypto.randomUUID(), client, now, client, cutoff),
  ]);
  if (!counter.meta.changes)
    throw new CoreError('Please try signing up again in an hour.', 429);
  const result = await db
    .prepare(
      `INSERT INTO members(id,audience_id,email,first_name,last_name,status,source,unsubscribe_token,created_at)
    SELECT ?,?,?,?,?,'pending','signup-pending',?,? WHERE NOT EXISTS (SELECT 1 FROM suppressions WHERE email = ?)
      AND NOT EXISTS (SELECT 1 FROM list_optouts WHERE audience_id = ? AND email = ? AND reason = 'import-bounce')
    ON CONFLICT(audience_id,email) DO UPDATE SET
      first_name = CASE WHEN excluded.first_name = '' THEN members.first_name ELSE excluded.first_name END,
      last_name = CASE WHEN excluded.last_name = '' THEN members.last_name ELSE excluded.last_name END,
      source = 'signup-pending',status = 'pending',imported_pending=0,
      confirmation_count = CASE WHEN members.status = 'unsubscribed' THEN 0 ELSE members.confirmation_count END,
      last_confirmation_at = CASE WHEN members.status = 'unsubscribed' THEN NULL ELSE members.last_confirmation_at END
    WHERE members.status IN ('pending','unsubscribed') RETURNING ${pendingFields}`,
    )
    .bind(
      crypto.randomUUID(),
      audience,
      email,
      field(input.firstName, 140) || field(input.first_name, 140),
      field(input.lastName, 140) || field(input.last_name, 140),
      token(),
      now,
      email,
      audience,
      email,
    )
    .first<PendingMember>();
  if (result) await sendConfirmations(db, [result], origin, false, now);
}

const confirmationIdentity = `m.confirmation_token = ? AND m.confirmation_expires_at > ? AND ${eligiblePending('m')}`;

export async function canConfirm(db: D1Database, value: string) {
  return !!(await db
    .prepare(`SELECT m.id FROM members m WHERE ${confirmationIdentity}`)
    .bind(value, await readNow(db))
    .first());
}

export async function confirm(db: D1Database, value: string) {
  const now = await getNow(db);
  const eventId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const source =
    "CASE WHEN m.imported_pending=1 THEN m.source WHEN m.source='signup-pending' THEN 'signup' ELSE 'operator-confirmation' END";
  const evidence = 'Reader confirmed through a single-use email link.';
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO consent_history(id,member_id,audience_id,email,action,source,evidence,created_at)
      SELECT ?,m.id,m.audience_id,m.email,'confirmed',${source},?,? FROM members m WHERE ${confirmationIdentity}`,
      )
      .bind(auditId, evidence, now, value, now),
    db
      .prepare(
        `UPDATE members SET status = 'subscribed', source = e.source, consent_at = e.created_at, withdrawn_at = NULL,
      evidence = e.evidence, confirmation_error = NULL, confirmation_token = NULL, confirmation_expires_at = NULL
      FROM consent_history e WHERE e.id = ? AND members.id = e.member_id`,
      )
      .bind(auditId),
    db
      .prepare(
        `DELETE FROM list_optouts WHERE (audience_id,email) IN
      (SELECT h.audience_id,h.email FROM consent_history h JOIN members m ON m.id=h.member_id
        WHERE h.id=? AND h.source='signup' AND m.imported_pending=0)`,
      )
      .bind(auditId),
    db
      .prepare(
        `INSERT INTO consent_events(id,member_id,audience_id,source,created_at)
      SELECT ?,h.member_id,h.audience_id,CASE WHEN m.imported_pending=1 THEN 'import-confirmation' ELSE h.source END,h.created_at
      FROM consent_history h JOIN members m ON m.id=h.member_id WHERE h.id=?`,
      )
      .bind(eventId, auditId),
  ]);
  return !!results[0].meta.changes;
}

export async function unsubscribeIdentity(db: D1Database, value: string) {
  return db
    .prepare('SELECT audience_id,email FROM unsubscribe_links WHERE token = ?')
    .bind(value)
    .first<{ audience_id: string; email: string }>();
}

export async function unsubscribe(db: D1Database, value: string) {
  const identity = await unsubscribeIdentity(db, value);
  if (!identity) return false;
  const { audience_id: audience, email } = identity;
  const now = await getNow(db);
  await db.batch([
    db
      .prepare(
        `INSERT INTO consent_history(id,member_id,audience_id,email,action,source,created_at)
      SELECT ?,m.id,?,?,'withdrawn','unsubscribe',? FROM pilot_clock
      LEFT JOIN members m ON m.email = ? AND m.audience_id = ? WHERE pilot_clock.id = 1 AND NOT EXISTS
        (SELECT 1 FROM list_optouts WHERE audience_id = ? AND email = ? AND reason = 'unsubscribe')`,
      )
      .bind(
        crypto.randomUUID(),
        audience,
        email,
        now,
        email,
        audience,
        audience,
        email,
      ),
    db
      .prepare(
        `INSERT INTO crm_activity(id,audience_id,contact_id,action,created_at)
      SELECT ?,a.audience_id,a.contact_id,'withdrawn',? FROM crm_associations a
      WHERE a.audience_id = ? AND a.email = ? AND NOT EXISTS
        (SELECT 1 FROM list_optouts WHERE audience_id = ? AND email = ? AND reason = 'unsubscribe')`,
      )
      .bind(crypto.randomUUID(), now, audience, email, audience, email),
    db
      .prepare(
        `INSERT INTO list_optouts(audience_id,email,created_at,reason) VALUES(?,?,?,'unsubscribe')
      ON CONFLICT(audience_id,email) DO UPDATE SET created_at = excluded.created_at, reason = excluded.reason
      WHERE list_optouts.reason NOT IN ('unsubscribe','import-bounce')`,
      )
      .bind(audience, email, now),
    db
      .prepare(
        `UPDATE members SET status = CASE WHEN status = 'bounced' THEN 'bounced' ELSE 'unsubscribed' END,
      withdrawn_at = CASE WHEN status = 'unsubscribed' THEN COALESCE(withdrawn_at,?) ELSE ? END,
      confirmation_token = NULL, confirmation_expires_at = NULL, confirmation_error = NULL
      WHERE audience_id = ? AND email = ?`,
      )
      .bind(now, now, audience, email),
  ]);
  return true;
}

export const subscriptionPagePolicy =
  "default-src 'none'; img-src http: https:; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'";

export async function publicPage(db: D1Database, title: string, body: string) {
  const settings = await getSettings(db);
  const publication = escapeHtml(settings.publication);
  const logo = safeUrl(settings.logo, undefined, true);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} · ${publication}</title>
<link rel="stylesheet" href="/brand/base.css"><link rel="stylesheet" href="/brand/subscription.css"></head>
<body><main><header>${logo ? `<img src="${escapeHtml(logo)}" alt="${publication}">` : `<strong>${publication}</strong>`}</header><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}
