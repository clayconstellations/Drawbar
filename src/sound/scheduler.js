// Scheduling: schedule() every 25 ms with 120 ms lookahead. Density = Euclidean thinning, Probability = seeded hash.
import { MATS, toneIdx } from '../styles/index.js';
import { dyeLevel } from '../render/dye.js';
import { disLevel } from '../render/dissolve.js';
import { fs, rawH } from '../canvas/index.js';
import { clamp, fold, hash32, hashFrac, lerp, mod, mtof, mulberry32 } from '../core/math.js';
import { dissolving, live, prefs, score } from '../core/state.js';
import { audioOffset, audioReady, beatAt, lastEnd, paused, pausedTotal, playing, rotAt, secAt, sessionNow, setLastEnd } from '../core/transport.js';
import { ARR, DSEC, LANES, THIN_MV, euclid, resting, tubeFeed } from './arranger.js';
import { actx, spaceAmt, toneEnv, trkGain } from './graph.js';
import { GHOSTS, bassVoice, cutNotes, drumHit, seqVoice, setCut, setDz, swellVoice, voice, voicesNow } from './instruments.js';
import { MAP, SND, bb } from './maps.js';
import { N } from './nodes.js';
import { LOW, activeDeg, chordAt, lineNote, scaleMidi, setStrict, useBeat } from './pitch.js';
import { TOOL } from '../core/tools.js';
import { world } from '../worlds/index.js';
import { notePulse } from './pulse.js';
import { midiClock, midiDrum, midiKnobs, midiNote } from './midi.js';

// v53, the acid filter's slow moves (lane.mv, from acidMove in arranger.js): hold a level for a section, sweep to the
// next over a section, hold that, and so on round; a pure function of the beat, so it never jumps
function moveAt(M, beat) {
  let b = mod(beat, M.total), i = 0;
  while (b >= M.secs[i]) b -= M.secs[i++];
  const K = M.lv.length, a = M.lv[(i >> 1) % K], v = i % 2 ? a + (M.lv[((i >> 1) + 1) % K] - a) * (b / M.secs[i]) : a;
  return { c: M.what !== 1 ? v : 0, e: M.what !== 0 ? v : 0 };
}
// v57: the acid filter never jumps. Its place follows moveAt at a limited pace (the full range takes 8 bars), so a
// new drawing, a new section plan or a rest (maps where the acid takes turns) is always glided into, never cut to.
let mvS = null;
function mvSmooth(M, beat) {
  const tg = moveAt(M, beat);
  if (!mvS || mvS.n !== MAP.n || beat < mvS.b) { mvS = { n: MAP.n, b: beat, c: tg.c, e: tg.e }; return tg; }
  const lim = Math.min((beat - mvS.b) / 16, 0.12);
  mvS.c += clamp(tg.c - mvS.c, -lim, lim); mvS.e += clamp(tg.e - mvS.e, -lim, lim); mvS.b = beat;
  return { c: mvS.c, e: mvS.e };
}
// v61 (MAP.norep: maps 612, 968): no part plays the same note twice running. The lines count as one part (whichever
// voice plays), the busy synth as another; a repeat moves a scale step up or down (seeded), or rests. Bass is left alone.
// v62: per instrument, and a note may come back only after two different notes: a new note that matches either of the
// instrument's last two moves one or two scale steps (seeded which way first), or rests.
let nrS = { n: -1 };
function noRep(key, m, f, idx) {
  if (nrS.n !== MAP.n) nrS = { n: MAP.n };
  const h = nrS[key] || (nrS[key] = []);
  const deep = typeof MAP.norep === 'number' ? MAP.norep : 2;   // v72 (map 015): how many notes back (4 there)
  if (h.includes(m)) { const d = hashFrac(MAP.n, idx, m, 0xa9) < 0.5 ? 1 : -1; m = (deep > 2 ? [d, -d, 2 * d, -2 * d, 3 * d, -3 * d, 4 * d, -4 * d] : [d, -d, 2 * d, -2 * d]).map(f).find(x => x != null && !h.includes(x)) ?? null; }
  if (m != null) { h.push(m); if (h.length > deep) h.shift(); }
  return m;
}
// v62 (MAP.hocket: maps 501, 924, an experiment): the synths take turns, one note each, and never sound together. The
// parts are each line voice that has notes, the busy synth and the acid line, in that order. A note is played only
// if it belongs to the part whose turn it is and the last note has ended; then the turn passes on. Notes are cut to half
// a beat at most (hocketDur). If the part whose turn it is stays silent for half a beat, any other part may take
// the turn (the last two to play only after two beats).
let hkS = { n: -1 };
const hkPart = e => 'i' + (e.inst || MAP.voices[e.vi || 0]);   // v63: a part is an instrument (two voices on the same instrument are one part); a sub or dark pad stays outside
function hocket(lane, ev, t) {
  if (hkS.n !== MAP.n || hkS.arr !== ARR) {
    const ps = new Set(); for (const l of LANES) { if (l.role === 'seq') ps.add('seq'); else if (l.role === 'bass') { if (!l.b2 && MAP.bass && MAP.bass.kind === 'acid') ps.add('bass'); } else if (l.role !== 'drums' && l.role !== 'swell' && l.role !== 'chord') for (const e of l.events) if (e.vi != null) ps.add(hkPart(e)); }
    const parts = [...new Set(MAP.voices.map(v => 'i' + v)), 'seq', 'bass'].filter(p => ps.has(p)), same = hkS.n === MAP.n, cur = same && hkS.parts ? hkS.parts[hkS.i] : null;
    hkS = { n: MAP.n, arr: ARR, parts, i: Math.max(0, parts.indexOf(cur)), until: same ? hkS.until || 0 : 0, last: same ? hkS.last || 0 : 0, lp: same ? hkS.lp : null, lp2: same ? hkS.lp2 : null };
  }
  const p = lane.role === 'seq' ? 'seq' : lane.role === 'bass' ? 'bass' : hkPart(ev), k = hkS.parts.indexOf(p), bs = 60 / score.tempo;
  if (k < 0 || t < hkS.until - 0.004) return false;
  const wait = (t - hkS.last) / bs;   // out of turn: after half a beat any other synth may take it, after two beats the same one may
  if (k !== hkS.i && (wait < 0.5 || ((p === hkS.lp || (p === hkS.lp2 && hkS.parts.length > 2)) && wait < 2))) return false;   // neither of the last two to play, so a busy part cannot take every other note
  hkS.i = (k + 1) % hkS.parts.length; hkS.last = t; hkS.lp2 = hkS.lp; hkS.lp = p;
  return true;
}
// v89 (MAP.hkMute, five maps): while one synth's note sounds nothing else of the synths is heard: at the note's start
// whatever still rings is shut, and every wet return (reverb, echo, granular, shimmer, smear, octave copies, grain
// texture: N.wetDuck) is shut for as long as the note lasts. The effects are shared by the synths, so a note's own
// echo and reverb are shut with the others' while it sounds; they are heard in the gaps between notes.
const hocketDur = (t, d) => { const x = Math.min(d, 30 / score.tempo); hkS.until = t + x;
  if (MAP.hkMute && N.wetDuck && !world().legacy) { const g = N.wetDuck.gain, a = Math.max(actx.currentTime, t - 0.008); cutNotes(a); g.setTargetAtTime(0, a, 0.0025); g.setTargetAtTime(1, t + x + 0.012, 0.02); }
  return x; };
// v57, the low register (under G3): two notes that sound together there are the same note or at least a minor third
// apart. A new low note that would sit closer to one still sounding tries the steps around it; if none is clear it rests.
const lows = [];
// v83: no note may complete a diminished triad (two minor thirds stacked, in any order) with what is sounding or has only just
// stopped, whichever parts the three notes come from. RING: every pitched note played, held half a beat past its end.
let RING = [], ringN = -1;
const ring = (m, t, dur) => { RING.push({ p: mod(Math.round(m), 12), on: t, end: t + dur + 30 / score.tempo }); };
function dims(m, t, dur) {
  if (ringN !== MAP.id) { ringN = MAP.id; RING = []; }
  RING = RING.filter(x => x.end > t - 0.5);
  const on = new Set(), p = mod(Math.round(m), 12); for (const x of RING) if (x.end > t && x.on < t + dur) on.add(mod(x.p - p, 12));
  return (on.has(3) && on.has(6)) || (on.has(3) && on.has(9)) || (on.has(6) && on.has(9));
}
// The nearest scale step that is clear (null: the note rests)
function noDim(mk, t, dur) { for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4]) { const m = mk(k); if (m != null && !dims(m, t, dur)) return m; } return null; }
function lowClear(mk, t, dur) {
  for (let i = lows.length - 1; i >= 0; i--) if (lows[i].end <= t) lows.splice(i, 1);
  for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4]) { const m = mk(k); if (lows.every(n => n.m === m || Math.abs(n.m - m) >= 3) && !dims(m, t, dur)) { if (m < LOW + 3) lows.push({ m, end: t + dur }); return m; } }
  return null;
}
// v58: the Play pane's track levels (prefs.trk; the bass has its own bus, see applyVolumes)
const trk = k => trkGain(k);
// v63: while a borrowed chord is in force every part reads the parallel scale (useBeat), and in MAP.strict maps the
// melody parts keep to the chord's root, third and fifth
// v64, MAP.mov: where the moving strokes with this job are right now, -1 to 1 (0 when there are none). A loop: how
// high its tip is at this moment of its trip; a ripple: the wave it sways on. So what is heard is what is seen moving.
// v78: how a drum sounds now. The sound is settled once per section of 8, 16 or 32 bars (the map picks which) from the map,
// the section and what is on the canvas as it begins, then held until the next one: drawing never moves it in between.
// The kick and the snare keep their pitch.
// v80: 32 bars never holds for the whole kit: one to three of its pieces keep sections of 8 or 16 of their own (0x5e71).
function drumTone(m, S) {
  const n = MAP.dn ?? MAP.n, h32 = hash32(n, 0x5e6c), sec0 = h32 % 3 < 2 ? [8, 16][h32 % 3] : (h32 >>> 8) % 8 === 0 ? 32 : [8, 16][(h32 >>> 12) & 1], hp = hash32(n, 0x5e71), sec = sec0 === 32 && ((1 + hp % 14) >> m.pc) & 1 ? [8, 16][(hp >>> (8 + m.pc)) & 1] : sec0, at = Math.floor((beatAt(S) + 1e-6) / (bb() * sec)), key = MAP.id + ':' + sec + ':' + at;
  let D = DSEC.get(key);
  if (!D) {
    const g = (ARR && ARR.dsig) || 0, r = (...a) => hashFrac(n, 0x5e6c, g, mod(at, 4), ...a);
    // ghost snares: a map has three ways of playing them, and a section takes one (GHOSTS in instruments.js), always short
    const h = hash32(n, 0x5e6f), kind = MAP.gk ?? (h % GHOSTS + [0, 1, 3][Math.floor(r(9) * 3)]) % GHOSTS;   // v79: MAP.gk: one way of playing them, always
    D = { dr: SND && SND.dr, t: [0, 1, 2, 3].map(i => ({ tn: i > 1 ? Math.pow(2, (r(i, 1) - 0.5) * 0.6) : 1, dc: 0.7 + 0.7 * r(i, 2) })), hd: r(7), g: { kind, len: MAP.gkLen ?? 0.4 + 0.4 * r(10), u: r(11) } };
    if (DSEC.size > 8) DSEC.delete(DSEC.keys().next().value);
    DSEC.set(key, D);
  }
  return { ...D.t[m.pc], dr: D.dr, hd: D.hd, g: m.ghost ? D.g : null, rl: m.rl };
}
// v79: each Materials brush does something of its own to the melody notes read from it. The same in every map; how strongly
// is the map's (salt 0x5e70). It never touches which instrument plays, nor bass, chords, busy synth or drums.
//   Cloud: fades in, more reverb. Slime: slides in from its last note. Fur: two or three quick soft repeats. Mochi: repeats that
//   get closer together, like a ball coming to rest. Honey: a little late, and hangs on. Chrome: hits harder, with a short
//   bright octave on top. Matte: short, muted, past the effects. Pearl: a second note in harmony.
const ACTS = { 'Cloud': 0, 'Slime': 1, 'Fur': 2, 'Mochi': 3, 'Honey': 4, 'Paste chrome': 5, 'Paste matte': 6, 'Paste pearl': 7 };
const FADE = { wood: 0.09, pluck: 0.2, spluck: 0.2, ssaw: 0.2, eplk: 0.12, bpluck: 0.09, bpluck2: 0.09, piano: 0.24, wave: 0.2, wt: 0.2 };
let slideS = { n: -1 }, extra = [];
// Extra notes (repeats, octaves, harmonies) are limited to ten a beat, and none are added while many voices already ring
function room(t, bs) { extra = extra.filter(x => x > t - bs && x < t + 8 * bs); if (extra.length >= 10 || voicesNow() > 30) return false; extra.push(t); return true; }
export function brushNote(act, o) {
  const { ev, inst, hz, midi, t, w, lvl, dur, bright, cut, noteAt } = o, a = 0.55 + 0.45 * (hash32(MAP.n, 0x5e70, act) % 256) / 255, bs = 60 / score.tempo, ch = ev.vi || 0;
  const put = (f, at, ww, d, br, A, pan = ev.pan) => voice(inst, f, at, ww * lvl, d, pan, br, ev.s, cut, A);
  const more = (m, at, ww, d, br, A, pan) => { if (!room(at, bs)) return; midiNote(ch, m, ww, at, d); put(fold(mtof(m)), at, ww, d, br, A, pan); };
  const short = MAP.hocket || MAP.mono;   // one note at a time: repeats stay inside the note's own time
  if (act === 0) return void put(hz, t, w * 1.35, Math.max(dur, 0.5), bright * 0.85, { fade: (FADE[inst] || 0.35) * (0.6 + 0.6 * a), dec: FADE[inst] ? 1.7 : 1.2, rev: 0.5 * a * (MAP.revAmt || 1) });
  if (act === 1) {
    const p = slideS.n === MAP.n && t - slideS.t < 4 * bs && t > slideS.t ? 1200 * Math.log2(slideS.hz / hz) : 0; slideS = { n: MAP.n, hz, t };
    return void put(hz, t, w, Math.max(dur, 0.25), bright, Math.abs(p) > 1 ? { from: clamp(p, -1200, 1200), slide: 0.1 + 0.14 * a } : null);
  }
  if (act === 2 || act === 3) {
    const at = act === 2 ? [1, 2, 3].slice(0, a > 0.75 ? 3 : 2).map(k => k / 8) : [0.38, 0.66, 0.85, 0.97].map(x => x * (short ? 0.42 : 0.7 + 0.5 * a)), lv = act === 2 ? [0.55, 0.38, 0.25] : [0.58, 0.4, 0.27, 0.17];
    const slow = inst === 'pad' ? 0.45 : (inst === 'fm' || inst === 'add') && MAP.syn.att > 0.06 ? MAP.syn.att : 0;
    if (slow) { const l = at[at.length - 1] * bs; return void put(hz, t, w * 1.5, slow + l + 0.1, bright, { pulse: at.map((x, i) => [t + slow + x * bs, Math.min(1, lv[i] * 1.3)]) }); }   // a voice that speaks slowly cannot repeat fast: its one held note pulses
    put(hz, t, w * 1.1, Math.min(dur, at[0] * bs * 1.5), bright, { dec: 0.6 });
    // where a note may not come back at once (MAP.norep) the repeats climb the scale instead
    at.forEach((x, i) => more(MAP.norep ? noteAt(2 * (i + 1)) : midi, t + x * bs, w * lv[i], 0.12, bright * (0.85 - 0.1 * i), { dec: 0.4 }));
    return;
  }
  if (act === 4) return void put(hz, t + clamp(bs * 0.2, 0.06, 0.14) * a, w, short ? dur : dur * (1.6 + a), bright * 0.9, { dec: short ? 1 : 1.5 + 0.6 * a });
  if (act === 5) { put(hz, t, w * 1.25, dur, bright * 1.35); if (hz < 1300) more(midi + 12, t, w * (0.3 + 0.25 * a), Math.min(dur, 0.25), bright * 1.6, { dec: 0.5 }); return; }
  if (act === 6) return void put(hz, t, w * 1.2, Math.min(dur, 0.12), bright * 0.7, { dec: 0.5 - 0.22 * a, lp: clamp(hz * 3, 350, 2600), dry: true });
  // Pearl: the nearest scale note above that makes a third, fourth, fifth or sixth (a fifth or more down low)
  const ks = [[2, 4, 3, 5], [4, 2, 5, 3], [5, 2, 4, 3]][hash32(MAP.n, 0x5e70, 9) % 3], m2 = ks.map(k => noteAt(k)).find(m => m != null && (midi < LOW + 5 ? [7, 8, 9] : [3, 4, 5, 7, 8, 9]).includes(Math.round(m - midi)) && !dims(m, t, dur));
  if (m2 != null) ring(m2, t, dur);
  put(hz, t, w * 0.9, dur, bright);
  if (m2 != null) more(m2, t + 0.012, w * (0.45 + 0.25 * a), dur, bright, null, clamp(-(ev.pan || 0) + 0.15, -1, 1));
}
function movAt(job, S) {
  const L = ARR && ARR.movers && ARR.movers[job];
  if (!L || !L.length) return 0;
  let v = 0;
  for (const m of L) {
    if (!m.loop) { v += Math.sin(Math.PI * 2 * m.s._rate * S); continue; }
    const ph = mod(((m.base === 'beat' ? beatAt(S) : S) - m.origin) / m.period, 1) * m.s._dur, P = m.s.pts;
    let lo = 0, hi = P.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (P[mid][2] < ph) lo = mid + 1; else hi = mid; }
    v += 2 * rawH(P[lo][0], P[lo][1]) - 1;
  }
  return clamp(v / Math.sqrt(L.length), -1, 1);
}
// v64: where the scale changes (into or out of a borrowed chord), the beat of the next such change after bt, or null
function scaleTurn(bt) {
  const G = ARR && ARR.prog;
  if (!G || !G.list.some(c => c.alt)) return null;
  const span = bb() * G.bars, nb = (Math.floor(bt / span + 1e-6) + 1) * span, a = chordAt(bt + 0.02), b = chordAt(nb + 0.02);
  return a && b && (a.sc || null) !== (b.sc || null) ? nb : null;
}
// v64: a kick and a snare never sound at the same moment, whatever lane they come from (the arranger already keeps
// them apart inside the drum pattern; this also covers drums triggered by moving strokes)
const ksLast = [-9, -9];
export function playEvent(lane, ev, S) {
  if (world().legacy) return play(lane, ev, S);
  if (lane.role === 'drums') {
    if (ev.piece < 2) { const at = S + pausedTotal - audioOffset; if (Math.abs(at - ksLast[1 - ev.piece]) < 0.03 || Math.abs(at - ksLast[ev.piece]) < 0.03) return;   /* v83: nor the same drum twice at once */ ksLast[ev.piece] = at; }
    return play(lane, ev, S);
  }
  const bt = beatAt(S), nb = lane.role === 'swell' ? null : scaleTurn(bt);
  useBeat(bt + 0.02); setStrict(!!MAP.strict && lane.role !== 'bass' && lane.role !== 'chord' && lane.role !== 'swell');
  if (nb != null) setCut(S + pausedTotal - audioOffset + (nb - bt) * 60 / score.tempo);
  try { play(lane, ev, S); } finally { useBeat(null); setStrict(false); setCut(null); setDz(null); }
}
// v64: as a borrowed chord arrives or leaves, the wet returns (reverb, echoes, granular, shimmer, smear, copies) dip to
// nothing and come back slowly (most of the way in three or four beats), so the old scale's tails do not ring over the new one
let cdDone = -1, cdLast = 0;
export function scheduleChordDuck(B0, B1) {
  if (B0 < cdLast) cdDone = -1;
  cdLast = B0;
  const G = ARR && ARR.prog;
  if (world().legacy || !G || !N.wetDuck || !G.list.some(c => c.alt)) return;
  const span = bb() * G.bars, bs = 60 / score.tempo;
  for (let k = Math.ceil(B0 / span - 1e-6); k * span < B1; k++) {
    if (k <= cdDone) continue;
    cdDone = k;
    const a = chordAt(k * span - 0.5), b = chordAt(k * span + 0.02);
    if (!a || !b || (a.sc || null) === (b.sc || null)) continue;
    const t = secAt(k * span) + pausedTotal - audioOffset, g = N.wetDuck.gain;
    if (t < actx.currentTime + 0.04) continue;
    g.setValueAtTime(1, t - 0.035); g.linearRampToValueAtTime(0, t - 0.005); g.setValueAtTime(0, t + 0.25 * bs); g.setTargetAtTime(1, t + 0.25 * bs, Math.min(1.5, 0.3 * span) * bs);   // v73: back over about three times as long (was 0.45 of a beat)
  }
}
function play(lane, ev, S) {
  const at = S + pausedTotal - audioOffset;
  if (at < actx.currentTime - 0.02) return;
  const t = Math.max(at, actx.currentTime);
  notePulse(S, ev.w, lane.role === 'drums', ev.s && ev.s.id);   // for visuals that react to the music
  // v65 (Water): a note is as loud as what is left of the dye it is read from
  // v68: the same for any still mark while Dissolve is on
  if (ev.s && ev.s.pts && MATS[ev.s.color] && !MATS[ev.s.color].dye && !MATS[ev.s.color].under && dissolving() && TOOL[ev.s.tool].kind === 'static') {
    // v69 (MAP.dz): what the mark's going does to its notes: 0 they fade; 1 a low-pass closes on them; 2 a high-pass
    // rises through them; 3 more and more of them drop out (seeded per note); 4 the dry sound leaves, reverb and echo stay.
    // v70: every kind acts on every part read from the mark (lines, chords, bass, busy synth, drums, swells): setDz
    // tells the instruments, which each put the filter or the sends on their own output (cleared in playEvent).
    const lv = disLevel(ev.s, S); if (lv < 0.03) return;
    const k = MAP.dz || 0;
    if (k === 3) { if (lv < 1 && hashFrac(ev.s.id, Math.round(beatAt(S) * 16), 0x5e5f) > lv) return; }
    else if (k) { ev = { ...ev, w: ev.w * Math.min(1, lv / 0.15) }; if (lv < 1) setDz({ k, lv }); }
    else ev = { ...ev, w: ev.w * lv };
  }
  if (ev.s && ev.s.pts && MATS[ev.s.color] && MATS[ev.s.color].dye) { const lv = dyeLevel(ev.s, S); if (lv < 0.03) return; ev = { ...ev, w: ev.w * lv }; }
  if (lane.role === 'drums') {
    let tw = world().legacy || lane.k2 ? ev.tw : drumTone(ev.tw || { pc: ev.piece }, S);
    // v56 (map 429, MAP.hx.tmod): the hats' tone drifts: pitch on a 13-bar wave, how metallic on a 19-bar one
    if (ev.piece === 2 && !world().legacy && MAP.hx && MAP.hx.tmod) { const b = beatAt(S), o = tw || { tn: 1, dc: 1 }; tw = { ...o, tn: o.tn * Math.pow(2, 0.45 * Math.sin(Math.PI * 2 * b / 52)), mt: 0.35 * Math.sin(Math.PI * 2 * b / 76) }; }
    // v68 (hx.dcMod): sample and hold on the hats' length: a new value on every hit (seeded by where the hit falls), as deep as the drawing set
    if (ev.dcr && !world().legacy) { const o = tw || { tn: 1, dc: 1 }; tw = { ...o, dc: o.dc * Math.pow(2, 2.6 * (ev.dcr >= 1 || o.hd == null ? 1 : 0.3 + 0.7 * o.hd) * (hashFrac(MAP.n, Math.round(beatAt(S) * 16), 0x5e5c) - 0.5)) }; }
    if ((ev.rt || ev.rd) && !world().legacy) { const o = tw || { tn: 1, dc: 1 }; tw = { ...o, tn: o.tn * (ev.rt || 1), dc: o.dc * (ev.rd || 1) }; }   // v89: a ratchet hit's own tuning and length
    midiDrum(ev.piece, t, ev.w, ev.open); drumHit(ev.piece, t, ev.w, ev.open, tw, Math.round(beatAt(S) * 16), lane.k2 ? ev.k2 : null); return;
  }
  const pSec = lane.base === 'beat' ? lane.period * 60 / score.tempo : lane.period;
  if (lane.role === 'swell') {
    const W = ev.sw || MAP.swell, L = MAP.scale.length, beat = beatAt(S + ev.len * pSec);   // the notes in play where it lands
    useBeat(beat + 0.02);
    // v58: no note a tritone from one already in the swell (stacked thirds on some degrees made a diminished chord: map 609)
    const sm = []; for (const d of ev.degs) { const m = scaleMidi(activeDeg(d, beat), MAP.low + 12 * W.oct); if (!sm.some(o => mod(m - o, 12) === 6) && (world().legacy || !dims(m, t, ev.len * pSec))) sm.push(m); }
    if (!sm.length) return;
    if (!world().legacy) sm.forEach(m => ring(m, t, ev.len * pSec));
    swellVoice(W, sm.map(mtof), t, ev.len * pSec, ev.w * trk('swell'), 60 / score.tempo);
    return;
  }
  if (lane.role === 'chord') {
    // v45: the chord in force at this beat, in the map's chord instrument (MIDI channel 8)
    const C = MAP.chords, ch = chordAt(beatAt(S) + 0.02), L = MAP.scale.length;
    if (!C || !ch) return;
    const base = 48 + 12 * C.oct + (C.style === 'arp' ? 12 : 0), nn = ch.degs.length, dur = clamp(ev.len * pSec, 0.1, 12), bright = ARR.P.bright * toneEnv(C.inst);
    const degs = ev.ai != null ? [ch.degs[ev.ai % nn] + L * Math.floor(ev.ai / nn)] : ch.degs, vel = ev.w * trk('chord') * C.lvl * (C.inst === 'pad' || C.inst === 'piano' ? 0.62 : 0.5) / Math.sqrt(degs.length);   // v51: piano chords about 2 dB up (map 901)
    // v57: chord notes in the low register that sit closer than a minor third to another go up an octave
    const cm = degs.map(d => scaleMidi(d, base)), cm2 = world().legacy ? cm : cm.map((m, i) => m < LOW && cm.some((o, j) => j !== i && Math.abs(o - m) > 0 && Math.abs(o - m) < 3) ? m + 12 : m);
    degs.forEach((d, i) => {
      const hz = mtof(cm2[i]), tn = t + (ev.strum || 0) * i;
      if (!world().legacy) { if (i && dims(cm2[i], tn, dur)) return; ring(cm2[i], tn, dur); }
      midiNote(7, 69 + 12 * Math.log2(hz / 440), ev.w, tn, dur);
      voice(C.inst, hz, tn, vel, dur, degs.length > 1 ? (i / (degs.length - 1) - 0.5) * 2 * C.spread : 0, bright, ev.s);
    });
    return;
  }
  if (lane.role === 'bass' || lane.role === 'seq') {
    // v42: the bass (MIDI channel 6) and the busy synth (channel 7), from scale steps counted up from the key note
    const bass = lane.role === 'bass', B = bass ? (lane.b2 ? MAP.bass2 : (SND && SND.bass) || MAP.bass) : (SND && SND.seq) || MAP.seq, L = MAP.scale.length, beat = beatAt(S), base = bass ? (B.kind === 'sub' ? 24 : B.kind === 'pad' ? (B.up ? 36 : 24) : 36 + 12 * B.oct) : MAP.low + 12 + (B.type === 'fm' ? 12 * B.oct : 0);   // v50: the square and saw busy synths sat too high (map 378): never the upper octave
    const cr = bass && B.kind !== 'acid' ? chordAt(beat + 0.02) : null;   // subs and dark pads follow the chord's root
    // v57: over a chord, a sub or dark pad keeps to the root and fifth, one note in four to the third
    const q7 = x => Math.round(x * L / 7), lowB = bass && B.kind !== 'acid', dOf = d => cr && lowB && d !== 0 ? (hashFrac(MAP.n, ev.idx, 0x1b) < 0.25 ? q7(2) : q7(4)) : d;
    const mOf = (d, k = 0) => scaleMidi(activeDeg(dOf(d) + k + (cr ? cr.root : 0) + (ev.shift || 0) + (ev.oct || 0) * L, beat), base); let d2 = clamp(ev.len * pSec, 0.03, bass && B.kind === 'pad' ? 10 : 4);
    const m0 = lowB && !world().legacy ? lowClear(k => mOf(ev.deg, k), t, B.kind === 'pad' ? d2 + 0.4 : Math.min(d2, 1.2)) : world().legacy ? mOf(ev.deg) : noDim(k => mOf(ev.deg, k), t, d2);
    if (m0 == null) return;
    if (MAP.hocket && !lane.b2 && (!bass || B.kind === 'acid')) { if (!hocket(lane, ev, t)) return; d2 = hocketDur(t, d2); }
    if (!world().legacy) ring(m0, t, d2);
    if (!bass && MAP.norep) { const m1 = noRep('seq', m0, k => mOf(ev.deg, k), ev.idx); if (m1 == null) return; return void (midiNote(6, m1, ev.w, t, d2), seqVoice(B, mtof(m1), t, ev.w * trk('seq'), d2, ev.pan || 0)); }
    const hzOf = d => mtof(mOf(d)), hz = mtof(m0);
    midiNote(bass ? 5 : 6, 69 + 12 * Math.log2(hz / 440), ev.w, t, d2);
    const TVb = bass && !lane.b2 && MAP.tvar && MAP.tvar.bass;   // v55: the acid's source and filter change every 8 bars
    if (bass) bassVoice(TVb ? TVb[mod(Math.floor(beat / (8 * bb())), TVb.length)] : B, hz, ev.to != null ? hzOf(ev.to) : 0, t, ev.w, d2, ev.acc, lane.mv ? mvSmooth(lane.mv, beat) : null); else seqVoice(B, hz, t, ev.w * trk('seq'), d2, ev.pan || 0);
    return;
  }
  const dur = clamp((ev.len || 0.1) * pSec, 0.08, 3);
  const TV = !world().legacy && MAP.tvar && ev.vi != null ? MAP.tvar.sets : null;   // v55 (maps 007, 429): the four voices change instrument every 8 bars
  const inst = TV ? TV[mod(Math.floor(beatAt(S) / (8 * bb())), TV.length)][ev.vi] : ev.inst || MAP.lineInst[(TOOL[ev.s.tool] && TOOL[ev.s.tool].voice) || ev.s.tool] || 'piano';
  if (ev._rs != null) {
    // Free mode turning: each note is read from where its point has turned to. Higher on screen bends it up, and it drifts across the stereo field
    ev = { ...ev, shift: (ev.shift || 0) + Math.round(Math.max(MAP.hy, 0.35) * (ev.y - ev._ry) / 2 * fs() * MAP.span * MAP.rot.pitch), pan: lerp(ev.pan, clamp(ev._rx * fs(), -1, 1) * 0.6, MAP.rot.pan) };
  }
  // Tubes: the brush's knobs, as this map reads them (v46)
  const tf = tubeFeed(ev.s);
  if (tf) ev = { ...ev, shift: (ev.shift || 0) + Math.round(2.4 * (tf.deg || 0)), pan: clamp((ev.pan || 0) + 0.5 * (tf.pan || 0), -1, 1), w: ev.w * Math.pow(2, 0.6 * (tf.vel || 0)) };
  const tdur = (tf && tf.len ? clamp(dur * Math.pow(2, tf.len), 0.06, 4) : dur) * (ARR.P.still ? 1.8 : 1);   // v68: in a still pattern notes ring longer
  // v64 (MAP.mov.sm): moving strokes bend the synths: brighter and darker, and across the stereo field
  const mv = !world().legacy && MAP.mov && MAP.mov.sm && ARR.movers ? movAt('sm', S) : 0;
  if (mv && MAP.mov.sm.pan) ev = { ...ev, pan: clamp((ev.pan || 0) + MAP.mov.sm.pan * mv, -1, 1) };
  const bright = ARR.P.bright * MAP.colorMod[toneIdx(ev.s) % 7].bright * toneEnv(inst) * (tf && tf.bright ? Math.pow(2, 0.9 * tf.bright) : 1) * (mv ? Math.pow(2, MAP.mov.sm.bright * mv) : 1);
  // v56 (map 503, MAP.rpan): some notes land at a place of their own in the stereo field (each note has its own panner)
  if (MAP.rpan && !world().legacy) { const q = Math.floor(beatAt(S) * 4); if (hashFrac(MAP.n, ev.idx, q, 0xa7) < MAP.rpan.p) ev = { ...ev, pan: (hashFrac(MAP.n, ev.idx, q, 0xa8) * 2 - 1) * MAP.rpan.w }; }
  const bt = beatAt(S), lowU = hashFrac(MAP.n, ev.idx, 0x1a), sus = MAP.hocket ? Math.min(tdur, 30 / score.tempo) : inst === 'pad' ? Math.max(tdur, 1.2) + 0.5 : Math.min(tdur + 0.3, 1.5);
  let midi = lineNote(ev, inst, bt);   // the beat decides which notes are in play (maps with active notes)
  if (!world().legacy && midi < LOW) { midi = lowClear(k => lineNote(ev, inst, bt, k, lowU), t, sus); if (midi == null) return; }
  if (MAP.norep && !world().legacy) { midi = noRep(inst, midi, k => lineNote(ev, inst, bt, k, midi < LOW ? lowU : null), ev.idx); if (midi == null) return; }
  let hd = tdur; if (MAP.hocket && !world().legacy) { if (!hocket(lane, ev, t)) return; hd = hocketDur(t, tdur); }
  if (!world().legacy) { if (dims(midi, t, hd)) { midi = noDim(k => lineNote(ev, inst, bt, k, midi < LOW ? lowU : null), t, hd); if (midi == null) return; } ring(midi, t, hd); }
  const hz = fold(mtof(midi));
  midiNote(ev.vi || 0, 69 + 12 * Math.log2(hz / 440), ev.w, t, hd);   // the same pitch the built-in voice plays, on that voice's channel
  // v63 (MAP.strict): a note that is not in the next chord is let go as that chord arrives (long bell and glass notes rang on over it)
  let cut = null;
  if (MAP.strict && !world().legacy) { const ch = chordAt(bt + 0.02); if (ch) { const span = bb() * ARR.prog.bars, nb = (Math.floor(bt / span + 1e-6) + 1) * span, nx = chordAt(nb + 0.02); if (nx && !nx.pcs.has(mod(Math.round(midi), 12))) cut = t + (nb - bt) * 60 / score.tempo; } }
  const act = world().legacy || !MATS[ev.s.color] ? null : ACTS[MATS[ev.s.color].name];
  if (act != null) return void brushNote(act, { ev, inst, hz, midi: 69 + 12 * Math.log2(hz / 440), t, w: ev.w, lvl: trk('lead') * (inst === 'pad' ? 0.9 : 0.85), dur: inst === 'pad' && !MAP.mono ? Math.max(tdur, 1.2) : hd, bright, cut, noteAt: k => lineNote(ev, inst, bt, k) });
  voice(inst, hz, t, ev.w * trk('lead') * (inst === 'pad' ? 0.9 : 0.85), inst === 'pad' && !MAP.mono ? Math.max(tdur, 1.2) : hd, ev.pan, bright, ev.s, cut);
}
// Warp (v41, 10% of maps): the delay line's length jumps between musical lengths every few beats and glides there, so
// what is inside it bends in pitch: the swooping echoes heard when a setting change moved the delay. Seeded per beat.
// v67: every change of scale (into or out of a borrowed chord: where the wet returns dip) is led into by a short swell:
// three notes of the chord that is coming, rising for a beat and shut on the change
let csDone = -1, csLast = 0;
const CS_W = { kind: 'synth', wave: 'sawtooth', det: 10, bend: 0, curve: 2.4, ott: 0, lvl: 0.75, oct: 0 };
export function scheduleChordSwell(B0, B1) {
  if (B0 < csLast) csDone = -1;
  csLast = B0;
  const G = ARR && ARR.prog;
  if (world().legacy || !G || !G.list.some(c => c.alt)) return;
  const span = bb() * G.bars, bs = 60 / score.tempo;
  for (let k = Math.ceil((B0 + 1) / span - 1e-6); k * span - 1 < B1; k++) {
    if (k <= csDone) continue;
    csDone = k;
    const a = chordAt(k * span - 0.5), b = chordAt(k * span + 0.02);
    if (!a || !b || (a.sc || null) === (b.sc || null)) continue;
    const t = secAt(k * span - 1) + pausedTotal - audioOffset;
    if (t < actx.currentTime + 0.01) continue;
    useBeat(k * span + 0.02);
    try { const sm = []; for (const d of [0, 2, 4]) { const m = scaleMidi(activeDeg(d, k * span + 0.02), MAP.low + 12); if (!sm.includes(m) && !sm.some(o => mod(m - o, 12) === 6)) sm.push(m); }
      swellVoice(MAP.csw && MAP.swells ? MAP.swells[k % MAP.swells.length] : CS_W, sm.map(mtof), t, bs, 0.78 * trk('swell'), bs); } finally { useBeat(null); }   // v74 (867, csw): one of the map's own throws in place of the saw notes
  }
}
export function scheduleWarp(B0, B1) {
  const W = world().legacy ? null : MAP.warp;
  if (!W || !N.dly) return;
  const beat = 60 / score.tempo;
  for (let k = Math.ceil(B0 / W.every); k * W.every < B1; k++) {
    if (hashFrac(MAP.n, k, 53) >= W.p) continue;
    const ratio = W.ratios[Math.floor(hashFrac(MAP.n, k, 54) * W.ratios.length)], t = secAt(k * W.every) + pausedTotal - audioOffset;
    if (t < actx.currentTime) continue;
    N.dly.delayTime.setTargetAtTime(clamp(MAP.delayBeats * beat * ratio, 0.03, 3.9), t, W.glide / 3);
  }
}
// v55 (map 503, MAP.fxmod): the vibe chain's effects come and go on the voices, each on a cycle of its own (5 to 13
// bars: in for part of it, out for the rest), and their settings move while they are in: the phaser's centre and rate,
// how deep the saturation and the lossy stage go, the grain texture. Set once a beat; a pure function of the beat.
let fxDone = -1, fxLast = 0;
export function scheduleFxMod(B0, B1) {
  if (B0 < fxLast) fxDone = -1;
  fxLast = B0;
  if (world().legacy || !MAP.fxmod || !N.vPh) return;
  const V = MAP.vibe, n = MAP.n, bs = 60 / score.tempo;
  for (let k = Math.ceil(B0); k < B1; k++) {
    if (k <= fxDone) continue;
    fxDone = k;
    const t = secAt(k) + pausedTotal - audioOffset;
    if (t < actx.currentTime) continue;
    const set = (p, v) => p.setTargetAtTime(v, t, bs * 0.6);
    const amt = i => { const per = 4 * [5, 7, 9, 13][i], x = mod(k / per + hashFrac(n, i, 0xf1), 1); return clamp(1.7 * Math.sin(Math.PI * 2 * x) + 0.1, 0, 1); };   // in for under half its cycle
    const wave = (i, per) => 0.5 + 0.5 * Math.sin(Math.PI * 2 * (k / per + hashFrac(n, i, 0xf2)));
    const ph = amt(0), base = V.phBase * Math.pow(2, 2 * wave(0, 24) - 1);
    set(N.vPh.wet.gain, 0.85 * ph); set(N.phLfo.frequency, 0.1 + 1.2 * wave(1, 44)); set(N.phDepth.gain, base * 0.6); N.phAps.forEach((ap, i) => set(ap.frequency, base * (1 + i * 0.7)));
    const sat = MAP.clean ? 0 : amt(1) * (0.35 + 0.45 * wave(2, 20)); set(N.vSat.wet.gain, sat * 0.9); set(N.vSat.dry.gain, 1 - sat * 0.75);
    const ly = MAP.clean ? 0 : amt(2) * (0.4 + 0.45 * wave(3, 28)); set(N.vLossy.wet.gain, ly); set(N.vLossy.dry.gain, 1 - ly);
    set(N.texSend.gain, 0.5 * amt(3));
  }
}
export function scheduleGrains(S0, S1) {
  const amt = Math.max(ARR.amt.granular, MAP.vibe && MAP.vibe.grainfb ? 0.45 : 0, MAP.lush && !world().legacy ? MAP.lush.gran : 0) * spaceAmt();
  if (amt <= 0.01) return;
  const rate = 6 + 14 * amt;
  for (let i = Math.ceil(S0 * rate); i / rate < S1; i++) {
    const r = mulberry32(hash32(MAP.n, i, 31)), tap = N.taps[mod(i, 6)];
    const t = i / rate + pausedTotal - audioOffset + r() * 0.02;
    if (t < actx.currentTime) continue;
    const g = 0.06 + 0.12 * r(), semi = r() < 0.5 ? 0 : MAP.grainPitch, slope = 1 - Math.pow(2, semi / 12);
    let d0 = 0.08 + r() * 1.0;
    if (slope < 0) d0 = Math.max(d0, -slope * g + 0.02);
    tap.d.delayTime.setValueAtTime(d0, t); tap.d.delayTime.linearRampToValueAtTime(d0 + slope * g, t + g);
    tap.g.gain.setValueAtTime(0, t); tap.g.gain.linearRampToValueAtTime(0.35, t + g / 2); tap.g.gain.linearRampToValueAtTime(0, t + g);
  }
}
// Texture (vibe): a dense stream of very short grains read from the targeted voices at odd speeds (half, double,
// a fifth up, backwards), which leaves glittering artefacts behind the notes. Seeded by grain number.
export function scheduleTexture(S0, S1) {
  const V = MAP.vibe;
  if (!V || (!V.texture && !MAP.fxmod) || !N.texTaps) return;
  const rate = 30;
  for (let i = Math.ceil(S0 * rate); i / rate < S1; i++) {
    const r = mulberry32(hash32(MAP.n, i, 47)), tap = N.texTaps[mod(i, 4)], t = i / rate + pausedTotal - audioOffset + r() * 0.02;
    if (t < actx.currentTime || (V.glitch && V.glitch.sec && !stutOn(beatAt(i / rate)))) continue;
    const g = 0.02 + 0.05 * r(), slope = [0.5, -1, -0.5, 2][Math.floor(r() * 4)];
    let d0 = 0.03 + r() * 0.35;
    if (slope < 0) d0 = Math.max(d0, -slope * g + 0.01);
    tap.d.delayTime.setValueAtTime(d0, t); tap.d.delayTime.linearRampToValueAtTime(d0 + slope * g, t + g);
    tap.g.gain.setValueAtTime(0, t); tap.g.gain.linearRampToValueAtTime(0.5, t + g / 2); tap.g.gain.linearRampToValueAtTime(0, t + g);
  }
}
// Glitch (vibe): now and then, on a beat, the last sliver of sound is caught and repeated for a beat or so while the
// voices themselves duck. A delay line always holds the last slice; closing its input and opening its feedback loops it.
// v80: silences a stutter over the join of its loop. The browser's extra block (N.loopLag) puts a jump at one or both ends of
// the lag before tb, depending on the order it works in, so the dip stays shut from one to the other.
function dipOver(g, lv, tb, dip) { const a = tb - N.loopLag; g.setValueAtTime(lv, a - dip); g.linearRampToValueAtTime(0, a); g.setValueAtTime(0, tb); g.linearRampToValueAtTime(lv, tb + dip); }
let glDone = -1, glLast = 0, glOn = false;
// v83 (vibe.glitch.sec, map 617): sections of 8 or 16 bars (the map's); of every two, one stutters throughout and the other never does, in an order seeded per pair
function stutOn(beat) { const i = Math.floor((beat + 1e-6) / (bb() * [8, 16][hash32(MAP.n, 0x5e74) & 1])); return !!((i & 1) ^ (hash32(MAP.n, i >> 1, 0x5e74) >>> 5 & 1)); }
export const glSlice = G => world().legacy ? G.slice : Math.max(G.slice, 0.125);   // v60: no sixty-fourth note slices
export function scheduleGlitch(B0, B1) {
  const G = MAP.vibe && MAP.vibe.glitch;
  if (B0 < glLast) glDone = -1;
  glLast = B0;
  if (!G || !N.glIn) return;
  if (G.always && !world().legacy) {
    // v64 (map 483): the stutter never stops. Segments of an eighth, a quarter or a half note follow one another; each
    // begins by letting one slice of live sound through (which renews what is caught), then loops it at a rate of its own
    const bs = 60 / score.tempo, at = b => secAt(b) + pausedTotal - audioOffset;
    for (let k = Math.ceil(B0 * 2); k < B1 * 2; k++) {
      if (k <= glDone) continue;
      if (G.sec) {   // v83 (map 617): all the time in some sections, not at all in others
        const on = stutOn(k / 2), was = glOn; glOn = on;
        if (!on) { glDone = k; if (was) { const t0 = at(k / 2); N.glFb.gain.setValueAtTime(0, t0); N.glIn.gain.setValueAtTime(1, t0); N.glWet.gain.setValueAtTime(0, t0); N.vibeDry.gain.setValueAtTime(0.12, t0 - 0.005); N.vibeDry.gain.linearRampToValueAtTime(0.7, t0 + 0.005); } continue; }
      }
      const L = [0.5, 1, 1, 2][Math.floor(hashFrac(MAP.n, k, 0x71) * 4)], opts = [1 / 8, 1 / 4, 1 / 2, 1].filter(x => x <= L / 2 + 1e-9), slB = opts[Math.floor(hashFrac(MAP.n, k, 0x72) * opts.length)], sl = slB * bs, D = sl - N.loopLag;   // v80: D: the delay that makes a trip round the loop last one slice (graph.js, loopLag)
      glDone = k + Math.round(L * 2) - 1;
      const t0 = at(k / 2), tl = at(k / 2 + slB), t1 = at(k / 2 + L), dip = Math.min(0.005, sl / 4);
      if (t0 < actx.currentTime + 0.02) continue;
      // one slice of live sound: the loop is let go, the delay refills at this segment's length
      N.glFb.gain.setValueAtTime(0, t0); N.glIn.gain.setValueAtTime(1, t0); N.glD.delayTime.setValueAtTime(D, t0);
      N.glWet.gain.setValueAtTime(0, t0); N.vibeDry.gain.setValueAtTime(0.12, t0 - dip); N.vibeDry.gain.linearRampToValueAtTime(0.7, t0 + dip);
      // then the caught slice goes round until the segment ends
      N.glIn.gain.setValueAtTime(0, tl); N.glFb.gain.setValueAtTime(0.985, tl);
      N.vibeDry.gain.setValueAtTime(0.7, tl - dip); N.vibeDry.gain.linearRampToValueAtTime(0.12, tl + dip);
      N.glWet.gain.setValueAtTime(0, tl); N.glWet.gain.linearRampToValueAtTime(0.7, tl + dip);
      for (let tb = tl + sl; tb < t1 - 4 * dip; tb += sl) dipOver(N.glWet.gain, 0.7, tb, dip);
      N.glWet.gain.setValueAtTime(0.7, t1 - N.loopLag - 2 * dip); N.glWet.gain.linearRampToValueAtTime(0, t1 - N.loopLag - 0.001);
    }
    return;
  }
  for (let k = Math.ceil(B0); k < B1; k++) {
    if (k <= glDone) continue;
    glDone = k;
    if (hashFrac(MAP.n, k, 77) >= G.p) continue;
    const t0 = secAt(k) + pausedTotal - audioOffset, t1 = secAt(k + G.len) + pausedTotal - audioOffset;
    if (t0 < actx.currentTime) continue;
    N.glIn.gain.setValueAtTime(0, t0); N.glFb.gain.setValueAtTime(0.97, t0);
    // v67: half the instances loop a slice twice as long. v80: D: the delay that makes one trip round the loop last exactly one slice (graph.js, loopLag)
    const dbl = !world().legacy && hashFrac(MAP.n, k, 0x5e5a) < 0.5 && glSlice(G) * 2 <= G.len / 2 + 1e-9, sl = Math.min(glSlice(G) * (dbl ? 2 : 1) * 60 / score.tempo, 1.4), D = world().legacy ? sl : sl - N.loopLag;
    if (!world().legacy) N.glD.delayTime.setValueAtTime(D, t0);
    N.glWet.gain.setValueAtTime(0, t0); N.glWet.gain.linearRampToValueAtTime(0.7, t0 + 0.007);   // v64: every fade and dip here is a little longer (clicks)
    // v60: as on the drums, the loop jumps where the slice's end meets its start, so the repeats dip to nothing for a few milliseconds across every join
    { const dip = Math.min(0.005, sl / 4); for (let tb = t0 + sl; tb < t1 - 0.012 - 2 * dip; tb += sl) dipOver(N.glWet.gain, 0.7, tb, dip); }
    N.vibeDry.gain.setValueAtTime(0.7, t0); N.vibeDry.gain.linearRampToValueAtTime(0.12, t0 + 0.007);
    N.glIn.gain.setValueAtTime(1, t1); N.glFb.gain.setValueAtTime(0, t1);
    N.glWet.gain.setValueAtTime(0.7, t1 - N.loopLag - 0.009); N.glWet.gain.linearRampToValueAtTime(0, t1 - N.loopLag);
    N.vibeDry.gain.setValueAtTime(0.12, t1 - 0.009); N.vibeDry.gain.linearRampToValueAtTime(0.7, t1);
  }
}
// Spectral thinning (v60, MAP.sthin: a test in some maps): its amount and tilt move on slow waves, set once a beat, a
// pure function of the beat. Two waves of unrelated lengths make the amount; a third, slower, leans it to highs or lows.
let thDone = -1, thLast = 0, thS = null;
export function scheduleThin(B0, B1) {
  if (B0 < thLast) thDone = -1;
  thLast = B0;
  const C = MAP.sthin, nd = C && (C.on === 'drums' ? N.cxD : N.cxT);
  if (world().legacy || !nd) return;
  const bs = 60 / score.tempo, M = THIN_MV;
  for (let k = Math.ceil(B0); k < B1; k++) {
    if (k <= thDone) continue;
    thDone = k;
    const t = secAt(k) + pausedTotal - audioOffset;
    if (t < actx.currentTime) continue;
    // v61: as the acid filter: a level held for a section (8, 16 or 32 bars), then a section-long sweep to the next;
    // never a jump: a new drawing's plan is glided into (the whole range takes 8 bars)
    const ta = M ? moveAt(M.a, k).c : 0, tt = M ? moveAt(M.t, k).c : 0;
    if (!thS || thS.n !== MAP.n || k < thS.k) thS = { n: MAP.n, k, a: ta, t: tt };
    const lim = Math.min((k - thS.k) / 16, 0.25); thS.a += clamp(ta - thS.a, -lim, lim); thS.t += clamp(tt - thS.t, -lim, lim); thS.k = k;
    nd.parameters.get('amt').setTargetAtTime(clamp(C.amt + C.depth * thS.a, 0.04, 0.97), t, bs * 0.5);
    nd.parameters.get('tilt').setTargetAtTime(C.tilt * thS.t, t, bs * 0.5);
  }
}
// Drum stutter (v58, a test in five maps: MAP.dstut): now and then the last slice of the drum bus is caught in a short
// delay line and repeated, while the drums themselves duck. Seeded by the sixteenth it starts on: the same every time.
// v59: an instance lasts a sixteenth, an eighth, three sixteenths or a quarter note, and the slice is anything from a
// sixty-fourth note to half the instance. Clicks: the loop jumps where the slice's end meets its start, so the
// repeats dip to nothing for a few milliseconds across every join, and the drums fade out and in over 6 ms.
let dsDone = -1, dsLast = 0;
const DS_LEN = [0.25, 0.5, 0.75, 1], DS_SL = [1 / 8, 1 / 4, 1 / 2, 1];   // v83: no triplets anywhere
  //   // v67: slices up to twice as long (a slice may now be the whole instance: one plain repeat)   // v60: the sixty-fourth note slice is gone (the fastest is a sixteenth-note triplet's half)
export function scheduleDrumStutter(B0, B1) {
  const G = MAP.dstut;
  if (B0 < dsLast) dsDone = -1;
  dsLast = B0;
  if (!G || !N.dsIn || world().legacy) return;
  for (let k = Math.ceil(B0 * 4); k < B1 * 4; k++) {
    if (k <= dsDone) continue;
    if (hashFrac(MAP.n, k, 0x5e50) >= G.p) continue;
    const len = DS_LEN[Math.floor(hashFrac(MAP.n, k, 0x5e51) * 4)], opts = DS_SL.filter(x => x <= len + 1e-9), bs = 60 / score.tempo;
    const sl = clamp(opts[Math.floor(hashFrac(MAP.n, k, 0x5e52) * opts.length)] * bs, 0.012, 1.4);
    dsDone = k + Math.round(len * 4);   // and a sixteenth's rest before the next
    const t0 = secAt(k / 4) + pausedTotal - audioOffset, t1 = secAt(k / 4 + len) + pausedTotal - audioOffset, dip = Math.min(0.005, sl / 4);   // v64: longer dips and cross-fades (clicks)
    if (t0 < actx.currentTime + 0.02) continue;
    const D = sl - N.loopLag;   // v80: see graph.js, loopLag
    N.dsD.delayTime.setValueAtTime(D, t0 - 0.008);
    N.dsIn.gain.setValueAtTime(0, t0); N.dsFb.gain.setValueAtTime(1, t0);
    N.dsWet.gain.setValueAtTime(0, t0); N.dsWet.gain.linearRampToValueAtTime(1, t0 + dip);
    for (let tb = t0 + sl; tb < t1 - 3 * dip; tb += sl) dipOver(N.dsWet.gain, 1, tb, dip);
    N.dsWet.gain.setValueAtTime(1, t1 - N.loopLag - 0.009); N.dsWet.gain.linearRampToValueAtTime(0, t1 - N.loopLag);
    N.drumDry.gain.setValueAtTime(1, t0 - 0.005); N.drumDry.gain.linearRampToValueAtTime(0, t0 + 0.005);
    N.drumDry.gain.setValueAtTime(0, t1 - 0.005); N.drumDry.gain.linearRampToValueAtTime(1, t1 + 0.005);
    N.dsFb.gain.setValueAtTime(0, t1); N.dsIn.gain.setValueAtTime(0, t1); N.dsIn.gain.linearRampToValueAtTime(1, t1 + 0.006);
  }
}
// Would this drum hit sound on turn c? (the gates of the main loop, for a swell asking about its hit)
function sounds(lane, li, ev, c) {
  const n = lane.events.length, keepK = Math.round(live.density * n);
  if (ev.cyc && mod(c, ev.cyc[0]) !== ev.cyc[1]) return false;
  if (ev.not && mod(c, ev.not[0]) === ev.not[1]) return false;
  if (ev.not2 && mod(c, ev.not2[0]) === ev.not2[1]) return false;
  if (ev.sec) { const m = mod(c, ev.sec[0]); if (m < ev.sec[1] || m >= ev.sec[2]) return false; }
  if (ev.out && resting(ev, c)) return false;
  if (ev.even) return rollOn(c);
  if (keepK < n && !euclid(keepK, n, ev.idx, 0)) return false;
  if (live.prob < 1 && hashFrac(ev.s.id, ev.idx, c, li, 913) >= live.prob) return false;
  return true;
}
// v81 (583): an even roll is kept or dropped whole by Density and Probability
const rollOn = c => live.density >= 0.25 && (live.prob >= 1 || hashFrac(MAP.n, c, 0x5e72) < live.prob);
export const LOOKAHEAD = 0.12;
export function schedule() {
  if (!playing || paused || !audioReady || actx.state !== 'running' || !ARR) return;
  const S0 = lastEnd, S1 = sessionNow() + (document.hidden ? 1.2 : LOOKAHEAD);   // v64: in the background the browser may call us only once a second
  if (S1 <= S0) return;
  const B0 = beatAt(S0), B1 = beatAt(S1);
  scheduleGrains(S0, S1); scheduleTexture(S0, S1); scheduleGlitch(B0, B1);
  scheduleWarp(B0, B1); scheduleFxMod(B0, B1); scheduleDrumStutter(B0, B1); scheduleThin(B0, B1); scheduleChordDuck(B0, B1); scheduleChordSwell(B0, B1);
  midiClock(B0, B1, b => secAt(b) + pausedTotal - audioOffset); midiKnobs();
  const VY = world().legacy ? null : MAP.vary, ER = world().legacy ? null : MAP.erratic;
  LANES.forEach((lane, li) => {
    const P = lane.period, n = lane.events.length;
    if (!(P > 0) || !n) return;
    const keepK = Math.round(live.density * n);
    const beat = lane.base === 'beat', lo = (beat ? B0 : S0) - lane.origin, hi = (beat ? B1 : S1) - lane.origin;
    for (let c = Math.floor(lo / P) - 1; c <= Math.floor(hi / P); c++) for (const ev0 of lane.events) {
      let ev = ev0;
      const tt = (c + ev.ph) * P;
      if (tt < lo || tt >= hi) continue;
      // Density skips notes in a fixed, evenly spread pattern; probability rolls a repeatable die per note per cycle
      if (ev.cyc && mod(c, ev.cyc[0]) !== ev.cyc[1]) continue;   // sounds only on some turns of the pattern (snare rolls)
      if (ev.not && mod(c, ev.not[0]) === ev.not[1]) continue;   // rests on one turn of a longer drum form
      if (ev.not2 && mod(c, ev.not2[0]) === ev.not2[1]) continue;   // a snare that makes way for the roll
      if (ev.sec) { const m = mod(c, ev.sec[0]); if (m < ev.sec[1] || m >= ev.sec[2]) continue; }   // belongs to one section of the drum form
      if (ev.out && resting(ev, c)) continue;
      // Phrase variation (some maps): on every second, third or fourth turn a few notes move a step, jump an octave or rest
      if (VY && lane.role !== 'drums' && lane.role !== 'bass' && lane.role !== 'swell' && lane.role !== 'chord' && mod(c, VY.every) === VY.every - 1) {
        const u = hashFrac(MAP.n, ev.s.id, ev.idx, c, 311);
        if (u < VY.p) { const k = Math.floor(u / VY.p * 4); if (k === 0) continue; ev = { ...ev, shift: (ev.shift || 0) + (k === 1 ? 1 : k === 2 ? -1 : 0), oct: (ev.oct || 0) + (k === 3 ? 1 : 0) }; }
      }
      if (ev.pr != null && hashFrac(MAP.n, ev.idx, c, 0x77) >= ev.pr) continue;   // lighter drum hits: a chance set by the drawing
      if (lane.role === 'swell') {
        // a swell sounds only if the hit it rises into will (same tests, on the drum lane, for the hit's own turn)
        const di = LANES.findIndex(l => l.role === 'drums'), dl = LANES[di], h = ev.tgt, hc = c + (ev.next ? 1 : 0);
        if (!ev.drop && (!dl || !dl.events.includes(h) || !sounds(dl, di, h, hc))) continue;
        playEvent(lane, ev, beat ? secAt(tt + lane.origin) : tt + lane.origin); continue;
      }
      const ix = ev.idx;
      if (ev.even) { if (!rollOn(c)) continue; } else {
        if (keepK < n && !euclid(keepK, n, ix, 0)) continue;
        if (live.prob < 1 && hashFrac(ev.s.id, ix, c, li, 913) >= live.prob) continue;
      }
      let Sev = beat ? secAt(tt + lane.origin) : tt + lane.origin;
      if (lane.gate && !lane.gate(Math.floor(beatAt(Sev) / bb() + 1e-6))) continue;
      // v57 (map 907, MAP.erratic): each line note sounds on only some turns, and up to three sixteenths late, a new roll every turn
      if (ER && (lane.role === 'lines' || lane.role === 'loop')) { if (hashFrac(MAP.n, ix, c, li, 0xe1) >= ER.p) continue; Sev += Math.floor(hashFrac(MAP.n, ix, c, li, 0xe2) * 4) * 15 / score.tempo; }
      if (lane.free && score.frot && ev.x != null) {
        // Turning also reshapes the rhythm: points passing through this map's quiet side drop out, and the rest lean late as they swing round
        const th = rotAt(beatAt(Sev)), c = Math.cos(th), sn = Math.sin(th), rx = ev.x * c - ev.y * sn, ry = ev.x * sn + ev.y * c, ang = Math.atan2(ry, rx);
        if (Math.cos(ang - MAP.rot.gateA) < MAP.rot.gate) continue;
        Sev += MAP.rot.swing * (0.5 + 0.5 * Math.sin(ang)) * 15 / score.tempo;
        playEvent(lane, { ...ev, _rs: 1, _rx: rx, _ry: ry }, Sev);
        continue;
      }
      playEvent(lane, ev, Sev);
    }
  });
  // Effects swell and ebb with the turn, on two of this map's sends
  if (score.mode === 'free' && score.frot && N._base) {
    const th = rotAt(beatAt(S1)), t = actx.currentTime, prm = { delay: N.dlySend.gain, reverb: N.melRev.gain, gran: N.granSend.gain, shim: N.shimSend.gain };
    for (const [k, ph, d] of MAP.rot.fx) prm[k].setTargetAtTime(Math.max(0, N._base[k] * (1 + d * Math.sin(th + ph)) + (k === 'shim' || k === 'gran' ? 0.08 * d * (1 + Math.sin(th + ph)) : 0)), t, 0.15);
  }
  setLastEnd(S1);
}
