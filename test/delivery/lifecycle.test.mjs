import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import test from 'node:test';

const origin = process.env.PILOT_URL;
assert.ok(origin, 'Set PILOT_URL to the isolated local Worker.');
const day = 1440;

async function api(
  path,
  input,
  method = input === undefined ? 'GET' : 'POST',
  expected,
) {
  const response = await fetch(origin + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  const result = await response.json();
  if (expected) assert.equal(response.status, expected, JSON.stringify(result));
  else
    assert.ok(response.ok, method + ' ' + path + ' ' + JSON.stringify(result));
  return result;
}

const lab = () => api('/api/lab');
const tick = (minutes = 0, options = {}) =>
  api('/api/lab/tick', { minutes, ...options });
const fault = (email, mode) => api('/api/lab/fault', { email, mode });
const results = (id) => api(`/api/issues/${id}/report`);
const newAddress = (prefix, key) => prefix + '-' + key + '@example.test';

async function audience() {
  const key = randomUUID().slice(0, 12);
  const list = await api('/api/audiences', {
    name: 'Delivery verification ' + key,
  });
  return { ...list, key };
}

async function issue(audienceId, title) {
  const created = await api('/api/issues', { audienceId, subject: title });
  const content = {
    title,
    eyebrow: '',
    deck: '',
    blocks: [
      { id: 'sample-body', kind: 'text', text: 'Hello {{first_name|reader}}.' },
    ],
  };
  return await api(
    `/api/issues/${created.id}`,
    { revision: created.revision, content, subject: title },
    'PATCH',
  );
}

async function signup(list, prefix) {
  const email = newAddress(prefix, list.key);
  await api('/api/subscribe', {
    audienceId: list.id,
    email,
    firstName: prefix,
  });
  const message = (await lab()).mailbox.find(
    (item) => item.recipient === email && item.kind === 'confirmation',
  );
  assert.ok(message?.html);
  const link = message.html.match(
    /https?:\/\/[^"'\s<]+\/confirm\/[^"'\s<]+/i,
  )?.[0];
  assert.ok(link, message.html);
  const before = await fetch(link);
  assert.ok(before.ok);
  const confirmed = await fetch(link, {
    method: 'POST',
    body: new URLSearchParams(),
  });
  assert.ok(confirmed.ok, await confirmed.text());
  const member = (await api(`/api/audiences/${list.id}/members`)).find(
    (item) => item.email === email,
  );
  assert.equal(member?.status, 'subscribed');
  return member;
}

function captured(mailbox, deliveryId) {
  return mailbox.filter((message) => message.deliveryId === deliveryId);
}

async function event(deliveryId, type, at, eventId = randomUUID()) {
  return await api('/api/lab/event', { eventId, deliveryId, type, at });
}

test('one broadcast snapshot survives concurrent starts, withdrawals, partial failure and uncertain acceptance', async () => {
  const list = await audience();
  const normal = await signup(list, 'normal');
  const failed = await signup(list, 'failed');
  const uncertain = await signup(list, 'uncertain');
  const withdrawn = await signup(list, 'withdrawn');
  const original = await issue(list.id, 'Frozen approval ' + list.key);
  const withdrawalProof = await issue(list.id, 'Withdrawal proof ' + list.key);
  await api(`/api/issues/${withdrawalProof.id}/send`, { audienceId: list.id });
  await tick();
  const proof = (await results(withdrawalProof.id)).recipients.find(
    (row) => row.memberId === withdrawn.id,
  );
  const listUrl = captured((await lab()).mailbox, proof.id)[0].headers[
    'List-Unsubscribe'
  ].slice(1, -1);
  await fault(failed.email, 'reject-once');
  await fault(uncertain.email, 'timeout-after-accept');
  const starts = await Promise.all(
    Array.from({ length: 3 }, () =>
      api(`/api/issues/${original.id}/send`, { audienceId: list.id }),
    ),
  );
  assert.equal(starts.filter((run) => !run.duplicate).length, 1);
  assert.equal(
    starts.reduce((sum, run) => sum + run.queued, 0),
    4,
  );
  const before = await results(original.id);
  assert.equal(before.counts.queued, 4);
  const editable = await api(`/api/issues/${original.id}`);
  const changed = await api(
    `/api/issues/${original.id}`,
    {
      revision: editable.revision,
      content: { ...editable.content, title: 'New editor revision' },
      subject: 'New editor revision',
    },
    'PATCH',
  );
  assert.notEqual(changed.subject, original.subject);
  assert.equal((await fetch(listUrl)).status, 200);
  assert.equal(
    (await api(`/api/audiences/${list.id}/members`)).find(
      (row) => row.id === withdrawn.id,
    ).status,
    'subscribed',
  );
  assert.ok(
    (
      await fetch(listUrl, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
      })
    ).ok,
  );
  await signup(list, 'late');
  await tick();
  const partial = await results(original.id);
  assert.deepEqual(
    partial.recipients.map((row) => [row.memberId, row.status]).sort(),
    [
      [normal.id, 'accepted'],
      [failed.id, 'failed'],
      [uncertain.id, 'uncertain'],
      [withdrawn.id, 'skipped'],
    ].sort(),
  );
  assert.equal(partial.counts.accepted, 1);
  assert.equal(partial.counts.uncertain, 1);
  assert.equal((await api(`/api/issues/${original.id}/retry`, {})).queued, 1);
  await tick(1);
  const completed = await results(original.id);
  assert.equal(completed.counts.accepted, 3);
  assert.equal(completed.counts.skipped, 1);
  assert.equal((await api(`/api/issues/${original.id}`)).status, 'sent');
  const outbox = (await lab()).mailbox;
  for (const row of completed.recipients) {
    const seen = captured(outbox, row.id);
    assert.equal(seen.length, row.status === 'accepted' ? 1 : 0);
    if (seen.length) {
      assert.equal(seen[0].providerId, row.providerId);
      assert.equal(seen[0].key, row.id);
      assert.equal(seen[0].subject, original.subject);
      assert.match(seen[0].html, new RegExp(row.email.split('-')[0], 'i'));
    }
  }
  await fault(uncertain.email, 'none');
  const target = completed.recipients.find(
    (row) => row.memberId === uncertain.id,
  );
  const at = (await lab()).now;
  const click = await event(target.providerId, 'click', at);
  assert.equal(
    (await event(target.providerId, 'click', at, click.eventId)).duplicate,
    true,
  );
  await event(target.id, 'delivered', captured(outbox, target.id)[0].createdAt);
  await event(target.id, 'click', at);
  const measured = await results(original.id);
  assert.equal(measured.counts.clicked, 1);
  assert.equal(measured.counts.delivered, 1);
  assert.equal(
    measured.recipients.find((row) => row.id === target.id).acceptedAt,
    captured(outbox, target.id)[0].createdAt,
  );
});

test('a cancelled same-instant booking and early job replay do not select recipients', async () => {
  const list = await audience();
  const original = await issue(list.id, 'Same instant ' + list.key);
  const now = (await lab()).now;
  const at = new Date(Date.parse(now) + 60_000).toISOString();
  const first = await api(`/api/issues/${original.id}/schedule`, {
    audienceId: list.id,
    at,
  });
  assert.equal((await tick(0, { jobId: first.jobId })).early, true);
  await api(`/api/issues/${original.id}/unschedule`, {});
  const second = await api(`/api/issues/${original.id}/schedule`, {
    audienceId: list.id,
    at,
  });
  assert.notEqual(second.jobId, first.jobId);
  const member = await signup(list, 'confirmed-after-schedule');
  assert.equal((await tick(1, { jobId: first.jobId })).job.status, 'cancelled');
  assert.equal((await results(original.id)).counts.total, 0);
  assert.equal((await tick(0, { jobId: second.jobId })).job.status, 'done');
  await tick(0, { jobId: second.jobId });
  await tick();
  const { recipients } = await results(original.id);
  assert.equal(recipients.length, 1);
  assert.equal(recipients[0].memberId, member.id);
  assert.equal(captured((await lab()).mailbox, recipients[0].id).length, 1);
});

test('expired reconciliation retains one accepted simulation and authenticates later callbacks', async () => {
  const list = await audience();
  const member = await signup(list, 'expired');
  const original = await issue(list.id, 'Expired acknowledgment ' + list.key);
  await fault(member.email, 'timeout-after-accept');
  await api(`/api/issues/${original.id}/send`, {});
  await tick();
  await tick(day);
  const stopped = (await results(original.id)).recipients[0];
  assert.equal(stopped.status, 'uncertain');
  assert.equal(stopped.attempts, 1);
  const copy = captured((await lab()).mailbox, stopped.id);
  assert.equal(copy.length, 1);
  const timestamp = (await lab()).now;
  const body = JSON.stringify({
    eventId: randomUUID(),
    deliveryId: stopped.id,
    type: 'delivered',
    at: copy[0].createdAt,
  });
  const sign = (at) =>
    createHmac('sha256', 'leapnews.local.adapter.v1')
      .update(at + '.' + body)
      .digest('hex');
  const request = async (at, signature) =>
    await fetch(origin + '/api/provider/events', {
      method: 'POST',
      body,
      headers: { 'X-Pilot-Timestamp': at, 'X-Pilot-Signature': signature },
    });
  assert.equal((await request(timestamp, 'abc')).status, 401);
  assert.equal(
    (await request(copy[0].createdAt, sign(copy[0].createdAt))).status,
    401,
  );
  assert.equal((await request(timestamp, sign(timestamp))).status, 200);
  assert.equal((await results(original.id)).counts.delivered, 1);
  await event(stopped.id, 'soft-bounce');
  await event(stopped.id, 'hard-bounce');
  await event(stopped.id, 'delivered');
  assert.equal(
    (await results(original.id)).recipients[0].bounceType,
    'hard-bounce',
  );
  assert.equal(
    (await api(`/api/audiences/${list.id}/members`))[0].status,
    'bounced',
  );
  await fault(member.email, 'none');
});

test('a live email edited back to a placeholder is skipped with its content problem', async () => {
  const list = await audience();
  const flow = await api('/api/flows', {
    name: 'Live edit',
    audienceId: list.id,
    starter: 'welcome',
  });
  const path = '/api/flows/' + flow.id;
  await api(path, { status: 'live', revision: flow.revision }, 'PATCH');
  const step = flow.steps[0];
  const email = await api('/api/issues/' + step.issueId);
  await api(
    '/api/issues/' + email.id,
    { subject: 'Untitled issue', revision: email.revision },
    'PATCH',
  );
  const reader = await signup(list, 'live-edit');
  await tick();
  assert.equal(
    (await api(path)).steps[0].emailProblem,
    'Add a subject to this email.',
  );
  assert.equal(
    (await api(path + '/activity')).find(
      (event) =>
        event.stepId === step.id &&
        event.action === 'skipped' &&
        event.email === reader.email,
    )?.detail,
    'Add a subject to this email.',
  );
  assert.equal((await results(email.id)).recipients.length, 0);
});

test('welcome mail advances on days zero, three, and seven and pauses at a booked deadline', async () => {
  const list = await audience();
  const start = await api('/api/flows', {
    name: 'Welcome ' + list.key,
    audienceId: list.id,
    starter: 'welcome',
  });
  assert.deepEqual(
    start.steps.map((step) => step.kind),
    ['email', 'delay', 'email', 'delay', 'email', 'end'],
  );
  let flow = await api(
    `/api/flows/${start.id}`,
    { status: 'live', revision: start.revision },
    'PATCH',
  );
  const member = await signup(list, 'welcome');
  const welcomeCopies = async () =>
    (await lab()).mailbox.filter(
      (row) => row.kind === 'welcome' && row.recipient === member.email,
    );
  await tick();
  assert.equal((await welcomeCopies()).length, 1);
  flow = await api(
    `/api/flows/${start.id}`,
    { status: 'paused', revision: flow.revision },
    'PATCH',
  );
  await tick(3 * day);
  assert.equal((await welcomeCopies()).length, 1);
  flow = await api(
    `/api/flows/${start.id}`,
    { status: 'live', revision: flow.revision },
    'PATCH',
  );
  await tick();
  assert.equal((await welcomeCopies()).length, 2);
  await tick(4 * day);
  const copies = await welcomeCopies();
  assert.equal(copies.length, 3);
  assert.equal(new Set(copies.map((copy) => copy.deliveryId)).size, 3);
  assert.equal((await api(`/api/flows/${start.id}`)).completed, 1);
  assert.equal(
    (await api(`/api/flows/${start.id}/activity`)).filter(
      (row) => row.action === 'sent',
    ).length,
    3,
  );
});

test('inactivity review requires delivery history and only sweeps silent, delivered readers', async () => {
  const list = await audience();
  const people = {};
  for (const role of [
    'alive',
    'keep',
    'engaged',
    'temporary',
    'silent',
    'optout',
  ]) {
    people[role] = await signup(list, role);
  }
  let seedReceipt;
  for (let edition = 1; edition <= 5; edition++) {
    const newsletter = await issue(list.id, 'Inactivity history ' + edition);
    await api(`/api/issues/${newsletter.id}/send`, {});
    await tick();
    for (const recipient of (await results(newsletter.id)).recipients) {
      await event(recipient.id, 'delivered');
      if (recipient.memberId === people.alive.id) seedReceipt = recipient.id;
    }
    await tick(1);
  }
  const view = () => api(`/api/audiences/${list.id}/inactivity?days=30`);
  assert.equal((await view()).eligible, 0);
  await tick(31 * day);
  assert.equal((await view()).ready, false);
  await event(seedReceipt, 'open');
  assert.equal((await view()).ready, true);
  assert.equal((await view()).eligible, 5);
  const ask = await api(`/api/audiences/${list.id}/inactivity`, { days: 30 });
  assert.equal(ask.inactivityDays, 30);
  await api(`/api/issues/${ask.id}/send`, {});
  await tick();
  const delivery = await results(ask.id);
  assert.equal(delivery.counts.accepted, 5, JSON.stringify(delivery));
  const byEmail = new Map(
    delivery.recipients.map((recipient) => [recipient.email, recipient]),
  );
  const messages = (await lab()).mailbox;
  const urls = {};
  for (const role of ['keep', 'engaged', 'temporary', 'silent', 'optout']) {
    const row = byEmail.get(people[role].email);
    await event(row.id, 'delivered');
    const mail = captured(messages, row.id)[0];
    urls[role] = {
      keep: mail.html.match(/https?:\/\/[^"'\s<]+\/keep\/[^"'\s<]+/i)?.[0],
      optout: mail.headers['List-Unsubscribe'].slice(1, -1),
    };
    assert.ok(urls[role].keep);
  }
  assert.equal((await view()).waiting, 5);
  assert.equal((await fetch(urls.keep.keep)).status, 200);
  await event(byEmail.get(people.engaged.email).id, 'click');
  await event(byEmail.get(people.temporary.email).id, 'soft-bounce');
  await tick(9 * day);
  assert.equal((await view()).removed, 0);
  await tick(day);
  await tick();
  assert.equal((await view()).removed, 2);
  assert.ok(
    (
      await fetch(urls.optout.optout, {
        method: 'POST',
        body: new URLSearchParams(),
      })
    ).ok,
  );
  assert.equal((await fetch(urls.optout.keep)).status, 410);
  assert.equal((await fetch(urls.silent.keep)).status, 200);
  const peopleAfter = Object.fromEntries(
    (await api(`/api/audiences/${list.id}/members`)).map((reader) => [
      reader.email,
      reader.status,
    ]),
  );
  for (const [role, reader] of Object.entries(people)) {
    assert.equal(
      peopleAfter[reader.email],
      role === 'optout' ? 'unsubscribed' : 'subscribed',
    );
  }
});

test('inserting after the confirmation trigger and appending before End have distinct positions', async () => {
  const list = await audience();
  const flow = await api('/api/flows', {
    name: 'Insertion ' + list.key,
    audienceId: list.id,
    starter: 'welcome',
  });
  const first = await api(`/api/flows/${flow.id}/steps`, {
    kind: 'delay',
    minutes: 5,
    afterId: null,
    revision: flow.revision,
  });
  assert.equal(first.steps[0].kind, 'delay');
  assert.equal(first.steps[0].minutes, 5);
  assert.deepEqual(
    first.steps.slice(1).map((step) => step.id),
    flow.steps.map((step) => step.id),
  );
  const appended = await api(`/api/flows/${flow.id}/steps`, {
    kind: 'email',
    revision: first.revision,
  });
  assert.deepEqual(
    appended.steps.slice(0, -2).map((step) => step.id),
    first.steps.slice(0, -1).map((step) => step.id),
  );
  assert.equal(appended.steps.at(-2).kind, 'email');
  assert.equal(appended.steps.at(-2).ready, true);
  assert.equal(
    appended.steps.at(-2).emailProblem,
    'Add a subject to this email.',
  );
  await api(
    '/api/flows/' + flow.id,
    { status: 'live', revision: appended.revision },
    'PATCH',
    409,
  );
  assert.equal(appended.steps.at(-1).id, first.steps.at(-1).id);
});

test('removing a live email atomically retires unsent delivery while preserving prior handoff facts', async () => {
  const list = await audience();
  const flow = await api('/api/flows', {
    name: 'Removal ' + list.key,
    audienceId: list.id,
    starter: 'welcome',
  });
  const active = await api(
    `/api/flows/${flow.id}`,
    { status: 'live', revision: flow.revision },
    'PATCH',
  );
  const first = active.steps[0];
  const people = {};
  for (const role of ['queued', 'accepted', 'uncertain']) {
    const member = await signup(list, role);
    const job = (await lab()).jobs.find(
      (row) => row.kind === 'flow' && row.ref === flow.id + ':' + member.id,
    );
    await tick(0, { jobId: job.id });
    const row = (await results(first.issueId)).recipients.find(
      (recipient) => recipient.memberId === member.id,
    );
    people[role] = { ...row, jobId: 'delivery-' + row.id };
  }
  await fault(people.uncertain.email, 'timeout-after-accept');
  await tick(0, { jobId: people.accepted.jobId });
  await tick(0, { jobId: people.uncertain.jobId });
  const before = await results(first.issueId);
  assert.deepEqual(
    Object.fromEntries(before.recipients.map((row) => [row.id, row.status])),
    {
      [people.queued.id]: 'queued',
      [people.accepted.id]: 'accepted',
      [people.uncertain.id]: 'uncertain',
    },
  );
  const updated = await api(
    `/api/flows/${flow.id}`,
    { steps: active.steps.slice(1), revision: active.revision },
    'PATCH',
  );
  assert.equal(updated.steps[0].kind, 'delay');
  await api(`/api/issues/${first.issueId}`, undefined, 'GET', 404);
  const retired = (await api(`/api/flows/${flow.id}/activity`)).find(
    (row) =>
      row.stepId === first.id &&
      row.email === people.queued.email &&
      row.action === 'skipped',
  );
  assert.equal(retired.detail, 'Step removed before handoff.');
  assert.equal(
    (await tick(0, { jobId: people.queued.jobId })).job.status,
    'cancelled',
  );
  assert.equal(captured((await lab()).mailbox, people.queued.id).length, 0);
  for (const role of ['accepted', 'uncertain']) {
    const outcome = await event(people[role].id, 'delivered');
    assert.equal(outcome.deliveryId, people[role].id);
    assert.equal(captured((await lab()).mailbox, people[role].id).length, 1);
  }
  await tick(1);
  const audit = await api(`/api/flows/${flow.id}/activity`);
  assert.deepEqual(
    audit.filter(
      (row) =>
        row.stepId === first.id &&
        row.email === people.queued.email &&
        row.action === 'skipped',
    ),
    [retired],
  );
  assert.equal(
    audit.filter((row) => row.stepId === first.id && row.action === 'sent')
      .length,
    2,
  );
  await fault(people.uncertain.email, 'none');
});

test('removing a booked wait and its future email forwards the reader at the original deadline', async () => {
  const list = await audience();
  const flow = await api('/api/flows', {
    name: 'Booked wait ' + list.key,
    audienceId: list.id,
    starter: 'welcome',
  });
  const active = await api(
    `/api/flows/${flow.id}`,
    { status: 'live', revision: flow.revision },
    'PATCH',
  );
  const reader = await signup(list, 'waiting');
  await tick();
  const [first, wait, future, followingWait, final] = active.steps;
  const booked = (await lab()).jobs.find(
    (row) => row.kind === 'flow' && row.ref === flow.id + ':' + reader.id,
  );
  const edited = await api(
    `/api/flows/${flow.id}`,
    {
      steps: active.steps.filter(
        (step) => step.id !== wait.id && step.id !== future.id,
      ),
      revision: active.revision,
    },
    'PATCH',
  );
  assert.deepEqual(
    edited.steps.slice(0, 3).map((step) => step.id),
    [first.id, followingWait.id, final.id],
  );
  await api(`/api/issues/${future.issueId}`, undefined, 'GET', 404);
  assert.equal(
    (await lab()).jobs.find((row) => row.id === booked.id).dueAt,
    booked.dueAt,
  );
  const copies = async () =>
    (await lab()).mailbox.filter(
      (row) => row.recipient === reader.email && row.kind === 'welcome',
    );
  await tick(3 * day - 1);
  assert.equal((await copies()).length, 1);
  await tick(1);
  const nextWait = (await lab()).jobs.find((row) => row.id === booked.id);
  assert.equal(
    Date.parse(nextWait.dueAt) - Date.parse(booked.dueAt),
    4 * day * 60_000,
  );
  await tick(4 * day);
  assert.equal((await copies()).length, 2);
  const finalReceipt = (await results(final.issueId)).recipients[0];
  assert.equal(finalReceipt.memberId, reader.id);
  assert.equal(captured(await copies(), finalReceipt.id).length, 1);
  assert.equal((await api(`/api/flows/${flow.id}`)).completed, 1);
});
