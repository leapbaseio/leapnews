import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const origin = process.env.PILOT_URL;
assert.ok(origin, 'Set PILOT_URL to the isolated local Worker.');

async function api(
  path,
  data,
  status = 200,
  method = data === undefined ? 'GET' : 'POST',
) {
  const response = await fetch(origin + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const raw = await response.text();
  assert.equal(response.status, status, raw);
  return JSON.parse(raw);
}

const newAudience = () =>
  api('/api/audiences', { name: 'Recipient parity ' + randomUUID() }, 201);
const members = (list) => api('/api/audiences/' + list + '/members');
const tick = (minutes = 0) => api('/api/lab/tick', { minutes });
const report = (id) => api('/api/issues/' + id + '/report');
const proof = 'Signed newsletter consent at the print studio.';

test('legacy CSV choices hold aliases, filenames, unknown rows and consent evidence to the intended state', async () => {
  const list = await newAudience();
  const path = '/api/audiences/' + list.id + '/import';
  const legacyStatuses = [
    'cleaned',
    'spam',
    'false',
    'unsubscribed',
    'bounced',
  ];
  const address = (name) => name + '.csv-parity@example.test';
  for (const status of legacyStatuses) {
    await api(
      '/api/audiences/' + list.id + '/members',
      { email: address(status), status: 'subscribed', evidence: proof },
      201,
    );
  }
  const aliases =
    'Subscriber email,Subscription status\n' +
    legacyStatuses.map((value) => address(value) + ',' + value).join('\n');
  const preview = await api(path, { csv: aliases, preview: true });
  assert.equal(preview.updated, legacyStatuses.length);
  assert.equal(
    (await members(list.id)).filter((row) => row.status === 'subscribed')
      .length,
    legacyStatuses.length,
  );
  await api(path, { csv: aliases });
  const states = Object.fromEntries(
    (await members(list.id)).map((row) => [row.email, row.status]),
  );
  assert.deepEqual(
    legacyStatuses.map((value) => states[address(value)]),
    ['bounced', 'bounced', 'unsubscribed', 'unsubscribed', 'bounced'],
  );

  const withdrawals = [
    ['cleaned_members_export.csv', 'bounced'],
    ['unsubscribed_members_export.csv', 'unsubscribed'],
    ['non-subscribed_members_export.csv', 'skip'],
  ];
  for (const [fileName, expected] of withdrawals) {
    const email = address(expected);
    const result = await api(path, {
      csv: 'Email,Status\n' + email + ',subscribed',
      fileName,
      evidence: proof,
    });
    if (expected === 'skip') {
      assert.equal(result.added, 0);
      assert.equal(result.skipped, 1);
    } else {
      assert.equal(
        (await members(list.id)).find((row) => row.email === email)?.status,
        expected,
      );
    }
  }
  const csv =
    'Email,Status,Consent evidence,Opt-in time\n' +
    address('blank') +
    ',,none,2029-09-05 12:00:00\n' +
    address('documented') +
    ',yes,Opted in using the previous newsletter.\n' +
    address('ambiguous') +
    ',mystery,\n' +
    address('file-subscribed-conflict') +
    ',false,';
  const inferred = await api(path, {
    csv,
    fileName: 'subscribed_members_export.csv',
    evidence: proof,
  });
  assert.match(
    inferred.rejected.find((row) => row.row === 4)?.reason,
    /unrecognized status/i,
  );
  const saved = Object.fromEntries(
    (await members(list.id)).map((row) => [row.email, row]),
  );
  assert.equal(saved[address('blank')].status, 'subscribed');
  assert.equal(saved[address('blank')].evidence, proof);
  assert.equal(saved[address('blank')].consentAt, '2029-09-05T12:00:00.000Z');
  assert.equal(
    saved[address('documented')].evidence,
    'Opted in using the previous newsletter.',
  );
  assert.equal(saved[address('ambiguous')].status, 'pending');
  assert.equal(
    saved[address('file-subscribed-conflict')].status,
    'unsubscribed',
  );

  const overrides = 'Email,Status\n' + address('override') + ',old-status';
  assert.equal(
    (await api(path, { csv: overrides, status: 'skip' })).skipped,
    1,
  );
  assert.equal(
    (
      await api(path, {
        csv: overrides,
        statusMapping: { 'old-status': 'skip' },
        status: 'subscribed',
      })
    ).added,
    1,
  );
  assert.equal(
    (await members(list.id)).find((row) => row.email === address('override'))
      ?.status,
    'pending',
  );
});

test('legacy signup fields, honeypot and retry stay scoped to the requested list', async () => {
  const [first] = await api('/api/audiences');
  const list = await newAudience();
  const key = randomUUID();
  const email = key + '@example.test';
  const decoy = 'trap+' + email;
  const unknown = 'unknown+' + email;
  const crossOrigin = 'https://newsletter.example.test';
  const submit = (input) =>
    fetch(origin + '/api/subscribe', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: {
        'Content-Type': 'application/json',
        Origin: crossOrigin,
        'CF-Connecting-IP': key,
      },
    });
  const result = await submit({
    email,
    audience_id: list.id,
    first_name: 'Ida',
  });
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(result.status, 200);
  const trap = await submit({
    email: decoy,
    company: 'filled by a bot',
    audience_id: 'missing-list',
  });
  assert.equal(trap.status, 200);
  assert.deepEqual(await trap.json(), await result.json());
  assert.equal(
    (await submit({ email: unknown, audience_id: 'missing-list' })).status,
    404,
  );
  assert.equal(
    (
      await submit({
        email: unknown,
        audienceId: first.id,
        audience_id: list.id,
      })
    ).status,
    400,
  );
  assert.equal(
    (await submit({ email: unknown, audience_id: 123 })).status,
    400,
  );
  assert.equal(
    (await members(first.id)).some((member) =>
      [email, decoy, unknown].includes(member.email),
    ),
    false,
  );
  const [record] = await members(list.id);
  assert.deepEqual(
    [record.email, record.firstName, record.status],
    [email, 'Ida', 'pending'],
  );

  const form = await fetch(
    origin + '/signup?audience_id=' + list.id + '&embedded=1',
  );
  assert.match(
    await form.text(),
    new RegExp('name="audienceId"[^>]*' + list.id),
  );
  const rejected = await fetch(origin + '/api/subscribe', {
    method: 'POST',
    body: new URLSearchParams({
      email: 'invalid',
      audience_id: list.id,
      embedded: '1',
    }),
  });
  assert.equal(rejected.status, 400);
  assert.match(
    await rejected.text(),
    new RegExp('href="/signup\\?audienceId=' + list.id + '&amp;embedded=1"'),
  );

  const mailbox = (await api('/api/lab')).mailbox.filter(
    (item) => item.recipient === email,
  );
  assert.equal(mailbox.length, 1);
  const token = mailbox[0].html.match(/\/confirm\/([a-f0-9]+)/)?.[1];
  assert.ok(token);
  const confirmation = origin + '/api/confirm?token=' + token;
  assert.equal((await fetch(confirmation)).status, 200);
  assert.equal((await members(list.id))[0].status, 'pending');
  assert.equal((await fetch(confirmation, { method: 'POST' })).status, 200);
  assert.equal((await fetch(confirmation, { method: 'POST' })).status, 410);
  assert.equal(
    (
      await fetch(origin + '/api/unsubscribe?c=' + record.id, {
        method: 'POST',
      })
    ).status,
    404,
  );
  assert.equal((await fetch(origin + '/api/keep?c=' + record.id)).status, 410);
  assert.equal((await members(list.id))[0].status, 'subscribed');
});

async function inactivityDraft() {
  const list = await newAudience();
  const key = list.id + '@example.test';
  const addresses = ['recent+' + key, 'silent+' + key];
  for (const email of addresses) {
    await api(
      '/api/audiences/' + list.id + '/members',
      { email, status: 'subscribed', evidence: proof },
      201,
    );
  }
  let recentDelivery;
  for (let edition = 1; edition <= 5; edition++) {
    const issue = await api(
      '/api/issues',
      { audienceId: list.id, subject: 'Inactivity history ' + edition },
      201,
    );
    await api(
      '/api/issues/' + issue.id,
      {
        revision: issue.revision,
        content: {
          eyebrow: '',
          title: 'Edition ' + edition,
          deck: '',
          blocks: [{ id: 'greeting', kind: 'text', text: 'Hello, reader.' }],
        },
      },
      200,
      'PATCH',
    );
    await api('/api/issues/' + issue.id + '/send', {});
    await tick();
    for (const recipient of (await report(issue.id)).recipients) {
      await api('/api/lab/event', {
        eventId: randomUUID(),
        deliveryId: recipient.id,
        type: 'delivered',
      });
      if (recipient.email === addresses[0]) recentDelivery = recipient.id;
    }
  }
  await tick(31 * 1440);
  await api('/api/lab/event', {
    eventId: randomUUID(),
    deliveryId: recentDelivery,
    type: 'open',
  });
  const original = await api(
    '/api/audiences/' + list.id + '/inactivity',
    { days: 30 },
    201,
  );
  const copy = await api('/api/issues/' + original.id + '/duplicate', {}, 201);
  return { list, original, copy, eligible: addresses[1] };
}

test('copied inactivity drafts limit immediate, retry and scheduled delivery to the original segment', async () => {
  const { list, original, copy, eligible } = await inactivityDraft();
  const other = await newAudience();
  const path = '/api/issues/' + copy.id;
  assert.equal(copy.audienceId, list.id);
  assert.equal(copy.inactivityDays, original.inactivityDays);
  assert.equal((await api(path + '/preflight')).eligible, 1);
  await api(
    path,
    { revision: copy.revision, audienceId: other.id },
    400,
    'PATCH',
  );
  await api(path + '/preflight?audienceId=' + other.id, undefined, 409);
  await api(path + '/send', { audienceId: other.id }, 409);
  const at = new Date(
    Date.parse((await api('/api/lab')).now) + 60_000,
  ).toISOString();
  await api(path + '/schedule', { audienceId: other.id, at }, 409);
  await api('/api/lab/fault', { email: eligible, mode: 'reject-once' });
  assert.equal((await api(path + '/send', {})).queued, 1);
  await tick();
  assert.equal((await report(copy.id)).recipients[0].status, 'failed');
  assert.equal((await api(path + '/retry', {})).queued, 1);
  await tick();
  const immediate = (await report(copy.id)).recipients;
  assert.deepEqual(
    immediate.map((row) => [row.email, row.status]),
    [[eligible, 'accepted']],
  );
  const retryMessage = (await api('/api/lab')).mailbox.find(
    (row) => row.deliveryId === immediate[0].id && row.result !== 'failed',
  );
  assert.match(retryMessage?.html, /href="[^"]+\/keep\/[^"]+"/);

  const scheduled = await inactivityDraft();
  const scheduledAt = new Date(
    Date.parse((await api('/api/lab')).now) + 60_000,
  ).toISOString();
  await api('/api/issues/' + scheduled.copy.id + '/schedule', {
    at: scheduledAt,
  });
  await tick(1);
  const deliveries = (await report(scheduled.copy.id)).recipients;
  assert.deepEqual(
    deliveries.map((row) => [row.email, row.status]),
    [[scheduled.eligible, 'accepted']],
  );
  const queuedMessage = (await api('/api/lab')).mailbox.find(
    (row) => row.deliveryId === deliveries[0].id,
  );
  assert.match(queuedMessage?.html, /href="[^"]+\/keep\/[^"]+"/);
  assert.notEqual(
    retryMessage.html.match(/\/keep\/[^"]+/)[0],
    queuedMessage.html.match(/\/keep\/[^"]+/)[0],
  );
});

test('legacy link migration retains issued actions without overriding newer consent', async () => {
  const list = await newAudience();
  const path = '/api/audiences/' + list.id;
  const pending = 'legacy-confirm@example.test';
  const inactive = 'legacy-keep@example.test';
  const current = new Date((await api('/api/clock')).now).getTime();
  const originalSend = new Date(current - 86400000).toISOString();
  const originalRemoval = new Date(current - 2 * 86400000).toISOString();
  const contactId = () => 'con_' + randomUUID().replaceAll('-', '');
  await api(path + '/import', {
    csv:
      'email,status,source,evidence,withdrawn_at\n' +
      pending +
      ',pending,signup_form,,\n' +
      inactive +
      ',unsubscribed,signup_form,' +
      proof +
      ',' +
      originalRemoval,
  });
  const token = randomUUID().replaceAll('-', '');
  const data = {
    links: [
      {
        email: pending,
        contactId: contactId(),
        confirmation: { token, sentAt: originalSend, count: 1 },
      },
      {
        email: inactive,
        contactId: contactId(),
        keep: true,
        inactiveAt: originalRemoval,
      },
    ],
  };
  const confirm = origin + '/api/confirm?token=' + token;
  const keep = origin + '/api/keep?c=' + data.links[1].contactId;
  const unsubscribe = origin + '/api/unsubscribe?c=' + data.links[1].contactId;
  assert.equal((await fetch(confirm)).status, 410);
  assert.deepEqual(await api(path + '/legacy-links', data), {
    matched: 2,
    unsubscribeLinks: 2,
    confirmationLinks: 1,
    keepLinks: 1,
  });
  assert.deepEqual(await api(path + '/legacy-links', data), {
    matched: 2,
    unsubscribeLinks: 0,
    confirmationLinks: 0,
    keepLinks: 0,
  });
  assert.equal((await fetch(confirm)).status, 200);
  assert.equal(
    (await members(list.id)).find((row) => row.email === pending).status,
    'pending',
  );
  assert.equal((await fetch(confirm, { method: 'POST' })).status, 200);
  assert.equal((await fetch(confirm, { method: 'POST' })).status, 410);
  assert.equal((await fetch(keep)).status, 200);
  assert.equal(
    (await members(list.id)).find((row) => row.email === inactive).status,
    'subscribed',
  );
  assert.equal(
    (
      await fetch(unsubscribe, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
      })
    ).status,
    200,
  );
  assert.equal((await fetch(keep)).status, 410);
  assert.equal(
    (await members(list.id)).find((row) => row.email === inactive).status,
    'unsubscribed',
  );
});
