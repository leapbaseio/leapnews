import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { unstable_readConfig } from 'wrangler';

const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    owner: { type: 'string' },
    config: { type: 'string' },
    env: { type: 'string' },
    local: { type: 'boolean' },
    remote: { type: 'boolean' },
    'persist-to': { type: 'string' },
  },
});
const id = values.workspace;
const email = values.owner?.trim().toLowerCase();
if (!id || !/^[a-z][a-z0-9]{0,30}$/.test(id))
  throw new Error(
    'Pass --workspace followed by a lowercase workspace ID (1–31 letters and digits, starting with a letter).',
  );
if (
  !email ||
  email.length > 254 ||
  email.split('@')[0].length > 64 ||
  !/^[^\s@<>(),;:"\\[\]\x00-\x1f\x7f]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/.test(
    email,
  )
)
  throw new Error(
    'Pass --owner followed by the email address used to sign in.',
  );
if (
  !values.config ||
  !!values.local === !!values.remote ||
  (values.remote && values['persist-to'])
)
  throw new Error(
    'Pass --config and choose either --local [--persist-to DIRECTORY] or --remote.',
  );

const config = unstable_readConfig({ config: values.config, env: values.env });
const namespace = id === 'default' ? '' : 'WS_' + id.toUpperCase() + '_';
function resource(collection, binding, property) {
  const entry = collection.find((item) => item.binding === binding);
  if (!entry?.[property])
    throw new Error('Configure ' + binding + ' with a ' + property + '.');
  const effectiveId = (item) =>
    values.local
      ? (item.preview_database_id ?? item.preview_bucket_name ?? item[property])
      : item[property];
  if (
    collection.some(
      (item) =>
        item !== entry &&
        (item[property] === entry[property] ||
          effectiveId(item) === effectiveId(entry) ||
          item.binding === binding ||
          item.database_name === binding),
    )
  )
    throw new Error('Configure a dedicated resource for ' + binding + '.');
  return entry;
}
const registry = resource(config.d1_databases, 'DB', 'database_id');
resource(config.r2_buckets, 'IMAGES', 'bucket_name');
const publication = resource(
  config.d1_databases,
  namespace + 'DB',
  'database_id',
);
resource(config.r2_buckets, namespace + 'IMAGES', 'bucket_name');

const wrangler = fileURLToPath(
  new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url),
);
function execute(db, sql) {
  const output = execFileSync(
    process.execPath,
    [
      wrangler,
      'd1',
      'execute',
      db.binding,
      '--config',
      values.config,
      ...(values.env ? ['--env', values.env] : []),
      values.remote ? '--remote' : '--local',
      ...(values['persist-to'] ? ['--persist-to', values['persist-to']] : []),
      '--command',
      sql,
      '--json',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    },
  );
  return JSON.parse(output).at(-1).results;
}

const migrations = (
  await readdir(new URL('../migrations/', import.meta.url))
).filter((name) => name.endsWith('.sql'));
for (const db of new Set([registry, publication])) {
  const table = (db.migrations_table || 'd1_migrations').replaceAll('"', '""');
  const applied = new Set(
    execute(db, `SELECT name FROM "${table}"`).map((row) => row.name),
  );
  if (migrations.some((name) => !applied.has(name)))
    throw new Error(
      'Apply all LeapNews migrations to ' +
        db.binding +
        ' before provisioning.',
    );
}
const [settings] = execute(
  publication,
  'SELECT publication FROM settings WHERE id=1',
);
if (!settings?.publication)
  throw new Error('Initialize the publication settings before provisioning.');

const literal = (value) => "'" + value.replaceAll("'", "''") + "'";
const owner = literal(email);
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const noOwner = `NOT EXISTS (SELECT 1 FROM member WHERE organizationId='${id}' AND role='owner')`;
// Create the Better Auth identity unverified. The first code verifies the mailbox.
// Register last, after all resources are ready. Existing owners keep their seats.
const members = execute(
  registry,
  `
  INSERT INTO organization(id,slug,name,createdAt) VALUES('${id}','${id}',${literal(settings.publication)},${now})
    ON CONFLICT(id) DO NOTHING;
  INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt)
    SELECT lower(hex(randomblob(16))),'',${owner},0,${now},${now}
    WHERE ${noOwner} AND NOT EXISTS (SELECT 1 FROM user WHERE email=${owner} COLLATE NOCASE);
  INSERT INTO member(id,organizationId,userId,role,createdAt)
    SELECT lower(hex(randomblob(16))),'${id}',id,'owner',${now} FROM user
    WHERE email=${owner} COLLATE NOCASE AND ${noOwner}
    ON CONFLICT(organizationId,userId) DO UPDATE SET role='owner';
  UPDATE invitation SET status='canceled' WHERE organizationId='${id}' AND email=${owner} AND status='pending'
    AND EXISTS (SELECT 1 FROM member JOIN user ON user.id=member.userId
                WHERE organizationId='${id}' AND role='owner' AND user.email=${owner} COLLATE NOCASE);
  SELECT user.email FROM member JOIN user ON user.id=member.userId
    WHERE organizationId='${id}' AND role='owner' AND user.email=${owner} COLLATE NOCASE;
`,
);
if (members[0]?.email?.toLowerCase() !== email)
  throw new Error('This workspace already has a different owner.');
console.log('Workspace ' + id + ' is registered for ' + email + '.');
