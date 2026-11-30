import { currentWorkspace } from '../workspace';
import { validEmail } from '../core/values';
import { liveMail } from '#mail-bindings';
export { liveMail };
import { HTTPException } from 'hono/http-exception';

export function publicationOrigin(requestOrigin: string) {
  const config = liveMail();
  if (!config) return requestOrigin;
  let url: URL;
  try {
    url = new URL(config.PUBLIC_ORIGIN || '');
  } catch {
    throw new HTTPException(503, {
      message: 'Set PUBLIC_ORIGIN to the HTTPS publication origin.',
    });
  }
  const loopback = url.protocol === 'http:' && url.hostname === 'localhost';
  if (
    (!loopback && url.protocol !== 'https:') ||
    url.origin + '/' !== url.href
  ) {
    throw new HTTPException(503, {
      message: 'PUBLIC_ORIGIN must be an HTTPS origin with no path.',
    });
  }
  return url.origin;
}

function domainAllowed(domain: string) {
  const assigned = liveMail()?.RESEND_SENDER_DOMAINS;
  if (assigned === undefined)
    return (currentWorkspace()?.id ?? 'default') === 'default';
  return assigned
    .split(',')
    .some((name) => name.trim().toLowerCase() === domain.toLowerCase());
}

export function senderDomainAllowed(email: string) {
  return validEmail(email) && domainAllowed(email.split('@')[1]);
}

export function providerFetch(
  path: string,
  options: RequestInit = {},
  key = liveMail()?.RESEND_API_KEY,
) {
  if (!key)
    throw new HTTPException(503, {
      message: 'Configure the Resend API key on the Worker.',
    });
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + key);
  headers.set('User-Agent', 'LeapNews/0.1');
  return fetch('https://api.resend.com' + path, {
    ...options,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
}

export type Handoff =
  | { state: 'accepted'; receipt: string }
  | { state: 'throttled'; retryAt: string; detail: string }
  | { state: 'uncertain' | 'failed'; detail: string };

// Leave room for domain checks, tracking setup, and other apps on the Resend team.
const sendInterval = 150;
const slotWaitBudget = 1500;

export async function reserveResendSlot(
  db: D1Database,
): Promise<string | null> {
  const started = performance.now();
  for (;;) {
    const now = Date.now();
    const claim = await db
      .prepare(
        `UPDATE resend_dispatch_gate SET next_at=?
      WHERE id=1 AND next_at<=? AND blocked_until<=?`,
      )
      .bind(now + sendInterval, now, now)
      .run();
    if (claim.meta.changes) return null;
    const gate = (await db
      .prepare(
        'SELECT next_at,blocked_until FROM resend_dispatch_gate WHERE id=1',
      )
      .first<{ next_at: number; blocked_until: number }>())!;
    const next = Math.max(gate.next_at, gate.blocked_until);
    const delay = Math.max(10, next - Date.now());
    if (
      gate.blocked_until > now ||
      performance.now() - started + delay > slotWaitBudget
    ) {
      return new Date(Math.max(next, Date.now() + 1000)).toISOString();
    }
    await new Promise<void>((resolve) => setTimeout(resolve, delay));
  }
}

function retryDelay(headers: Headers, now: number) {
  const retryAfter = headers.get('Retry-After');
  const seconds =
    retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : retryAfter
        ? Date.parse(retryAfter) - now
        : 0;
  const reset = Number(headers.get('ratelimit-reset')) * 1000;
  return Math.min(
    24 * 3600_000,
    Math.max(
      1000,
      Number.isFinite(seconds) ? seconds : 0,
      Number.isFinite(reset) ? reset : 0,
    ),
  );
}

export function formatPublicationSender(name: string, email: string): string {
  const displayName = name.replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  const quoted = /[,<>@"\\;:()\[\]]/.test(displayName)
    ? '"' + displayName.replace(/["\\]/g, '\\$&') + '"'
    : displayName;
  return quoted + ' <' + email + '>';
}

export type Envelope = { subject: string; html: string; headers: string };
export function sendViaResend(
  db: D1Database,
  envelope: Envelope,
  key: string,
  tag?: string,
): Promise<Handoff> {
  return handoff(db, envelope, key, false, tag);
}

export function sendStudioMail(
  db: D1Database,
  envelope: Envelope,
  key: string,
): Promise<Handoff> {
  return handoff(db, envelope, key, true);
}

async function handoff(
  db: D1Database,
  envelope: Envelope,
  key: string,
  studio: boolean,
  tag?: string,
): Promise<Handoff> {
  const {
    From: from,
    To: to,
    ...allHeaders
  } = JSON.parse(envelope.headers) as Record<string, string>;
  const workspace = currentWorkspace()?.id ?? 'default';
  if (studio) {
    if (
      workspace !== 'default' ||
      !validEmail(from) ||
      liveMail()?.STUDIO_AUTH_FROM !== from
    )
      return {
        state: 'failed',
        detail: 'Configure the installation’s studio sender.',
      };
  } else if (
    workspace !== 'default' ||
    liveMail()?.RESEND_SENDER_DOMAINS !== undefined
  ) {
    // The database stores the exact envelope used for retries. Authorize it again at handoff.
    // Old envelopes may use an unquoted display name such as "Fieldnotes, Inc.".
    // An unquoted name must never introduce another email address or angle mailbox.
    const parts =
      /^(?:"(?:[^"\\\x00-\x1f\x7f]|\\["\\])*"|[^<>@\x00-\x1f\x7f]+) <([^<>\s]+)>$/.exec(
        from,
      );
    if (!parts || !senderDomainAllowed(parts[1]))
      return {
        state: 'failed',
        detail: 'This sender domain is not assigned to this workspace.',
      };
  }
  const tags = tag ? [{ name: 'delivery', value: tag }] : [];
  if (workspace !== 'default')
    tags.push({ name: 'workspace', value: workspace });
  const providerKey =
    workspace === 'default' ? key : 'workspace-' + workspace + ':' + key;
  const headers = Object.fromEntries(
    Object.entries(allHeaders).filter(([name]) =>
      name.startsWith('List-Unsubscribe'),
    ),
  );
  const body = {
    from,
    to: [to],
    subject: envelope.subject,
    html: envelope.html,
    headers,
    ...(tags.length ? { tags } : {}),
  };
  let response: Response;
  try {
    response = await providerFetch(
      '/emails',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': providerKey,
        },
        body: JSON.stringify(body),
      },
      studio
        ? liveMail()?.STUDIO_RESEND_API_KEY || liveMail()?.RESEND_API_KEY
        : undefined,
    );
  } catch {
    return {
      state: 'uncertain',
      detail: 'Resend did not return a definitive handoff response.',
    };
  }
  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
  };
  if (response.ok && data.id) return { state: 'accepted', receipt: data.id };
  if (
    data.name === 'daily_quota_exceeded' ||
    data.name === 'monthly_quota_exceeded' ||
    data.name === 'email_above_quota'
  ) {
    return {
      state: 'failed',
      detail:
        'Resend sending quota reached. Review the account quota before retrying.',
    };
  }
  if (response.status === 429) {
    const now = Date.now();
    const blocked = now + retryDelay(response.headers, now);
    await db
      .prepare(
        'UPDATE resend_dispatch_gate SET blocked_until=max(blocked_until,?) WHERE id=1',
      )
      .bind(blocked)
      .run();
    return {
      state: 'throttled',
      retryAt: new Date(blocked).toISOString(),
      detail:
        'Resend rate limited this handoff. It will retry after the provider wait.',
    };
  }
  const detail =
    'Resend ' + (data.name || 'response') + ' (HTTP ' + response.status + ').';
  const inProgress =
    response.status === 409 && data.name === 'concurrent_idempotent_requests';
  return {
    state:
      response.ok ||
      response.status >= 500 ||
      response.status === 408 ||
      inProgress
        ? 'uncertain'
        : 'failed',
    detail,
  };
}

type Domain = {
  id: string;
  name: string;
  status: string;
  click_tracking?: boolean;
  open_tracking?: boolean;
  records?: { record: string; status: string }[];
};

export class ResendConfigurationError extends HTTPException {
  constructor(
    readonly providerStatus: number,
    action: string,
  ) {
    super(providerStatus === 401 || providerStatus === 403 ? 409 : 503, {
      message: 'Resend could not ' + action + ' (HTTP ' + providerStatus + ').',
    });
  }
}

export async function* resendPages<T extends { id: string }>(
  path: string,
  action: string,
) {
  let after = '';
  for (let page = 0; page < 100; page++) {
    const response = await providerFetch(
      path +
        '?limit=100' +
        (after ? '&after=' + encodeURIComponent(after) : ''),
    );
    if (!response.ok)
      throw new ResendConfigurationError(response.status, action);
    const body = (await response.json()) as { data: T[]; has_more?: boolean };
    yield body.data;
    if (!body.has_more || !body.data.length) return;
    after = body.data[body.data.length - 1].id;
  }
  throw new HTTPException(503, {
    message: 'Resend returned too many pages to ' + action + '.',
  });
}

export async function verifiedSenderDomains() {
  const verified: string[] = [];
  for await (const page of resendPages<Domain>(
    '/domains',
    'list sending domains',
  )) {
    verified.push(
      ...page
        .filter(
          (domain) =>
            domain.status === 'verified' && domainAllowed(domain.name),
        )
        .map((domain) => domain.name.toLowerCase()),
    );
  }
  return [...new Set(verified)].sort();
}

export async function domainAssessment(email: string) {
  if (!senderDomainAllowed(email))
    return {
      status: 'unverified',
      detail: 'This sender domain is not assigned to this workspace.',
    } as const;
  const domain = email.toLowerCase().split('@')[1];
  try {
    for await (const page of resendPages<Domain>(
      '/domains',
      'list sending domains',
    )) {
      const found = page.find((row) => row.name.toLowerCase() === domain);
      if (!found) continue;
      if (found.status !== 'verified')
        return {
          status: 'unverified',
          detail: 'Resend reports the sender domain as ' + found.status + '.',
        } as const;
      const detail = await providerFetch(
        '/domains/' + encodeURIComponent(found.id),
      );
      const info = detail.ok ? ((await detail.json()) as Domain) : found;
      return {
        status: 'ready',
        detail: 'Resend verified ' + found.name + '.',
        records: info.records ?? [],
        clickTracking: info.click_tracking,
        openTracking: info.open_tracking,
      } as const;
    }
  } catch (error) {
    if (
      error instanceof ResendConfigurationError &&
      error.providerStatus === 403
    ) {
      return {
        status: 'ready',
        domainCheck: 'advisory',
        detail:
          'This key cannot list domains. Resend will validate the sender during handoff.',
      } as const;
    }
    if (
      error instanceof ResendConfigurationError &&
      error.providerStatus === 401
    ) {
      return {
        status: 'unverified',
        detail:
          'Resend rejected the API key. Update the Worker’s Resend credentials.',
      } as const;
    }
    return {
      status: 'unavailable',
      detail:
        error instanceof ResendConfigurationError
          ? error.message
          : 'Resend domain verification is temporarily unavailable.',
    } as const;
  }
  return {
    status: 'unverified',
    detail:
      'This sender domain is not verified in the configured Resend account.',
  } as const;
}

export async function dmarcCheck(
  email: string,
): Promise<{ label: string; status: 'pass' | 'warn'; detail: string }> {
  const parts = email.split('@')[1]?.split('.') ?? [];
  try {
    for (let i = 0; i < parts.length - 1; i++) {
      const domain = parts.slice(i).join('.');
      const url = new URL('https://cloudflare-dns.com/dns-query');
      url.search = new URLSearchParams({
        name: '_dmarc.' + domain,
        type: 'TXT',
      }).toString();
      const response = await fetch(url, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) break;
      const body = (await response.json()) as {
        Status: number;
        Answer?: { type: number; data: string }[];
      };
      if (body.Status !== 0 && body.Status !== 3) break;
      const records =
        body.Answer?.filter((r) => r.type === 16)
          .map((r) => r.data.replace(/"\s*"/g, '').replace(/^"|"$/g, ''))
          .filter((r) => /^v=DMARC1\s*;/i.test(r)) ?? [];
      if (records.length) {
        const policy =
          /(?:^|;)\s*p\s*=\s*(none|quarantine|reject)\s*(?:;|$)/i.exec(
            records[0],
          )?.[1];
        return records.length === 1 && policy
          ? {
              label: 'DMARC',
              status: 'pass',
              detail: domain + ' publishes policy ' + policy + '.',
            }
          : {
              label: 'DMARC',
              status: 'warn',
              detail: 'Review the published DMARC record for ' + domain + '.',
            };
      }
    }
  } catch {
    /* DNS diagnostics are advisory. */
  }
  return {
    label: 'DMARC',
    status: 'warn',
    detail: 'A valid DMARC record could not be confirmed.',
  };
}
