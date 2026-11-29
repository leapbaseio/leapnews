import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  actionLink,
  assertReceipts,
  client,
  plusMinutes,
} from '../api/client.mjs';

const api = client(process.env.PILOT_URL);
const day = 1440;
const flowPath = (id) => '/api/flows/' + id;
const update = (flow, fields) =>
  api.patch(flowPath(flow.id), { revision: flow.revision, ...fields });
const start = (audienceId) =>
  api.post(
    '/api/flows',
    { audienceId, name: 'Welcome edits', starter: 'welcome' },
    201,
  );
const activities = (flow) => api.json(flowPath(flow.id) + '/activity');
const jobFor = async (flow, member) =>
  (await api.lab()).jobs.find(
    (job) => job.id === 'flow-' + flow.id + ':' + member.id,
  );
const copiesFor = async (member) =>
  (await api.lab()).mailbox.filter(
    (mail) => mail.kind === 'welcome' && mail.recipient === member.email,
  );
const forMember = async (step, member) =>
  (await api.report(step.issueId)).recipients.find(
    (row) => row.memberId === member.id,
  );

async function confirm(audience, label) {
  const email = label + '-' + randomUUID().slice(0, 8) + '@example.test';
  await api.signup(audience.id, email, '192.0.2.174');
  const confirmation = (await api.lab()).mailbox.find(
    (row) => row.recipient === email && row.kind === 'confirmation',
  );
  await api.request(actionLink(confirmation, 'confirm', api.origin), {
    method: 'POST',
  });
  return await api.member(audience.id, email);
}

test('reordering live welcome steps keeps both the booked time and each reader’s progress', async () => {
  const audience = await api.audience('Welcome reordering');
  let flow = await update(await start(audience.id), { status: 'live' });
  const [first, threeDays, second, fourDays, third, end] = flow.steps;
  const prior = await confirm(audience, 'original');
  await api.tick({});
  const { dueAt: firstDeadline, id: priorWake } = await jobFor(flow, prior);
  assert.equal((await copiesFor(prior)).length, 1);

  // Move a sent email after the consumed wait. A new reader sees the new order.
  flow = await update(flow, {
    steps: [threeDays, first, second, fourDays, third, end],
  });
  const later = await confirm(audience, 'new');
  await api.tick({});
  assert.equal((await copiesFor(later)).length, 0);
  assert.equal((await jobFor(flow, prior)).dueAt, firstDeadline);
  await api.tick({ minutes: 3 * day - 1 });
  assert.equal((await copiesFor(prior)).length, 1);
  await api.tick({ minutes: 1, limit: 0 });
  await Promise.all(
    Array.from({ length: 4 }, () => api.tick({ jobId: priorWake })),
  );
  await api.tick({});
  for (const member of [prior, later]) {
    const expected = await Promise.all(
      [first, second].map((step) => forMember(step, member)),
    );
    assertReceipts(
      await copiesFor(member),
      expected.map((row) => row.id),
    );
  }

  // Move an unsent email before the second booked wait. It remains due for both readers.
  const secondDeadline = plusMinutes(firstDeadline, 4 * day);
  flow = await update(flow, {
    steps: [third, threeDays, first, second, fourDays, end],
  });
  assert.equal((await jobFor(flow, prior)).dueAt, secondDeadline);
  assert.equal((await jobFor(flow, later)).dueAt, secondDeadline);
  await api.tick({ minutes: 4 * day - 1 });
  assert.equal((await copiesFor(prior)).length, 2);
  assert.equal((await copiesFor(later)).length, 2);
  await api.tick({ minutes: 1 });
  await api.tick({ jobId: priorWake });
  await api.tick({});
  assert.equal((await api.json(flowPath(flow.id))).completed, 2);
  for (const member of [prior, later]) {
    const expected = await Promise.all(
      [first, second, third].map((step) => forMember(step, member)),
    );
    assertReceipts(
      await copiesFor(member),
      expected.map((row) => row.id),
    );
    const activity = (await activities(flow)).filter(
      (row) => row.email === member.email,
    );
    assert.equal(activity.filter((row) => row.action === 'sent').length, 3);
    assert.equal(activity.filter((row) => row.action === 'waiting').length, 2);
  }
});

test('drafting a step stops unhanded copies and preserves accepted or uncertain receipts', async () => {
  const audience = await api.audience('Draft before handoff');
  let flow = await update(await start(audience.id), { status: 'live' });
  const [first, , second] = flow.steps;
  const queued = await confirm(audience, 'queued');
  const throttled = await confirm(audience, 'throttled');
  const accepted = await confirm(audience, 'accepted');
  const uncertain = await confirm(audience, 'uncertain');
  await api.fault(throttled.email, 'throttle-once');
  await api.fault(uncertain.email, 'timeout-after-accept');
  for (const member of [queued, throttled, accepted, uncertain]) {
    await api.tick({ jobId: (await jobFor(flow, member)).id });
    if (member.id === queued.id) continue;
    const { id } = await forMember(first, member);
    await api.tick({ jobId: 'delivery-' + id });
  }
  await api.tick({ jobId: (await jobFor(flow, throttled)).id });
  assert.ok((await jobFor(flow, throttled)).dueAt > (await api.lab()).now);
  const pending = await Promise.all(
    [queued, throttled].map((member) => forMember(first, member)),
  );
  assert.deepEqual(
    pending.map((row) => [row.status, row.attempts]),
    [
      ['queued', 0],
      ['queued', 1],
    ],
  );
  assert.equal((await copiesFor(queued)).length, 0);
  assert.equal((await copiesFor(throttled)).length, 0);
  assert.equal((await forMember(first, accepted)).status, 'accepted');
  assert.equal((await forMember(first, uncertain)).status, 'uncertain');

  flow = await update(flow, {
    steps: flow.steps.map((step) =>
      step.id === first.id ? { ...step, ready: false } : step,
    ),
  });
  for (const row of pending) {
    assert.equal(
      (await api.tick({ jobId: 'delivery-' + row.id })).job.status,
      'cancelled',
    );
  }
  assert.ok((await jobFor(flow, throttled)).dueAt <= (await api.lab()).now);

  // Re-enabling the email must not revive retired intents. It applies to future arrivals.
  flow = await update(flow, {
    steps: flow.steps.map((step) =>
      step.id === first.id ? { ...step, ready: true } : step,
    ),
  });
  const later = await confirm(audience, 'ready-again');
  await api.tick({});
  await api.tick({ minutes: 1 });
  assert.equal((await forMember(first, uncertain)).status, 'accepted');
  for (const row of pending) {
    assert.equal(
      (await api.tick({ jobId: 'delivery-' + row.id })).job.status,
      'cancelled',
    );
  }
  assert.equal((await copiesFor(queued)).length, 0);
  assert.equal((await copiesFor(throttled)).length, 0);
  for (const member of [accepted, uncertain, later]) {
    assertReceipts(await copiesFor(member), [
      (await forMember(first, member)).id,
    ]);
  }
  await api.tick({ minutes: 3 * day });
  const activity = await activities(flow);
  for (const member of [queued, throttled]) {
    assertReceipts(await copiesFor(member), [
      (await forMember(second, member)).id,
    ]);
    const skipped = activity.filter(
      (row) =>
        row.email === member.email &&
        row.stepId === first.id &&
        row.action === 'skipped',
    );
    assert.equal(skipped.length, 1);
    assert.match(skipped[0].detail, /marked draft before handoff/i);
  }
  await api.fault(uncertain.email, 'none');
});

test('trailing waits do not defer completion after the last email', async () => {
  const audience = await api.audience('Terminal waits');
  let flow = await api.post(
    '/api/flows',
    { audienceId: audience.id, name: 'Terminal waits', starter: 'blank' },
    201,
  );
  const insert = (kind) =>
    api.post(
      flowPath(flow.id) + '/steps',
      { kind, revision: flow.revision },
      201,
    );
  flow = await insert('email');
  const email = flow.steps[0];
  const draft = await api.json('/api/issues/' + email.issueId);
  await api.patch('/api/issues/' + email.issueId, {
    revision: draft.revision,
    subject: 'Welcome',
    content: { ...draft.content, title: 'Welcome' },
  });
  flow = await insert('delay');
  flow = await insert('delay');
  flow = await update(flow, {
    status: 'live',
    steps: flow.steps.map((step) =>
      step.id === email.id ? { ...step, ready: true } : step,
    ),
  });
  const member = await confirm(audience, 'terminal');
  await api.tick({});
  assertReceipts(await copiesFor(member), [
    (await forMember(email, member)).id,
  ]);
  assert.equal((await api.json(flowPath(flow.id))).completed, 1);
  assert.equal((await jobFor(flow, member)).status, 'done');
  const activity = await activities(flow);
  assert.equal(activity.filter((row) => row.action === 'waiting').length, 0);
  assert.equal(
    activity.find((row) => row.action === 'completed').stepId,
    flow.steps.at(-1).id,
  );
});

test('operator confirmation does not enroll people created by CSV', async () => {
  const audience = await api.audience('Imported confirmation provenance');
  const flow = await update(await start(audience.id), { status: 'live' });
  const imported = 'import-origin@example.test';
  const manual = 'manual-origin@example.test';
  await api.post('/api/audiences/' + audience.id + '/import', {
    csv: 'email,status,consent_source\n' + imported + ',pending,manual',
  });
  await api.post(
    '/api/audiences/' + audience.id + '/members',
    { email: manual },
    201,
  );
  assert.equal(
    (await api.post('/api/audiences/' + audience.id + '/remind')).sent,
    2,
  );
  for (const email of [imported, manual]) {
    const notice = (await api.lab()).mailbox.find(
      (row) => row.recipient === email && row.kind === 'confirmation',
    );
    await api.request(actionLink(notice, 'confirm', api.origin), {
      method: 'POST',
    });
    assert.equal((await api.member(audience.id, email)).status, 'subscribed');
  }
  await api.tick({});
  assert.equal((await api.member(audience.id, imported)).source, 'manual');
  assert.deepEqual(
    (await activities(flow))
      .filter((row) => row.action === 'enrolled')
      .map((row) => row.email),
    [manual],
  );
  assert.equal(
    (await copiesFor(await api.member(audience.id, imported))).length,
    0,
  );
  assert.equal(
    (await copiesFor(await api.member(audience.id, manual))).length,
    1,
  );
});

test('a bounce during an uncertain welcome handoff preserves the accepted step count', async () => {
  const audience = await api.audience('Welcome acceptance before exit');
  const flow = await update(await start(audience.id), { status: 'live' });
  const step = flow.steps[0];
  const member = await confirm(audience, 'welcome-bounce');
  await api.fault(member.email, 'timeout-after-accept');
  await api.tick({ jobId: (await jobFor(flow, member)).id });
  const delivery = await forMember(step, member);
  await api.tick({ jobId: 'delivery-' + delivery.id });
  const [mail] = await copiesFor(member);
  assert.ok(mail.providerId);
  const stamp = (await api.lab()).now;
  await api.providerEvent({
    eventId: randomUUID(),
    providerId: mail.providerId,
    type: 'hard-bounce',
    at: stamp,
  });
  await api.tick({});
  const activity = await activities(flow);
  assert.equal(
    activity.filter((row) => row.stepId === step.id && row.action === 'sent')
      .length,
    1,
  );
  assert.equal(activity.filter((row) => row.action === 'exited').length, 1);
  await api.tick({ minutes: 7 * day });
  assert.equal((await copiesFor(member)).length, 1);
});
