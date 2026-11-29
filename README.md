# OpenNewsletter local pilot

OpenNewsletter is a local newsletter studio for writing an issue, managing consent and following each message through delivery. React and TypeScript power the studio. A Hono Worker uses local D1 for publication data and R2 for uploaded images. The sample publication, The Fieldnotes, uses synthetic contacts and original editorial content.

## Launch

Use Node.js 22.12 or newer. From this directory run:

```sh
npm ci
npm start
```

Open [the studio](http://127.0.0.1:8846). The start command type-checks and builds both parts, applies the local migrations, loads the sample publication and starts Wrangler on loopback. Stop the process with Ctrl+C. To reopen the existing build and saved state, run `npm run dev`. Local D1 and R2 state lives under `.wrangler/state`.

## Verification

```sh
npm run build
npx playwright install chromium
npm test
```

`npm test` creates separate temporary storage, applies the migrations, seeds it, starts a Worker on an unused port and runs the API and browser journeys. Use `npm run test:api` or `npm run test:browser` for one group.

## Provider boundary

The studio is designed for a single operator on loopback. Email, AI editing, GitHub source activity, CRM records and scheduled jobs use local simulations. The mailbox shows each accepted message, its rendered body and the links that a reader would receive. The simulated clock and job runner make it possible to inspect the interval between queueing an issue and handing it off.
