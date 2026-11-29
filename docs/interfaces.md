# Local application interfaces

Each lane uses these fresh interfaces. All dates on the wire are UTC ISO strings. Unless specified, GET returns a JSON object or a bare array for a collection. POST and PATCH accept JSON. An error returns a 4xx or 5xx status and `{"error":"readable explanation"}`. Public forms also accept browser form submissions. Every identity is a string. Use the exported types in `shared/model.ts`.

## Core lane

Own `worker/core/`, `migrations/0001_core.sql`, `fixtures/pilot.sql` and core-specific tests. Export default Hono<AppEnv> from `worker/core/routes.ts`. Routes are mounted at the root and declare their full paths.

| Method and path | Input and result |
| --- | --- |
| GET, POST /api/issues | Array of Issue. Create with optional templateId, subject, audienceId. Return Issue. Flow-owned issues excluded from list. |
| GET, PATCH, DELETE /api/issues/:id | Fetch, patch authoring fields, delete draft. PATCH rejects changes to sending state. |
| POST /api/issues/:id/duplicate | Return independent draft. |
| POST /api/preview | Accept {issue, recipient?, blockId?}. Return {html}. May pass unsaved authoring changes. blockId returns isolated block HTML for conversion. |
| GET, POST /api/templates | Array of Template. Save with {issueId,name,description?}. |
| DELETE /api/templates/:id | Custom templates only. |
| GET, PATCH /api/settings | Settings. |
| GET, POST /api/audiences | Array of Audience. Create with {name}. |
| GET, POST /api/audiences/:id/members | Array of Member, with optional q/status query. Create with {email,firstName?,lastName?,evidence?}. |
| DELETE /api/audiences/:id/members/:memberId | Delete from list. Preserve applicable suppressions. |
| GET /api/audiences/:id/export | Download text/csv. |
| POST /api/audiences/:id/import | {csv, mapping?, evidence?, preview?}. Mapping uses field names email,firstName,lastName,status mapped to header strings. Return {headers,mapping,rows,added,updated,skipped,invalid}; preview makes no writes. |
| POST /api/audiences/:id/remind | Send eligible confirmations to local mailbox. Return {sent}. |
| GET /api/crm/contacts | Query q, audienceId, page. Return {contacts:[{id,email,firstName,lastName,status}],total}. |
| POST /api/audiences/:id/import-crm | {ids,evidence}. Return {added,updated,skipped,invalid}. |
| GET, POST /api/sources | Array of {id,repo,branch}. Create with {repo,branch?}. |
| DELETE /api/sources/:id | Remove configured repository. |
| GET /api/sources/:id/commits | Array of {sha,title,date}; optional q. |
| POST /api/assistant | {issue,prompt,mode?}. Return {reply,issue,sources:string[]}. Return a proposed issue for local Apply/Undo. |
| POST /api/images | Multipart field file. Return {url}. GET the returned URL to read R2. |
| GET /widget.js, GET /signup | Embeddable widget script and public form. audienceId query or data-audience attribute chooses list. |
| POST /api/subscribe | {audienceId?,email,firstName?,lastName?,website?} or form. Generic receipt. |
| GET, POST /confirm/:token and /unsubscribe/:token | GET renders inert form, POST makes transition. Return browser-readable result. |

Core exposes `getIssue(db,id):Promise<Issue|null>` and `getSettings(db):Promise<Settings>` from `worker/core/store.ts`, plus synchronous `renderEmail(issue,settings,recipient?,links?):string` from `worker/core/render.ts` (recipient fields email, firstName, lastName; links fields unsubscribe?, keep?, origin?). Core tables have these shared columns, with additional columns owned by core. `issues(id,subject,status,audience_id,scheduled_at,flow_id)`, `members(id,audience_id,email,first_name,last_name,status,source,evidence,unsubscribe_token,created_at)`, `audiences(id,name)`, `suppressions(email PRIMARY KEY,reason)` for durable global hard bounce/complaint, and `list_optouts(audience_id,email)` with a composite unique key. Normalized email is trimmed lowercase. `pilot_clock(id=1,now TEXT)` starts 2030-04-15T09:00:00.000Z. All durations and eligibility use this clock. `mailbox(id,kind,recipient,subject,html,headers,created_at,delivery_id)` stores accepted simulated messages with headers as JSON text. Consent messages use kind confirmation, null delivery_id and include the followable link. The core lane writes `consent_events(id,member_id,audience_id,source,created_at)` in the same transaction as a new subscribed transition. Delivery lane consumes these for welcome automation. The core lane owns these tables. Coordinate any extra cross-lane column before use.

## Delivery lane

Own `worker/delivery/`, `migrations/0002_delivery.sql` and delivery-specific tests. Export default Hono<AppEnv> from `worker/delivery/routes.ts`. Delivery uses transactional D1 intents, dispatch-time eligibility checks and a deterministic local provider linked to the shared mailbox. Never make a network request to an external delivery, queue, or callback provider.

| Method and path | Input and result |
| --- | --- |
| GET /api/issues/:id/preflight | {checks:[{label,status,detail}],eligible:number}. Optional audienceId query. |
| POST /api/issues/:id/test | {email}. Return receipt. |
| POST /api/issues/:id/send | {audienceId}. Freeze and queue; explicit tick hands off. Safe to retry. |
| POST /api/issues/:id/schedule | {audienceId,at} with explicit UTC offset. Return {jobId,at}. |
| POST /api/issues/:id/unschedule | Invalidate prior jobs. |
| GET /api/issues/:id/report | {counts:{total,queued,accepted,skipped,failed,delivered,opened,clicked,bounced,complained},recipients:[{id,email,status,attempts,detail,providerId}],...}. |
| GET, POST /api/flows | Array of Flow. Create {name,audienceId}. Return Flow. |
| GET, PATCH /api/flows/:id | Flow. Update name,audienceId,steps,status. Support draft/live/paused/archived. Document any additional edit operations. |
| GET /api/flows/:id/activity | Array of audit events with {id,email,action,at}. |
| GET /api/lab | {now,mailbox,jobs}. Mailbox newest first {id,kind,recipient,subject,html,headers,createdAt,deliveryId}. Jobs {id,kind,status,dueAt}. |
| POST /api/lab/tick | {minutes?:number,limit?:number,jobId?:string}. Advance virtual time and run due work deterministically. jobId explicitly redelivers a job for verification. |
| POST /api/lab/fault | {email,mode} where mode is reject-once, reject, timeout-after-accept, throttle-once, account, none. Configure simulated delivery behavior. |
| POST /api/lab/event | {eventId,deliveryId,type,at?}. Types delivered,open,click,soft-bounce,hard-bounce,complaint. Simulate authenticated provider boundary, reject unknown deliveries and event replay side effects. |
| GET, POST /api/audiences/:id/inactivity | Get review and enqueue explicit re-engagement as specified in ledger. |

## Studio lane

Own `index.html`, `web/` and UI-specific assets. Build the React TypeScript studio and use the Worker routes above. Support primary navigation, responsive layouts, keyboard controls, status and error feedback, persisted edits, templates, audiences, flows, sources and simulation controls. Show editor preview using the shared renderer (HTTP preview). After queueing, the UI may tick automatically or give a prominent direct action; retain an explicit enqueue/tick boundary for tests. Public confirmations and unsubscribe are served by core.

## Integration and acceptance

Supervisor owns build, Worker entry point, bindings, test harness and reconciliation. Validators own `test/api/` and `test/browser/` respectively. Use `PILOT_URL` for the isolated local app and independent fresh synthetic records per journey. The local fixture must be safe to reapply, seed a publication, sample issue(s), seven original template looks and a mailing list with examples of consent states. Register added routes and response fields here.

## Additional cross-lane details

Issue PATCH includes the client's revision for optimistic concurrency; a 409 returns {error,issue} with current state. Return updated Issue after a save. Implement desktop and mobile token layers. Settings support logo, defaultAudienceId, and additional saved senders. Per-send sender override uses `from` email. Provide GET /api/templates/:id/preview (HTML) to use in library cards. Add `POST /api/flows/:id/steps` with {kind,afterId?,minutes?} to insert a linked issue for an email step or a wait. PATCH /api/flows/:id can update existing steps and remove them. Flow creation optionally accepts `starter:"welcome"|"blank"` with the day 0, 3, 7 welcome series. Core exports `createIssue(db,input):Promise<Issue>` taking optional templateId, audienceId, flowId, subject, content. Flow builder uses this to create editable flow-owned emails. The /api/assistant route supports an optional blockId for targeted rewriting, plus drafting, source-grounded revision, style and undo. Document further assistant context/operation routes in the implementation. For inactivity, GET returns {eligible,waiting,removed,ready}, POST creates and returns the segmented Issue (both accept a days window). A tracking event requires a known provider attempt. Provide a deterministic signed callback path and a simulator action to generate authentic callbacks locally.

Sample data is an independent editorial publication called **The Fieldnotes**, focused on design and everyday objects. Use the existing letterpress, gallery, field-report and release-note genres as inspiration for distinctly authored sample mail. All addresses use example.test or another reserved domain. Include a verified sender on example.test, at least one unverified simulated domain and a saved audience named Fieldnotes readers. Start with one visually polished issue, a second distinct draft and mixed consent states. Use original templates and content throughout. Seed commands are rerunnable against an edited installation.

The sample issue title is **The printmaker’s table**. Its lead image is available at /images/print-table.jpg, with alt text describing an ink roller on layered orange and lilac print proofs. Use this image in the seed issue and its home lead story. Image links in actual mailbox messages should resolve to the sending app origin.

## Integrated interface notes

Flow step insertion accepts `afterId: null` immediately after the confirmation trigger. An omitted `afterId` appends before End. The flow revision protects a concurrent edit. For a deliberate broadcast retry, POST an empty object to `/api/issues/:id/retry`. Mailbox records expose `sender`, `providerId`, `key` and `status` for confirmation, test, broadcast and welcome messages. Optional integration states, additional response fields, fault modes, webhook signing and timer policies are documented in the [core contracts](../worker/core/README.md) and [delivery contracts](../worker/delivery/README.md).
