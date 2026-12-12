# Boss Maker apps

One private home for every Boss Maker internal app. Each folder holds the exact files that deploy to its Cloudflare site.

| Folder | App | Cloudflare project | Live at |
| --- | --- | --- | --- |
| setter-desk/ | Setter Desk | bm-setter-desk (Pages) | setter.thebossmaker.com |
| closing-desk/ | Closing Desk | bm-closing-desk (Pages) | custom domain on bm-closing-desk |
| workspace/ | Kit Workspace | bm-workspace (Pages) | workspace.thebossmaker.com |
| workspace-api/ | Workspace API | bm-workspace-api (Worker) | bm-workspace-api.calm-tooth-d7fe.workers.dev |
| fulfillment-desk/ | Fulfillment Desk | bm-fulfillment-desk (Pages) | bm-fulfillment-desk.pages.dev |
| mock/ | Mock | bm-mock (Pages) | bm-mock.pages.dev |
| eee-listen/ | Errol Eats Everything listen page | eee-listen (Pages) | custom domain on eee-listen |
| blueprint-store/ | Blueprint store | bm-blueprint-store (Worker) | workers.dev |
| research/ | Research | bm-research (Worker) | workers.dev |
| command-center/ | Command Center | to be confirmed | to be confirmed |
| specs/ | Build specs and notes | n/a | n/a |

## Rules

- Every change bumps the app's version number (header, changelog, and the commit message), so builds can be told apart.
- Secrets (HighLevel, Slack, Sendblue keys) never go in this repo. They stay in each Cloudflare project's settings.
- Server code (`_worker.js`, `functions/`) is committed alongside the page it serves.
- Deploys: today by hand (Cloudflare, project, Create deployment, upload the folder). Planned: automatic deploy from GitHub Actions to the same Cloudflare projects, so domains and secrets stay as they are.

## Status

- Repo created Dec 12, 2026. App folders are added as each app's latest source is supplied.
- closing-desk: as supplied Dec 12, 2026 (closing-desk-v5-followups.zip: root app plus /v4 and /v5 pages).
- setter-desk: v2.0.5 in repo (queue scrolls in its own box); v2.0.4 is live until v2.0.5 is uploaded.
