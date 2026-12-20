# Boss Maker Command Center — v1.1.0

Lives at **command.thebossmaker.com**. One page plus a small server (`_worker.js`) on Cloudflare Pages, the same setup as the Setter Desk. The server holds every API key; the browser never sees them.

## What's in it

- **Overview**: Today's plan (every suggestion, most important first), headline numbers, lead flow by week, cash vs costs, pipeline.
- **Leads**: leads per day, which campaigns bring qualified leads, speed to lead (5-minute clock), setter activity, leads waiting on a reply.
- **Sales calls**: held / no-show / cancelled / not logged, calls by week, what's booked, outcomes to log, Fathom recordings.
- **Overview** also has the funnel from ad click to client won, with the weakest step marked.
- **Email**: Instantly cold email: sent per day, real reply rate, bounces, interested replies, every campaign and sending inbox, and how many cold-email readers applied in HighLevel.
- **Ads**: spend, cost per lead / qualified lead / booked call, and every ad ranked by cost per qualified lead with a Scale / Keep / Watch / Cut call.
- **Money & clients**: cash vs costs, month pace, what a client costs (all costs and ads), runway from the cash on hand you enter, client delivery (day X of 60, phase, blocked tasks), upcoming and failed payments, refunds and disputes, deals, recent payments.
- **Team & payday**: scorecards (Andrae: touches vs target, untouched leads, replies waiting; Errol: show rate, calls logged, clients won vs pace), paydays on the 5th and 20th (weekend → Monday, send 2 business days early, US bank holidays skipped), cash vs payroll, the payroll list (editable).

Two roles: **owner** sees everything. **sales** (setters, closers) sees Overview, Leads and Sales calls only. Money, ads, deals and payroll are never sent to a sales login.

## Deploy (about 20 minutes, once)

1. **Cloudflare → Workers & Pages → Create → Pages → Upload assets.** Project name `bm-command`. Upload the `dist` folder (it holds `index.html` and `_worker.js`).
   Or from a terminal: `npx wrangler pages deploy dist --project-name bm-command`.
2. **Storage for the payroll list:** Workers & Pages → KV → Create namespace `bm-command-payroll`. Then in the Pages project → Settings → Bindings → add KV namespace, variable name `PAYROLL`.
3. **Settings → Variables and secrets** (mark the keys as secrets):

   | Name | Value |
   |---|---|
   | `SESSION_SECRET` | any long random string (40+ characters) |
   | `USERS` | see "Users" below |
   | `GHL_TOKEN` | HighLevel Private Integration token (see below) |
   | `GHL_LOCATION_ID` | `WvkHlM6U3y7H35pOKYLg` |
   | `GHL_CLOSER_USER_ID` | `KovStUJUyA20Wy8BacBk` (the calendar user whose calls count as sales calls) |
   | `GHL_CLOSER_USER_IDS` | optional, since 1.6.0: comma list of HighLevel user ids to read instead. Without it the user above is read plus every appointment on Consultation Call v2.0, whoever owns it |
   | `WHOP_API_KEY` | Whop Account API key (see below) |
   | `WHOP_ACCOUNT_ID` | `biz_5OaXG4PcFPu5xA` |
   | `FATHOM_API_KEY` | Fathom API key (optional) |
   | `META_ACCESS_TOKEN` | Meta system-user token with `ads_read` (optional, turns on the Ads tab) |
   | `META_AD_ACCOUNT_ID` | the Boss Maker ad account id, e.g. `act_123…` |
   | `META_API_VERSION` | optional, default `v23.0` |
   | `INSTANTLY_API_KEY` | Instantly API key (optional, turns on the Email tab) |

   Optional: to show each client's build progress, add a **D1 database** binding named `FULFILL_DB` pointing at `bm-setter-store` (the Fulfillment Desk's database). The Command Center only reads from it.
4. **Custom domains → Set up a custom domain → `command.thebossmaker.com`.** Cloudflare adds the DNS record.
5. Redeploy once after adding variables so the server picks them up.

## Users

Make a password hash on any computer with Node installed:

```
node tools/hash-password.mjs "a long password"
```

Then set `USERS` to a list like this (one entry per person):

```json
[
  {"email": "errol.henry@gmail.com", "name": "Errol", "role": "owner", "hash": "pbkdf2$100000$…"},
  {"email": "andrae@thebossmaker.com", "name": "Andrae", "role": "sales", "hash": "pbkdf2$100000$…"}
]
```

Removing someone from `USERS` signs them out at once. Sessions last 12 hours.

## Getting the keys (read-only everywhere)

- **HighLevel:** in The Boss Maker sub-account → Settings → Private Integrations → Create. Scopes: `opportunities.readonly`, `conversations.readonly`, `calendars.readonly`, `calendars/events.readonly`, `payments/transactions.readonly`, `locations.readonly`.
- **Whop:** whop.com/dashboard/developer → Account API Keys → Create. Give it read permissions only: payments, memberships, members (email), products/plans, and `payment:dispute:read` so disputes show.
- **Instantly:** Settings → Integrations → API Keys → Create (API v2). Read-only scopes for campaigns and accounts are enough.
- **Fathom:** Fathom → Settings → API Access → generate key.
- **Meta ads:** Business Settings → Users → System users → add one, assign the Boss Maker ad account with "View performance", then Generate token with `ads_read`.

**For ads to be ranked by results**, every ad's URL parameters must carry the names:
`utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_medium={{adset.name}}`
That's how a HighLevel lead is matched to the ad that brought it.

## Adding more ad platforms later

`_worker.js` has an `AD_PLATFORMS` list. Each platform returns rows of the same shape (`platform, campaign, adset, ad, spend, impressions, clicks, platformLeads`). Add `google` (covers YouTube ads) or `linkedin` next to `meta`, and the Ads tab, ranking and suggestions pick it up with no other changes.

## Freshness and speed

The server caches each answer for 60 seconds, so the page opens fast; the page refreshes itself every 2 minutes and the Refresh button pulls fresh numbers straight from each system.

## Next phase

- Inbox summaries for hello@thebossmaker.com (needs mailbox access plus an AI key).
- Google Ads / YouTube and LinkedIn adapters.
- Closing Desk feed (live calls, closer scorecards).

## Changelog

- **1.1.0** — Email tab (Instantly), funnel on Overview, what a client costs, runway, refunds and disputes, client delivery tracker (Fulfillment Desk), team scorecards with a setter target you set.
- **1.0.0** — first standalone release: sign-in with owner and sales roles; HighLevel, Whop, Fathom and Meta ads pulled server-side; Overview with Today's plan; Leads, Sales calls, Ads, Money & clients, Team & payday tabs; payroll list stored on the server.
