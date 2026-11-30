# LeapNews

**A self-hosted newsletter studio.** Write and design campaigns, manage subscriber consent, send newsletters and welcome emails, and see what happened after each send. One installation can host multiple organizations. Each has its own publication, team, subscribers, campaigns and integrations. Teammates use one email-code account across the workspaces that invite them.

![The LeapNews issue editor showing a sample newsletter and its formatting controls](docs/images/editor.png)

[Deploy your publication](docs/production-mail.md) · [Run the checks](#development)

## Self-host

LeapNews uses Resend for first-passkey setup codes, invitations, confirmations, test emails and newsletter delivery. Each teammate has a Better Auth account. The optional OpenAI assistant uses your API key. GitHub Sources uses a read-only GitHub App to retrieve real commits. Audience imports support CSV.

Follow the [deployment guide](docs/production-mail.md) to create the Cloudflare resources, apply migrations, register the first owner and connect a verified sender. For another organization, follow the [workspace provisioning guide](docs/provisioning.md). Use Node.js 22.13 or newer.

## Run locally

The local server uses the same sign-in and delivery as the hosted studio. Use a development Resend sender and an inbox you control. Put `RESEND_API_KEY`, `STUDIO_AUTH_FROM` and a random `BETTER_AUTH_SECRET` of at least 32 characters in a git-ignored `.dev.vars` file. The local origin defaults to `http://localhost:8846`.

```sh
npm ci
npm run db:migrate
node scripts/provision-workspace.mjs --config wrangler.jsonc --local --workspace default --owner owner@example.org
npm start
```

Replace the example owner address with your own. Open [studio sign-in](http://localhost:8846/sign-in) and choose **Set up my first passkey**. Verify your email, create a passkey with your device, then use **Sign in with a passkey** on future visits. **Settings → Account → Passkeys** lets you add an optional backup on a second device or security key. Once enrolled, you need a registered passkey to sign in. Local passkeys belong to localhost. Enroll separately on the production hostname. The local D1 database and uploads are separate from the hosted publication. Cloudflare runs the scheduler automatically on hosted installations. A public HTTPS endpoint is required for Resend delivery events.

## Development

The studio is built with React and TypeScript. A Hono Worker serves the API and manages D1 publication data and R2 media.

```sh
npm run format:check
npm run build
npx playwright install chromium
npm test
```

On Linux, use `npx playwright install --with-deps chromium` if browsers or system libraries are missing. `npm test` runs the API, browser, and hosted Worker suites with disposable storage and local provider fixtures. `npm run format` applies formatting.

See the [API and data contracts](worker/core/README.md), [delivery and scheduling contracts](worker/delivery/README.md), and [build provenance](docs/provenance.md) for implementation details.

## License

LeapNews is available under the [MIT License](LICENSE). The bundled Geist font is distributed under the [SIL Open Font License 1.1](public/brand/geist.OFL.txt).
