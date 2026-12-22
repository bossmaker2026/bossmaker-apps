// bm-alerts-tick 1.0.0 (Dec 22, 2026): a timer and nothing else.
// Every 5 minutes it asks the Setter Desk to run its booking alerts check (GET /voice/booking-alerts on
// setter.thebossmaker.com; see bookingAlertsSweep in setter-desk/_worker.js). The desk decides what to post to Slack.
// This Worker holds no keys, reads no data and sends nothing itself. The desk's answer is counts only.
// Stop the timer: remove the cron trigger on this Worker in Cloudflare (Workers > bm-alerts-tick > Settings > Triggers),
// or set BOOKING_ALERTS=off on the bm-setter-desk Pages project to stop the alerts themselves.
const TARGET = 'https://setter.thebossmaker.com/voice/booking-alerts';
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch(TARGET, { headers: { 'user-agent': 'bm-alerts-tick/1.0.0' } }).then(r => r.text()).catch(() => null));
  },
  async fetch() {
    return new Response('bm-alerts-tick 1.0.0: a 5-minute timer for the Setter Desk booking alerts. Nothing to see here.', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  },
};
