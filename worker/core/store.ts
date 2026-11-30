import { liveMail, senderDomainAllowed } from '../provider/resend';
import type {
  Content,
  Issue,
  IssueSummary,
  Settings,
  Template,
  Theme,
} from '../../shared/model';
import {
  cleanContent,
  cleanTheme,
  CoreError,
  defaultTheme,
  emptyContent,
  field,
  line,
  mobileTheme,
  normalizeEmail,
  object,
  subjectFrom,
  validEmail,
} from './values';
import { safeUrl } from './render';

export type StudioSettings = Settings & {
  transport: 'connected' | 'disconnected' | 'unavailable';
  assistantEnabled: boolean;
  assistantAvailable: boolean;
  githubEnabled: boolean;
  crmAvailable: boolean;
  trackingStartedAt: string;
};

interface SettingsRow {
  publication: string;
  sender_name: string;
  sender_email: string;
  footer: string;
  tracking: number;
  crm_enabled: number;
  logo: string;
  default_audience_id: string;
  senders: string;
  transport: StudioSettings['transport'];
  assistant_enabled: number;
  assistant_available: number;
  github_enabled: number;
  crm_available: number;
  tracking_started_at: string;
}

export async function getNow(db: D1Database): Promise<string> {
  const now = await db
    .prepare('SELECT now FROM pilot_clock WHERE id = 1')
    .first<string>('now');
  if (!now)
    throw new Error('The pilot database clock has not been initialized.');
  return now;
}

export function readNow(db: D1Database): Promise<string> {
  return liveMail() ? Promise.resolve(new Date().toISOString()) : getNow(db);
}

export async function getSettings(db: D1Database): Promise<StudioSettings> {
  const row = await db
    .prepare('SELECT * FROM settings WHERE id = 1')
    .first<SettingsRow>();
  if (!row) throw new Error('The publication has not been initialized.');
  return {
    publication: row.publication,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    footer: row.footer,
    tracking: !!row.tracking,
    crmEnabled: !!row.crm_enabled,
    logo: row.logo,
    defaultAudienceId: row.default_audience_id,
    senders: JSON.parse(row.senders),
    transport: row.transport,
    assistantEnabled: !!row.assistant_enabled,
    assistantAvailable: !!row.assistant_available,
    githubEnabled: !!row.github_enabled,
    crmAvailable: !!row.crm_available,
    trackingStartedAt: row.tracking_started_at,
  };
}

export async function audienceExists(
  db: D1Database,
  id: string,
): Promise<void> {
  if (
    !(await db
      .prepare('SELECT id FROM audiences WHERE id = ?')
      .bind(id)
      .first())
  ) {
    throw new CoreError('This audience could not be found.', 404);
  }
}

export async function firstAudience(db: D1Database): Promise<string> {
  const id = await db
    .prepare('SELECT id FROM audiences ORDER BY rowid LIMIT 1')
    .first<string>('id');
  if (!id) throw new Error('The first audience has not been initialized.');
  return id;
}

export async function updateSettings(
  db: D1Database,
  value: unknown,
): Promise<StudioSettings> {
  const input = object(value);
  const changes: Record<string, string | number | null> = {};
  const textFields = {
    publication: ['publication', 120],
    senderName: ['sender_name', 120],
    senderEmail: ['sender_email', 254],
    footer: ['footer', 1500],
    logo: ['logo', 2048],
  } as const;
  for (const [key, [column, limit]] of Object.entries(textFields)) {
    if (!Object.hasOwn(input, key)) continue;
    let text = field(input[key], limit);
    if (key === 'publication' && !text)
      throw new CoreError('Enter a publication name.');
    if (key === 'senderEmail') {
      text = normalizeEmail(text);
      if (text && !validEmail(text))
        throw new CoreError('Enter a valid sender address.');
    }
    if (key === 'logo' && text && !safeUrl(text))
      throw new CoreError('Enter a safe logo URL.');
    changes[column] = text;
  }
  const booleans = {
    tracking: 'tracking',
    assistantEnabled: 'assistant_enabled',
    githubEnabled: 'github_enabled',
    ...(liveMail()
      ? {}
      : {
          crmEnabled: 'crm_enabled',
          assistantAvailable: 'assistant_available',
          crmAvailable: 'crm_available',
        }),
  };
  for (const [key, column] of Object.entries(booleans)) {
    if (!Object.hasOwn(input, key)) continue;
    if (typeof input[key] !== 'boolean')
      throw new CoreError(`Invalid setting: ${key}.`);
    changes[column] = input[key] ? 1 : 0;
  }
  if (!liveMail() && Object.hasOwn(input, 'transport')) {
    const transport = input.transport;
    if (
      transport !== 'connected' &&
      transport !== 'disconnected' &&
      transport !== 'unavailable'
    ) {
      throw new CoreError('Choose a valid simulation state.');
    }
    changes.transport = transport;
  }
  if (Object.hasOwn(input, 'defaultAudienceId')) {
    const audience = field(input.defaultAudienceId, 128);
    if (audience) await audienceExists(db, audience);
    changes.default_audience_id = audience || null;
  }
  if (Object.hasOwn(input, 'senders')) {
    if (!Array.isArray(input.senders) || input.senders.length > 15)
      throw new CoreError('Save up to 15 alternate senders.');
    const addresses = new Set<string>();
    changes.senders = JSON.stringify(
      input.senders.map((item) => {
        const data = object(item);
        const email = normalizeEmail(data.email);
        if (!validEmail(email) || addresses.has(email))
          throw new CoreError('Use a unique valid address for each sender.');
        addresses.add(email);
        return { name: line(field(data.name, 120)), email };
      }),
    );
  }
  const entries = Object.entries(changes);
  if (entries.length) {
    const assignments = entries.map(([column]) => `${column} = ?`);
    if (changes.tracking === 1) {
      assignments.push(
        'tracking_started_at = CASE WHEN tracking = 0 THEN (SELECT now FROM pilot_clock WHERE id = 1) ELSE tracking_started_at END',
      );
    }
    // A row edit submits the alternate sender list it started from. Reject a
    // stale replacement if another teammate has since edited that list.
    const compareSenders =
      Object.hasOwn(changes, 'senders') &&
      Object.hasOwn(input, 'expectedSenders');
    const condition = compareSenders ? ' AND json(senders) = json(?)' : '';
    const values = entries.map(([, value]) => value);
    if (compareSenders) values.push(JSON.stringify(input.expectedSenders));
    const result = await db
      .prepare(
        `UPDATE settings SET ${assignments.join(', ')} WHERE id = 1${condition}`,
      )
      .bind(...values)
      .run();
    if (compareSenders && !result.meta.changes)
      throw new CoreError(
        'The sender list changed. Discard changes to load the latest list.',
        409,
      );
  }
  return getSettings(db);
}

export function senderReadiness(
  settings: Settings & { transport?: StudioSettings['transport'] },
  from?: string,
) {
  const addresses = [
    { name: settings.senderName, email: settings.senderEmail },
    ...(settings.senders ?? []),
  ];
  const sender = from
    ? (addresses.find((item) => item.email === normalizeEmail(from)) ?? null)
    : addresses[0];
  if (liveMail()) {
    if (
      !sender?.name ||
      !validEmail(sender.email) ||
      /\.(?:test|invalid|localhost)$/i.test(sender.email)
    ) {
      return {
        status: 'missing',
        sender: null,
        detail: 'Set a sender on your verified Resend domain.',
      } as const;
    }
    if (!senderDomainAllowed(sender.email))
      return {
        status: 'unverified',
        sender,
        detail: 'This sender domain is not assigned to this workspace.',
      } as const;
    return {
      status: 'ready',
      sender,
      detail: 'The sender will be verified with Resend.',
    } as const;
  }
  if (settings.transport === 'disconnected')
    return {
      status: 'disconnected',
      sender,
      detail: 'Connect simulated email in Settings.',
    } as const;
  if (settings.transport === 'unavailable')
    return {
      status: 'unavailable',
      sender,
      detail: 'Set the simulated transport to Connected in Settings and retry.',
    } as const;
  if (!sender?.email || !sender.name)
    return {
      status: 'missing',
      sender: null,
      detail: 'Save a sender name and address in Settings.',
    } as const;
  if (!validEmail(sender.email) || !sender.email.endsWith('@example.test')) {
    return {
      status: 'unverified',
      sender,
      detail: 'Choose a verified example.test sender for this simulation.',
    } as const;
  }
  return {
    status: 'ready',
    sender,
    detail: 'Sender domain passed the simulated DNS check.',
  } as const;
}

interface IssueRow {
  id: string;
  subject: string;
  preheader: string;
  content: string;
  theme: string;
  mobile_theme: string | null;
  status: Issue['status'];
  audience_id: string | null;
  template_id: string | null;
  scheduled_at: string | null;
  scheduled_sender_email?: string | null;
  created_at: string;
  updated_at: string;
  flow_id: string | null;
  flow_name?: string;
  inactivity_days: number | null;
  delivery_detail?: string | null;
  delivery_partial?: number;
  revision: number;
}

export type StoredIssue = Issue & { deliveryDetail?: string | null };

function asIssue(row: IssueRow): StoredIssue {
  return {
    id: row.id,
    subject: row.subject,
    preheader: row.preheader,
    content: JSON.parse(row.content),
    theme: { ...defaultTheme, ...JSON.parse(row.theme) },
    status: row.status,
    audienceId: row.audience_id,
    templateId: row.template_id,
    scheduledAt: row.scheduled_at,
    createdAt: row.created_at,
    ...(row.scheduled_sender_email
      ? { scheduledSenderEmail: row.scheduled_sender_email }
      : {}),
    updatedAt: row.updated_at,
    flowId: row.flow_id,
    ...(row.flow_name ? { flowName: row.flow_name } : {}),
    revision: row.revision,
    mobileTheme: row.mobile_theme ? JSON.parse(row.mobile_theme) : null,
    ...(row.inactivity_days == null
      ? {}
      : { inactivityDays: row.inactivity_days }),
    deliveryDetail: row.delivery_detail ?? null,
    deliveryPartial: Boolean(row.delivery_partial),
  };
}

export async function getIssue(
  db: D1Database,
  id: string,
): Promise<StoredIssue | null> {
  const row = await db
    .prepare(
      `SELECT i.*,f.name AS flow_name,s.sender_email AS scheduled_sender_email FROM issues i
    LEFT JOIN flows f ON f.id=i.flow_id
    LEFT JOIN issue_schedules s ON s.issue_id=i.id WHERE i.id=?`,
    )
    .bind(id)
    .first<IssueRow>();
  return row && asIssue(row);
}

export async function requireIssue(
  db: D1Database,
  id: string,
): Promise<StoredIssue> {
  const issue = await getIssue(db, id);
  if (!issue) throw new CoreError('This issue could not be found.', 404);
  return issue;
}

export async function listIssues(db: D1Database): Promise<StoredIssue[]> {
  const result = await db
    .prepare(
      'SELECT * FROM issues WHERE flow_id IS NULL ORDER BY updated_at DESC, rowid DESC',
    )
    .all<IssueRow>();
  return result.results.map(asIssue);
}

export async function listIssueSummaries(
  db: D1Database,
): Promise<IssueSummary[]> {
  const result = await db
    .prepare(
      `SELECT id,subject,preheader,status,audience_id AS audienceId,
    scheduled_at AS scheduledAt,updated_at AS updatedAt,delivery_detail AS deliveryDetail,delivery_partial AS deliveryPartial
    FROM issues WHERE flow_id IS NULL ORDER BY updated_at DESC, rowid DESC`,
    )
    .all<Omit<IssueSummary, 'deliveryPartial'> & { deliveryPartial: number }>();
  return result.results.map((row) => ({
    ...row,
    deliveryPartial: Boolean(row.deliveryPartial),
  }));
}

export interface CreateIssueInput {
  templateId?: string | null;
  audienceId?: string | null;
  flowId?: string | null;
  subject?: string;
  content?: Content;
  inactivityDays?: number;
}

export async function createIssue(
  db: D1Database,
  input: CreateIssueInput,
): Promise<StoredIssue> {
  const template = input.templateId
    ? await requireTemplate(db, input.templateId)
    : null;
  const content = input.content
    ? cleanContent(input.content)
    : (template?.content ?? emptyContent);
  const theme = template?.theme ?? defaultTheme;
  const settings = await getSettings(db);
  const audience =
    input.audienceId ?? settings.defaultAudienceId ?? (await firstAudience(db));
  await audienceExists(db, audience);
  const now = await getNow(db);
  const row = await db
    .prepare(
      `INSERT INTO issues
    (id,subject,preheader,content,theme,mobile_theme,audience_id,template_id,flow_id,inactivity_days,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      line(field(input.subject, 300)) || subjectFrom(content),
      template?.preheader ?? '',
      JSON.stringify(content),
      JSON.stringify(theme),
      template?.mobileTheme ? JSON.stringify(template.mobileTheme) : null,
      audience,
      template?.id ?? null,
      input.flowId ?? null,
      input.inactivityDays ?? null,
      now,
      now,
    )
    .first<IssueRow>();
  if (!row) throw new Error('Issue insert returned no row.');
  return asIssue(row);
}

export async function duplicateIssue(
  db: D1Database,
  id: string,
): Promise<StoredIssue> {
  await requireIssue(db, id);
  const row = await db
    .prepare(
      `INSERT INTO issues
    (id,subject,preheader,content,theme,mobile_theme,audience_id,template_id,inactivity_days,created_at,updated_at)
    SELECT ?,subject,preheader,content,theme,mobile_theme,audience_id,template_id,inactivity_days,pilot_clock.now,pilot_clock.now
    FROM issues CROSS JOIN pilot_clock WHERE issues.id = ? AND pilot_clock.id = 1 RETURNING *`,
    )
    .bind(crypto.randomUUID(), id)
    .first<IssueRow>();
  if (!row) throw new CoreError('This issue could not be found.', 404);
  return asIssue(row);
}

export async function updateIssue(
  db: D1Database,
  current: StoredIssue,
  value: unknown,
): Promise<StoredIssue | null> {
  const input = object(value);
  const content = Object.hasOwn(input, 'content')
    ? cleanContent(input.content)
    : current.content;
  const theme = Object.hasOwn(input, 'theme')
    ? cleanTheme(
        input.theme,
        input.replaceTheme === true ? defaultTheme : current.theme,
      )
    : current.theme;
  const mobile = mobileTheme(
    Object.hasOwn(input, 'mobileTheme')
      ? input.mobileTheme
      : current.mobileTheme,
    theme,
  );
  const subject = Object.hasOwn(input, 'subject')
    ? line(field(input.subject, 300)) || subjectFrom(content)
    : Object.hasOwn(input, 'content') &&
        current.subject === subjectFrom(current.content)
      ? subjectFrom(content)
      : current.subject;
  const preheader = Object.hasOwn(input, 'preheader')
    ? line(field(input.preheader, 150))
    : current.preheader;
  let audience = current.audienceId;
  if (Object.hasOwn(input, 'audienceId') && !current.flowId) {
    audience = field(input.audienceId, 128) || null;
    if (
      (current.status === 'sending' || current.status === 'scheduled') &&
      audience !== current.audienceId
    )
      throw new CoreError('The queued issue keeps its selected audience.', 409);
    if (current.inactivityDays != null && audience !== current.audienceId)
      throw new CoreError(
        'This inactivity review belongs to its original audience.',
      );
    if (audience) await audienceExists(db, audience);
  }
  const row = await db
    .prepare(
      `UPDATE issues SET subject = ?, preheader = ?, content = ?, theme = ?, mobile_theme = ?,
      audience_id = ?, revision = revision + 1, updated_at = (SELECT now FROM pilot_clock WHERE id = 1)
    WHERE id = ? AND revision = ? RETURNING *`,
    )
    .bind(
      subject,
      preheader,
      JSON.stringify(content),
      JSON.stringify(theme),
      mobile ? JSON.stringify(mobile) : null,
      audience,
      current.id,
      current.revision,
    )
    .first<IssueRow>();
  return row && asIssue({ ...row, flow_name: current.flowName });
}

export async function deleteIssue(db: D1Database, id: string): Promise<void> {
  const editable =
    "EXISTS (SELECT 1 FROM issues WHERE id=? AND status!='sending' AND flow_id IS NULL)";
  const result = await db.batch([
    db
      .prepare(
        `UPDATE delivery_jobs SET status='cancelled' WHERE id=(SELECT job_id FROM issue_schedules WHERE issue_id=?)
      AND status='queued' AND ${editable}`,
      )
      .bind(id, id),
    db
      .prepare(`DELETE FROM issue_schedules WHERE issue_id=? AND ${editable}`)
      .bind(id, id),
    db
      .prepare(
        "DELETE FROM issues WHERE id=? AND status!='sending' AND flow_id IS NULL",
      )
      .bind(id),
  ]);
  if (!result[2].meta.changes) {
    await requireIssue(db, id);
    throw new CoreError(
      'Sending campaigns and flow-owned emails cannot be deleted here.',
      409,
    );
  }
}

interface TemplateRow {
  preheader: string;
  mobile_theme: string | null;
  id: string;
  name: string;
  description: string;
  built_in: number;
  content: string;
  theme: string;
}

function asTemplate(row: TemplateRow): Template {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    builtIn: !!row.built_in,
    preheader: row.preheader,
    mobileTheme: row.mobile_theme ? JSON.parse(row.mobile_theme) : null,
    content: JSON.parse(row.content),
    theme: { ...defaultTheme, ...JSON.parse(row.theme) },
  };
}

export async function listTemplates(db: D1Database): Promise<Template[]> {
  const result = await db
    .prepare('SELECT * FROM templates ORDER BY built_in DESC, rowid')
    .all<TemplateRow>();
  return result.results.map(asTemplate);
}

export async function requireTemplate(
  db: D1Database,
  id: string,
): Promise<Template> {
  const row = await db
    .prepare('SELECT * FROM templates WHERE id = ?')
    .bind(id)
    .first<TemplateRow>();
  if (!row) throw new CoreError('This template could not be found.', 404);
  return asTemplate(row);
}

export async function saveTemplate(
  db: D1Database,
  input: Record<string, unknown>,
): Promise<Template> {
  const id = field(input.issueId, 128);
  const name = line(field(input.name, 120));
  if (!name) throw new CoreError('Enter a template name.');
  const issue = await requireIssue(db, id);
  if (input.revision != null && input.revision !== issue.revision)
    throw new CoreError(
      'Save the latest issue revision before creating a template.',
      409,
    );
  const row = await db
    .prepare(
      `INSERT INTO templates(id,name,description,content,theme,preheader,mobile_theme,created_at)
    VALUES(?,?,?,?,?,?,?,(SELECT now FROM pilot_clock WHERE id = 1)) RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      name,
      field(input.description, 400),
      JSON.stringify(issue.content),
      JSON.stringify(issue.theme),
      issue.preheader,
      issue.mobileTheme ? JSON.stringify(issue.mobileTheme) : null,
    )
    .first<TemplateRow>();
  if (!row) throw new Error('Template insert returned no row.');
  return asTemplate(row);
}

export async function deleteTemplate(
  db: D1Database,
  id: string,
): Promise<void> {
  const result = await db
    .prepare('DELETE FROM templates WHERE id = ? AND built_in = 0')
    .bind(id)
    .run();
  if (!result.meta.changes) {
    await requireTemplate(db, id);
    throw new CoreError('Built-in templates are read-only.', 409);
  }
}
