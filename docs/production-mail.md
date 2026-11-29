# Production mail and connected services

The production Worker sends test mail, confirmation notices, campaigns and welcome emails through Resend. Cloudflare Cron Triggers run due work every minute using wall-clock time. The studio identifies this configuration as **Live · Resend**.

## Configure a publication

1. Copy `wrangler.jsonc` to the git-ignored `wrangler.production.local.jsonc`. In the copy’s production environment, set your Worker name, D1 database name and ID, R2 bucket name and Worker custom domain. Set `PUBLIC_ORIGIN` to the canonical HTTPS origin of that domain. It supplies subscription action links and media URLs.
2. Apply the D1 migrations with `npx wrangler d1 migrations apply DB --config wrangler.production.local.jsonc --remote --env production`. The migrations install the built-in layouts. Reserve `npm run db:seed` for a separate capture database.
3. Set `RESEND_API_KEY` and a strong random `BETTER_AUTH_SECRET` of at least 32 characters as Worker secrets. Use `npx wrangler secret put SECRET_NAME --config wrangler.production.local.jsonc --env production` and enter each value at the prompt. A Resend key with domain-read access lets the studio list verified sending domains and display provider DNS diagnostics. A sending-only key can hand off mail and use manual webhook setup. Resend validates the sender on handoff.
4. Set `STUDIO_AUTH_FROM` to an address on a Resend-verified domain for sign-in codes and invitations. Add the initial owner to `studio_members` after migration `0012_studio_accounts.sql`. Set the row’s `email` to the owner’s verified mailbox in lowercase, `role` to `owner`, and `invited_at` to the current Unix time in milliseconds. Build with `npm run build` and deploy with `npx wrangler deploy --config wrangler.production.local.jsonc --env production --keep-vars`. The owner uses **Sign in to LeapNewsletter** to request a sign-in code.
5. Open **Settings → Integrations → Connect Resend webhook** with a key that can manage webhooks. The studio creates or reuses its endpoint and keeps the signing secret in D1. For manual setup, copy the endpoint and event list shown there into Resend, then paste the signing secret into the studio. Deployments that keep secrets in Cloudflare can supply `RESEND_WEBHOOK_SECRET` instead. The Worker secret takes precedence. Treat D1 backups that include a studio-managed secret as credentials.
6. Enable open and click tracking for the sending domain in Resend when engagement reporting is wanted. Keep the signed delivery, bounce and complaint webhook active for all live mail. The studio’s engagement toggle controls whether it records opens and clicks.

**Accepted** means Resend issued a receipt. **Delivered** means the Worker received a signed delivery event. The Worker shares a request-rate gate across campaign copies, welcome emails, confirmations and tests on the same database. Each cron run processes up to 30 delivery and automation jobs and up to 20 confirmation notices, so larger campaigns drain across several ticks. Resend throttling pauses subsequent handoffs for the provider’s wait. Quota exhaustion is reported as a definite failure. A campaign with failed or uncertain copies shows **Partial send** when some recipients were accepted.

## Studio accounts

The owner manages invitations in **Settings → Team**. Editors use their own email address and manage the same publication. They can draft, manage audiences, schedule, and send. The owner grants and removes studio access. Invitations expire after 24 hours. Sign-in codes expire after 15 minutes and can be used once. Removing an editor signs them out. Studio accounts use their own database tables. Readers join and leave mailing lists through the public subscription flow.

The **Retry eligible failures** action lets the operator apply a corrected sender to definitively rejected recipients. A retry uses the approved issue content and original recipient selection. Uncertain handoffs reuse the frozen payload and key within the provider’s deduplication window. Live handoff checks current consent and welcome-step readiness.

## OpenAI editorial assistant

The live assistant calls the OpenAI Responses API directly. Apply the D1 migrations, including `0011_assistant_provider.sql`, before deploying the assistant. Use `npx wrangler secret put OPENAI_API_KEY --config wrangler.production.local.jsonc --env production` to set the OpenAI project key as a Worker secret. The default model is `gpt-6.1-terra`. To use a different Responses API model that supports Structured Outputs, set the optional `OPENAI_MODEL` Worker variable. In the studio, **Settings → Integrations → OpenAI assistant** shows the model and lets the operator enable or disable the assistant. The editor offers the assistant when the key is configured and the setting is enabled.

Each request sends the prompt, the issue’s subject, preview text and design, its full content or selected blocks, and up to six recent live exchanges for that issue. Audience records and image files stay in LeapNewsletter. Image attachments use local placement and the alternative text supplied by the operator. Requests use `store: false`. The Worker saves conversation history in D1 and keeps live conversations separate from capture mode. OpenAI returns a proposal for the operator to review, apply and undo in the editor.

[OpenAI model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-terra) · [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## GitHub Sources

In **Settings → Sources**, choose the app’s assigned repository and branch. The studio reads the 20 most recent commit subjects and shows their dates, short SHAs and links to GitHub. Refresh the list to see newly pushed commits.

In the editor’s **Assistant** tab, select **Include recent commits** to give OpenAI up to five commit subjects, dates and full SHAs from that source. The proposal records the input references for review. Use the history to draft release notes or product updates, then verify which changes actually shipped. GitHub credentials, commit bodies and file contents stay outside the OpenAI request.

Production uses a private GitHub App installed only on the repository named in `GITHUB_SOURCES_REPO`. Give the app repository **Contents: read** and the GitHub-required **Metadata: read** permission. Set `GITHUB_SOURCES_APP_ID` and `GITHUB_SOURCES_INSTALLATION_ID` on the Worker and its PEM as the `GITHUB_SOURCES_PRIVATE_KEY` Worker secret. The Worker signs requests for short-lived installation tokens restricted to that repository, then reads its commit history over the GitHub REST API. Disabling Sources in Settings stops commit retrieval and assistant sourcing.

[GitHub App installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) · [GitHub commits API](https://docs.github.com/en/rest/commits/commits#list-commits)

## Capture simulations and live connections

Capture mode uses a local mailbox, a clock controlled by the Delivery lab, synthetic signed events, example.test sender checks and injectable failures.

| Capture feature                                                                                   | Live connection                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The assistant generates deterministic proposals from the prompt, issue and sample source context. | OpenAI powers the live assistant when configured.                                                                                                                                                                                                       |
| GitHub Sources generates sample commits for configured repository names and branches.             | A read-only GitHub App retrieves actual commit subjects for the assigned repository and branch.                                                                                                                                                         |
| CRM exposes a fixed synthetic directory, with local import associations and activity rows.        | Add an authenticated CRM directory and activity adapter. Preserve external contact IDs, check selected records again at import, and store consent in LeapNewsletter. Write activity to the real CRM through the adapter after an import or unsubscribe. |

The studio runs standalone. An embedded Clawnify workspace would need its own authenticated navigation and issue-edit bridge. Campaign and welcome scheduling already run through Cloudflare in live mode.

## Carry forward issued subscription links

Import the original audience CSV into the matching LeapNewsletter audience first. It carries status and consent provenance. For issued links, prepare a private manifest from the original database and submit it under operator authentication to `POST /api/audiences/{id}/legacy-links` in groups of at most 500. Keep the manifest out of logs and version control.

- Use each original contact’s email and `contacts.id` as `email` and `contactId`. The endpoint registers that identity for existing unsubscribe URLs in the target audience.
- For pending contacts with a previously sent confirmation, include `confirmation` with `token` from `confirm_token`, `sentAt` from `confirm_sent_at`, and `count` from `confirm_attempts`. Active original links retain their seven-day lifetime. An existing LeapNewsletter confirmation takes precedence.
- Set `keep` to `true` only when original delivery history shows the contact was sent an inactivity ask. For a contact removed for inactivity, also include `inactiveAt` from `unsubscribed_at` when `unsubscribe_reason` is `inactive`. Restoration requires the matching imported inactivity withdrawal. A later explicit unsubscribe or a provider suppression prevents restoration.

Verify the original link host still forwards requests to the canonical application while preserving the path, query and HTTP method. Confirm and unsubscribe links continue to use the original query format. The import reports matching memberships and the counts registered for each action.

## Verify delivery

Run `npm run build` and `npm test` to verify the capture studio and the production Worker. The production suite runs the actual scheduled handler with disposable D1 and R2, signed test callbacks, and an intercepted provider. Verify real inbox arrival and live callback delivery separately on a publication where sending a test has been authorized.

[Resend email API](https://resend.com/docs/api-reference/emails/send-email) · [Resend limits](https://resend.com/docs/api-reference/rate-limit) · [Signed webhook requests](https://resend.com/docs/webhooks/verify-webhooks-requests) · [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
