import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import type { Issue, Settings, Flow, FlowStep } from '../../shared/model';

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
export const DEDUP_WINDOW = DAY;
export const RETRY_LIMIT = 3;
export const GRACE_DAYS = 10;
export const uid = () => crypto.randomUUID();
export const addTime = (at: string, milliseconds: number) =>
  new Date(Date.parse(at) + milliseconds).toISOString();

export class DeliveryError extends HTTPException {
  constructor(status: 400 | 404 | 409 | 422 | 503, message: string) {
    super(status, { message });
  }
}

export const invalid = (message: string) => new DeliveryError(400, message);
export const missing = (message: string) => new DeliveryError(404, message);
export const conflict = (message: string) => new DeliveryError(409, message);
export const unavailable = (message: string) => new DeliveryError(503, message);

export function emailAddress(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 254 ||
    !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value.trim())
  ) {
    throw invalid('Enter a valid email address.');
  }
  return value.trim().toLowerCase();
}

export function instant(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value))
  ) {
    throw invalid('Provide an ISO date and time with an explicit UTC offset.');
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (
    !monthDays[month - 1] ||
    day < 1 ||
    day > monthDays[month - 1] ||
    Number(value.slice(11, 13)) > 23
  ) {
    throw invalid('Provide a valid calendar date and time.');
  }
  return new Date(value).toISOString();
}

export async function requestBody(
  c: Context<AppEnv>,
): Promise<Record<string, unknown>> {
  const raw = await c.req.text();
  const value: unknown = raw.trim() ? JSON.parse(raw) : {};
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalid('Provide a JSON object.');
  return value as Record<string, unknown>;
}

export function textValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export async function clock(db: D1Database) {
  const time = await db
    .prepare('SELECT now FROM pilot_clock WHERE id=1')
    .first<string>('now');
  if (!time) throw new Error('The pilot clock is missing.');
  return time;
}

export async function audienceExists(db: D1Database, id: string) {
  if (
    !id ||
    !(await db.prepare('SELECT id FROM audiences WHERE id=?').bind(id).first())
  ) {
    throw missing('Choose an existing audience.');
  }
}

export const eligibility = (member: string) => `
  ${member}.status='subscribed'
  AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.email=${member}.email)
  AND NOT EXISTS (SELECT 1 FROM list_optouts o WHERE o.email=${member}.email AND o.audience_id=${member}.audience_id)
`;

export function intentEligible(delivery: string) {
  return `EXISTS (
    SELECT 1 FROM members m WHERE m.id=${delivery}.member_id AND m.audience_id=${delivery}.audience_id
      AND m.email=${delivery}.email AND ${eligibility('m')}
  )`;
}

export function intentActive(delivery: string) {
  return `(${delivery}.kind='broadcast' OR EXISTS (
    SELECT 1 FROM flow_enrollments n JOIN flows f ON f.id=n.flow_id
    WHERE n.id=${delivery}.enrollment_id AND n.delivery_id=${delivery}.id AND n.status='waiting' AND f.status='live'
  ))`;
}

// A recorded receipt can still be reconciled after an edit to the originating email.
export function intentMayHandOff(delivery: string) {
  return `(${delivery}.kind='broadcast' OR EXISTS (
    SELECT 1 FROM mailbox b WHERE b.delivery_id=${delivery}.id
  ) OR EXISTS (
    SELECT 1 FROM flow_enrollments n JOIN flows f ON f.id=n.flow_id JOIN json_each(f.steps) s
    WHERE n.id=${delivery}.enrollment_id AND json_extract(s.value,'$.id')=${delivery}.step_id
      AND json_extract(s.value,'$.issueId')=${delivery}.issue_id AND json_extract(s.value,'$.ready')=1
  ))`;
}

export type Sender = { email: string; name: string };
export type Snapshot = {
  issue: Issue;
  settings: Settings;
  sender: Sender;
  origin: string;
};
export type Job = {
  id: string;
  kind: 'schedule' | 'delivery' | 'flow' | 'inactivity';
  ref: string;
  status: 'queued' | 'done' | 'cancelled' | 'failed';
  due_at: string;
  detail: string | null;
};
export type DeliveryStatus =
  'queued' | 'accepted' | 'skipped' | 'failed' | 'uncertain';
export type Intent = {
  id: string;
  issue_id: string;
  member_id: string;
  audience_id: string;
  kind: 'broadcast' | 'welcome';
  enrollment_id: string | null;
  step_id: string | null;
  email: string;
  first_name: string | null;
  last_name: string | null;
  unsubscribe_token: string;
  keep_token: string | null;
  snapshot: string;
  subject: string | null;
  html: string | null;
  headers: string | null;
  status: DeliveryStatus;
  detail: string | null;
  attempts: number;
  cycle_attempts: number;
  provider_id: string | null;
  created_at: string;
  first_attempt_at: string | null;
  attempted_at: string | null;
  accepted_at: string | null;
  write_token: string | null;
  resend_key: string | null;
};
export type Step = FlowStep & { createdRevision?: number };
export type FlowRow = {
  id: string;
  name: string;
  audience_id: string;
  status: Flow['status'];
  steps: string;
  revision: number;
  origin: string;
};

export function maySend(issue: Pick<Issue, 'content'>) {
  return Boolean(
    issue.content.title.trim() ||
    issue.content.deck.trim() ||
    issue.content.blocks.some(
      (block) =>
        block.kind !== 'divider' &&
        block.kind !== 'spacer' &&
        (block.text.trim() ||
          block.url?.trim() ||
          block.columns?.some(
            (column) =>
              column.heading.trim() ||
              column.text.trim() ||
              column.image?.trim(),
          )),
    ),
  );
}
