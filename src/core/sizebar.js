// Size control: a slider as tall as a button whose line is the brush at its real size on screen: a hair at the
// smallest, the slider's whole height at the largest. Slide right for bigger.
import { effEraseR } from '../canvas/index.js';
import { $ } from './dom.js';
import { clamp } from './math.js';
import { ui } from './state.js';
import { LINE, TOOL, brushSize, eraseRadius, stampRadius } from './tools.js';
import { geo } from '../render/compose.js';
import { ink } from '../worlds/index.js';

export const sizeCv = $('sizeCv');
export const DEF_BRUSH = 50, DEF_ERASE = 50;
// Real size on screen. The eraser can be bigger than the control, so its whole range is scaled to fit instead.
export function sizeDia() {
  const maxD = $('sizeBar').clientHeight - 4, er = ui.tool === 'erase';
  if (!er) return Math.max(3, Math.min(maxD, 2 * (TOOL[ui.tool].stamp ? stampRadius(ui.brushV) : LINE * brushSize(ui.brushV)) * geo.Rcss));
  const dOf = v => eraseRadius(v) * (effEraseR() / eraseRadius(ui.eraseV)) * 2 * geo.Rcss;
  return Math.max(5, dOf(ui.eraseV) * Math.min(1, maxD / dOf(100)));
}
// v43: a slider. Its track is a line as thick as the brush really is on screen, so the size can be seen as a stroke;
// a pale bar marks where the value is.
const PADX = 7;
export function drawSizeBar() {
  const el = $('sizeBar'), D = el.clientHeight, W = el.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!D) return;
  if (sizeCv.width !== Math.round(W * dpr) || sizeCv.height !== Math.round(D * dpr)) { sizeCv.width = Math.round(W * dpr); sizeCv.height = Math.round(D * dpr); }
  const g = sizeCv.getContext('2d'), er = ui.tool === 'erase', v = er ? ui.eraseV : ui.brushV, d = sizeDia(), c = D / 2;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, D);
  g.beginPath(); g.roundRect(0.5, 0.5, W - 1, D - 1, c - 0.5); g.fillStyle = '#161a28'; g.fill(); g.strokeStyle = '#2f3550'; g.lineWidth = 1; g.stroke();
  g.save(); g.clip();
  g.beginPath(); g.moveTo(c, c); g.lineTo(W - c, c); g.lineCap = 'round'; g.lineWidth = d;
  if (er) {
    g.save(); g.shadowColor = 'rgba(236,232,220,0.75)'; g.shadowBlur = 6; g.strokeStyle = 'rgba(236,232,220,0.9)'; g.lineWidth = d + 2.5; g.stroke(); g.restore();
    g.strokeStyle = '#000'; g.stroke();
  } else { g.strokeStyle = ink(); g.stroke(); }
  g.restore();
  const x = PADX + (W - 2 * PADX) * v / 100;
  g.beginPath(); g.roundRect(x - 2.5, 3.5, 5, D - 7, 2.5); g.fillStyle = '#0b0d16'; g.fill(); g.strokeStyle = 'rgba(236,232,220,0.95)'; g.lineWidth = 1.5; g.stroke();
  el.setAttribute('aria-valuenow', Math.round(v));
  const name = er ? 'Eraser size' : TOOL[ui.tool].stamp ? 'Stamp size' : 'Brush size';
  el.setAttribute('aria-label', name);
  const lb = $('sizeLbl'); if (lb && lb.textContent !== name) lb.textContent = name;
}
// Dragging, double tap to reset, arrow keys
export function initSizeBar() {
  const el = $('sizeBar');
  let drag = null, lastTap = 0;
  const get = () => ui.tool === 'erase' ? ui.eraseV : ui.brushV;
  const setV = v => { v = clamp(v, 0, 100); if (ui.tool === 'erase') ui.eraseV = v; else ui.brushV = v; drawSizeBar(); };
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
    const now = performance.now();
    if (now - lastTap < 320) { setV(ui.tool === 'erase' ? DEF_ERASE : DEF_BRUSH); lastTap = 0; drag = null; return; }
    lastTap = now; drag = { id: e.pointerId }; el.classList.add('dragging'); setV(at(e));
  });
  // The value is where the finger is along the slider
  const at = e => { const r = el.getBoundingClientRect(); return (e.clientX - r.left - PADX) / (r.width - 2 * PADX) * 100; };
  el.addEventListener('pointermove', e => { if (drag && drag.id === e.pointerId) setV(at(e)); });
  const end = e => { if (drag && drag.id === e.pointerId) { drag = null; el.classList.remove('dragging'); } };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', e => {
    const d = { ArrowRight: 3, ArrowUp: 3, ArrowLeft: -3, ArrowDown: -3 }[e.key];
    if (d) { setV(get() + d); e.preventDefault(); }
  });
}
