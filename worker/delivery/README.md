# Newsletter delivery

Starting a broadcast records the approved issue, sender, link origin and eligible memberships in D1. A scheduled campaign selects recipients when it starts. The Worker checks current consent and suppression before handing each message to Resend.

## Scheduling and recovery

Cloudflare Cron Triggers run due work each minute. See [delivery setup and retry behavior](../../docs/production-mail.md#finish-setup-in-the-studio).

- After correcting a definite fault, use `POST /api/issues/{id}/retry` to enqueue eligible failed recipients. It returns the number queued and the issue. Accepted, skipped and uncertain rows keep their existing outcomes. A later authenticated event can resolve uncertainty.
- For flows, supply the loaded `revision` to PATCH or step insertion. When inserting, send `afterId: null` to place the new step immediately after the confirmation trigger, use a step ID to insert after it, or omit `afterId` to append before End. Email insertion creates a linked draft.
- PATCH accepts the ordered step array and can remove steps while keeping End. Reordering keeps each reader's completed steps and booked deadlines. Drafting an email cancels copies awaiting initial handoff. Removing an email also deletes its editable draft. Prior receipts and their events remain available. A reader completes the flow when only trailing waits and End remain.

## Tracking

Resend sends signed delivery and engagement events to `/api/resend/webhook`. Campaign reports use these events and handoff receipts.

## Inactivity

The default review window is 90 days. Choose 30–365 days. An open or click inside that window establishes recent tracking activity. Delivery and engagement history comes from the event ledger, with engagement matched across audiences by normalized email. A review requires five delivered issue IDs for the audience since the reader's latest join, consent, engagement or tracking start. Sending a re-engagement draft checks the segment again. Only confirmed, unbounced deliveries count as awaiting a response. Eligible readers have ten days from the later of completed handoff and confirmed delivery. An ask with no delivery evidence at its sweep closes without changing the membership. Public `GET /keep/{token}` records engagement and can reverse an inactivity removal for the same membership while list and address eligibility still permit it.

## Delivery checks

Run `node scripts/verify.mjs delivery` for isolated scheduling, failure and retry tests.
