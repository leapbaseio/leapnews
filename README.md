# LeapNews

**A self-hosted newsletter studio.** Write and design campaigns, manage subscriber consent, send newsletters and welcome emails, and see what happened after each send. A live installation serves one publication and supports individual accounts for teammates.

![The LeapNews issue editor showing a sample newsletter and its formatting controls](docs/images/editor.png)

[Try locally](#try-locally) · [Deploy your publication](docs/production-mail.md) · [Run the checks](#development)

## Try locally

Use Node.js 22.13 or newer. The local studio uses a sample publication called **The Fieldnotes** and a mailbox that captures sends. You can explore the full publishing workflow without provider accounts or API keys.

```sh
git clone https://github.com/leapbaseio/leapnews.git
cd leapnews
npm ci
npm start
```

Open [the local studio](http://127.0.0.1:8846/studio). The start command builds the app, applies the local database migrations, and loads the sample publication. Open **Campaigns → The printmaker’s table**, edit a block, then use **Review & send → Send test**. Read the captured message under **Delivery lab → Mailbox**.

You can also try the [signup page](http://127.0.0.1:8846/signup) with an `example.test` address. Use the mailbox to follow its confirmation link. The delivery lab lets you advance the simulated clock and run scheduled campaigns and welcome emails.

Local D1 data and R2 uploads live in `.wrangler/state`. Press Ctrl+C to stop the studio. Run `npm run dev` to reopen the existing build and saved state. Run `npm run build` after changing the app before restarting the local Worker.

## Self-host

The [deployment guide](docs/production-mail.md) covers a Cloudflare Worker with D1 and R2, a custom HTTPS domain, and mail delivery through Resend. It shows how to create the first owner, invite teammates, verify a sender, and see a real delivery receipt.

| Feature             | Local studio                           | Hosted publication                                              |
| ------------------- | -------------------------------------- | --------------------------------------------------------------- |
| Email and schedules | Captured email and a clock you control | Resend delivery and Cloudflare scheduling                       |
| Studio access       | Localhost workspace                    | Individual email sign-in codes and team invitations             |
| Writing assistant   | Sample proposals                       | Optional OpenAI connection                                      |
| GitHub Sources      | Sample commit feed                     | Optional read-only GitHub App for drafting from commit subjects |
| CRM                 | Sample records                         | A live CRM adapter would need to be added                       |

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
