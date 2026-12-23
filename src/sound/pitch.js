// Pitch: always snaps to octaves (this fixed clashing parts)
import { toneIdx } from '../styles/index.js';
import { MAP, bb } from './maps.js';
import { INST_OCT, SCALE_DEFS } from './vocab.js';
import { world } from '../worlds/index.js';

// v63, borrowed chords: while a chord taken from the parallel scale is in force (major for a minor scale, minor for a
// major one, same key note, same number of notes), every part reads that scale. CUR is set by the scheduler for the
// note it is about to play (useBeat) and cleared after it.
const PAR = { 0: 1, 1: 0, 3: 0, 4: 1, 6: 0, 7: 8, 8: 7, 9: 7 };
export const parallel = () => { const i = SCALE_DEFS.indexOf(MAP.scale); return PAR[i] != null ? SCALE_DEFS[PAR[i]] : null; };
let CUR = null;
export const useBeat = beat => { const c = beat == null ? null : chordAt(beat); CUR = c && c.sc ? c.sc : null; };
export function scaleMidi(deg, base) { const sc = CUR || MAP.scale, L = sc.length, o = Math.floor(deg / L); return 12 * Math.round(base / 12) + MAP.root + 12 * o + sc[deg - o * L]; }
// Active notes (MAP.harm): which of the scale's degrees are in play at this beat, and the nearest one to d.
const sets = new Map();
function activeSet(step, L) {
  const key = step.r + ':' + step.size + ':' + MAP.scale.join();
  let set = sets.get(key);
  if (!set) {
    const count = Math.min(L, 3 + Math.round(step.size * (L - 3))), root = Math.floor(step.r * L) % L;
    set = new Set();
    // stacked from the step's first note, every other degree (thirds in a seven-note scale), then the gaps
    // v83: never the three notes of a diminished triad in one set (stacking thirds from some degrees made exactly that)
    const sc = MAP.scale, dim = d => { const on = new Set([...set].map(x => (((sc[x] - sc[d]) % 12) + 12) % 12)); return (on.has(3) && (on.has(6) || on.has(9))) || (on.has(6) && on.has(9)); };
    for (let k = 0, d = root; set.size < count && k < 4 * L; k++) { if (!set.has(d) && !dim(d)) set.add(d); d = (d + (set.size < Math.ceil(L / 2) + 1 ? 2 : 1)) % L; }
    for (let k = 0; k < L && set.size < count; k++) { const d = (root + k) % L; if (!dim(d)) set.add(d); }
    sets.set(key, set);
  }
  return set;
}
// Chords (v45, MAP.chords): the progression the drawing has chosen (set by rearrange). Roots and chord shapes are kept
// as steps of a seven-note scale and fitted to whatever scale is selected when they are read.
let PROG = null;
const pcache = new Map();
export const setProg = p => { PROG = p; pcache.clear(); };
export function chordAt(beat) {
  if (!PROG || beat == null || world().legacy) return null;
  const n = PROG.list.length, k = ((Math.floor(beat / bb() / PROG.bars + 1e-6) % n) + n) % n, L = MAP.scale.length, key = k + ':' + L;
  let c = pcache.get(key);
  if (!c) {
    const q = x => Math.round(x * L / 7), ch = PROG.list[k], r = q(ch.r) % L, root = r > L / 2 ? r - L : r;
    // v46: a note a semitone from one already in the chord is left out (a flat ninth, a sixth beside the fifth, a
    // flat second in a suspended chord). The root, fifth and third are placed first. A major seventh stays.
    const alt = ch.alt ? parallel() : null, sc = alt || MAP.scale, semi = d => 12 * Math.floor(d / L) + sc[((d % L) + L) % L], kept = [], rank = x => x === 0 ? 0 : x === 4 ? 1 : x === 2 ? 2 : 3;
    for (const x of [...ch.steps].sort((a, b) => rank(a) - rank(b))) {
      const d = root + q(x), pc = ((semi(d) % 12) + 12) % 12;
      if (kept.some(k => k.d === d)) continue;
      if (kept.some(k => { const g = (((pc - k.pc) % 12) + 12) % 12; return (g === 1 || g === 11) && !(x === 6 && k.x === 0 && g === 11); })) continue;
      if (kept.some(k => (((pc - k.pc) % 12) + 12) % 12 === 6)) continue;   // v58: nor a note a tritone from one already there (no diminished sound inside any chord)
      kept.push({ d, pc, x });
    }
    // v53: never a dominant seventh (major third with a minor seventh over the root): the seventh is left out
    { const r0 = kept.find(k => k.x === 0), iv = k => r0 ? (((k.pc - r0.pc) % 12) + 12) % 12 : -1; if (kept.some(k => iv(k) === 4)) { const i = kept.findIndex(k => iv(k) === 10); if (i >= 0) kept.splice(i, 1); } }
    let degs = kept.map(k => k.d).sort((a, b) => a - b);
    for (let i = 0; i < ch.inv && degs.length > 2; i++) degs = [...degs.slice(1), degs[0] + L];
    const set = new Set(degs.map(d => ((d % L) + L) % L));
    if (PROG.loose && semi(root + 1) - semi(root) === 2) set.add((((root + 1) % L) + L) % L);   // only a whole step above the root
    // triad: the root, third and fifth alone (MAP.strict: what the melody parts may land on); pcs: every chord note as a pitch class
    const tri = new Set(kept.filter(k => k.x === 0 || k.x === 2 || k.x === 4).map(k => ((k.d % L) + L) % L));
    pcache.set(key, c = { root, degs, set, tri: tri.size >= 2 ? tri : set, pcs: new Set(kept.map(k => (((k.pc + MAP.root) % 12) + 12) % 12)), ...(alt ? { sc: alt } : {}) });
  }
  return c;
}
// v63 (MAP.strict, map 022): the melody parts keep to the chord's root, third and fifth (set by the scheduler per note)
let STRICT = false;
export const setStrict = v => { STRICT = v; };
const nearest = (set, d, L) => { for (let k = 0; k < L; k++) for (const o of k ? [-k, k] : [0]) if (set.has((((d + o) % L) + L) % L)) return d + o; return d; };
export function activeDeg(d, beat) {
  const ch = chordAt(beat);
  if (ch) return nearest(STRICT ? ch.tri : ch.set, d, MAP.scale.length);   // chords come before active notes
  const H = MAP.harm;
  if (!H || beat == null || world().legacy) return d;
  const L = MAP.scale.length, set = activeSet(H.steps[((Math.floor(beat / bb() / H.bars) % H.steps.length) + H.steps.length) % H.steps.length], L);
  for (let k = 0; k < L; k++) for (const o of k ? [-k, k] : [0]) if (set.has((((d + o) % L) + L) % L)) return d + o;
  return d;
}
// v57, the low register (under G3, midi 55): with a chord progression, low notes keep to the chord's root and fifth,
// and one in four may take the third (u: a seeded number per note)
export const LOW = 55;
export function lowDeg(d, beat, u) {
  const ch = chordAt(beat);
  if (!ch) return activeDeg(d, beat);
  const L = MAP.scale.length, q = x => Math.round(x * L / 7), m = x => ((x % L) + L) % L, set = new Set([m(ch.root), m(ch.root + q(4))]);
  if (u < 0.25) set.add(m(ch.root + q(2)));
  return nearest(set, d, L);
}
// k: a step up or down to try instead (when a low note would sit too close to one still sounding); low: the note's seeded number
export function lineNote(ev, inst, beat, k = 0, low = null) {
  const L = MAP.scale.length, cm = MAP.colorMod[toneIdx(ev.s) % 7];
  const d = Math.round((MAP.invert ? 1 - ev.h : ev.h) * MAP.span) + cm.deg + (cm.oct + (ev.oct || 0)) * L + (ev.shift || 0) + k, base = MAP.low + 12 * (MAP.instOct && MAP.instOct[inst] != null ? MAP.instOct[inst] : INST_OCT[inst] || 0);
  const m = scaleMidi(activeDeg(d, beat), base);
  if (low != null && m < LOW) return scaleMidi(lowDeg(d, beat, low), base);
  return m;
}
