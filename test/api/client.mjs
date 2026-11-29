import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const evidence = 'Signed up at the synthetic studio registration desk.';

export function client(origin) {
  const base = new URL(origin);
  assert.ok(
    ['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname),
    'the suite requires a disposable loopback Worker',
  );
  origin = base.origin;
  async function request(
    path,
    {
      body,
      method = body === undefined ? 'GET' : 'POST',
      status = 200,
      headers,
      raw,
    } = {},
  ) {
    const url = new URL(path, origin);
    assert.equal(
      url.origin,
      origin,
      'test traffic must stay on the local pilot',
    );
    const response = await fetch(url, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(
      response.status,
      status,
      `${method} ${url.pathname}: ${(await response.clone().text()).slice(0, 500)}`,
    );
    return response;
  }
  async function json(path, options) {
    return (await request(path, options)).json();
  }
  function post(path, body = {}, status = 200, headers) {
    return json(path, { body, status, headers });
  }
  function patch(path, body, status = 200) {
    return json(path, { method: 'PATCH', body, status });
  }
  function audience(name) {
    return post('/api/audiences', { name }, 201);
  }
  async function importReaders(audienceId, rows) {
    const encode = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const csv = [
      'email,first_name,status,consent_evidence',
      ...rows.map(([email, first, status = 'subscribed', proof = evidence]) =>
        [email, first, status, proof].map(encode).join(','),
      ),
    ].join('\n');
    return post(`/api/audiences/${audienceId}/import`, { csv });
  }
  function members(audienceId, query = '') {
    return json(
      `/api/audiences/${audienceId}/members${query ? `?${query}` : ''}`,
    );
  }
  async function member(audienceId, email) {
    return (await members(audienceId, new URLSearchParams({ q: email }))).find(
      (row) => row.email === email,
    );
  }
  async function issue(audienceId, title, extra = {}) {
    const draft = await post('/api/issues', { audienceId }, 201);
    return patch(`/api/issues/${draft.id}`, {
      revision: draft.revision,
      content: {
        title,
        eyebrow: '',
        deck: '',
        blocks: [
          {
            id: 'studio-note',
            kind: 'text',
            text: 'The ink dried overnight before the next proof.',
          },
        ],
      },
      ...extra,
    });
  }
  const tick = (body) => post('/api/lab/tick', body);
  const lab = () => json('/api/lab');
  const report = (id) => json(`/api/issues/${id}/report`);
  const fault = (email, mode) => post('/api/lab/fault', { email, mode });
  function signup(audienceId, email, network, extras = {}, status = 200) {
    return post('/api/subscribe', { audienceId, email, ...extras }, status, {
      Origin: 'http://127.0.0.1:49162',
      'CF-Connecting-IP': network,
    });
  }
  async function mailFor(ids) {
    return (await lab()).mailbox.filter((entry) =>
      ids.includes(entry.deliveryId),
    );
  }
  async function providerEvent(
    event,
    { timestamp, signature, raw, status = 200 } = {},
  ) {
    timestamp ??= (await lab()).now;
    const body = JSON.stringify(event);
    signature ??=
      'sha256=' +
      createHmac('sha256', 'opennewsletter.local.adapter.v1')
        .update(timestamp + '.' + body)
        .digest('hex');
    return json('/api/provider/events', {
      method: 'POST',
      raw: raw ?? body,
      status,
      headers: {
        'Content-Type': 'application/json',
        'X-Pilot-Timestamp': timestamp,
        'X-Pilot-Signature': signature,
      },
    });
  }
  return {
    origin,
    request,
    json,
    post,
    patch,
    audience,
    members,
    member,
    importReaders,
    issue,
    tick,
    lab,
    report,
    fault,
    signup,
    mailFor,
    providerEvent,
  };
}

export function actionLink(mail, kind, origin) {
  const link =
    kind === 'unsubscribe'
      ? mail.headers['List-Unsubscribe']?.match(/^<([^>]+)>$/)?.[1]
      : mail.html.match(/href="([^"\s]*\/confirm\/[^"\s]+)"/)?.[1];
  assert.ok(link, `missing captured ${kind} link for ${mail.recipient}`);
  const parsed = new URL(link);
  assert.equal(parsed.origin, origin);
  assert.match(parsed.pathname, new RegExp(`^/${kind}/[^/]+$`));
  assert.ok(
    mail.html.includes(link),
    `the captured body must contain its ${kind} link`,
  );
  return link;
}

export function assertReceipts(mail, ids) {
  assert.deepEqual(mail.map((item) => item.deliveryId).sort(), [...ids].sort());
  for (const item of mail) {
    assert.equal(item.key, item.deliveryId);
    assert.ok(item.providerId);
    assert.equal(item.providerId, item.headers['X-Pilot-Provider-Receipt']);
  }
  assert.equal(new Set(mail.map((item) => item.providerId)).size, ids.length);
}

export const plusMinutes = (iso, minutes) =>
  new Date(Date.parse(iso) + minutes * 60_000).toISOString();
