import { liveMail } from '../provider/resend';
import { dispatchNotice } from '../provider/confirmations';
import type { Audience, Member, MemberState } from '../../shared/model';
import { escapeHtml, safeUrl } from './render';
import { audienceExists, firstAudience, getNow, getSettings, senderReadiness } from './store';
import { CoreError, field, normalizeEmail, nowOffset, validEmail } from './values';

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
  AND (${alias}.source = 'signup-pending' OR NOT EXISTS
    (SELECT 1 FROM list_optouts o WHERE o.audience_id = ${alias}.audience_id AND o.email = ${alias}.email))`;

function asMember(row: MemberRow) {
  return {
    id: row.id, audienceId: row.audience_id, email: row.email,
    firstName: row.first_name, lastName: row.last_name, status: row.status,
    source: row.source, evidence: row.evidence, createdAt: row.created_at,
    confirmationCount: row.confirmation_count, lastConfirmationAt: row.last_confirmation_at,
    confirmationError: row.confirmation_error, confirmationDue: row.confirmation_due ?? null,
    consentAt: row.consent_at, withdrawnAt: row.withdrawn_at, optedOutAt: row.withdrawn_at,
  } satisfies Member & Record<string, unknown>;
}

function asAudience(row: AudienceRow) {
  return { id: row.id, name: row.name, subscribed: row.subscribed, total: row.total, pending: row.pending,
    firstDue: row.first_due, reminderDue: row.reminder_due } satisfies Audience & Record<string, unknown>;
}

function operatorDue() {
  return `m.confirmation_count < 3 AND (m.last_confirmation_at IS NULL OR m.last_confirmation_at <= ?)`;
}

export async function listAudiences(db: D1Database) {
  const yesterday = nowOffset(await getNow(db), -86400000);
  const { results } = await db.prepare(`SELECT a.id, a.name, count(m.id) AS total,
    count(CASE WHEN m.status = 'subscribed' THEN 1 END) AS subscribed,
    count(CASE WHEN m.status = 'pending' THEN 1 END) AS pending,
    count(CASE WHEN ${eligiblePending('m')} AND m.confirmation_count = 0 THEN 1 END) AS first_due,
    count(CASE WHEN ${eligiblePending('m')} AND m.confirmation_count > 0 AND ${operatorDue()} THEN 1 END) AS reminder_due
    FROM audiences a LEFT JOIN members m ON m.audience_id = a.id GROUP BY a.id ORDER BY a.rowid`).bind(yesterday).all<AudienceRow>();
  return results.map(asAudience);
}

export async function createAudience(db: D1Database, value: unknown) {
  const name = field(value, 120);
  if (!name) throw new CoreError('Enter an audience name.');
  const id = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO audiences(id,name,created_at)
    VALUES(?,?,(SELECT now FROM pilot_clock WHERE id = 1)) ON CONFLICT(name) DO NOTHING`).bind(id, name).run();
  if (!result.meta.changes) throw new CoreError('An audience already uses that name.', 409);
  return asAudience({ id, name, subscribed: 0, total: 0, pending: 0, first_due: 0, reminder_due: 0 });
}

export async function listMembers(db: D1Database, audience: string, query: Record<string, string | undefined>) {
  await audienceExists(db, audience);
  const filters = ['m.audience_id = ?'];
  const bind: (number | string)[] = [audience];
  if (query.q?.trim()) {
    filters.push("instr(lower(m.email || ' ' || m.first_name || ' ' || m.last_name), lower(?)) > 0");
    bind.push(query.q.trim().slice(0, 140));
  }
  if (query.status && query.status !== 'all') {
    const status = query.status === 'confirmed' ? 'subscribed' : query.status;
    if (!['pending', 'subscribed', 'unsubscribed', 'bounced'].includes(status)) throw new CoreError('Unknown contact status.');
    filters.push('m.status = ?');
    bind.push(status);
  }
  const numeric = (input: string | undefined, fallback: number, min: number, max: number) => {
    const value = Number(input);
    return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
  };
  const limit = numeric(query.limit ?? query.pageSize, 200, 1, 500);
  const page = numeric(query.page, 1, 1, 10000);
  const offset = numeric(query.offset, (page - 1) * limit, 0, 5000000);
  const where = filters.join(' AND ');
  const yesterday = nowOffset(await getNow(db), -86400000);
  const [rows, count] = await db.batch<MemberRow>([
    db.prepare(`SELECT m.*, CASE WHEN ${eligiblePending('m')} AND ${operatorDue()}
      THEN CASE WHEN m.confirmation_count = 0 THEN 'first' ELSE 'reminder' END END AS confirmation_due
      FROM members m WHERE ${where} ORDER BY m.email, m.id LIMIT ? OFFSET ?`).bind(yesterday, ...bind, limit, offset),
    db.prepare(`SELECT count(*) AS total FROM members m WHERE ${where}`).bind(...bind),
  ]);
  return { members: rows.results.map(asMember), total: (count.results[0] as unknown as { total: number }).total };
}

export async function createMember(db: D1Database, audience: string, input: Record<string, unknown>) {
  await audienceExists(db, audience);
  const email = normalizeEmail(input.email);
  if (!validEmail(email)) throw new CoreError('Enter a valid email address.');
  const id = crypto.randomUUID();
  const evidence = field(input.evidence, 2000);
  if (input.status != null && !['pending','subscribed','confirmed'].includes(String(input.status))) {
    throw new CoreError('A manually added contact may be pending or subscribed.');
  }
  if ((input.status === 'subscribed' || input.status === 'confirmed') && evidence.length < 12) {
    throw new CoreError('Provide at least 12 characters of existing consent evidence.');
  }
  const documented = input.status !== 'pending' && evidence.length >= 12 ? 1 : 0;
  const [created] = await db.batch<MemberRow>([
    db.prepare(`INSERT INTO members(id,audience_id,email,first_name,last_name,status,source,evidence,
        unsubscribe_token,created_at,withdrawn_at,consent_at)
      SELECT ?,?,?,?,?,CASE WHEN s.reason = 'complaint' THEN 'unsubscribed'
        WHEN s.email IS NOT NULL OR o.reason = 'import-bounce' THEN 'bounced'
        WHEN o.email IS NOT NULL THEN 'unsubscribed' WHEN ? THEN 'subscribed' ELSE 'pending' END,
        'manual',?,?,pilot_clock.now,COALESCE(s.created_at,o.created_at),
        CASE WHEN ? AND s.email IS NULL AND o.email IS NULL THEN pilot_clock.now END
      FROM pilot_clock LEFT JOIN suppressions s ON s.email = ?
      LEFT JOIN list_optouts o ON o.email = ? AND o.audience_id = ?
      WHERE pilot_clock.id = 1 ON CONFLICT(audience_id,email) DO NOTHING RETURNING *`)
      .bind(id, audience, email, field(input.firstName, 140), field(input.lastName, 140), documented, evidence, token(),
        documented, email, email, audience),
    db.prepare(`INSERT INTO consent_history(id,member_id,audience_id,email,action,source,evidence,created_at)
      SELECT ?,id,audience_id,email,'documented',source,evidence,consent_at FROM members WHERE id = ? AND status = 'subscribed'`)
      .bind(crypto.randomUUID(), id),
  ]);
  const row = created.results[0];
  if (!row) throw new CoreError('This address already has a membership in the audience.', 409);
  return asMember({ ...row, confirmation_due: row.status === 'pending' ? 'first' : null });
}

export async function removeMember(db: D1Database, audience: string, member: string) {
  const results = await db.batch([
    db.prepare(`INSERT INTO consent_history(id,member_id,audience_id,email,action,source,created_at)
      SELECT ?,members.id,members.audience_id,members.email,'removed','operator',pilot_clock.now FROM members CROSS JOIN pilot_clock
      WHERE members.id = ? AND audience_id = ? AND pilot_clock.id = 1`).bind(crypto.randomUUID(), member, audience),
    db.prepare('DELETE FROM members WHERE audience_id = ? AND id = ?').bind(audience, member),
  ]);
  if (!results[1].meta.changes) throw new CoreError('This contact could not be found in the audience.', 404);
}

function token(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), part => part.toString(16).padStart(2, '0')).join('');
}

async function confirmationFault(db: D1Database, email: string, sender: string) {
  const exists = await db.prepare("SELECT name FROM sqlite_master WHERE name = 'delivery_faults' AND type = 'table'").first();
  if (!exists) return '';
  const fault = await db.prepare(`SELECT email,mode FROM delivery_faults WHERE mode = 'account' OR email = ? OR email = ?
    ORDER BY mode = 'account' DESC, email = ? DESC LIMIT 1`).bind(email, sender, email).first<{ email: string; mode: string }>();
  if (!fault) return '';
  if (fault.mode === 'reject-once' || fault.mode === 'throttle-once') {
    const consumed = await db.prepare('DELETE FROM delivery_faults WHERE email = ? AND mode = ?').bind(fault.email, fault.mode).run();
    if (!consumed.meta.changes) return '';
  }
  if (fault.mode === 'account') return 'The simulated provider refused the account. Check the provider fault in the Lab.';
  if (fault.mode === 'reject' || fault.mode === 'reject-once') return 'The simulated provider rejected the recipient. Review the Lab fault before trying again.';
  if (fault.mode === 'throttle-once') return 'The simulated provider throttled this notice. Try again.';
  return '';
}

async function sendConfirmation(db: D1Database, member: Pick<MemberRow,'id'|'email'>, origin: string, operator: boolean, now: string, settings: Awaited<ReturnType<typeof getSettings>>) {
  const readiness = senderReadiness(settings);
  const error = readiness.status !== 'ready' ? readiness.detail : liveMail() ? '' : await confirmationFault(db, member.email, readiness.sender.email);
  if (error || readiness.status !== 'ready') {
    await db.prepare(`UPDATE members AS m SET confirmation_error = ? WHERE id = ? AND ${eligiblePending('m')}`).bind(error, member.id).run();
    return false;
  }
  const value = token();
  const id = crypto.randomUUID();
  const action = new URL(`/confirm/${value}`, origin).toString();
  const key = `confirmation:${member.id}:${value}`;
  const title = `Confirm your email for ${settings.publication.replace(/[\r\n]+/g, ' ')}`;
  const html = `<p>Confirm that you want to receive ${escapeHtml(settings.publication)}.</p><p><a href="${escapeHtml(action)}">Confirm subscription</a></p><p>This link expires in seven days.</p>`;
  const optout = await db.prepare('SELECT unsubscribe_token FROM members WHERE id=?').bind(member.id).first<string>('unsubscribe_token');
  if (!optout) return false;
  const live = Boolean(liveMail());
  const headers = JSON.stringify({ 'List-Unsubscribe': '<' + new URL('/unsubscribe/' + encodeURIComponent(optout),origin).href + '>',
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', From: `${readiness.sender.name} <${readiness.sender.email}>`, To: member.email, Subject: title });
  const limit = operator ? operatorDue() : '(m.last_confirmation_at IS NULL OR m.last_confirmation_at <= ?)';
  const cooldown = nowOffset(now, operator ? -86400000 : -600000);
  const [intent] = await db.batch([
    db.prepare(`INSERT INTO mailbox(id,kind,recipient,subject,html,headers,created_at,sender,receipt,message_key,result,notice_member,notice_token,provider_due_at)
      SELECT ?,'confirmation',m.email,?,?,?,?,?,?,?,?,m.id,?,? FROM members m WHERE m.id = ?
      AND ${eligiblePending('m')} AND ${limit}`)
      .bind(id, title, html, headers, now, readiness.sender.email, live ? null : `local-${id}`, key, live ? 'queued' : 'accepted', value, live ? now : null, member.id, cooldown),
    db.prepare(`UPDATE members SET confirmation_token = ?, confirmation_expires_at = ?,
      last_confirmation_at = ?, confirmation_count = confirmation_count + 1, confirmation_error = NULL
      WHERE id = ? AND EXISTS (SELECT 1 FROM mailbox WHERE id = ?)`)
      .bind(value, nowOffset(now, 7 * 86400000), now, member.id, id),
  ]);
  return live && intent.meta.changes ? dispatchNotice(db, id, now) : !!intent.meta.changes;
}

export async function sendReminders(db: D1Database, audience: string, origin: string, memberId?: string) {
  await audienceExists(db, audience);
  const now = await getNow(db);
  const settings = await getSettings(db);
  const where = memberId ? ' AND m.id = ?' : '';
  const rows = await db.prepare(`SELECT m.id,m.email FROM members m WHERE audience_id = ?
    AND ${eligiblePending('m')} AND ${operatorDue()}${where}
    ORDER BY m.last_confirmation_at, m.created_at, m.id LIMIT 500`)
    .bind(audience, nowOffset(now, -86400000), ...(memberId ? [memberId] : [])).all<Pick<MemberRow,'id'|'email'>>();
  let sent = 0;
  for (const member of rows.results) {
    if (await sendConfirmation(db, member, origin, true, now, settings)) sent += 1;
  }
  return { sent, failed: rows.results.length - sent, due: rows.results.length };
}

export function signupAudienceId(input: Record<string, unknown>) {
  const ids = [input.audienceId, input.audience_id].flatMap(value => {
    if (value == null || value === '') return [];
    if (typeof value !== 'string' || !value.trim() || value.length > 128) throw new CoreError('Choose a valid signup audience.');
    return [value.trim()];
  });
  if (ids.length === 2 && ids[0] !== ids[1]) throw new CoreError('The signup lists do not match.');
  return ids[0];
}

export async function signup(db: D1Database, input: Record<string, unknown>, origin: string, network: string) {
  if (input.website || input.company) return;
  const email = normalizeEmail(input.email);
  if (!validEmail(email)) throw new CoreError('Enter a valid email address.');
  const audience = signupAudienceId(input) ?? await firstAudience(db);
  await audienceExists(db, audience);
  const now = await getNow(db);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`signup-network:${network.slice(0, 128)}`));
  const client = Array.from(new Uint8Array(digest), part => part.toString(16).padStart(2, '0')).join('');
  const cutoff = nowOffset(now, -3600000);
  const [, counter] = await db.batch([
    db.prepare('DELETE FROM signup_limits WHERE created_at <= ?').bind(cutoff),
    db.prepare(`INSERT INTO signup_limits(id,network,created_at)
      SELECT ?,?,? WHERE (SELECT count(*) FROM signup_limits WHERE network = ? AND created_at > ?) < 10`)
      .bind(crypto.randomUUID(), client, now, client, cutoff),
  ]);
  if (!counter.meta.changes) throw new CoreError('Please try signing up again in an hour.', 429);
  const result = await db.prepare(`INSERT INTO members(id,audience_id,email,first_name,last_name,status,source,unsubscribe_token,created_at)
    SELECT ?,?,?,?,?,'pending','signup-pending',?,? WHERE NOT EXISTS (SELECT 1 FROM suppressions WHERE email = ?)
      AND NOT EXISTS (SELECT 1 FROM list_optouts WHERE audience_id = ? AND email = ? AND reason = 'import-bounce')
    ON CONFLICT(audience_id,email) DO UPDATE SET
      first_name = CASE WHEN excluded.first_name = '' THEN members.first_name ELSE excluded.first_name END,
      last_name = CASE WHEN excluded.last_name = '' THEN members.last_name ELSE excluded.last_name END,
      source = 'signup-pending',status = 'pending',
      confirmation_count = CASE WHEN members.status = 'unsubscribed' THEN 0 ELSE members.confirmation_count END,
      last_confirmation_at = CASE WHEN members.status = 'unsubscribed' THEN NULL ELSE members.last_confirmation_at END
    WHERE members.status IN ('pending','unsubscribed') RETURNING id,email`)
    .bind(crypto.randomUUID(), audience, email, field(input.firstName, 140) || field(input.first_name, 140),
      field(input.lastName, 140) || field(input.last_name, 140), token(), now, email, audience, email)
    .first<Pick<MemberRow,'id'|'email'>>();
  if (result) await sendConfirmation(db, result, origin, false, now, await getSettings(db));
}

const confirmationIdentity = `m.confirmation_token = ? AND m.confirmation_expires_at > ? AND ${eligiblePending('m')}`;

export async function canConfirm(db: D1Database, value: string) {
  return !!await db.prepare(`SELECT m.id FROM members m WHERE ${confirmationIdentity}`).bind(value, await getNow(db)).first();
}

export async function confirm(db: D1Database, value: string) {
  const now = await getNow(db);
  const eventId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const source = "CASE WHEN m.source = 'signup-pending' THEN 'signup' ELSE 'operator-confirmation' END";
  const evidence = 'Reader confirmed through a single-use email link.';
  const results = await db.batch([
    db.prepare(`INSERT INTO consent_history(id,member_id,audience_id,email,action,source,evidence,created_at)
      SELECT ?,m.id,m.audience_id,m.email,'confirmed',${source},?,? FROM members m WHERE ${confirmationIdentity}`)
      .bind(auditId, evidence, now, value, now),
    db.prepare(`UPDATE members SET status = 'subscribed', source = e.source, consent_at = e.created_at, withdrawn_at = NULL,
      evidence = e.evidence, confirmation_error = NULL, confirmation_token = NULL, confirmation_expires_at = NULL
      FROM consent_history e WHERE e.id = ? AND members.id = e.member_id`).bind(auditId),
    db.prepare(`DELETE FROM list_optouts WHERE (audience_id,email) IN
      (SELECT audience_id,email FROM consent_history WHERE id = ? AND source = 'signup')`).bind(auditId),
    db.prepare(`INSERT INTO consent_events(id,member_id,audience_id,source,created_at)
      SELECT ?,member_id,audience_id,source,created_at FROM consent_history WHERE id = ?`).bind(eventId, auditId),
  ]);
  return !!results[0].meta.changes;
}

export async function unsubscribeIdentity(db: D1Database, value: string) {
  return db.prepare('SELECT audience_id,email FROM unsubscribe_links WHERE token = ?').bind(value)
    .first<{ audience_id: string; email: string }>();
}

export async function unsubscribe(db: D1Database, value: string) {
  const identity = await unsubscribeIdentity(db, value);
  if (!identity) return false;
  const { audience_id: audience, email } = identity;
  const now = await getNow(db);
  await db.batch([
    db.prepare(`INSERT INTO consent_history(id,member_id,audience_id,email,action,source,created_at)
      SELECT ?,m.id,?,?,'withdrawn','unsubscribe',? FROM pilot_clock
      LEFT JOIN members m ON m.email = ? AND m.audience_id = ? WHERE pilot_clock.id = 1 AND NOT EXISTS
        (SELECT 1 FROM list_optouts WHERE audience_id = ? AND email = ? AND reason = 'unsubscribe')`)
      .bind(crypto.randomUUID(), audience, email, now, email, audience, audience, email),
    db.prepare(`INSERT INTO crm_activity(id,audience_id,contact_id,action,created_at)
      SELECT ?,a.audience_id,a.contact_id,'withdrawn',? FROM crm_associations a
      WHERE a.audience_id = ? AND a.email = ? AND NOT EXISTS
        (SELECT 1 FROM list_optouts WHERE audience_id = ? AND email = ? AND reason = 'unsubscribe')`)
      .bind(crypto.randomUUID(), now, audience, email, audience, email),
    db.prepare(`INSERT INTO list_optouts(audience_id,email,created_at,reason) VALUES(?,?,?,'unsubscribe')
      ON CONFLICT(audience_id,email) DO UPDATE SET created_at = excluded.created_at, reason = excluded.reason
      WHERE list_optouts.reason NOT IN ('unsubscribe','import-bounce')`).bind(audience, email, now),
    db.prepare(`UPDATE members SET status = CASE WHEN status = 'bounced' THEN 'bounced' ELSE 'unsubscribed' END,
      withdrawn_at = CASE WHEN status = 'unsubscribed' THEN COALESCE(withdrawn_at,?) ELSE ? END,
      confirmation_token = NULL, confirmation_expires_at = NULL, confirmation_error = NULL
      WHERE audience_id = ? AND email = ?`).bind(now, now, audience, email),
  ]);
  return true;
}

export const subscriptionPagePolicy = "default-src 'none'; img-src http: https:; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'";

export async function publicPage(db: D1Database, title: string, body: string) {
  const settings = await getSettings(db);
  const publication = escapeHtml(settings.publication);
  const logo = safeUrl(settings.logo, undefined, true);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} · ${publication}</title>
<link rel="stylesheet" href="/brand/base.css"><link rel="stylesheet" href="/brand/subscription.css"></head>
<body><main><header>${logo ? `<img src="${escapeHtml(logo)}" alt="${publication}">` : `<strong>${publication}</strong>`}</header><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}
