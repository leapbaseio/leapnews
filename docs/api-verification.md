# Independent API and storage verification

## Reproduce

From the pilot repository root, use Node.js 22.13 or newer and run these commands. Wrangler and the bundled Worker must be runnable on the host. The reported run used Node.js 24.18.0 and Wrangler 4.169.1.

```sh
npm ci
npm run build
node scripts/verify.mjs api
```

`npm run test:api` also runs the core and delivery suites before this independent group. The verification harness provides the contract checks with a seeded Worker, an isolated temporary state directory and a loopback port. The restart check creates a second, unseeded state directory. It stops its first Wrangler process, verifies the flushed D1 rows read-only, reapplies migrations, and starts a new process on the same origin. Both state directories are disposable. The tests use the pilot clock and reserved synthetic addresses throughout.

## Results

All eight tests passed against the integrated pilot. TypeScript checks, the client build and the Worker dry run succeeded. The API suite took about seven seconds after setup.

| Check | Observed result |
| --- | --- |
| Audience and CSV | A mapped semicolon CSV with a BOM and multiline proof previewed without writing. A case-variant duplicate stayed withdrawn, missing proof stayed pending, and an invalid address was rejected. Export shielded a formula-like cell and reimport restored the value and proof. A 501-record write was rejected and replay of the first 500 records added none. The broadcast produced one receipt for the only eligible membership ID. |
| Signup and reminders | A cross-origin request returned the neutral response. The honeypot left no member, the eleventh request on one network was rate-limited, and a ten-minute resend replaced the prior link. The seven-day token expired at the boundary. A rejected operator notice recorded a failure, three successful notices reached the cap, and concurrent confirmations made one transition. |
| Schedule generations | An early job left the issue empty. Reschedule, cancel and rebook at the same UTC instant produced three distinct generations. Both old jobs stayed cancelled. Five concurrent wakes of the current generation started one broadcast for the reader eligible at its actual start. |
| Dispatch, retry and consent | Five concurrent starts froze four recipient IDs. Eight wakes of one delivery produced one attempt and receipt. A pending and a late reader stayed out. A one-click opt-out during the queue skipped one frozen recipient without changing their other list. A refusal and an accepted timeout recovered to three unique receipts total. The retry kept the original individualized subject, preheader and sender after authoring and settings changed. The old unsubscribe link still revoked an outstanding reconfirmation after member deletion and recreation. |
| Acknowledgment window | A test message reached only its explicit address and created no broadcast rows. Throttled and timeout-after-accept recipients diverged as expected. At 24 hours the timed-out attempt stayed uncertain with one receipt, explicit retry queued nothing, and a fresh signed delivery event reconciled the original attempt without another receipt. |
| Provider callbacks and suppression | Bad signature, modified bytes, stale envelope, unknown correlation and out-of-range occurrence times had no metric or membership side effect. Replay of an event ID, even with a different signed type, added no facts. Delivery received after click preserved the earlier actual delivery time. Multiple clicks counted once. Soft bounce retained eligibility and hard bounce and complaint blocked other queued sends, survived membership deletion and prevented reimport and signup in a future list. |
| AI, GitHub and CRM simulations | Normalized repository duplicates were rejected. Search returned the requested synthetic commit and assistant citations matched it. Private, unavailable and disconnected source cases returned errors. An unavailable assistant left manual editing and durable history accessible. The CRM rejected undocumented, ineligible and missing records and imported only the documented contact with CRM provenance and no welcome enrollment. |
| Process restart with D1 and R2 | In the first process, concurrent confirmations persisted one consent transition and one day-0 welcome receipt. Before restart, D1 had two real broadcast receipts, one failed intent, one uncertain intent, a booked schedule, and signed events with replay deduplicated. The second process restored the issue, consent time, metric counts, schedule and exact R2 PNG bytes, MIME type and ETag. After recovery, D1 had three broadcast receipts with the original IDs, keys and payloads, plus the scheduled handoff and one welcome receipt on each of days 0, 3 and 7. |

These checks cover the loopback application and the documented simulator, with a single local D1/R2 installation per Worker and read-only inspection of the restart instance. Remote provider behavior, browser rendering, and distributed Worker deployments are outside the scope of this API report.
