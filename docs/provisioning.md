# Provision a publication workspace

The installation administrator assigns each publication a stable workspace ID, D1 database, R2 bucket and owner mailbox. The Better Auth `organization`, `member` and `invitation` tables in the installation's `DB` control access. One mailbox can own or edit several publications.

## Upgrade the original publication

Keep the existing `DB` and `IMAGES` bindings. Apply the migrations from this release to `DB` before deploying the new Worker. Migration 0013 registers the original publication as `default`, migrates its owner and editors, and carries over outstanding invitation expiration times. Existing sessions, campaign records, reader links and uploaded media stay in place. On a fresh install, assign the first owner after migrating.

```sh
npx wrangler d1 migrations apply DB --remote --config wrangler.production.local.jsonc --env production
node scripts/provision-workspace.mjs --config wrangler.production.local.jsonc --env production --remote --workspace default --owner owner@example.org
```

The provisioning command can be repeated for an existing owner. Use **Settings → Team** to add co-owners after provisioning. An owner whose account is new signs in by verifying the code sent to their mailbox.

## Add another publication

The example uses `north`. IDs start with a lowercase letter, contain only lowercase letters and digits, and have a maximum length of 31 characters. The ID appears in public links and in the studio URL.

1. Create a dedicated database and bucket in the installation's Cloudflare account.

   ```sh
   npx wrangler d1 create leapnews-north
   npx wrangler r2 bucket create leapnews-north-images
   ```

2. Add the new entries to the existing `env.production` arrays in the private Wrangler configuration. Keep the original and all previously registered bindings in that environment. Use the database ID Wrangler returned.

   | Array          | Binding           | Resource                                                     |
   | -------------- | ----------------- | ------------------------------------------------------------ |
   | `d1_databases` | `WS_NORTH_DB`     | `database_name: "leapnews-north"` and its real `database_id` |
   | `r2_buckets`   | `WS_NORTH_IMAGES` | `bucket_name: "leapnews-north-images"`                       |

3. Apply the release's migrations to the installation and each publication database. Both commands below use the same private configuration and environment. Repeat the second command for other registered D1 bindings during upgrades.

   ```sh
   npx wrangler d1 migrations apply DB --remote --config wrangler.production.local.jsonc --env production
   npx wrangler d1 migrations apply WS_NORTH_DB --remote --config wrangler.production.local.jsonc --env production
   ```

4. Configure the publication names and sender domains before exposing the new workspace. For example, set the initial name directly in the new publication database. The studio also supports changing the name after registration.

   ```sh
   npx wrangler d1 execute WS_NORTH_DB --remote --config wrangler.production.local.jsonc --env production --command "UPDATE settings SET publication='North Journal' WHERE id=1"
   ```

5. Set the Worker variable `WS_NORTH_RESEND_SENDER_DOMAINS` to the domains assigned to North. Set `RESEND_SENDER_DOMAINS` to the original publication's domains. Build and deploy the Worker with the new bindings and set its workspace-specific mail key. Configure any optional integrations using the same `WS_NORTH_` prefix. The installation credentials deliver sign-in codes and invitations. [Production mail and webhook setup](production-mail.md)

   ```sh
   npm run build
   npx wrangler deploy --config wrangler.production.local.jsonc --env production --keep-vars
   npx wrangler secret put WS_NORTH_RESEND_API_KEY --config wrangler.production.local.jsonc --env production
   ```

6. Register North and its first owner after the deployed Worker has both storage bindings. The command checks the selected environment's binding identities and verifies the migration history and publication settings before writing the organization and owner to `DB`.

   ```sh
   node scripts/provision-workspace.mjs --config wrangler.production.local.jsonc --env production --remote --workspace north --owner editor@north.example.org
   ```

7. Sign in at `/sign-in`, open `/studio/w/north/settings`, and finish the sender, audience, branding and signed webhook setup for North. Invite editors from its Team panel. Its signup page is `/p/north/signup`. Removing an editor revokes their access to North immediately. Their other memberships remain available in their studio session.

## Local provisioning

Pass `--local` to each migration, D1 command and provisioning invocation. When using a custom state directory, pass the same `--persist-to DIRECTORY` to all of them and to Wrangler dev. Put the additional storage bindings in the same configuration environment the local Worker runs with.

```sh
npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
npx wrangler d1 migrations apply WS_NORTH_DB --local --config wrangler.jsonc
node scripts/provision-workspace.mjs --config wrangler.jsonc --local --workspace north --owner editor@north.example.org
```
