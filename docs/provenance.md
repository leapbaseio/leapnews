# Build provenance

This repository began with an empty Git tree. Its root commit is `c2fcd83d3a0cece68119de259808d28219dda9ec`. No upstream Git remote is configured. The comparison target was [Clawnify OpenNewsletter at the extraction pin](https://github.com/clawnify/OpenNewsletter/tree/4fff4f91852d5f1d76bd7dcff2ee1d24a7c173a7).

Three GPT-6.2 Sol xHigh extractors examined user journeys, API/data behavior and delivery/automation. A separate GPT-6.2 Astra xHigh reconciler checked the reports and produced the [behavior ledger](ledger.md). The extraction team ran the pinned revision's 282 tests and checked selected journeys in Chromium against its local Worker. Those results describe the reference. Source evidence was kept outside this repository.

Three fresh GPT-6.2 Sol xHigh builders received the ledger, the new project interfaces and an assigned worktree. Each started without the extraction chat history. The studio, core and delivery branches contain their independently written application code, schema, templates and initial tests. The supervisor integrated their commits. Two fresh GPT-6.2 Sol xHigh validators received the resulting pilot for browser/accessibility and API/persistence verification.

The Fieldnotes publication, its issue text, seven template designs and synthetic records are original fixtures. The print-table photograph was generated specifically for this project with ImageGen. The bundled Geist font is from Fontsource and carries its [SIL Open Font License 1.1 notice](../public/brand/geist.OFL.txt). React, Hono, Lucide, marked, parse5, Vite, Wrangler, Playwright and axe-core are general-purpose dependencies recorded in the package lock.

The final review compares reachable Git commit IDs, tracked authored-file hashes and consecutive normalized eight-line source windows across the two repositories. For the window comparison, whitespace is removed and lines shorter than 12 non-whitespace characters are skipped to reduce boilerplate matches. The signed-off results and replay commands accompany the verification evidence.
