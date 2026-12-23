// Stroke geometry: smoothing, and all per-stroke derived data (the _ prefixed fields) made by prepare(s)
import { TAU, clamp, hash32, mod, mulberry32 } from './math.js';
import { GRAD_K, addCap, densify, buildShape, capsAlong, cloudPuffs, dabPath, dripsFor, extraPieces, flatBody, flatDab, flatOf, geoChain, gradSeg, hiPath, selfCross } from '../render/shapes.js';
import { MATS } from '../styles/index.js';
import { TOOL } from './tools.js';
import { glyphCells, glyphShape, lineSamples } from '../render/glyphs.js';
import { growPlant } from '../render/plants.js';
import { growMicro } from '../render/micro.js';
import { spaceShape } from '../render/space.js';
import { stampShape } from '../render/stamps.js';

export function resample(pts, sp) {
  const out = [pts[0].slice()];
  let need = sp;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let used = 0;
    while (d - used >= need) {
      used += need; const u = used / d;
      out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u]);
      need = sp;
    }
    need -= d - used;
  }
  const last = pts[pts.length - 1], tail = out[out.length - 1];
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > sp * 0.35) out.push(last.slice());
  else out[out.length - 1] = [tail[0], tail[1], last[2], last[3]];
  return out;
}
export function smoothStroke(pts, sz, str = 1) {   // str: a style's built-in smoothing can be partial (Comic, v40)
  // Heavier smoothing for bigger brushes, but never enough to melt a short mark
  const r = resample(pts, 0.006), len = 0.006 * (r.length - 1);
  const passes = Math.max(1, Math.round(clamp(Math.min(10 + 4 * sz, 2 * Math.pow(len / 7 / 0.006, 2)), 2, 40) * str));
  return smoothPts(r, passes);
}
export function smoothPts(p, passes) {
  for (let k = 0; k < passes; k++) {
    const q = p.map(v => v.slice());
    for (let i = 1; i < p.length - 1; i++) { q[i][0] = (p[i - 1][0] + 2 * p[i][0] + p[i + 1][0]) / 4; q[i][1] = (p[i - 1][1] + 2 * p[i][1] + p[i + 1][1]) / 4; }
    p = q;
  }
  return p;
}
export const speedN = v => clamp(v / 2.5, 0, 1);
export const NEON_W = 0.0068, BEAD_R = 0.0042;
// The grid a kept clip stores a stroke on. New strokes are put on it as they are finished, so a clip plays exactly
// what the canvas played (v46: the rounding used to happen only on keeping, and changed the music a little).
export function snapStroke(s) {
  for (const p of s.pts) { p[0] = clamp(Math.round(p[0] * 8000), -32767, 32767) / 8000; p[1] = clamp(Math.round(p[1] * 8000), -32767, 32767) / 8000; p[2] = clamp(Math.round(p[2] * 100), 0, 32767) / 100; p[3] = Math.round((p[3] ?? 0.5) * 1000) / 1000; }
  s.size = Math.round(s.size * 1000) / 1000;
  if (s.L0) s.L0 = Math.round(s.L0 * 1e4) / 1e4;
  if (s.startBeat != null) s.startBeat = Math.round(s.startBeat * 4) / 4;
  return s;
}
export function prepare(s) {
  if (s.pts.length < 2) { const q = s.pts[0]; s.pts.push([q[0] + 0.004, q[1], q[2] + 0.12, q[3]]); }
  s.color = clamp(s.color | 0, 0, MATS.length - 1);
  const p = s.pts, n = p.length, sz = s.size, M = MATS[s.color];
  if (s.tint === '#15151c' && M.extra === 'bristle') s.tint = '#f2efe6';   // Paint's black became white when its canvas went dark (v30)
  const L = new Float32Array(n), sp = new Float32Array(n), nx = new Float32Array(n), ny = new Float32Array(n), xs = new Float32Array(n), ys = new Float32Array(n);
  for (let i = 0; i < n; i++) { xs[i] = p[i][0]; ys[i] = p[i][1]; }
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    L[i] = L[i - 1] + d;
    sp[i] = d / Math.max(p[i][2] - p[i - 1][2], 0.008);
  }
  sp[0] = sp[1];
  for (let pass = 0; pass < 4; pass++) for (let i = 1; i < n - 1; i++) sp[i] = (sp[i - 1] + sp[i] * 2 + sp[i + 1]) / 4;
  let mx = 0, my = 0, mr = 0, curv = 0;
  for (let i = 0; i < n; i++) {
    const a = p[Math.max(i - 1, 0)], b = p[Math.min(i + 1, n - 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], m = Math.hypot(dx, dy) || 1;
    nx[i] = -dy / m; ny[i] = dx / m;
    mx += p[i][0]; my += p[i][1]; mr += Math.hypot(p[i][0], p[i][1]);
    if (i >= 3 && i % 3 === 0 && i + 3 < n) {
      const a1 = Math.atan2(p[i][1] - p[i - 3][1], p[i][0] - p[i - 3][0]), a2 = Math.atan2(p[i + 3][1] - p[i][1], p[i + 3][0] - p[i][0]);
      curv += Math.abs(mod(a2 - a1 + Math.PI, TAU) - Math.PI);
    }
  }
  let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
  for (let i = 0; i < n; i++) { bx0 = Math.min(bx0, xs[i]); bx1 = Math.max(bx1, xs[i]); by0 = Math.min(by0, ys[i]); by1 = Math.max(by1, ys[i]); }
  const bm = (M.reach || (M.spray ? 0.03 : 0.015)) * sz + 0.03;
  s._bb = [bx0 - bm, by0 - bm, bx1 + bm, by1 + bm];
  Object.assign(s, { _L: L, _len: L[n - 1], _sp: sp, _nx: nx, _ny: ny, _xs: xs, _ys: ys, _sz: sz, _wave: null });
  s._dur = Math.max(p[n - 1][2], 0.35);
  s._mx = mx / n; s._my = my / n; s._mr = Math.min(mr / n, 1); s._ma = Math.atan2(s._my, s._mx);
  s._curv = curv / Math.max(s._len, 0.05);
  s._avgSp = s._len / s._dur;
  s._rate = 0.08 + 0.35 * Math.min(s._avgSp / 2.5, 1);
  s._waves = Math.max(1.5, s._len * 7);
  const path = new Path2D();
  path.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < n - 1; i++) path.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
  path.lineTo(p[n - 1][0], p[n - 1][1]);
  s._path = path;
  s._dot = s._len < 0.02; s._grad = false;
  // Stamps (Geometric): the points are the outline; draw it filled
  const stamp = TOOL[s.tool] && TOOL[s.tool].stamp;
  if (stamp) { s._shape = stampShape(stamp, p); return; }
  const tl = Math.max(Math.min(0.03 * Math.sqrt(sz), s._len / 2.2), 1e-4);
  const taperAt = l => 0.3 + 0.7 * Math.sqrt(clamp(Math.min(l / tl, (s._len - l) / tl), 0, 1)), taper = i => taperAt(L[i]);
  if (s.tool !== 'beads') {
    // Faster strokes come out thinner
    const w = new Float32Array(n), w0 = NEON_W * sz;
    for (let i = 0; i < n; i++) w[i] = w0 * taper(i) * (1.35 - 0.95 * speedN(sp[i]));
    s._w = w;
    if (s.tool === 'ripple') { const amp = new Float32Array(n); for (let i = 0; i < n; i++) amp[i] = 1.3 - 1.0 * speedN(sp[i]); s._amp = amp; s._rx = new Float32Array(n); s._ry = new Float32Array(n); }
    if (s.tool === 'glow' && M.glyph) {
      // Code: the cells the line passes through
      s._shape = glyphShape(glyphCells(lineSamples(xs, ys, w, n - 1, L), s.id), w0);
    } else if (s.tool === 'glow' && M.space) {
      s._shape = spaceShape(M, s.seed == null ? s.id : s.seed, { xs, ys, w, L, n, w0 }, null, s.L0 || 0, s.tint);
    } else if (s.tool === 'glow' && M.micro) {
      // Micro: organisms grown along the line. See-through, so they neither hide strokes nor are hidden
      const pieces = growMicro(M.micro, M.keys, s.id, { xs, ys, nx, ny, w, L, n });
      s._shape = { paths: { ...pieces, 1: pieces.all }, w0: w0 * 0.9, wd: w0 * 0.9, ink: null, noHide: true };
    } else if (s.tool === 'glow' && M.plant) {
      // Garden: plants grown along the line (the line itself is not drawn)
      const pieces = growPlant(M.plant, M.keys, s.id, { xs, ys, nx, ny, w, L, n, w0 });
      s._shape = { paths: { ...pieces, 1: pieces.all }, w0: w0 * 0.9, wd: w0 * 0.9, ink: null };
    } else if (s.tool === 'glow') {
      let caps = capsAlong(xs, ys, w, 0, n - 1, 2), circ = [], inkCaps = null, inkOf = null; const pools = [];
      if (M.extra === 'slime') {
        // Slime: lumpy, swelling and thinning along its length
        const rr = mulberry32(hash32(s.id, 17)), p1 = rr() * TAU, p2 = rr() * TAU, ws = new Float32Array(n);
        for (let i = 0; i < n; i++) ws[i] = w[i] * (1.1 + 0.22 * Math.sin(L[i] / (w0 * 1.6) + p1) + 0.12 * Math.sin(L[i] / (w0 * 0.7) + p2));
        caps = capsAlong(xs, ys, ws, 0, n - 1, 2);
      }
      if (M.extra === 'mochi') {
        // Mochi: plump, with slow gentle pinches
        const rr = mulberry32(hash32(s.id, 18)), p1 = rr() * TAU, p2 = rr() * TAU, ws = new Float32Array(n);
        for (let i = 0; i < n; i++) ws[i] = w[i] * (1.14 + 0.1 * Math.sin(L[i] / (w0 * 3.4) + p1) + 0.05 * Math.sin(L[i] / (w0 * 1.5) + p2));
        caps = capsAlong(xs, ys, ws, 0, n - 1, 2);
      }
      if (M.extra === 'honey') {
        // Honey: thin where the hand was quick, pooling into round blobs where it slowed
        const ws = new Float32Array(n), slow = i => 1 - speedN(sp[i]);
        for (let i = 0; i < n; i++) ws[i] = w[i] * (0.72 + 0.85 * slow(i) * slow(i));
        for (let pass = 0; pass < 3; pass++) for (let i = 1; i < n - 1; i++) ws[i] = (ws[i - 1] + ws[i] * 2 + ws[i + 1]) / 4;
        caps = capsAlong(xs, ys, ws, 0, n - 1, 2);
        let lastL = -1;
        for (let i = 3; i < n - 3; i++) if (slow(i) > 0.72 && sp[i] <= sp[i - 2] && sp[i] <= sp[i + 2] && L[i] - lastL > w0 * 7) { pools.push([xs[i], ys[i], ws[i] * 1.3]); lastL = L[i]; }
      }
      if (M.extra === 'wet') {
        // Paint, wet (v85): a full, smooth mark. v86: one even width whatever the hand's speed (it swelled where the hand
        // slowed, and a hand slows at every sharp turn: each corner grew a round blob)
        const ws = new Float32Array(n);
        for (let i = 0; i < n; i++) ws[i] = w0 * 1.02 * taper(i);
        caps = capsAlong(xs, ys, ws, 0, n - 1, 2);
      }
      if (M.hair && M.hair.flat) { const F = flatOf(w0); caps = capsAlong(xs, ys, w.map((v, i) => F.d + (F.w - F.d) * Math.abs(F.x * nx[i] + F.y * ny[i])), 0, n - 1, 2); }
      if (M.extra === 'vine') caps = capsAlong(xs, ys, w.map(v => v * 0.34), 0, n - 1, 2);
      const inkT = M.comic ? 0.26 * (M.inkW || 1) * w0 : (M.ink || 0) * w0;
      if (M.puffs) { caps = []; circ = cloudPuffs(s, M.puffs); }
      else if (M.geo) { caps = []; circ = geoChain(xs, ys, w, 0, n - 1, M.geo); }
      if (pools.length) circ = circ.concat(pools);
      else if (M.comic) {
        // Comic ink swells and thins a little along the line, like a brush pen, but never vanishes at the tips
        const rr = mulberry32(hash32(s.id, 33)), p1 = rr() * TAU, p2 = rr() * TAU;
        const iw = M.extra === 'vine' ? 0.4 : M.inkW || 1;
        inkOf = (cs, a0) => cs.map(([ax, ay, ar, bx, by, br], i) => { const t = L[Math.min(a0 + i * 2, n - 1)] / w0; return [ax, ay, ar + iw * w0 * (0.26 + 0.08 * Math.sin(t / 2.4 + p1) + 0.04 * Math.sin(t / 0.9 + p2)), bx, by, br + iw * w0 * (0.26 + 0.08 * Math.sin(t / 2.4 + p1) + 0.04 * Math.sin(t / 0.9 + p2))]; });
        inkCaps = inkOf(caps, 0);
      }
      if (M.drip) {
        const pts = []; for (let i = 0; i < n; i += 2) pts.push([xs[i], ys[i], w[i]]);
        const d = dripsFor(pts, mulberry32(hash32(s.id, 91)));
        caps = caps.concat(d.caps); circ = circ.concat(d.circ);
        if (inkCaps) inkCaps = inkCaps.concat(d.caps.map(c => [c[0], c[1], c[2] + inkT, c[3], c[4], c[5] + inkT]));
      }
      s._shape = buildShape(caps, circ, M.ks, w0 * 0.9, inkT, inkCaps);
      // v86: two colours (s.tint2 on one of Paint's brushes): which step of colour each point is in
      // (on a copy of the line with points put in between, so a quick stroke of few points still changes colour smoothly)
      const D = s.tint2 && M.grad ? densify(s, L, n, { xs, ys, nx, ny, w, L, sp }) : null, G = D ? gradSeg(s, D.L, D.n) : null;
      if (M.extra) Object.assign(s._shape.paths, D ? extraPieces(s, M.extra, D.xs, D.ys, D.nx, D.ny, D.w, D.L, D.n, w0, { ...M.hair, grad: G, sp: D.sp }) : extraPieces(s, M.extra, xs, ys, nx, ny, w, L, n, w0, M.hair));
      if (M.hair && M.hair.flat) D ? flatBody(s._shape.paths, D.xs, D.ys, D.n, w0, G) : flatBody(s._shape.paths, xs, ys, n, w0, null);
      if (G && M.grad === 'band') {   // Wet: its rim and its body, a path of each per step of colour (ga, gb)
        const P = s._shape.paths, wd = new Float32Array(D.n); for (let i = 0; i < D.n; i++) wd[i] = w0 * 1.02 * taperAt(D.L[i]);
        for (let j = 0; j < GRAD_K; j++) { P['ga' + j] = new Path2D(); P['gb' + j] = new Path2D(); }
        capsAlong(D.xs, D.ys, wd, 0, D.n - 1, 1).forEach((c, ci) => { const j = G[ci]; addCap(P['ga' + j], c[0], c[1], c[2], c[3], c[4], c[5]); addCap(P['gb' + j], c[0], c[1], c[2] * 0.84, c[3], c[4], c[5] * 0.84); });
      }
      if (G) s._grad = true;
      if (M.puffs) s._shape.w0 = w0 * 0.75;
      if (M.clear) s._shape.noHide = true;   // see-through: covers nothing
      s._shape.bb = s._bb;
      if (M.extra === 'bristle') s._shape.noHide = true;   // a dry brush covers nothing fully
      if (M.hi) { s._shape.paths.hi = hiPath(xs, ys, w, L, 0, n - 1, M.hi); if (M.comic) s._shape.paths.hiC = hiPath(xs, ys, w, L, 0, n - 1, M.hi * 0.5); }
      // Comic tubes (v37): where a comic stroke crosses or lies over itself it is also kept as a run of overlapping
      // pieces, drawn in order (see drawShape), so the later part passes over the earlier one with its own outline
      // instead of the two melting into one blob. Only strokes that do cross pay for this.
      if (inkOf && !M.puffs && !M.drip && n > 12 && !s._pv && selfCross(xs, ys, w, L, n)) {   // v62: not while drawing (each piece is a full draw of the stroke: 150 to 200 ms a frame for a scribble, which froze the canvas); the tube lies over itself once the line is finished
        const cl = Math.max(w0 * 5, s._len / 14), parts = [], reach = w0 * 3;
        for (let a0 = 0; a0 < n - 1;) {
          let b0 = a0 + 2; while (b0 < n - 1 && L[b0] - L[a0] < cl) b0 += 2;
          b0 = Math.min(b0, n - 1); if (n - 1 - b0 < 3) b0 = n - 1;
          // The piece is built well past both ends of the stretch it owns, and drawn clipped to a band across that
          // stretch (square-ended, a little wider than the tube and its ink), so its round ends never show: pieces
          // meet along straight cuts with the same shading either side.
          let from = a0, to = b0; while (from > 0 && L[a0] - L[from] < reach) from--; while (to < n - 1 && L[to] - L[b0] < reach) to++;
          from -= from % 2;
          const pc = capsAlong(xs, ys, w, from, to, 2), part = buildShape(pc, [], M.ks, w0 * 0.9, inkT, inkOf(pc, from));
          if (M.hi) { part.paths.hi = hiPath(xs, ys, w, L, from, to, M.hi, from === 0, to === n - 1); part.paths.hiC = hiPath(xs, ys, w, L, from, to, M.hi * 0.5, from === 0, to === n - 1); }
          // The band is a run of rectangles, one per step of the line, with wedges filling the outside of each bend,
          // every piece wound the same way. (v37 walked up one side of the line and back down the other; on a tight
          // curl the inner side folded over itself and cancelled, leaving wedge-shaped holes in the tube.)
          const band = new Path2D(), c0 = Math.max(0, a0 - 1), half = i => w[i] * 1.8 + inkT * 2 + w0 * 0.3, cl2 = [];
          if (a0 === 0) cl2.push([xs[0] - ny[0] * w0 * 4, ys[0] + nx[0] * w0 * 4, half(0)]);   // out past the first tip (the line runs along (ny, -nx))
          for (let q = c0; q <= b0; q++) cl2.push([xs[q], ys[q], half(q)]);
          if (b0 === n - 1) cl2.push([xs[b0] + ny[b0] * w0 * 4, ys[b0] - nx[b0] * w0 * 4, half(b0)]);   // and past the last
          const poly = pts => { let ar = 0; for (let q = 0; q < pts.length; q++) { const u = pts[q], v = pts[(q + 1) % pts.length]; ar += u[0] * v[1] - v[0] * u[1]; }
            if (Math.abs(ar) < 1e-12) return; if (ar < 0) pts.reverse(); band.moveTo(pts[0][0], pts[0][1]); for (let q = 1; q < pts.length; q++) band.lineTo(pts[q][0], pts[q][1]); band.closePath(); };
          let pn = null;
          for (let q = 0; q < cl2.length - 1; q++) {
            const [ax, ay, ah] = cl2[q], [bx, by, bh] = cl2[q + 1], dl = Math.hypot(bx - ax, by - ay); if (dl < 1e-9) continue;
            const ux = -(by - ay) / dl, uy = (bx - ax) / dl, h = Math.max(ah, bh);
            poly([[ax - ux * h, ay - uy * h], [bx - ux * h, by - uy * h], [bx + ux * h, by + uy * h], [ax + ux * h, ay + uy * h]]);
            if (pn) { poly([[ax, ay], [ax + pn[0] * h, ay + pn[1] * h], [ax + ux * h, ay + uy * h]]); poly([[ax, ay], [ax - pn[0] * h, ay - pn[1] * h], [ax - ux * h, ay - uy * h]]); }
            pn = [ux, uy];
          }
          part.band = band; part.bb = s._bb; parts.push(part);
          a0 = b0;
        }
        if (parts.length > 1) s._shape.parts = parts;
      }
    }
  } else {
    // Space beads along the line, then stretch the spacing so the last bead lands on the end
    const pos = [];
    let next = 0, j = 1;
    while (next <= s._len + 1e-6 && pos.length < 260) {
      while (j < n - 1 && L[j] < next) j++;
      const r = BEAD_R * (1 + 1.6 * (1 - speedN(sp[j]))) * sz * (0.5 + 0.5 * (taper(j) - 0.3) / 0.7);
      pos.push([next, r]);
      next += Math.max(r * 2.5, 0.006);
    }
    const last = pos[pos.length - 1][0], k = last > 0 ? s._len / last : 1, beads = [];
    j = 1;
    for (const [d0, r] of pos) {
      const d = d0 * k;
      while (j < n - 1 && L[j] < d) j++;
      const a = p[j - 1], b = p[j], seg = (L[j] - L[j - 1]) || 1e-6, u = clamp((d - L[j - 1]) / seg, 0, 1);
      beads.push({ x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, r });
    }
    if (M.glyph || M.plant || M.space || M.micro) { shapeFromBeads(s, M, beads); return; }
    let caps = [], circ = M.geo ? beads.map((b, i) => [b.x, b.y, b.r * M.geo.bead, M.geo.sides, M.geo.spin + i * M.geo.turn]) : beads.map(b => [b.x, b.y, b.r]);
    if (M.drip) { const d = dripsFor(beads.map(b => [b.x, b.y, b.r]), mulberry32(hash32(s.id, 91))); caps = d.caps; circ = circ.concat(d.circ); }
    const bw0 = beads.reduce((a, b) => a + b.r, 0) / beads.length, inkT = M.comic ? 0.26 * (M.inkW || 1) * bw0 : (M.ink || 0) * bw0;
    s._shape = buildShape(caps, circ, M.ks, bw0, inkT);
    s._shape.bb = s._bb; if (M.clear) s._shape.noHide = true;
  }
  if (s._dot && (M.glyph || M.plant || M.space || M.micro)) { shapeFromBeads(s, M, [{ x: p[0][0], y: p[0][1], r: (s.tool === 'beads' ? BEAD_R * 2.2 : NEON_W * 1.4) * sz, tap: s.tool !== 'beads' }]); return; }
  if (s._dot) { const rr = (s.tool === 'beads' ? BEAD_R * 2.2 : NEON_W * 1.4) * sz; s._shape = buildShape([], [M.geo ? [p[0][0], p[0][1], rr * M.geo.bead, M.geo.sides, M.geo.spin] : [p[0][0], p[0][1], rr]], M.ks, rr, M.comic ? 0.26 * rr : (M.ink || 0) * rr); }
  // v52: a tapped Fur dot is furry too (hairs all round: extraPieces), and a Mochi dot gets its powder
  if (s._dot && (M.extra === 'fur' || M.extra === 'mochi')) { const rr = NEON_W * 1.4 * sz; Object.assign(s._shape.paths, extraPieces(s, M.extra, [p[0][0]], [p[0][1]], [0], [1], [rr], [0], 1, rr)); }
  if (s._dot) s._grad = false;   // a tap is one colour, the first
  if (s._dot && M.hair && M.hair.flat && !M.extra) { const F = flatOf(NEON_W * 1.3 * sz), P = s._shape.paths, x = p[0][0], y = p[0][1]; P.fl = new Path2D(); P.fm = new Path2D(); addCap(P.fm, x - F.x * F.w, y - F.y * F.w, F.d * 1.6, x + F.x * F.w, y + F.y * F.w, F.d * 1.6); }   // v86: a tap of the flat brush is the print of its edge
  if (s._dot && M.extra === 'bristle') { const H = M.hair || {}, P = s._shape.paths; if (H.two) P.br2 = new Path2D(); P.br = H.flat ? flatDab(p[0][0], p[0][1], NEON_W * 1.3 * sz, hash32(s.id, 6)) : dabPath(p[0][0], p[0][1], NEON_W * 1.4 * sz, hash32(s.id, 6), H, P.br2); s._shape.noHide = true; }   // a dab of the brush
}
// Code cells or garden blooms at points (Beads, and single dots)
function shapeFromBeads(s, M, beads) {
  const bw0 = beads.reduce((a, b) => a + b.r, 0) / beads.length;
  if (M.glyph) { s._shape = glyphShape(glyphCells(beads.map(b => [b.x, b.y, b.r]), s.id), bw0); return; }
  if (M.space) { s._shape = spaceShape(M, s.id, null, beads, 0, s.tint); return; }
  if (M.micro) { const pieces = growMicro(M.micro, M.keys, s.id, null, beads); s._shape = { paths: { ...pieces, 1: pieces.all }, w0: bw0, wd: bw0, ink: null, noHide: true }; return; }
  // Dense blooms are thinned (every 2nd or 3rd bead) so a line of them stays quick to draw in every copy
  const every = M.beadEvery || 1, pieces = growPlant(M.plant, M.keys, s.id, null, every > 1 && beads.length > 2 ? beads.filter((b, i) => i % every === 0) : beads);
  s._shape = { paths: { ...pieces, 1: pieces.all }, w0: bw0, wd: bw0, ink: null };
}
export function sampleArc(s, spacing) {
  const p = s.pts, L = s._L, n = p.length, out = [];
  if (s._len < spacing * 0.5) return [{ x: p[0][0], y: p[0][1], sn: 0.3 }];
  let next = spacing * 0.5, j = 1;
  while (next <= s._len) {
    while (j < n - 1 && L[j] < next) j++;
    const a = p[j - 1], b = p[j], seg = (L[j] - L[j - 1]) || 1e-6, u = clamp((next - L[j - 1]) / seg, 0, 1);
    out.push({ x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, sn: Math.min(s._sp[j] / 2.2, 1) });
    next += spacing;
  }
  return out;
}
export function animEventIdx(s) {
  const p = s.pts, L = s._L, n = p.length, out = [];
  let lt = -1, ll = -1;
  for (let i = 0; i < n; i++) {
    const t = p[i][2];
    let corner = false;
    if (i > 4 && i < n - 5) {
      const ax = p[i][0] - p[i - 5][0], ay = p[i][1] - p[i - 5][1], bx = p[i + 5][0] - p[i][0], by = p[i + 5][1] - p[i][1];
      corner = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1) < 0.55;
    }
    if (i === 0 || (t - lt >= 0.14 && L[i] - ll >= 0.05) || (corner && t - lt > 0.09)) {
      out.push(i); lt = t; ll = L[i];
      if (out.length >= 16) break;
    }
  }
  return out;
}
