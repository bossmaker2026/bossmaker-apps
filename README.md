# Boss Maker apps

One private home for every Boss Maker internal app. Each folder holds the exact files that deploy to its Cloudflare site.

| Folder | App | Cloudflare project | Live at |
| --- | --- | --- | --- |
| setter-desk/ | Setter Desk | bm-setter-desk (Pages) | setter.thebossmaker.com |
| alerts-tick/ | Timer for the Setter Desk booking alerts (1.0.0, every 5 minutes) | bm-alerts-tick (Worker, cron) | workers.dev, nothing to open |
| closing-desk/ | Closing Desk | bm-closing-desk (Pages) | custom domain on bm-closing-desk |
| workspace/ | Kit Workspace | bm-workspace (Pages) | workspace.thebossmaker.com |
| workspace-api/ | Workspace API | bm-workspace-api (Worker) | bm-workspace-api.calm-tooth-d7fe.workers.dev |
| fulfillment-desk/ | Fulfillment Desk | bm-fulfillment-desk (Pages) | bm-fulfillment-desk.pages.dev |
| mock/ | Mock | bm-mock (Pages) | bm-mock.pages.dev |
| eee-listen/ | Errol Eats Everything listen page | eee-listen (Pages) | custom domain on eee-listen |
| blueprint-store/ | Blueprint store | bm-blueprint-store (Worker) | workers.dev |
| research/ | Research | bm-research (Worker) | workers.dev |
| command-center/ | Command Center (source in command-center-src/) | bm-command-center (Pages) | command.thebossmaker.com (behind Cloudflare Access) |
| study-desk/ | Study Desk (source in study-desk-src/) | bm-study-desk (Pages) | chunk.thebossmaker.com (behind Cloudflare Access) |
| governance-example/ | Governance example funnel (Sentinel Readiness, 1.0.0) | bm-governance-example (Pages) | governance.thebossmaker.com |
| salesteam/ | Sales team onboarding page for Savannah (page 1.1.0: deck v1.2, video v1.2), meant to come down after about a week | bm-salesteam (Pages) | salesteam.thebossmaker.com (behind Cloudflare Access: osugradtx@gmail.com, savannah@thebossmaker.com, hello@thebossmaker.com) |
| specs/ | Build specs and notes | n/a | n/a |

## Rules

- Every change bumps the app's version number (header, changelog, and the commit message), so builds can be told apart.
- Secrets (HighLevel, Slack, Sendblue keys) never go in this repo. They stay in each Cloudflare project's settings.
- Server code (`_worker.js`, `functions/`) is committed alongside the page it serves.
- Deploys: automatic. A change pushed to main in setter-desk/ or closing-desk/ publishes that folder to its Cloudflare Pages project (GitHub Actions, secret CLOUDFLARE_API_TOKEN). Run a deploy by hand from the Actions tab with "Run workflow".

## Status

- Repo created Dec 12, 2026. App folders are added as each app's latest source is supplied.
- closing-desk: Closing Desk 5.1.0, live (deployed from GitHub Dec 12, 2026). See closing-desk/CHANGELOG.md. Since 6.8.0 (Dec 20, 2026) a finished call's outcome is written to HighLevel (POST /api/outcome): contact fields Last Call Outcome, Last Call Outcome Date and, for a sale, Sale Amount, the Sales Pipeline opportunity, and the tag sale-logged. The desk's GHL_TOKEN needs the opportunities read and write scopes for the opportunity step; without them the fields and the tag are still written and the call record says the opportunity step failed.
- setter-desk: v2.0.5, live (deployed from GitHub Dec 12, 2026). 3.11.1 (Dec 22, 2026): the alert email names its sender (emailFrom), without it HighLevel sends an empty From and Slack never gets it. 3.11.0 (Dec 22, 2026): Slack alerts. GET /voice/booking-alerts (called every 5 minutes by the Worker bm-alerts-tick, source in alerts-tick/, deployed by hand) posts to the booking alerts channel in Slack when an automatic text to someone with a call booked fails, and when a new booking has had no call after 60 minutes of shift time. It posts by a HighLevel email to one contact that holds the channel's Slack address, the same way the HighLevel workflow alerts reach that channel. Settings on bm-setter-desk: BOOKING_ALERTS (on / off; when it is neither, the D1 row bkalert_meta/mode decides, and with no row it runs in practice and only records), secret ALERT_SLACK_EMAIL, optional ALERT_DAYS_OFF and ALERT_NO_CALL_MIN. D1 collections bkalert and bkalert_meta. Practice test: tools/booking-alerts-test.mjs (in-memory database, fake HighLevel). Rollback branch rollback-setter-desk-3.10.0. 3.10.0 (Dec 20, 2026): tracking only. PostHog reports the real desk version, lead events carry contact_id, new events dial_placed, dial_result_logged, desk_text_sent. The changelog is the comment at the top of the script in setter-desk/index.html.
- command-center: 1.6.0 (Dec 20, 2026: sales calls count every closer, by reading every appointment on Consultation Call v2.0 as well as the one calendar user, or the people listed in the optional GHL_CLOSER_USER_IDS; 1.5.1, Dec 17, 2026, was the Closing Desk live feed switched on with the DESK_DB binding; 1.5.0 was the favicon and the feed code; 1.4.0 was HighLevel through the Setter Desk relay and the live DM chats tab; 1.3.0 was PostHog tracking), first deployed from GitHub Dec 14, 2026. Build: edit command-center-src/, run `python3 build.py` there, copy dist/index.html and dist/_worker.js into command-center/. Settings in Cloudflare: KV binding PAYROLL; variables ACCESS_TEAM_DOMAIN, ACCESS_AUD, OWNER_EMAILS, SALES_EMAILS, GHL_LOCATION_ID, WHOP_ACCOUNT_ID; secrets GHL_TOKEN, WHOP_API_KEY, FATHOM_API_KEY, META_ACCESS_TOKEN, INSTANTLY_API_KEY (each optional; a missing one shows as "not connected"). Since 1.4.0 it needs no HighLevel key of its own: it reads HighLevel through the Setter Desk relay (POST /voice/cc-read on setter.thebossmaker.com, reads only) with the secret CC_RELAY_KEY, which must hold the same value on bm-command-center and bm-setter-desk (made by a script, never typed). Whop and Fathom panels still need WHOP_API_KEY and FATHOM_API_KEY.

## Shared code
- shared/team-inbox.js (Team tab, Team Inbox 2.6.0: messages, voice notes, 1-to-1 in-app calls, group huddles on Google Meet, agenda, activity log) and shared/inbox-server.js (its /api/inbox and /api/events routes).
- After editing either, run `python3 tools/sync-shared.py`. It copies them into setter-desk/ and closing-desk/, and both deploy on push.
- shared/desk-analytics.js (1.2.0, Dec 20, 2026). 1.1.0: Closing Desk call events carry contact_id and appointment_id, plus sale_logged and follow_up_scheduled (copied into closing-desk/ only, by hand, for Closing Desk 6.8.0, which still holds 1.1.0). 1.2.0: Setter Desk lead_opened and lead_work_started carry contact_id, and a page with no data-version on its script tag reports the version in its header line (copied into setter-desk/ only, for Setter Desk 3.10.0; setter-desk/index.html has no data-version, so bump the header line only; setter-desk/practice.html still carries data-version, bump it there too). Copy it by hand into the one app being released: tools/sync-shared.py would also overwrite closing-desk/team-inbox.js, which holds a one-line change that is not in shared/ (a practice call does not count as on a call), and would redeploy the Command Center. Earlier: PostHog tracking for the Closing Desk (6.3.0), Setter Desk (3.4.2) and Command Center (1.3.0). 1.0.1 and 1.0.2 only change Setter Desk tracking (the practice recording starts at Start the call; lead_opened fires when a row is opened), so the Closing Desk and Command Center folders still hold 1.0.0 until their next build; when the sync script next copies it there, change ?v=1.0.0 to the new number in their script tags. The same sync script copies it into all three folders. It holds PostHog's public browser key only (it can only send events). Recordings start when a call starts on the desks; the Command Center sends screens and clicks only. Prospect names, phones, emails and messages are starred out in the browser.
- Everything is stored in the shared D1 database bm-setter-store (tables inbox, team, events).
- Database reads (Dec 17, 2026): the Cloudflare free plan allows 5,000,000 D1 rows read a day across the account, and bm-setter-store passed it that day. A poll must ask only for what changed since its last answer (table docs has the index docs_coll_updated on coll, updated_at; /api/store/<coll>?since=<time>), never re-read a whole list on a timer. Setter Desk 3.5.1 does this for leads, the queue's call records and the called-log.
- Huddles (2.6.0): optional Cloudflare secrets GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_MEET_REFRESH_TOKEN (scope meetings.space.created, from hello@thebossmaker.com) let the Huddle button make a fresh Meet room by itself. Without them it uses the team room or a pasted Meet link.
- study-desk: 3.1.0 (Dec 15, 2026). Settings in Cloudflare: ACCESS_TEAM_DOMAIN, ACCESS_AUD, ALLOWED_EMAILS, KV binding STUDY. Without them the page refuses everyone.
