import assert from 'node:assert/strict';
import test from 'node:test';
import { actionLink, assertReceipts, client, plusMinutes } from './client.mjs';

assert.ok(
  process.env.PILOT_URL,
  'Run node scripts/verify.mjs api for a freshly migrated loopback instance.',
);
const api = client(process.env.PILOT_URL);

const listPath = (id) => `/api/audiences/${id}`;
const issuePath = (id) => `/api/issues/${id}`;
const flowPath = (id) => `/api/flows/${id}`;
const send = (issue, audience, from) =>
  api.post(issuePath(issue.id) + '/send', { audienceId: audience.id, from });
const jobOf = (jobs, delivery) =>
  jobs.find((job) => job.kind === 'delivery' && job.ref === delivery.id)?.id;

async function consentMail(email) {
  return (await api.lab()).mailbox.filter(
    (item) => item.kind === 'confirmation' && item.recipient === email,
  );
}

async function toggleFlow(flow, status) {
  return api.patch(flowPath(flow.id), { revision: flow.revision, status });
}

test('unsafe CSV rows and duplicate memberships cannot expand the sendable audience', async () => {
  const a = await api.audience('Acceptance · archived invitations');
  const b = await api.audience('Acceptance · formula round-trip');
  const csv = [
    '\uFEFFAddress;Given;Family;Claim;Signed;Proof',
    '  RECORD@EXAMPLE.TEST  ;"=1+1";"Neri, Jr.";Y;2029-12-13T08:00:00Z;"One signed card, marked ""yes"".\r\nFiled under winter proofs."',
    'short@example.test;Shay;Okafor;Y;;"  tiny  "',
    'drop@example.test;Evan;Wu;Y;;"Printed event sign-in, box checked."',
    'DROP@EXAMPLE.TEST;Evan;Wu;N;2029-12-04T08:00:00Z;',
    'skip@example.test;Ana;Duarte;omit;;',
    'not-a-mail;Kai;Ali;Y;;',
  ].join('\r\n');
  const fields = {
    csv,
    mapping: {
      email: 'Address',
      firstName: 'Given',
      lastName: 'Family',
      status: 'Claim',
      consentAt: 'Signed',
      evidence: 'Proof',
    },
    statusMapping: { Y: 'subscribed', N: 'unsubscribed', omit: 'skip' },
  };
  const preview = await api.post(listPath(a.id) + '/import', {
    ...fields,
    preview: true,
  });
  assert.equal(preview.invalid, 1);
  assert.equal(preview.added, 3);
  assert.equal(preview.rejected.length, 4);
  assert.deepEqual(await api.members(a.id), []);
  const result = await api.post(listPath(a.id) + '/import', fields);
  assert.equal(result.added, 3);
  assert.equal(result.invalid, 1);
  assert.equal(result.total, 6);
  const record = await api.member(a.id, 'record@example.test');
  assert.equal(record.status, 'subscribed');
  assert.equal(record.consentAt, '2029-12-13T08:00:00.000Z');
  assert.equal(record.lastName, 'Neri, Jr.');
  assert.match(record.evidence, /"yes"\.\r?\nFiled under winter proofs/);
  assert.equal(
    (await api.member(a.id, 'short@example.test')).status,
    'pending',
  );
  assert.equal(
    (await api.member(a.id, 'drop@example.test')).status,
    'unsubscribed',
  );
  await api.post(
    listPath(a.id) + '/members',
    { email: 'ReCoRd@example.test' },
    409,
  );
  const manual = await api.post(
    listPath(a.id) + '/members',
    { email: 'manual-api@example.test', firstName: 'Manual' },
    201,
  );
  assert.equal(manual.status, 'pending');
  assert.equal((await consentMail(manual.email)).length, 0);
  const paged = [];
  for (const page of [1, 2]) {
    const response = await api.request(
      listPath(a.id) + `/members?limit=2&page=${page}`,
    );
    assert.equal(response.headers.get('X-Total-Count'), '4');
    paged.push(...(await response.json()));
  }
  assert.equal(new Set(paged.map((member) => member.id)).size, 4);
  const response = await api.request(listPath(a.id) + '/export');
  assert.match(response.headers.get('Content-Type'), /^text\/csv/);
  const exported = await response.text();
  assert.ok(exported.includes(`"'=1+1"`));
  assert.match(exported, /"Printed event|"One signed card/);
  const imported = await api.post(listPath(b.id) + '/import', {
    csv: exported,
  });
  assert.equal(imported.added, 4);
  const restored = await api.member(b.id, record.email);
  for (const key of [
    'status',
    'firstName',
    'lastName',
    'consentAt',
    'evidence',
  ])
    assert.equal(restored[key], record[key]);
  const later = await api.importReaders(a.id, [
    ['drop@example.test', 'Brand new claim'],
    [record.email, 'Other name'],
  ]);
  assert.equal(later.suppressed, 1);
  assert.equal(later.unchanged, 1);
  assert.equal(
    (await api.member(a.id, record.email)).evidence,
    record.evidence,
  );
  const filler = Array.from(
    { length: 500 },
    (_, index) => `chunk-${index}@example.test`,
  ).join('\n');
  const chunk = { csv: `email\n${filler}`, status: 'pending' };
  await api.post(
    listPath(a.id) + '/import',
    { ...chunk, csv: chunk.csv + '\nlast-chunk@example.test' },
    413,
  );
  assert.equal((await api.members(a.id)).length, 4);
  assert.equal((await api.post(listPath(a.id) + '/import', chunk)).added, 500);
  const interruptedRetry = await api.post(listPath(a.id) + '/import', chunk);
  assert.equal(interruptedRetry.unchanged, 500);
  const draft = await api.issue(a.id, 'Scoped proof check');
  assert.equal((await send(draft, a)).queued, 1);
  await api.tick({});
  const report = await api.report(draft.id);
  assert.deepEqual(
    report.recipients.map((row) => [row.memberId, row.status]),
    [[record.id, 'accepted']],
  );
  assertReceipts(
    await api.mailFor(report.recipients.map((row) => row.id)),
    report.recipients.map((row) => row.id),
  );
});

test('signup cooldown, network budget, reminder cap and spent token boundaries', async () => {
  const a = await api.audience('Acceptance · public form');
  const signupEmail = 'public-api@example.test';
  const network = '192.0.2.31';
  const publicPage = await api.request(
    '/signup?' + new URLSearchParams({ audienceId: a.id }),
  );
  assert.ok((await publicPage.text()).includes(`value="${a.id}"`));
  const signup = await api.request('/api/subscribe', {
    body: { audienceId: a.id, email: ' PUBLIC-API@EXAMPLE.TEST ' },
    headers: { Origin: 'http://127.0.0.1:49162', 'CF-Connecting-IP': network },
  });
  assert.equal(signup.headers.get('Access-Control-Allow-Origin'), '*');
  const generic = await signup.json();
  assert.match(generic.message, /check your inbox/i);
  assert.deepEqual(
    await api.signup(a.id, 'bot-api@example.test', network, {
      website: 'robot',
    }),
    generic,
  );
  assert.equal(await api.member(a.id, 'bot-api@example.test'), undefined);
  await api.signup(a.id, 'not-an-email', network, {}, 400);
  assert.equal((await api.member(a.id, signupEmail)).status, 'pending');
  const initial = await consentMail(signupEmail);
  assert.equal(initial.length, 1);
  const token = actionLink(initial[0], 'confirm', api.origin);
  await api.request(token);
  assert.equal((await api.member(a.id, signupEmail)).status, 'pending');
  await api.tick({ minutes: 9, limit: 0 });
  assert.deepEqual(await api.signup(a.id, signupEmail, network), generic);
  assert.equal((await consentMail(signupEmail)).length, 1);
  await api.tick({ minutes: 1, limit: 0 });
  await api.signup(a.id, signupEmail, network);
  const resent = await consentMail(signupEmail);
  assert.equal(resent.length, 2);
  assert.equal(
    new Set(resent.map((item) => item.providerId)).size,
    2,
    'confirmation receipts are visible in the mailbox',
  );
  assert.ok(resent.every((item) => item.providerId && item.key && item.sender));
  const fresh = actionLink(resent[0], 'confirm', api.origin);
  assert.equal(fresh, token, 'a reminder preserves an active link');
  await api.request(token);
  await api.tick({ minutes: 7 * 1440, limit: 0 });
  await api.request(fresh, { method: 'POST', status: 410 });
  assert.equal((await api.member(a.id, signupEmail)).status, 'pending');

  const budget = '192.0.2.32';
  for (let call = 0; call < 10; call++)
    assert.deepEqual(await api.signup(a.id, signupEmail, budget), generic);
  await api.signup(a.id, 'over-budget@example.test', budget, {}, 429);
  assert.equal(await api.member(a.id, 'over-budget@example.test'), undefined);
  assert.deepEqual(await api.signup(a.id, signupEmail, '192.0.2.33'), generic);
  const now = await api.member(a.id, signupEmail);
  assert.equal(now.confirmationCount, 3);
  assert.equal(
    (await api.post(listPath(a.id) + '/remind', { memberId: now.id })).sent,
    0,
  );

  const manual = await api.post(
    listPath(a.id) + '/members',
    { email: 'remind-api@example.test' },
    201,
  );
  await api.fault(manual.email, 'reject-once');
  const failure = await api.post(listPath(a.id) + '/remind', {
    memberId: manual.id,
  });
  assert.equal(failure.failed, 1);
  assert.match(
    (await api.member(a.id, manual.email)).confirmationError,
    /reject/i,
  );
  assert.equal((await consentMail(manual.email)).length, 0);
  assert.equal(
    (await api.post(listPath(a.id) + '/remind', { memberId: manual.id })).sent,
    1,
  );
  await api.tick({ minutes: 1439, limit: 0 });
  assert.equal(
    (await api.post(listPath(a.id) + '/remind', { memberId: manual.id })).sent,
    0,
  );
  await api.tick({ minutes: 1, limit: 0 });
  const reminders = await Promise.all(
    Array.from({ length: 3 }, () =>
      api.post(listPath(a.id) + '/remind', { memberId: manual.id }),
    ),
  );
  assert.equal(
    reminders.reduce((sum, next) => sum + next.sent, 0),
    1,
  );
  await api.tick({ minutes: 1440, limit: 0 });
  assert.equal(
    (await api.post(listPath(a.id) + '/remind', { memberId: manual.id })).sent,
    1,
  );
  await api.tick({ minutes: 1440, limit: 0 });
  assert.equal(
    (await api.post(listPath(a.id) + '/remind', { memberId: manual.id })).sent,
    0,
  );
  assert.equal((await consentMail(manual.email)).length, 3);
  const confirmation = actionLink(
    (await consentMail(manual.email))[0],
    'confirm',
    api.origin,
  );
  const form = () =>
    fetch(confirmation, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
    });
  const outcomes = await Promise.all([form(), form(), form()]);
  assert.deepEqual(
    outcomes.map((result) => result.status).sort(),
    [200, 410, 410],
  );
  assert.equal(
    (await api.member(a.id, manual.email)).source,
    'operator-confirmation',
  );
});

test('same-instant rebooking invalidates stale generations and snapshots recipients when due', async () => {
  const a = await api.audience('Acceptance · scheduled proofs');
  const b = await api.audience('Acceptance · superseded booking');
  await api.importReaders(b.id, [['old-booking@example.test', 'Old']]);
  const draft = await api.issue(a.id, 'The booking at the same minute');
  const now = (await api.lab()).now;
  const due = plusMinutes(now, 12);
  const original = await api.post(issuePath(draft.id) + '/schedule', {
    audienceId: b.id,
    at: plusMinutes(now, 8),
  });
  assert.equal((await api.tick({ jobId: original.jobId })).early, true);
  const rescheduled = await api.post(issuePath(draft.id) + '/schedule', {
    audienceId: b.id,
    at: due,
  });
  await api.post(issuePath(draft.id) + '/unschedule');
  const sameInstant = await api.post(issuePath(draft.id) + '/schedule', {
    audienceId: a.id,
    at: due,
  });
  assert.equal(
    new Set([original.jobId, rescheduled.jobId, sameInstant.jobId]).size,
    3,
  );
  assert.equal(
    (await api.tick({ minutes: 11, jobId: original.jobId })).job.status,
    'cancelled',
  );
  assert.equal((await api.tick({ jobId: sameInstant.jobId })).early, true);
  assert.equal((await api.report(draft.id)).counts.total, 0);
  await api.importReaders(a.id, [['new-booking@example.test', 'New']]);
  await api.tick({ minutes: 1, limit: 0 });
  assert.equal(
    (await api.tick({ jobId: rescheduled.jobId })).job.status,
    'cancelled',
  );
  await Promise.all(
    Array.from({ length: 5 }, () => api.tick({ jobId: sameInstant.jobId })),
  );
  const report = await api.report(draft.id);
  assert.deepEqual(
    report.recipients.map((row) => [row.email, row.status]),
    [['new-booking@example.test', 'queued']],
  );
  await api.tick({});
  const delivery = report.recipients[0];
  assertReceipts(await api.mailFor([delivery.id]), [delivery.id]);
  assert.equal((await api.report(draft.id)).recipients[0].attempts, 1);
  assert.equal((await api.json(issuePath(draft.id))).status, 'sent');
});

test('a timeout outside the deduplication window stays uncertain until an authenticated event resolves it', async () => {
  const audience = await api.audience('Acceptance · acknowledgment window');
  const timed = 'expired-acknowledgment@example.test';
  const throttled = 'throttled-acknowledgment@example.test';
  await api.importReaders(audience.id, [
    [timed, 'Lee'],
    [throttled, 'Noor'],
  ]);
  const issue = await api.issue(
    audience.id,
    'Two different temporary failures',
  );
  const testAddress = 'isolated-test@example.test';
  const testReceipt = await api.post(issuePath(issue.id) + '/test', {
    email: testAddress,
  });
  const testMail = (await api.lab()).mailbox.find(
    (mail) => mail.id === testReceipt.id,
  );
  assert.equal(testMail.recipient, testAddress);
  assert.equal(testMail.kind, 'test');
  assert.equal(testMail.deliveryId, null);
  await api.request(actionLink(testMail, 'unsubscribe', api.origin), {
    method: 'POST',
    status: 404,
  });
  assert.equal((await api.report(issue.id)).counts.total, 0);
  assert.equal((await api.json(issuePath(issue.id))).status, 'draft');

  await api.fault(timed, 'timeout-after-accept');
  await api.fault(throttled, 'throttle-once');
  await send(issue, audience);
  await api.tick({});
  const first = await api.report(issue.id);
  const [uncertain, queued] = first.recipients;
  assert.deepEqual(
    first.recipients.map((row) => [row.email, row.status, row.attempts]),
    [
      [timed, 'uncertain', 1],
      [throttled, 'queued', 1],
    ],
  );
  const started = await api.mailFor([uncertain.id, queued.id]);
  assertReceipts(started, [uncertain.id]);
  await api.tick({ minutes: 1440 });
  const expired = await api.report(issue.id);
  assert.equal(expired.recipients[0].status, 'uncertain');
  assert.match(expired.recipients[0].detail, /deduplication window/i);
  assert.equal(expired.recipients[0].attempts, 1);
  assert.equal(expired.recipients[1].status, 'accepted');
  assert.equal(expired.recipients[1].attempts, 2);
  const finished = await api.mailFor([uncertain.id, queued.id]);
  assertReceipts(finished, [uncertain.id, queued.id]);
  assert.deepEqual(
    finished.find((row) => row.deliveryId === uncertain.id),
    started[0],
  );
  assert.equal((await api.post(issuePath(issue.id) + '/retry')).queued, 0);
  const match = {
    eventId: 'expired-acknowledgment-delivered',
    providerId: started[0].providerId,
    type: 'delivered',
    at: started[0].createdAt,
  };
  assert.equal((await api.providerEvent(match)).duplicate, false);
  const final = await api.report(issue.id);
  assert.equal(final.counts.uncertain, 0);
  assert.equal(final.counts.accepted, 2);
  assert.equal(final.counts.delivered, 1);
  assert.deepEqual(await api.mailFor([uncertain.id, queued.id]), finished);
});

test('broadcast freezes eligible IDs, individualized payloads and sender while queued work rechecks consent', async () => {
  const a = await api.audience('Acceptance · frozen circulation');
  const other = await api.audience('Acceptance · independent consent');
  const opted = 'opt-after-queue@example.test';
  const timed = 'timeout-after-queue@example.test';
  const rejected = 'rejected-after-queue@example.test';
  const accepted = 'accepted-after-queue@example.test';
  const excluded = 'pending-after-queue@example.test';
  await api.importReaders(a.id, [
    [opted, 'Sol'],
    [timed, ''],
    [rejected, 'Lin'],
    [accepted, '*Ink* <script>'],
    [excluded, 'Draft', 'pending'],
  ]);
  await api.importReaders(other.id, [[opted, 'Sol elsewhere']]);
  const originalConsent = await api.member(a.id, opted);
  const settings = await api.json('/api/settings');
  const from = 'verification-sender@example.test';
  await api.patch('/api/settings', {
    senders: [...settings.senders, { email: from, name: 'Original dispatch' }],
    publication: 'Before the queued handoff',
  });
  try {
    const intro = await api.issue(a.id, 'The prior consent check');
    const introResult = await send(intro, a);
    assert.equal(introResult.queued, 4);
    await api.tick({});
    const introRecipient = (await api.report(intro.id)).recipients.find(
      (row) => row.email === opted,
    );
    const priorMail = (await api.mailFor([introRecipient.id]))[0];
    const unsubscribe = actionLink(priorMail, 'unsubscribe', api.origin);
    assert.equal(
      priorMail.headers['List-Unsubscribe-Post'],
      'List-Unsubscribe=One-Click',
    );

    const draft = await api.issue(
      a.id,
      'For {{ first_name | default: "Studio friend" }}\nand {{unknown}}',
      {
        preheader: 'A picture for {{ first_name | you }} today',
      },
    );
    const starts = await Promise.all(
      Array.from({ length: 5 }, () => send(draft, a, from)),
    );
    assert.equal(starts.filter((row) => !row.duplicate).length, 1);
    assert.equal(
      starts.reduce((sum, row) => sum + row.queued, 0),
      4,
    );
    const intents = (await api.report(draft.id)).recipients;
    const byEmail = new Map(intents.map((row) => [row.email, row]));
    assert.deepEqual(
      [...byEmail.keys()].sort(),
      [accepted, opted, rejected, timed].sort(),
    );
    assert.equal(byEmail.get(opted).memberId, originalConsent.id);
    assert.equal((await api.mailFor(intents.map((row) => row.id))).length, 0);
    await api.request(unsubscribe);
    assert.equal((await api.member(a.id, opted)).status, 'subscribed');
    await api.request(unsubscribe, {
      method: 'POST',
      raw: 'List-Unsubscribe=One-Click',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    assert.equal((await api.member(a.id, opted)).status, 'unsubscribed');
    assert.equal((await api.member(other.id, opted)).status, 'subscribed');
    await api.importReaders(a.id, [['late-to-queue@example.test', 'Late']]);
    await api.fault(rejected, 'reject');
    await api.fault(timed, 'timeout-after-accept');
    await api.patch('/api/settings', {
      publication: 'After the queued handoff',
      senders: settings.senders,
    });
    const jobs = (await api.lab()).jobs;
    const acceptedJob = jobOf(jobs, byEmail.get(accepted));
    assert.ok(acceptedJob);
    await Promise.all(
      Array.from({ length: 8 }, () => api.tick({ jobId: acceptedJob })),
    );
    await api.tick({});
    const partial = await api.report(draft.id);
    assert.deepEqual(
      partial.recipients.map((row) => [row.email, row.status, row.attempts]),
      [
        [accepted, 'accepted', 1],
        [opted, 'skipped', 0],
        [rejected, 'failed', 1],
        [timed, 'uncertain', 1],
      ],
    );
    const partialMail = await api.mailFor(intents.map((row) => row.id));
    assertReceipts(partialMail, [
      byEmail.get(accepted).id,
      byEmail.get(timed).id,
    ]);
    const acceptedItem = partialMail.find(
      (item) => item.recipient === accepted,
    );
    const uncertainItem = partialMail.find((item) => item.recipient === timed);
    assert.match(acceptedItem.subject, /\*Ink\* <script> and \{\{unknown\}\}/);
    assert.doesNotMatch(acceptedItem.subject, /[\r\n]/);
    assert.ok(acceptedItem.html.includes('*Ink* &lt;script&gt;'));
    assert.doesNotMatch(acceptedItem.html, /<script>/i);
    assert.match(uncertainItem.subject, /Studio friend/);
    assert.match(uncertainItem.html, /A picture for you today/);
    assert.equal(acceptedItem.sender, from);
    assert.equal(
      acceptedItem.headers.From,
      'Original dispatch <verification-sender@example.test>',
    );
    assert.match(acceptedItem.html, /Before the queued handoff/);
    assert.doesNotMatch(acceptedItem.html, /After the queued handoff/);
    assert.notEqual(
      actionLink(acceptedItem, 'unsubscribe', api.origin),
      actionLink(uncertainItem, 'unsubscribe', api.origin),
    );
    await api.tick({ minutes: 1 });
    const reconciled = await api.report(draft.id);
    assert.equal(
      reconciled.recipients.find((row) => row.email === timed).providerId,
      uncertainItem.providerId,
    );
    assert.deepEqual(
      await api.mailFor(intents.map((row) => row.id)),
      partialMail,
    );
    assert.equal((await api.json(issuePath(draft.id))).status, 'sent');
    const fresh = await api.json(issuePath(draft.id));
    await api.patch(issuePath(draft.id), {
      revision: fresh.revision,
      preheader: 'Rewritten after acceptance',
    });
    await api.fault(rejected, 'none');
    const retries = await Promise.all(
      Array.from({ length: 3 }, () => api.post(issuePath(draft.id) + '/retry')),
    );
    assert.equal(
      retries.reduce((sum, result) => sum + result.queued, 0),
      1,
    );
    await api.tick({});
    const final = await api.report(draft.id);
    assert.deepEqual(
      final.recipients.map((row) => [row.email, row.status, row.attempts]),
      [
        [accepted, 'accepted', 1],
        [opted, 'skipped', 0],
        [rejected, 'accepted', 2],
        [timed, 'accepted', 2],
      ],
    );
    const finalMail = await api.mailFor(intents.map((row) => row.id));
    assertReceipts(
      finalMail,
      [accepted, rejected, timed].map((email) => byEmail.get(email).id),
    );
    const retriedItem = finalMail.find((item) => item.recipient === rejected);
    assert.match(retriedItem.html, /A picture for Lin today/);
    assert.doesNotMatch(retriedItem.html, /Rewritten after acceptance/);
    assert.equal(retriedItem.sender, acceptedItem.sender);

    await api.request(listPath(a.id) + '/members/' + originalConsent.id, {
      method: 'DELETE',
    });
    const reimport = await api.importReaders(a.id, [[opted, 'Reimport']]);
    assert.equal(reimport.suppressed, 1);
    const readded = await api.post(
      listPath(a.id) + '/members',
      { email: opted },
      201,
    );
    assert.equal(readded.status, 'unsubscribed');
    assert.notEqual(readded.id, originalConsent.id);
    await api.signup(a.id, opted, '192.0.2.61');
    const renewal = actionLink(
      (await consentMail(opted))[0],
      'confirm',
      api.origin,
    );
    assert.equal((await api.member(a.id, opted)).status, 'pending');
    await api.request(unsubscribe, { method: 'POST' });
    await api.request(renewal, { method: 'POST', status: 410 });
    assert.equal((await api.member(a.id, opted)).status, 'unsubscribed');
  } finally {
    await api.patch('/api/settings', {
      publication: settings.publication,
      senders: settings.senders,
    });
  }
});

test('only authenticated callbacks change metrics and permanent suppression survives future lists', async () => {
  const a = await api.audience('Acceptance · signed reports');
  const b = await api.audience('Acceptance · other list');
  const bounced = 'gone-after-event@example.test';
  const complained = 'reported-after-event@example.test';
  const healthy = 'healthy-after-event@example.test';
  const mailbox = [bounced, complained, healthy];
  for (const list of [a, b])
    await api.importReaders(
      list.id,
      mailbox.map((email) => [email, 'Reader']),
    );
  const draft = await api.issue(a.id, 'The mailing with delayed events');
  await send(draft, a);
  await api.tick({});
  const accepted = await api.report(draft.id);
  assert.equal(accepted.counts.accepted, 3);
  assert.equal(accepted.counts.delivered, 0);
  const rows = new Map(accepted.recipients.map((row) => [row.email, row]));
  const at = rows.get(bounced).acceptedAt;
  await api.tick({ minutes: 60, limit: 0 });
  const envelope = (await api.lab()).now;
  const event = (
    eventId,
    type,
    occurrence = plusMinutes(at, 20),
    row = rows.get(bounced),
  ) => ({ eventId, providerId: row.providerId, type, at: occurrence });
  await api.providerEvent(event('bad-signature-api', 'complaint'), {
    signature: '0'.repeat(64),
    status: 401,
  });
  await api.providerEvent(event('bad-bytes-api', 'complaint'), {
    raw: JSON.stringify(event('bad-bytes-api', 'hard-bounce')),
    status: 401,
  });
  await api.providerEvent(event('expired-envelope-api', 'hard-bounce'), {
    timestamp: plusMinutes(envelope, -6),
    status: 401,
  });
  await api.providerEvent(
    {
      ...event('out-of-publication-api', 'hard-bounce'),
      providerId: 'unrelated-synthetic-id',
    },
    { status: 404 },
  );
  await api.providerEvent(
    event('pre-handoff-api', 'click', plusMinutes(at, -1)),
    { status: 400 },
  );
  await api.providerEvent(
    event('future-occurrence-api', 'click', plusMinutes(envelope, 1)),
    { status: 400 },
  );
  assert.deepEqual((await api.report(draft.id)).counts, accepted.counts);
  assert.equal((await api.member(a.id, bounced)).status, 'subscribed');

  const click = event('click-seen-first-api', 'click', plusMinutes(at, 22));
  assert.equal((await api.providerEvent(click)).duplicate, false);
  assert.equal((await api.providerEvent(click)).duplicate, true);
  assert.equal(
    (await api.providerEvent({ ...click, type: 'complaint' })).duplicate,
    true,
  );
  await api.providerEvent(
    event('click-occurs-earlier-api', 'click', plusMinutes(at, 3)),
  );
  await api.providerEvent(event('open-api', 'open', plusMinutes(at, 4)));
  await api.providerEvent(
    event('soft-before-hard-api', 'soft-bounce', plusMinutes(at, 17)),
  );
  assert.equal((await api.member(b.id, bounced)).status, 'subscribed');
  const next = await api.issue(
    b.id,
    'Queue before the permanent provider result',
  );
  await send(next, b);
  await api.providerEvent(
    event('hard-after-soft-api', 'hard-bounce', plusMinutes(at, 21)),
  );
  await api.providerEvent(
    event('confirmed-late-api', 'delivered', plusMinutes(at, 2)),
  );
  await api.providerEvent(
    event(
      'complaint-api',
      'complaint',
      plusMinutes(at, 13),
      rows.get(complained),
    ),
  );
  await api.tick({});
  const metrics = await api.report(draft.id);
  assert.deepEqual(
    Object.fromEntries(
      [
        'accepted',
        'delivered',
        'clicked',
        'opened',
        'bounced',
        'complained',
      ].map((key) => [key, metrics.counts[key]]),
    ),
    {
      accepted: 3,
      delivered: 1,
      clicked: 1,
      opened: 1,
      bounced: 1,
      complained: 1,
    },
  );
  const stamped = metrics.recipients.find((row) => row.email === bounced);
  assert.equal(stamped.deliveredAt, plusMinutes(at, 2));
  assert.equal(stamped.clickedAt, plusMinutes(at, 3));
  assert.equal(stamped.softBouncedAt, plusMinutes(at, 17));
  assert.equal(stamped.hardBouncedAt, plusMinutes(at, 21));
  assert.equal(stamped.bounceType, 'hard-bounce');
  const queued = await api.report(next.id);
  assert.deepEqual(
    queued.recipients.map((row) => [row.email, row.status, row.attempts]),
    [
      [bounced, 'skipped', 0],
      [healthy, 'accepted', 1],
      [complained, 'skipped', 0],
    ],
  );
  assertReceipts(await api.mailFor(queued.recipients.map((row) => row.id)), [
    queued.recipients.find((row) => row.email === healthy).id,
  ]);
  for (const address of [bounced, complained]) {
    for (const list of [a, b]) {
      const current = await api.member(list.id, address);
      assert.ok(['bounced', 'unsubscribed'].includes(current.status));
      await api.request(listPath(list.id) + '/members/' + current.id, {
        method: 'DELETE',
      });
    }
  }
  const future = await api.audience(
    'Acceptance · newly created after suppression',
  );
  assert.equal(
    (
      await api.importReaders(future.id, [
        [bounced, 'New bounce'],
        [complained, 'New complaint'],
      ])
    ).suppressed,
    2,
  );
  await api.signup(future.id, bounced, '192.0.2.101');
  await api.signup(future.id, complained, '192.0.2.101');
  assert.deepEqual(await api.members(future.id), []);
  assert.equal((await consentMail(bounced)).length, 0);
  assert.equal((await consentMail(complained)).length, 0);
  const impossible = await api.issue(
    future.id,
    'No addresses should survive suppression',
  );
  await api.post(
    issuePath(impossible.id) + '/send',
    { audienceId: future.id },
    409,
  );
  assert.equal((await api.report(impossible.id)).counts.total, 0);
});

test('assistant and directory simulations enforce connection and explicit consent boundaries', async () => {
  const a = await api.audience('Acceptance · integration boundary');
  const flow = await toggleFlow(
    await api.post(
      '/api/flows',
      { name: 'Integration boundary', audienceId: a.id, starter: 'welcome' },
      201,
    ),
    'live',
  );
  const current = await api.issue(a.id, 'Notes kept in the editor');
  const settings = await api.json('/api/settings');
  const sourceIds = [];
  try {
    const source = await api.post(
      '/api/sources',
      {
        repo: 'https://github.com/Synthetic-Studio/Ink-Archive.git',
        branch: 'proofs',
      },
      201,
    );
    sourceIds.push(source.id);
    assert.equal(source.repo, 'synthetic-studio/ink-archive');
    await api.post(
      '/api/sources',
      { repo: 'Synthetic-Studio/Ink-Archive' },
      409,
    );
    const privateSource = await api.post(
      '/api/sources',
      { repo: 'synthetic-studio/private-press' },
      201,
    );
    sourceIds.push(privateSource.id);
    const failedSource = await api.post(
      '/api/sources',
      { repo: 'synthetic-studio/offline-press' },
      201,
    );
    sourceIds.push(failedSource.id);
    assert.equal(privateSource.status, 'private');
    assert.equal(failedSource.status, 'unavailable');
    await api.json(`/api/sources/${privateSource.id}/commits`, { status: 503 });
    await api.json(`/api/sources/${failedSource.id}/commits`, { status: 503 });
    const commits = await api.json(`/api/sources/${source.id}/commits`);
    assert.equal(commits.length, 3);
    assert.deepEqual(
      await api.json(`/api/sources/${source.id}/commits?q=${commits[0].sha}`),
      [commits[0]],
    );
    const ask = {
      issue: current,
      prompt: 'Draft a digest from the selected repository.',
      mode: 'draft',
      sourceIds: [source.id],
    };
    const proposal = await api.post('/api/assistant', ask);
    assert.ok(proposal.sources.some((value) => value.includes(commits[0].sha)));
    assert.match(proposal.issue.content.title, /ink archive/i);
    assert.deepEqual(
      (await api.json(issuePath(current.id))).content,
      current.content,
    );
    assert.equal(
      (await api.json(issuePath(current.id) + '/assistant')).length,
      1,
    );
    await api.post(
      '/api/assistant',
      { ...ask, sourceIds: ['not-configured'] },
      400,
    );
    await api.post(
      '/api/assistant',
      { ...ask, issue: { ...current, revision: current.revision - 1 } },
      409,
    );
    await api.patch('/api/settings', {
      assistantAvailable: false,
      githubEnabled: false,
      crmAvailable: false,
    });
    await api.post('/api/assistant', ask, 503);
    await api.json(`/api/sources/${source.id}/commits`, { status: 503 });
    await api.json('/api/crm/contacts', { status: 503 });
    assert.equal(
      (await api.json(issuePath(current.id) + '/assistant')).length,
      1,
    );
    const edited = await api.patch(issuePath(current.id), {
      revision: current.revision,
      preheader: 'Manual editing remained available.',
    });
    assert.equal(edited.preheader, 'Manual editing remained available.');

    await api.patch('/api/settings', { crmAvailable: true, crmEnabled: true });
    const crm = await api.json(`/api/crm/contacts?audienceId=${a.id}&q=Mira`);
    assert.equal(crm.total, 1);
    const eligible = crm.contacts[0];
    await api.post(
      listPath(a.id) + '/import-crm',
      { ids: [eligible.id], evidence: 'too little' },
      400,
    );
    assert.equal(await api.member(a.id, eligible.email), undefined);
    const withheld = (await api.json('/api/crm/contacts?q=withdrawn'))
      .contacts[0];
    const result = await api.post(listPath(a.id) + '/import-crm', {
      ids: [eligible.id, withheld.id, 'missing-contact'],
      evidence:
        'Reader elected to receive this publication in the synthetic form.',
    });
    assert.equal(result.added, 1);
    assert.equal(result.invalid, 1);
    assert.equal(result.rejected.length, 2);
    const imported = await api.member(a.id, eligible.email);
    assert.equal(imported.source, 'crm');
    assert.equal(imported.status, 'subscribed');
    assert.equal(await api.member(a.id, withheld.email), undefined);
    await api.tick({});
    assert.equal((await api.json(flowPath(flow.id))).enrolled, 0);
    assert.deepEqual(await api.json(flowPath(flow.id) + '/activity'), []);
  } finally {
    for (const id of sourceIds)
      await api.request(`/api/sources/${id}`, { method: 'DELETE' });
    await api.patch('/api/settings', {
      assistantAvailable: settings.assistantAvailable,
      githubEnabled: settings.githubEnabled,
      crmAvailable: settings.crmAvailable,
      crmEnabled: settings.crmEnabled,
    });
  }
});
