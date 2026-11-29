# LeapNews

**A self-hosted newsletter studio.** Write and design campaigns, manage subscriber consent, send newsletters and welcome emails, and see what happened after each send. A live installation serves one publication and supports individual accounts for teammates.

![The LeapNews issue editor showing a sample newsletter and its formatting controls](docs/images/editor.png)

[Deploy your publication](docs/production-mail.md) · [Run the checks](#development)

## Self-host

LeapNews uses Resend for sign-in codes, invitations, confirmations, test emails and newsletter delivery. Each teammate has a Better Auth account. The optional OpenAI assistant uses your API key. GitHub Sources uses a read-only GitHub App to retrieve real commits. Audience imports support CSV.

Follow the [deployment guide](docs/production-mail.md) to create the Cloudflare resources, apply migrations, register the first owner and connect a verified sender. Use Node.js 22.13 or newer.

## Run locally

The local server uses the same sign-in and delivery as the hosted studio. Use a development Resend sender and an inbox you control. Put `RESEND_API_KEY`, `STUDIO_AUTH_FROM` and a random `BETTER_AUTH_SECRET` of at least 32 characters in a git-ignored `.dev.vars` file. The local origin defaults to `https://127.0.0.1:8846`.

```sh
npm ci
npm run db:migrate
npx wrangler d1 execute DB --local --file "$HOME/leapnews-owner.sql"
npm start
```

Create the private owner SQL file using the [first-owner instructions](docs/production-mail.md#initialize-the-database-and-first-owner). Open [studio sign-in](https://127.0.0.1:8846/sign-in) and enter the code sent to that address. Wrangler uses a local development certificate. The local D1 database and uploads are separate from the hosted publication. Cloudflare runs the scheduler automatically on hosted installations. A public HTTPS endpoint is required for Resend delivery events.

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
