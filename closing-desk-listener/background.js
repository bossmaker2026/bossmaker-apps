// Boss Maker Closing Desk Listener 1.0.0 (Dec 15, 2026)
// Click the add-on on the Google Meet tab: Chrome hands that tab's audio to the open Closing Desk tab, which
// transcribes it and fills the desk. Nothing is screen-shared, so presenting slides in Meet is untouched.
// Click again (or press Stop on the desk) to stop. Audio never goes anywhere but the Closing Desk tab.
const DESK = ['https://closingdesk.thebossmaker.com/*', 'https://bm-closing-desk.pages.dev/*', 'https://*.bm-closing-desk.pages.dev/*'];

function badge(text, color, tabId) {
  const o = tabId ? { tabId } : {};
  chrome.action.setBadgeText(Object.assign({ text }, o));
  if (color) chrome.action.setBadgeBackgroundColor(Object.assign({ color }, o));
}
function say(tabId, title) { chrome.action.setTitle({ tabId, title }); }
async function ask(deskId, msg) {
  try { return await chrome.tabs.sendMessage(deskId, msg); }
  catch (e) { return { ok: false, msg: 'Closing Desk did not answer. Reload the Closing Desk tab once (so the add-on can reach it), then click again.' }; }
}
async function flash(tabId, msg) {
  badge('!', '#c0392b', tabId); say(tabId, msg);
  setTimeout(() => { badge('', null, tabId); say(tabId, 'Closing Desk: listen to this Meet call (click again to stop)'); }, 6000);
}

chrome.action.onClicked.addListener(async (tab) => {
  const desks = await chrome.tabs.query({ url: DESK });
  if (!desks.length) return flash(tab.id, 'Open Closing Desk (the live call screen) in another tab first, then click again.');
  desks.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  const desk = desks[0];
  const st = await ask(desk.id, { type: 'status' });
  if (st && st.on) { await ask(desk.id, { type: 'stop' }); badge('', null); return; }
  if (!tab.url || !tab.url.startsWith('https://meet.google.com/')) return flash(tab.id, 'Click me on the Google Meet tab of the call.');
  let streamId;
  try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id, consumerTabId: desk.id }); }
  catch (e) { return flash(tab.id, 'Chrome would not capture this tab: ' + (e && e.message || e)); }
  const r = await ask(desk.id, { type: 'start', streamId });
  if (r && r.ok) { badge('ON', '#1e8449'); say(tab.id, 'Closing Desk is listening. ' + (r.msg || '') + ' Click to stop.'); }
  else flash(tab.id, (r && r.msg) || 'Closing Desk could not start listening.');
});

// The desk tells us when listening ends (Stop pressed, call screen left, tab closed).
chrome.runtime.onMessage.addListener((m) => { if (m && m.event === 'stopped') badge('', null); });
chrome.tabs.onRemoved.addListener(() => { chrome.tabs.query({ url: DESK }).then(t => { if (!t.length) badge('', null); }); });
