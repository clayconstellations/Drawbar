// Dissolve (v68): on the plain canvas, any style's marks can break apart and drift away as Water's dye does.
// A mark is drawn once into a picture of its own; that picture is cut into soft overlapping pieces (each a tile of one
// atlas canvas per stroke), and each piece wanders on the same seeded walk as Water's blobs, grows a little (which
// softens it) and fades. For the first seconds the whole picture is shown and gives way to the pieces.
// The music hears how much is left (disLevel) and the stroke leaves the drawing when it is gone (disGone).
import { clamp, hashFrac } from '../core/math.js';
import { forCopies } from '../canvas/index.js';
import { step } from './dye.js';

export const DIS_LIFE = 60;   // seconds from the moment a mark starts to dissolve until nothing is left
const CRISP = 3, DT = 0.25, MAXP = 44;
// Dissolve is a pattern choice of its own: only on the plain canvas, and not in styles whose marks already move
export const canDissolve = w => !w.legacy && !w.render.dye;
// v70 (Glitch): a mark that moves keeps moving for the first 30% of its life (while its notes are at full level), then
// is caught as a still picture and breaks apart like any other
export const DIS_HOLD = DIS_LIFE * 0.3;
const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const ageOf = (s, S) => { if (s.rel == null) s.rel = S; return Math.max(0, S - s.rel); };
export function disLevel(s, S) { const x = clamp((ageOf(s, S) / DIS_LIFE - 0.3) / 0.7, 0, 1); return 1 - x * x * (3 - 2 * x); }
export const disGone = (s, S) => ageOf(s, S) > DIS_LIFE;
export const dropDissolve = s => { const D = s._dis; if (D) { D.atlas.width = D.atlas.height = 0; if (D.whole) D.whole.width = D.whole.height = 0; delete s._dis; } };

// A window that sums to one where neighbours overlap (cos squared each way), as the alpha of a T x T tile
const masks = new Map();
function mask(T) {
  let m = masks.get(T);
  if (!m) {
    if (masks.size > 12) masks.clear();
    m = document.createElement('canvas'); m.width = m.height = T;
    const x = m.getContext('2d'), im = x.createImageData(T, T), w = new Float32Array(T);
    for (let i = 0; i < T; i++) w[i] = Math.pow(Math.sin(Math.PI * (i + 0.5) / T), 2);
    for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) { const o = (j * T + i) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = Math.round(255 * w[i] * w[j]); }
    x.putImageData(im, 0, 0);
    masks.set(T, m);
  }
  return m;
}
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
  // The atlas holds every piece twice as wide as its cell; big marks are kept at a lower resolution (pieces soften as
  // they spread anyway), so one stroke never takes more than about 2.5 MB
  const q = Math.min(1, Math.sqrt(6e5 / (cells.length * 4 * c * c || 1))), T = Math.max(8, Math.round(2 * c * q)), qa = T / (2 * c);
  const cols = Math.ceil(Math.sqrt(cells.length)) || 1, rows = Math.ceil(cells.length / cols) || 1;
  const atlas = document.createElement('canvas'); atlas.width = cols * T; atlas.height = rows * T;
  const ax = atlas.getContext('2d'), mk = mask(T), pieces = [];
  ax.imageSmoothingEnabled = true; ax.imageSmoothingQuality = 'high';
  cells.forEach(([i, j], n) => {
    const cx = (i + 0.5) * c, cy = (j + 0.5) * c, tx = (n % cols) * T, ty = Math.floor(n / cols) * T;
    ax.save(); ax.beginPath(); ax.rect(tx, ty, T, T); ax.clip();
    ax.drawImage(sp.c, 0, 0, w, h, tx - (cx - c) * qa, ty - (cy - c) * qa, w * qa, h * qa);
    ax.globalCompositeOperation = 'destination-in'; ax.drawImage(mk, tx, ty);
    ax.restore();
    const u = hashFrac(seed, n, 0x71), x = b[0] + (cx - 1) / k, y = b[1] + (cy - 1) / k;
    pieces.push({ i: n, x, y, px: x, py: y, k: 0, tx, ty, wisp: u > 0.62, sg: u > 0.62 ? 0.004 + 0.004 * hashFrac(seed, n, 0x72) : 0.0012 + 0.0016 * hashFrac(seed, n, 0x72),
      life: L * (0.5 + 0.5 * hashFrac(seed, n, 0x73)), lag: 1.5 * hashFrac(seed, n, 0x74) });
  });
  // the whole picture, kept only while the mark is still crisp
  const whole = document.createElement('canvas'); whole.width = w; whole.height = h; whole.getContext('2d').drawImage(sp.c, 0, 0, w, h, 0, 0, w, h);
  return { k, w, h, bb: b, atlas, whole, T, hs: c / k, pieces, seed, turb: 1, ph: [0, 1, 2, 3].map(n => 6.283 * hashFrac(seed, n, 0x63)) };
}
const keyOf = (s, k) => k.toFixed(3) + ':' + s.pts.length + ':' + (s.tint || '') + (s.tint2 || '') + s.color;
// X is in the drawing's own space. spriteOf(s, k) gives the stroke's picture at k pixels per unit (or null if it is too big).
// hold: seconds the mark is left as it is before it starts to go (then false is returned and the caller draws it)
export function drawDissolve(X, s, S, spriteOf, fsNow, hold = 0) {
  if (!s._bb) return;
  const A = ageOf(s, S) - hold;
  if (A < 0) return false;
  const m = X.getTransform(), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * fsNow, crisp = 1 - sm(A / CRISP);
  const key = keyOf(s, k);
  let D = s._dis;
  if (!D || D.key !== key) {
    // (also after a change of zoom or picture quality: where a piece is depends only on the stroke's age, so nothing jumps)
    const sp = spriteOf(s, k);
    if (!sp) return;
    dropDissolve(s);
    D = s._dis = build(s, sp, k, DIS_LIFE - hold); D.key = key;
    if (crisp <= 0.004) { D.whole.width = D.whole.height = 0; D.whole = null; }
  } else if (D.whole && crisp <= 0.004) { D.whole.width = D.whole.height = 0; D.whole = null; }
  const list = [], b = D.bb;
  let x0 = b[0], y0 = b[1], x1 = b[2], y1 = b[3];
  if (A > 0.05) for (const p of D.pieces) {
    const a = A - p.lag;
    if (a <= 0 || a >= p.life) continue;
    const kk = Math.floor(a / DT);
    while (p.k < kk + 1) step(D, p);
    const f = a / DT - (p.k - 1), x = p.px + (p.x - p.px) * f, y = p.py + (p.y - p.py) * f;
    const g = 1 + (p.wisp ? 0.16 : 0.09) * Math.sqrt(a), u = a / p.life, fade = u < 0.45 ? 1 : 1 - (u - 0.45) / 0.55;
    const al = Math.pow(1 / g, 1.3) * fade * fade * sm(a / (CRISP * 0.8));
    if (al < 0.004) continue;
    const r = D.hs * g;
    list.push(x, y, r, al, p.tx, p.ty);
    if (x - r < x0) x0 = x - r; if (y - r < y0) y0 = y - r; if (x + r > x1) x1 = x + r; if (y + r > y1) y1 = y + r;
  }
  if (!list.length && !D.whole) return;
  X.imageSmoothingEnabled = true; X.imageSmoothingQuality = 'medium';
  forCopies(X, () => {
    if (D.whole) { X.globalAlpha = crisp; X.drawImage(D.whole, 0, 0, D.w, D.h, b[0] - 1 / k, b[1] - 1 / k, D.w / k, D.h / k); }
    for (let i = 0; i < list.length; i += 6) { X.globalAlpha = list[i + 3]; const r = list[i + 2]; X.drawImage(D.atlas, list[i + 4], list[i + 5], D.T, D.T, list[i] - r, list[i + 1] - r, 2 * r, 2 * r); }
  }, { _bb: [x0, y0, x1, y1] });
  X.globalAlpha = 1;
}
