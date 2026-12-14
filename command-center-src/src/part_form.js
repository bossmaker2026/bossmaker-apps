
// Payroll form: saves a person to the shared payroll list when Save is pressed.
document.querySelectorAll('#payroll-form').forEach((f) => {
  f.addEventListener('reset', () => { f.elements.docId.value = ''; });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const row = { name: f.elements.pname.value.trim(), role: f.elements.role.value.trim(), amount: Number(f.elements.amount.value) || 0, method: f.elements.method.value.trim(), notes: f.elements.notes.value.trim() };
    if (!row.name) return;
    let ok = true;
    try { await BMAPP.savePayroll(Object.assign({ id: f.elements.docId.value || undefined }, row)); } catch (e) { ok = false; }
    document.querySelectorAll('#payroll-saved').forEach((p) => { p.hidden = !ok; });
    document.querySelectorAll('#payroll-unsaved').forEach((p) => { p.hidden = ok; });
    if (ok) f.reset();
  });
});
