// Dissolve (v68): on the plain canvas, any style's marks can break apart and drift away.
// A mark is drawn once into a picture of its own; that picture is cut into small pieces (each a tile of one atlas canvas
// per stroke), and each piece wanders on the same seeded walk as Water's blobs.
// v88 (owner: no sudden break; particles that drift away; blur comes in gradually; still no transparency): the mark is
// not broken up at one moment. Its picture stays where it is and pieces leave it one at a time over the mark's whole
// life, in a seeded order: when a piece's moment comes it is cut out of the picture (once) and from then on drawn as a
// particle of its own, which drifts, shrinks and goes out of focus over its flight. Out of focus = drawn from a smaller
// copy of the atlas (MIPS copies, each 0.71 of the one before), enlarged; no filter.
// How long a mark lasts is a preference, in bars (prefs.disBars), so in seconds it follows the tempo and the meter.
// The music hears how much is left (disLevel) and the stroke leaves the drawing when it is gone (disGone).
import { clamp, hashFrac } from '../core/math.js';
import { prefs, score } from '../core/state.js';
import { forCopies } from '../canvas/index.js';
import { bb } from '../sound/maps.js';
import { step } from './dye.js';

// seconds from the moment a mark starts to dissolve until nothing is left
export const disLife = () => clamp(Math.round(prefs.disBars) || 4, 1, 16) * bb() * 60 / (score.tempo || 92);
const MAXP = 3000, STEPS = 22;   // MAXP: grains per mark at most. STEPS: steps of the walk in one grain's flight, however long that is
// Dissolve is a pattern choice of its own: only on the plain canvas, and not in styles whose marks already move
export const canDissolve = w => !w.legacy && !w.render.dye;
// v70 (Glitch): a mark that moves keeps moving for the first 30% of its life (while its notes are at full level), then
// is caught as a still picture and breaks apart like any other
export const disHold = () => disLife() * 0.3;
const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const ageOf = (s, S) => { if (s.rel == null) s.rel = S; return Math.max(0, S - s.rel); };
export function disLevel(s, S) { const x = clamp((ageOf(s, S) / disLife() - 0.3) / 0.7, 0, 1); return 1 - x * x * (3 - 2 * x); }
export const disGone = (s, S) => ageOf(s, S) > disLife();
// how far through its life a mark is, 0 to 1 (Space's twinkles and drifting gas leave by it)
export const disU = (s, S) => clamp(ageOf(s, S) / disLife(), 0, 1);
export const dropDissolve = s => { const D = s._dis; if (D) { if (D.whole) D.whole.width = D.whole.height = 0; delete s._dis; } };

const probe = document.createElement('canvas'), px = probe.getContext('2d', { willReadFrequently: true });
// v89 (owner: the particles were too big and polygonal; a mark always breaks into tiny grains and flakes): the picture
// is divided into cells a few pixels wide (up to MAXP of them; only a very large mark gets larger cells). Each cell
// that holds paint is one grain: when its moment comes its cell is cut out of the picture and a speck of the cell's own
// colour drifts off, turning, and shrinks to nothing. About one in six is a flake: a thin sliver, a little larger.
// A grain is a plain filled shape (no picture of its own), so there is no atlas and no smaller copies: the only
// memory per mark is its picture. Nothing is see-through; a faint cell (soft gas, a glow) gives a smaller grain.
// Out of focus is gone: a speck a few pixels wide has nothing to blur.
const SHAPES = [0, 1, 2, 3, 4, 5].map(n => { const m = n < 4 ? 5 : 4, o = []; for (let i = 0; i < m; i++) { const a = 6.283 * (i + 0.5 * hashFrac(n, i, 0x78)) / m, r = 0.62 + 0.5 * hashFrac(n, i, 0x79); o.push(Math.cos(a) * r * (n < 4 ? 1 : 1.9), Math.sin(a) * r * (n < 4 ? 1 : 0.5)); } return o; });   // four grains, two flakes
// Cut the stroke's picture (sp: canvas, w, h; drawn at k pixels per unit, its corner at the stroke's box less a pixel) into grains
function build(s, sp, k) {
  const b = sp.bb || s._bb, w = sp.w, h = sp.h, seed = s.seed == null ? s.id : s.seed;
  let c = clamp(Math.round(Math.sqrt(w * h / 9000)), 4, 60), cells = [], d = null, nx = 0;
  for (let pass = 0; pass < 4; pass++) {
    // which cells hold any paint, and its colour there: the picture scaled down to one pixel per cell
    nx = Math.ceil(w / c); const ny = Math.ceil(h / c);
    probe.width = nx; probe.height = ny; px.clearRect(0, 0, nx, ny); px.imageSmoothingEnabled = true; px.imageSmoothingQuality = 'high';
    px.drawImage(sp.c, 0, 0, w, h, 0, 0, w / c, h / c);
    d = px.getImageData(0, 0, nx, ny).data;
    cells = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (d[(j * nx + i) * 4 + 3] > 6) cells.push([i, j]);
    if (pass === 3) break;
    if (cells.length <= MAXP) { if (cells.length < 0.5 * MAXP && c > 4 && pass < 2) { c = Math.max(4, Math.floor(c * Math.sqrt(Math.max(cells.length, 1) / (0.7 * MAXP)))); continue; } break; }   // mostly empty picture (thin or sparse marks): finer cells
    c = Math.ceil(c * Math.sqrt(cells.length / MAXP) * 1.06);
  }
  // a cell's corners: the grid's own, each pushed about (the same for the four cells that share it, so cells fit)
  const vx = (i, j) => i * c + (hashFrac(seed, i * 977 + j, 0x75) - 0.5) * 0.6 * c, vy = (i, j) => j * c + (hashFrac(seed, i * 977 + j, 0x76) - 0.5) * 0.6 * c;
  // the whole picture, which the grains are cut out of as they leave (big marks at a lower resolution: 2.4 MB at most)
  const qw = Math.min(1, Math.sqrt(6e5 / (w * h))), whole = document.createElement('canvas'); whole.width = Math.ceil(w * qw); whole.height = Math.ceil(h * qw);
  const wx = whole.getContext('2d'); wx.imageSmoothingEnabled = true; wx.imageSmoothingQuality = 'high'; wx.drawImage(sp.c, 0, 0, w, h, 0, 0, w * qw, h * qw);
  // a cell's outline, a touch outside its share (so no hairline is left between two neighbours)
  const quad = (X, i, j, q) => { const cx = (i + 0.5) * c, cy = (j + 0.5) * c; X.beginPath();
    [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].forEach(([a, b], n) => { const dx = vx(a, b) - cx, dy = vy(a, b) - cy, e = 1 + 0.8 / (q * Math.hypot(dx, dy) || 1), u = (cx + dx * e) * q, v = (cy + dy * e) * q; n ? X.lineTo(u, v) : X.moveTo(u, v); });
    X.closePath(); };
  // the order grains leave in: by chance, leaning a little on a slow wave across the mark, so it thins in drifts
  const wv = 6.283 * hashFrac(seed, 0, 0x77), wa = 6.283 * hashFrac(seed, 1, 0x77), wl = (5 + 6 * hashFrac(seed, 2, 0x77)) * Math.max(1, 14 / c);
  const pieces = [], cols = new Map();
  cells.forEach(([i, j], n) => {
    const cx = (i + 0.5) * c, cy = (j + 0.5) * c, o = (j * nx + i) * 4, al = d[o + 3] / 255;
    const u = hashFrac(seed, n, 0x71), x = b[0] + (cx - 1) / k, y = b[1] + (cy - 1) / k, flake = hashFrac(seed, n, 0x7a) < 0.17;
    const ord = clamp(0.72 * hashFrac(seed, n, 0x74) + 0.14 * (1 + Math.sin(wv + (i * Math.cos(wa) + j * Math.sin(wa)) / wl)), 0, 1);
    const key = (d[o] >> 3 << 10) | (d[o + 1] >> 3 << 5) | (d[o + 2] >> 3); let col = cols.get(key);   // colours in steps of 8, so the strings are shared
    if (!col) cols.set(key, col = `rgb(${d[o] | 4},${d[o + 1] | 4},${d[o + 2] | 4})`);
    pieces.push({ i: n, ci: i, cj: j, x, y, px: x, py: y, k: 0, out: false, wisp: u > 0.62, sg: u > 0.62 ? 0.012 + 0.008 * hashFrac(seed, n, 0x72) : 0.006 + 0.005 * hashFrac(seed, n, 0x72),
      fl: 0.2 + 0.16 * hashFrac(seed, n, 0x73), ord, col, sh: flake ? 4 + (n & 1) : n & 3, r: (flake ? 0.62 : 0.42 + 0.2 * hashFrac(seed, n, 0x7b)) * Math.min(1, 0.35 + 0.9 * Math.sqrt(al)),
      rot: 6.283 * hashFrac(seed, n, 0x7c), spin: (hashFrac(seed, n, 0x7d) - 0.5) * (flake ? 9 : 5) });
  });
  const cut = p => { wx.globalCompositeOperation = 'destination-out'; quad(wx, p.ci, p.cj, qw); wx.fill(); p.out = true; };
  return { k, w, h, bb: b, whole, qw, cut, left: pieces.length, hs: c / k, pieces, seed, turb: 1, ph: [0, 1, 2, 3].map(n => 6.283 * hashFrac(seed, n, 0x63)) };
}
const keyOf = (s, k) => k.toFixed(3) + ':' + s.pts.length + ':' + (s.tint || '') + (s.tint2 || '') + s.color;
// X is in the drawing's own space. spriteOf(s, k) gives the stroke's picture at k pixels per unit (or null if it is too big).
// hold: seconds the mark is left as it is before it starts to go (then false is returned and the caller draws it)
export function drawDissolve(X, s, S, spriteOf, fsNow, hold = 0) {
  if (!s._bb) return;
  const A = ageOf(s, S) - hold;
  if (A < 0) return false;
  const m = X.getTransform(), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * fsNow;
  const key = keyOf(s, k);
  let D = s._dis;
  if (!D || D.key !== key) {
    // (also after a change of zoom or picture quality: where a piece is depends only on the stroke's age, so nothing jumps)
    const sp = spriteOf(s, k);
    if (!sp) return;
    dropDissolve(s);
    D = s._dis = build(s, sp, k); D.key = key;
  }
  const L = Math.max(0.5, disLife() - hold), U = A / L, list = [], b = D.bb;
  let x0 = b[0], y0 = b[1], x1 = b[2], y1 = b[3];
  for (const p of D.pieces) {
    // a piece leaves at its own moment (the first at once, the last so that its flight ends with the mark's life)
    const v = (U - p.ord * (1 - p.fl)) / p.fl;
    if (v <= 0) continue;
    if (!p.out) { D.cut(p); D.left--; }
    if (v >= 1) continue;
    const a = v * STEPS, kk = Math.floor(a);
    while (p.k < kk + 1) step(D, p);
    const f = a - (p.k - 1), x = p.px + (p.x - p.px) * f, y = p.py + (p.y - p.py) * f;
    // it turns as it drifts and shrinks to nothing over its flight (slowly at first)
    const r = D.hs * p.r * (1 - Math.pow(v, 1.8));
    if (r * k < 0.3) continue;
    list.push(p, x, y, r, p.rot + p.spin * v);
    if (x - 2 * r < x0) x0 = x - 2 * r; if (y - 2 * r < y0) y0 = y - 2 * r; if (x + 2 * r > x1) x1 = x + 2 * r; if (y + 2 * r > y1) y1 = y + 2 * r;
  }
  if (D.whole && D.left <= 0) { D.whole.width = D.whole.height = 0; D.whole = null; }
  if (!list.length && !D.whole) return;
  X.imageSmoothingEnabled = true; X.imageSmoothingQuality = 'high'; X.globalAlpha = 1; X.globalCompositeOperation = 'source-over';
  forCopies(X, () => {
    if (D.whole) X.drawImage(D.whole, 0, 0, D.whole.width, D.whole.height, b[0] - 1 / k, b[1] - 1 / k, D.whole.width / D.qw / k, D.whole.height / D.qw / k);
    let col = null;
    for (let i = 0; i < list.length; i += 5) { const p = list[i], x = list[i + 1], y = list[i + 2], r = list[i + 3], a = list[i + 4], co = Math.cos(a) * r, si = Math.sin(a) * r, P = SHAPES[p.sh];
      if (p.col !== col) X.fillStyle = col = p.col;
      X.beginPath(); for (let q = 0; q < P.length; q += 2) { const u = x + P[q] * co - P[q + 1] * si, w = y + P[q] * si + P[q + 1] * co; q ? X.lineTo(u, w) : X.moveTo(u, w); } X.fill(); }
  }, { _bb: [x0, y0, x1, y1] });
  X.globalAlpha = 1;
}
