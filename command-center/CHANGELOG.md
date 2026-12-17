# Command Center changelog

- 1.3.0 (Dec 17, 2026): PostHog tracking, on Errol's ask ("And also put post hog on command center"). The shared file desk-analytics.js (source in shared/) sends which tab is open and ordinary clicks to the PostHog project the ad funnel uses, with app = command-center, and identifies the signed-in person by email and role. No session recordings here, because the page shows pay and revenue figures; phone numbers, emails, lead names and dollar amounts are starred out of click text before it is sent. Off on one browser with ?bma=off. 1.2.0 stays on branch rollback-command-center-1.2.0.
- 1.2.0 (Dec 14, 2026): signs in through Cloudflare Access (checks Access's signed token; OWNER_EMAILS see everything, SALES_EMAILS see Overview, Leads and Sales calls). Password sign-in stays as a fallback. First deploy from this repo, at command.thebossmaker.com.
- 1.1.0 (Dec 11, 2026): Email tab (Instantly), funnel, what a client costs, runway, refunds and disputes, client delivery, team scorecards.
- 1.0.0 (Dec 11, 2026): first standalone build: HighLevel, Whop, Fathom and Meta ads read server-side; Overview, Leads, Sales calls, Ads, Money & clients, Team & payday tabs.
