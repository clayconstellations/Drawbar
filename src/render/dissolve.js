// Dissolve (v68): on the plain canvas, any style's marks can break apart and drift away as Water's dye does.
// A mark is drawn once into a picture of its own; that picture is cut into pieces (each a tile of one atlas canvas per
// stroke), and each piece wanders on the same seeded walk as Water's blobs.
// v87 (owner: no transparency, the strokes break and blur): the pieces are shards with hard edges that fit together
// (a grid whose corners are pushed about), never faded: a piece goes out of focus as it ages and at the end shrinks
// to nothing. Out of focus = drawn from a smaller copy of the atlas (MIPS copies, each 0.71 of the one before),
// enlarged; no filter, so it costs what a sharp piece costs.
// The music hears how much is left (disLevel) and the stroke leaves the drawing when it is gone (disGone).
import { clamp, hashFrac } from '../core/math.js';
import { forCopies } from '../canvas/index.js';
import { step } from './dye.js';

export const DIS_LIFE = 60;   // seconds from the moment a mark starts to dissolve until nothing is left
const DT = 0.25, MAXP = 44, MIPS = 8, HOLD = 1;   // HOLD: seconds the mark stays whole before it starts to break
// Dissolve is a pattern choice of its own: only on the plain canvas, and not in styles whose marks already move
export const canDissolve = w => !w.legacy && !w.render.dye;
// v70 (Glitch): a mark that moves keeps moving for the first 30% of its life (while its notes are at full level), then
// is caught as a still picture and breaks apart like any other
export const DIS_HOLD = DIS_LIFE * 0.3;
const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const ageOf = (s, S) => { if (s.rel == null) s.rel = S; return Math.max(0, S - s.rel); };
export function disLevel(s, S) { const x = clamp((ageOf(s, S) / DIS_LIFE - 0.3) / 0.7, 0, 1); return 1 - x * x * (3 - 2 * x); }
export const disGone = (s, S) => ageOf(s, S) > DIS_LIFE;
export const dropDissolve = s => { const D = s._dis; if (D) { for (const m of D.mips) m.width = m.height = 0; if (D.whole) D.whole.width = D.whole.height = 0; delete s._dis; } };

const probe = document.createElement('canvas'), px = probe.getContext('2d', { willReadFrequently: true });
// Cut the stroke's picture (sp: canvas, w, h; drawn at k pixels per unit, its corner at the stroke's box less a pixel) into pieces
function build(s, sp, k, L) {
  const b = sp.bb || s._bb, w = sp.w, h = sp.h, seed = s.seed == null ? s.id : s.seed;
  let c = clamp(Math.round(Math.sqrt(w * h / 30)), 10, 110), cells = [];
  for (let pass = 0; pass < 4; pass++) {
    // which cells hold any paint: the picture scaled down to one pixel per cell
    const nx = Math.ceil(w / c), ny = Math.ceil(h / c);
    probe.width = nx; probe.height = ny; px.clearRect(0, 0, nx, ny); px.imageSmoothingEnabled = true;
    px.drawImage(sp.c, 0, 0, w, h, 0, 0, w / c, h / c);
    const d = px.getImageData(0, 0, nx, ny).data;
    cells = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (d[(j * nx + i) * 4 + 3] > 6) cells.push([i, j]);
    if (cells.length <= MAXP) { if (cells.length < 14 && c > 10 && pass < 3) { c = Math.max(10, Math.round(c * Math.sqrt(Math.max(cells.length, 1) / 26))); continue; } break; }
    c = Math.round(c * Math.sqrt(cells.length / MAXP) * 1.08);
  }
  if (cells.length > MAXP * 2) cells.length = MAXP * 2;
  // The atlas holds every piece twice as wide as its cell (room for it to go out of focus); big marks are kept at a
  // lower resolution, so one stroke never takes more than about 3 MB, smaller copies included
  const q = Math.min(1, Math.sqrt(3.6e5 / (cells.length * 4 * c * c || 1))), T = Math.max(8, Math.round(2 * c * q)), qa = T / (2 * c);
  // a shard's corners: the grid's own, each pushed about (the same for the four cells that share it, so shards fit)
  const vx = (i, j) => i * c + (hashFrac(seed, i * 977 + j, 0x75) - 0.5) * 0.56 * c, vy = (i, j) => j * c + (hashFrac(seed, i * 977 + j, 0x76) - 0.5) * 0.56 * c;
  const cols = Math.ceil(Math.sqrt(cells.length)) || 1, rows = Math.ceil(cells.length / cols) || 1;
  const atlas = document.createElement('canvas'); atlas.width = cols * T; atlas.height = rows * T;
  const ax = atlas.getContext('2d'), pieces = [];
  ax.imageSmoothingEnabled = true; ax.imageSmoothingQuality = 'high';
  cells.forEach(([i, j], n) => {
    const cx = (i + 0.5) * c, cy = (j + 0.5) * c, tx = (n % cols) * T, ty = Math.floor(n / cols) * T;
    ax.save(); ax.beginPath(); ax.rect(tx, ty, T, T); ax.clip(); ax.beginPath();
    // (each shard a touch larger than its share, so no hairline shows between two that have not moved yet)
    [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].forEach(([a, b], n) => { const X = vx(a, b), Y = vy(a, b), dx = X - cx, dy = Y - cy, e = 1 + 0.8 / (qa * Math.hypot(dx, dy) || 1), u = tx + (cx + dx * e - (cx - c)) * qa, v = ty + (cy + dy * e - (cy - c)) * qa; n ? ax.lineTo(u, v) : ax.moveTo(u, v); });
    ax.closePath(); ax.clip();
    ax.drawImage(sp.c, 0, 0, w, h, tx - (cx - c) * qa, ty - (cy - c) * qa, w * qa, h * qa);
    ax.restore();
    const u = hashFrac(seed, n, 0x71), x = b[0] + (cx - 1) / k, y = b[1] + (cy - 1) / k;
    pieces.push({ i: n, x, y, px: x, py: y, k: 0, tx, ty, wisp: u > 0.62, sg: u > 0.62 ? 0.004 + 0.004 * hashFrac(seed, n, 0x72) : 0.0012 + 0.0016 * hashFrac(seed, n, 0x72),
      life: L * (0.5 + 0.5 * hashFrac(seed, n, 0x73)), lag: 4 * hashFrac(seed, n, 0x74) });
  });
  // the whole picture, kept only while the mark is still crisp
  const whole = document.createElement('canvas'); whole.width = w; whole.height = h; whole.getContext('2d').drawImage(sp.c, 0, 0, w, h, 0, 0, w, h);
  // smaller copies, each made from the one before
  const mips = [atlas];
  for (let n = 1; n < MIPS; n++) { const Tn = Math.round(T * Math.pow(0.7071, n)); if (Tn < 7) break; /* smaller, and a shard would reach its tile's edge and pick up its neighbour's paint */ const m = document.createElement('canvas'), pv = mips[n - 1]; m.width = cols * Tn; m.height = rows * Tn; m.T = Tn;
    const mx = m.getContext('2d'); mx.imageSmoothingEnabled = true; mx.imageSmoothingQuality = 'high'; mx.drawImage(pv, 0, 0, pv.width, pv.height, 0, 0, m.width, m.height); mips.push(m); }
  atlas.T = T;
  return { k, w, h, bb: b, atlas, mips, tk: T / (2 * c) * k, whole, T, hs: c / k, pieces, seed, turb: 1, ph: [0, 1, 2, 3].map(n => 6.283 * hashFrac(seed, n, 0x63)) };
}
const keyOf = (s, k) => k.toFixed(3) + ':' + s.pts.length + ':' + (s.tint || '') + (s.tint2 || '') + s.color;
// X is in the drawing's own space. spriteOf(s, k) gives the stroke's picture at k pixels per unit (or null if it is too big).
// hold: seconds the mark is left as it is before it starts to go (then false is returned and the caller draws it)
export function drawDissolve(X, s, S, spriteOf, fsNow, hold = 0) {
  if (!s._bb) return;
  const A = ageOf(s, S) - hold;
  if (A < 0) return false;
  const m = X.getTransform(), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * fsNow, whole = A < HOLD;
  const key = keyOf(s, k);
  let D = s._dis;
  if (!D || D.key !== key) {
    // (also after a change of zoom or picture quality: where a piece is depends only on the stroke's age, so nothing jumps)
    const sp = spriteOf(s, k);
    if (!sp) return;
    dropDissolve(s);
    D = s._dis = build(s, sp, k, DIS_LIFE - hold); D.key = key;
  }
  if (D.whole && !whole) { D.whole.width = D.whole.height = 0; D.whole = null; }
  const list = [], b = D.bb;
  let x0 = b[0], y0 = b[1], x1 = b[2], y1 = b[3];
  if (!(whole && D.whole)) for (const p of D.pieces) {
    const a = Math.max(0, A - HOLD - p.lag);
    if (a >= p.life) continue;
    const kk = Math.floor(a / DT);
    if (a > 0) while (p.k < kk + 1) step(D, p);
    const f = a / DT - (p.k - 1), x = a > 0 ? p.px + (p.x - p.px) * f : p.x, y = a > 0 ? p.py + (p.y - p.py) * f : p.y;
    // out of focus: by how many atlas pixels (wisps sooner), as far as the room round the shard allows
    const u = a / p.life, sz = u < 0.5 ? 1 : 1 - sm((u - 0.5) / 0.5), blur = Math.min(D.T * 0.22, (p.wisp ? 1.5 : 0.9) * a * D.tk / 60 * (1 + a / 9));
    if (sz < 0.02) continue;
    const lv = Math.min(D.mips.length - 1, Math.max(0, Math.round(2 * Math.log2(1 + blur)))), r = D.hs * sz;
    list.push(x, y, r, lv, p.tx, p.ty);
    if (x - r < x0) x0 = x - r; if (y - r < y0) y0 = y - r; if (x + r > x1) x1 = x + r; if (y + r > y1) y1 = y + r;
  }
  if (!list.length && !D.whole) return;
  X.imageSmoothingEnabled = true; X.imageSmoothingQuality = 'high'; X.globalAlpha = 1;
  forCopies(X, () => {
    if (whole && D.whole) { X.drawImage(D.whole, 0, 0, D.w, D.h, b[0] - 1 / k, b[1] - 1 / k, D.w / k, D.h / k); return; }
    for (let i = 0; i < list.length; i += 6) { const r = list[i + 2], M = D.mips[list[i + 3]], q = M.T / D.T; X.drawImage(M, list[i + 4] * q, list[i + 5] * q, M.T, M.T, list[i] - r, list[i + 1] - r, 2 * r, 2 * r); }
  }, { _bb: [x0, y0, x1, y1] });
  X.globalAlpha = 1;
}
