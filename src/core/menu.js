// The app's own drop-down menus (v46): a list drawn by the app in place of the system's picker, so it looks the same
// everywhere. pickFrom(select) keeps the <select> as the value holder (hidden) and puts a button in front of it.
const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10l5 5 5-5"/></svg>';
const list = document.createElement('div');
list.className = 'menu'; list.hidden = true; list.setAttribute('role', 'listbox');
document.body.appendChild(list);
let openBtn = null;
const picks = [];
export function closeMenu() { if (openBtn) { openBtn.setAttribute('aria-expanded', 'false'); openBtn = null; } list.hidden = true; }
// Under its button, as wide as the button at least; above it only when there is no room below
export function place(el, btn) {
  const r = btn.getBoundingClientRect(), below = innerHeight - r.bottom - 14, above = r.top - 14;
  el.style.minWidth = r.width + 'px'; el.style.maxHeight = '';
  const h = el.offsetHeight, up = h > below && above > below;
  el.style.maxHeight = Math.max(120, up ? above : below) + 'px';
  el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, r.left)) + 'px';
  el.style.top = (up ? Math.max(8, r.top - Math.min(h, above) - 6) : r.bottom + 6) + 'px';
}
export function openMenu(btn, items, cur, onPick) {
  closeMenu();
  list.innerHTML = '';
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(String(it.v) === String(cur))); b.textContent = it.label;
    b.addEventListener('click', () => { closeMenu(); onPick(it.v); });
    list.appendChild(b);
  }
  list.hidden = false; place(list, btn);
  openBtn = btn; btn.setAttribute('aria-expanded', 'true');
  const sel = list.querySelector('[aria-selected="true"]'); if (sel) sel.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('pointerdown', e => { if (openBtn && !list.contains(e.target) && !openBtn.contains(e.target)) closeMenu(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('resize', closeMenu);
export function pickFrom(sel) {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'pickbtn'; btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-label', sel.getAttribute('aria-label') || '');
  btn.innerHTML = '<span></span>' + CHEV;
  sel.hidden = true; sel.after(btn); picks.push({ sel, btn });
  btn.addEventListener('click', () => {
    if (openBtn === btn) { closeMenu(); return; }
    openMenu(btn, [...sel.options].map(o => ({ v: o.value, label: o.textContent })), sel.value, v => { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); syncPicks(); });
  });
  syncPicks();
}
// The buttons show what their selects hold (call after setting a select's value or options from code)
export function syncPicks() {
  for (const { sel, btn } of picks) { const o = sel.options[sel.selectedIndex] || sel.options[0]; btn.firstChild.textContent = o ? o.textContent : ''; btn.firstChild.dataset.long = [...sel.options].map(x => x.textContent).reduce((a, b) => b.length > a.length ? b : a, '');   /* v62: the key is as wide as its longest choice */ btn.disabled = sel.disabled; }
}
