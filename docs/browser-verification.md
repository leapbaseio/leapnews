# Independent browser verification

## Reproduce

Run from the repository root with Node.js 22.13 or newer.

```sh
npm ci
npm run build
npx playwright install chromium
npm run test:browser
```

The harness applies migrations and seeds a fresh temporary D1 and R2 installation before starting Wrangler on an ephemeral loopback port. Playwright drives the built studio and the real local Worker. The widget test serves the copied script snippet from a second loopback origin. Browser actions initiate every write in these journeys. Read-only HTTP checks corroborate stored records, R2 bytes, and delivery counts. The studio demo on port 8846 is separate from both test servers.

## Results

Six Playwright journeys passed in Chromium with the local simulations.

| Journey | Observed result |
| --- | --- |
| Issue authoring and templates | Home showed its featured draft and updated the draft count. An editor created an issue, inserted, moved, removed and restored a block, and reopened the deep link with its text intact. A real R2 upload decoded in the browser and returned the same PNG bytes and MIME type. An invalid file showed an error and an unknown object returned 404. Desktop and 390 px previews used separate display sizes, stacked columns correctly at the narrow width, applied the image width setting, removed active custom HTML, and personalized the title with and without a first name. A saved template appeared beside the seven built-ins and a reused issue kept its content and design after the template was deleted. |
| Concurrent editing and assistant | Two tabs editing one revision produced real 409 responses. Changes to different blocks survived, and a later saving tab won on overlapping text while preserving the other block. The assistant used activity from a repository added in Settings, exposed its proposal and citations before application, and preserved the applied revision and conversation after undo, redo, save, and reload. |
| Audience, CSV, and CRM | An unfamiliar semicolon CSV with a BOM, a quoted multiline consent record, a claimed opt-in without evidence, and an invalid address was mapped in the studio. A second tab-delimited file added a historical withdrawal. The browser download contained provenance and protected a spreadsheet formula-like name. The simulated CRM required recorded evidence before importing a selected contact. |
| Scheduled delivery and recovery | The editor sent a personalized test with the latest preheader, scheduled the issue, and reopened it as scheduled. The lab held the issue before the due time and processed it after the clock advanced. A one-time recipient rejection gave two accepted results and one failure. Retrying produced a new receipt only for the rejected address, kept the accepted reader’s original receipt, and reflected a simulated delivery event in the report. |
| Signup, welcome, and queued opt-out | A reader submitted a real embedded signup from a different origin. Opening the mailbox link with GET kept membership pending. The button POST confirmed once, and the used link returned 410. The flow editor inserted, edited and removed a wait immediately after the trigger, then the live series processed one email on each of days 0, 3 and 7. A subsequent send-now broadcast skipped its queued reader after the reader unsubscribed through the captured welcome email. |
| Mobile accessibility | At 390 px, keyboard navigation reached the skip link and the main landmark. Dialog controls took keyboard focus, Tab returned to the first control without reaching the background, and Escape restored the focus of the New issue and Add member buttons. Home, populated Audience, and public signup fit the viewport. Axe reported zero violations across the tested WCAG 2.0, 2.1, and 2.2 A/AA rules in five states. The states were Home, New issue, populated Audience, Add member, and public signup. |

The browser run exposed two accessibility defects that were corrected before verification passed. Escape closed a modal without restoring its opening button, and a visually hidden table heading widened the Audience document to 494 px on a 390 px screen. The tests retain assertions for both. The CSV preview now distinguishes invalid addresses from row notes, which include valid contacts held pending for missing evidence.

The suite writes screenshots of the mobile Home, New issue, 390 px email preview, and partial delivery report under the ignored `test-results/` directory. These four states were also inspected visually. Scope is Chromium at the tested widths and the pilot’s simulated providers. Screen reader testing, other browser engines, and rendering in real mail clients are outside this browser run. Process restart and deeper provider lifecycle checks are documented in [independent API and storage verification](api-verification.md).
