import type { MemberState } from '../../shared/model';
import type { MemberRow } from './consent';
import { audienceExists, getNow } from './store';
import { CoreError, field, normalizeEmail, object, validEmail } from './values';

import {
  CsvParseError,
  csvChunkSize,
  csvRequestLimit,
  decodeCell,
  guessMapping,
  mappedStatus,
  mappingFields,
  parseCsv,
  safeSpreadsheet,
  statusFromFileName,
  type MappingField,
} from '../../shared/csv';

const states = ['subscribed', 'pending', 'unsubscribed', 'bounced'] as const;
interface Reject {
  row: number;
  reason: string;
}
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

function encodeCell(value: string) {
  const safe = safeSpreadsheet.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function normalizedDate(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  const timezoneFree =
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed);
  const value = Date.parse(
    timezoneFree ? trimmed.replace(' ', 'T') + 'Z' : trimmed,
  );
  return Number.isFinite(value) ? new Date(value).toISOString() : null;
}

export async function exportContacts(db: D1Database, audience: string) {
  await audienceExists(db, audience);
  const rows = await db
    .prepare('SELECT * FROM members WHERE audience_id = ? ORDER BY email,id')
    .bind(audience)
    .all<MemberRow>();
  const values = [
    [
      'email',
      'first_name',
      'last_name',
      'status',
      'consent_source',
      'consent_at',
      'consent_evidence',
      'withdrawn_at',
      'created_at',
    ],
  ];
  for (const row of rows.results)
    values.push([
      row.email,
      row.first_name,
      row.last_name,
      row.status,
      row.source,
      row.consent_at ?? '',
      row.evidence,
      row.withdrawn_at ?? '',
      row.created_at,
    ]);
  return (
    values.map((row) => row.map(encodeCell).join(',')).join('\r\n') + '\r\n'
  );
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
const actionable =
  "(COALESCE(c.suppressed,0) = 0 OR (c.contact_id IS NULL AND c.status IN ('bounced','unsubscribed')))";

export async function applyContacts(
  db: D1Database,
  audience: string,
  items: ImportedContact[],
  preview = false,
) {
  if (!items.length)
    return {
      added: 0,
      updated: 0,
      suppressed: 0,
      unchanged: 0,
      outcomes: [] as { email: string; outcome: string }[],
    };
  const now = await getNow(db);
  const payload = JSON.stringify(
    items.map((item) => ({
      ...item,
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      event: crypto.randomUUID(),
    })),
  );
  const bind = [payload, audience, audience];
  const revised = `(m.status != c.resolved OR (m.first_name = '' AND c.first_name != '')
    OR (m.last_name = '' AND c.last_name != '') OR (m.evidence = '' AND c.evidence != ''))`;
  const track = db
    .prepare(
      `${data} SELECT c.email, CASE WHEN NOT ${actionable} THEN 'suppressed'
      WHEN m.id IS NULL THEN 'added' WHEN ${revised} THEN 'updated' ELSE 'unchanged' END AS outcome
    FROM candidate c LEFT JOIN members m ON m.id = c.existing`,
    )
    .bind(...bind);
  const history = db
    .prepare(
      `${data} INSERT INTO consent_history(id,member_id,audience_id,email,action,source,evidence,created_at)
    SELECT c.event, COALESCE(c.existing,c.id), ?, c.email, 'imported-' || c.resolved,c.source,c.evidence,?
    FROM candidate c LEFT JOIN members m ON m.id = c.existing
    WHERE ${actionable} AND (m.id IS NULL OR ${revised})`,
    )
    .bind(...bind, audience, now);
  const update = db
    .prepare(
      `${data} UPDATE members AS m SET status = c.resolved,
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
    FROM candidate c WHERE m.id = c.existing AND ${actionable} AND ${revised}`,
    )
    .bind(...bind, now, now);
  const add = db
    .prepare(
      `${data} INSERT INTO members(id,audience_id,email,first_name,last_name,status,source,evidence,
      consent_at,withdrawn_at,unsubscribe_token,created_at,imported_pending)
    SELECT c.id,?,c.email,c.first_name,c.last_name,c.resolved,c.source,c.evidence,
      CASE WHEN c.resolved = 'subscribed' THEN COALESCE(c.consent_at,?) WHEN c.resolved IN ('bounced','unsubscribed') THEN c.consent_at END,
      CASE WHEN c.resolved IN ('bounced','unsubscribed') THEN COALESCE(c.withdrawn_at,c.suppressed_at,?) END,c.token,?,c.resolved='pending'
    FROM candidate c WHERE c.existing IS NULL AND ${actionable}`,
    )
    .bind(...bind, audience, now, now, now);
  const crmAssociation = db
    .prepare(
      `${data} INSERT INTO crm_associations(audience_id,email,contact_id,created_at)
    SELECT ?,c.email,c.contact_id,? FROM candidate c WHERE c.contact_id IS NOT NULL AND ${actionable}
    ON CONFLICT(audience_id,email) DO NOTHING`,
    )
    .bind(...bind, audience, now);
  const crmActivity = db
    .prepare(
      `${data} INSERT INTO crm_activity(id,audience_id,contact_id,action,created_at)
    SELECT c.event,?,c.contact_id,'imported',? FROM candidate c WHERE c.contact_id IS NOT NULL AND ${actionable}
      AND NOT EXISTS (SELECT 1 FROM crm_associations a WHERE a.audience_id = ? AND a.email = c.email)`,
    )
    .bind(...bind, audience, now, audience);
  const suppress = db
    .prepare(
      `${data} INSERT INTO list_optouts(audience_id,email,created_at,reason)
    SELECT ?,email,COALESCE(withdrawn_at,?), CASE WHEN status = 'bounced' THEN 'import-bounce' ELSE 'import-withdrawal' END
    FROM incoming WHERE status IN ('bounced','unsubscribed')
    ON CONFLICT(audience_id,email) DO UPDATE SET reason = excluded.reason
    WHERE excluded.reason = 'import-bounce' AND list_optouts.reason != 'import-bounce'`,
    )
    .bind(...bind, audience, now);
  const outcome = preview
    ? await track.all<{ email: string; outcome: string }>()
    : (
        await db.batch<{ email: string; outcome: string }>([
          track,
          history,
          update,
          add,
          crmActivity,
          crmAssociation,
          suppress,
        ])
      )[0];
  const counts = { added: 0, updated: 0, suppressed: 0, unchanged: 0 };
  for (const row of outcome.results)
    counts[row.outcome as keyof typeof counts] += 1;
  return { ...counts, outcomes: outcome.results };
}

export async function importCsv(
  db: D1Database,
  audience: string,
  input: Record<string, unknown>,
) {
  await audienceExists(db, audience);
  if (typeof input.csv !== 'string') throw new CoreError('Choose a CSV file.');
  if (input.csv.length > csvRequestLimit)
    throw new CoreError('This CSV submission is too large.', 413);
  let parsed: ReturnType<typeof parseCsv>;
  try {
    parsed = parseCsv(input.csv);
  } catch (error) {
    if (error instanceof CsvParseError) throw new CoreError(error.message);
    throw error;
  }
  const { headers, records } = parsed;
  const preview = input.preview === true;
  if (!preview && records.length > csvChunkSize)
    throw new CoreError('Import up to 500 records per request.', 413);
  if (preview && records.length > 5000)
    throw new CoreError('Preview up to 5,000 records at once.', 413);
  const mapping = guessMapping(headers);
  if (input.mapping != null) {
    for (const [key, header] of Object.entries(object(input.mapping))) {
      if (!mappingFields.includes(key as MappingField)) continue;
      if (header === '' || header == null) delete mapping[key as MappingField];
      else if (typeof header !== 'string' || !headers.includes(header))
        throw new CoreError('Map fields to a header in this file.');
      else mapping[key as MappingField] = header;
    }
  }
  if (!mapping.email && !preview)
    throw new CoreError('Map an email column before importing.');
  const statusMapping =
    input.statusMapping == null ? {} : object(input.statusMapping);
  const fileStatus =
    typeof input.status === 'string' ? mappedStatus(input.status) : undefined;
  if (input.status && !fileStatus)
    throw new CoreError('Choose a valid whole-file status.');
  const inferredStatus =
    input.status == null && typeof input.fileName === 'string'
      ? statusFromFileName(input.fileName)
      : undefined;
  const evidence = field(input.evidence, 2000);
  const rejected: Reject[] = [];
  const accepted = new Map<string, ImportedContact>();
  const rows: Record<string, string>[] = [];
  let invalid = 0;
  let skippedRows = 0;
  for (const [index, cells] of records.entries()) {
    const row = index + 2;
    const record = Object.fromEntries(
      headers.map((header, column) => [header, cells[column] ?? '']),
    );
    rows.push(record);
    const cell = (name: MappingField) =>
      mapping[name] ? decodeCell(record[mapping[name]!] ?? '') : '';
    if (!mapping.email) continue;
    const value = cell('status').trim();
    const mapped = Object.hasOwn(statusMapping, value)
      ? statusMapping[value]
      : undefined;
    const rowStatus =
      typeof mapped === 'string' && mapped.trim()
        ? (mappedStatus(mapped) ?? 'pending')
        : (mappedStatus(value) ?? (value ? 'pending' : 'subscribed'));
    // A filename may fill in a status, but a subscribed filename cannot erase
    // a withdrawal, bounce, skip, or unknown value recorded in the row itself.
    const statusChoice =
      fileStatus ??
      (inferredStatus === 'subscribed'
        ? rowStatus
        : (inferredStatus ?? rowStatus));
    if (statusChoice === 'skip') {
      rejected.push({ row, reason: 'Skipped by status mapping.' });
      skippedRows += 1;
      continue;
    }
    if (!validEmail(normalizeEmail(cell('email')))) {
      rejected.push({ row, reason: 'Missing or invalid email address.' });
      invalid += 1;
      continue;
    }
    const rowEvidence = field(cell('evidence'), 2000);
    const proof =
      rowEvidence.length >= 12
        ? rowEvidence
        : evidence.length >= 12
          ? evidence
          : rowEvidence || evidence;
    let status: MemberState = statusChoice;
    if (
      value &&
      !fileStatus &&
      (!inferredStatus || inferredStatus === 'subscribed') &&
      !mappedStatus(value) &&
      !(typeof mapped === 'string' && mappedStatus(mapped))
    ) {
      rejected.push({
        row,
        reason:
          'Unrecognized status. Interpreted as pending until its status is mapped.',
      });
    }
    if (status === 'subscribed' && proof.length < 12) {
      status = 'pending';
      rejected.push({
        row,
        reason:
          'Imported as pending because consent evidence is shorter than 12 characters.',
      });
    }
    const fullName = field(cell('fullName'), 280).split(/\s+/);
    const firstWord = fullName.shift() ?? '';
    const firstName = field(cell('firstName'), 140) || firstWord;
    const lastName = field(cell('lastName'), 140) || fullName.join(' ');
    const email = normalizeEmail(cell('email'));
    const item: ImportedContact = {
      row,
      email,
      firstName,
      lastName,
      status,
      consentAt: normalizedDate(cell('consentAt')),
      withdrawnAt: normalizedDate(cell('withdrawnAt')),
      evidence: proof,
      source: field(cell('source'), 120) || 'csv',
    };
    const prior = accepted.get(email);
    if (prior) {
      skippedRows += 1;
      if (states.indexOf(item.status) > states.indexOf(prior.status)) {
        rejected.push({
          row: prior.row,
          reason: 'Duplicate address. A more restrictive state was retained.',
        });
        accepted.set(email, item);
      } else {
        rejected.push({
          row,
          reason:
            'Duplicate address. The more restrictive or first state was retained.',
        });
      }
    } else {
      accepted.set(email, item);
    }
  }

  const contacts = [...accepted.values()];
  const summary = { added: 0, updated: 0, suppressed: 0, unchanged: 0 };
  for (let offset = 0; offset < contacts.length; offset += csvChunkSize) {
    const result = await applyContacts(
      db,
      audience,
      contacts.slice(offset, offset + csvChunkSize),
      preview,
    );
    for (const key of ['added', 'updated', 'suppressed', 'unchanged'] as const)
      summary[key] += result[key];
    for (const item of result.outcomes) {
      if (item.outcome === 'suppressed')
        rejected.push({
          row: accepted.get(item.email)!.row,
          reason: 'Previously withdrawn or suppressed.',
        });
    }
  }
  return {
    headers,
    mapping,
    rows,
    ...summary,
    skipped: skippedRows + summary.suppressed + summary.unchanged,
    invalid,
    rejected: rejected.sort((a, b) => a.row - b.row),
    total: records.length,
  };
}
