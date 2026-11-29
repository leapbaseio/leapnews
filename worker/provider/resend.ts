import { env } from 'cloudflare:workers';
import type { Bindings } from '../env';
import { HTTPException } from 'hono/http-exception';

export function liveMail(): Bindings | undefined {
  const bindings = env as unknown as Bindings;
  if (!bindings.MAIL_MODE || bindings.MAIL_MODE === 'capture') return;
  if (bindings.MAIL_MODE !== 'resend') throw new HTTPException(503, { message: 'Invalid MAIL_MODE.' });
  return bindings;
}

export function publicationOrigin(requestOrigin: string) {
  const config = liveMail();
  if (!config) return requestOrigin;
  let url: URL;
  try { url = new URL(config.PUBLIC_ORIGIN || ''); } catch { throw new HTTPException(503, { message: 'Set PUBLIC_ORIGIN to the HTTPS publication origin.' }); }
  if (url.protocol !== 'https:' || url.origin + '/' !== url.href) {
    throw new HTTPException(503, { message: 'PUBLIC_ORIGIN must be an HTTPS origin with no path.' });
  }
  return url.origin;
}

function providerFetch(path: string, options: RequestInit = {}) {
  const key = liveMail()?.RESEND_API_KEY;
  if (!key) throw new HTTPException(503, { message: 'Configure the Resend API key on the Worker.' });
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + key);
  headers.set('User-Agent', 'OpenNewsletter/0.1');
  return fetch('https://api.resend.com' + path, { ...options, headers, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
}

export type Handoff =
  | { state: 'accepted'; receipt: string }
  | { state: 'retry' | 'uncertain' | 'failed'; detail: string };

export type Envelope = { subject: string; html: string; headers: string };
export async function sendViaResend(envelope: Envelope, key: string, tag?: string): Promise<Handoff> {
  const { From: from, To: to, ...allHeaders } = JSON.parse(envelope.headers) as Record<string, string>;
  const headers = Object.fromEntries(Object.entries(allHeaders).filter(([name]) => name.startsWith('List-Unsubscribe')));
  const body = { from, to: [to], subject: envelope.subject, html: envelope.html, headers,
    ...(tag ? { tags: [{ name: 'delivery', value: tag }] } : {}) };
  try {
    const response = await providerFetch('/emails', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({})) as { id?: string; name?: string };
    if (response.ok && data.id) return { state: 'accepted', receipt: data.id };
    const detail = 'Resend ' + (data.name || 'response') + ' (HTTP ' + response.status + ').';
    if (response.status === 429) return { state: 'retry', detail };
    const inProgress = response.status === 409 && data.name === 'concurrent_idempotent_requests';
    return { state: response.ok || response.status >= 500 || response.status === 408 || inProgress ? 'uncertain' : 'failed', detail };
  } catch {
    return { state: 'uncertain', detail: 'Resend did not return a definitive handoff response.' };
  }
}

type Domain = { id: string; name: string; status: string; click_tracking?: boolean; open_tracking?: boolean;
  records?: { record: string; status: string }[] };
export async function domainAssessment(email: string) {
  const domain = email.toLowerCase().split('@')[1];
  let after = '';
  for (let page = 0; page < 100; page++) {
    const response = await providerFetch('/domains?limit=100' + (after ? '&after=' + encodeURIComponent(after) : ''));
    if (!response.ok) return { status: 'unavailable', detail: 'Resend domain lookup returned HTTP ' + response.status + '. Use a key with domain-read access for live verification.' } as const;
    const body = await response.json() as { data: Domain[]; has_more?: boolean };
    const found = body.data.find(row => row.name.toLowerCase() === domain);
    if (found) {
      if (found.status !== 'verified') return { status: 'unverified', detail: 'Resend reports the sender domain as ' + found.status + '.' } as const;
      const detail = await providerFetch('/domains/' + encodeURIComponent(found.id));
      const info = detail.ok ? await detail.json() as Domain : found;
      return { status: 'ready', detail: 'Resend verified ' + found.name + '.', records: info.records ?? [], clickTracking: info.click_tracking, openTracking: info.open_tracking } as const;
    }
    if (!body.has_more || !body.data.length) break;
    after = body.data[body.data.length - 1].id;
  }
  return { status: 'unverified', detail: 'This sender domain is not verified in the configured Resend account.' } as const;
}

export async function dmarcCheck(email: string): Promise<{ label: string; status: 'pass' | 'warn'; detail: string }> {
  const parts = email.split('@')[1]?.split('.') ?? [];
  try {
    for (let i = 0; i < parts.length - 1; i++) {
      const domain = parts.slice(i).join('.');
      const url = new URL('https://cloudflare-dns.com/dns-query');
      url.search = new URLSearchParams({ name: '_dmarc.' + domain, type: 'TXT' }).toString();
      const response = await fetch(url, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(3500) });
      if (!response.ok) break;
      const body = await response.json() as { Status: number; Answer?: { type: number; data: string }[] };
      if (body.Status !== 0 && body.Status !== 3) break;
      const records = body.Answer?.filter(r => r.type === 16).map(r => r.data.replace(/"\s*"/g, '').replace(/^"|"$/g, '')).filter(r => /^v=DMARC1\s*;/i.test(r)) ?? [];
      if (records.length) {
        const policy = /(?:^|;)\s*p\s*=\s*(none|quarantine|reject)\s*(?:;|$)/i.exec(records[0])?.[1];
        return records.length === 1 && policy ? { label: 'DMARC', status: 'pass', detail: domain + ' publishes policy ' + policy + '.' }
          : { label: 'DMARC', status: 'warn', detail: 'Review the published DMARC record for ' + domain + '.' };
      }
    }
  } catch { /* DNS diagnostics are advisory. */ }
  return { label: 'DMARC', status: 'warn', detail: 'A valid DMARC record could not be confirmed.' };
}
