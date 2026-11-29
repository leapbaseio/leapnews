import type { MemberState } from '../../shared/model';
import type { MemberRow } from './consent';
import { audienceExists, getNow } from './store';
import { CoreError, field, normalizeEmail, object, validEmail } from './values';

const states = ['subscribed', 'pending', 'unsubscribed', 'bounced'] as const;
const aliases: Record<MappingField, string[]> = {
  email: ['email','email_address','mail','e_mail','e_mail_address'],
  firstName: ['first_name','firstname','given_name','first'],
  lastName: ['last_name','lastname','family_name','surname','last'],
  fullName: ['name','full_name','fullname','contact_name'],
  status: ['status','state','subscriber_status','consent_status','membership_status'],
  consentAt: ['consent_at','opt_in_date','optin_date','opt_in_at','subscribed_at','consent_time'],
  evidence: ['evidence','consent_evidence','proof','consent_proof','opt_in_evidence','optin_evidence'],
  source: ['source','consent_source','signup_source'],
  withdrawnAt: ['withdrawn_at','withdrawal_time','unsubscribe_date','unsubscribed_at','bounced_at','opt_out_date'],
};

type MappingField = 'email' | 'firstName' | 'lastName' | 'fullName' | 'status' | 'consentAt' | 'evidence' | 'source' | 'withdrawnAt';
type ContactMapping = Partial<Record<MappingField, string>>;
interface Reject { row: number; reason: string; }
export interface ImportedContact {
  email: string;
  firstName: string;
  lastName: string;
  status: MemberState;
  source: string;
  evidence: string;
  consentAt: string | null;
  withdrawnAt: string | null;
  row: number;
  contactId?: string;
}

function parseRows(raw: string, separator: string): string[][] {
  const rows: string[][] = [];
  let values: string[] = [];
  let value = '';
  let quoted = false;
  let closed = false;
  let started = false;
  const pushCell = () => {
    values.push(value);
    value = '';
    closed = false;
    started = false;
  };
  const pushRow = () => {
    pushCell();
    if (values.some(entry => entry.trim())) rows.push(values);
    values = [];
  };
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (quoted) {
      if (char === '"' && raw[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        value += char;
      }
      continue;
    }
    if (char === separator) {
      pushCell();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && raw[index + 1] === '\n') index += 1;
      pushRow();
    } else if (char === '"' && !started) {
      quoted = true;
      started = true;
    } else if (closed) {
      if (char !== ' ' && char !== '\t') throw new CoreError('A CSV quote must end at a separator or line ending.');
    } else {
      started = true;
      value += char;
    }
  }
  if (quoted) throw new CoreError('A CSV field has an unclosed quote.');
  if (started || closed || values.length) pushRow();
  return rows;
}

export function parseCsv(input: string): { headers: string[]; records: string[][] } {
  const raw = input.replace(/^\uFEFF/, '');
  let separator = ',';
  const counts = new Map([ [',', 0], [';', 0], ['\t', 0] ]);
  let quoted = false;
  for (let index = 0; index < raw.length; index += 1) {
    const c = raw[index];
    if (c === '"') {
      if (quoted && raw[index + 1] === '"') index += 1;
      else quoted = !quoted;
    }
    if (quoted) continue;
    if (c === '\r' || c === '\n') {
      if (index === 0 || !raw.slice(0, index).trim()) continue;
      break;
    }
    if (counts.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  for (const [item, count] of counts) {
    if (count > (counts.get(separator) ?? 0)) separator = item;
  }
  const [head = [], ...records] = parseRows(raw, separator);
  const headers = head.map(item => item.trim());
  if (!headers.length) throw new CoreError('The CSV has no header row.');
  if (headers.some((item, index) => !item || headers.indexOf(item) !== index)) {
    throw new CoreError('Every CSV column needs its own header.');
  }
  return { headers, records };
}

const safeSpreadsheet = /^(?:'+)?(?:[\t\r\n]|\s*[=+\-@])/;
function encodeCell(value: string) {
  const safe = safeSpreadsheet.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function decodeCell(value: string) {
  return value.startsWith("'") && safeSpreadsheet.test(value.slice(1)) ? value.slice(1) : value;
}

function guessMapping(headers: string[]): ContactMapping {
  const key = (header: string) => header.toLowerCase().trim().replace(/[^a-z\d]+/g, '_');
  const result: ContactMapping = {};
  for (const name of Object.keys(aliases) as MappingField[]) {
    const header = headers.find(item => aliases[name].includes(key(item)));
    if (header) result[name] = header;
  }
  return result;
}

function mappedStatus(value: string): MemberState | undefined {
  const key = value.trim().toLowerCase().replaceAll('_', '-');
  if (key === 'confirmed' || key === 'active' || key === 'opted-in') return 'subscribed';
  if (key === 'unconfirmed' || key === 'new') return 'pending';
  if (key === 'withdrawn' || key === 'opted-out' || key === 'unsubscribe') return 'unsubscribed';
  if (key === 'hard-bounce' || key === 'bounce' || key === 'complaint') return 'bounced';
  return states.includes(key as MemberState) ? key as MemberState : undefined;
}

function normalizedDate(candidate: string): string | null {
  if (!candidate) return null;
  const value = Date.parse(candidate);
  return Number.isFinite(value) ? new Date(value).toISOString() : null;
}

export async function exportContacts(db: D1Database, audience: string) {
  await audienceExists(db, audience);
  const rows = await db.prepare('SELECT * FROM members WHERE audience_id = ? ORDER BY email,id').bind(audience).all<MemberRow>();
  const values = [['email','first_name','last_name','status','consent_source','consent_at','consent_evidence','withdrawn_at','created_at']];
  for (const row of rows.results) values.push([row.email, row.first_name, row.last_name, row.status, row.source,
    row.consent_at ?? '', row.evidence, row.withdrawn_at ?? '', row.created_at]);
  return values.map(row => row.map(encodeCell).join(',')).join('\r\n') + '\r\n';
}

const data = `WITH incoming AS (
    SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.email') AS email,
      json_extract(value,'$.firstName') AS first_name, json_extract(value,'$.lastName') AS last_name,
      json_extract(value,'$.status') AS status, json_extract(value,'$.source') AS source,
      json_extract(value,'$.evidence') AS evidence, json_extract(value,'$.consentAt') AS consent_at,
      json_extract(value,'$.withdrawnAt') AS withdrawn_at, json_extract(value,'$.token') AS token,
      json_extract(value,'$.contactId') AS contact_id, json_extract(value,'$.event') AS event
    FROM json_each(?)
  ), candidate AS (
    SELECT i.*, m.id AS existing, CASE WHEN s.reason = 'complaint' THEN 'unsubscribed' WHEN s.email IS NOT NULL THEN 'bounced'
      WHEN i.status = 'bounced' OR m.status = 'bounced' OR o.reason = 'import-bounce' THEN 'bounced'
      WHEN o.email IS NOT NULL OR i.status = 'unsubscribed' OR m.status = 'unsubscribed' THEN 'unsubscribed'
      WHEN m.status = 'subscribed' THEN 'subscribed' ELSE i.status END AS resolved,
      (s.email IS NOT NULL OR o.email IS NOT NULL OR m.status IN ('bounced','unsubscribed')) AS suppressed,
      COALESCE(s.created_at,o.created_at) AS suppressed_at
    FROM incoming i LEFT JOIN members m ON m.email = i.email AND m.audience_id = ?
    LEFT JOIN suppressions s ON s.email = i.email LEFT JOIN list_optouts o ON o.email = i.email AND o.audience_id = ?
  )`;
const actionable = "(COALESCE(c.suppressed,0) = 0 OR (c.contact_id IS NULL AND c.status IN ('bounced','unsubscribed')))";

export async function applyContacts(db: D1Database, audience: string, items: ImportedContact[], preview = false) {
  if (!items.length) return { added: 0, updated: 0, suppressed: 0, unchanged: 0, outcomes: [] as { email: string; outcome: string }[] };
  const now = await getNow(db);
  const payload = JSON.stringify(items.map(item => ({ ...item, id: crypto.randomUUID(), token: crypto.randomUUID(), event: crypto.randomUUID() })));
  const bind = [payload, audience, audience];
  const revised = `(m.status != c.resolved OR (m.first_name = '' AND c.first_name != '')
    OR (m.last_name = '' AND c.last_name != '') OR (m.evidence = '' AND c.evidence != ''))`;
  const track = db.prepare(`${data} SELECT c.email, CASE WHEN NOT ${actionable} THEN 'suppressed'
      WHEN m.id IS NULL THEN 'added' WHEN ${revised} THEN 'updated' ELSE 'unchanged' END AS outcome
    FROM candidate c LEFT JOIN members m ON m.id = c.existing`).bind(...bind);
  const history = db.prepare(`${data} INSERT INTO consent_history(id,member_id,audience_id,email,action,source,evidence,created_at)
    SELECT c.event, COALESCE(c.existing,c.id), ?, c.email, 'imported-' || c.resolved,c.source,c.evidence,?
    FROM candidate c LEFT JOIN members m ON m.id = c.existing
    WHERE ${actionable} AND (m.id IS NULL OR ${revised})`).bind(...bind, audience, now);
  const update = db.prepare(`${data} UPDATE members AS m SET status = c.resolved,
    first_name = CASE WHEN m.first_name = '' THEN c.first_name ELSE m.first_name END,
    last_name = CASE WHEN m.last_name = '' THEN c.last_name ELSE m.last_name END,
    evidence = CASE WHEN m.status = 'pending' AND c.resolved = 'subscribed' AND m.consent_at IS NULL THEN c.evidence
      WHEN m.evidence = '' THEN c.evidence ELSE m.evidence END,
    source = CASE WHEN m.consent_at IS NULL AND m.status != c.resolved THEN c.source ELSE m.source END,
    consent_at = COALESCE(m.consent_at, CASE WHEN c.resolved = 'subscribed' THEN COALESCE(c.consent_at,?)
      WHEN c.resolved IN ('bounced','unsubscribed') THEN c.consent_at END),
    withdrawn_at = COALESCE(m.withdrawn_at, CASE WHEN c.resolved IN ('bounced','unsubscribed') THEN COALESCE(c.withdrawn_at,c.suppressed_at,?) END),
    confirmation_token = CASE WHEN c.resolved = 'pending' THEN m.confirmation_token END,
    confirmation_expires_at = CASE WHEN c.resolved = 'pending' THEN m.confirmation_expires_at END
    FROM candidate c WHERE m.id = c.existing AND ${actionable} AND ${revised}`).bind(...bind, now, now);
  const add = db.prepare(`${data} INSERT INTO members(id,audience_id,email,first_name,last_name,status,source,evidence,
      consent_at,withdrawn_at,unsubscribe_token,created_at)
    SELECT c.id,?,c.email,c.first_name,c.last_name,c.resolved,c.source,c.evidence,
      CASE WHEN c.resolved = 'subscribed' THEN COALESCE(c.consent_at,?) WHEN c.resolved IN ('bounced','unsubscribed') THEN c.consent_at END,
      CASE WHEN c.resolved IN ('bounced','unsubscribed') THEN COALESCE(c.withdrawn_at,c.suppressed_at,?) END,c.token,?
    FROM candidate c WHERE c.existing IS NULL AND ${actionable}`).bind(...bind, audience, now, now, now);
  const crmAssociation = db.prepare(`${data} INSERT INTO crm_associations(audience_id,email,contact_id,created_at)
    SELECT ?,c.email,c.contact_id,? FROM candidate c WHERE c.contact_id IS NOT NULL AND ${actionable}
    ON CONFLICT(audience_id,email) DO NOTHING`).bind(...bind, audience, now);
  const crmActivity = db.prepare(`${data} INSERT INTO crm_activity(id,audience_id,contact_id,action,created_at)
    SELECT c.event,?,c.contact_id,'imported',? FROM candidate c WHERE c.contact_id IS NOT NULL AND ${actionable}
      AND NOT EXISTS (SELECT 1 FROM crm_associations a WHERE a.audience_id = ? AND a.email = c.email)`).bind(...bind, audience, now, audience);
  const suppress = db.prepare(`${data} INSERT INTO list_optouts(audience_id,email,created_at,reason)
    SELECT ?,email,COALESCE(withdrawn_at,?), CASE WHEN status = 'bounced' THEN 'import-bounce' ELSE 'import-withdrawal' END
    FROM incoming WHERE status IN ('bounced','unsubscribed')
    ON CONFLICT(audience_id,email) DO UPDATE SET reason = excluded.reason
    WHERE excluded.reason = 'import-bounce' AND list_optouts.reason != 'import-bounce'`)
    .bind(...bind, audience, now);
  const outcome = preview ? await track.all<{ email: string; outcome: string }>()
    : (await db.batch<{ email: string; outcome: string }>([track, history, update, add, crmActivity, crmAssociation, suppress]))[0];
  const counts = { added: 0, updated: 0, suppressed: 0, unchanged: 0 };
  for (const row of outcome.results) counts[row.outcome as keyof typeof counts] += 1;
  return { ...counts, outcomes: outcome.results };
}

export async function importCsv(db: D1Database, audience: string, input: Record<string, unknown>) {
  await audienceExists(db, audience);
  if (typeof input.csv !== 'string') throw new CoreError('Choose a CSV file.');
  if (input.csv.length > 2_000_000) throw new CoreError('This CSV submission is too large.', 413);
  const { headers, records } = parseCsv(input.csv);
  const preview = input.preview === true;
  if (!preview && records.length > 500) throw new CoreError('Import up to 500 records per request.', 413);
  if (preview && records.length > 5000) throw new CoreError('Preview up to 5,000 records at once.', 413);
  const mapping = guessMapping(headers);
  if (input.mapping != null) {
    for (const [key, header] of Object.entries(object(input.mapping))) {
      if (!Object.hasOwn(aliases, key)) continue;
      if (header === '' || header == null) delete mapping[key as MappingField];
      else if (typeof header !== 'string' || !headers.includes(header)) throw new CoreError('Map fields to a header in this file.');
      else mapping[key as MappingField] = header;
    }
  }
  if (!mapping.email && !preview) throw new CoreError('Map an email column before importing.');
  const statusMapping = input.statusMapping == null ? {} : object(input.statusMapping);
  const defaultStatus = typeof input.status === 'string' ? mappedStatus(input.status) : undefined;
  if (input.status && !defaultStatus) throw new CoreError('Choose a valid whole-file status.');
  const evidence = field(input.evidence, 2000);
  const rejected: Reject[] = [];
  const accepted = new Map<string, ImportedContact>();
  const rows: Record<string, string>[] = [];
  let invalid = 0;
  let skippedRows = 0;
  for (const [index, cells] of records.entries()) {
    const row = index + 2;
    const record = Object.fromEntries(headers.map((header, column) => [header, cells[column] ?? '']));
    rows.push(record);
    const cell = (name: MappingField) => mapping[name] ? decodeCell(record[mapping[name]!] ?? '') : '';
    if (!mapping.email) continue;
    if (!validEmail(normalizeEmail(cell('email')))) {
      rejected.push({ row, reason: 'Missing or invalid email address.' });
      invalid += 1;
      continue;
    }
    const value = cell('status').trim();
    const mapped = Object.hasOwn(statusMapping, value) ? statusMapping[value] : value;
    if (mapped === 'skip') {
      rejected.push({ row, reason: 'Skipped by status mapping.' });
      skippedRows += 1;
      continue;
    }
    const rowEvidence = field(cell('evidence'), 2000);
    const proof = rowEvidence || evidence;
    let status = defaultStatus ?? (typeof mapped === 'string' ? mappedStatus(mapped) : undefined) ?? 'pending';
    if (status === 'subscribed' && proof.length < 12) {
      status = 'pending';
      rejected.push({ row, reason: 'Imported as pending because consent evidence is shorter than 12 characters.' });
    }
    const fullName = field(cell('fullName'), 280).split(/\s+/);
    const firstWord = fullName.shift() ?? '';
    const firstName = field(cell('firstName'), 140) || firstWord;
    const lastName = field(cell('lastName'), 140) || fullName.join(' ');
    const email = normalizeEmail(cell('email'));
    const item: ImportedContact = { row, email, firstName, lastName, status,
      consentAt: normalizedDate(cell('consentAt')), withdrawnAt: normalizedDate(cell('withdrawnAt')),
      evidence: proof, source: field(cell('source'), 120) || 'csv' };
    const prior = accepted.get(email);
    if (prior) {
      skippedRows += 1;
      if (states.indexOf(item.status) > states.indexOf(prior.status)) {
        rejected.push({ row: prior.row, reason: 'Duplicate address. A more restrictive state was retained.' });
        accepted.set(email, item);
      } else {
        rejected.push({ row, reason: 'Duplicate address. The more restrictive or first state was retained.' });
      }
    } else {
      accepted.set(email, item);
    }
  }

  const contacts = [...accepted.values()];
  const summary = { added: 0, updated: 0, suppressed: 0, unchanged: 0 };
  for (let offset = 0; offset < contacts.length; offset += 500) {
    const result = await applyContacts(db, audience, contacts.slice(offset, offset + 500), preview);
    for (const key of ['added','updated','suppressed','unchanged'] as const) summary[key] += result[key];
    for (const item of result.outcomes) {
      if (item.outcome === 'suppressed') rejected.push({ row: accepted.get(item.email)!.row, reason: 'Previously withdrawn or suppressed.' });
    }
  }
  return { headers, mapping, rows, ...summary, skipped: skippedRows + summary.suppressed + summary.unchanged,
    invalid, rejected: rejected.sort((a,b) => a.row - b.row), total: records.length };
}
