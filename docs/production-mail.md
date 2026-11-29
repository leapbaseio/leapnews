# Resend delivery

The production Worker sends test emails, double-opt-in notices, campaigns and welcome emails through Resend. A Cloudflare Cron Trigger processes scheduled work every minute using wall-clock time. The local comparison app stays in capture mode on port 8846.

## Configure a publication

Use the `production` Wrangler environment with its own D1 database and R2 bucket. Production expects a fresh, migrated database. Apply the schema without the local demo seed. A database records its delivery mode and rejects attempts to reuse the other mode’s data.

1. Set `env.production.vars.PUBLIC_ORIGIN` in `wrangler.jsonc` to the canonical public HTTPS origin. Configure the matching custom domain under `env.production.routes` or attach the domain in the Cloudflare dashboard. This origin is used for signup, media and subscription action links.
2. Provision the production D1 database and R2 bucket in the intended Cloudflare account. Add the production database ID to the existing `env.production.d1_databases` entry. Apply migrations with `npx wrangler d1 migrations apply DB --remote --env production`.
3. Set Worker secrets with `npx wrangler secret put NAME --env production`. Set `RESEND_API_KEY` to a key with sending and domain-read access. Set `OPERATOR_PASSWORD` to a unique password for the studio’s `operator` account.
4. Register `https://<your-publication-host>/api/resend/webhook` in Resend. Select `email.delivered`, `email.bounced`, `email.complained`, `email.opened` and `email.clicked`. Set the endpoint’s signing secret as the Worker secret `RESEND_WEBHOOK_SECRET`. The Worker verifies the raw Svix signature, correlates the message to its delivery or confirmation notice, deduplicates recipient events and applies permanent suppression. Configure open/click tracking on the Resend domain to receive those events.
5. Run `npm run build` and `npx wrangler deploy --env production` when ready to deploy. Open the HTTPS studio, sign in as `operator`, and select the publication name, sender identity and default list under Settings. The sender must use a verified domain in the configured Resend account. Review & send checks sender status, available SPF/DKIM records, DMARC, content size and eligible recipients.

The production studio identifies itself as **Live · Resend**. Test messages go to the address entered. The delivery lab and its fault and clock controls are disabled. Public signup, unsubscribe and keep links work without studio credentials. Repository, CRM and assistant data remain local simulations. Configure a real audience through consented signup or import.

## Existing subscriber lists

The signup endpoint accepts the original form field names as well as the new ones. Old confirm, unsubscribe and keep URLs need their original tokens and matching membership or delivery records in the target database. Copying a subscriber list alone cannot restore previously issued action links. An inactivity campaign duplicated before this fix may already have lost its segment metadata. Recreate that draft from the audience’s inactivity review to restore its targeting.

## Delivery verification

Run `npm run test:resend` to exercise the production Worker with disposable storage and a recording provider fixture. The test covers the actual Cron Trigger handler, D1 claims, idempotent delivery, confirmation, signed webhook correlation and bounce suppression. It requires no Resend credentials. Run `npm test` for the full capture and production suites.

Operator status **Accepted** means the provider issued a receipt. **Delivered** comes from a provider delivery event. If a response is lost, the worker retries with the frozen message and original idempotency key within the provider window. Checks at handoff honor current consent and current welcome-step readiness.

[Resend send API](https://resend.com/docs/api-reference/emails/send-email) · [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys) · [Signed webhook requests](https://resend.com/docs/webhooks/verify-webhooks-requests) · [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
