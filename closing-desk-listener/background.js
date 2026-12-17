// Boss Maker Closing Desk Listener 1.1.0 (Dec 17, 2026). 1.1.0: no more "open Closing Desk first" error. With no desk tab
// open, one click opens Closing Desk next to the Meet tab, waits for it, and the desk opens the call that matches the Meet room.
// Earlier: 1.0.0 (Dec 15, 2026)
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

const DESK_URL = 'https://closingdesk.thebossmaker.com/?view=new&from=listener';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Wait until the desk page answers (it has loaded and is signed in). Gives up after about 40 seconds.
async function ready(deskId) {
  for (let i = 0; i < 40; i++) {
    let r = null;
    try { r = await chrome.tabs.sendMessage(deskId, { type: 'status', wait: 900 }); } catch (e) { r = null; }
    if (r && r.ok) return r;
    await sleep(1000);
  }
  return null;
}

chrome.action.onClicked.addListener(async (tab) => {
  const onMeet = tab.url && tab.url.startsWith('https://meet.google.com/');
  let desks = await chrome.tabs.query({ url: DESK });
  desks.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  let desk = desks[0];
  if (desk) {
    const st = await ask(desk.id, { type: 'status' });
    if (st && st.on) { await ask(desk.id, { type: 'stop' }); badge('', null); return; }
  }
  if (!onMeet) return flash(tab.id, 'Click me on the Google Meet tab of the call.');
  if (!desk) { // v1.1.0: open the desk for them instead of an error
    badge('…', '#7f8c8d', tab.id); say(tab.id, 'Opening Closing Desk…');
    desk = await chrome.tabs.create({ url: DESK_URL, index: tab.index + 1, active: true, windowId: tab.windowId });
  }
  if (!(await ready(desk.id))) return flash(tab.id, 'Closing Desk did not open. Sign in to it in the tab that opened (or switch it to the new desk), then click me again on the Meet tab.');
  let streamId;
  try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id, consumerTabId: desk.id }); }
  catch (e) { return flash(tab.id, 'Chrome would not capture this tab: ' + (e && e.message || e)); }
  const r = await ask(desk.id, { type: 'start', streamId, meet: tab.url });
  if (r && r.ok) { badge('ON', '#1e8449'); say(tab.id, 'Closing Desk is listening. ' + (r.msg || '') + ' Click to stop.'); }
  else flash(tab.id, (r && r.msg) || 'Closing Desk could not start listening.');
});

// The desk tells us when listening ends (Stop pressed, call screen left, tab closed).
chrome.runtime.onMessage.addListener((m) => { if (m && m.event === 'stopped') badge('', null); });
chrome.tabs.onRemoved.addListener(() => { chrome.tabs.query({ url: DESK }).then(t => { if (!t.length) badge('', null); }); });
