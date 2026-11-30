# Workspace identity and routing

One LeapNews installation serves one publication per Better Auth organization. A workspace ID is its stable organization ID and slug. The publication name can change independently. The installation administrator registers workspaces and owners using the [provisioning guide](provisioning.md).

| Scope        | Data and configuration                                                                                                                                                                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installation | The Worker, HTTPS origin, static studio assets, email-code authentication, profile, session cookie, organization directory and memberships. The original D1 binding `DB` holds the Better Auth tables. The studio uses `STUDIO_AUTH_FROM` and the installation Resend key for sign-in and invitations.         |
| Publication  | Publication settings, sender authorization, tracking, signed webhook receipts, saved templates, campaigns, reports, audience, consent and suppression records, automations, scheduled jobs and retries, GitHub sources, OpenAI history and uploaded media. Each publication has a dedicated D1 and R2 binding. |
| Browser tab  | Its URL selects the workspace. Workspace-scoped API calls, editor state and cached reads use the same ID. Signing out ends the installation session across tabs.                                                                                                                                               |

## Membership and private routes

A verified account can own or edit different publications. Each workspace can have several owners. Invitations grant Editor access. After a teammate accepts, an owner can promote them in **Settings → Team**. Owners can manage the team and provider connections. To hand over ownership, promote a teammate and then select **Step down**. A workspace must keep at least one verified owner. After the first role change or member removal, **View role history** appears under **Members** and shows who made each change and when.

The gateway checks the session and resolves membership server-side on each private request, including team changes, HTML previews, CSV exports and studio page loads.

`GET /api/studio/workspaces` returns an array of `{id, publication, role}` for the signed-in account. Workspace routes use `/api/w/:id/<existing API suffix>` and `/studio/w/:id/<screen>`. The sign-in, sign-out and profile routes are installation-wide. Publishing operations sent to a legacy unscoped API URL address the original publication and require access to it.

## Existing installations

Workspace `default` uses the original `DB` and `IMAGES` in place. The identity migration transfers active members and outstanding invitations into Better Auth organizations and preserves existing accounts and sessions. Publication data stays in its original tables, including consent evidence, scheduled sends, retry envelopes, provider receipts and subscriber tokens. Previously distributed signup embeds, confirmation, unsubscribe, keep and media URLs continue to work.

Each additional workspace ID must match `^[a-z][a-z0-9]{0,30}$`. For example, `north` uses `WS_NORTH_DB`, `WS_NORTH_IMAGES` and workspace-specific credentials with the `WS_NORTH_` prefix. A new publication’s public endpoints use `/p/north`, including its signup widget, media, subscriber actions and Resend webhook. The scheduler runs queued work in the publication database where it was booked. Provider keys, signed events and sender authorization use the same workspace context. See the [production mail guide](production-mail.md).
