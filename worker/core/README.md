# Core Worker contracts

The local D1 clock drives issue, audience, proof, signup and confirmation timestamps. The migration creates the publication and its first audience. The pilot fixture adds the two starter issues, seven original templates and sample reader states exactly once. The printmaker’s table uses the supplied photograph at `/images/print-table.jpg`.

## Authoring and rendering

Issue updates take the latest `revision` and return the saved issue. A stale update returns HTTP 409 with the current `issue` for client-side reconciliation. Authoring saves leave delivery status and scheduling fields alone. Draft duplication produces an independent ordinary issue. A personal template copies the blocks and resolved desktop design, and removing that template clears the optional source reference.

Desktop theme values are `paper`, `surface`, `ink`, `accent`, `font`, `width`, `titleSize`, `bodySize`, `subheadingSize`, `eyebrowSize`, `deckSize`, `lineHeight`, `headingLineHeight`, `fontWeight`, `titleWeight`, `spacing`, `padding`, `radius`, `buttonRadius`, `buttonPadding`, `showHeader` and `showFooter`. Valid font families are `serif`, `sans` and `mono`. Block styles accept `foreground` as well as the fields on the shared block model. Mobile stores differences relative to desktop and emits responsive rules at 600 pixels for type, card sizing and color, section gutters, button styling and branding. Columns stack at the same breakpoint. The HTML preview and actual mail use the same rendering function. The live preview client chooses the viewport for that HTML.

`GET /api/templates/:id/preview` returns HTML. `POST /api/preview` returns a complete `html` string, or a single safe block fragment for `blockId` conversion. Personalization happens after interpreting author Markdown or HTML and before presenting the escaped result. Author link and image targets take literal safe URLs. Uploads accept PNG, JPEG, GIF, WebP and AVIF files up to 5 MB and return an R2-backed relative URL. Rendered messages resolve local asset paths against their origin.

## Audience and consent

Audience objects include `pending`, `firstDue` and `reminderDue`. Member objects include `confirmationDue`, `confirmationError`, `lastConfirmationAt`, `consentAt` and `withdrawnAt`. Member lists accept `q`, `status`, `page` (one-based), `limit` (1–500) and `offset`. The response array includes an `X-Total-Count` header. The reminder endpoint accepts an optional `memberId`. Manual addition is pending by default. An operator can record preexisting consent with at least 12 characters of `evidence` unless the request explicitly specifies `status: "pending"`. A direct consent record creates no confirmation message or welcome enrollment.

Signup allows ten valid, non-honeypot requests in a rolling hour per hashed network identifier. Public confirmation resends use a ten-minute delay. Operator reminders use a one-day delay and three successful notices per pending consent cycle. Tokens expire in seven days and both confirmation and unsubscribe GET requests are read-only. Signup can start a new consent cycle after list withdrawal. Global provider suppression blocks renewal. Historical imported hard bounces prevent renewal for that list. Confirmations create consent events and list withdrawal history is retained independently of membership rows. Old unsubscribe links continue to identify their original address and list after removal.

CSV mapping supports `email`, `firstName`, `lastName`, `fullName`, `status`, `consentAt`, `evidence`, `source` and `withdrawnAt`. A request can supply a whole-file `status`, `statusMapping` by raw status value (including `skip`), or default `evidence`. Preview returns the raw header-to-cell records and projected counts for up to 5,000 data rows. Each write accepts up to 500 data rows. Results include `suppressed`, `unchanged` and `rejected` entries of `{row,reason}`. A row overrides file-level evidence when its evidence cell is populated. Subscribed imports require 12 characters of proof. Imports preserve existing consent and never append a welcome-triggering consent event.

## Simulations

Settings expose `transport` (`connected`, `disconnected`, `unavailable`), `senderReadiness`, `assistantEnabled`, `assistantAvailable`, `githubEnabled` and `crmAvailable`, alongside the shared fields. Only `example.test` is treated as a verified sender domain. Confirmation notices use the configured primary sender and store their inert-before-POST link in the local mailbox. The Lab can apply an account, reject or throttle simulation to confirmation attempts once its migration is present.

GitHub accepts up to ten unique normalized repositories. Repositories with a punctuation-separated `private` or `restricted` segment simulate an access restriction. Those with `offline`, `unavailable` or `missing` simulate an unavailable source. Dates, commit identifiers and commit copy are synthetic and repeatable. Repositories and settings persist in D1. CRM contacts come from a fixed address book under `example.test`. `GET /api/crm/contacts` defaults to 10 contacts per page. Imports rerun the source selection and consent checks and record local association and activity.

The assistant supports `draft`, `rewrite`, `design`, `subject` and `preheader`, with `revise` and `style` aliases. It infers a mode for ordinary prompts. It uses configured sources for draft and rewrite context. An optional `sourceIds` restricts that context and `blockId` targets rewrite or block styling. Selected block styling understands a hex color, numeric padding or alignment. The route validates the entire proposal, persists its conversation entry only against the submitted revision and leaves applying the proposed issue to one revision-checked authoring save. `GET /api/issues/:id/assistant` returns up to 75 conversation entries in chronological order.

## Focused verification

With the seeded pilot running on a local port, run `PILOT_URL=http://127.0.0.1:8846 node --test test/core/core.test.mjs` against an isolated test database. The checks create fresh synthetic records.
