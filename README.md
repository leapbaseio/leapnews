# OpenNewsletter

OpenNewsletter is a local newsletter studio for writing an issue, managing consent and following each message through delivery. React and TypeScript power the studio. A Hono Worker uses local D1 for publication data and R2 for uploaded images. The sample publication, The Fieldnotes, uses synthetic contacts and original editorial content.

## Launch

Use Node.js 22.13 or newer. Run these commands from this directory.

```sh
npm ci
npm start
```

Open [the studio](http://127.0.0.1:8846). The start command type-checks and builds both parts, applies the local migrations, loads the sample publication and starts Wrangler on loopback. Stop the process with Ctrl+C. To reopen the existing build and saved state, run `npm run dev`. Local D1 and R2 state lives under `.wrangler/state`.

## Verification

Run `npm run format` to apply the repository's formatting and `npm run format:check` to check it.

```sh
npm run build
npx playwright install chromium
npm test
```

`npm test` creates separate temporary storage, applies the migrations, seeds it, starts a Worker on an unused port and runs the API and browser journeys. Use `npm run test:api` or `npm run test:browser` for one group.

## Live Resend delivery

A separate production Worker supports Resend delivery, unattended scheduling, an optional OpenAI editorial assistant and read-only GitHub Sources. Capture mode simulates the assistant, GitHub Sources and CRM. See [Production mail and connected services](docs/production-mail.md) for setup, legacy subscription links and the remaining integrations. Run `npm run test:resend` to verify the production Worker with local provider fixtures.

## Local comparison

The default installation runs on loopback. Email, AI editing, GitHub source activity, CRM records and scheduled jobs use local simulations in this mode. The mailbox shows each accepted message, its rendered body and the links that a reader would receive. The simulated clock and job runner make it possible to inspect the interval between queueing an issue and handing it off.

## Try the publishing workflow

1. Open **Automations**, create a welcome series for **Fieldnotes readers**, and turn it on.
2. Open the [public signup form](http://127.0.0.1:8846/signup) and use an address such as `alex@example.test`. In **Delivery lab → Mailbox**, open the confirmation message, follow its link and confirm. Run due work to capture the first welcome message. Under **Clock & jobs**, advance three days for the second step and four more for the third.
3. From **Campaigns**, open _The printmaker’s table_. Edit the preview text or a content block, preview the issue, and use **Review & send → Send test** to capture a personalized test. **Save as template** adds the current design and content to the personal library.
4. Select **Send now** and the Fieldnotes audience. Open **Delivery lab** and run due work. Inspect two captured broadcasts to compare names and unsubscribe URLs. Apply a tracking event to a captured message, then open the issue's delivery results.
5. To exercise partial delivery, set a one-time rejection for a confirmed address under **Provider faults** before running due work for a new issue. Open the results, retry eligible failures and run due work again. The already accepted recipients retain their original receipts.

The clock starts at 09:00 UTC on 15 April 2030. In this pilot, advancing the clock and running due work are operator actions. The UI displays dates in the browser's time zone. [Behavior ledger](docs/ledger.md) · [Core and import contracts](worker/core/README.md) · [Transport, scheduler and tracking contracts](worker/delivery/README.md)

## Verification evidence and scope

The [independent browser report](docs/browser-verification.md) covers operator journeys, cross-origin signup, keyboard focus and mobile accessibility. The [independent API report](docs/api-verification.md) covers delivery races, suppression, signed events and D1/R2 recovery across a process restart. The [provenance record](docs/provenance.md) describes the extraction and independent build.

The studio uses its own API shapes, visual design and template copy. The deterministic assistant supports a bounded set of writing and styling operations. Sent and failed issues can be edited or saved as templates. An in-progress send keeps its approved content snapshot. Hosted workspace chat and rendering across third-party inbox clients remain outside the local test suite.

## License

OpenNewsletter is available under the [MIT License](LICENSE). The bundled [Geist font](public/brand/geist.woff2) is distributed under the [SIL Open Font License 1.1](public/brand/geist.OFL.txt).
