import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { client, plusMinutes } from '../api/client.mjs';

const api = client(process.env.PILOT_URL);
const day = 1440;
const event = (deliveryId, type, at) =>
  api.post('/api/lab/event', { deliveryId, type, at, eventId: randomUUID() });

test('inactivity uses the chosen tracking window and awaits only confirmed deliveries', async () => {
  const list = await api.audience('Inactivity delivery evidence');
  const address = (label) => label + '-inactivity-evidence@example.test';
  const labels = ['opener', 'prompt', 'late', 'no-event', 'retried'];
  await api.importReaders(
    list.id,
    labels.map((label) => [address(label), label]),
  );
  let opener;
  for (let edition = 1; edition <= 5; edition++) {
    const issue = await api.issue(list.id, 'Evidence edition ' + edition);
    await api.post('/api/issues/' + issue.id + '/send');
    await api.tick({});
    for (const recipient of (await api.report(issue.id)).recipients) {
      await event(recipient.id, 'delivered');
      if (recipient.email === address('opener')) opener = recipient.id;
    }
    await api.tick({ minutes: 1 });
  }

  await api.tick({ minutes: 40 * day });
  await event(opener, 'open');
  await api.tick({ minutes: 31 * day });
  const reviewPath = '/api/audiences/' + list.id + '/inactivity';
  const review = (days = 60) => api.json(reviewPath + '?days=' + days);
  assert.equal((await review(30)).ready, false);
  assert.equal((await review()).ready, true);
  assert.equal((await review()).eligible, 4);
  const ask = await api.post(reviewPath, { days: 60 }, 201);
  const issuePath = '/api/issues/' + ask.id;
  assert.equal((await api.json(issuePath + '/preflight')).eligible, 4);
  await api.fault(address('retried'), 'reject-once');
  await api.post(issuePath + '/send');

  assert.equal(
    (await review()).waiting,
    0,
    'Queued attempts do not count as awaiting',
  );
  await api.tick({});
  const recipients = Object.fromEntries(
    (await api.report(ask.id)).recipients.map((row) => [row.email, row]),
  );
  const receipt = (label) => recipients[address(label)].id;
  assert.equal(
    (await review()).waiting,
    0,
    'Provider acceptance alone does not count as confirmed delivery',
  );
  assert.equal((await review()).earliest, null);

  const sentAt = (await api.lab()).now;
  await event(receipt('prompt'), 'delivered');
  assert.equal((await review()).waiting, 1);
  assert.equal((await review()).earliest, plusMinutes(sentAt, 10 * day));
  await api.tick({ minutes: 9 * day });
  await event(receipt('late'), 'delivered');
  assert.equal((await review()).waiting, 2);
  await api.tick({ minutes: day });
  assert.equal((await review()).waiting, 1);
  assert.equal((await review()).removed, 1);
  assert.equal((await review()).earliest, plusMinutes(sentAt, 19 * day));
  assert.equal(
    (await api.member(list.id, address('prompt'))).status,
    'unsubscribed',
  );
  assert.equal(
    (await api.member(list.id, address('late'))).status,
    'subscribed',
  );
  assert.equal(
    (await api.member(list.id, address('no-event'))).status,
    'subscribed',
  );
  assert.equal(
    (await review()).eligible,
    2,
    'The missing event no longer blocks a later ask',
  );

  // A callback arriving after the ask closed cannot silently remove the reader.
  await event(receipt('no-event'), 'delivered', plusMinutes(sentAt, 1));
  await api.tick({});
  assert.equal((await review()).waiting, 1);
  assert.equal(
    (await api.member(list.id, address('no-event'))).status,
    'subscribed',
  );
  await api.tick({ minutes: 9 * day });
  assert.equal((await review()).waiting, 0);
  assert.equal((await review()).removed, 2);
  assert.equal(
    (await api.member(list.id, address('late'))).status,
    'unsubscribed',
  );

  // An explicit retry of a definite failure opens a new grace period after acceptance.
  assert.equal((await api.post(issuePath + '/retry')).queued, 1);
  await api.tick({});
  assert.equal((await review()).waiting, 0);
  await event(receipt('retried'), 'delivered');
  assert.equal((await review()).waiting, 1);
  assert.equal((await review()).earliest, plusMinutes(sentAt, 29 * day));
  await api.tick({ minutes: 10 * day });
  assert.equal((await review()).waiting, 0);
  assert.equal((await review()).removed, 3);
  assert.equal(
    (await api.member(list.id, address('no-event'))).status,
    'subscribed',
  );
});

test('delayed evidence protects readers active before the inactivity selection', async () => {
  const list = await api.audience('Delayed engagement before selection');
  const readers = [
    'activity-signal',
    'activity-before-send',
    'activity-before-sweep',
  ].map((label) => label + '@example.test');
  await api.importReaders(
    list.id,
    readers.map((email) => [email, 'Reader']),
  );
  const earlier = new Map();
  for (let i = 0; i < 5; i++) {
    const issue = await api.issue(list.id, 'Earlier edition ' + i);
    await api.post('/api/issues/' + issue.id + '/send');
    await api.tick({});
    for (const row of (await api.report(issue.id)).recipients) {
      await event(row.id, 'delivered');
      earlier.set(row.email, row.id);
    }
    await api.tick({ minutes: 1 });
  }

  await api.tick({ minutes: 40 * day });
  await event(earlier.get(readers[0]), 'open');
  const occurrence = (await api.lab()).now;
  const ask = await api.post(
    '/api/audiences/' + list.id + '/inactivity',
    { days: 30 },
    201,
  );
  await api.tick({ minutes: 1, limit: 0 });
  assert.equal((await api.post('/api/issues/' + ask.id + '/send')).queued, 2);
  await event(earlier.get(readers[1]), 'click', occurrence);
  await api.tick({});
  const [skipped, other] = (await api.report(ask.id)).recipients;
  assert.equal(skipped.email, readers[1]);
  assert.equal(skipped.status, 'skipped');
  assert.equal(other.email, readers[2]);
  assert.equal(other.status, 'accepted');
  await event(other.id, 'delivered');
  await event(earlier.get(readers[2]), 'click', occurrence);
  await api.tick({ minutes: 10 * day });
  assert.equal((await api.member(list.id, readers[2])).status, 'subscribed');
});
