# Local delivery adapter

All work runs through the local Worker and D1. Starting a broadcast stores its approved issue and publication data, selected sender, link origin and eligible memberships in one D1 batch. Each recipient owns a durable delivery ID. That ID is also the key exposed in the mailbox. A due dispatch commits its state and stable mailbox receipt in one batch after checking current consent, list opt-outs and global suppressions. A standard schedule stores a generation and selects current eligible readers when it starts.

## Due work and recovery

- POST an empty object to `/api/lab/tick` to run currently due work. Pass `minutes` to advance the pilot clock and `limit` to cap processed jobs. Use `limit: 0` to advance time alone.
- POST `jobId` with a tick to wake a single job. Early, cancelled and already completed jobs cannot hand off another message.
- Configure a local failure with `POST /api/lab/fault` and `{"email":"reader@example.test","mode":"reject-once"}`. Other modes are `reject`, `throttle-once`, `timeout-after-accept`, `account` and `none`. The account fault affects the entire local simulation until cleared for the original address.
- Temporary dispatch failures retry one minute later, up to three attempts per automatic cycle. The acknowledgment recovery window is 24 hours from the first attempt. A lookup inside that window uses the original recipient payload and key. After the window or a consent change, unresolved acceptance remains visible as uncertain.
- After correcting a definite fault, use `POST /api/issues/{id}/retry` to enqueue eligible failed recipients. It returns the number queued and the issue. Accepted, skipped and uncertain rows keep their existing outcomes. A later authenticated event can resolve uncertainty.
- For flows, supply the loaded `revision` to PATCH or step insertion. When inserting, send `afterId: null` to place the new step immediately after the confirmation trigger, use a step ID to insert after it, or omit `afterId` to append before End. Email insertion creates a linked draft.
- PATCH accepts the ordered step array and can remove steps while keeping End. Reordering keeps each reader's completed steps and booked deadlines. Drafting an email cancels copies awaiting initial handoff. Removing an email also deletes its editable draft. Prior receipts and their events remain available. A reader completes the flow when only trailing waits and End remain.

## Simulated tracking

`POST /api/lab/event` signs the input through the local simulator. `POST /api/provider/events` validates the same input and expects `X-Pilot-Timestamp` and `X-Pilot-Signature`. The timestamp is a UTC ISO string within five minutes of the pilot clock. Sign the exact request bytes as `timestamp + "." + rawBody` using HMAC SHA-256 and lowercase hex with the local fixture key `opennewsletter.local.adapter.v1`. The prefix `sha256=` is optional. The signature protocol and fixture key are for local verification.

The body includes a unique `eventId`, the `deliveryId` or `providerId`, and a `type` of `delivered`, `open`, `click`, `soft-bounce`, `hard-bounce` or `complaint`. Optional `at` records the occurrence separately from request arrival. It can predate callback arrival and must be at or after recorded provider handoff. Open and click events follow the tracking setting frozen with the message. Results keep unique recipient metrics and the earliest time recorded for each metric.

## Inactivity

The default review window is 90 days. Choose 30–365 days. An open or click inside that window establishes recent tracking activity. Delivery and engagement history comes from the event ledger, with engagement matched across audiences by normalized email. A review requires five delivered issue IDs for the audience since the reader's latest join, consent, engagement or tracking start. Sending a re-engagement draft checks the segment again. Only confirmed, unbounced deliveries count as awaiting a response. Eligible readers have ten days from the later of completed handoff and confirmed delivery. An ask with no delivery evidence at its sweep closes without changing the membership. Public `GET /keep/{token}` records engagement and can reverse an inactivity removal for the same membership while list and address eligibility still permit it.

## Delivery checks

Against an isolated local instance with migrations applied, run:

```sh
PILOT_URL=http://127.0.0.1:8846 node --test --test-concurrency=1 test/delivery/lifecycle.test.mjs
```

The checks create fresh synthetic audiences, advance the virtual clock, and verify exact memberships and mailbox receipts.
