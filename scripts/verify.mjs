import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const group = process.argv[2] ?? 'api';
if (!['core', 'delivery', 'api', 'browser'].includes(group))
  throw new Error('Choose core, delivery, api or browser');
const state = await mkdtemp(join(tmpdir(), 'newsletter-verify-'));
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const extra = [
  '--config',
  'test/fixtures/wrangler.jsonc',
  '--local',
  '--persist-to',
  state,
];
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };

async function unusedPort() {
  const server = createServer();
  await new Promise((ok, fail) =>
    server.once('error', fail).listen(0, '127.0.0.1', ok),
  );
  const port = server.address().port;
  await new Promise((ok) => server.close(ok));
  return String(port);
}

function run(args, options = {}) {
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, args, {
      env,
      stdio: 'inherit',
      ...options,
    });
    child.once('error', fail);
    child.once('exit', (code) =>
      code === 0 ? ok() : fail(new Error('Command exited with ' + code)),
    );
  });
}

let worker;
try {
  await run([wrangler, 'd1', 'migrations', 'apply', 'DB', ...extra]);
  await run([
    wrangler,
    'd1',
    'execute',
    'DB',
    '--file',
    'test/fixtures/publication.sql',
    ...extra,
  ]);
  if (group === 'browser') {
    await run([wrangler, 'd1', 'migrations', 'apply', 'WS_NORTH_DB', ...extra]);
    await run([
      wrangler,
      'd1',
      'execute',
      'WS_NORTH_DB',
      '--command',
      `UPDATE settings SET publication='North Journal' WHERE id=1;
       INSERT INTO issues(id,subject,content,audience_id)
       VALUES('issue-shelf','Northern edition','{"title":"Northern edition","eyebrow":"","deck":"","blocks":[]}','fieldnotes-readers')`,
      ...extra,
    ]);
  }
  const port = await unusedPort();
  env.PILOT_URL = 'http://127.0.0.1:' + port;
  worker = spawn(
    process.execPath,
    [
      wrangler,
      'dev',
      ...extra,
      '--ip',
      '127.0.0.1',
      '--port',
      port,
      '--inspector-port',
      await unusedPort(),
      '--show-interactive-dev-session=false',
    ],
    { env, stdio: 'inherit', detached: true },
  );
  let ready = false;
  for (let attempt = 0; attempt < 150 && worker.exitCode === null; attempt++) {
    try {
      const response = await fetch(env.PILOT_URL + '/api/health');
      ready = response.ok && (await response.json()).ok === true;
    } catch {}
    if (ready) break;
    await delay(200);
  }
  if (!ready) throw new Error('The local Worker did not become ready');
  if (group !== 'browser') {
    const files = (await readdir('test/' + group))
      .filter((file) => file.endsWith('.test.mjs'))
      .sort();
    if (files.length === 0) throw new Error('No tests found for ' + group);
    await run([
      '--test',
      '--test-concurrency=1',
      ...files.map((file) => join('test', group, file)),
    ]);
  }
  if (group === 'browser') {
    await run([resolve('node_modules/@playwright/test/cli.js'), 'test']);
  }
} finally {
  if (worker?.pid && worker.exitCode === null) {
    const exited = new Promise((ok) => worker.once('exit', ok));
    process.kill(-worker.pid, 'SIGTERM');
    await Promise.race([exited, delay(2000)]);
    try {
      process.kill(-worker.pid, 'SIGKILL');
    } catch {}
  }
  await rm(state, { recursive: true, force: true });
}
