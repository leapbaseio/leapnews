import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { actionLink, assertReceipts, client, plusMinutes } from './client.mjs';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aI4sAAAAASUVORK5CYII=',
  'base64',
);
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function isolatedWorker() {
  const state = await mkdtemp(join(tmpdir(), 'newsletter-restart-'));
  const port = await freePort();
  const api = client(`http://127.0.0.1:${port}`);
  const localArgs = [
    '--config',
    'test/fixtures/wrangler.jsonc',
    '--local',
    '--persist-to',
    state,
  ];
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
  let processGroup;
  let log = '';

  function launch(args, detached = false) {
    const child = spawn(process.execPath, [wrangler, ...args, ...localArgs], {
      env,
      detached,
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        log = (log + chunk).slice(-12_000);
      });
    }
    return child;
  }

  async function migrate() {
    assert.equal(processGroup, undefined);
    const [status] = await once(
      launch(['d1', 'migrations', 'apply', 'DB']),
      'exit',
    );
    assert.equal(status, 0, log);
  }

  async function stop() {
    if (!processGroup) return;
    const { pid, exitCode, signalCode } = processGroup;
    if (exitCode === null && signalCode === null) {
      const exited = once(processGroup, 'exit');
      try {
        process.kill(-pid, 'SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
      await Promise.race([exited, delay(2_000, undefined, { ref: false })]);
      try {
        process.kill(-pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
      await exited;
    }
    processGroup = undefined;
  }

  async function start() {
    assert.equal(processGroup, undefined);
    processGroup = launch(
      [
        'dev',
        '--ip',
        '127.0.0.1',
        '--port',
        String(port),
        '--inspector-port',
        String(await freePort()),
        '--show-interactive-dev-session=false',
      ],
      true,
    );
    for (
      let attempt = 0;
      attempt < 150 && processGroup.exitCode === null;
      attempt++
    ) {
      try {
        const response = await fetch(api.origin + '/api/health', {
          signal: AbortSignal.timeout(1_000),
        });
        if (response.ok && (await response.json()).ok) return processGroup.pid;
      } catch {}
      await delay(150);
    }
    assert.fail(`Wrangler never became healthy. ${log}`);
  }

  async function readD1(callback) {
    assert.equal(
      processGroup,
      undefined,
      'inspect flushed state after the Wrangler process exits',
    );
    const databaseDirectory = join(state, 'v3', 'd1');
    const entries = await readdir(databaseDirectory, {
      recursive: true,
      withFileTypes: true,
    });
    for (const entry of entries.filter(
      (entry) => entry.isFile() && entry.name.endsWith('.sqlite'),
    )) {
      const db = new DatabaseSync(join(entry.parentPath, entry.name), {
        readOnly: true,
      });
      try {
        if (
          db
            .prepare(
              "SELECT name FROM sqlite_schema WHERE type='table' AND name='deliveries'",
            )
            .get()
        ) {
          return callback(db);
        }
      } finally {
        db.close();
      }
    }
    assert.fail(`No migrated D1 database found under ${databaseDirectory}`);
  }

  async function close() {
    await stop();
    await rm(state, { recursive: true, force: true });
  }
  return { api, start, stop, migrate, readD1, close };
}

function assertPersistedMail(db, issue, expected) {
  const records = db
    .prepare(
      `SELECT d.id,d.email,d.status,d.attempts,d.provider_id,d.html,d.subject,d.headers,
    m.recipient,m.kind,m.receipt,m.message_key,m.sender,m.result,m.html AS body,m.subject AS subject_seen,m.headers AS headers_seen
    FROM deliveries d LEFT JOIN mailbox m ON m.delivery_id=d.id WHERE d.issue_id=? ORDER BY d.email`,
    )
    .all(issue);
  assert.deepEqual(
    records.map((row) => [row.email, row.status, row.attempts]),
    expected,
  );
  const captured = records.filter((row) => row.receipt !== null);
  assert.equal(
    new Set(captured.map((row) => row.receipt)).size,
    captured.length,
  );
  for (const row of captured) {
    assert.equal(row.email, row.recipient);
    assert.equal(row.message_key, row.id);
    assert.equal(row.provider_id, row.receipt);
    assert.match(row.sender, /@example\.test$/);
    assert.equal(row.result, 'accepted');
    assert.equal(row.body, row.html);
    assert.equal(row.subject_seen, row.subject);
    assert.equal(row.headers_seen, row.headers);
  }
  return records;
}

test(
  'a new Worker process continues D1 delivery and welcome work and reads original R2 bytes',
  { timeout: 90_000 },
  async (t) => {
    const worker = await isolatedWorker();
    t.after(() => worker.close());
    const { api } = worker;
    await worker.migrate();
    const firstPid = await worker.start();
    const empty = await Promise.all(
      Array.from({ length: 4 }, () => api.json('/api/audiences')),
    );
    for (const snapshot of empty)
      assert.deepEqual(
        snapshot.map((item) => item.id),
        ['fieldnotes-readers'],
      );
    assert.deepEqual(await api.json('/api/issues'), []);

    const circle = await api.audience('Persistence · press circle');
    const welcomeAddress = 'welcome-restart@example.test';
    const importAddress = 'import-no-welcome@example.test';
    const flowPath = (id) => `/api/flows/${id}`;
    const initialFlow = await api.post(
      '/api/flows',
      { audienceId: circle.id, name: 'First impressions', starter: 'welcome' },
      201,
    );
    assert.equal(initialFlow.status, 'draft');
    assert.deepEqual(
      initialFlow.steps.map((step) => step.kind),
      ['email', 'delay', 'email', 'delay', 'email', 'end'],
    );
    assert.deepEqual(
      initialFlow.steps
        .filter((step) => step.kind === 'delay')
        .map((step) => step.minutes),
      [4320, 5760],
    );
    const emailSteps = initialFlow.steps.filter(
      (step) => step.kind === 'email',
    );
    assert.equal(new Set(emailSteps.map((step) => step.issueId)).size, 3);
    let flow = await api.patch(flowPath(initialFlow.id), {
      revision: initialFlow.revision,
      status: 'live',
    });
    await api.importReaders(circle.id, [[importAddress, 'Imported']]);
    await api.signup(circle.id, welcomeAddress, '192.0.2.163', {
      firstName: 'Imani',
    });
    assert.equal((await api.json(flowPath(flow.id))).enrolled, 0);
    const confirmation = (await api.lab()).mailbox.find(
      (entry) =>
        entry.kind === 'confirmation' && entry.recipient === welcomeAddress,
    );
    const link = actionLink(confirmation, 'confirm', api.origin);
    await api.request(link);
    assert.equal((await api.json(flowPath(flow.id))).enrolled, 0);
    const attempts = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        fetch(link, { method: 'POST', signal: AbortSignal.timeout(15_000) }),
      ),
    );
    assert.deepEqual(
      attempts.map((result) => result.status).sort(),
      [200, 410, 410, 410, 410],
    );
    const initialWelcomeJob = (await api.lab()).jobs.find(
      (job) => job.kind === 'flow' && job.status === 'queued',
    );
    const firstConfirmation = (await api.member(circle.id, welcomeAddress))
      .consentAt;
    assert.ok(initialWelcomeJob);
    await Promise.all(
      Array.from({ length: 5 }, () =>
        api.tick({ jobId: initialWelcomeJob.id }),
      ),
    );
    await api.tick({});
    const firstWelcome = (await api.lab()).mailbox.filter(
      (entry) => entry.kind === 'welcome',
    );
    assert.equal(firstWelcome.length, 1);
    assert.equal(firstWelcome[0].recipient, welcomeAddress);
    assert.equal(firstWelcome[0].createdAt, firstConfirmation);
    flow = await api.json(flowPath(flow.id));
    assert.equal(flow.enrolled, 1);
    assert.equal(flow.waiting, 1);
    flow = await api.patch(flowPath(flow.id), {
      revision: flow.revision,
      status: 'paused',
    });

    const readers = await api.audience('Persistence · retry ledger');
    const steady = 'accepted-restart@example.test';
    const rejected = 'rejected-restart@example.test';
    const timed = 'timed-restart@example.test';
    await api.importReaders(readers.id, [
      [steady, 'Ash'],
      [rejected, 'Robin'],
      [timed, 'Chris'],
    ]);
    const multipart = new FormData();
    multipart.set('file', new Blob([png], { type: 'image/png' }), 'pixels.png');
    const { url } = await api.json('/api/images', {
      method: 'POST',
      raw: multipart,
      status: 201,
    });
    const beforeImage = await api.request(url);
    const etag = beforeImage.headers.get('ETag');
    assert.ok(etag);
    assert.equal(beforeImage.headers.get('Content-Type'), 'image/png');
    assert.deepEqual(Buffer.from(await beforeImage.arrayBuffer()), png);
    await api.request('/media/does-not-exist.png', { status: 404 });
    const draft = await api.issue(readers.id, 'Proofs for {{first_name}}', {
      preheader: 'Retained at the original revision',
    });
    const issue = await api.patch(`/api/issues/${draft.id}`, {
      revision: draft.revision,
      content: {
        ...draft.content,
        blocks: [
          ...draft.content.blocks,
          {
            id: 'proof-image',
            kind: 'image',
            text: 'First proof',
            alt: 'Test pixel',
            url,
          },
        ],
      },
    });
    await api.fault(rejected, 'reject');
    await api.fault(timed, 'timeout-after-accept');
    await api.post(`/api/issues/${issue.id}/send`, { audienceId: readers.id });
    await api.tick({});
    const pending = await api.report(issue.id);
    const ids = Object.fromEntries(
      pending.recipients.map((row) => [row.email, row.id]),
    );
    const before = await api.mailFor(Object.values(ids));
    assertReceipts(before, [ids[steady], ids[timed]]);
    assert.deepEqual(
      pending.recipients.map((row) => [row.email, row.status, row.attempts]),
      [
        [steady, 'accepted', 1],
        [rejected, 'failed', 1],
        [timed, 'uncertain', 1],
      ],
    );
    const events = [
      { eventId: 'restart-click', deliveryId: ids[steady], type: 'click' },
      {
        eventId: 'restart-delivered',
        deliveryId: ids[steady],
        type: 'delivered',
      },
    ];
    await api.providerEvent(events[0]);
    assert.equal((await api.providerEvent(events[0])).duplicate, true);
    await api.providerEvent(events[1]);
    await api.providerEvent(
      { ...events[0], eventId: 'restart-invalid', type: 'complaint' },
      { signature: 'invalid', status: 401 },
    );
    const future = await api.audience('Persistence · queued appointment');
    const appointment = await api.issue(
      future.id,
      'A future appointment at the press',
    );
    const booking = await api.post(`/api/issues/${appointment.id}/schedule`, {
      audienceId: future.id,
      at: plusMinutes(firstConfirmation, 2),
    });
    await worker.stop();
    await worker.readD1((db) => {
      assert.equal(
        db
          .prepare(
            'SELECT count(*) AS count FROM consent_events WHERE audience_id=?',
          )
          .get(circle.id).count,
        1,
      );
      assert.equal(
        db
          .prepare(
            "SELECT count(*) AS count FROM consent_history WHERE audience_id=? AND action='confirmed'",
          )
          .get(circle.id).count,
        1,
      );
      const row = db
        .prepare(
          'SELECT status,due_at,email FROM flow_enrollments WHERE flow_id=?',
        )
        .get(flow.id);
      assert.deepEqual(
        { ...row },
        {
          status: 'waiting',
          due_at: plusMinutes(firstConfirmation, 4320),
          email: welcomeAddress,
        },
      );
      assert.equal(
        db.prepare('SELECT status FROM flows WHERE id=?').get(flow.id).status,
        'paused',
      );
      const storedConfirmation = db
        .prepare(
          "SELECT recipient,receipt,message_key FROM mailbox WHERE kind='confirmation' AND recipient=?",
        )
        .get(welcomeAddress);
      assert.equal(storedConfirmation.receipt, confirmation.providerId);
      assert.equal(storedConfirmation.message_key, confirmation.key);
      const rows = assertPersistedMail(db, issue.id, [
        [steady, 'accepted', 1],
        [rejected, 'failed', 1],
        [timed, 'uncertain', 1],
      ]);
      assert.equal(rows.filter((row) => row.receipt !== null).length, 2);
      assert.deepEqual(
        db
          .prepare(
            "SELECT status FROM delivery_jobs WHERE kind='delivery' AND ref=?",
          )
          .get(ids[timed]).status,
        'queued',
      );
      assert.equal(
        db
          .prepare('SELECT job_id FROM issue_schedules WHERE issue_id=?')
          .get(appointment.id).job_id,
        booking.jobId,
      );
      assert.deepEqual(
        db
          .prepare(
            'SELECT id,type FROM provider_events WHERE delivery_id=? ORDER BY id',
          )
          .all(ids[steady])
          .map((row) => [row.id, row.type]),
        events.map((event) => [event.eventId, event.type]),
      );
      assert.equal(
        db.prepare('SELECT reason FROM suppressions WHERE email=?').get(steady),
        undefined,
      );
    });

    await worker.migrate();
    const secondPid = await worker.start();
    assert.notEqual(secondPid, firstPid);
    assert.deepEqual(await api.mailFor(Object.values(ids)), before);
    const loaded = await api.json(`/api/issues/${issue.id}`);
    assert.deepEqual(loaded.content, issue.content);
    assert.equal(loaded.preheader, issue.preheader);
    assert.equal(
      (await api.member(circle.id, welcomeAddress)).status,
      'subscribed',
    );
    assert.equal(
      (await api.member(circle.id, welcomeAddress)).consentAt,
      firstConfirmation,
    );
    const afterImage = await api.request(url);
    assert.equal(afterImage.headers.get('ETag'), etag);
    assert.equal(afterImage.headers.get('Content-Type'), 'image/png');
    assert.deepEqual(Buffer.from(await afterImage.arrayBuffer()), png);

    await api.tick({ minutes: 1 });
    assert.deepEqual(await api.mailFor(Object.values(ids)), before);
    await api.fault(rejected, 'none');
    const retry = await api.post(`/api/issues/${issue.id}/retry`);
    assert.equal(retry.queued, 1);
    await api.tick({});
    const final = await api.report(issue.id);
    assert.deepEqual(
      final.recipients.map((row) => [row.email, row.status, row.attempts]),
      [
        [steady, 'accepted', 1],
        [rejected, 'accepted', 2],
        [timed, 'accepted', 2],
      ],
    );
    const after = await api.mailFor(Object.values(ids));
    assertReceipts(after, Object.values(ids));
    for (const item of before)
      assert.deepEqual(
        after.find((row) => row.id === item.id),
        item,
      );
    assert.ok(after.every((row) => row.html.includes(api.origin + url)));
    assert.equal((await api.json(`/api/issues/${issue.id}`)).status, 'sent');
    assert.equal(final.counts.delivered, 1);
    assert.equal(final.counts.clicked, 1);
    await api.providerEvent({
      eventId: 'restart-suppression',
      type: 'hard-bounce',
      deliveryId: ids[rejected],
    });

    const lateToSchedule = 'booked-after-restart@example.test';
    await api.importReaders(future.id, [[lateToSchedule, 'Nico']]);
    assert.equal((await api.tick({ jobId: booking.jobId })).early, true);
    await api.tick({ minutes: 1 });
    const completedBooking = await api.report(appointment.id);
    assert.deepEqual(
      completedBooking.recipients.map((row) => [row.email, row.status]),
      [[lateToSchedule, 'accepted']],
    );
    const appointmentIds = completedBooking.recipients.map((row) => row.id);
    assertReceipts(await api.mailFor(appointmentIds), appointmentIds);

    await api.tick({ minutes: 4318 });
    assert.equal(
      (await api.lab()).mailbox.filter((entry) => entry.kind === 'welcome')
        .length,
      1,
    );
    flow = await api.json(flowPath(flow.id));
    assert.equal(flow.status, 'paused');
    flow = await api.patch(flowPath(flow.id), {
      revision: flow.revision,
      status: 'live',
    });
    await Promise.all(
      Array.from({ length: 4 }, () =>
        api.tick({ jobId: initialWelcomeJob.id }),
      ),
    );
    await api.tick({});
    await api.tick({ minutes: 5759 });
    assert.equal(
      (await api.lab()).mailbox.filter((entry) => entry.kind === 'welcome')
        .length,
      2,
    );
    await api.tick({ minutes: 1 });
    await api.tick({ jobId: initialWelcomeJob.id });
    const finalWelcome = (await api.lab()).mailbox
      .filter((entry) => entry.kind === 'welcome')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    assert.deepEqual(
      finalWelcome.map((item) => item.createdAt),
      [
        firstConfirmation,
        plusMinutes(firstConfirmation, 4320),
        plusMinutes(firstConfirmation, 10080),
      ],
    );
    assert.ok(finalWelcome.every((item) => item.recipient === welcomeAddress));
    assertReceipts(
      finalWelcome,
      finalWelcome.map((item) => item.deliveryId),
    );
    assert.equal((await api.json(flowPath(flow.id))).completed, 1);
    await api.request(link, { method: 'POST', status: 410 });
    await api.tick({});
    assert.equal((await api.json(flowPath(flow.id))).enrolled, 1);
    await worker.stop();
    await worker.readD1((db) => {
      const rows = assertPersistedMail(db, issue.id, [
        [steady, 'accepted', 1],
        [rejected, 'accepted', 2],
        [timed, 'accepted', 2],
      ]);
      assert.equal(rows.filter((row) => row.receipt !== null).length, 3);
      assert.equal(
        db
          .prepare('SELECT count(*) AS count FROM broadcasts WHERE issue_id=?')
          .get(issue.id).count,
        1,
      );
      assert.equal(
        db
          .prepare('SELECT status FROM delivery_jobs WHERE id=?')
          .get(booking.jobId).status,
        'done',
      );
      assert.equal(
        db
          .prepare('SELECT reason FROM suppressions WHERE email=?')
          .get(rejected).reason,
        'hard-bounce',
      );
      assert.equal(
        db.prepare('SELECT reason FROM suppressions WHERE email=?').get(steady),
        undefined,
      );
      assert.equal(
        db
          .prepare(
            "SELECT count(*) AS count FROM flow_activity WHERE flow_id=? AND action='completed'",
          )
          .get(flow.id).count,
        1,
      );
      const welcome = db
        .prepare(
          `SELECT d.issue_id,m.receipt,m.message_key FROM deliveries d JOIN mailbox m ON m.delivery_id=d.id
      WHERE d.kind='welcome' AND d.status='accepted' ORDER BY m.created_at`,
        )
        .all();
      assert.deepEqual(
        welcome.map((row) => row.issue_id),
        emailSteps.map((step) => step.issueId),
      );
      assert.deepEqual(
        welcome.map((row) => row.receipt),
        finalWelcome.map((item) => item.providerId),
      );
      assert.deepEqual(
        welcome.map((row) => row.message_key),
        finalWelcome.map((item) => item.key),
      );
    });
  },
);
