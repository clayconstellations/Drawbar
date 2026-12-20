// Water (v65): dye in water. A stroke is a line of soft blobs of colour. From the moment each part is drawn its blobs
// wander by Brownian motion (a seeded random walk, a new step four times a second), are carried a little by a slow
// swirl in the water, spread and thin, until nothing is left. Nothing here is random: every step is a hash of the
// stroke, the blob and the step's number, so the same stroke dissolves the same way every time.
// The walk is kept per blob and moved on as time passes (the position is still a pure function of the stroke's age).
import { clamp, hash32, hashFrac } from '../core/math.js';
import { NEON_W } from '../core/stroke.js';
import { forCopies } from '../canvas/index.js';
import { colorOf } from '../styles/index.js';
import { toRgb } from '../core/color.js';
import { world } from '../worlds/index.js';

const DT = 0.25;            // seconds per step of the walk
export const DYE_LIFE = 75; // seconds a blob of an average stroke lasts; a bigger brush holds more dye and lasts longer
// One soft blob per colour, drawn once
const sprites = new Map();
function sprite(c) {
  let s = sprites.get(c);
  if (!s) {
    if (sprites.size > 60) sprites.clear();
    s = document.createElement('canvas'); s.width = s.height = 64;
    const g = s.getContext('2d'), [r, gg, b] = toRgb(c), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${r},${gg},${b},1)`); gr.addColorStop(0.25, `rgba(${r},${gg},${b},0.72)`); gr.addColorStop(0.5, `rgba(${r},${gg},${b},0.32)`); gr.addColorStop(0.75, `rgba(${r},${gg},${b},0.08)`); gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    sprites.set(c, s);
  }
  return s;
}
const gauss = (a, b, c, d) => (hashFrac(a, b, c, d) + hashFrac(a, b, c, d + 7) + hashFrac(a, b, c, d + 13) - 1.5) * 2;   // near enough to a bell curve, -3 to 3 at most
// The stroke's blobs: places along the line (evenly spaced, about half a brush width apart), each with the moment it
// was drawn. Two blobs per place: one that stays close (the line stays readable for a while) and a wisp that strays.
function setup(s) {
  const p = s.pts, seed = s.seed == null ? s.id : s.seed, r0 = Math.max(0.006, (s._shape && s._shape.w0) || NEON_W * s.size);
  const L = [0]; for (let i = 1; i < p.length; i++) L.push(L[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const len = L[L.length - 1], n = clamp(Math.ceil(len / (r0 * 0.42)) + 1, 1, 110), blobs = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = n > 1 ? len * i / (n - 1) : 0;
    while (j < p.length - 2 && L[j + 1] < d) j++;
    const a = p[j], b = p[Math.min(j + 1, p.length - 1)], u = L[j + 1] > L[j] ? clamp((d - L[j]) / (L[j + 1] - L[j]), 0, 1) : 0;
    const x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u, t = a[2] + (b[2] - a[2]) * u;
    for (let w = 0; w < 2; w++) {
      const h = hashFrac(seed, i, w, 0x61);
      blobs.push({ i: i * 2 + w, t, x, y, px: x, py: y, k: 0, r0: r0 * (w ? 0.75 + 0.5 * h : 1), sg: w ? 0.0042 + 0.0048 * h : 0.0011 + 0.0012 * h, wisp: w,
        life: DYE_LIFE * (0.55 + 0.45 * hashFrac(seed, i, w, 0x62)) * (w ? 1 : 0.8) });
    }
  }
  const big = clamp(Math.sqrt(r0 / 0.03), 0.8, 1.4);
  for (const b of blobs) b.life *= big;
  return { seed, blobs, r0, tEnd: p[p.length - 1][2] || 0, lag: Math.min(p[p.length - 1][2] || 0, 1.5), turb: turbOf(s), life: blobs.reduce((m, b) => Math.max(m, b.life), 0), ph: [0, 1, 2, 3].map(q => 6.283 * hashFrac(seed, q, 0x63)) };
}
const dyeOf = s => s._dye || (s._dye = setup(s));
// v66: a line is crisp while it is drawn and starts to dissolve when the hand lifts (s.rel, session seconds; not saved,
// so a stroke put back by undo or a clip starts again from crisp). Its two knobs ride on the stroke (s.pt):
// Dissolve runs the whole thing faster or slower (0 = about a sixth of the speed, 100 = about six times),
// Turbulence is how hard the water stirs it (0 = hardly, 100 = three and a half times).
const rateOf = s => Math.pow(2, (((s.pt && s.pt.rate) ?? 50) - 50) / 50 * 2.5);
const turbOf = s => { const v = (s.pt && s.pt.turb) ?? 50; return v <= 50 ? 0.12 + 0.88 * v / 50 : 1 + (v - 50) / 50 * 2.5; };
const CRISP = 3;   // seconds (at the middle Dissolve setting) for the crisp line to give way to the blobs
const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
// The stroke's age in its own time: seconds since the hand lifted, times its Dissolve rate
function ageOf(s, S) { if (s.rel == null) s.rel = S; return Math.max(0, S - s.rel) * rateOf(s); }
// How much of the stroke is left, 1 to 0: what the music hears
export function dyeLevel(s, S) { const x = clamp((ageOf(s, S) / dyeOf(s).life - 0.3) / 0.7, 0, 1); return 1 - x * x * (3 - 2 * x); }
export const dyeGone = (s, S) => ageOf(s, S) - dyeOf(s).lag > dyeOf(s).life;
// One step of a blob's walk: a random step, plus the push of a slow swirl in the water at that place and time
export function step(D, b) {
  const tt = b.k * DT, P = D.ph, A = (b.wisp ? 0.0032 : 0.0014) * D.turb, sg = b.sg * D.turb;
  b.px = b.x; b.py = b.y;
  b.x += sg * gauss(D.seed, b.i, b.k, 1) + DT * A * (Math.sin(3.1 * b.y + 0.21 * tt + P[0]) + 0.6 * Math.sin(6.3 * b.y - 0.13 * tt + P[1]));
  b.y += sg * gauss(D.seed, b.i, b.k, 2) + DT * A * (Math.sin(2.7 * b.x - 0.17 * tt + P[2]) + 0.6 * Math.sin(5.9 * b.x + 0.11 * tt + P[3]) + 0.35);   // and it sinks a little
  b.k++;
}
export function drawDye(X, s, S, drawing) {
  const D = dyeOf(s), A = drawing ? 0 : ageOf(s, S), col = colorOf(s), img = sprite(col), list = [], pale = world().render.blend === 'multiply';
  const crisp = 1 - sm(A / CRISP), p = s.pts;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  if (crisp > 0.004) for (const q of p) { const r = D.r0 * 1.6; if (q[0] - r < x0) x0 = q[0] - r; if (q[1] - r < y0) y0 = q[1] - r; if (q[0] + r > x1) x1 = q[0] + r; if (q[1] + r > y1) y1 = q[1] + r; }
  if (!drawing) for (const b of D.blobs) {
    // the line lets go in the order it was drawn, the whole of it within a second and a half
    const age = A - (D.tEnd > 0 ? b.t / D.tEnd * D.lag : 0);
    if (age >= b.life || age <= 0) continue;
    const a = age, kk = Math.floor(a / DT);
    while (b.k < kk + 1) step(D, b);
    const f = a / DT - (b.k - 1), x = b.px + (b.x - b.px) * f, y = b.py + (b.y - b.py) * f;
    const r = b.r0 * (1.5 + (b.wisp ? 0.42 : 0.24) * Math.sqrt(a)), u = a / b.life, fade = u < 0.55 ? 1 : 1 - (u - 0.55) / 0.45;
    const al = (b.wisp ? 0.24 : pale ? 0.7 : 0.5) * Math.pow(b.r0 * 1.5 / r, 1.1) * fade * fade * sm(a / (CRISP * 0.8));
    if (al < 0.004) continue;
    list.push(x, y, r, al);
    if (x - r < x0) x0 = x - r; if (y - r < y0) y0 = y - r; if (x + r > x1) x1 = x + r; if (y + r > y1) y1 = y + r;
  }
  if (!list.length && crisp <= 0.004) return;
  const path = s._shape && s._shape.paths && s._shape.paths[1] instanceof Path2D ? s._shape.paths[1] : null;
  X.globalCompositeOperation = pale ? 'multiply' : 'screen';
  forCopies(X, () => {
    for (let i = 0; i < list.length; i += 4) { X.globalAlpha = list[i + 3]; const r = list[i + 2]; X.drawImage(img, list[i] - r, list[i + 1] - r, 2 * r, 2 * r); }
    if (crisp > 0.004) {
      X.globalAlpha = crisp;
      if (path) { X.fillStyle = col; X.fill(path); }
      else { X.strokeStyle = col; X.lineWidth = D.r0 * 2; X.lineCap = X.lineJoin = 'round'; X.beginPath(); X.moveTo(p[0][0], p[0][1]); for (const q of p) X.lineTo(q[0], q[1]); if (p.length < 2) X.lineTo(p[0][0] + 1e-4, p[0][1]); X.stroke(); }
    }
  }, { _bb: [x0, y0, x1, y1] });
  X.globalAlpha = 1; X.globalCompositeOperation = 'source-over';
}
