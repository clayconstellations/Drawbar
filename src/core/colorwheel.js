// Colour wheel (v48): any colour for the brush, in the styles that pick brush and colour separately. Hue runs round the
// rim, the colour pales toward the middle, and the bar under it goes from dark to light. The nine set colours stay
// beside it as quick choices. (In the music a picked colour counts by its hue, in twelve steps, with pale and dark
// greys as two more: see tintStep in styles/index.js. So a new shade of the same hue does not change the notes.)
import { place } from './menu.js';

const SIZE = 176;
let pop = null, cv, dot, bar, knob, hsv = [0, 1, 1], cb = null, btn = null;
const hex = v => Math.round(v).toString(16).padStart(2, '0');
function toHex(h, s, v) {
  const f = n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + hex(f(5) * 255) + hex(f(3) * 255) + hex(f(1) * 255);
}
function toHsv(c) {
  const r = parseInt(c.slice(1, 3), 16) / 255, g = parseInt(c.slice(3, 5), 16) / 255, b = parseInt(c.slice(5, 7), 16) / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, mx ? d / mx : 0, mx];
}
function paint() {
  const n = cv.width, x = cv.getContext('2d'), img = x.createImageData(n, n), d = img.data, v = hsv[2];
  for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
    const dx = (px + 0.5) / n * 2 - 1, dy = (py + 0.5) / n * 2 - 1, s = Math.hypot(dx, dy); if (s > 1) continue;
    const h = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1, i = (py * n + px) * 4;
    for (let q = 0; q < 3; q++) { const k = ([5, 3, 1][q] + h * 6) % 6; d[i + q] = 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); }
    d[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
}
function show() {
  const a = hsv[0] * Math.PI * 2;
  dot.style.left = (SIZE / 2 + Math.cos(a) * hsv[1] * SIZE / 2) + 'px'; dot.style.top = (SIZE / 2 + Math.sin(a) * hsv[1] * SIZE / 2) + 'px';
  dot.style.background = toHex(...hsv);
  bar.style.background = `linear-gradient(90deg, ${toHex(hsv[0], hsv[1], 0.15)}, ${toHex(hsv[0], hsv[1], 1)})`;
  knob.style.left = ((hsv[2] - 0.15) / 0.85 * 100) + '%';
}
function build() {
  pop = document.createElement('div'); pop.className = 'menu wheelpop'; pop.hidden = true;
  pop.innerHTML = '<div class="wdisc"><canvas width="176" height="176" aria-label="Color wheel"></canvas><div class="wdot"></div></div><div class="wbar" aria-label="Dark to light"><i></i></div>';
  document.body.appendChild(pop);
  cv = pop.querySelector('canvas'); dot = pop.querySelector('.wdot'); bar = pop.querySelector('.wbar'); knob = bar.querySelector('i');
  const drag = (el, fn) => { let on = false;
    el.addEventListener('pointerdown', e => { on = true; try { el.setPointerCapture(e.pointerId); } catch (err) {} fn(e); e.preventDefault(); });
    el.addEventListener('pointermove', e => { if (on) fn(e); });
    const end = () => { on = false; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); };
  drag(cv, e => { const r = cv.getBoundingClientRect(), dx = (e.clientX - r.left) / r.width * 2 - 1, dy = (e.clientY - r.top) / r.height * 2 - 1;
    hsv[0] = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1; hsv[1] = Math.min(1, Math.hypot(dx, dy)); show(); cb(toHex(...hsv)); });
  drag(bar, e => { const r = bar.getBoundingClientRect(); hsv[2] = 0.15 + 0.85 * Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); paint(); show(); cb(toHex(...hsv)); });
  document.addEventListener('pointerdown', e => { if (pop && !pop.hidden && !pop.contains(e.target) && !(btn && btn.contains(e.target))) closeWheel(); }, true);
}
export const wheelOpen = () => !!pop && !pop.hidden;
export function closeWheel() { if (pop) pop.hidden = true; }
// btn: the cell it hangs from; colour: where to start; onPick(hex) on every move
export function openWheel(b, colour, onPick) {
  if (!pop) build();
  btn = b; cb = onPick; hsv = toHsv(colour); hsv[2] = Math.max(0.15, hsv[2]);
  pop.hidden = false; paint(); show(); place(pop, b); pop.style.minWidth = '';
}
