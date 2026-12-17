// Bridge between the add-on and the Closing Desk page (runs only on Closing Desk). It passes the start/stop
// requests and their answers through window messages; it reads nothing else on the page.
document.documentElement.setAttribute('data-bmcd-listener', chrome.runtime.getManifest().version);
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const id = Math.random().toString(36).slice(2);
  const done = (r) => { window.removeEventListener('message', onReply); clearTimeout(t); sendResponse(r); };
  const onReply = (e) => { if (e.source === window && e.data && e.data.bmcd === 'page' && e.data.id === id) done(e.data); };
  const t = setTimeout(() => done({ ok: false, msg: 'Closing Desk did not answer. Reload it and click again.' }), msg.wait || 15000);
  window.addEventListener('message', onReply);
  window.postMessage({ bmcd: 'listener', id, type: msg.type, streamId: msg.streamId, meet: msg.meet }, location.origin);
  return true;
});
window.addEventListener('message', (e) => {
  if (e.source === window && e.data && e.data.bmcd === 'page' && e.data.event === 'stopped') chrome.runtime.sendMessage({ event: 'stopped' }).catch(() => { });
});
