// Hidden layer: the arranger turns strokes into lanes of note events, drums (Euclidean), loops, drones and modulation slots
import { MATS, toneIdx } from '../styles/index.js';
import { COPIES, cycleBars, cycleBeats, fs, kCopies, mirrored, patternAmount, rawH, sPhase, strokePhase, tileGeo } from '../canvas/index.js';
import { TAU, clamp, hash32, hashFrac, mod, th } from '../core/math.js';
import { loopSlow, score } from '../core/state.js';
import { animEventIdx, sampleArc } from '../core/stroke.js';
import { LINE, TOOL } from '../core/tools.js';
import { HIDDEN } from '../render/compose.js';
import { BREAKS, GARAGE, K316, MAP, S316, bb, meter, setSnd } from './maps.js';
import { BUDGET, FX } from './vocab.js';
import { parallel, setProg } from './pitch.js';
import { world } from '../worlds/index.js';

// Material colour as an angle. Fixed at the 15 materials of v18, so adding materials never changes the music of a drawing.
const HUE_STEPS = 15;
export let ARR = null, LANES = [];
// v61: the moving spectral thinning follows the acid filter's rule (hold for a section, sweep to the next): two plans
// on the same sections, one for the amount and one for the tilt, written by the drawing (scheduleThin reads them)
export let THIN_MV = null;
export function rearrange() { ARR = arrange(); LANES = ARR.lanes; setProg(ARR.prog); }
// The stroke being drawn right now, heard as it grows (v38): arrange() reads it as if it were the newest stroke
let liveStroke = null;
export const setLiveStroke = s => { liveStroke = s; };
const strokesNow = () => liveStroke ? [...score.strokes, liveStroke] : score.strokes;
export const metric = s0 => { const st = mod(s0, meter()); return st === 0 ? 1 : st % 8 === 0 ? 0.85 : st % 4 === 0 ? 0.7 : st % 2 === 0 ? 0.45 : 0.25; };
export const nearestOf = (list, b, first = 4) => list.reduce((best, o) => Math.abs(Math.log(o / Math.max(b, 0.1))) < Math.abs(Math.log(best / Math.max(b, 0.1))) ? o : best, first);
export const phraseBeats = b => { const k = bb(); return nearestOf(meter() % 4 ? [k, 2 * k, 4 * k] : [0.5 * k, k, 2 * k, 4 * k], b, k); };   // v75: no half bar where it is an odd number of sixteenths (7/8): swing fell on the wrong sixteenths after it
//   // half a bar, one, two or four (v74: of whatever length the bar is)
export const loopBeats = b => nearestOf([1, 2, 3, 4, 6, 8, 12, 16], b);
// v56, ev.out: a list of [m, a, b]: the event rests on turns a up to (not including) b of every m (dropouts, stretches without ratchets)
export const resting = (ev, c) => ev.out.some(([m, a, b]) => { const x = mod(c, m); return x >= a && x < b; });
export const euclid = (k, n, i, rot) => ((mod(i - rot, n) * k) % n) < k;

export function select(cands, budget, steps, poly, clocked, swing, par = 0) {   // par (v75): 1 when the lane begins on an odd sixteenth, so swing lands on the same sixteenths as the drums'
  const best = new Map();
  for (const c of cands) {
    let step;
    if (clocked) { step = Math.round(c.ph * steps) % steps; c.ph = step / steps; } else step = Math.floor(c.ph * steps * 2);
    c.step = step;
    const m0 = metric(clocked ? step : step >> 1), syn = poly && MAP.synco && !world().legacy, ms = syn ? 1.15 - m0 : m0;   // v58, synco maps: line notes prefer the off-beats
    c.score = c.w * (0.55 + 0.45 * ms) * (1 + 0.8 * c.rec) * (0.8 + 0.4 * hashFrac(c.s.id, step, c.m ? 7 : 3)) * (clocked && (MAP.tre || syn) && !world().legacy && (step + (MAP.tre || MAP.synco)) % 3 === 0 ? 1.7 : 1);   // v53: tre maps favour the 3/16 pulse
    const key = poly ? step + '|' + c.s.id : step;
    const prev = best.get(key);
    if (!prev || c.score > prev.score) best.set(key, c);
  }
  const all = [...best.values()].sort((a, b) => b.score - a.score);
  const keep = all.slice(0, Math.max(0, Math.round(budget)));
  let kw = 0, dw = 0;
  keep.forEach(c => kw += c.score); all.slice(keep.length).forEach(c => dw += c.score);
  keep.sort((a, b) => a.ph - b.ph);
  for (let i = 0; i < keep.length; i++) {
    const c = keep[i], nx = keep[(i + 1) % keep.length];
    let gap = mod(nx.ph - c.ph, 1);
    if (keep.length === 1 || gap === 0) gap = 1;
    c.len = gap;
  }
  if (clocked && swing) for (const c of keep) if ((c.step + par) % 2 === 1) c.ph += swing * 0.5 / steps;
  return { keep, kw, dw };
}

// Effect strokes (Glitch: Sort, Mosh, Blocks) are silent themselves, but they change the notes of what lies beneath
// them, as the musical twin of what they do to the picture (v34). Nothing is read from the picture: a note is
// "covered" when the point of the stroke it comes from lies inside the effect's patch (three brush widths, as drawn)
// and that stroke was drawn before the effect. Options on the effect stroke (direction, threshold, hold, slip) count.
//   Sort:   the covered notes keep their times but their pitches are put in order (the last part of them, by Threshold)
//   Mosh:   they stutter: each short run of notes holds the first one's pitch (longer runs with more Hold)
//   Blocks: runs of notes slip in time, or jump an octave (further with more Slip)
// v53: only what can be seen is heard, point by point. A note is dropped when the point of the stroke it is read
// from lies outside the circle (Zoom; not in Tiles, where the motif wraps) or under a newer, opaque, still stroke
// (tested against that stroke's outline in the drawing's own space, so cover by another stroke's copies is not seen).
let probe = null;
function seenPass(cands) {
  if (world().legacy || !cands.length || typeof document === 'undefined') return;
  const zoom = fs(), round = score.mode !== 'tiles', all = strokesNow(), at = new Map(all.map((s, i) => [s, i]));
  const tops = all.filter(s => s._shape && !s._shape.noHide && !HIDDEN.has(s) && TOOL[s.tool].kind === 'static' && s._bb && s._shape.paths && s._shape.paths[1] instanceof Path2D && !MATS[s.color].under && !MATS[s.color].live);
  probe = probe || document.createElement('canvas').getContext('2d');
  let j = 0;
  for (const c of cands) {
    let ok = c.sx == null || !(round && Math.hypot(c.sx, c.sy) * zoom > 1.03);
    if (ok && c.sx != null) { const i = at.get(c.s); for (const t of tops) if (at.get(t) > i && c.sx >= t._bb[0] && c.sx <= t._bb[2] && c.sy >= t._bb[1] && c.sy <= t._bb[3] && probe.isPointInPath(t._shape.paths[1], c.sx, c.sy)) { ok = false; break; } }
    if (ok) cands[j++] = c;
  }
  cands.length = j;
}
// v53: slow moves of the acid filter, written by the drawing. Two or three levels (each read from one aspect of the
// canvas, which one and which way round picked per map), each held for a section and joined by a section-long sweep;
// sections are 8, 16 or 32 bars. The map also picks what moves: the cutoff, the envelope's reach, or both.
function acidMove(S, sig, h = MAP.acidMv >>> 0) {
  const n = S.length, len = S.reduce((a, s) => a + s._len, 0), hues = new Set(S.map(s => toneIdx(s) % HUE_STEPS)).size;
  const F = [S.reduce((a, s) => a + s._hm, 0) / n, Math.min(len / 10, 1), Math.min(n / 8, 1), S.reduce((a, s) => a + s._f[2], 0) / n, patternAmount(), Math.min((hues - 1) / 3, 1)];
  const K = n >= 4 ? 3 : 2, lv = [];
  for (let i = 0; i < K; i++) {
    let v = clamp(F[(h >>> (3 + 3 * i)) % 6] * 2 - 1, -1, 1) * ((h >>> (14 + i)) & 1 ? 1 : -1);
    if (i && Math.abs(v - lv[i - 1]) < 0.7) v = lv[i - 1] > 0 ? lv[i - 1] - 1 : lv[i - 1] + 1;   // neighbours are never close: every sweep is heard
    lv.push(clamp(v, -1, 1));
  }
  const secs = Array.from({ length: 2 * K }, (_, i) => bb() * (u => u < 0.48 ? 8 : u < 0.95 ? 16 : 32)(hashFrac(sig, i, 0x6a)));
  return { what: h % 3, lv, secs, total: secs.reduce((a, b) => a + b, 0) };
}
function effectPass(cands, steps) {
  const fx = score.strokes.filter(s => MATS[s.color].under && !HIDDEN.has(s) && s._xs);
  if (!fx.length || !cands.length) return;
  const order = new Map(strokesNow().map((s, i) => [s, i]));
  for (const f of fx) {
    const kind = MATS[f.color].under, n = f.pts.length, st = Math.max(1, Math.floor(n / 40)), pts = [], at = order.get(f);
    for (let i = 0; i < n; i += st) pts.push([f._xs[i], f._ys[i], f._w[i] * 3]);
    const cov = cands.filter(c => c.sx != null && order.get(c.s) < at && pts.some(p => Math.hypot(c.sx - p[0], c.sy - p[1]) < p[2]));
    if (cov.length < 2) continue;
    cov.sort((a, b) => (a.ph ?? a.pos) - (b.ph ?? b.pos));
    const shape = (f.pt && f.pt.shape) || '', v = f.pt && f.pt.vary != null ? f.pt.vary / 100 : 0.5;
    if (kind === 'sort') {
      const k0 = Math.floor(cov.length * (1 - Math.max(v, 0.15))), hs = cov.slice(k0).map(c => c.h).sort((a, b) => a - b);
      if (shape === 'down' || shape === 'left' || shape === '') hs.reverse();
      for (let i = k0; i < cov.length; i++) cov[i].h = hs[i - k0];
    } else if (kind === 'mosh') {
      const run = 2 + Math.round(v * 4);
      for (let i = 0; i < cov.length; i++) cov[i].h = cov[i - i % run].h;
    } else {
      for (let i = 0, q = 0; i < cov.length; q++) {
        const hsh = hashFrac(f.id, q, 31), len = 2 + Math.floor(hashFrac(f.id, q, 32) * 3), what = hsh < 0.4 ? 0 : hsh < 0.75 ? 1 : 2;
        const slide = (hashFrac(f.id, q, 33) < 0.5 ? -1 : 1) * Math.max(1, Math.round(v * 4)) / steps, oct = hashFrac(f.id, q, 34) < 0.5 ? -1 : 1;
        for (let j = i; j < Math.min(i + len, cov.length); j++) { const c = cov[j]; if (what === 1) { if (c.ph != null) c.ph = mod(c.ph + slide, 1); } else if (what === 2) c.oct = (c.oct || 0) + oct; }
        i += len;
      }
    }
  }
}
// Which instrument plays a note (v36). It used to be the tool's instrument, so in a style with one tool only one of a
// map's instruments was ever heard, and a line and "its" part were easy to tell. Now each note goes to whichever of
// the map's four voices scores highest for it: on what its stroke is like (place, length, speed, bends, colour,
// size), on how high the note is, and on a slow wave along the pattern. So one stroke can feed several instruments,
// and any brush or colour can reach any of them. Seeded and fixed per map. Not in the legacy Classic world.
const GENTLE = new Set(['pad', 'glass', 'wave', 'wt', 'add']);
function assignVoices(lanes) {
  if (world().legacy || !MAP.voices) return;
  for (const lane of lanes) if (lane.role !== 'drums' && lane.role !== 'bass' && lane.role !== 'seq' && lane.role !== 'swell' && lane.role !== 'chord') for (const ev of lane.events) {
    const f = ev.s._f, tf = tubeFeed(ev.s);
    let best = 0, top = -1e9;
    for (let v = 0; v < MAP.voices.length; v++) {
      if (MAP.mute && MAP.mute.includes(MAP.voices[v])) continue;   // v51: a voice this map leaves out
      const W = MAP.vw[v];
      let sc = W[11] * 0.5 + W[9] * (ev.h - 0.5) * 2.4 + W[10] * 0.8 * Math.sin(TAU * (ev.ph * MAP.vk[v] + MAP.vph[v]));
      for (let i = 0; i < 7; i++) sc += W[i] * (f[i] - 0.4) * 0.9;
      if (tf && tf.voice) sc += MAP.tube.vb[v] * tf.voice * 1.4;
      if (sc > top) { top = sc; best = v; }
    }
    ev.inst = MAP.voices[best]; ev.vi = best;
  }
}
// Tubes (v46): what the brush's four knobs do to the notes of a stroke drawn with them. The map decides what each knob
// feeds (MAP.tube); the knob's distance from its middle is how much.
export function tubeFeed(s) {
  const p = s.pt;
  if (!p || p.shade == null || !MAP.tube || world().legacy) return null;
  if (s._tf && s._tf.n === MAP.n) return s._tf;
  const o = { n: MAP.n };
  // v50: three knobs. What the Color knob fed is handed to one of the three (MAP.tube.alt), so each map still reaches four things.
  [['shade', 0], ['gloss', 1], ['sheen', 3], [['shade', 'gloss', 'sheen'][MAP.tube.alt], 2]].forEach(([k, i]) => { const x = clamp(((p[k] ?? 50) - 50) / 50, -1, 1), to = MAP.tube.to[i]; o[to] = (o[to] || 0) + x * MAP.tube.amt[i]; });
  return s._tf = o;
}
export function arrange() {
  // Strokes hidden under newer ones are out of the music too
  const zoom = fs();   // Size: what you hear is read from the drawing as it appears
  const offView = s => !world().legacy && score.mode !== 'tiles' && !s.pts.some(p => Math.hypot(p[0], p[1]) * zoom <= 1.03);   // v53: zoomed wholly out of the circle: silent
  const S = strokesNow().filter(s => !HIDDEN.has(s) && !MATS[s.color].under && !offView(s)),   // effect strokes (Glitch) change the picture only
  n = S.length, kale = score.mode === 'kaleido', clocked = score.timing === 'clocked';
  let hmin = 1, hmax = 0;
  for (const s of S) for (let i = 0; i < s.pts.length; i += 3) { const h = rawH(s.pts[i][0], s.pts[i][1]); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); }
  const hspan = Math.max(hmax - hmin, 0.2);
  const relH = h => clamp(0.55 * h + 0.45 * (h - hmin) / hspan, 0, 1);
  let maxLen = 0.01;
  for (const s of S) maxLen = Math.max(maxLen, s._len);
  for (const s of S) {
    let hs = 0, c = 0;
    for (let i = 0; i < s.pts.length; i += 3) { hs += relH(rawH(s.pts[i][0], s.pts[i][1])); c++; }
    s._hm = hs / Math.max(c, 1);
    const hue = TAU * toneIdx(s) / HUE_STEPS;
    s._f = [s._hm, s._len / maxLen, Math.min(s._avgSp / 3, 1), Math.min(s._curv / 25, 1), Math.cos(hue), Math.sin(hue), Math.min(s._sz / 12, 1), s.tool === 'glow' ? 1 : 0, s.tool === 'beads' ? 1 : 0];
  }
  let len = 0, hsum = 0, h2 = 0, anim = 0, cc = 0, cs = 0, spd = 0;
  const ink = inkOf(S);
  for (const s of S) { len += s._len; hsum += s._hm; h2 += s._hm * s._hm; spd += s._f[2]; if (TOOL[s.tool].kind !== 'static') anim++; cc += s._f[4]; cs += s._f[5]; }
  const m = n ? hsum / n : 0.5, sd = n ? Math.sqrt(Math.max(h2 / n - m * m, 0)) : 0;
  const f = [Math.min(n / 14, 1), Math.min(len / 18, 1), m, Math.min(sd * 3, 1), patternAmount(), mirrored() ? 1 : 0, n ? anim / n : 0, n ? Math.hypot(cc, cs) / n : 0, n ? spd / n : 0];
  const g = MAP.W.map(row => row.reduce((a, w, i) => a + w * (f[i] - 0.4), 0));
  // v57: zoomed out, the drawing leaves part of the canvas empty: activity falls with it (zoom to the power 1.5, so
  // at half size about a third as much). Not in the legacy worlds.
  const zf = world().legacy || zoom >= 1 ? 1 : Math.max(0.1, Math.pow(zoom, 1.5)), hand = !world().legacy && !clocked;
  // v68: a pattern that holds still keeps its notes and drops the motion-shaped parts: the kit, the bass and the busy
  // synth thin as for a small drawing (lite at 0.4), no ratchets, rolls or preset rhythms, and line notes ring longer (P.still)
  const still = !world().legacy && ((score.mode === 'kaleido' && score.krot === false) || (score.mode === 'tiles' && !score.trot && score.tslide === false)), sf = still ? 0.4 : 1;
  const P = { wet: 0.24 + 0.34 * th(g[1]), bright: Math.pow(2, 1.1 * Math.tanh(g[2])), dens: (0.6 + 0.6 * th(g[0])) * MAP.density * busyDens(n, ink) * zf, swing: clocked ? MAP.swing * (MAP.ukg ? 0.8 + 0.2 * th(g[4]) : th(g[4])) : 0, ...(MAP.lslow && !world().legacy ? { ls: 0.3 + 0.7 * Math.pow(clamp(busy(n, ink), 0, 1), 2) } : {}),   /* v83 (962, MAP.lslow): the lines stay sparse until the canvas is quite full */ ...(world().legacy ? {} : { lite: sf * clamp((busy(n, ink) * zf - 0.08) / 0.4, 0, 1), ...(still ? { still: true } : {}), ...(MAP.dslow ? { dlite: sf * clamp((busy(n, ink) * zf - 0.08) / 0.85, 0, 1) } : {}) }) };
  // v57: where the drums feed the delay, the drawing sets how much (one aspect of the canvas and a direction, per map)
  if (!world().legacy && MAP.dfx && MAP.dfx.delay) { const h = hash32(MAP.n, 0x5e4d), x = clamp(f[[2, 1, 0, 8, 7][h % 5]], 0, 1); P.ddly = 0.3 + 1.4 * ((h >>> 8) & 1 ? x : 1 - x); }
  // v77 (MAP.dark): the drawing sets how much treble feeds the reverb and the delay: one aspect of the canvas per map and
  // a direction, stretched over the range ordinary drawings give; 0 dB (as it was) at one end, 16 dB down at the other
  if (!world().legacy && MAP.dark) { const h = hash32(MAP.n, 0x5e6b), k = [0, 1, 2, 3, 8][h % 5], R = CS_R[k], x = clamp((f[k] - R[0]) / (R[1] - R[0]), 0, 1); const top = MAP.dark === true ? 0 : MAP.dark; P.dark = top + (-16 - top) * ((h >>> 8) & 1 ? x : 1 - x); }   // v79: MAP.dark may be a figure: the brightest it gets, in dB (191)
  const amt = {};
  FX.forEach((e, i) => amt[e] = MAP.fx.includes(e) ? 0.2 + 0.7 * th(g[5 + i]) : 0);
  // v57 (maps 924, 280, MAP.cfx): things on the canvas bring in effects the map does not have, up to a modest amount
  if (MAP.cfx && !world().legacy) for (const [e, i, mx] of MAP.cfx) amt[e] = Math.max(amt[e], mx * clamp((f[i] - 0.25) / 0.6, 0, 1));
  setSnd(MAP.csnd && !world().legacy && n ? canvasSound([f[0], f[1], f[2], f[3], f[4], S.reduce((a, s) => a + s._f[3], 0) / n, S.reduce((a, s) => a + s._f[6], 0) / n, f[7], f[8]]) : null);   // v60: bends and brush size in place of Mirror and the share of moving strokes, which hardly ever change

  const statics = S.filter(s => TOOL[s.tool].kind === 'static');
  const recOf = s => n > 1 ? S.indexOf(s) / (n - 1) : 1;
  const lanes = [];
  let kept = 0, dropped = 0;
  const tonal = score.inst !== 'drums';
  let HC = null;   // v57, hand timing: the notes read from the strokes, before any are chosen, for the drums and the other parts to read too
  if (statics.length && (tonal || hand)) {
    let cands = [], period, base, origin, steps;
    if (score.mode !== 'free') {
      const KC = kale ? kCopies() : null, kStep = kale ? Math.max(1, Math.round(KC.length / 24)) : 1;
      const TG = kale ? null : tileGeo();
      for (const s of statics) {
        const rec = recOf(s);
        for (const q of sampleArc(s, 0.05)) {
          const a = Math.atan2(q.y, q.x), r0 = Math.hypot(q.x, q.y) * zoom, w = 0.45 + 0.55 * (1 - q.sn);
          if (kale) {
            // The pattern turns clockwise; every copy sounds as it passes the top. Smaller copies sit lower and quieter
            for (let k = 0; k < KC.length; k += kStep) {
              const cp = KC[k], h = relH(r0 * cp.s), wk = w * (0.35 + 0.65 * cp.s), ak = a + cp.a;
              cands.push({ sx: q.x, sy: q.y, ph: sPhase(ak), h, w: wk, s, rec, m: k > 0, pan: clamp(Math.cos(ak) * r0 * cp.s, -1, 1) * 0.6 });
              if (score.mirror) cands.push({ sx: q.x, sy: q.y, ph: sPhase(-a + cp.a), h: clamp(2 * s._hm - h, 0, 1), w: wk * 0.9, s, rec, m: true, pan: -clamp(Math.cos(ak) * r0 * cp.s, -1, 1) * 0.6 });
            }
          } else {
            // Tiles: each turned (and mirrored) copy sounds as it rises past the reading line; on hexagons the in-between row answers half a cycle later
            const { a: A, CH, rowH, hex } = TG;
            TG.mats.forEach((M, i) => {
              const x = (M[0] * q.x + M[2] * q.y) * zoom, y = (M[1] * q.x + M[3] * q.y) * zoom, hr = mod(x, A) / A, h = relH(hr);
              cands.push({ sx: q.x, sy: q.y, ph: mod(y, CH) / CH, h, w: w * (i ? 0.75 : 0.9), s, rec, m: i > 0, pan: (hr * 2 - 1) * 0.6 });
              if (hex) { const h2 = mod(x + A / 2, A) / A; cands.push({ sx: q.x, sy: q.y, ph: mod(y + rowH, CH) / CH, h: relH(h2), w: w * 0.65, s, rec, m: true, pan: (h2 * 2 - 1) * 0.6 }); }
            });
          }
        }
      }
      period = cycleBeats(); base = 'beat'; origin = 0; steps = cycleBars() * meter();
    } else {
      // Free mode: each mark is a phrase; marks take turns along a path from the newest
      const order = [], rest = statics.slice();
      let cur = rest.pop();
      while (cur) {
        order.push(cur);
        let bi = -1, bd = 1e9;
        rest.forEach((s, i) => { const d = Math.hypot(s._mx - cur._mx, s._my - cur._my); if (d < bd) { bd = d; bi = i; } });
        cur = bi >= 0 ? rest.splice(bi, 1)[0] : null;
      }
      let off = 0;
      for (const s of order) {
        const plen = clocked ? phraseBeats(s._dur * score.tempo / 60) : Math.max(s._dur, 0.5), rec = recOf(s);
        for (const i of animEventIdx(s)) {
          const pt = s.pts[i], sn = Math.min(s._sp[i] / 2.2, 1);
          const pos = pt[2] / s._dur * plen * 0.98, h = relH(rawH(pt[0], pt[1])), w = 0.45 + 0.55 * (1 - sn), pan = clamp(pt[0] * fs(), -1, 1) * 0.6;
          cands.push({ sx: pt[0], sy: pt[1], pos: off + pos, h, w, s, rec, m: false, pan, x: pt[0], y: pt[1] });
          // Mirrored: the reflection answers half a phrase later, a step away and from the other side
          if (score.fmirror) cands.push({ sx: pt[0], sy: pt[1], pos: off + mod(pos + plen / 2, plen), h, w: w * 0.6, s, rec, m: true, pan: -pan, shift: MAP.canonInt, x: -pt[0], y: pt[1] });
        }
        off += plen;
      }
      for (const c of cands) c.ph = c.pos / off;
      period = off; base = clocked ? 'beat' : 'sec';
      origin = clocked ? order[0].startBeat : order[0].start;
      steps = clocked ? Math.round(off * 4) : Math.max(8, Math.round(off * 8));
    }
    const bars = base === 'beat' ? period / bb() : period * score.tempo / (60 * bb());
    seenPass(cands); effectPass(cands, steps);
    if (hand) HC = { cands: cands.map(c => ({ ...c })), period, base, origin, steps, bars };
    const r = tonal ? select(cands, BUDGET.lines * (MAP.dcap && !world().legacy ? Math.min(P.dens, MAP.dcap) : P.dens) * (P.ls || 1) * bars * (MAP.thin && !world().legacy ? MAP.thin : 1), steps, true, clocked, P.swing, !world().legacy && clocked && base === 'beat' ? Math.round(origin * 4) & 1 : 0) : { keep: [], kw: 0, dw: 0 };
    kept += r.kw; dropped += r.dw;
    if (tonal) lanes.push({ role: 'lines', base, period, origin, events: r.keep, free: score.mode === 'free', ...(MAP.harm && !world().legacy ? { gateBeats: bb() * MAP.harm.bars * MAP.harm.steps.length } : {}) });
  }
  if (hand && !HC) {
    // only moving strokes (Glitch): the newest loop's own timing is the one the other parts read
    const s = S.filter(s => TOOL[s.tool].kind === 'anim').pop();
    if (s) { const slow = loopSlow(), period = s._dur * slow; HC = { period, base: 'sec', origin: s.start, steps: Math.max(8, Math.round(period * 8)), bars: period * score.tempo / (60 * bb()),
      cands: animEventIdx(s).map(i => { const pt = s.pts[i]; return { sx: pt[0], sy: pt[1], ph: pt[2] / s._dur, h: relH(rawH(pt[0], pt[1])), w: 0.4 + 0.5 * (1 - Math.min(s._sp[i] / 2.2, 1)), s, rec: 1, m: false, pan: 0 }; }) }; }
  }
  if (HC && !HC.cands.length) HC = null;
  THIN_MV = MAP.sthin && n && !world().legacy ? (() => { const sg = hash32(MAP.n, 0x5e54, n, ...S.slice(0, 8).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61))), a = acidMove(S, sg, hash32(MAP.n, 0x5e54)); return { a: { ...a, what: 0 }, t: { ...acidMove(S, sg, hash32(MAP.n, 0x5e54, 1)), what: 0, secs: a.secs, total: a.total } }; })() : null;
  if (score.inst !== 'tones' && n >= (tonal && !(MAP.early && !world().legacy) ? 2 : 1)) lanes.push(HC ? handDrums(HC, P, !tonal) : buildDrums(S, P, !tonal));
  // v74 (MAP.kit2: 407, 777): a second kit beside the first, on its own lane (not in hand timing, where every hit is the hand's)
  if (MAP.kit2 && !world().legacy && !HC && n && lanes.some(l => l.role === 'drums')) lanes.push(buildKit2(S, P));
  if (tonal && n && !world().legacy) {
    const dl = lanes.find(l => l.role === 'drums');
    if (MAP.bass) lanes.push(HC ? handBass(HC, S, P, dl, MAP.bass) : buildBass(S, P, dl));
    if (MAP.bass2) lanes.push({ ...(HC ? handBass(HC, S, P, dl, MAP.bass2) : buildBass(S, P, dl, MAP.bass2)), b2: true });
    if (MAP.seq) lanes.push(HC ? handSeq(HC, S, P) : buildSeq(S, P));
    if ((MAP.swell || (dl && dl.drops)) && dl) { const sw = buildSwells(S, P, dl); if (sw) lanes.push(sw); }
  }
  let prog = null;
  if (tonal && n && !world().legacy && MAP.chords) {
    const ch = buildChords(S, P, HC); prog = ch.prog; if (!MAP.chords.quiet) lanes.push(ch.lane);   // v63, quiet: the progression is not played as chords; the other parts still follow it
    for (const l of lanes) if (l.role === 'lines') l.gateBeats = ch.lane.period;   // the lines follow the chords, so they repeat when the progression does
  }
  const loops = S.filter(s => TOOL[s.tool].kind === 'anim');
  const trigLanes = [], movers = { sm: [] };
  const others = loops.slice(0, -1), slots = Math.max(1, MAP.maxLoops - 1), G = Math.max(1, Math.ceil(others.length / slots));
  const C = COPIES[score.copies];
  if (tonal) loops.forEach((s, j) => {
    // Each loop keeps its own length and its own start, so loops drift against each other instead of restarting
    // together. Clocked: both are rounded to the nearest 16th note (a quarter of a beat).
    const slow = world().legacy ? 1 : loopSlow();   // Rate: the loop's trip takes this many times longer
    s._Pb = Math.max(0.5, Math.round(s._dur * slow * score.tempo / 60 * 4) / 4);
    const period = clocked ? s._Pb : s._dur * slow, base = clocked ? 'beat' : 'sec', origin = clocked ? s.startBeat : s.start;
    const steps = clocked ? s._Pb * 4 : Math.max(8, Math.round(s._dur * slow * 8)), rec = recOf(s);
    const cands = animEventIdx(s).map(i => {
      const pt = s.pts[i], sn = Math.min(s._sp[i] / 2.2, 1);
      return { sx: pt[0], sy: pt[1], ph: pt[2] / s._dur, h: relH(rawH(pt[0], pt[1])), w: 0.4 + 0.5 * (1 - sn), s, rec, m: false, pan: clamp(pt[0] * zoom, -1, 1) * 0.6 };
    });
    seenPass(cands); effectPass(cands, steps);
    const r = select(cands, Math.max(3, 8 * (MAP.dcap && !world().legacy ? Math.min(P.dens, MAP.dcap) : P.dens) * (P.ls || 1) * (MAP.thin && !world().legacy ? MAP.thin : 1)), steps, true, clocked, P.swing);
    kept += r.kw; dropped += r.dw;
    if (kale && C > 1 && C <= 7 && score.spiral < 0.3) {
      // Canon: fainter echoes a fold later, transposed or mirrored
      const echoes = [];
      for (let k = 1; k <= Math.min(C - 1, 2); k++) for (const ev of r.keep)
        echoes.push({ ...ev, ph: mod(ev.ph + k / C, 1), h: score.mirror && k % 2 ? clamp(2 * s._hm - ev.h, 0, 1) : ev.h, shift: score.mirror && k % 2 ? 0 : MAP.canonInt * k, w: ev.w * Math.pow(0.45, k), pan: -ev.pan });
      r.keep.push(...echoes);
    }
    const isNewest = j === loops.length - 1;
    // v64, MAP.mov: what this moving stroke also does, by its own shape: nothing, trigger drums (every other note of
    // its loop, the drum by the note's height), bend the drums' sound, or bend the synths' (where its tip is, read in
    // movAt as the music plays)
    const job = moverJob(s);
    if (job === 'trig' && score.inst !== 'tones') trigLanes.push({ role: 'drums', trig: true, base, period, origin,
      events: r.keep.filter((c, i) => !c.shift && i % 2 === 0).map(c => { const piece = MAP.drumPerm[Math.min(3, Math.floor(c.h * 4))]; return { ph: c.ph, piece, w: [0.46, 0.43, 0.39, 0.4][piece] * 0.9, s, open: false }; }) });
    else if (job === 'sm') movers[job].push({ s, loop: true, base, period, origin });
    lanes.push({ role: 'loop', base, period, origin, events: r.keep, gate: isNewest || G === 1 ? null : bar => mod(Math.floor(bar / 2), G) === j % G, gateBeats: isNewest || G === 1 ? 0 : 2 * bb() * G });
  });
  // Index events so density can thin them in a repeatable pattern
  for (const l of trigLanes) if (l.events.length) lanes.push(l);
  for (const lane of lanes) { lane.events.sort((a, b) => a.ph - b.ph); lane.events.forEach((e, i) => e.idx = i); }
  assignVoices(lanes);
  // v77 (058, MAP.vcap): a ceiling on how often one voice plays, in notes a bar; the lightest notes go first
  if (MAP.vcap && !world().legacy) for (const lane of lanes) for (const inst in MAP.vcap) {
    const L = lane.events.filter(e => e.inst === inst), bars = lane.base === 'beat' ? lane.period / bb() : lane.period * score.tempo / 60 / 4, max = Math.max(1, Math.round(MAP.vcap[inst] * bars));
    if (L.length > max) { const out = new Set(L.slice().sort((a, b) => b.w - a.w || hashFrac(MAP.n, a.idx, 0x5e6e) - hashFrac(MAP.n, b.idx, 0x5e6e)).slice(max)); lane.events = lane.events.filter(e => !out.has(e)); lane.events.forEach((e, i) => e.idx = i); }
  }
  if (MAP.poly && !world().legacy) {
    // v57 (map 787): each of the four voices goes round on a cycle of its own length (the whole, three quarters, five
    // quarters, seven eighths of the pattern), so they drift against each other; and each plays one note at a time
    // (a note ends where that voice's next begins; MAP.mono in voice())
    for (let i = lanes.length - 1; i >= 0; i--) { const l = lanes[i]; if (l.role !== 'lines') continue;
      const parts = [0, 1, 2, 3].map(v => { const P2 = l.period * [1, 0.75, 1.25, 0.875][v], min = (l.base === 'beat' ? 0.24 : 0.24 * 60 / score.tempo) / P2;
        let ev = l.events.filter(e => (e.vi || 0) === v).map(e => ({ ...e, ph: mod(e.ph * l.period, P2) / P2 })).sort((a, b) => a.ph - b.ph);
        ev = ev.filter((e, k) => !k || e.ph - ev[k - 1].ph >= min);
        ev.forEach((e, k) => { e.idx = k; e.len = ev.length > 1 ? mod(ev[(k + 1) % ev.length].ph - e.ph, 1) || 1 : 1; });
        return ev.length ? { ...l, period: P2, events: ev } : null; }).filter(Boolean);
      lanes.splice(i, 1, ...parts); }
  }
  if (MAP.lean && !world().legacy) {
    // v48: lean acid maps drop the notes that fell to a gentle voice, and a pad-like chord part
    for (let i = lanes.length - 1; i >= 0; i--) { const l = lanes[i];
      if (l.role === 'chord') { if (MAP.chords.style === 'pad' || GENTLE.has(MAP.chords.inst)) lanes.splice(i, 1); continue; }
      if (l.events.some(e => GENTLE.has(e.inst))) { l.events = l.events.filter(e => !GENTLE.has(e.inst)); l.events.forEach((e, k) => e.idx = k); } }
  }
  const lcm = (a, b) => { if (!a) return b; let x = a, y = b; while (y > 1e-6) [x, y] = [y, x % y]; return a * b / x; };
  const addGate = (l, fn, beats) => { const g0 = l.gate; l.gate = g0 ? bar => fn(bar) && g0(bar) : fn; l.gateBeats = lcm(l.gateBeats || 0, beats); };
  if (MAP.solo && !world().legacy && lanes.some(l => l.role === 'bass')) {
    // v54 (map 922; v55: 007 and 429 too, with turns of 8 or 16 bars): the acid line plays alone and the other
    // synths play together, in turns. The drawing sets the turns: the more of it sits low, the more of the eight
    // turns are the acid's (2 to 6), the stroke count sets their length, and the strokes' own shapes set the order.
    // Drums play throughout.
    const lowN = S.filter(s => s._hm < 0.5).length, k = clamp(Math.round(2 + 4 * lowN / n), 2, 6), slot = MAP.solo.slots[n % 2], sg = sigOf(S.slice(-3), 0x51), rot = sg % 8;
    const acid = bar => euclid(k, 8, mod(Math.floor(bar / slot), 8), rot);
    if (MAP.bass.kind === 'acid') for (const l of lanes) if (l.role !== 'drums' && !l.b2) {   /* v58: a second bass (761's sub) plays throughout */ const bass = l.role === 'bass'; addGate(l, bar => acid(bar) === bass, 8 * bb() * slot); }
    // v57: in a map with no acid line the voices split into two groups that take the turns; the bass plays throughout
    if (MAP.bass.kind !== 'acid') for (let i = lanes.length - 1; i >= 0; i--) { const l = lanes[i];
      if (l.role === 'seq' || l.role === 'loop') { addGate(l, bar => acid(bar), 8 * bb() * slot); continue; }
      if (l.role !== 'lines') continue;
      const parts = [0, 1].map(w => { const p = { ...l, events: l.events.filter(e => (e.vi || 0) % 2 === w).map(e => ({ ...e })) }; p.events.forEach((e, k) => e.idx = k); addGate(p, bar => acid(bar) === !w, 8 * bb() * slot); return p; });
      lanes.splice(i, 1, ...parts.filter(p => p.events.length)); }
  }
  if (MAP.phr && !world().legacy) {
    // v55 (maps 376, 950): busy lines come in phrases that answer each other, with a space now and then. Where
    // there is a busy synth it calls and the lines answer; where there is none the line voices split into two groups
    // that take turns. A phrase is one or two bars (the stroke count).
    // v56: there is always a space, and the drawing sets how often and how long: with little line a space comes
    // every third phrase, with a lot every eighth; where it comes every sixth or eighth, the newest strokes' shapes
    // may make it two phrases long.
    const u = n % 2 ? 1 : 2, sg = sigOf(S.slice(-3), 0x52), RP = [3, 4, 6, 8][clamp(Math.floor(len / 3), 0, 3)], gp = RP >= 6 && sg % 2 ? 2 : 1, unit = bar => mod(Math.floor(bar / u), RP);
    const turn = who => bar => { const q = unit(bar); return q < RP - gp && q % 2 === who; }, PB = bb() * u * RP;
    if (lanes.some(l => l.role === 'seq')) { for (const l of lanes) if (l.role === 'seq') addGate(l, turn(0), PB); else if (l.role === 'lines' || l.role === 'loop') addGate(l, turn(1), PB); }
    else for (let i = lanes.length - 1; i >= 0; i--) { const l = lanes[i]; if (l.role !== 'lines') continue;
      const parts = [0, 1].map(w => { const p = { ...l, events: l.events.filter(e => (e.vi || 0) % 2 === w).map(e => ({ ...e })) }; p.events.forEach((e, k) => e.idx = k); addGate(p, turn(w), PB); return p; });
      lanes.splice(i, 1, ...parts.filter(p => p.events.length)); }
  }
  if (MAP.spaces && !world().legacy) {
    // v57 (map 744 and maps like it: line voices only, no bass, busy synth or chords): in one or two of every four
    // 8-bar sections the synths leave space in their phrases (every second bar, or two bars in four). The newest
    // strokes' shapes pick how many sections, which ones and how wide the spaces are.
    const sg = sigOf(S.slice(-3), 0x53), k = 1 + sg % 2, rot = (sg >>> 1) % 4, wide = (sg >>> 3) % 2;
    const fn = bar => !euclid(k, 4, mod(Math.floor(bar / 8), 4), rot) || (wide ? mod(bar, 4) < 2 : mod(bar, 2) === 0);
    for (const l of lanes) if (l.role === 'lines' || l.role === 'loop' || (MAP.synco && l.role === 'seq')) addGate(l, fn, 32 * bb());
  }
  const drones = tonal ? S.filter(s => s.tool === 'ripple').slice(-3) : [];
  // v64: a Ripple stroke may bend the drums' or the synths' sound too, on the wave it sways with
  if (!world().legacy && MAP.mov) for (const s of S) if (s.tool === 'ripple') { const job = moverJob(s); if (job === 'sm') movers[job].push({ s, loop: false }); }
  const overflow = dropped / Math.max(kept + dropped, 1e-6);
  const targets = world().legacy ? MAP.targets : MAP.targets.filter(t => t !== 'drum.cut');   // v42: no filter sweep on the drums (owner's request)
  const nSlots = clamp(n - MAP.modStart, 0, targets.length);
  const mods = [];
  for (let k = 0; k < nSlots; k++) {
    const s = S[n - 1 - k];
    mods.push({ target: targets[k], rateBars: [8, 4, 2, 1, 0.5][Math.min(4, Math.floor(s._f[2] * 5))], depth: clamp((0.3 + 0.7 * s._f[1]) * MAP.modMul * (1 + overflow), 0, 1.4) });
  }
  // v78: the drawing as one number, read by drumTone when a section begins. An emptied canvas forgets the held sounds.
  const dsig = world().legacy ? 0 : hash32(n, 0x5e6f, ...S.slice(-10).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61) + Math.round(s._f[2] * 9) * 7));
  if (!n) dropDrumTones();
  return { P, amt, dsig, lanes, drones, mods, overflow, ...(prog ? { prog } : {}), ...(movers.sm.length ? { movers } : {}) };
}

// v52: how busy the canvas is sets how dense the music is, directly (before, only through the map's hidden mix of
// features, so in many maps a full canvas was no busier than one line). Strokes, how much line, how much pattern:
// one short line gives about 0.6 of the map's density, a full canvas about 1.3. The Density knob then thins whatever
// this gives (scheduler.js); it never enters here. Not in the legacy worlds.
// v56: the low end goes lower (0.4, was 0.55), and P.lite (0 for a dot or two, 1 once the canvas is about half
// busy) holds back everything that used to play in full whatever was drawn: the drums' floor of hits, busy hi-hats,
// ratchets, rolls, ghost notes, preset kick and snare patterns, and the note counts of the acid line and busy synth.
// v76: how much ink is in view, not how many strokes. The count was nearly half of this, and erasing raises the count
// (every piece the eraser leaves is a stroke), so a canvas erased down to scraps stayed "full". Now: each stroke's
// length plus its width, weighted a little by brush size (inkOf), full at about nine default-brush radii of line; the
// count only tells one or two marks from a few. A legacy world never reads this.
const busy = (n, ink) => clamp(0.1 * Math.min(n / 3, 1) + 0.75 * Math.min(ink / 9, 1) + 0.15 * patternAmount(), 0, 1);
const inkOf = S => S.reduce((a, s) => a + (s._len + 2 * LINE * s._sz) * Math.sqrt(clamp(s._sz / 7, 0.25, 3)), 0);
const busyDens = (n, ink) => world().legacy ? 1 : 0.4 + 0.9 * busy(n, ink);
// v74, time signatures. Rhythms are written as two bars of sixteen steps; a map in another time signature keeps them and
// loses the end of each bar (7/8: the last two steps; 3/4: the last four). lens: the events carry a length as a share
// of the pattern (bass, busy synth).
// v75: a longer bar (5/4) is not filled by playing its first steps again: its extra beat is a variation on the bar. A
// stretch from elsewhere in the same bar is moved there (which stretch: per map and per bar, never the bar's start,
// and not the same one in both bars; moved by an even number of steps, so swung notes stay swung), a quarter of
// its off-beat steps rest, and in half the bars its two halves trade places. Every part of a map uses the same
// choices, so kick, snare, bass and busy synth still fit each other there.
const XOFF = [4, 8, 12, 6, 10, 2];
const stepsTo = (st, M) => {
  const bar = st >> 4, s = st & 15, o = []; if (s < M) o.push(bar * M + s);
  const e = M - 16;
  if (e > 0) {
    const h0 = hash32(MAP.n, 0, 0x5e6a) % 6, off = XOFF[(h0 + (bar ? 1 + hash32(MAP.n, 1, 0x5e6a) % 5 : 0)) % 6], d = mod(s - off, 16);
    if (d < e && !(d % 4 && hashFrac(MAP.n, bar, d, 0x5e6a) < 0.25)) { const half = e >> 1, flip = !(half % 2) && hashFrac(MAP.n, bar, 99, 0x5e6a) < 0.5; o.push(bar * M + 16 + (flip ? (d + half) % e : d)); }
  }
  return o; };
function refit(ev, lens) {
  const M = meter();
  if (M === 16) return ev;
  const out = [];
  for (const e of ev) { const pos = e.ph * 32, st = Math.floor(pos + 1e-6), fr = pos - st; for (const q of stepsTo(st, M)) out.push({ ...e, ph: (q + fr) / (2 * M), ...(lens && e.len != null ? { len: e.len * 16 / M } : {}) }); }
  return out.sort((a, b) => a.ph - b.ph);
}
export function buildDrums(list, P0, solo) {
  const P = MAP.dDens || P0.dlite != null ? { ...P0, dens: P0.dens * (MAP.dDens || 1) * (P0.dlite != null ? 0.45 + 0.55 * P0.dlite : 1) } : P0, DN = MAP.dn ?? MAP.n;   // v51: drums borrowed from another map keep that map's patterns
  // Alongside tones: soft and sparse. On their own: fuller, but still shaped by the whole drawing
  const pcs = solo ? [{ k: 2, rot: 0, v: 0.6 }, { k: 1, rot: 4, v: 0.5 }, { k: 4, rot: 2, v: 0.42 }, { k: 0, rot: 0, v: 0.45 }]
    : [{ k: 1, rot: 0, v: 0.42 }, { k: 0, rot: 4, v: 0.36 }, { k: 2, rot: 2, v: 0.3 }, { k: 0, rot: 0, v: 0.34 }];
  const best = [0, 0, 0, 0], cnt = [0, 0, 0, 0], legacy = world().legacy, T = 2 * meter(), LT = legacy ? 1 : P0.dlite ?? P0.lite ?? 1;   // v61, MAP.dslow (364, 633): the kit takes about twice as much drawing to fill out
  // v56, hand timing (Loop timing: free): no preset rhythms. Every count and starting point comes from the strokes, as
  // in the early versions: no breakbeats, 3/16 patterns, forced busy hats, ratchets, rolls, ghost pulses or hat presets.
  const hand = !legacy && score.timing !== 'clocked';
  if (!legacy) (solo ? [0.62, 0.54, 0.48, 0.5] : [0.46, 0.43, 0.39, 0.4]).forEach((v, i) => pcs[i].v = v);   // v74: one level per drum (about the middle of what drawings used to give)
  for (const s of list) {
    const band = Math.min(3, Math.floor(s._hm * 4)), pi = MAP.drumPerm[band], pc = pcs[pi];
    pc.k += Math.round(Math.min(s._len, 2) * MAP.drumK[pi] * (solo ? 1 : 0.5)); cnt[pi]++;
    const ph = strokePhase(s);
    if (s._len > best[pi]) { best[pi] = s._len; pc.rot = (Math.round(ph * 16) + (pi === 1 ? 4 : 0)) % 16; }
    if (legacy) pc.v = Math.max(pc.v, (solo ? 0.45 : 0.3) + 0.2 * (1 - s._f[2]));   // v74: outside the legacy worlds the drawing no longer sets how loud a drum is (it was the speed of the hand: up to 1.5 dB on the kick, 3 on the snare, 4.4 on the hats)
  }
  let cvn = 0;
  if (legacy) {
    (solo ? [5, 4, 10, 6] : [3, 2, 5, 3]).forEach((c, i) => pcs[i].k = Math.min(pcs[i].k, c));
    const budget = solo ? Math.max(6, 16 * P.dens) : Math.max(3, 8 * P.dens);
    let tot = pcs.reduce((a, p) => a + p.k, 0);
    while (tot > budget) { const i = pcs[2].k > 2 ? 2 : pcs[3].k > 0 ? 3 : pcs[2].k > 0 ? 2 : 1; if (pcs[i].k <= 0) break; pcs[i].k--; tot--; }
  } else {
    // v42. Two things kept the drums the same whatever was drawn: the allowance of hits was small and hi-hats were
    // the first to go (many maps ended with none), and maps with a fixed kick and snare (breakbeats, the 3/16
    // patterns) read nothing from the drawing. Now: a bigger allowance, hats keep a floor, and the pattern settings
    // count (how much pattern there is, Mirror, Zoom, Rotate): they add hats and percussion and move where they
    // fall, and, with the number of strokes in the kick's and snare's bands, pick which of the fixed patterns plays.
    const pa = patternAmount(), zz = Math.round((clamp(+score.fscale || 50, 0, 100) - 50) / 12.5), mir = mirrored(), turn = score.mode === 'free' && score.frot;
    pcs[2].k += 1 + Math.round(pa * 3); pcs[2].rot = mod(pcs[2].rot + zz, 16);
    pcs[3].rot = mod(pcs[3].rot + 2 * zz + (mir ? 8 : 0), 16); if (mir) pcs[3].k++; if (turn) pcs[3].k++;
    cvn = (Math.abs(zz) >> 1) + Math.round(pa * 3) + (mir ? 1 : 0) + (turn ? 2 : 0);
    if (LT >= 0.5 || MAP.bb) pcs[1].k = Math.max(pcs[1].k, 1);   // v68: once the canvas is half busy there is always a snare (it used to need a stroke in its own band: map 932)
    (solo ? [5, 4, 12, 6] : [4, 3, 8, 4]).forEach((c, i) => pcs[i].k = Math.min(pcs[i].k, Math.max(1, Math.round(c * (0.35 + 0.65 * LT)))));
    const budget = Math.max((solo ? 8 : 6) * (0.4 + 0.6 * LT), (solo ? 18 : 12) * P.dens), floor = [1, Math.min(pcs[1].k, 1), Math.min(pcs[2].k, LT < 0.5 ? 1 : 3), 0];
    let tot = pcs.reduce((a, p) => a + p.k, 0);
    if (MAP.kickK) { pcs[0].k = Math.max(pcs[0].k, MAP.kickK); floor[0] = MAP.kickK; }   // v52 (map 378): a kick rhythm whatever is drawn
    if (MAP.percK) { const k = Math.round(MAP.percK * (0.35 + 0.65 * LT)); tot += Math.max(0, k - pcs[3].k); pcs[3].k = Math.max(pcs[3].k, k); floor[3] = k; }   // v71 (map 931): a floor of percussion hits a bar, fewer on a small drawing
    for (let g = 0; tot > budget && g < 64; g++) { const i = [3, 2, 0, 3, 2, 1][g % 6]; if (pcs[i].k > floor[i]) { pcs[i].k--; tot--; } else if (pcs.every((p, j) => p.k <= floor[j])) break; }
  }
  // v35, per map (MAP.dx; not in the legacy Classic world, which must keep matching v18):
  //   busier hi-hats (8 to 16 a bar), some with ratchets (a hit split into 2 or 3 quick ones)
  //   kicks and snares on a 3/16 pulse (fixed step patterns instead of the even spread)
  //   a snare roll into the turn of the pattern, each hit louder than the last
  const X = legacy || hand ? {} : { ...(MAP.dx || {}) };
  if (LT < 1) { if (X.hatK) X.hatK = Math.round(2 + (X.hatK - 2) * LT); if (LT < 0.6 && !MAP.dr.micro) X.ratchet = 0; if (LT < 0.5) X.roll = 0; if (LT < 0.4) X.kick316 = X.snare316 = null; }
  if (X.kick316) { X.kick316 = K316[(K316.indexOf(MAP.dx.kick316) + cnt[0] + cvn) % K316.length]; X.snare316 = S316[(S316.indexOf(MAP.dx.snare316) + cnt[1] + cvn) % S316.length]; }
  if (X.hatK) pcs[2].k = Math.max(pcs[2].k, solo ? X.hatK : Math.min(X.hatK, 12));
  if (X.kick316) { pcs[0].k = Math.max(pcs[0].k, 1); pcs[1].k = Math.max(pcs[1].k, 1); }
  // v55, MAP.hx (a few maps): more from the hi-hats. k16: sixteenths all the way through when the drawing asks for
  // it (four strokes or more, or a lot of pattern); dcMod: each hat's length rises and falls along a wave whose length
  // the drawing picks; vary: the hats take one of seven rhythms, picked by the drawing for each section (dense: only
  // once the music is that dense, and then at least kMin hats a bar)
  const HX = legacy || hand ? null : MAP.hx, hxOn = HX && (!HX.dense || P0.dens >= HX.dense);
  if (HX && HX.k16 && (list.length >= 4 || patternAmount() > 0.35)) pcs[2].k = 16;
  if (HX && HX.six) pcs[2].k = Math.max(pcs[2].k, Math.round(4 + 12 * LT));   // v67: mostly sixteenths, thinning only for a small drawing
  if (hxOn && HX.kMin) pcs[2].k = Math.max(pcs[2].k, HX.kMin);
  const HAT_R = [null, st => st % 2 === 0 || st === 15, st => st % 4 >= 2, (st, rot) => mod(st - rot, 3) === 0, st => st % 4 !== 1, (st, rot, sg) => hashFrac(sg, st, 0x92) < 0.8, st => [0, 2, 3, 6, 8, 10, 11, 14].includes(st)];
  // v59 (maps 560, 496: hx.more): more hat rhythms to pick from
  const HAT_R2 = [...HAT_R, st => st % 2 === 1, st => st % 4 === 2, st => st % 4 === 0 || st % 4 === 3, st => st % 8 < 3 || st % 8 === 5, st => [0, 3, 6, 8, 11, 14].includes(st), st => st % 6 < 4, st => ![3, 5, 9, 11, 15].includes(st), (st, rot) => mod(st - rot, 5) === 0 || st % 4 === 2];
  // v67 (hx.six: 443, 828, 587, 236, 237): hat rhythms that are mostly sixteenths; the drawing picks one per section
  const HAT_S = [() => true, st => st % 4 !== 1, st => st % 4 !== 3, (st, rot, sg) => hashFrac(sg, st, 0x92) < 0.82, st => ![3, 5, 9, 11, 15].includes(st), st => st % 8 !== 6, (st, rot) => mod(st - rot, 5) !== 0, st => st % 8 !== 1 && st !== 14, (st, rot) => mod(st - rot, 7) !== 3, st => st % 8 < 5 || st === 14, st => st % 2 === 0 || st % 8 > 4, (st, rot, sg) => st % 2 === 0 || hashFrac(sg, st, 0x93) < 0.55, st => ![4, 12].includes(st), (st, rot) => mod(st - rot, 6) < 4].slice(0, HX && HX.wide ? 14 : 8);   // v83 (174, hx.wide): six more
  // v53, tre maps: kick and snare always on a 3/16 pattern (in place of a breakbeat or the even spread), hats accented on the pulse
  const TRE = legacy || hand || LT < 0.4 ? 0 : MAP.tre;
  if (TRE && !X.kick316) { const h = hash32(DN, 0x5e49, 7); X.kick316 = K316[(h + cnt[0] + cvn) % K316.length]; X.snare316 = S316[((h >>> 8) + cnt[1] + cvn) % S316.length]; pcs[0].k = Math.max(pcs[0].k, 1); pcs[1].k = Math.max(pcs[1].k, 1); }
  const SN = legacy || hand || LT < 0.5 ? null : MAP.snare, UG = !legacy && !hand && MAP.ukg && LT >= 0.25, gi = UG ? hash32(DN, 0x5e75) + cnt[0] + cnt[1] + cvn : 0, BR0 = UG ? GARAGE[gi % GARAGE.length] : !TRE && SN && SN.brk ? BREAKS[(SN.bi + cnt[0] + cnt[1] + cvn) % BREAKS.length] : null;
  if (BR0) { pcs[0].k = Math.max(pcs[0].k, 1); pcs[1].k = Math.max(pcs[1].k, 1); }
  if (UG) { pcs[2].k = Math.max(pcs[2].k, 4); if (LT >= 0.5) pcs[3].k = Math.max(pcs[3].k, 1); }   // v84 (MAP.ukg): offbeat hats always, skipping percussion from a half-busy canvas up
  // v84 (MAP.ukg): garage hats: the offbeat eighths, the open ones among them, with shuffled sixteenths skipping between
  const HAT_G = [[2, 3, 6, 10, 11, 14], [0, 2, 3, 6, 7, 10, 14, 15], [2, 6, 7, 9, 10, 14], [0, 2, 5, 6, 8, 10, 13, 14], [2, 3, 6, 9, 10, 13, 14, 15]].map(b => [...b, ...b.map(x => (x % 4 === 2 ? x : (x + 4) % 16) + 16)]);
  // One two-bar pattern from a set of pieces. salt: which section it is for (ghost notes differ between sections).
  // v43: the drawing also sets each drum's tone for a section (tuning and length: tw, read by drumHit) and how
  // surely the lighter hits sound (pr: off-beat hats, percussion and ghosts roll a seeded die each time round)
  const tsig = legacy ? 0 : hash32(DN, 0x7d, list.length, ...list.slice(0, 10).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61) + Math.round(s._f[2] * 9) * 7));
  const TW = () => legacy ? null : [0, 1, 2, 3].map(pc => ({ pc }));   // v78: a hit only says which drum it is; drumTone (scheduler.js) gives the sound its section settled on
  const PR = salt => legacy ? null : [1, 1, 0.72 + 0.28 * hashFrac(tsig, salt, 3), 0.6 + 0.4 * hashFrac(tsig, salt, 4), 0.65 + 0.35 * hashFrac(tsig, salt, 5)];
  // v56 (map 429, hx.ratSec): stretches without ratchets: off for half of every 16 or 32 bars, the drawing picks which half
  const ratOut = HX && HX.ratSec ? (() => { const m = hashFrac(tsig, 0x95) < 0.5 ? 8 : 16, a = Math.floor(hashFrac(tsig, 0x96) * 2) * (m / 2); return [m, a, a + m / 2]; })() : null;
  const BBon = salt => !legacy && !hand && !!MAP.bb && (MAP.bb === true || !salt || hashFrac(tsig, salt, 0x99) < 0.5);   // v77 (841, bb: 'most'): always in section A, in half of all drawings in section B too   // v68 (759: true): the snare is always on beats 2 and 4
  const KSX = !legacy;   // v64: in every map (v63: 828 only)
  const pattern = (pcs, salt) => {
    const BR = UG ? GARAGE[(gi + 2 * salt) % GARAGE.length] : BR0;   // v84 (MAP.ukg): section B takes another of the two-step beats
    const BB = BBon(salt), ev = [], mainS = [], tw = TW(), pr = PR(salt), kst = new Map();
    const HR = hxOn && HX.more ? HAT_R2 : HAT_R, hatR = HX && HX.six && LT >= 0.6 ? HAT_S[Math.floor(hashFrac(tsig, salt, 0x91) * HAT_S.length)] : hxOn && HX.vary ? HR[Math.floor(hashFrac(tsig, salt, 0x91) * HR.length)] : null, dcDep = HX && HX.dcMod ? (HX.deep ? 1 : 0.5) : 0;   // v68: how far each hat's length may jump (sample and hold: a new value on every hit, rolled in the scheduler), the depth settled per section: drumTone; 1 = always full)
    for (let bar = 0; bar < 2; bar++) pcs.forEach((p, i) => {
      const k = p.k + (bar === 1 && i === 3 && p.k > 0 ? 1 : 0);
      if (!k) return;
      const g2 = UG && i > 1 ? (i === 2 ? HAT_G[Math.floor(hashFrac(tsig, salt, 0x91) * HAT_G.length)].filter(x => LT >= 0.5 || x % 4 === 2) : BR.p) : null, fixed = BB && i === 1 ? [4, 12] : X.kick316 && i < 2 ? (i ? X.snare316 : X.kick316) : null, brk = BR && i < 2 && !(BB && i === 1) ? (i ? BR.s : BR.k) : null;
      for (let st = 0; st < 16; st++) if (g2 ? g2.includes(bar * 16 + st) : brk ? brk.includes(bar * 16 + st) : fixed ? fixed.includes(st) : i === 2 && hatR ? hatR(st, p.rot, tsig + salt) : euclid(k, 16, st, p.rot)) {
        let ph = (bar * 16 + st) / 32;
        if (P.swing && st % 2) ph += P.swing * 0.5 / 32;
        const busy = i === 2 && X.hatK, w = p.v * (UG && i === 2 ? (st % 4 === 2 ? 1 : st % 4 === 0 ? 0.62 : 0.5) : UG ? (i === 3 && st % 2 ? 0.7 : 1) : TRE && i === 2 ? ((st + TRE) % 3 === 0 ? 1.05 : 0.66) : st % 4 === 0 ? 1 : 0.78) * (busy && st % 2 ? 0.55 + 0.4 * hashFrac(DN, st, 67) : 1);
        const twi = tw && tw[i], dcr = i === 2 && dcDep ? { dcr: dcDep } : {};
        if (KSX && i === 0) kst.set(ev.length, bar * 16 + st);
        ev.push({ ph, piece: i, w, s: list[0], open: UG && i === 2 ? st % 4 === 2 && hashFrac(DN, bar, st, 0x5e75) < 0.6 : i === 2 && (!(HX && HX.dcMod) || HX.open) && hashFrac(DN, bar, st) < (HX && HX.open ? Math.max(HX.open, MAP.dr.hat.openProb) : MAP.dr.hat.openProb),   /* v74 (173, hx.open): open hats with the jumping lengths, and more of them */ ...(tw ? { tw: twi, pr: (i === 2 && st % 2) || i === 3 ? pr[i] : undefined } : {}), ...dcr });
        if (i === 1) mainS.push(bar * 16 + st);
        // Ratchet: now and then a hat is followed at once by one or two quieter ones inside the same sixteenth
        // v89 (dx.rat, ten maps): more kinds of ratchet. 'rise': four hits growing louder. 'accel': four hits closing
        // up (speeding up). 'pitch': four hits, each tuned three semitones on from the last, up or down (seeded per
        // hit: ev.rt, read in the scheduler). 'four', 'six': the sixteenth split evenly in four or six, shorter hits (ev.rd)
        if (busy && X.ratchet && hashFrac(DN, bar, st, 61) < X.ratchetP) {
          const RS = legacy ? null : X.rat, more = ratOut ? { out: [ratOut] } : {};
          if (!RS) for (let q = 1; q < X.ratchet; q++) ev.push({ ph: ph + q / X.ratchet / 32, piece: 2, w: w * (1 - 0.3 * q), s: list[0], open: false, tw: tw && tw[2], ...dcr, ...more });
          else {
            const N = RS === 'six' ? 6 : 4, dir = hashFrac(DN, bar, st, 0x5c) < 0.5 ? 1 : -1, first = ev[ev.length - 1];
            const at = q => RS === 'accel' ? [0, 0.4, 0.7, 0.9][q] : q / N, lv = q => RS === 'rise' ? 0.4 + 0.2 * q : RS === 'six' ? (q % 2 ? 0.55 : 0.8) : RS === 'four' ? 0.9 - 0.12 * q : 0.95 - 0.1 * q;
            const rd = RS === 'six' ? 0.4 : RS === 'four' ? 0.55 : 0.7;
            first.open = false; first.rd = rd; if (RS === 'rise') first.w = w * 0.4;
            for (let q = 1; q < N; q++) ev.push({ ph: ph + at(q) / 32, piece: 2, w: w * lv(q), s: list[0], open: false, tw: tw && tw[2], rd, ...(RS === 'pitch' ? { rt: Math.pow(2, dir * q / 4) } : {}), ...more });
          }
        }
      }
    });
    // v89 (hx.sec: 043, 783): busy hats that come in for some sections: sixteenths in one of the hat rhythms (the
    // drawing picks which), present for half of every 8 or 16 bars (the drawing picks the length and which half)
    if (HX && HX.sec && !legacy && !hand && LT >= 0.35) {
      const hs = HAT_S[Math.floor(hashFrac(tsig, salt, 0x9a) * HAT_S.length)], m = hashFrac(tsig, 0x9b) < 0.5 ? 4 : 8, a = Math.floor(hashFrac(tsig, 0x9c) * 2) * (m / 2), rot = Math.floor(hashFrac(tsig, salt, 0x9d) * 8);
      const had = new Set(ev.filter(e => e.piece === 2).map(e => Math.floor(e.ph * 32 + 1e-6)));
      for (let q = 0; q < 32; q++) { const st = q % 16; if (had.has(q) || !hs(st, rot, tsig + salt)) continue;
        ev.push({ ph: (q + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / 32, piece: 2, w: (pcs[2].v || 0.39) * (st % 4 === 0 ? 1 : st % 2 ? 0.5 + 0.3 * hashFrac(DN, st, 67) : 0.78), s: list[0], open: false, tw: tw && tw[2], out: [[m, a, a + m / 2]] }); }
    }
    // v41, snare syncopation (MAP.snare): quiet ghost notes around the main snares
    if (SN && mainS.length) {
      const gw = Math.max(0.1, pcs[1].v * 0.3), ghosts = new Set();
      // a ghost one sixteenth before or after a snare on beat 2 or 4
      if (SN.adj) for (const st of mainS) if (st % 8 === 4 && hashFrac(DN, st, salt, 71) < 0.8) ghosts.add(st + (SN.adj === 2 ? ((st >> 4) + salt) % 2 ? 1 : -1 : SN.adj));
      // ghosts on a three-sixteenth pulse running across both bars
      if (SN.g316) for (let st = SN.g316 - 1 + salt % 3; st < 32; st += 3) if (hashFrac(DN, st, salt, 73) < SN.gp) ghosts.add(st);
      if (SN.few) {   // v79 (041): two or three a round, off the beat, away from the main snares
        const at = [7, 10, 14, 17, 23, 26, 30].filter(st => !mainS.includes(st) && !new Set(kst.values()).has(st)).sort((a, b) => hashFrac(DN, a, salt, 78) - hashFrac(DN, b, salt, 78)).slice(0, SN.few); at.forEach(st => ghosts.add(st));
      } else if (BR) for (const st of BR.g) if (hashFrac(DN, st, salt, 75) < 0.85) ghosts.add(st);
      const kickAt = new Set(kst.values());
      for (const st of ghosts) if (st >= 0 && st < 32 && !mainS.includes(st) && !(KSX && kickAt.has(st))) ev.push({ ph: (st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / 32, piece: 1, w: gw * (0.8 + 0.4 * hashFrac(DN, st, 77)), s: list[0], open: false, tw: tw && { pc: 1, ghost: true }, pr: pr ? pr[4] : undefined });
    }
    // v68: no four on the floor. A bar with a kick on every beat and nothing else becomes one of four syncopated bars
    // (the drawing picks); a busier bar loses its kick on beat 2 or 4.
    if (!legacy) for (let bar = 0; bar < 2; bar++) {
      const ks = [...kst].filter(([, st]) => st >> 4 === bar);
      // v86: also when the four sit one, two or three sixteenths off the beat (788: a kick on every swung off-beat)
      const r4 = [0, 1, 2, 3].find(r => [0, 4, 8, 12].every(b => ks.some(([, st]) => st % 16 === b + r)));
      if (r4 == null) continue;
      const put = (j, st) => { kst.set(j, bar * 16 + st); ev[j].ph = (bar * 16 + st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / 32; };
      if (ks.length === 4) { const to = [[0, 3, 6, 11], [0, 3, 8, 10], [0, 6, 10, 13], [0, 5, 8, 14]][Math.floor(hashFrac(tsig, salt, bar, 0x98) * 4)]; ks.sort((p, q) => p[1] - q[1]).forEach(([j], q) => put(j, to[q])); }
      else { const b = r4 + (hashFrac(tsig, salt, bar, 0x98) < 0.5 ? 4 : 12), j = ks.find(([, st]) => st % 16 === b)[0]; ev[j].drop = true; kst.delete(j); }
    }
    // v63 (map 828, MAP.ksx): kick and snare never land on the same sixteenth: the kick gives way to a main snare (a ghost snare gives way to the kick, above)
    if (KSX && kst.size) return refit(ev.filter((e, j) => !e.drop && !(kst.has(j) && mainS.includes(kst.get(j)))));
    return refit(ev.filter(e => !e.drop));
  };
  if (legacy) {
    const ev = pattern(pcs, 0);
    return { role: 'drums', base: 'beat', period: T / 4, origin: 0, events: ev };
  }
  // v41: the drawing shapes the drums' larger form. A number worked out from the strokes (how many, how long, how
  // high) decides whether the pattern stays, comes back varied, or changes to a different one, and whether that
  // happens after 8 bars or 16. Section A is the pattern as before; section B is built from the same strokes read
  // another way. Nothing here touches a filter.
  const sig = hash32(DN, list.length, ...list.slice(0, 10).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61) + Math.round(strokePhase(s) * 16) * 17));
  const H = k => hashFrac(sig, k, 0x51), turns = (H(1) < 0.5 ? 4 : 8) * ((!legacy && MAP.secX) || 1), kindU = H(2), kind = kindU < 0.2 ? 'same' : kindU < 0.62 ? 'varied' : 'different';
  const N = kind === 'same' ? turns : 2 * turns;
  let ev = pattern(pcs, 0);
  if (kind !== 'same') {
    const B = pcs.map(p => ({ ...p }));
    if (kind === 'varied') {
      // the same beat with a hit added or taken away and the hats and percussion moved along
      if (B[0].k > 0) B[0].k = Math.max(1, B[0].k + (H(3) < 0.5 ? 1 : -1));
      B[2].rot = (B[2].rot + 1 + Math.floor(H(4) * 3)) % 16; if (B[2].k > 1) B[2].k += H(5) < 0.5 ? 1 : -1;
      B[3].k = Math.min(B[3].k + 1, 4); B[3].rot = (B[3].rot + 2 + Math.floor(H(6) * 4)) % 16;
      if (B[1].k > 0 && H(7) < 0.4) B[1].k = Math.min(B[1].k + 1, 3);
    } else {
      // a different beat: every piece starts somewhere else, and their counts change
      B[0].rot = (B[0].rot + 2 + Math.floor(H(3) * 5) * 2) % 16; if (B[0].k > 0) B[0].k = Math.max(1, Math.min(5, B[0].k + Math.round(H(8) * 3 - 1)));
      B[1].rot = (B[1].rot + (H(9) < 0.5 ? 2 : 14)) % 16; if (B[1].k > 0) B[1].k = Math.min(B[1].k + (H(7) < 0.5 ? 1 : 0), 3);
      B[2].rot = (B[2].rot + 1 + Math.floor(H(4) * 7)) % 16; if (B[2].k > 0) B[2].k = Math.max(1, B[2].k + Math.round(H(5) * 4 - 2));
      B[3].rot = (B[3].rot + 3 + Math.floor(H(6) * 6)) % 16; B[3].k = Math.max(B[3].k ? 1 : 0, Math.min(4, B[3].k + Math.round(H(10) * 3 - 1)));
    }
    { const u = H(11); if (u < 0.22) B[3].k = 0; else if (u < 0.38) B[2].k = Math.min(B[2].k, 3); else if (u < 0.5 && B[3].k === 0) B[3].k = 2; }   // v43: a part of the kit rests, thins or joins in section B
    // v80: where the beat holds for 32 bars (740), hats and percussion change every 16, so the kit never sits still as a whole
    const own = e => turns > 8 && e.piece > 1 ? 8 : turns;
    for (const e of ev) e.sec = [2 * own(e), 0, own(e)];
    const evB = pattern(B, 1); for (const e of evB) e.sec = [2 * own(e), own(e), 2 * own(e)];
    ev = ev.concat(evB);
  }
  const SYNC = [[7, 4, 1], [6, 3, 1], [7, 5, 2], [6, 4, 3, 1]];
  if (X.sync && !legacy) {
    // v76 (416, dx.sync): no roll. Its fills (below) are a few snare hits off the beat, growing louder, one of four
    // figures picked by the drawing. Where the drawing gives no fills (the pattern never changes), the figure comes
    // where the roll did; other snares in that half bar rest on those turns, as for a roll.
    if (X.roll && kind === 'same' && !(MAP.form && MAP.form.fill)) {
      const fig = SYNC[Math.floor(H(91) * 4) % 4], r0 = (T - 8) / T - 1e-6, rE = X.rollEvery > 1 ? X.rollEvery : 1;
      for (const e of ev) if (e.piece === 1 && e.ph >= r0) e.not2 = [rE, rE - 1];
      fig.forEach((k, q) => ev.push({ ph: (T - k) / T, piece: 1, w: pcs[1].v * (0.6 + 0.4 * (q + 1) / fig.length), s: list[0], open: false, cyc: rE > 1 ? [rE, rE - 1] : undefined }));
    }
  } else if (X.roll) {
    // The roll: thirty-second notes up to the end of the second bar, from quiet to full. In some maps only every other time round.
    // v44: on the turns when the roll sounds, any other snare inside it rests (swung ghosts made the roll limp), and
    // (v45) Density and Probability may drop single roll notes again: nothing else sounds inside the roll now
    const r0 = (T - X.roll / 2) / T - 1e-6, rE = X.rollEvery > 1 ? X.rollEvery : 1;
    for (const e of ev) if (e.piece === 1 && e.ph >= r0) e.not2 = [rE, rE - 1];
    // v81 (583), v82 (every map with a roll, dx.even): the hits grow by even steps of level (12 dB in all) and differ in nothing else (drumHit, tw.rl);
    // the roll is played whole or not at all (rollOn in scheduler.js), and a fill never lands on top of it (a fill rests where the roll sounds)
    const rlv = q => Math.pow(4, (q + 1) / X.roll - 1);
    for (let q = 0; q < X.roll; q++) ev.push({ ph: (T - (X.roll - q) / 2) / T, piece: 1, w: pcs[1].v * (X.even ? rlv(q) : 0.22 + 0.78 * (q + 1) / X.roll), s: list[0], open: false, ...(X.even ? { even: true, tw: { pc: 1, rl: rlv(q) } } : {}), cyc: X.rollEvery > 1 ? [X.rollEvery, X.rollEvery - 1] : undefined });
  }
  // Some maps (MAP.form): the turn before the end of the form loses its kick and snare
  const Fm = MAP.form;
  if (Fm && Fm.drop && ev.length) for (const e of ev) if (e.piece < 2 && !e.cyc) e.not = [N, N - 2];
  // Fills: into every change of section (and, in maps with a drum form, into the turn of an unchanging pattern too).
  // Four different ones come round in turn, each written by the drawing: how long it is, which sixteenths sound, and
  // on which drum (snare, percussion, now and then the kick), growing louder.
  // v56: at some of those places (and, in maps with no fills, at some of the turns of the form) the drums
  // drop out instead: the last quarter, half or whole bar rests, all of the kit or part of it (kick and snare, hats
  // and percussion, or the kick alone). The drawing picks which places, how long and which drums.
  let drops0 = null;
  if (ev.length) {
    const drops = [], fills = kind !== 'same' || (Fm && Fm.fill), ends = kind === 'same' ? [N - 1, 2 * N - 1] : [turns - 1, N - 1, N + turns - 1, 2 * N - 1], base = ev.slice();
    ends.forEach((turn, j) => {
      if (H(30 + j) < 0.1 + 0.1 * H(29)) {   // v57: a tenth to a fifth of those places, by the drawing (was a third)
        const dl = [4, 8, 8, 16][Math.floor(H(34 + j) * 4)], u = H(38 + j), who = u < 0.35 ? [0, 1, 2, 3] : u < 0.6 ? [0, 1] : u < 0.82 ? [2, 3] : [0];
        for (const e of base) if (e.ph >= 1 - dl / T - 1e-6 && who.includes(e.piece)) (e.out = e.out || []).push([2 * N, turn, turn + 1]);
        drops.push({ turn, m: 2 * N, dl });   // v86: a swell leads the drums back in (buildSwells)
        return;
      }
      if (!legacy && meter() !== 16) return;   // v87: odd time signatures have a fill of their own at the end of every fourth bar (below)
      if (!fills || (X.even && X.roll && turn % (X.rollEvery > 1 ? X.rollEvery : 1) === (X.rollEvery > 1 ? X.rollEvery - 1 : 0))) return;
      if (X.sync && !legacy) {   // v76 (416): the fill is a syncopated snare figure; snares of the pattern in that half bar rest for it
        const fig = SYNC[Math.floor(H(20 + j) * 4) % 4];
        for (const e of base) if (e.piece === 1 && e.ph >= (T - 8) / T - 1e-6) (e.out = e.out || []).push([2 * N, turn, turn + 1]);
        fig.forEach((k, q) => { if (!(KSX && base.some(e => e.piece === 0 && Math.abs(e.ph * T - (T - k)) < 0.4))) ev.push({ ph: (T - k) / T, piece: 1, w: Math.max(pcs[1].v, 0.35) * (0.6 + 0.4 * (q + 1) / fig.length), s: list[0], open: false, cyc: [2 * N, turn] }); });
        return;
      }
      const len = 3 + Math.floor(H(20 + j) * (LT < 0.5 ? 2 : 6));   // 3 to 8 sixteenths (short while little is drawn)
      for (let q = 0, lastK = -9; q < len; q++) {
        if (q < len - 2 && hashFrac(sig, j, q, 0x52) > 0.68) continue;
        // v86: a fill's kick never lands within a sixteenth of one of the pattern's kicks or of the fill's last one (788:
        // it sounded as a doubled kick); it becomes percussion
        const u = hashFrac(sig, j, q, 0x53), stf = T - len + q, p1 = u < 0.55 ? 1 : u < 0.85 ? 3 : 0, p0 = p1 === 0 && !legacy && (stf - lastK < 2 || base.some(e => e.piece === 0 && Math.abs(e.ph * T - stf) < 1.6)) ? 3 : p1;
        if (p0 === 0) lastK = stf;   // v74: counted back from the end of the pattern, so a fill keeps its place before the downbeat in any time signature
        const piece = KSX && p0 !== 3 && base.some(e => e.piece === 1 - p0 && Math.round(e.ph * T) === stf) ? 3 : p0;   // v63: a fill never puts kick and snare on one sixteenth
        ev.push({ ph: stf / T, piece, w: Math.max(pcs[1].v, 0.35) * (0.45 + 0.55 * (q + 1) / len), s: list[0], open: false, cyc: [2 * N, turn] });
      }
    });
    if (drops.length) drops0 = drops;
    // v86, odd time signatures (7/8, 5/4, 3/4): the ear loses the bar unless its first beat is marked. So: a kick on the
    // first step of both bars, always (a snare of the pattern there gives way); a short fill into almost every bar
    // line (two to four sixteenths of snare and percussion, growing louder; eight bars of them come round, each written
    // by the drawing); and the pattern itself varies from bar to bar (hits off the first beat rest on one turn in four).
    const M1 = meter();
    if (M1 !== 16) {
      const kv = Math.max(pcs[0].v, 0.4) * 1.15;
      for (const b of [0, 1]) { const ph0 = b * M1 / T; ev = ev.filter(e => !(e.piece < 2 && !e.cyc && Math.abs(e.ph - ph0) * T < 0.4)); ev.push({ ph: ph0, piece: 0, w: kv, s: list[0], open: false, tw: { pc: 0 } }); }
      for (const e of ev) { if (e.cyc || e.even) continue; const st = Math.round(e.ph * T); if (!(st % M1)) continue; const u = hashFrac(sig, st, e.piece, 0x54), pv = e.piece < 2 ? 0.2 : 0.34; if (u < pv) (e.out = e.out || []).push((t => [4, t, t + 1])(Math.floor(u / pv * 4))); }
      const kicks = ev.filter(e => e.piece === 0 && !e.cyc).map(e => Math.round(e.ph * T));
      for (let t = 0; t < 4; t++) for (const b of [0, 1]) {
        if (b === 1 && t % 2) {
          // v87: the end of a phrase (every fourth bar): a long fill, half a bar to most of one, in groups of three and
          // two sixteenths, each group one of five figures (a snare run, a tom with soft snares after it, a kick then
          // snares, one hit and a space, toms), growing louder, always ending in a run of snares. The pattern's own
          // kick, snare and percussion rest under it; the hats go on. Not where the drums have dropped out.
          const L = Math.round(M1 * (0.5 + 0.36 * hashFrac(sig, t, 0x59))), s0 = 2 * M1 - L, sv = Math.max(pcs[1].v, 0.35), dOut = drops.map(d => [d.m, d.turn, d.turn + 1]);
          for (const e of ev) if (!e.cyc && e.piece !== 2 && Math.round(e.ph * T) >= s0) (e.out = e.out || []).push([4, t, t + 1]);
          let q = 0, g = 0, lastK = -9;
          while (q < L) {
            const left = L - q, n = left <= 3 ? left : hashFrac(sig, t, g, 0x5a) < 0.6 ? 3 : 2, fig = left <= 3 ? 0 : Math.floor(hashFrac(sig, t, g, 0x5b) * 5);
            for (let i = 0; i < n; i++) {
              let piece = fig === 0 ? 1 : fig === 1 ? (i ? 1 : 3) : fig === 2 ? (i ? 1 : 0) : fig === 3 ? (i ? -1 : g % 2 ? 3 : 1) : 3;
              if (piece === 0) { if (q + i - lastK < 3) piece = 3; else lastK = q + i; }
              if (piece < 0) continue;
              const soft = (fig === 1 || fig === 2) && i > 0 && left > 3;
              ev.push({ ph: (s0 + q + i) / T, piece, w: sv * (0.5 + 0.55 * (q + i + 1) / L) * (i ? (soft ? 0.6 : 0.85) : 1.1), s: list[0], open: false, cyc: [4, t], ...(dOut.length ? { out: dOut.slice() } : {}) });
            }
            q += n; g++;
          }
          continue;
        }
        if (hashFrac(sig, t, b, 0x55) < 0.14) continue;   // now and then a bar goes without
        const len = 2 + Math.floor(hashFrac(sig, t, b, 0x56) * 3), end = (b + 1) * M1;
        for (let q = 0; q < len; q++) {
          if (q < len - 1 && hashFrac(sig, t * 2 + b, q, 0x57) > 0.78) continue;
          const stf = end - len + q, piece = hashFrac(sig, t * 2 + b, q, 0x58) < 0.6 && !kicks.includes(stf) ? 1 : 3;
          for (const e of ev) if (!e.cyc && e.piece === piece && Math.abs(e.ph * T - stf) < 0.6) (e.out = e.out || []).push([4, t, t + 1]);   // the pattern's own hit there rests for it (one drum never twice at once)
          ev.push({ ph: stf / T, piece, w: Math.max(pcs[1].v, 0.35) * (0.5 + 0.5 * (q + 1) / len), s: list[0], open: false, cyc: [4, t] });
        }
      }
    }
  }
  // v83: one drum never sounds twice at once. A fill used to land on top of the pattern's own snare (kick, percussion): of
  // two hits of one piece at the same place on the same turn, the louder stays.
  { const at = (e, c) => !(e.cyc && mod(c, e.cyc[0]) !== e.cyc[1]) && !(e.not && mod(c, e.not[0]) === e.not[1]) && !(e.not2 && mod(c, e.not2[0]) === e.not2[1]) && !(e.sec && (mod(c, e.sec[0]) < e.sec[1] || mod(c, e.sec[0]) >= e.sec[2])) && !(e.out && resting(e, c)), gone = new Set();
    if (!legacy) for (const q of ev) if (q.cyc && !q.even && q.piece !== 2) for (const e of ev) {
      if (e === q || e.piece !== q.piece || gone.has(e) || Math.abs(e.ph - q.ph) * T > 0.6 || !at(e, q.cyc[1])) continue;
      if (e.w >= q.w || (e.cyc && !e.even)) { gone.add(q); break; }
      (e.out = e.out || []).push([q.cyc[0], q.cyc[1], q.cyc[1] + 1]);
    }
    if (gone.size) ev = ev.filter(e => !gone.has(e)); }
  // v64: a kick and a snare never at the same moment, in any map. The pattern and the fills already see to it; what is
  // left is the roll and hits from different sections: the kick rests on the turns the other sounds, or goes.
  { const gone = new Set(), sn = ev.filter(e => e.piece === 1);
    for (const k of ev) if (k.piece === 0) for (const q of sn) {
      if (Math.abs(k.ph - q.ph) > 1 / 80) continue;
      if (k.sec && q.sec && (k.sec[2] <= q.sec[1] || q.sec[2] <= k.sec[1])) continue;   // never in the same section
      if (q.cyc) (k.out = k.out || []).push([q.cyc[0], q.cyc[1], q.cyc[1] + 1]);
      else if (k.cyc) (q.out = q.out || []).push([k.cyc[0], k.cyc[1], k.cyc[1] + 1]);
      else gone.add(k);
    }
    if (gone.size) ev = ev.filter(e => !gone.has(e)); }
  return { role: 'drums', base: 'beat', period: T / 4, origin: 0, events: ev, gateBeats: N * T / 2, ...(drops0 ? { drops: drops0 } : {}) };
}

// v74, a second kit (MAP.kit2). Up to three lines of hits, each an even spread of its own count that starts where the
// drawing says and shifts in the second bar; a few hits are left out (seeded). Which sound a hit takes is drumHit's
// (by the line and by where the hit falls). kind 'aux': hand percussion (skins, wood and metal, shakers); 'micro': the
// micro kit's hats and percussion. Levels are fixed.
function buildKit2(S, P) {
  const K = MAP.kit2, M = meter(), T = 2 * M, LT = P.dlite ?? P.lite ?? 1, ev = [];
  const sig = hash32(MAP.n, 0x5e65, S.length, ...S.slice(0, 8).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61))), rot = Math.round(strokePhase(S[S.length - 1]) * 16);
  K.lines.forEach(([piece, k0], li) => {
    const k = Math.round(k0 * (0.3 + 0.7 * LT)); if (!k) return;
    const r = rot + li * 3 + Math.floor(hashFrac(sig, li, 1) * 16), pr = 0.72 + 0.28 * hashFrac(sig, li, 3);
    for (let st = 0; st < T; st++) {
      if (!euclid(k, 16, (st % M) % 16, r + (st >= M ? 1 + li : 0)) || hashFrac(sig, li, st, 2) > 0.86) continue;
      ev.push({ ph: (st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / T, piece, w: (piece === 2 ? 0.34 : 0.38) * (st % 4 === 0 ? 1 : 0.8) * (0.75 + 0.25 * hashFrac(MAP.n, st, li, 0x5e66)), s: S[0], open: false, k2: li, pr });
    }
  });
  return { role: 'drums', k2: true, base: 'beat', period: T / 4, origin: 0, events: ev };
}
// ----- v42: bass and the busy synth. Both are read from the drawing like everything else: the bass from the lowest
// strokes, the busy synth from the highest. A stroke's own rise and fall is its melody (a level line holds one note, a
// wavy one moves), read along the stroke once or more per bar; its place on the canvas sets where the pattern starts.
// How high a stroke climbs along its own length, 0 (its lowest point) to 1, as a function of how far along it is
function contour(s) {
  const n = 24, hs = [];
  for (let i = 0; i < n; i++) { const p = s.pts[Math.min(s.pts.length - 1, Math.round(i / (n - 1) * (s.pts.length - 1)))]; hs.push(rawH(p[0], p[1])); }
  const lo = Math.min(...hs), span = Math.max(Math.max(...hs) - lo, 0.1);
  return u => { const x = mod(u, 1) * (n - 1), i = Math.floor(x), j = Math.min(n - 1, i + 1); return clamp((hs[i] + (hs[j] - hs[i]) * (x - i) - lo) / span, 0, 1); };
}
// v64, MAP.mov: one job per moving stroke, from its own shape; a third of the strokes keep to their notes alone
function moverJob(s) {
  const M = !world().legacy && MAP.mov;
  if (!M) return null;
  const jobs = [M.trig && s.tool !== 'ripple' ? 'trig' : null, M.sm ? 'sm' : null].filter(Boolean);
  if (!jobs.length) return null;
  const h = hash32(MAP.n, 0x6d, Math.round(s._len * 40), Math.round(s._hm * 61), s.pts.length % 7);
  return h % 3 === 0 ? null : jobs[(h >>> 3) % jobs.length];
}
const sigOf = (list, salt) => hash32(MAP.n, salt, list.length, ...list.slice(0, 2).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61)));
const swung = (st, P) => (st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / 32;
const REG = [
  [[2, 0, 2], [4, 0, 2], [6, 2, 2], [8, 4, 5], [18, 0, 2], [20, 0, 2], [22, -3, 2], [24, 0, 6]],
  [[0, 0, 3], [6, 0, 2], [8, 2, 2], [10, 4, 4], [18, 4, 2], [20, 2, 2], [22, 0, 4]],
  [[4, 0, 2], [6, 0, 2], [8, 4, 3], [11, 2, 1], [12, 0, 4], [20, 0, 2], [22, 2, 2], [24, -3, 6]],
  [[0, 0, 2], [3, 0, 1], [4, 2, 2], [8, 0, 5], [16, -3, 2], [19, -3, 1], [20, -1, 2], [24, 0, 5]],
  [[2, 4, 2], [4, 2, 2], [6, 0, 6], [18, -3, 2], [20, -1, 2], [22, 0, 6]],
  [[0, 0, 5], [6, -3, 2], [8, 0, 2], [10, 2, 3], [16, 0, 5], [24, 4, 2], [26, 2, 2], [28, 0, 3]],
];
export function buildBass(S, P, drums, B = MAP.bass) {
  const M = meter(), T = 2 * M, low = S.slice().sort((a, b) => a._hm - b._hm), src = [low[0], low[1] || low[0]], C = src.map(contour), sig = sigOf(src, 0xb5), ev = [];
  if (B.kind === 'sub') {
    // Lands where the kick does (section A of the drum form); without drums, an even spread set by the stroke
    // v74: worked in the map's own bar (M sixteenths; T in the two-bar pattern), since the kick's steps already are
    let steps = drums ? [...new Set(drums.events.filter(e => e.piece === 0 && !e.cyc && (!e.sec || e.sec[1] === 0)).map(e => Math.round(e.ph * T) % T))].sort((a, b) => a - b) : [];
    const toT = l => [...new Set(l.flatMap(st => stepsTo(st, M)))].sort((a, b) => a - b);
    if (steps.length < 2) { const k = clamp(2 + Math.round(src[0]._len * 1.5), 2, 6), rot = Math.round(strokePhase(src[0]) * 8) * 2; steps = []; for (let st = 0; st < 32; st++) if (euclid(k, 32, st, rot)) steps.push(st); steps = toT(steps); }
    // v59 (map 364, B.syn): a syncopated sub: on a 3/16 pulse, the drawing picking which of its steps sound
    if (B.syn) { const rot = Math.round(strokePhase(src[0]) * 3); steps = [0]; for (let st = 1; st < 32; st++) if (mod(st - rot, 3) === 0 && st % 4 !== 0 && hashFrac(sig, st, 0x67) < 0.6) steps.push(st); steps = toT(steps); }
    if (B.reg) {
      // v84 (map 449): a reggae line: one of six two-bar figures picked by the drawing, second bar the answer to the first,
      // with room left in it (often no note on the first beat). [step, note, length]: notes as steps of a seven-note scale
      const q = x => Math.sign(x) * Math.round(Math.abs(x) * MAP.scale.length / 7), LT = P.lite ?? 1, fig = REG[Math.floor(hashFrac(sig, 0x6f) * REG.length)];
      fig.forEach(([st, d, n], j) => { if (LT < 0.5 && j % 2 && st !== 0) return; ev.push({ ph: (st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / 32, w: st % 8 === 0 ? 0.82 : 0.7, s: src[st >> 4], deg: q(d), len: n * 0.86 / 32 }); });
      return { role: 'bass', base: 'beat', period: T / 4, origin: 0, events: refit(ev, true) };
    }
    if (B.half && steps.length > 1) steps = steps.filter((_, j) => j % 2 === 0);   // v60 (map 167): every other note of the pattern
    if (B.follow) steps = [...new Set([0, M, ...steps])].sort((a, b) => a - b);   // v57 (map 726): a note on every bar, always the chord's root
    steps.forEach((st, j) => {
      const gap = mod(steps[(j + 1) % steps.length] - st - 1, T) + 1, bar = Math.min(1, Math.floor(st / M)), deg = d => d === steps[0] || B.follow ? 0 : B.pool[Math.min(B.pool.length - 1, Math.floor(C[Math.min(1, Math.floor(d / M))]((d % M) / M * B.cyc + 0.02) * B.pool.length))];   // the first note is always the key note
      const to = B.glide && steps.length > 1 && hashFrac(sig, st, 0x64) < 0.4 ? deg(steps[(j + 1) % steps.length]) : undefined;
      ev.push({ ph: (st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / T, w: 0.6 + 0.25 * metric(st), s: src[bar], deg: deg(st), to: to !== deg(st) ? to : undefined, len: Math.min(gap, B.hold) / T });
    });
  } else if (B.kind === 'pad') {
    // a few long notes, each held until the next; where they fall is set by the lowest stroke
    // v63 (map 923, B.slow): one note, held, changing only every 2 or 4 bars (with a chord progression: as often as the chords do, 2 bars at least)
    if (B.slow) { const bars = MAP.chords ? Math.max(2, MAP.chords.bars) : S.length % 2 ? 2 : 4; return { role: 'bass', base: 'beat', period: bb() * bars, origin: 0, events: [{ ph: 0, w: 0.7, s: src[0], deg: 0, len: 1 }] }; }
    const cnt = clamp(B.n + (S.length > 6 ? 1 : 0), 1, 4), rot = Math.round(strokePhase(src[0]) * 4) * 4, steps = [];
    for (let st = 0; st < 32; st++) if (euclid(cnt, 32, st, st ? rot : 0) || st === 0) steps.push(st);
    steps.forEach((st, j) => {
      const gap = mod(steps[(j + 1) % steps.length] - st - 1, 32) + 1;
      ev.push({ ph: st / 32, w: 0.7, s: src[st >> 4], deg: j === 0 ? 0 : B.pool[Math.min(B.pool.length - 1, Math.floor(C[st >> 4]((st % 16) / 16 + 0.02) * B.pool.length))], len: gap / 32 });
    });
  } else {
    const LT = P.lite ?? 1, rot = Math.round(strokePhase(src[0]) * 16); let k = clamp(Math.round((B.k * (0.6 + 0.5 * Math.min(P.dens, 1)) + S.length % 3) * (0.45 + 0.55 * LT)), Math.round(2 + 3 * LT), 14);
    // v61: acid lines lean off the beat. A note count that divides the bar evenly (2, 4, 8, 12, 16 give straight quarters,
    // eighths or sixteenths) moves to the odd count beside it (3, 5, 7, 9, 11, 13), which spreads unevenly; B.tre (924, 179,
    // 727, 922) puts the line on a 3/16 pulse as the tre maps do
    if (B.run) {
      // v82 (map 262): the run of a pulsing 80s bass: every eighth, or every sixteenth once the drawing is busy. The note
      // holds for half a bar at a time, read from the lowest strokes' rise and fall; the drawing picks one of four ways to
      // bounce the octave. Notes on the beat are the quieter ones, as if ducking under the kick
      const st1 = S.length >= 6 || P.dens > 0.75 ? 1 : 2, fig = [[0], [0, 1], [0, 0, 1], [0, 0, 0, 1]][Math.floor(hashFrac(sig, 0x6d) * 4)];
      for (let st = 0, j = 0; st < 32; st += st1, j++) ev.push({ ph: swung(st, P), w: st % 4 === 0 ? 0.5 : 0.68, s: src[st >> 4], deg: st < 8 ? 0 : Math.round(C[st >> 4](((st >> 3) % 2) / 2 * B.cyc + 0.05) * B.span), oct: fig[j % fig.length], acc: false, len: 0.72 * st1 / 32 });
      return { role: 'bass', base: 'beat', period: T / 4, origin: 0, events: refit(ev, true), ...(mv0 => ({ mv: mv0, gateBeats: mv0.total }))(acidMove(S, sig)) };
    }
    if (B.kind === 'acid' && !MAP.tre && !MAP.synco && !B.tre) k = k === 2 ? 3 : k === 16 ? 13 : k === 12 ? 11 : k === 4 || k === 8 ? k + (sig & 1 ? 1 : -1) : k;
    const tre = MAP.tre || MAP.synco || B.tre || 0, p3 = st => tre && mod(st - rot - tre, 3) === 0, on = st => tre ? p3(st) || euclid(Math.max(1, k >> 2), 16, st % 16, rot + 1) : euclid(k, 16, st % 16, rot + (st >> 4 ? B.rot2 : 0)), deg = st => Math.round(C[st >> 4]((st % 16) / 16 * B.cyc) * B.span);
    for (let st = 0, tied = false; st < 32; st++) {
      if (!on(st) || tied) { tied = false; continue; }
      const slide = st < 31 && on(st + 1) && hashFrac(sig, st, 0x63) < B.slideP, acc = tre ? p3(st) && hashFrac(sig, st, 0x62) < 0.3 + B.accP : hashFrac(sig, st, 0x62) < B.accP;
      ev.push({ ph: swung(st, P), w: acc ? 0.85 : 0.55, s: src[st >> 4], deg: deg(st), oct: hashFrac(sig, st, 0x61) < B.octP ? 1 : 0, acc, to: slide ? deg(st + 1) : undefined, len: (slide ? 1 + B.gate : B.gate) / 32 });
      tied = slide;
    }
  }
  const mv = B.kind === 'acid' && !world().legacy ? acidMove(S, sig) : null;
  let evs = B.kind === 'sub' ? ev : refit(ev, true);
  if (B.kind === 'pad' && M !== 16) evs.forEach((e, j) => { e.len = evs.length > 1 ? mod(evs[(j + 1) % evs.length].ph - e.ph, 1) || 1 : 1; });   // held to the next note, in the new bar too
  return { role: 'bass', base: 'beat', period: T / 4, origin: 0, events: evs, ...(mv ? { mv, gateBeats: mv.total } : {}) };
}
export function buildSeq(S, P) {
  const Q = MAP.seq, high = S.slice().sort((a, b) => b._hm - a._hm), src = [high[0], high[1] || high[0]], C = src.map(contour), sig = sigOf(src, 0xc7), ev = [];
  const LT = P.lite ?? 1, k = clamp(Math.round((Q.k * (0.6 + 0.5 * Math.min(P.dens, 1)) + S.length % 2) * (0.45 + 0.55 * LT)), Math.round(2 + 3 * LT), 15), rot = Math.round(strokePhase(src[0]) * 16);
  if (Q.arp) {
    // v56 (map 930): a trance arp: every sixteenth (every eighth while little is drawn), up and down the chord on the
    // key note; the stroke count picks which of three figures, and the highest stroke's place lifts it a chord note or two
    const L = MAP.scale.length, q = x => Math.round(x * L / 7), fig = [[0, 2, 4, 7, 4, 2], [0, 2, 4, 7], [0, 4, 7, 4, 2, 4, 7, 9]][S.length % 3].map(x => x >= 7 ? L + q(x - 7) : q(x)), lift = [0, q(2), q(4)][Math.min(2, Math.floor(src[0]._hm * 3))];
    for (let st = 0, j = 0; st < 32; st += LT < 0.5 ? 2 : 1, j++) ev.push({ ph: swung(st, P), w: st % 4 === 0 ? 0.7 : 0.48, s: src[st >> 4], deg: fig[j % fig.length] + lift, len: 0.55 / 32, pan: (st % 2 ? 1 : -1) * Q.pan });
    return { role: 'seq', base: 'beat', period: meter() / 2, origin: 0, events: refit(ev, true) };
  }
  // v53: tre maps put the notes on the 3/16 pulse. The bell-like FM kind (maps 015, 922) sat on one note when the
  // line it reads is level: now a small figure written by the drawing rides on the line's shape, and a note that
  // would be the third of the same in a row steps aside.
  const tre = MAP.tre || MAP.synco, p3 = st => tre && mod(st - rot - tre, 3) === 0, fm = Q.type === 'fm', fig = Array.from({ length: 5 + (sig >>> 4) % 3 }, (_, i) => Math.floor(hashFrac(sig, i, 0x69) * 5) - 2);
  let last = null, run = 0, nth = 0;
  for (let st = 0; st < 32; st++) {
    if (tre ? !(p3(st) || euclid(Math.max(1, k >> 2), 16, st % 16, rot + 1)) : !euclid(k, 16, st % 16, rot + (st >> 4 ? Q.rot2 : 0))) continue;
    let dg = Math.round(C[st >> 4]((st % 16) / 16 * Q.cyc) * Q.span) + (fm ? fig[nth++ % fig.length] : 0);
    if (fm) { if (dg === last) { if (++run >= 2) { dg += hashFrac(sig, st, 0x6b) < 0.5 ? 2 : -1; run = 0; } } else run = 0; last = dg; }
    const e = { ph: swung(st, P), w: (tre ? p3(st) : st % Q.grp === 0) ? 0.75 : 0.45, s: src[st >> 4], deg: dg, len: 0.8 / 32, pan: (st % 2 ? 1 : -1) * Q.pan * (0.4 + 0.6 * hashFrac(sig, st, 0x66)), cyc: Q.every > 1 ? [Q.every, hashFrac(sig, st >> 3, 0x67) < 0.5 ? 0 : 1] : undefined };
    ev.push(e);
    // now and then a note is followed at once by a quieter one, a thirty-second later (not the bell-like FM: v46)
    if (Q.type !== 'fm' && hashFrac(sig, st, 0x65) < Q.ratP) ev.push({ ...e, ph: e.ph + 0.5 / 32, w: e.w * 0.6, len: 0.4 / 32 });
  }
  return { role: 'seq', base: 'beat', period: meter() / 2, origin: 0, events: refit(ev, true) };
}

// v45 chords: the map holds a pool of roots and chord shapes; the drawing picks the progression. Each place in the
// progression reads its own few aspects of the canvas (how many strokes, how high they sit, how much line there is,
// how many colours, the pattern settings, Zoom), so changing one thing changes a chord or two, not everything.
// Lines, the busy synth and swells are moved onto the chord's notes; subs and dark pads follow its root (pitch.js).
export function buildChords(S, P, HC) {
  const C = MAP.chords, n = S.length, hues = new Set();
  let len = 0, hm = 0;
  for (const s of S) { len += s._len; hm += s._hm; hues.add(toneIdx(s)); }
  const z = (v, k) => clamp(Math.floor(v * k), 0, k - 1);
  const F = [n, z(hm / n, 5), z(len / 12, 6), hues.size, Math.round(patternAmount() * 6) * 8 + (mirrored() ? 4 : 0) + (score.mode === 'free' ? 0 : score.mode === 'kaleido' ? 1 : 2), z(score.fscale / 101, 5), Math.round(strokePhase(S[n - 1]) * 8)];
  const count = clamp(C.count + (n >= 5 ? 1 : 0), 2, 4), list = [];
  // v46: no chord on a degree whose fifth is diminished in the selected scale (the home note always stays)
  const sc = MAP.scale, L = sc.length, q = x => Math.round(x * L / 7), semi = d => 12 * Math.floor(d / L) + sc[mod(d, L)];
  let ok = C.roots.filter((r, i) => i === 0 || semi(q(r) % L + q(4)) - semi(q(r) % L) !== 6);
  if (ok.length < 2) ok = C.roots;
  for (let k = 0, prev = -1; k < count; k++) {
    let pool = ok.filter(r => r !== prev); if (k === count - 1 && pool.length > 1) pool = pool.filter(r => r !== C.roots[0]);   // no chord twice running, round the turn included
    const r = k === 0 ? C.roots[0] : pool[hash32(MAP.n, 0xc40 + k, F[k % 7], F[(k * 2 + 3) % 7]) % pool.length];   // the first chord sits on the pool's home note
    list.push({ r, steps: C.types[hash32(MAP.n, 0xc80 + k, F[(k + 2) % 7], F[(k * 2 + 5) % 7]) % C.types.length], inv: [0, 0, 1, 2][hash32(MAP.n, 0xcc0 + k, F[1], F[5]) % 4] });
    prev = r;
  }
  // v63 (C.borrow: [least, most]): some chords are borrowed from the parallel scale (pitch.js). How often is the
  // drawing's choice between the two figures; which chords, too. The first chord always belongs to the scale.
  if (C.borrow && parallel()) {
    const share = C.borrow[0] + (C.borrow[1] - C.borrow[0]) * hashFrac(MAP.n, 0xd00, F[0], F[2]), want = clamp(Math.round(share * count), 1, Math.max(1, count >> 1));
    const order = list.map((_, k) => k).slice(1).sort((x, y) => hashFrac(MAP.n, 0xd40 + x, F[(x + 1) % 7], F[(x + 4) % 7]) - hashFrac(MAP.n, 0xd40 + y, F[(y + 1) % 7], F[(y + 4) % 7]));
    for (const k of order.slice(0, want)) list[k].alt = true;
  }
  const M = meter(), TB = C.bars * count, ev = [], at = (bar, st) => (bar * M + st + (P.swing && st % 2 ? P.swing * 0.5 : 0)) / (TB * M), rot = F[6] * 2;
  for (let k = 0; k < count; k++) for (let b = 0; b < C.bars; b++) {
    const bar = k * C.bars + b, s = S[k % n];
    if (C.style === 'pad') { if (b === 0) ev.push({ ph: at(bar, 0), w: 0.7, s, len: C.bars / TB }); }
    else if (C.style === 'strum') { if (b === 0 || C.re) ev.push({ ph: at(bar, 0), w: b === 0 ? 0.75 : 0.55, s, len: 1 / TB, strum: C.strum }); }
    else if (C.style === 'stab') { for (let st = 0; st < M; st++) if (euclid(C.k, 16, st % 16, rot)) ev.push({ ph: at(bar, st), w: 0.5 + 0.3 * metric(st), s, len: 1.5 / M / TB }); }
    else for (let st = 0, j = 0; st < M; st += C.step, j++) ev.push({ ph: at(bar, st), w: 0.45 + 0.3 * metric(st), s, len: C.step * 0.9 / M / TB, ai: C.arp[(j + (b ? F[6] : 0)) % C.arp.length] });
  }
  if (HC) {
    // hand timing: the chords are struck where the strokes have their own events; which chord sounds is still the one in force
    const per = C.style === 'pad' ? 1 / C.bars : C.style === 'strum' ? 1 : C.style === 'stab' ? C.k : 16 / C.step;
    const keep = select(HC.cands.map(c => ({ ...c })), Math.max(1, per * HC.bars), HC.steps, false, false, 0).keep, hv = keep.map((c, j) => ({ ph: c.ph, w: 0.5 + 0.25 * c.w, s: c.s, len: C.style === 'pad' ? c.len : C.style === 'arp' ? c.len * 0.9 : Math.min(c.len, 0.5 / HC.bars), ...(C.style === 'strum' ? { strum: C.strum } : {}), ...(C.style === 'arp' ? { ai: C.arp[j % C.arp.length] } : {}) }));
    return { prog: { bars: C.bars, list, loose: C.loose }, lane: { role: 'chord', base: HC.base, period: HC.period, origin: HC.origin, events: hv } };
  }
  return { prog: { bars: C.bars, list, loose: C.loose }, lane: { role: 'chord', base: 'beat', period: bb() * TB, origin: 0, events: ev } };
}

// v43 swells: each rises for a sixteenth up to a whole bar and stops on a kick or snare. The drawing chooses which
// hits, how long, and the notes; the map chooses what the swell is made of. A swell only sounds when its hit does
// (ev.tgt, checked by the scheduler), so it never rises into nothing.
const SW_LEN = [1, 2, 3, 4, 6, 8, 12, 16];
export function buildSwells(S, P, drums) {
  const W = MAP.swell, N = Math.max(1, Math.round((drums.gateBeats || 16) / 16)), sig = hash32(MAP.n, 0x5e, S.length, ...S.slice(0, 8).map(s => Math.round(s._len * 40) * 131 + Math.round(s._hm * 61) + Math.round(strokePhase(s) * 16) * 17));
  // v57: u16 is one sixteenth as a share of the drum lane's cycle, so swells also work on hand-timed drums (whose cycle is the drawing's own length)
  const hd = !!drums.hand, pSec = drums.base === 'beat' ? drums.period * 60 / score.tempo : drums.period, u16 = hd ? 15 / score.tempo / pSec : 1 / (drums.period * 4);
  const H = (a, b) => hashFrac(sig, a, b, 0x5f), form = !W ? 1 : hd ? Math.max(1, Math.round(W.every * 8 * 60 / score.tempo / pSec)) : W.every, ev = [], RN = (MAP.swells ? 3 : 2) + Math.floor(H(0, 9) * (MAP.swells ? 2 : 3));
  const high = S.slice().sort((a, b) => b._hm - a._hm), C = contour(high[0]);
  const on = (e, c) => !(e.cyc && mod(c, e.cyc[0]) !== e.cyc[1]) && !(e.not && mod(c, e.not[0]) === e.not[1]) && !(e.sec && (mod(c, e.sec[0]) < e.sec[1] || mod(c, e.sec[0]) >= e.sec[2])) && !(e.out && resting(e, c));
  // What a swell may rise into: a strong hit that is there every time round; else any strong hit; else (v85) any kick or
  // snare but a ghost; else any drum. Hits off the beat are lighter than strong, so a drawing that put all its kicks
  // and snares off the beat had no swell at all: about one drawing in seven, in any map (first heard in 097; v84 had
  // found it in 342 alone).
  const strong = drums.events.filter(e => e.piece < 2 && (hd || e.w >= 0.4) && e.pr == null), always = strong.filter(e => !e.cyc && !e.sec);
  const tiers = [always.length ? always : strong, drums.events.filter(e => e.piece < 2 && !(e.tw && e.tw.ghost)), drums.events];
  for (let j = 0; j < (W ? W.count : 0); j++) {
    // the turn it lands in: the last of the form, or one chosen by the drawing
    const turn = j === 0 ? form - 1 : Math.floor(H(j, 1) * form), want = SW_LEN[Math.min(7, Math.floor(Math.pow(H(j, 2), 1 - 0.6 * W.long) * 8))];
    // candidates: hits later in this turn, and the first hit of the next
    let cand = [];
    for (const hits of tiers) {
      for (const e of hits) { if (on(e, turn) && e.ph / u16 >= 1) cand.push({ e, at: e.ph, c: turn }); if (on(e, turn + 1) && e.ph < 0.01) cand.push({ e, at: 1 + e.ph, c: turn }); }
      if (cand.length) break;
    }
    if (!cand.length) continue;
    const pick = cand[Math.floor(H(j, 3) * cand.length)];
    let len = want; while (len > 1 && pick.at / u16 - len < 0) len = SW_LEN[SW_LEN.indexOf(len) - 1];
    if (pick.at / u16 - len < 0) continue;
    const list = MAP.swells || [W], k0 = Math.floor(H(j, 7) * list.length);   // v55: a map may have several kinds of swell; they come round in turn
    const d0 = Math.round(C(H(j, 4)) * 4);
    // v56: whether a swell's length changes from round to round, on which rounds and by how much is the drawing's
    // call (it was: always, on every third round). Per swell the drawing gives a chance of change (none to always), a
    // reach (one to three places in the list of lengths) and, per round, a roll against that chance. The rounds come
    // back after two to four (RN). One level for every swell (v52).
    const i0 = SW_LEN.indexOf(len), chg = H(j, 8), reach = 1 + Math.floor(H(j, 5) * 3);
    for (let v = 0; v < RN; v++) {
      let l = len;
      if (v && H(j, 10 + v) < chg) { const opts = SW_LEN.filter((x, i) => i !== i0 && Math.abs(i - i0) <= reach && pick.at / u16 - x >= 0); if (opts.length) l = opts[Math.floor(H(j, 20 + v) * opts.length)]; }
      const sw = list[(k0 + v) % list.length], degs = Array.from({ length: sw.notes }, (_, q) => d0 + q * 2);
      ev.push({ ph: pick.at - l * u16, len: l * u16, w: 0.78, s: high[0], degs, ...(MAP.swells ? { sw } : {}), tgt: pick.e, next: pick.at >= 1, cyc: [form * RN, turn + form * v], idx: j });
    }
  }
  // v86: where the drums drop out in place of a fill, a swell leads to the beat they come back on. As long as the
  // dropout (a quarter, half or whole bar); one of the map's own kinds, or MAP.dsw where the map has none. It always
  // sounds on those turns (drop: the scheduler does not ask whether a hit will).
  if (drums.drops && !hd) for (const d of drums.drops) {
    const list = MAP.swells || [W || MAP.dsw], sw = list[Math.floor(H(d.turn, 31) * list.length)], l = Math.min(d.dl, 16), d0 = Math.round(C(H(d.turn, 32)) * 4);
    ev.push({ ph: 1 - l * u16, len: l * u16, w: 0.78, s: high[0], degs: Array.from({ length: sw.notes }, (_, q) => d0 + q * 2), sw, drop: true, next: true, cyc: [d.m, d.turn], idx: 100 + d.turn });
  }
  return ev.length ? { role: 'swell', base: drums.base, period: drums.period, origin: drums.origin, events: ev, ...(hd ? {} : { gateBeats: W ? drums.period * form * RN : drums.gateBeats }) } : null;
}

// ----- v57, hand timing (Loop timing: free): nothing is put on a grid and no preset rhythm is used. Drums, bass, busy
// synth and chords all take their moments from the strokes' own events (HC: the same candidate notes the lines are
// chosen from, on the drawing's own cycle), so every part moves with the hand that drew it.
// Drums: a point's height picks the drum (the lowest quarter of all points the map's first drum, and so on up).
function handDrums(HC, P, solo) {
  const LT = P.dlite ?? P.lite ?? 1, hs = HC.cands.map(c => c.h).sort((a, b) => a - b), qv = k => hs[Math.min(hs.length - 1, Math.floor(hs.length * k / 4))];
  const cs = HC.cands.map(c => ({ ...c, piece: MAP.drumPerm[c.h < qv(1) ? 0 : c.h < qv(2) ? 1 : c.h < qv(3) ? 2 : 3] }));
  const keep = select(cs, Math.max((solo ? 8 : 6) * (0.4 + 0.6 * LT), (solo ? 18 : 12) * P.dens) * HC.bars, HC.steps, false, false, 0).keep;
  // v64: no kick where a snare falls at the same moment
  { const sn = keep.filter(c => c.piece === 1); for (let i = keep.length - 1; i >= 0; i--) if (keep[i].piece === 0 && sn.some(q => Math.abs(q.ph - keep[i].ph) < 1e-3)) keep.splice(i, 1); }
  return { role: 'drums', base: HC.base, period: HC.period, origin: HC.origin, hand: true,
    events: keep.map(c => ({ ph: c.ph, piece: c.piece, h: c.h, w: [0.46, 0.43, 0.39, 0.4][c.piece] * (solo ? 1.25 : 1) * 0.92, s: c.s, open: c.piece === 2 && hashFrac(MAP.n, c.step, 5) < MAP.dr.hat.openProb })) };
}
const handPick = (HC, strokes, count) => { const set = new Set(strokes); let cs = HC.cands.filter(c => set.has(c.s)); if (cs.length < 2) cs = HC.cands; return select(cs.map(c => ({ ...c })), Math.max(1, count), HC.steps, false, false, 0).keep; };
const handU = list => { const lo = Math.min(...list.map(c => c.h)), sp = Math.max(Math.max(...list.map(c => c.h)) - lo, 0.08); return c => clamp((c.h - lo) / sp, 0, 1); };
function handBass(HC, S, P, drums, B) {
  const low = S.slice().sort((a, b) => a._hm - b._hm), src = [low[0], low[1] || low[0]], sig = sigOf(src, 0xb5), LT = P.lite ?? 1;
  const pSec = HC.base === 'beat' ? HC.period * 60 / score.tempo : HC.period, s16 = 15 / score.tempo / pSec, ev = [];
  const kicks = B.kind === 'sub' && drums && drums.hand ? drums.events.filter(e => e.piece === 0) : [];
  const k = B.kind === 'sub' ? clamp(2 + Math.round(src[0]._len * 1.5), 2, 6) / 2 : B.kind === 'pad' ? clamp(B.n + (S.length > 6 ? 1 : 0), 1, 4) / 2 : clamp(Math.round((B.k * (0.6 + 0.5 * Math.min(P.dens, 1)) + S.length % 3) * (0.45 + 0.55 * LT)), Math.round(2 + 3 * LT), 14);
  let list = (kicks.length >= 2 ? kicks.map(e => ({ ...e })) : handPick(HC, src, k * HC.bars)).sort((a, b) => a.ph - b.ph); if (B.half && list.length > 1) list = list.filter((_, j) => j % 2 === 0);
  const U = handU(list);
  list.forEach((c, j) => {
    const gap = list.length > 1 ? mod(list[(j + 1) % list.length].ph - c.ph, 1) || 1 : 1, u = U(c), nx = list[(j + 1) % list.length];
    if (B.kind === 'acid') { const dg = x => Math.round(U(x) * B.span), slide = gap < 3 * s16 && hashFrac(sig, j, 0x63) < B.slideP, acc = hashFrac(sig, j, 0x62) < B.accP;
      ev.push({ ph: c.ph, w: acc ? 0.85 : 0.55, s: c.s, deg: dg(c), oct: hashFrac(sig, j, 0x61) < B.octP ? 1 : 0, acc, to: slide ? dg(nx) : undefined, len: Math.min(gap, (slide ? 1 + B.gate : B.gate) * s16) }); }
    else ev.push({ ph: c.ph, w: 0.7, s: c.s, deg: j === 0 || B.follow ? 0 : B.pool[Math.min(B.pool.length - 1, Math.floor(u * B.pool.length))], len: B.kind === 'pad' ? gap : Math.min(gap, B.hold * s16) });
  });
  const mv = B.kind === 'acid' ? acidMove(S, sig) : null;
  return { role: 'bass', base: HC.base, period: HC.period, origin: HC.origin, events: ev, ...(mv ? { mv } : {}) };
}
function handSeq(HC, S, P) {
  const Q = MAP.seq, high = S.slice().sort((a, b) => b._hm - a._hm), src = [high[0], high[1] || high[0]], sig = sigOf(src, 0xc7), LT = P.lite ?? 1;
  const pSec = HC.base === 'beat' ? HC.period * 60 / score.tempo : HC.period, s16 = 15 / score.tempo / pSec;
  const k = Q.arp ? (LT < 0.5 ? 6 : 12) : clamp(Math.round((Q.k * (0.6 + 0.5 * Math.min(P.dens, 1)) + S.length % 2) * (0.45 + 0.55 * LT)), Math.round(2 + 3 * LT), 15);
  const list = handPick(HC, src, k * HC.bars).sort((a, b) => a.ph - b.ph), U = handU(list), L = MAP.scale.length, q = x => Math.round(x * L / 7);
  const fig = Q.arp ? [[0, 2, 4, 7, 4, 2], [0, 2, 4, 7], [0, 4, 7, 4, 2, 4, 7, 9]][S.length % 3].map(x => x >= 7 ? L + q(x - 7) : q(x)) : Array.from({ length: 5 + (sig >>> 4) % 3 }, (_, i) => Q.type === 'fm' ? Math.floor(hashFrac(sig, i, 0x69) * 5) - 2 : 0);
  const ev = list.map((c, j) => ({ ph: c.ph, w: 0.45 + 0.3 * c.w, s: c.s, deg: Q.arp ? fig[j % fig.length] : Math.round(U(c) * Q.span) + fig[j % fig.length], len: 0.8 * s16, pan: (j % 2 ? 1 : -1) * Q.pan * (0.4 + 0.6 * hashFrac(sig, j, 0x66)) }));
  return { role: 'seq', base: HC.base, period: HC.period, origin: HC.origin, events: ev };
}
// v57, a test in five maps (MAP.csnd): every drum and synth setting except level follows the drawing. Each setting
// reads one of the nine aspects of the canvas (which one and which way round per map and setting) and moves about its
// own value in the map: times, pitches and amounts by up to about an octave either way, shares (0 to 1) by up to 0.5.
// The range each aspect really covers in ordinary drawings: strokes, amount of line, height, spread of heights, amount of
// pattern, bends, brush size, how alike the colours are, speed of the hand
const CS_R = [[0.07, 0.6], [0.03, 0.5], [0.3, 0.7], [0, 0.6], [0.2, 0.8], [0.05, 0.6], [0.1, 0.7], [0.4, 1], [0.1, 0.7]];
// v78: how each section's drums sound, settled when the section begins (key: map and section; see drumTone)
export const DSEC = new Map();
export const dropDrumTones = () => DSEC.clear();
function canvasSound(f) {
  let i = 0;
  // v60: deeper. Each aspect of the canvas is first stretched over the range ordinary drawings really give (CS_R: an
  // aspect at the low end of its range reads 0, at the high end 1), so a setting now travels its whole way: up to two
  // octaves either side of the map's own value (it was about a third of an octave in practice), or the whole range.
  const x = () => { const h = hash32(MAP.n, 0x5e4e, i++), k = h % 9, R = CS_R[k]; return (clamp((f[k] - R[0]) / (R[1] - R[0]), 0, 1) - 0.5) * ((h >>> 8) & 1 ? 2 : -2); };
  const X = (v, lo = 0, hi = 1e9) => clamp(v * Math.pow(2, 2 * x()), lo, hi), U = v => clamp(v + x(), 0, 1);
  const d = MAP.dr, y = MAP.syn, b = MAP.bass, q = MAP.seq;
  return { f,
    // v78: the drums' settings are read once at the start of each section and held (drumTone in scheduler.js), never live
    dr: { ...d, kick: { ...d.kick, mul: X(d.kick.mul, 1.5, 6), sweep: X(d.kick.sweep, 0.015, 0.16), dec: X(d.kick.dec, 0.12, 0.9), click: X(d.kick.click, 0, 0.5) },
      snare: { ...d.snare, tone: U(d.snare.tone), toneDec: X(d.snare.toneDec, 0.03, 0.3), nDec: X(d.snare.nDec, 0.04, 0.4), nFreq: X(d.snare.nFreq, 700, 6500), nQ: X(d.snare.nQ, 0.4, 3), snap: U(d.snare.snap), rim: U(d.snare.rim), beef: U(d.snare.beef), lp: X(d.snare.lp, 1400, 7000) },
      hat: { ...d.hat, metal: U(d.hat.metal), freq: X(d.hat.freq, 3500, 12000), q: X(d.hat.q, 0.4, 3.5), dec: X(d.hat.dec, 0.015, 0.16), open: X(d.hat.open, 0.1, 0.6) } },
    syn: { ...y, index: X(y.index, 0.4, 6), idxDec: X(y.idxDec, 0.05, 1.5), sus: U(y.sus), att: X(y.att, 0.002, 0.25), hold: U(y.hold), rel: X(y.rel, 0.15, 1.6), dec: X(y.dec, 0.4, 3.2), damp: U(y.damp), morph: X(y.morph, 0.15, 1.6), detune: X(y.detune, 1, 16) },
    bass: !b ? null : b.kind === 'sub' ? { ...b, dec: X(b.dec, 0.2, 1), punch: X(b.punch, 0.1, 1.4) } : b.kind === 'pad' ? { ...b, att: X(b.att, 0.15, 1.4), rel: X(b.rel, 0.4, 2.2), cut: X(b.cut, 120, 700), det: X(b.det, 3, 26), res: X(b.res, 0.5, 5) }
      : { ...b, res: X(b.res, 2, 16), envAmt: X(b.envAmt, 1, 5), dec: X(b.dec, 0.05, 0.4), gate: clamp(b.gate + 0.3 * x(), 0.3, 0.95) },
    seq: q ? { ...q, dec: X(q.dec, 0.04, 0.3), index: X(q.index, 0.6, 7), res: X(q.res, 1.5, 10) } : null,
  };
}
