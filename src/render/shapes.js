// Shape building: capsules, circles, drips, comic puffs and per-material extra pieces (slime bubbles, vine leaves and flowers)
// Shapes are built from round pieces: a capsule between each pair of neighbouring points (a circle swept along the line)
// and plain circles (beads, puffs, drops). All are wound the same way, so together they fill as one clean outline:
// round tips, no spikes or tears however tight the bend or wide the brush.
import { TAU, hash32, hashFrac, mulberry32 } from '../core/math.js';

export function addCap(pth, ax, ay, ar, bx, by, br) {
  const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
  if (d <= Math.abs(ar - br) + 1e-9) { const [x, y, rr] = ar >= br ? [ax, ay, ar] : [bx, by, br]; pth.moveTo(x + rr, y); pth.arc(x, y, rr, 0, TAU); return; }
  const ph = Math.atan2(dy, dx), al = Math.acos((ar - br) / d);
  pth.moveTo(ax + ar * Math.cos(ph + al), ay + ar * Math.sin(ph + al));
  pth.arc(ax, ay, ar, ph + al, ph + TAU - al);
  pth.arc(bx, by, br, ph - al, ph + al);
  pth.closePath();
}
export function capsAlong(xs, ys, w, i0, i1, step) {
  const caps = [];
  let a = i0;
  for (let b = Math.min(i0 + step, i1); ; b = Math.min(b + step, i1)) {
    caps.push([xs[a], ys[a], w[a], xs[b], ys[b], w[b]]);
    if (b >= i1) break;
    a = b;
  }
  if (i1 <= i0) caps.push([xs[i0], ys[i0], w[i0], xs[i0], ys[i0], w[i0]]);
  return caps;
}
// A regular polygon, wound the same way as the arcs so overlapping pieces fill as one shape (geometric materials)
export function addPoly(pth, x, y, r, sides, rot) {
  pth.moveTo(x + r * Math.cos(rot), y + r * Math.sin(rot));
  for (let i = 1; i < sides; i++) { const a = rot + TAU * i / sides; pth.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)); }
  pth.closePath();
}
// Geometric brush: polygons placed along the line and turned to follow it. Returned as circle entries [x, y, r, sides, rot].
export function geoChain(xs, ys, w, i0, i1, g) {
  const out = [];
  let d = 0, next = 0, k = 0;
  for (let i = i0; i <= i1; i++) {
    if (i > i0) d += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    if (d < next && i < i1) continue;
    const a = Math.min(i + 1, i1), b = Math.max(i - 1, i0), ang = a === b ? 0 : Math.atan2(ys[a] - ys[b], xs[a] - xs[b]);
    const r = Math.max(w[i], 1e-4) * g.size;
    out.push([xs[i], ys[i], r, g.sides, ang + g.spin + (g.alt && k % 2 ? Math.PI / g.sides : 0)]);
    next = d + r * g.gap; k++;
  }
  return out;
}
// inkT: an outline of constant thickness around everything (so tips get the same ink as the body); inkCaps: a hand-varied outline instead
export function buildShape(caps, circles, ks, w0, inkT = 0, inkCaps = null) {
  const paths = {};
  for (const k of ks) {
    const pth = new Path2D();
    for (const c of caps) addCap(pth, c[0], c[1], c[2] * k, c[3], c[4], c[5] * k);
    for (const [x, y, rr, sides, rot] of circles) { if (sides) addPoly(pth, x, y, rr * k, sides, rot); else { pth.moveTo(x + rr * k, y); pth.arc(x, y, rr * k, 0, TAU); } }
    paths[k] = pth;
  }
  let ink = null;
  if (inkT || inkCaps) {
    ink = new Path2D();
    for (const c of inkCaps || caps) inkCaps ? addCap(ink, ...c) : addCap(ink, c[0], c[1], c[2] + inkT, c[3], c[4], c[5] + inkT);
    for (const [x, y, rr, sides, rot] of circles) { if (sides) addPoly(ink, x, y, rr + inkT / Math.cos(Math.PI / sides), sides, rot); else { ink.moveTo(x + rr + inkT, y); ink.arc(x, y, rr + inkT, 0, TAU); } }
  }
  return { paths, w0, wd: w0, ink };
}
// Drips: runs hang straight down from the underside, ending in a bulb, sometimes with a drop below
export function dripsFor(pts, rnd) {
  // Short, round drips: a bead hanging just under the line, now and then a separate drop below it
  const caps = [], circ = [];
  let gap = 0;
  for (const [x, y, w] of pts) {
    gap -= 1;
    if (gap > 0) continue;
    gap = 2 + Math.floor(rnd() * 5);
    if (rnd() < 0.3) continue;
    const r0 = w * (0.38 + 0.22 * rnd()), r1 = r0 * (1.1 + 0.3 * rnd()), len = w * (0.25 + 0.75 * rnd() * rnd()), xo = (rnd() - 0.5) * w * 0.5;
    const y0 = y + w * 0.6, y1 = y0 + len;
    caps.push([x + xo * 0.3, y, w * 0.8, x + xo, y0, r0]);
    caps.push([x + xo, y0, r0, x + xo, y1, r1]);
    if (rnd() < 0.28) { const rr = r1 * (0.45 + 0.3 * rnd()); circ.push([x + xo, y1 + r1 + rr + w * (0.7 + 0.6 * rnd()), rr]); }
  }
  return { caps, circ };
}
// Extra pieces for some materials, built once per stroke in the stroke's own space
// v86, a stroke in two colours runs from the first to the second along its length, in GRAD_K steps of colour. gradSeg:
// which step each point of the line is in (a piece left by the eraser keeps its place in the whole stroke: L0, Lt).
export const GRAD_K = 40;
// A quick stroke has few points, far fewer than steps of colour: the line with points put in between (straight
// between neighbours), so that no two are further apart than half a step. A: arrays to carry along (widths, normals...)
export function densify(s, L, n, A) {
  const tot = s.Lt || L[n - 1] || 1e-6, max = tot / (GRAD_K * 2), idx = [], fr = [];
  for (let i = 0; i < n; i++) { idx.push(i); fr.push(0); if (i < n - 1) { const m = Math.min(40, Math.ceil((L[i + 1] - L[i]) / max)); for (let q = 1; q < m; q++) { idx.push(i); fr.push(q / m); } } }
  const N = idx.length, o = { n: N };
  for (const k in A) { const a = A[k], b = o[k] = new Float32Array(N); for (let j = 0; j < N; j++) { const i = idx[j]; b[j] = fr[j] ? a[i] + (a[i + 1] - a[i]) * fr[j] : a[i]; } }
  return o;
}
export function gradSeg(s, L, n) { const tot = s.Lt || L[n - 1] || 1e-6, g = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = Math.min(GRAD_K - 1, Math.max(0, Math.floor(((s.L0 || 0) + L[i]) / tot * GRAD_K))); return g; }
// The flat brush's mark (v86: full and wet, no hairs): the edge of the brush, a short bar held at one angle, swept
// along the line. fl: the four-cornered pieces between one print of the edge and the next (all wound one way, so
// they fill as one); fm: the prints themselves, rounded, which give the mark its thickness where the line runs
// along the edge. With G (gradSeg) one pair per step of colour: fl0, fm0, fl1...
export function flatBody(out, xs, ys, n, w0, G) {
  const F = flatOf(w0), ex = F.x * F.w, ey = F.y * F.w, step = Math.max(1, Math.floor(n / 220)), P = k => out[k] || (out[k] = new Path2D());
  if (G) for (let j = 0; j < GRAD_K; j++) { P('fl' + j); P('fm' + j); }
  let a = 0;
  for (let b = Math.min(step, n - 1); ; b = Math.min(b + step, n - 1)) {
    const j = G ? G[a] : '', fl = P('fl' + j), fm = P('fm' + j);
    const q = [[xs[a] - ex, ys[a] - ey], [xs[a] + ex, ys[a] + ey], [xs[b] + ex, ys[b] + ey], [xs[b] - ex, ys[b] - ey]];
    let ar = 0; for (let i = 0; i < 4; i++) { const u = q[i], v = q[(i + 1) % 4]; ar += u[0] * v[1] - v[0] * u[1]; }
    if (ar < 0) q.reverse();
    if (Math.abs(ar) > 1e-12) { fl.moveTo(q[0][0], q[0][1]); for (let i = 1; i < 4; i++) fl.lineTo(q[i][0], q[i][1]); fl.closePath(); }
    addCap(fm, xs[a] - ex, ys[a] - ey, F.d, xs[a] + ex, ys[a] + ey, F.d); addCap(fm, xs[b] - ex, ys[b] - ey, F.d, xs[b] + ex, ys[b] + ey, F.d);
    addCap(fm, xs[a] - ex, ys[a] - ey, F.d, xs[b] - ex, ys[b] - ey, F.d); addCap(fm, xs[a] + ex, ys[a] + ey, F.d, xs[b] + ex, ys[b] + ey, F.d);
    if (b >= n - 1) break;
    a = b;
  }
}
export function extraPieces(s, kind, xs, ys, nx, ny, w, L, n, w0, hair = {}) {
  const rnd = mulberry32(hash32(s.id, 404)), out = {};
  if (kind === 'slime') {
    out.bub = new Path2D(); out.bubHi = new Path2D();
    for (let i = 0; i < n; i += 3) {
      if (rnd() > 0.22) continue;
      const u = (rnd() * 2 - 1) * 0.5 * w[i], rr = w0 * (0.1 + 0.16 * rnd()), cx = xs[i] + nx[i] * u, cy = ys[i] + ny[i] * u;
      out.bub.moveTo(cx + rr, cy); out.bub.arc(cx, cy, rr, 0, TAU);
      const hx = cx - rr * 0.35, hy = cy - rr * 0.4, hr = rr * 0.3;
      out.bubHi.moveTo(hx + hr, hy); out.bubHi.arc(hx, hy, hr, 0, TAU);
    }
  }
  // v48, Materials: pieces for Foam, Mochi, Fur and Wool. The line runs along (ny, -nx).
  const tri = (P, bx, by, tx, ty, hw, ux, uy) => { P.moveTo(bx - ux * hw, by - uy * hw); P.lineTo(tx, ty); P.lineTo(bx + ux * hw, by + uy * hw); P.closePath(); };
  if (kind === 'foam') {
    // each bubble's rim and a small glint (the same bubbles as the outline: cloudPuffs is seeded by the stroke)
    out.bubR = new Path2D(); out.bubHi = new Path2D();
    for (const [cx, cy, r] of cloudPuffs(s, 'foam')) {
      out.bubR.moveTo(cx + r * 0.9, cy); out.bubR.arc(cx, cy, r * 0.9, 0, TAU);
      const hr = r * 0.2; out.bubHi.moveTo(cx - r * 0.38 + hr, cy - r * 0.42); out.bubHi.arc(cx - r * 0.38, cy - r * 0.42, hr, 0, TAU);
    }
  }
  if (kind === 'mochi') {
    // a dusting of fine powder specks
    const D = out.dust = new Path2D();
    for (let i = 0; i < n; i++) for (let q = 0; q < 2; q++) {
      if (rnd() > 0.55) continue;
      const u = (rnd() * 2 - 1) * 0.95 * w[i], v = (rnd() - 0.5) * w0 * 0.6, rr = w0 * (0.025 + 0.05 * rnd() * rnd()), cx = xs[i] + nx[i] * u + ny[i] * v, cy = ys[i] + ny[i] * u - nx[i] * v;
      D.moveTo(cx + rr, cy); D.arc(cx, cy, rr, 0, TAU);
    }
  }
  if (kind === 'fur' || kind === 'wool') {
    // Hairs: thin tapering slivers. Fur: a fringe off both edges, swept back along the line, and short strands lying
    // on the body. Wool: a sparse, short fuzz pointing every way.
    const fur = kind === 'fur', H = out[fur ? 'fur' : 'fuzz'] = new Path2D(), I = fur ? (out.furIn = new Path2D()) : null;
    const gap = w0 * (fur ? 0.13 : 0.3);
    let next = 0;
    for (let i = 0; i < n; i++) {
      if (L[i] < next) continue; next = L[i] + gap * (0.7 + 0.6 * rnd());
      const tx = ny[i], ty = -nx[i];
      for (const side of [-1, 1]) {
        if (!fur && rnd() < 0.4) continue;
        const len = w[i] * (fur ? 0.55 + 0.75 * rnd() : 0.22 + 0.4 * rnd()), back = fur ? 0.35 + 0.5 * rnd() : (rnd() * 2 - 1) * 1.1, base = fur ? 0.78 : 0.92;
        let dx = nx[i] * side - tx * back, dy = ny[i] * side - ty * back; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        const bx = xs[i] + nx[i] * side * w[i] * base, by = ys[i] + ny[i] * side * w[i] * base;
        tri(H, bx, by, bx + dx * (len + w[i] * (1 - base)), by + dy * (len + w[i] * (1 - base)), w0 * (fur ? 0.075 : 0.035), tx, ty);
      }
      if (I) for (let q = 0; q < 2; q++) {
        const u = (rnd() * 2 - 1) * 0.72, len = w[i] * (0.35 + 0.4 * rnd()), bx = xs[i] + nx[i] * u * w[i], by = ys[i] + ny[i] * u * w[i];
        let dx = nx[i] * u * 0.9 - tx, dy = ny[i] * u * 0.9 - ty; const dl = Math.hypot(dx, dy) || 1;
        tri(I, bx, by, bx + dx / dl * len, by + dy / dl * len, w0 * 0.04, tx, ty);
      }
    }
    // v52: a tap (hardly any line) left a bare ball: the fringe above needs a line to hang from. Hairs all the way
    // round instead, swept one way, and strands on the body.
    if (fur && n && L[n - 1] < w0 * 1.2) {
      const cx = (xs[0] + xs[n - 1]) / 2, cy = (ys[0] + ys[n - 1]) / 2, R = Math.max(w[0], w[n - 1]) + L[n - 1] / 2, cnt = 34;
      for (let q = 0; q < cnt; q++) {
        const a = TAU * (q + rnd() * 0.8) / cnt, ca = Math.cos(a), sa = Math.sin(a), sw = 0.3 + 0.5 * rnd(), len = R * (0.5 + 0.7 * rnd());
        let dx = ca - sa * sw, dy = sa + ca * sw; const dl = Math.hypot(dx, dy); dx /= dl; dy /= dl;
        const bx = cx + ca * R * 0.8, by = cy + sa * R * 0.8;
        tri(H, bx, by, bx + dx * (len + R * 0.2), by + dy * (len + R * 0.2), w0 * 0.075, -sa, ca);
      }
      for (let q = 0; q < 16; q++) {
        const a = TAU * rnd(), u = 0.7 * Math.sqrt(rnd()), bx = cx + Math.cos(a) * R * u, by = cy + Math.sin(a) * R * u, len = R * (0.3 + 0.35 * rnd()), d = a + 0.6;
        tri(I, bx, by, bx + Math.cos(d) * len, by + Math.sin(d) * len, w0 * 0.04, -Math.sin(d), Math.cos(d));
      }
    }
  }
  if (kind === 'wool') {
    // Twist: slanted bands across the yarn, as two strands wound round each other show
    const T = out.twist = new Path2D(), Th = out.twistHi = new Path2D(), len = L[n - 1], pitch = w0 * 1.15;
    let j = 0;
    const at = d => { d = Math.max(0, Math.min(len, d)); while (j < n - 2 && L[j + 1] < d) j++; while (j > 0 && L[j] > d) j--; const u = Math.max(0, Math.min(1, (d - L[j]) / ((L[j + 1] - L[j]) || 1e-6))), k = Math.min(j + 1, n - 1);
      return [xs[j] + (xs[k] - xs[j]) * u, ys[j] + (ys[k] - ys[j]) * u, nx[j], ny[j], w[j] * 1.1]; };
    const band = (P, d0, th) => { const a = at(d0), b = at(d0 + th), c = at(d0 + th + pitch * 0.9), e = at(d0 + pitch * 0.9);
      P.moveTo(a[0] - a[2] * a[4], a[1] - a[3] * a[4]); P.lineTo(b[0] - b[2] * b[4], b[1] - b[3] * b[4]); P.lineTo(c[0] + c[2] * c[4], c[1] + c[3] * c[4]); P.lineTo(e[0] + e[2] * e[4], e[1] + e[3] * e[4]); P.closePath(); };
    for (let d = -pitch; d < len && d < pitch * 600; d += pitch) { band(T, d, pitch * 0.42); band(Th, d + pitch * 0.5, pitch * 0.16); }
  }
  if (kind === 'bristle') {
    // Brush ink: the whole mark is brush hairs, no solid body. About 24 hairs lie side by side across the width, wide
    // enough to close up where the brush is wet. How much ink a hair lays down at a point ("m" below) falls as its
    // own load is used up, falls where the hand moved fast, and wanders with a noise that never repeats; the hair's
    // width follows it, so hairs thin to a point as they run out instead of stopping in blocks (v27: at small sizes
    // the old on/off dashes all came out the same length). Slow strokes come out full, fast ones dry and streaky.
    // Hairs are one size whatever the brush: a bigger brush has more of them (v28), about 24 at the default size
    // v85, hair (the material's): dry takes ink away (minus adds some); flat: a chisel-edged brush held at one angle, so
    // the hairs sit along that edge whatever way the line runs, and the mark goes from broad to thin as it turns; two: each
    // hair carries one of two colours, one at either edge, mixed streak by streak between them (br, br2)
    const dry = hair.dry || 0, FL = hair.flat ? flatOf(w0) : null;
    let B = out.br = new Path2D(); const B1 = B, B2 = hair.two ? out.br2 = new Path2D() : null, nb = Math.round(Math.min(72, Math.max(6, w0 * (FL ? 1.2 : 1) / 0.00115))), len = L[n - 1] || 1e-6, step = Math.max(1, Math.floor(n / (hair.grad ? 240 : 160))), sp = hair.sp || s._sp, seed = hash32(s.id, 5);
    const vn = (x, k) => { const q = Math.floor(x), f = x - q, t = f * f * (3 - 2 * f), a = hash32(seed, k, q) % 1024 / 1024, b = hash32(seed, k, q + 1) % 1024 / 1024; return a + (b - a) * t; };
    const grain = Math.max(w0 * 2.5, 0.022);   // how long the wet and dry runs are; never shorter than this on thin brushes
    // v86 (hair.grad): one path per step of colour; each hair changes step a little before or after its neighbours, so no line crosses the mark
    const G = hair.grad, GB = G ? Array.from({ length: GRAD_K }, (_, j) => out['br' + j] = new Path2D()) : null;
    for (let b = 0; b < nb; b++) {
      const lat = ((b + 0.5) / nb) * 2 - 1 + (rnd() - 0.5) * 0.05, edge = Math.abs(lat);
      const jb = G ? Math.round((hashFrac(seed, b, 0x6a) - 0.5) * n / GRAD_K) : 0, segAt = e => GB[G[Math.min(n - 1, Math.max(0, e + jb))]];
      if (G) B = segAt(0);
      const load = 0.7 + 2.2 * rnd() * rnd() + (rnd() < 0.2 ? 2 : 0), split = rnd() < 0.12 ? 0.3 : 0, wide = (1.25 + 0.5 * rnd()) / nb, run = grain * (0.6 + 1.2 * rnd());
      if (B2) B = hashFrac(seed, b, 0x5e) * 0.7 - 0.35 < lat ? B1 : B2;
      const dep = FL ? (hashFrac(seed, b, 0xf1) * 2 - 1) * FL.d : 0;
      const u0 = rnd() * rnd() * 0.05, u1 = 1 - rnd() * rnd() * 0.08;
      const kAt = i => {
        const u = L[i] / len;
        if (u < u0 || u > u1) return 0;
        const m = 1.05 - 0.4 * u / load - 0.8 * Math.min(sp[i] / 2.5, 1) - 0.85 * vn(L[i] / run, b) - split - edge * 0.12 + 0.45 - dry;
        return m <= 0 ? 0 : Math.pow(Math.min(m / 0.3, 1), 0.6);
      };
      // Each run of ink is one ribbon: up one side of the hair and back down the other. (Until v29 every step was its
      // own four-cornered piece overlapping the next; on a bend their corners stuck out at the same places on every
      // hair, which showed as fine lines across the stroke.)
      const lx = [], ly = [], rx = [], ry = [];
      const close = () => {
        if (lx.length > 1) { B.moveTo(lx[0], ly[0]); for (let q = 1; q < lx.length; q++) B.lineTo(lx[q], ly[q]); for (let q = rx.length - 1; q >= 0; q--) B.lineTo(rx[q], ry[q]); B.closePath(); }
        lx.length = ly.length = rx.length = ry.length = 0;
      };
      let prev = 0;
      for (let i = 0; ; i += step) {
        const e = Math.min(i, n - 1), k = kAt(e);
        if (k > 0 || prev > 0) {
          if (!lx.length && e > 0 && k > 0 && !FL) { const a = Math.max(0, e - step), la = lat * w[a] * 0.96; lx.push(xs[a] + nx[a] * la); ly.push(ys[a] + ny[a] * la); rx.push(lx[0]); ry.push(ly[0]); }   // starts from a point
          const l = lat * w[e] * 0.96, h = (FL ? FL.w * Math.max(0.35, Math.abs(FL.x * nx[e] + FL.y * ny[e])) : w[e]) * wide * k, cx = xs[e] + (FL ? FL.x * lat * FL.w - FL.y * dep : nx[e] * l), cy = ys[e] + (FL ? FL.y * lat * FL.w + FL.x * dep : ny[e] * l);
          lx.push(cx + nx[e] * h); ly.push(cy + ny[e] * h); rx.push(cx - nx[e] * h); ry.push(cy - ny[e] * h);
          if (G && segAt(e) !== B) { const q = lx.length - 1, X = [lx[q], ly[q], rx[q], ry[q]]; close(); B = segAt(e); if (k > 0) { lx.push(X[0]); ly.push(X[1]); rx.push(X[2]); ry.push(X[3]); } }   // the ribbon goes on in the next colour
        } else if (G) B = segAt(e);
        if (k <= 0) close();
        prev = k;
        if (e === n - 1) break;
      }
      close();
    }
    if (G) { out.brAll = new Path2D(); for (const q of GB) out.brAll.addPath(q); }
  }
  if (kind === 'vine') {
    // Leaves on alternating sides, leaning forward; flowers clustered along the stem
    const leaf = out.leaf = new Path2D(), leafHi = out.leafHi = new Path2D();
    const P = { A: new Path2D(), AHi: new Path2D(), B: new Path2D(), BHi: new Path2D() }, ctr = out.ctr = new Path2D(), ctrHi = out.ctrHi = new Path2D();
    let d = w0 * rnd(), side = 1, j = 0, nextF = w0 * (1 + 2 * rnd());
    while (d < L[n - 1]) {
      while (j < n - 1 && L[j] < d) j++;
      const tx = ny[j], ty = -nx[j], bx = xs[j], by = ys[j], len = w0 * (1.6 + 0.8 * rnd()), wid = len * 0.32;
      const dx = nx[j] * side * 0.8 + tx * 0.6, dy = ny[j] * side * 0.8 + ty * 0.6, m = Math.hypot(dx, dy);
      const ux = dx / m, uy = dy / m, px = -uy, py = ux, ex = bx + ux * len, ey = by + uy * len, mx = bx + ux * len * 0.5, my = by + uy * len * 0.5;
      leaf.moveTo(bx, by); leaf.quadraticCurveTo(mx + px * wid * 2, my + py * wid * 2, ex, ey); leaf.quadraticCurveTo(mx - px * wid * 2, my - py * wid * 2, bx, by);
      leafHi.moveTo(bx, by); leafHi.quadraticCurveTo(mx + px * wid * 1.8, my + py * wid * 1.8, ex, ey); leafHi.closePath();
      side = -side;
      d += w0 * (0.9 + 0.8 * rnd());
      if (d > nextF) {
        // A flower: five petals round a golden centre, sometimes a pair
        const count = rnd() < 0.3 ? 2 : 1;
        for (let c = 0; c < count; c++) {
          const off = (rnd() * 2 - 1) * w0 * 0.9, cx = bx + nx[j] * off + (c ? tx * w0 * 1.3 : 0), cy = by + ny[j] * off + (c ? ty * w0 * 1.3 : 0);
          const R = w0 * (0.75 + 0.45 * rnd()), rot = rnd() * TAU, col = rnd() < 0.7 ? 'A' : 'B';
          for (let k = 0; k < 5; k++) {
            const a = rot + k * TAU / 5, qx = cx + Math.cos(a) * R * 0.62, qy = cy + Math.sin(a) * R * 0.62, pr = R * 0.5;
            P[col].moveTo(qx + pr, qy); P[col].arc(qx, qy, pr, 0, TAU);
            const hx = cx + Math.cos(a) * R * 0.45, hy = cy + Math.sin(a) * R * 0.45, hr = pr * 0.45;
            P[col + 'Hi'].moveTo(hx + hr, hy); P[col + 'Hi'].arc(hx, hy, hr, 0, TAU);
          }
          ctr.moveTo(cx + R * 0.3, cy); ctr.arc(cx, cy, R * 0.3, 0, TAU);
          ctrHi.moveTo(cx - R * 0.08 + R * 0.12, cy - R * 0.1); ctrHi.arc(cx - R * 0.08, cy - R * 0.1, R * 0.12, 0, TAU);
        }
        nextF = d + w0 * (1.6 + 2.2 * rnd());
      }
    }
    out.petA = P.A; out.petAHi = P.AHi; out.petB = P.B; out.petBHi = P.BHi;
    // Petals and leaves share a drop shadow
    const pet = out.pet = new Path2D(); pet.addPath(P.A); pet.addPath(P.B); pet.addPath(leaf);
    const petals = out.petals = new Path2D(); petals.addPath(P.A); petals.addPath(P.B);
  }
  return out;
}
// Comic cloud: puffs along the line, so every edge (and the ink around it) is scalloped
export function cloudPuffs(s, kind = 'comic') {
  const rnd = mulberry32(hash32(s.id, 515)), puffs = [], L = s._L, n = s.pts.length;
  let d = 0, j = 1, side = 1;
  while (d <= s._len) {
    while (j < n - 1 && L[j] < d) j++;
    const w = s._w[j], x = s._xs[j], y = s._ys[j], nx = s._nx[j], ny = s._ny[j];
    if (kind === 'foam') {
      // Foam: small bubbles crowding either side of the line, a few large ones, gaps left where none landed
      const k = 3;
      for (let q = 0; q < k; q++) { const u = (rnd() * 2 - 1) * 0.8 * w, r = w * (0.34 + 0.55 * rnd() * rnd()); puffs.push([x + nx * u, y + ny * u, r]); }
      d += Math.max(w * (0.42 + 0.3 * rnd()), 0.003);
    } else if (kind === 'cloud') {
      // Billows: big puffs, bigger on top, with a flatter underside
      puffs.push([x, y + w * 0.15, w * (0.95 + 0.2 * rnd())]);
      puffs.push([x + rnd() * w * 0.3, y - w * (0.35 + 0.35 * rnd()), w * (0.7 + 0.45 * rnd())]);
      d += Math.max(w * (0.9 + 0.5 * rnd()), 0.004);
    } else {
      puffs.push([x, y, w * 0.9]);
      puffs.push([x + nx * w * 0.5 * side, y + ny * w * 0.5 * side, w * (0.62 + 0.26 * rnd())]);
      side = -side;
      d += Math.max(w * 0.8, 0.003);
    }
  }
  return puffs;
}
export function centerPath(xs, ys, i0, i1, step) {
  const path = new Path2D();
  path.moveTo(xs[i0], ys[i0]);
  for (let i = i0 + step; i < i1; i += step) path.lineTo(xs[i], ys[i]);
  path.lineTo(xs[i1], ys[i1]);
  return path;
}
// A dab of the paint brush (a tap): the hairs pressed down and splayed, not a disc. Each hair is a thin sliver lying
// roughly along one direction, blunt where the brush landed and running out to a point; they fan out a little, a few
// are missing, a few run long as stray hairlines. The outline is an uneven oval, different for every tap.
// The flat brush: half its breadth, half its thickness, and the way its edge lies (up to the right, as a right hand holds it)
export const flatOf = w0 => ({ w: w0 * 1.25, d: w0 * 0.2, x: Math.cos(-0.7), y: Math.sin(-0.7) });
// A tap of it: the print of the edge
export function flatDab(x, y, w0, seed) {
  const r = mulberry32(seed), P = new Path2D(), F = flatOf(w0), nb = Math.round(Math.min(72, Math.max(8, w0 * 1.2 / 0.00115)));
  for (let b = 0; b < nb; b++) {
    const lat = (((b + 0.5) / nb) * 2 - 1) * F.w, h = F.w * 1.7 / nb, a = -F.d * (1.1 + 0.5 * r()), z = F.d * (1.1 + 0.9 * r()), at = (u, v) => [x + F.x * u - F.y * v, y + F.y * u + F.x * v];
    if (r() < 0.05) continue;
    const q = [at(lat - h, a), at(lat + h, a), at(lat + h * 0.6, z), at(lat - h * 0.6, z)]; P.moveTo(...q[0]); for (const c of q.slice(1)) P.lineTo(...c); P.closePath();
  }
  return P;
}
export function dabPath(x, y, rr, seed, hair = {}, two = null) {
  const r = mulberry32(seed), P = new Path2D(), th = r() * TAU, c = Math.cos(th), s = Math.sin(th);
  const nb = Math.round(Math.min(56, Math.max(8, rr / 0.0012))), R = rr * 1.02, lean = (r() - 0.5) * 0.5;
  const at = (u, v) => [x + (u * c - v * s) * R, y + (u * s + v * c) * R];   // u along the hairs, v across them
  for (let b = 0; b < nb; b++) {
    if (r() < 0.04) { r(); r(); r(); r(); continue; }   // a gap between hairs
    if (hair.dry > 0 && hashFrac(seed, b, 0xd7) < hair.dry) continue;
    const lat = ((b + 0.5) / nb) * 2 - 1 + (r() - 0.5) * 0.06, Q = two && hashFrac(seed, b, 0x5e) * 0.7 - 0.35 >= lat ? two : P, chord = Math.sqrt(Math.max(0.02, 1 - lat * lat));
    const stray = r() < 0.08, u0 = -chord * (0.8 + 0.22 * r()) + lean * lat, u1 = chord * (0.78 + 0.34 * r()) * (stray ? 1.3 : 1) + lean * lat;
    const hw = (stray ? 0.5 : 1.35 + 0.6 * r()) / nb, fan = 1 + 0.1 * (u1 - u0), v0 = lat * 0.8, v1 = lat * 0.8 * fan + (r() - 0.5) * 0.05;
    const um = u0 + (u1 - u0) * 0.82, vm = v0 + (v1 - v0) * 0.82;
    const pts = [at(u0, v0 - hw), at(um, vm - hw * 0.9), at(u1, v1), at(um, vm + hw * 0.9), at(u0, v0 + hw), at(u0 - hw * 0.8, v0)];
    Q.moveTo(pts[0][0], pts[0][1]); for (let q = 1; q < pts.length; q++) Q.lineTo(pts[q][0], pts[q][1]); Q.closePath();
  }
  return P;
}
// A highlight's path: a slim ribbon down the middle of the stroke, on a centre line smoothed over several points
// (whatever the app's line smoothing), kept back from both tips and tapering to nothing at its ends, so it never
// reads as a drawn line or reaches the outline. hw: its half-width as a share of the stroke's. i0, i1: the stretch of
// the stroke to cover; endA / endB: whether that stretch ends at a real tip (hold back) or just at a cut (run through).
export function hiPath(xs, ys, w, L, i0, i1, hw, endA = true, endB = true) {
  const P = new Path2D(), n = i1 - i0 + 1;
  if (n < 2) return P;
  const wm = w[Math.floor((i0 + i1) / 2)], a = L[i0] + (endA ? wm * 1.5 : 0), b = L[i1] - (endB ? wm * 1.5 : 0);
  if (b - a < wm * 0.8) { const m = Math.floor((i0 + i1) / 2); P.ellipse(xs[m], ys[m], wm * hw * 1.6, wm * hw, Math.atan2(ys[i1] - ys[i0], xs[i1] - xs[i0]), 0, TAU); return P; }
  const K = 4, lx = [], ly = [], rx = [], ry = [];
  for (let i = i0; i <= i1; i++) {
    if (L[i] < a || L[i] > b) continue;
    let sx = 0, sy = 0, c = 0;
    for (let q = Math.max(i0, i - K); q <= Math.min(i1, i + K); q++) { sx += xs[q]; sy += ys[q]; c++; }
    const p = Math.max(i0, i - K), nx2 = Math.min(i1, i + K), dx = xs[nx2] - xs[p], dy = ys[nx2] - ys[p], d = Math.hypot(dx, dy) || 1;
    const u = (L[i] - a) / (b - a), h = w[i] * hw * Math.pow(Math.sin(Math.PI * Math.min(Math.max(u * (endA ? 1 : 0.5) + (endA ? 0 : 0.5), 0), endB ? 1 : 0.5)), 0.6);
    lx.push(sx / c - dy / d * h); ly.push(sy / c + dx / d * h); rx.push(sx / c + dy / d * h); ry.push(sy / c - dx / d * h);
  }
  if (lx.length < 2) return P;
  P.moveTo(lx[0], ly[0]); for (let q = 1; q < lx.length; q++) P.lineTo(lx[q], ly[q]); for (let q = rx.length - 1; q >= 0; q--) P.lineTo(rx[q], ry[q]); P.closePath();
  return P;
}
// Does the line cross or lie over itself? (two points well apart along it, close together on the page)
export function selfCross(xs, ys, w, L, n) {
  for (let i = 0; i < n; i += 2) for (let j = i + 6; j < n; j += 2) if (L[j] - L[i] > 2.5 * (w[i] + w[j]) && Math.hypot(xs[i] - xs[j], ys[i] - ys[j]) < 0.9 * (w[i] + w[j])) return true;
  return false;
}
