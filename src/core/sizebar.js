// Size control: a slider as tall as a button whose line is the brush at its real size on screen. Slide right for bigger.
import { effEraseR } from '../canvas/index.js';
import { $ } from './dom.js';
import { clamp } from './math.js';
import { ui } from './state.js';
import { LINE, TOOL, brushSize, eraseRadius, stampRadius } from './tools.js';
import { geo } from '../render/compose.js';
import { ink } from '../worlds/index.js';
import { MATS } from '../styles/index.js';
// v58: brushes whose marks do not follow the brush size (Glitch's Code: its characters sit on a fixed grid)
const sizeOff = () => ui.tool !== 'erase' && !!(MATS[ui.color] && MATS[ui.color].noSize);

export const sizeCv = $('sizeCv');
export const DEF_BRUSH = 70.6, DEF_ERASE = 50;   // 70.6: what 75 on the scale before v54 gave
// Real size on screen. The eraser can be bigger than the control, so its whole range is scaled to fit instead.
export function sizeDia() {
  const maxD = $('sizeBar').clientHeight - 4, er = ui.tool === 'erase';
  if (!er) return Math.max(3, Math.min(maxD, 2 * (TOOL[ui.tool].stamp ? stampRadius(ui.brushV) : LINE * brushSize(ui.brushV)) * geo.Rcss));
  return Math.max(3, Math.min(maxD, 2 * effEraseR() * geo.Rcss));   // v64: the eraser is the brush's size
}
// v45: drawn like the other controls (the box is a plain button box, in CSS). Inside it is a stroke as thick as the
// brush really is on screen: full colour up to the brush tip, faint beyond it. The tip is the handle: a disc the size
// of the brush with a pale ring, so the control reads as a brush part-way along its own line.
const tipR = d => Math.min(Math.max(d / 2, 4) + 3.5, $('sizeBar').clientHeight / 2 - 2);
const padOf = d => tipR(d) + 3;
// Where the tip sits for a value: the line is inset by the tip's own size, so a big brush never leaves the box
function xOf(v, W) { const k = 'brushV', was = ui[k]; ui[k] = v; const p = padOf(sizeDia()); ui[k] = was; return p + (W - 2 * p) * v / 100; }
export function drawSizeBar() {
  const el = $('sizeBar'), D = el.clientHeight, W = el.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!D) return;
  if (sizeCv.width !== Math.round(W * dpr) || sizeCv.height !== Math.round(D * dpr)) { sizeCv.width = Math.round(W * dpr); sizeCv.height = Math.round(D * dpr); }
  const g = sizeCv.getContext('2d'), er = ui.tool === 'erase', v = ui.brushV, d = sizeDia(), c = D / 2, p = padOf(d), x = p + (W - 2 * p) * v / 100;
  // v88: the box is the panel's own colour, so on a pale panel the ring is dark and the line gets a thin dark edge
  const cs = getComputedStyle(document.documentElement), pale = document.documentElement.classList.contains('pale'), fg = cs.getPropertyValue('--fg').trim() || '#ece8dc', bg = pale ? cs.getPropertyValue('--raise').trim() || '#eee' : '#161a28';
  const col = er ? fg : ink(), line = (x0, x1, a, lw = d, c = col) => { g.globalAlpha = a; g.beginPath(); g.moveTo(x0, c0); g.lineTo(x1, c0); g.lineCap = 'round'; g.lineWidth = lw; g.strokeStyle = c; g.stroke(); g.globalAlpha = 1; }, c0 = c;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, D);
  if (pale) line(p, W - p, 0.16, d + 1.5, '#1c1e2a');
  line(p, W - p, er ? 0.14 : pale ? 0.3 : 0.2);
  if (!er) { if (pale) line(p, x, 0.5, d + 1.5, '#1c1e2a'); line(p, x, 1); }
  // the tip
  g.beginPath(); g.arc(x, c, tipR(d), 0, 7); g.fillStyle = pale ? fg : '#f2efe6'; g.fill();
  g.beginPath(); g.arc(x, c, tipR(d) - 1.75, 0, 7); g.fillStyle = bg; g.fill();   // a gap, so the ring shows on any colour
  if (!er) { g.beginPath(); g.arc(x, c, tipR(d) - 3.5, 0, 7); g.fillStyle = col; g.fill(); }
  el.setAttribute('aria-valuenow', Math.round(v));
  el.classList.toggle('off', sizeOff()); el.setAttribute('aria-disabled', String(sizeOff()));
  const name = er ? 'Eraser size' : TOOL[ui.tool].stamp ? 'Stamp size' : 'Brush size';
  el.setAttribute('aria-label', name);
  const lb = $('sizeLbl'); if (lb && lb.textContent !== name) lb.textContent = name;
}
// Dragging, double tap to reset, arrow keys
export function initSizeBar() {
  const el = $('sizeBar');
  let drag = null, lastTap = 0;
  const get = () => ui.brushV;
  const setV = v => { v = clamp(v, 0, 100); ui.brushV = v; drawSizeBar(); };
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (sizeOff()) return;
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
    const now = performance.now();
    if (now - lastTap < 320) { setV(DEF_BRUSH); lastTap = 0; drag = null; return; }
    lastTap = now; drag = { id: e.pointerId }; el.classList.add('dragging'); setV(at(e));
  });
  // The value is where the finger is along the slider
  const at = e => { const r = el.getBoundingClientRect(), px = e.clientX - r.left; let lo = 0, hi = 100; for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (xOf(m, r.width) < px) lo = m; else hi = m; } return (lo + hi) / 2; };
  el.addEventListener('pointermove', e => { if (drag && drag.id === e.pointerId) setV(at(e)); });
  const end = e => { if (drag && drag.id === e.pointerId) { drag = null; el.classList.remove('dragging'); } };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', e => {
    const d = { ArrowRight: 3, ArrowUp: 3, ArrowLeft: -3, ArrowDown: -3 }[e.key];
    if (d) { setV(get() + d); e.preventDefault(); }
  });
}
