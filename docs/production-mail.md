# Deploy LeapNews

You’ll need Node.js 22.13 or newer, a Cloudflare account with Workers, D1 and R2 enabled, a domain in that Cloudflare account, and a Resend account with a verified sending domain. A live installation serves one or more publications. Cloudflare Cron Triggers run due campaigns, confirmations and welcome emails every minute in each configured workspace.

## Create the Cloudflare resources

From the repository directory, install the locked dependencies and sign in to Cloudflare.

```sh
npm ci
npx wrangler login
npx wrangler d1 create leapnews-your-publication
npx wrangler r2 bucket create leapnews-your-publication-images
cp wrangler.jsonc wrangler.production.local.jsonc
```

Use your own resource names. If Wrangler offers to bind a new resource automatically, choose to configure the binding yourself. Edit the git-ignored `wrangler.production.local.jsonc` under `env.production`.

| Setting                 | Value                                                                     |
| ----------------------- | ------------------------------------------------------------------------- |
| `name`                  | Your Cloudflare Worker name                                               |
| `d1_databases`          | The database name and returned ID for the `DB` binding                    |
| `r2_buckets`            | The bucket name for the `IMAGES` binding                                  |
| `routes[0].pattern`     | Your Cloudflare custom hostname, with `custom_domain` set to `true`       |
| `vars.PUBLIC_ORIGIN`    | The same hostname as an HTTPS origin without a path                       |
| `vars.STUDIO_AUTH_FROM` | An address on your Resend-verified domain for setup codes and invitations |

This setup creates the original publication, named `default` in the installation registry. To add another publication, follow the [workspace provisioning guide](provisioning.md).

## Initialize the database and first owner

```sh
npx wrangler d1 migrations apply DB --remote --config wrangler.production.local.jsonc --env production
```

The migrations install built-in layouts and initial publication settings.

Register the owner’s sign-in address in the default Better Auth organization. The command can be rerun for the same owner.

```sh
node scripts/provision-workspace.mjs --config wrangler.production.local.jsonc --env production --remote --workspace default --owner owner@example.org
```

## Deploy and set credentials

```sh
npm run build
npx wrangler deploy --config wrangler.production.local.jsonc --env production --keep-vars
npx wrangler secret put RESEND_API_KEY --config wrangler.production.local.jsonc --env production
npx wrangler secret put BETTER_AUTH_SECRET --config wrangler.production.local.jsonc --env production
```

Enter secret values at the prompts. Use a randomly generated secret of at least 32 characters for Better Auth. A Resend key with domain-read access allows the studio to list verified sending domains and show provider DNS diagnostics. A sending-only key can send mail once the webhook is configured manually.

## Finish setup in the studio

1. Open `/sign-in` on your HTTPS origin. Choose **Set up my first passkey**, verify the owner's email with the setup code, then create a passkey when the browser prompts. Existing owners and editors enroll on their existing accounts. Returning operators choose **Sign in with a passkey**.
2. In **Settings**, replace the initial Fieldnotes publication details and sample senders with your own name, footer, and verified sender. Set the intended audience before sharing the public signup link.
3. In **Settings → Integrations**, open **Manage** on Resend and choose **Connect Resend webhook** if your Resend key can manage webhooks. For manual setup, copy the endpoint and event list into Resend, then save its signing secret in the studio. You can instead set `RESEND_WEBHOOK_SECRET` as a Worker secret, which takes precedence. Protect D1 backups that contain a studio-managed signing secret.
4. Use **Settings → Team** to invite teammates. First-time teammates use their emailed setup code to enroll. Teammates with a passkey sign in to join the workspace.
5. Send a test from a campaign to your own mailbox. After confirming inbox arrival, use a test audience to verify that signed delivery events reach the studio and appear in the campaign report. Enable open and click tracking in Resend and the studio if you want engagement reporting.

**Accepted** means Resend issued a receipt. **Delivered** means the Worker received a signed delivery event. Each workspace has its own request-rate gate for campaign copies, welcome emails, confirmations and tests. Each cron run per workspace processes up to 30 delivery and automation jobs and up to 20 confirmation notices, so larger campaigns drain across several ticks. Resend throttling pauses subsequent handoffs for the provider’s wait. Quota exhaustion is reported as a definite failure. A campaign with failed or uncertain copies shows **Partial send** when some recipients were accepted.

## Provider credentials for additional publications

For workspace `north`, set `WS_NORTH_RESEND_API_KEY` and the Worker variable `WS_NORTH_RESEND_SENDER_DOMAINS`. Use a comma-separated list of exact verified domains, such as `north.example.org,events.north.example.org`. Assign each publication its own domains. When adding a workspace key, set `RESEND_SENDER_DOMAINS` for the original publication as well. An empty list blocks publication mail. An installation serving only the original publication can keep its existing Resend setup.

The studio filters the provider’s domain list to the workspace assignment. The Worker checks the sender again when it hands a message to Resend, including queued jobs, retries and subscription confirmations. Resend also checks its own team and API-key permissions. Choose a key restricted to the assigned domains when available. The installation sends account codes and team invitations from `STUDIO_AUTH_FROM` using the original `RESEND_API_KEY`.

Configure one webhook per workspace, using the endpoint shown in **Settings → Integrations**. For `north`, use `/p/north/api/resend/webhook` and its endpoint signing secret. Automatic setup stores the secret in that workspace’s D1. The optional Worker secret `WS_NORTH_RESEND_WEBHOOK_SECRET` overrides the stored secret. The original endpoint stays at `/api/resend/webhook`. If publications share a Resend team, its account-wide limits apply to their combined traffic.

The same prefix applies to `OPENAI_API_KEY`, `OPENAI_MODEL` and the four `GITHUB_SOURCES_*` settings described below. Add each integration’s credentials to the workspaces that use it. Each publication stores its settings, source selection and assistant history in its own D1.

## Studio accounts

The owner manages invitations and membership for the selected workspace in **Settings → Team**. Editors sign in with their own email address to draft, manage audiences, schedule, and send. An account with memberships in multiple publications can switch workspaces in the studio. Removing an editor revokes access to that publication. Other memberships continue to grant access to their publications. Invitations expire after 24 hours. Sign-in codes expire after 15 minutes and can be used once. The installation database holds studio accounts and sessions. Readers join and leave each publication through its public subscription flow.

The **Retry eligible failures** action lets the operator apply a corrected sender to definitively rejected recipients. A retry uses the approved issue content and original recipient selection. Uncertain handoffs reuse the frozen payload and key within the provider’s deduplication window. Live handoff checks current consent and welcome-step readiness.

## OpenAI editorial assistant

The live assistant calls the OpenAI Responses API directly. Apply the D1 migrations, including `0011_assistant_provider.sql`, before deploying the assistant. Use `npx wrangler secret put OPENAI_API_KEY --config wrangler.production.local.jsonc --env production` to set the OpenAI project key as a Worker secret. The default model is `gpt-6.1-terra`. To use a different Responses API model that supports Structured Outputs, set the optional `OPENAI_MODEL` Worker variable. In the studio, **Settings → Integrations → OpenAI → Manage** shows the model and lets the operator enable or disable the assistant. The editor offers the assistant when the key is configured and the setting is enabled.

Each request sends the prompt, the issue’s subject, preview text and design, its full content or selected blocks, and up to six recent live exchanges for that issue. Audience records and image files stay in LeapNews. Image attachments use local placement and the alternative text supplied by the operator. Requests use `store: false`. The Worker saves conversation history in D1. OpenAI returns a proposal for the operator to review, apply and undo in the editor.

[OpenAI model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-terra) · [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## GitHub Sources

In **Settings → Integrations → GitHub → Manage**, choose the app’s assigned repository and branch. The studio reads the 20 most recent commit subjects and shows their dates, short SHAs and links to GitHub. Refresh the list to see newly pushed commits.

In the editor’s **Assistant** tab, select **Include recent commits** to give OpenAI up to five commit subjects, dates and full SHAs from that source. The proposal records the input references for review. Use the history to draft release notes or product updates, then verify which changes actually shipped. GitHub credentials, commit bodies and file contents stay outside the OpenAI request.

Production uses a private GitHub App installed only on the repository named in `GITHUB_SOURCES_REPO`. Give the app repository **Contents: read** and the GitHub-required **Metadata: read** permission. Set `GITHUB_SOURCES_APP_ID` and `GITHUB_SOURCES_INSTALLATION_ID` on the Worker and its PEM as the `GITHUB_SOURCES_PRIVATE_KEY` Worker secret. The Worker signs requests for short-lived installation tokens restricted to that repository, then reads its commit history over the GitHub REST API. Disabling Sources in Settings stops commit retrieval and assistant sourcing.

[GitHub App installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) · [GitHub commits API](https://docs.github.com/en/rest/commits/commits#list-commits)

## Carry forward issued subscription links

Import the original audience CSV into the matching LeapNews audience first. It carries status and consent provenance. For issued links, prepare a private manifest from the original database and submit it under operator authentication to `POST /api/audiences/{id}/legacy-links` in groups of at most 500. Keep the manifest out of logs and version control.

- Use each original contact’s email and `contacts.id` as `email` and `contactId`. The endpoint registers that identity for existing unsubscribe URLs in the target audience.
- For pending contacts with a previously sent confirmation, include `confirmation` with `token` from `confirm_token`, `sentAt` from `confirm_sent_at`, and `count` from `confirm_attempts`. Active original links retain their seven-day lifetime. An existing LeapNews confirmation takes precedence.
- Set `keep` to `true` only when original delivery history shows the contact was sent an inactivity ask. For a contact removed for inactivity, also include `inactiveAt` from `unsubscribed_at` when `unsubscribe_reason` is `inactive`. Restoration requires the matching imported inactivity withdrawal. A later explicit unsubscribe or a provider suppression prevents restoration.

Verify the original link host still forwards requests to the canonical application while preserving the path, query and HTTP method. Confirm and unsubscribe links continue to use the original query format. The import reports matching memberships and the counts registered for each action.

## Verify delivery

Run `npm run build` and `npm test` to verify the studio and its Worker. The production suite runs the actual scheduled handler with disposable D1 and R2, signed test callbacks, and an intercepted provider. Verify real inbox arrival and live callback delivery separately on a publication where sending a test has been authorized.

## Upgrade and back up

Before upgrading, create a [D1 restore point or export](https://developers.cloudflare.com/d1/reference/time-travel/) for the installation and each publication database. Back up uploaded media from each workspace’s R2 bucket separately. Record the currently deployed version and keep the private Wrangler configuration. Apply the new revision’s migrations, rebuild, and deploy using the same production configuration. After deploying, verify sign-in, a media preview, and signed mail delivery on the updated publication.

[Resend email API](https://resend.com/docs/api-reference/emails/send-email) · [Resend limits](https://resend.com/docs/api-reference/rate-limit) · [Signed webhook requests](https://resend.com/docs/webhooks/verify-webhooks-requests) · [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

## Workspace-managed provider connections

An installation administrator can enable provider setup in the studio by applying
migration `0014_studio_connections.sql` to each publication database and setting
`INTEGRATION_ENCRYPTION_KEY` as a Worker secret. Generate a random 32-byte key
encoded as 64 hexadecimal characters. Keep it with your deployment credentials.
The key protects studio-managed credentials in backups and is separate from Better
Auth's sign-in secret. Reconnect workspace providers and re-enter their webhook
secrets if the encryption key is lost.

In **Settings → Integrations**, workspace owners can connect an OpenAI project
key and validate the selected model. To connect Resend, verify the sender domain
in Resend, create a sending key restricted to that domain, then enter the key and
sender address in the studio. LeapNews sends a test to the owner's verified
sign-in email. Configure delivery reporting with the workspace webhook shown in
**Advanced setup** when the sending key lacks webhook access. An accepted test
shows that Resend queued the mail. **Delivery confirmed** requires a signed
delivery event.

Existing Worker-managed connections display **Managed by your installation**
and take precedence. When setting up a fresh installation, set
`STUDIO_RESEND_API_KEY` for setup codes and invitations and leave the publication
`RESEND_API_KEY` unset if its owner will connect Resend in the studio. Existing
installations can keep their sign-in fallback through `RESEND_API_KEY`. An explicit
workspace sender-domain list remains authoritative for studio-managed sends.
