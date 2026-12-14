
// ---------- Payday ----------
// Fixed schedule Errol set: the 5th and 20th (Andrae's cadence), weekend paydays move to Monday, ACH sent 2 business days before.
window.BMPAY = {
  DAYS: [5, 20], LEAD_BUSINESS_DAYS: 2, WARN_DAYS: 5,
  adjust(d) { const x = new Date(d); if (x.getDay() === 6) x.setDate(x.getDate() + 2); else if (x.getDay() === 0) x.setDate(x.getDate() + 1); return x; },
  holiday(d) {
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate(), wd = d.getDay();
    const nth = (n, w) => wd === w && Math.ceil(day / 7) === n;
    const lastMon = wd === 1 && day + 7 > new Date(y, m + 1, 0).getDate();
    const fixed = (mm, dd) => (m === mm && day === dd) || (wd === 1 && m === mm && day === dd + 1);
    return fixed(0, 1) || (m === 0 && nth(3, 1)) || (m === 1 && nth(3, 1)) || (m === 4 && lastMon) || fixed(5, 19) || fixed(6, 4) || (m === 8 && nth(1, 1)) || (m === 9 && nth(2, 1)) || fixed(10, 11) || (m === 10 && nth(4, 4)) || fixed(11, 25);
  },
  sendBy(pay) { const x = new Date(pay); let n = this.LEAD_BUSINESS_DAYS; while (n > 0) { x.setDate(x.getDate() - 1); if (x.getDay() !== 0 && x.getDay() !== 6 && !this.holiday(x)) n--; } return x; },
  upcoming(count) {
    const today = new Date(); today.setHours(0, 0, 0, 0); const out = [];
    for (let m = -1; out.length < count && m < 24; m++) {
      this.DAYS.forEach((day) => {
        const nominal = new Date(today.getFullYear(), today.getMonth() + m, day);
        const pay = this.adjust(nominal);
        if (pay >= today && out.length < count) {
          const from = day === 5 ? new Date(nominal.getFullYear(), nominal.getMonth() - 1, 16) : new Date(nominal.getFullYear(), nominal.getMonth(), 1);
          const to = day === 5 ? new Date(nominal.getFullYear(), nominal.getMonth(), 0) : new Date(nominal.getFullYear(), nominal.getMonth(), 15);
          out.push({ pay, sendBy: this.sendBy(pay), from, to });
        }
      });
    }
    return out;
  },
  fmt(d, withDay) { return d.toLocaleDateString('en-US', withDay === false ? { month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' }); },
  daysUntil(d) { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((d - t) / 864e5); },
  inWords(n) { return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? Math.abs(n) + ' days ago' : 'in ' + n + ' days'; }
};

dash.draw('nextPayday', {
  mount: () => setInterval(() => dash.draw('nextPayday'), 3600e3),
  update: (el) => { const p = BMPAY.upcoming(1)[0]; el.textContent = BMPAY.fmt(p.pay); const n = BMPAY.daysUntil(p.sendBy); el.classList.toggle('bm-bad', n <= 0); el.classList.toggle('bm-warn', n > 0 && BMPAY.daysUntil(p.pay) <= BMPAY.WARN_DAYS); },
  unmount: (el, t) => clearInterval(t)
});
dash.draw('sendBy', (el) => { const p = BMPAY.upcoming(1)[0]; el.textContent = BMPAY.fmt(p.sendBy) + ' (' + BMPAY.inWords(BMPAY.daysUntil(p.sendBy)) + ')'; });
dash.draw('payTotal', (el) => BM.text(el, 'payrollStats', () => BM.money(BM.one('payrollStats').perPayday)));
dash.draw('payPeople', (el) => BM.text(el, 'payrollStats', () => String(BM.one('payrollStats').people)));

dash.draw('paydayBanner', {
  mount: () => setInterval(() => dash.draw('paydayBanner'), 3600e3),
  update: (el) => {
    el.replaceChildren(); el.classList.remove('warn', 'bad');
    const p = BMPAY.upcoming(1)[0]; const toPay = BMPAY.daysUntil(p.pay); const toSend = BMPAY.daysUntil(p.sendBy);
    if (toPay > BMPAY.WARN_DAYS) return;
    const late = toSend < 0; const due = toSend <= 0;
    el.classList.add(due ? 'bad' : 'warn');
    const head = document.createElement('strong');
    head.textContent = late ? 'Payroll is late to send. ' : due ? 'Send payroll today. ' : 'Payday is coming. ';
    el.appendChild(head);
    el.appendChild(document.createTextNode('Payday is ' + BMPAY.fmt(p.pay) + ' (' + BMPAY.inWords(toPay) + '). Send the ACH by ' + BMPAY.fmt(p.sendBy) + ' (' + BMPAY.inWords(toSend) + ').'));
    const ps = BM.one('payrollStats'); const cs = BM.one('cashStats');
    if (ps) {
      el.appendChild(document.createTextNode(' Base pay due: '));
      const b = document.createElement('b'); b.dataset.source = 'payrollStats'; b.dataset.field = 'perPayday'; b.dataset.row = '0'; b.textContent = BM.money(ps.perPayday); el.appendChild(b);
      el.appendChild(document.createTextNode(', plus any commissions.'));
      if (cs && cs.thisMonth < ps.perPayday) {
        el.appendChild(document.createTextNode(' Cash collected this month ('));
        const c = document.createElement('b'); c.dataset.source = 'cashStats'; c.dataset.field = 'thisMonth'; c.dataset.row = '0'; c.textContent = BM.money(cs.thisMonth); el.appendChild(c);
        el.appendChild(document.createTextNode(") doesn't cover it yet, so it comes from reserves."));
      }
    }
  },
  unmount: (el, t) => clearInterval(t)
});

dash.draw('paySchedule', (tb) => {
  tb.replaceChildren();
  BMPAY.upcoming(4).forEach((p, i) => {
    const tr = document.createElement('tr');
    const n = BMPAY.daysUntil(p.pay); const ns = BMPAY.daysUntil(p.sendBy);
    const td = BM.cell(tr, BMPAY.fmt(p.pay)); if (i === 0 && n <= BMPAY.WARN_DAYS) td.className = ns <= 0 ? 'bm-bad' : 'bm-warn';
    const ts = BM.cell(tr, BMPAY.fmt(p.sendBy)); if (i === 0 && ns <= 0) ts.className = 'bm-bad';
    BM.cell(tr, BMPAY.fmt(p.from, false) + ' – ' + BMPAY.fmt(p.to, false));
    BM.cell(tr, BMPAY.inWords(n));
    tb.appendChild(tr);
  });
});

dash.draw('roster', (tb) => {
  const s = dash.data('payroll');
  const rows = s.status === 'ok' ? s.data.slice().sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0)) : [];
  BM.table(tb, 'payroll', rows, 5, (tr, r) => {
    tr.dataset.key = encodeURIComponent(r.id);
    BM.cell(tr, r.name); BM.cell(tr, r.role); BM.cell(tr, BM.money(Number(r.amount)), 'num'); BM.cell(tr, r.method);
    const td = document.createElement('td'); td.className = 'num';
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'bm-btn link'; edit.textContent = 'Edit';
    edit.addEventListener('click', () => {
      const f = document.getElementById('payroll-form'); if (!f) return;
      f.elements.docId.value = r.id; f.elements.pname.value = r.name || ''; f.elements.role.value = r.role || ''; f.elements.amount.value = r.amount == null ? '' : r.amount; f.elements.method.value = r.method || ''; f.elements.notes.value = r.notes || '';
      f.scrollIntoView({ behavior: 'smooth', block: 'center' }); f.elements.pname.focus();
    });
    const del = document.createElement('button'); del.type = 'button'; del.className = 'bm-btn link'; del.textContent = 'Remove';
    del.addEventListener('click', async () => {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Click again to remove'; return; }
      let ok = true;
      try { await BMAPP.removePayroll(r.id); } catch (e) { ok = false; }
      document.querySelectorAll('#payroll-unsaved').forEach((p) => { p.hidden = ok; });
      document.querySelectorAll('#payroll-saved').forEach((p) => { p.hidden = true; });
    });
    td.appendChild(edit); td.appendChild(del); tr.appendChild(td);
  }, 'Nobody on the payroll list yet. Add someone below.');
});

dash.draw('rosterNotes', (el) => {
  const s = dash.data('payroll');
  const notes = s.status === 'ok' ? s.data.filter((r) => r.notes).map((r) => r.name + ': ' + r.notes) : [];
  el.textContent = notes.join(' · ');
});
