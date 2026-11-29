# Production mail and connected services

The production Worker sends test mail, confirmation notices, campaigns and welcome emails through Resend. Cloudflare Cron Triggers run due work every minute using wall-clock time. The studio identifies this configuration as **Live · Resend**.

## Configure a publication

1. Use the production Wrangler environment with its own D1 database and R2 bucket. Set `PUBLIC_ORIGIN` to the canonical HTTPS origin and attach that origin as a Worker custom domain. It supplies subscription action links and media URLs.
2. Apply the D1 migrations with `npx wrangler d1 migrations apply DB --remote --env production`. The migrations install the built-in layouts. Reserve `npm run db:seed` for a separate capture database.
3. Set `RESEND_API_KEY` and `OPERATOR_PASSWORD` as Worker secrets. A Resend key with domain-read access lets the studio list verified sending domains and display provider DNS diagnostics. A sending-only key can hand off mail and use manual webhook setup. Resend validates the sender on handoff.
4. Build with `npm run build` and deploy with `npx wrangler deploy --env production`. In the HTTPS studio, sign in as `operator`, then configure the publication, verified sender and default audience in Settings.
5. Open **Settings → Integrations → Connect Resend webhook** with a key that can manage webhooks. The studio creates or reuses its endpoint and keeps the signing secret in D1. For manual setup, copy the endpoint and event list shown there into Resend, then paste the signing secret into the studio. Deployments that keep secrets in Cloudflare can supply `RESEND_WEBHOOK_SECRET` instead. The Worker secret takes precedence. Treat D1 backups that include a studio-managed secret as credentials.
6. Enable open and click tracking for the sending domain in Resend when engagement reporting is wanted. Keep the signed delivery, bounce and complaint webhook active for all live mail. The studio’s engagement toggle controls whether it records opens and clicks.

**Accepted** means Resend issued a receipt. **Delivered** means the Worker received a signed delivery event. The Worker shares a request-rate gate across campaign copies, welcome emails, confirmations and tests on the same database. Each cron run processes up to 30 delivery and automation jobs and up to 20 confirmation notices, so larger campaigns drain across several ticks. Resend throttling pauses subsequent handoffs for the provider’s wait. Quota exhaustion is reported as a definite failure. A campaign with failed or uncertain copies shows **Partial send** when some recipients were accepted.

The **Retry eligible failures** action lets the operator apply a corrected sender to definitively rejected recipients. A retry uses the approved issue content and original recipient selection. Uncertain handoffs reuse the frozen payload and key within the provider’s deduplication window. Live handoff checks current consent and welcome-step readiness.

## Capture mode and future connections

Capture mode uses a local mailbox, a clock controlled by the Delivery lab, synthetic signed events, example.test sender checks and injectable failures. It also provides the following three simulations through `worker/core/integrations.ts`. Their studio controls and API routes are disabled in live mode until a real adapter is supplied.

| Simulation | Live replacement |
| --- | --- |
| Assistant generates deterministic edit proposals from prompt, current issue and fixture source context. It persists proposal history and the editor applies accepted edits. | Add a model adapter such as OpenRouter. Keep the API key on the Worker, send the issue context and relevant prior turns, validate structured edits, and retain explicit apply and undo in the editor. Connect source retrieval separately when drafts need factual grounding. |
| GitHub generates sample commits for configured repository names and branches. | Add a read-only GitHub App or token. Exchange the configured owner, repository and branch for actual commit history, honor private-repository permissions, and return provider errors in the existing source list and search. Keep credentials on the Worker. |
| CRM exposes a fixed synthetic directory, with local import associations and activity rows. | Add an authenticated CRM directory and activity adapter. Preserve external contact IDs, check selected records again at import, and store consent in LeapNewsletter. Write activity to the real CRM through the adapter after an import or unsubscribe. |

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
