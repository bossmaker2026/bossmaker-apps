
// ---------- Headline and tiles ----------
dash.draw('h-cash', (el) => BM.text(el, 'cashStats', () => BM.money(BM.one('cashStats').thisMonth)));
dash.draw('h-untouched', (el) => BM.text(el, 'queueStats', () => String(BM.one('queueStats').untouched)));
dash.draw('h-calls', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').upcoming7)));
dash.draw('goal', (el) => { const r = BM.one('cashStats'); el.textContent = r ? BM.short(r.goal) : '—'; });

dash.draw('cashMonth', (el) => BM.text(el, 'cashStats', () => BM.money(BM.one('cashStats').thisMonth)));
dash.draw('cashLast', (el) => BM.text(el, 'cashStats', () => BM.money(BM.one('cashStats').lastMonth)));
dash.draw('cashPctGoal', (el) => BM.text(el, 'cashStats', () => BM.pct(BM.one('cashStats').pctGoal)));
dash.draw('pctCosts', (el) => {
  BM.text(el, 'cashStats', () => BM.pct(BM.one('cashStats').pctCosts));
  const r = BM.one('cashStats'); el.classList.toggle('bm-bad', !!r && r.pctCosts < 1); el.classList.toggle('bm-ok', !!r && r.pctCosts >= 1);
});
dash.draw('costs', (el) => BM.text(el, 'cashStats', () => BM.money(BM.one('cashStats').costs)));

dash.draw('untouched', (el) => {
  BM.text(el, 'queueStats', () => String(BM.one('queueStats').untouched));
  const r = BM.one('queueStats'); el.classList.toggle('bm-bad', !!r && r.untouched > 0); el.classList.toggle('bm-ok', !!r && r.untouched === 0);
});
dash.draw('touchedCount', (el) => BM.text(el, 'queueStats', () => String(BM.one('queueStats').touched)));
dash.draw('oldestWait', {
  mount: (el) => setInterval(() => dash.draw('oldestWait'), 60000),
  update: (el) => { const r = BM.one('queueStats'); el.textContent = r && r.oldestUntouchedAt ? BM.ago(r.oldestUntouchedAt) : (r ? 'nobody' : '—'); },
  unmount: (el, t) => clearInterval(t)
});

dash.draw('upcoming7', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').upcoming7)));
dash.draw('showRate', (el) => BM.text(el, 'callStats', () => BM.pct(BM.one('callStats').showRate)));
dash.draw('unlogged', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').unlogged)));

dash.draw('due14', (el) => BM.text(el, 'dueStats', () => BM.money(BM.one('dueStats').due14)));
dash.draw('dueCount', (el) => BM.text(el, 'dueStats', () => String(BM.one('dueStats').count14)));
dash.draw('overdue', (el) => {
  BM.text(el, 'dueStats', () => BM.money(BM.one('dueStats').overdue));
  const r = BM.one('dueStats'); el.classList.toggle('bm-bad', !!r && r.overdue > 0);
});
dash.draw('failedCount', (el) => BM.text(el, 'failedStats', () => String(BM.one('failedStats').count)));

const stageCount = (name) => { const s = dash.data('stages'); if (s.status !== 'ok') return null; const r = s.data.find((x) => x.stage === name); return r ? r.count : 0; };
dash.draw('qualNoBook', (el) => BM.text(el, 'stages', () => String(stageCount('Qualified - Did Not Book'))));
dash.draw('bookedStage', (el) => BM.text(el, 'stages', () => String(stageCount('Discovery Call Booked'))));
dash.draw('fuStage', (el) => BM.text(el, 'stages', () => String(stageCount('Follow-Up Call Booked'))));

dash.draw('held', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').held)));
dash.draw('noshow', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').noshow)));
dash.draw('cancelled', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').cancelled)));
dash.draw('unlogged2', (el) => BM.text(el, 'callStats', () => String(BM.one('callStats').unlogged)));
