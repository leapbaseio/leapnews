import type { MemberState } from './model';

export type MappingField =
  | 'email'
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'status'
  | 'consentAt'
  | 'evidence'
  | 'source'
  | 'withdrawnAt';
export type ContactMapping = Partial<Record<MappingField, string>>;
export type CsvStatus = MemberState | 'skip';

const aliases: Record<MappingField, string[]> = {
  email: [
    'email',
    'emailaddress',
    'subscriberemail',
    'email1',
    'mail',
    'emailadres',
    'eposta',
  ],
  firstName: ['firstname', 'fname', 'givenname', 'first', 'voornaam', 'nome'],
  lastName: [
    'lastname',
    'lname',
    'surname',
    'familyname',
    'last',
    'achternaam',
    'cognome',
  ],
  fullName: [
    'name',
    'fullname',
    'displayname',
    'subscribername',
    'contactname',
  ],
  status: [
    'status',
    'subscribertype',
    'subscriptionstatus',
    'subscribedtoemails',
    'state',
    'emailstatus',
    'subscribed',
    'subscriberstatus',
    'consentstatus',
    'membershipstatus',
  ],
  consentAt: [
    'consentat',
    'confirmtime',
    'optintime',
    'subscriptiondate',
    'subscribedat',
    'subscribeddate',
    'optedinat',
    'optindate',
    'optinat',
    'consenttime',
    'createdat',
    'createddate',
    'createddateandtime',
    'creationdate',
    'dateadded',
    'created',
    'signupdate',
  ],
  evidence: [
    'consentevidence',
    'evidence',
    'proof',
    'consentproof',
    'optinevidence',
  ],
  source: ['source', 'consentsource', 'signupsource'],
  withdrawnAt: [
    'withdrawnat',
    'withdrawaltime',
    'unsubscribedate',
    'unsubscribedat',
    'bouncedat',
    'optoutdate',
  ],
};
export const mappingFields = Object.keys(aliases) as MappingField[];
const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

export function guessMapping(headers: string[]): ContactMapping {
  const result: ContactMapping = {};
  const used = new Set<string>();
  const keys = headers.map(key);
  for (const name of mappingFields) {
    for (const alias of aliases[name]) {
      const index = keys.findIndex(
        (value, index) => value === alias && !used.has(headers[index]),
      );
      if (index === -1) continue;
      result[name] = headers[index];
      used.add(headers[index]);
      break;
    }
  }
  if (!result.email) {
    const index = keys.findIndex(
      (value, index) => value.includes('email') && !used.has(headers[index]),
    );
    if (index !== -1) result.email = headers[index];
  }
  return result;
}

const statusAliases: [CsvStatus, string[]][] = [
  [
    'bounced',
    [
      'bounced',
      'cleaned',
      'undeliverable',
      'complained',
      'complaint',
      'blocked',
      'spam',
      'hardbounce',
      'bounce',
      'invalid',
    ],
  ],
  [
    'unsubscribed',
    [
      'unsubscribed',
      'inactive',
      'cancelled',
      'canceled',
      'churned',
      'optedout',
      'optout',
      'removed',
      'false',
      'no',
      '0',
      'withdrawn',
      'unsubscribe',
    ],
  ],
  ['skip', ['skip', 'nonsubscribed', 'transactional', 'archived', 'deleted']],
  [
    'pending',
    [
      'pending',
      'unconfirmed',
      'unactivated',
      'needsapproval',
      'validating',
      'paused',
      'new',
    ],
  ],
  [
    'subscribed',
    [
      'subscribed',
      'active',
      'confirmed',
      'regular',
      'premium',
      'paid',
      'free',
      'comp',
      'gifted',
      'gift',
      'trialed',
      'founding',
      'cold',
      'churning',
      'pastdue',
      'unpaid',
      'true',
      'yes',
      '1',
      'optedin',
    ],
  ],
];

export function mappedStatus(value: string): CsvStatus | undefined {
  const normalized = key(value);
  return statusAliases.find(([, list]) => list.includes(normalized))?.[0];
}

export function statusFromFileName(value: string): CsvStatus | undefined {
  const normalized = key(value);
  if (normalized.includes('unsubscribed')) return 'unsubscribed';
  if (normalized.includes('cleaned')) return 'bounced';
  if (normalized.includes('nonsubscribed')) return 'skip';
  if (normalized.includes('subscribed')) return 'subscribed';
}

export function decodeCell(value: string) {
  return value.startsWith("'") && safeSpreadsheet.test(value.slice(1))
    ? value.slice(1)
    : value;
}

export const safeSpreadsheet = /^(?:'+)?(?:[\t\r\n]|\s*[=+\-@])/;
export class CsvParseError extends Error {}
export const csvChunkSize = 500;
export const csvRequestLimit = 2_000_000;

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
    if (values.some((entry) => entry.trim())) rows.push(values);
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
      if (char !== ' ' && char !== '\t')
        throw new CsvParseError(
          'A CSV quote must end at a separator or line ending.',
        );
    } else {
      started = true;
      value += char;
    }
  }
  if (quoted) throw new CsvParseError('A CSV field has an unclosed quote.');
  if (started || closed || values.length) pushRow();
  return rows;
}

export function parseCsv(input: string): {
  headers: string[];
  records: string[][];
} {
  const raw = input.replace(/^\uFEFF/, '');
  let separator = ',';
  const counts = new Map([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ]);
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
  const headers = head.map((item) => item.trim());
  if (!headers.length) throw new CsvParseError('The CSV has no header row.');
  if (headers.some((item, index) => !item || headers.indexOf(item) !== index)) {
    throw new CsvParseError('Every CSV column needs its own header.');
  }
  return { headers, records };
}
