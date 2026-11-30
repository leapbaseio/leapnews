import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('provisioning registers migrated, dedicated storage and preserves the existing owner on retries', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'leapnews-provision-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const configFile = join(dir, 'wrangler.json');
  const config = {
    name: 'provision-test',
    compatibility_date: '2026-06-01',
    d1_databases: ['DB', 'WS_NORTH_DB'].map((binding, index) => ({
      binding,
      database_id: '00000000-0000-0000-0000-00000000000' + (index + 1),
      database_name: 'database-' + index,
      migrations_dir: resolve('migrations'),
    })),
    r2_buckets: [
      { binding: 'IMAGES', bucket_name: 'original-images' },
      { binding: 'WS_NORTH_IMAGES', bucket_name: 'north-images' },
    ],
  };
  await writeFile(configFile, JSON.stringify(config));
  const flags = ['--local', '--persist-to', dir, '--config', configFile];
  const options = {
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
  };
  const wrangler = (...args) =>
    execFileSync(
      process.execPath,
      ['node_modules/wrangler/bin/wrangler.js', 'd1', ...args, ...flags],
      options,
    );
  const provision = (workspace, email) =>
    execFileSync(
      process.execPath,
      [
        'scripts/provision-workspace.mjs',
        '--workspace',
        workspace,
        '--owner',
        email,
        ...flags,
      ],
      options,
    );
  const query = (binding, sql) =>
    JSON.parse(wrangler('execute', binding, '--command', sql, '--json')).at(-1)
      .results;
  wrangler('migrations', 'apply', 'DB');
  const owner = "o'hara@example.org";
  assert.match(provision('default', owner), /registered/);
  // A half-configured workspace never becomes visible to the Worker.
  assert.throws(() => provision('north', owner));
  assert.deepEqual(query('DB', 'SELECT id FROM organization'), [
    { id: 'default' },
  ]);
  wrangler('migrations', 'apply', 'WS_NORTH_DB');
  assert.match(provision('north', owner), /registered/);
  const membership =
    'SELECT organizationId,member.id,userId,role,member.createdAt,email,emailVerified FROM member JOIN user ON user.id=member.userId ORDER BY organizationId';
  const seats = query('DB', membership);
  assert.equal(seats.length, 2);
  assert.equal(seats[0].userId, seats[1].userId);
  assert.equal(seats[0].emailVerified, 0);
  assert.match(provision('north', owner), /registered/);
  assert.throws(
    () => provision('north', 'different@example.org'),
    /different owner/,
  );
  assert.deepEqual(query('DB', membership), seats);
  assert.deepEqual(query('WS_NORTH_DB', 'SELECT * FROM member'), []);
  assert.deepEqual(query('DB', 'SELECT email FROM user'), [{ email: owner }]);
  config.r2_buckets[1].bucket_name = 'original-images';
  await writeFile(configFile, JSON.stringify(config));
  assert.throws(() => provision('north', owner), /dedicated resource/);
});
