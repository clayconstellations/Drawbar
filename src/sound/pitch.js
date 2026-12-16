// Pitch: always snaps to octaves (this fixed clashing parts)
import { toneIdx } from '../styles/index.js';
import { MAP } from './maps.js';
import { INST_OCT } from './vocab.js';
import { world } from '../worlds/index.js';

export function scaleMidi(deg, base) { const sc = MAP.scale, L = sc.length, o = Math.floor(deg / L); return 12 * Math.round(base / 12) + MAP.root + 12 * o + sc[deg - o * L]; }
// Active notes (MAP.harm): which of the scale's degrees are in play at this beat, and the nearest one to d.
const sets = new Map();
function activeSet(step, L) {
  const key = step.r + ':' + step.size + ':' + L;
  let set = sets.get(key);
  if (!set) {
    const count = Math.min(L, 3 + Math.round(step.size * (L - 3))), root = Math.floor(step.r * L) % L;
    set = new Set();
    // stacked from the step's first note, every other degree (thirds in a seven-note scale), then the gaps
    for (let k = 0, d = root; set.size < count && k < 4 * L; k++) { if (!set.has(d)) set.add(d); d = (d + (set.size < Math.ceil(L / 2) + 1 ? 2 : 1)) % L; }
    for (let d = root; set.size < count; d = (d + 1) % L) set.add(d);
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
  const n = PROG.list.length, k = ((Math.floor(beat / 4 / PROG.bars + 1e-6) % n) + n) % n, L = MAP.scale.length, key = k + ':' + L;
  let c = pcache.get(key);
  if (!c) {
    const q = x => Math.round(x * L / 7), ch = PROG.list[k], r = q(ch.r) % L, root = r > L / 2 ? r - L : r;
    let degs = [...new Set(ch.steps.map(x => root + q(x)))].sort((a, b) => a - b);
    for (let i = 0; i < ch.inv && degs.length > 2; i++) degs = [...degs.slice(1), degs[0] + L];
    const set = new Set(degs.map(d => ((d % L) + L) % L));
    if (PROG.loose) set.add((((root + 1) % L) + L) % L);
    pcache.set(key, c = { root, degs, set });
  }
  return c;
}
const nearest = (set, d, L) => { for (let k = 0; k < L; k++) for (const o of k ? [-k, k] : [0]) if (set.has((((d + o) % L) + L) % L)) return d + o; return d; };
export function activeDeg(d, beat) {
  const ch = chordAt(beat);
  if (ch) return nearest(ch.set, d, MAP.scale.length);   // chords come before active notes
  const H = MAP.harm;
  if (!H || beat == null || world().legacy) return d;
  const L = MAP.scale.length, set = activeSet(H.steps[((Math.floor(beat / 4 / H.bars) % H.steps.length) + H.steps.length) % H.steps.length], L);
  for (let k = 0; k < L; k++) for (const o of k ? [-k, k] : [0]) if (set.has((((d + o) % L) + L) % L)) return d + o;
  return d;
}
export function lineNote(ev, inst, beat) {
  const L = MAP.scale.length, cm = MAP.colorMod[toneIdx(ev.s) % 7];
  const d = Math.round((MAP.invert ? 1 - ev.h : ev.h) * MAP.span) + cm.deg + (cm.oct + (ev.oct || 0)) * L + (ev.shift || 0);
  return scaleMidi(activeDeg(d, beat), MAP.low + 12 * (INST_OCT[inst] || 0));
}
