// Maps 000-999: seeded per-map choices (effects, mixing matrix W, mod targets, drum kit and params, tone curves, instruments, rotation response)
import { TAU, clamp, hash32, mulberry32 } from '../core/math.js';
import { score } from '../core/state.js';
import { FAMS, FAMS2, FX, LINE_POOLS, MODT, SCALE_DEFS, SPACE_FX } from './vocab.js';

// Fixed kick and snare patterns some maps use. The map picks one; the drawing moves on from it (see buildDrums).
export const K316 = [[0, 3, 6], [0, 3, 6, 11], [0, 6, 9], [0, 3, 8, 11, 14], [0, 3, 6, 9, 12]], S316 = [[4, 10], [6, 12], [3, 12], [4, 7, 12], [6, 15]];
export const BREAKS = [
  { k: [0, 2, 10, 11, 16, 18, 26, 27], s: [4, 12, 20, 28], g: [7, 9, 15, 23, 25, 31] },
  { k: [0, 2, 6, 10, 13, 16, 18, 22, 26, 29], s: [4, 12, 20, 28], g: [7, 9, 11, 15, 23, 27, 31] },
  { k: [0, 7, 8, 14, 16, 23, 24, 30], s: [4, 12, 20, 28], g: [10, 26, 31] },
  { k: [0, 10, 16, 22, 26], s: [4, 14, 20, 28], g: [7, 12, 23] },
  { k: [0, 2, 10, 16, 19, 26], s: [4, 12, 20, 28], g: [6, 9, 15, 22, 25] },
  { k: [0, 6, 10, 16, 22, 27], s: [4, 12, 20, 30], g: [9, 15, 25] },
];
// v84 (MAP.ukg): two-step garage beats: kick, main snare, ghosts and skipping percussion over two bars. The third beat never has a kick
export const GARAGE = [
  { k: [0, 10, 16, 23, 26], s: [4, 12, 20, 28], g: [7, 15, 25], p: [3, 9, 14, 19, 30] },
  { k: [0, 7, 10, 16, 26], s: [4, 12, 20, 28], g: [9, 18, 31], p: [2, 11, 15, 21, 27] },
  { k: [0, 10, 16, 19, 26, 30], s: [4, 12, 20, 28], g: [7, 14, 23], p: [6, 9, 17, 25] },
  { k: [0, 3, 10, 16, 26], s: [4, 12, 20, 28], g: [7, 15, 22, 31], p: [5, 13, 19, 29] },
  { k: [0, 10, 14, 16, 22, 26], s: [4, 12, 20, 28], g: [9, 25, 31], p: [3, 7, 11, 19, 27] },
  { k: [0, 11, 16, 23, 26], s: [4, 12, 20, 28], g: [6, 15, 30], p: [2, 9, 18, 21] },
];
function gen(n) {
  const r = mulberry32(hash32(n, 0x9e37)), R = (a, b) => a + r() * (b - a);
  const pick = a => a[Math.floor(r() * a.length)];
  const shuffle = a => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const fx = shuffle(FX).slice(0, 2 + Math.floor(r() * 3));
  if (!fx.some(e => SPACE_FX.includes(e))) fx[0] = pick(SPACE_FX);
  const W = Array.from({ length: 5 + FX.length }, () => Array.from({ length: 9 }, () => (r() * 2 - 1) * 1.5));
  const targets = shuffle(Object.keys(MODT).filter(k => { const t = MODT[k]; return !t.fx || fx.includes(t.fx); }));
  const density = 0.35 + 0.65 * r();
  const kit = pick(['hand', 'acoustic', 'electro', 'lofi', 'lofi']), lofi = kit === 'lofi';
  const tone = {};
  // Tone knob: each family darkens its own way and at its own rate
  for (const f of FAMS) tone[f] = { m: f === 'drums' || f === 'drones' ? pick(['lp', 'shelf']) : pick(['env', 'lp', 'shelf']), e: R(0.5, 2.3), floor: R(0.06, 0.3), hz: R(1500, 5000), q: R(0.5, 1.3), tc: R(0.04, 0.35) };
  // v35 additions, all from a generator of their own (so every older choice in the map stays as it was).
  //   synth: FM, additive or wavetable tones, each in 15% of maps: they take over the Brush's instrument, and in half
  //          of those maps one other tool's too
  //   dx:    busier hi-hats in 35% of maps (ratchets in 35% of those), kicks and snares on a 3/16 pulse in 30%,
  //          a snare roll that grows louder in 13%
  const x = mulberry32(hash32(n, 0x5e35)), X = (a, b) => a + x() * (b - a), xpick = a => a[Math.floor(x() * a.length)];
  const u = x(), synth = u < 0.15 ? 'fm' : u < 0.3 ? 'add' : u < 0.45 ? 'wt' : null, also = x() < 0.5 ? xpick(['beads', 'loop']) : null;
  const spec = () => { const tilt = X(0.6, 2.2), odd = x() < 0.4 ? X(0.1, 0.6) : 1, a = Array.from({ length: 12 }, (_, k) => Math.pow(k + 1, -tilt) * (k % 2 ? odd : 1) * (0.4 + 0.6 * x())); a[0] = 1; const e = Math.sqrt(a.reduce((p, c) => p + c * c, 0)); return a.map(v => v / e); };   // unit energy: as loud whatever the spectrum
  const syn = {
    ratio: xpick([0.5, 1, 1, 2, 2, 3, 3.5, 5, 7]), index: X(0.8, 4.5), idxDec: X(0.08, 1.1), sus: X(0.05, 0.5), ratio2: xpick([1, 2, 3, 4]), index2: x() < 0.4 ? X(0.3, 1.5) : 0,
    att: x() < 0.7 ? X(0.002, 0.012) : X(0.03, 0.18), hold: X(0.3, 0.85), rel: X(0.25, 1.2),
    amps: spec(), stretch: x() < 0.3 ? X(0.0002, 0.0012) : 0, spread: X(0, 0.6), dec: X(0.6, 2.8), damp: X(0.1, 0.7),
    waveA: spec(), waveB: spec(), morph: X(0.25, 1.2), detune: X(2, 11),
  };
  for (const f of FAMS2) tone[f] = { m: xpick(['env', 'lp', 'shelf']), e: X(0.5, 2.3), floor: X(0.06, 0.3), hz: X(1500, 5000), q: X(0.5, 1.3), tc: X(0.04, 0.35) };
  const hatBusy = x() < 0.35, ratchet = x() < 0.35, sync = x() < 0.3, roll = x() < 0.13;
  const dx = {
    hatK: hatBusy ? xpick([8, 8, 10, 12, 16]) : 0, ratchet: hatBusy && ratchet ? xpick([2, 2, 3]) : 0, ratchetP: X(0.15, 0.35),
    kick316: sync ? xpick(K316) : null, snare316: sync ? xpick(S316) : null,
    roll: roll ? xpick([4, 6, 8, 8]) : 0, rollEvery: xpick([1, 2, 2]),
  };
  const lineInst = { glow: pick(LINE_POOLS.glow), beads: pick(LINE_POOLS.beads), loop: pick(LINE_POOLS.loop) };
  if (synth) { lineInst.glow = synth; if (also) lineInst[also] = synth; }
  // v36. Voices: the map's four instruments (the three it already had, topped up), no longer tied to a tool. Each
  // note goes to the voice that scores highest for it (see assignVoices in arranger.js): vw holds, per voice, weights
  // for what the stroke is like, how high the note is, and a slow wave along the pattern (vk, vph) that hands phrases
  // from one voice to another.
  const voices = [...new Set([lineInst.glow, lineInst.beads, lineInst.loop])];
  for (const v of ['glass', 'wave', 'pad', 'bell', 'wood', 'pluck', 'piano'].map(v => [v, x()]).sort((a, b) => a[1] - b[1])) if (voices.length < 4 && !voices.includes(v[0])) voices.push(v[0]);
  const vw = voices.map(() => Array.from({ length: 12 }, () => x() * 2 - 1)), vk = voices.map(() => xpick([1, 2, 2, 3, 4])), vph = voices.map(() => x());
  // Vibe: effects that colour some of the voices (targets), each present in only some maps
  const P = (p, a, b) => { const on = x() < p, v = X(a, b); return on ? v : 0; };
  const nT = xpick([1, 2, 2, 3, 4, 4]), t0 = Math.floor(x() * 4);
  const vibe = {
    targets: voices.filter((_, i) => (i - t0 + 4) % 4 < nT),
    tape: P(0.3, 0.4, 1), sat: P(0.3, 0.3, 0.8), phaser: P(0.25, 0.4, 0.9), phRate: X(0.08, 0.5), phBase: X(350, 1100), lossy: P(0.15, 0.4, 0.85),
    harm: (() => { const on = x() < 0.25, up = P(0.6, 0.2, 0.45), down = P(0.4, 0.2, 0.4), fifth = P(0.4, 0.15, 0.35); return on ? { up: up || (down || fifth ? 0 : 0.3), down, fifth } : null; })(),
    grainfb: (() => { const on = x() < 0.25, dir = x() < 0.5 ? 1 : -1, amt = X(0.25, 0.5); return on ? { dir, amt } : null; })(),
    texture: P(0.2, 0.3, 0.7),
    glitch: (() => { const on = x() < 0.2, p = X(0.08, 0.22), slice = xpick([0.25, 0.125, 0.125, 0.0625]), len = xpick([0.5, 1, 1, 2]); return on ? { p, slice, len } : null; })(),
  };
  // v38: in 20% of maps the drums get effects too, from a generator of its own (so nothing older moves): echoes
  // through the map's delay, a bigger room, or a copy through the vibe chain (when the map's chain does something)
  const y = mulberry32(hash32(n, 0x5e38)), dOn = y() < 0.2, yd = y(), yr = y(), yv = y(), ya = y(), chain = vibe.sat > 0 || vibe.phaser > 0 || vibe.lossy > 0 || !!vibe.glitch;
  const dfx = { delay: dOn && yd < 0.5 ? 0.2 + 0.25 * ya : 0, room: dOn && yr < 0.4 ? 0.2 + 0.25 * ya : 0, vibe: dOn && chain && yv < 0.6 ? 0.5 + 0.4 * ya : 0 };
  if (dOn && !dfx.delay && !dfx.room && !dfx.vibe) dfx.delay = 0.2 + 0.25 * ya;
  const out = { dfx,
    n, fx, W, targets, density, kit, tone, synth, syn, dx, voices, vw, vk, vph, vibe,
    lineInst,
    canonInt: pick([2, 4, -3, 5]),
    low: 38 + Math.floor(r() * 10), span: 8 + Math.floor(r() * 9),
    invert: r() < 0.35, hy: r(),
    colorMod: Array.from({ length: 7 }, () => ({ oct: pick([-1, 0, 0, 0, 1]), deg: Math.floor(r() * 3), bright: 0.6 + r() * 0.7 })),
    modStart: density < 0.55 ? 1 : 2 + Math.floor(r() * 3), modMul: 0.6 + r() * 0.9,
    delayBeats: pick([0.75, 0.5, 1, 1.5]), tremBeats: pick([0.25, 0.5, 1]), grainPitch: pick([0, 12, -12]),
    drumPerm: r() < 0.7 ? [0, 1, 2, 3] : shuffle([0, 1, 2, 3]),
    drumK: [1.2, 0.8, 2.5, 1.5].map(v => v * (0.6 + r() * 0.8)),
    maxLoops: pick([2, 3, 3]), swing: r() * 0.5, fmRatio: pick([1, 2, 3, 4]),
    dr: {
      kick: { mul: R(1.8, 5), sweep: R(0.02, 0.12), dec: R(0.18, 0.8), click: R(0, 0.4), drive: lofi ? R(0.2, 1) : R(0, 0.5), tri: r() < 0.3 },
      snare: { tone: R(0, 1), toneDec: R(0.04, 0.2), nDec: R(0.05, 0.32), nFreq: R(900, 5200), nQ: R(0.5, 2.2), snap: R(0, 1), claps: pick([1, 1, 2, 3, 4]), rim: R(0, 1), dust: R(0, 1), beef: R(0, 1), lp: R(1600, 6000) },
      hat: { metal: R(0, 1), freq: R(5000, 11000), q: R(0.5, 3), dec: R(0.02, 0.1), open: R(0.12, 0.45), openProb: R(0, 0.35) },
      perc: pick(['rim', 'shaker', 'tom']),
      busLP: lofi ? R(1800, 4500) : R(4500, 10000), drive: lofi ? R(0.35, 1) : R(0, 0.3),
    },
    root: 0, scale: SCALE_DEFS[0],
    rot: (() => {
      const q = mulberry32(hash32(n, 0x707)), Q = (a, b) => a + q() * (b - a), fxKeys = ['delay', 'reverb', 'gran', 'shim'];
      const a = Math.floor(q() * 4); let b = Math.floor(q() * 3); if (b >= a) b++;
      return { pitch: Q(0.3, 1.3), pan: Q(0.15, 0.45), gate: q() < 0.35 ? -2 : Q(-0.8, -0.2), gateA: Q(0, TAU), swing: Q(0, 0.6), fx: [[fxKeys[a], Q(0, TAU), Q(0.3, 0.7)], [fxKeys[b], Q(0, TAU), Q(0.2, 0.5)]] };
    })(),
  };
  // v40: change over time, from a generator of its own (nothing older moves).
  //   harm:  "active notes". Only in maps most likely to settle into one short loop (few effect sweeps, none of the
  //          effects that build on themselves, plain drums). The piece moves through a few steps, each lasting 2 or 4
  //          bars; in each step only some of the scale's notes are in play (never fewer than 3, sometimes all of
  //          them) and a note outside the set moves to the nearest one inside it. The scale itself never changes.
  //          A step is stored as two fractions (where its notes start, how many there are) and worked out for
  //          whatever scale is chosen (see activeDeg in pitch.js).
  //   vary:  phrase variation: on some turns of a phrase a few notes move to a neighbour, jump an octave or rest
  //   form:  a longer drum form (8 or 16 bars): a fill into the turn, a bar or two with kick and snare out, or both
  const z = mulberry32(hash32(n, 0x5e39)), zpick = a => a[Math.floor(z() * a.length)];
  const loopy = (out.modStart >= 3 ? 1 : 0) + (!vibe.glitch && !vibe.texture ? 1 : 0) + (!vibe.grainfb && !vibe.harm ? 1 : 0) + (!dx.hatK && !dx.roll ? 1 : 0) + (density < 0.6 ? 1 : 0);
  const hSteps = Array.from({ length: zpick([3, 4, 4, 6, 8]) }, (_, i) => ({ r: z(), size: z() < 0.25 ? 1 : z() * 0.8 })), hBars = zpick([2, 2, 4]);
  hSteps[0].r = 0;   // the first step is built on the scale's own first note
  out.loopy = loopy;
  out.harm = loopy >= 4 ? { steps: hSteps, bars: hBars } : null;
  const vOn = z() < 0.3, vp = 0.12 + 0.2 * z(), vEvery = zpick([2, 2, 3, 4]);
  out.vary = vOn ? { p: vp, every: vEvery } : null;
  const fOn = z() < 0.35, fN = zpick([4, 4, 8]), fFill = z() < 0.7, fDrop = z() < 0.5, fPat = Math.floor(z() * 4096);
  out.form = fOn ? { n: fN, fill: fFill || !fDrop, drop: fDrop, pat: fPat } : null;
  // v41, each from a generator of its own.
  //   snare: syncopation. g316: ghost notes on a three-sixteenth pulse (25% of maps; gp: how many of them sound).
  //          adj: a ghost one sixteenth before (-1) or after (1) a snare on beat 2 or 4, or alternating (2) (30%).
  //          brk: a two-bar breakbeat for kick and snare with its own ghosts (15%), steps 0 to 31.
  //   warp:  the delay line's length jumps and glides between musical lengths, bending what it holds (10%)
  const q = mulberry32(hash32(n, 0x5e3a)), qpick = a => a[Math.floor(q() * a.length)];
  const g316 = q() < 0.25 ? 1 + Math.floor(q() * 3) : 0, gp = 0.5 + 0.4 * q(), adj = q() < 0.3 ? qpick([-1, 1, 2]) : 0, brk = q() < 0.15 ? qpick(BREAKS) : null;
  out.snare = g316 || adj || brk ? { g316, gp, adj, brk, bi: BREAKS.indexOf(brk) } : null;
  const wz = mulberry32(hash32(n, 0x5e3b)), wOn = wz() < 0.1;
  out.warp = wOn ? { every: [2, 4, 4, 8][Math.floor(wz() * 4)], glide: 0.08 + 0.45 * wz(), p: 0.5 + 0.4 * wz(), ratios: [[1, 0.5], [1, 0.75, 1.5], [1, 0.5, 1.5], [1, 0.5, 2, 0.75], [1, 1.5, 0.5]][Math.floor(wz() * 5)] } : null;
  // v42, each from a generator of its own.
  //   bass: most maps have one. sub (42% of maps): a long, deep hip-hop sub that lands with the kick, its notes read
  //         from the lowest stroke. acid (24%): a busy sixteenth-note line with a resonant filter, accents and slides.
  //   seq:  a busy synth higher up (25%): quick bleeps in odd groupings, read from the highest stroke
  const bz = mulberry32(hash32(n, 0x5e3c)), bp = a => a[Math.floor(bz() * a.length)], BZ = (a, b) => a + bz() * (b - a), bu = bz();
  const sub = { kind: 'sub', pool: bp([[0, 0, 4, 3], [0, 0, 3, 5], [0, 0, 4, 6, 2], [0, 4, 0, 5, 2], [0, 0, 0, 4]]), cyc: bp([1, 1, 2]), hold: bp([4, 6, 8, 12, 16]), dec: BZ(0.25, 0.9), punch: BZ(0.2, 1.2), drive: BZ(0.1, 0.7), glide: bz() < 0.45 ? BZ(0.05, 0.14) : 0 };
  const acid = { kind: 'acid', wave: bz() < 0.6 ? 'sawtooth' : 'square', k: 6 + Math.floor(bz() * 7), span: 3 + Math.floor(bz() * 6), cyc: bp([1, 2, 2, 3]), rot2: bp([0, 0, 2, 4, 8]), octP: BZ(0.05, 0.25), accP: BZ(0.15, 0.4), slideP: BZ(0.12, 0.4), res: BZ(5, 15), envAmt: BZ(1.5, 4.5), dec: BZ(0.08, 0.3), drive: BZ(0.2, 0.8), gate: BZ(0.5, 0.9), oct: bp([0, 0, 1]) };
  out.bass = bu < 0.42 ? sub : bu < 0.66 ? acid : null;
  // v43, each from a generator of its own.
  //   pad:  a dark pad as the bass in 40% of the maps that had none: one or two long, slow notes, detuned and filtered low
  //   pal:  the acid line's sound is far wider than acid's own: seven sources, four filters, envelopes either way
  //   swell: a third of maps. Something rises into a kick or snare and stops on it: a chord or noise (synth), or a
  //          reverb or echo of what is playing that is only turned up for the swell (throw). Some bend in pitch on
  //          the way, some end in a many-band squeeze that tightens as the swell grows (ott).
  const pz = mulberry32(hash32(n, 0x5e3e)), PZ = (a, b) => a + pz() * (b - a), pk = a => a[Math.floor(pz() * a.length)];
  const pad = { kind: 'pad', pool: pk([[0, 0, 4], [0, 3, 4], [0, 0, 5, 3], [0, 4, 2, 5], [0, 0, 0, 6]]), n: pk([1, 1, 2, 2, 4]), att: PZ(0.25, 1.1), rel: PZ(0.5, 1.8), cut: PZ(140, 520), det: PZ(5, 20), wave: pk(['sawtooth', 'sawtooth', 'square', 'triangle']), sub: PZ(0.2, 0.8), drift: PZ(0, 0.8), res: PZ(0.5, 4) };
  if (!out.bass && pz() < 0.4) out.bass = pad;
  const az = mulberry32(hash32(n, 0x5e3f)), AZ = (a, b) => a + az() * (b - a), ak = a => a[Math.floor(az() * a.length)];
  acid.pal = { src: ak(['keep', 'keep', 'triangle', 'pulse', 'fold', 'fm', 'dual', 'dual', 'pulse', 'fold']), duty: AZ(0.08, 0.4), fold: AZ(0.3, 1), ratio: ak([0.5, 1, 1, 2, 3]), fmI: AZ(1, 5), spread: ak([7, 12, 19, 700, 1200]),
    filt: ak(['lowpass', 'lowpass', 'lowpass', 'bandpass', 'bandpass', 'highpass', 'notch']), poles: ak([1, 2, 2]), dir: az() < 0.8 ? 1 : -1, base: AZ(0.5, 2.2), sub: az() < 0.3 ? AZ(0.2, 0.6) : 0 };
  acid.pal.dist = az() < 0.35 ? AZ(0.25, 1) : 0;   // v44: distortion on some acid lines (drawn last, so nothing above moves)
  const wz2 = mulberry32(hash32(n, 0x5e40)), WZ = (a, b) => a + wz2() * (b - a), wk = a => a[Math.floor(wz2() * a.length)], swOn = wz2() < 1 / 3;
  const swell = { kind: wk(['synth', 'synth', 'synth', 'air', 'rev', 'rev', 'dly']), wave: wk(['sawtooth', 'sawtooth', 'triangle', 'square']), notes: wk([1, 2, 3, 3, 4]), det: WZ(4, 22), bend: wz2() < 0.55 ? wk([2, 5, 7, 12, 12, 24]) * (wz2() < 0.65 ? 1 : -1) : 0,
    curve: WZ(1.5, 4), every: wk([1, 2, 2, 4]), count: wk([1, 1, 2]), long: WZ(0, 1), ott: wz2() < 0.4 ? WZ(0.4, 1) : 0, lvl: WZ(0.75, 1.1), fb: WZ(0.55, 0.8), dt: wk([0.75, 0.5, 1.5, 1]), oct: wk([0, 1, 1, 2]) };
  out.swell = swOn ? swell : null;
  // v45: more throws. Of the maps with no swell, about 15% get a reverb or delay throw, drawn from a generator of its own,
  // so every older map's swell is as it was. Throws: about a quarter of all maps.
  if (!swOn) {
    const tz = mulberry32(hash32(n, 0x5e42)), TZ = (a, b) => a + tz() * (b - a), tk = a => a[Math.floor(tz() * a.length)];
    if (tz() < 0.153) out.swell = { kind: tk(['rev', 'rev', 'rev', 'dly', 'dly']), wave: 'sawtooth', notes: 1, det: 10, bend: 0, curve: TZ(1.5, 4), every: tk([1, 2, 2, 4]), count: tk([1, 1, 2]), long: TZ(0, 1),
      ott: tz() < 0.4 ? TZ(0.4, 1) : 0, lvl: TZ(0.75, 1.1), fb: TZ(0.55, 0.8), dt: tk([0.75, 0.5, 1.5, 1]), oct: 0 };
  }
  // v44 lush (40% of maps): the tones are plainly wet. Two to four of: echoes, the granular cloud, the lossy stage,
  // tape wow and flutter, each held at least this high whatever the drawing asks for.
  const lz = mulberry32(hash32(n, 0x5e41)), LZ = (a, b) => a + lz() * (b - a), lOn = lz() < 0.4;
  const lush = { delay: lz() < 0.65 ? LZ(0.38, 0.62) : 0, fb: LZ(0.4, 0.6), gran: lz() < 0.55 ? LZ(0.45, 0.8) : 0, lossy: lz() < 0.5 ? LZ(0.45, 0.85) : 0, tape: lz() < 0.6 ? LZ(0.5, 1) : 0, all: lz() < 0.7 };
  if (!lush.delay && !lush.gran) lush.delay = 0.5;
  out.lush = lOn ? lush : null;
  // v45 chords (a quarter of maps): not a progression but what one may be made of: a pool of root degrees and chord
  // shapes (in steps of a seven-note scale, fitted to the selected scale when played), how long a chord lasts, how
  // many there are and how they are played. The drawing picks the progression (buildChords in arranger.js).
  const cz = mulberry32(hash32(n, 0x5e43)), ck = a => a[Math.floor(cz() * a.length)], CZ = (a, b) => a + cz() * (b - a), cOn = cz() < 0.25;
  const CT = [[0, 2, 4], [0, 2, 4], [0, 2, 4, 6], [0, 2, 4, 6], [0, 3, 4], [0, 1, 4], [0, 4], [0, 2, 4, 5], [0, 2, 4, 8], [0, 2, 6]];
  const cr = [0], cR = [3, 4, 5, 1, 2, 6, 3, 4, 5], cn = 2 + Math.floor(cz() * 3), ct = [], ctn = 2 + Math.floor(cz() * 2);
  for (let k = 0; k < 12; k++) { const r = ck(cR); if (cr.length <= cn && !cr.includes(r)) cr.push(r); }
  for (let k = 0; k < 8; k++) { const t = ck(CT); if (ct.length < ctn && !ct.includes(t)) ct.push(t); }
  const cst = ck(['pad', 'pad', 'stab', 'arp', 'arp', 'strum']), ci = [ck(['piano', 'pluck', 'glass']), ck(['pluck', 'glass', 'piano', 'bell']), ck(['pluck', 'piano'])];
  const chords = { roots: cr, types: ct, bars: ck([1, 2, 2, 4]), count: ck([2, 3, 3, 4]), style: cst, inst: cst === 'pad' ? 'pad' : cst === 'stab' ? ci[0] : cst === 'arp' ? ci[1] : ci[2],
    k: ck([2, 3, 3, 4, 5]), step: ck([2, 2, 1, 4]), arp: ck([[0, 1, 2, 3], [0, 1, 2, 3, 2, 1], [0, 2, 1, 3], [0, 1, 2, 4, 2, 1]]), re: cz() < 0.5, strum: CZ(0.015, 0.05), spread: CZ(0.2, 0.7), oct: ck([0, 0, 1]), lvl: CZ(0.8, 1.1), loose: cz() < 0.4 };
  // v74: twice as many chord maps may use an added ninth (80 of 263 had the shape among theirs; about as many again get it, by a hash of their own)
  if (!ct.some(t => t[3] === 8) && (hash32(n, 0x5e68) & 1023) / 1024 < 0.44) chords.types = [...ct, [0, 2, 4, 8]];
  out.chords = cOn ? chords : null;
  // v46. kickFifth: the kick's pitch is the key note; in a fifth of maps the note a fifth above it.
  //      tube: what each of the Tubes brush's four knobs (shade, gloss, depth, sheen) feeds in the notes of its
  //      strokes: four of brightness, length, level, a step up or down the scale, place in the stereo field, and
  //      which voice plays. Each with its own direction and strength; vb: the lean per voice.
  out.kickFifth = mulberry32(hash32(n, 0x5e44))() < 0.2;
  const tb = mulberry32(hash32(n, 0x5e45)), tT = ['bright', 'len', 'vel', 'deg', 'pan', 'voice'].map(k => [k, tb()]).sort((a, b) => a[1] - b[1]).slice(0, 4).map(a => a[0]);
  out.tube = { to: tT, amt: tT.map(() => (tb() < 0.5 ? -1 : 1) * (0.5 + 0.5 * tb())), vb: [0, 1, 2, 3].map(() => tb() * 2 - 1), alt: hash32(n, 0x5e48) % 3 };
  const sq = mulberry32(hash32(n, 0x5e3d)), sp = a => a[Math.floor(sq() * a.length)], SQ = (a, b) => a + sq() * (b - a), su = sq();
  const seq = { type: sp(['fm', 'fm', 'square', 'sawtooth']), k: 7 + Math.floor(sq() * 8), span: 4 + Math.floor(sq() * 7), cyc: sp([1, 2, 3, 5]), grp: sp([3, 3, 5, 7]), rot2: sp([0, 3, 5, 8]), ratP: SQ(0.05, 0.3), dec: SQ(0.05, 0.22), ratio: sp([1, 2, 3, 3.5, 7]), index: SQ(1, 6), res: SQ(2, 9), oct: sp([0, 1]), pan: SQ(0.2, 0.7), every: sp([1, 1, 2]) };
  out.seq = su < 0.25 ? seq : null;
  // v50: a sub under the dark pad (map 378: the pad alone did not read as a bass): every pad-bass map that has a busy
  // synth, and a third of the others. The pad then plays an octave up with less of its own low sine.
  { const b2 = mulberry32(hash32(n, 0x5e47)), p2 = a => a[Math.floor(b2() * a.length)], B2 = (a, b) => a + b2() * (b - a), u2 = b2();
    const sub2 = { kind: 'sub', pool: p2([[0, 0, 4, 3], [0, 0, 3, 5], [0, 0, 4, 6, 2], [0, 4, 0, 5, 2], [0, 0, 0, 4]]), cyc: p2([1, 1, 2]), hold: p2([4, 6, 8, 12]), dec: B2(0.25, 0.8), punch: B2(0.2, 1.1), drive: B2(0.1, 0.6), glide: b2() < 0.4 ? B2(0.05, 0.14) : 0 };
    out.bass2 = out.bass && out.bass.kind === 'pad' && (out.seq || u2 < 0.33) ? sub2 : null;
    if (out.bass2) out.bass = { ...out.bass, up: 1 }; }
  if (n === 139) out.chords = null;   // owner: this map plays without a chord progression
  // v48 lean: a third of the acid maps play without their gentle, atmospheric voices (pad, glass, the stroke's own
  // wave, wavetable, additive) and without a held or soft chord part: drums, the acid line and whatever is left.
  out.lean = !!(out.bass && out.bass.kind === 'acid') && mulberry32(hash32(n, 0x5e46))() < 1 / 3;
  // ----- v51
  // The pad as a line voice sits an octave under everything; over a sub or an acid line it clashed with the bass and
  // came and went as notes fell to it (map 740). In those maps its notes go to the map's other voices (assignVoices).
  out.mute = out.bass && out.bass.kind !== 'pad' && out.voices.includes('pad') ? ['pad'] : [];
  // No more than one swell per four bars (map 649 had one every two)
  if (out.swell && (out.swell.every === 1 || (out.swell.every === 2 && out.swell.count > 1))) out.swell = { ...out.swell, every: 2, count: 1 };
  // One-map changes asked for by the owner
  if (n === 139) { out.mute.push('bell'); out.swell = { kind: 'dly', wave: 'sawtooth', notes: 1, det: 10, bend: 0, curve: 2.6, every: 2, count: 1, long: 0.8, ott: 0.4, lvl: 1.05, fb: 0.66, dt: 0.75, oct: 0 }; }
  // v52: 378 gets a kick rhythm (kickK: at least that many a bar), its pad a tape wobble of its own (vmix.wob) and no grain texture
  if (n === 378) { out.vibe = { ...out.vibe, targets: [...new Set([...out.vibe.targets, 'pad'])], phaser: 0.65, lossy: 0.5, texture: 0 }; out.lush = { ...out.lush, tape: 0.55 }; out.kickK = 3; out.vmix = { pad: { wob: 1 } }; }
  // v52: 649's bell sits in the background: dark, quiet, clean (out of the vibe chain, so no lossy stage), with some echo
  if (n === 649) { out.vibe = { ...out.vibe, targets: out.vibe.targets.filter(v => v !== 'bell') }; out.vmix = { bell: { lvl: 0.4, cut: 1.6, dly: 0.35 } }; }
  if (n === 708) out.swell = { ...out.swell, kind: 'rev', count: 1, ott: 0.45, long: 0.8 };
  // v53. tre: in a fifth of maps (a generator of its own) the 3/16 pulse is pushed in drums, bass, busy synth and lines
  out.tre = hash32(n, 0x5e49) % 5 === 0 ? 1 + (hash32(n, 0x5e49) >>> 8) % 3 : 0;   // 1 to 3: where the pulse sits
  out.acidMv = hash32(n, 0x5e4a);   // which drawing features move the acid filter, and which way (arranger.js acidMove)
  if (n === 59) { out.lush = { ...out.lush, lossy: 0.2 }; out.dfx = { ...out.dfx, vibe: 0.3 }; out.dr = { ...out.dr, drive: 0.3, kick: { ...out.dr.kick, drive: 0.3 } }; out.vibe = { ...out.vibe, glitch: null }; }   // less crush
  if (n === 955) out.swell = { kind: 'rev', wave: 'sawtooth', notes: 1, det: 10, bend: 0, curve: 2.4, every: 2, count: 1, long: 0.7, ott: 0, lvl: 0.55, fb: 0.6, dt: 0.75, oct: 0 };   // subtle reverb swells
  if (n === 442) out.tnMax = 1.02;   // its snare may be tuned down by the drawing, hardly up
  // v54. 922: the acid line and the other synths take turns, never together (arranger.js, MAP.solo). 059: voices up about 2 dB
  if (n === 922) out.solo = { slots: [2, 4] };
  // v55. One-map changes asked for by the owner (v56: the rule for maps like 924 and 280 is gone again).
  const SW = (kind, o = {}) => ({ kind, wave: 'sawtooth', notes: 1, det: 10, bend: 0, curve: 2.4, every: 2, count: 1, long: 0.6, ott: 0, lvl: 0.8, fb: 0.66, dt: 0.75, oct: 0, ...o });
  const subB = (o = {}) => ({ kind: 'sub', pool: [0, 0, 4, 3], cyc: 1, hold: 6, dec: 0.45, punch: 0.6, drive: 0.15, glide: 0, ...o });
  // dmix: one map's own low-pass (lp, Hz) and level (lvl) per drum: kick, snare, hat, percussion
  if (n === 348) out.dmix = { lp: [0, 3200, 5200, 0] };
  if (n === 442) { out.bass = subB(); out.bass2 = null; out.dmix = { lp: [0, 3000, 0, 0] }; }
  if (n === 941) out.dmix = { lvl: [1, 0.6, 1, 1] };
  if (n === 54 && out.swell) out.swell = { ...out.swell, top: 0.3, oct: 0 };
  if (n === 726) { out.bass = subB({ pool: [0, 0, 4, 0] }); out.bass2 = null; out.lean = false; out.kickFifth = false; }
  // 007, 429: acid and the other synths take turns of 8 or 16 bars, and the timbres change from turn to turn (tvar:
  // which instrument each of the four voices is, and the acid's source and filter, per 8 bars)
  if (n === 7 || n === 429) {
    out.solo = { slots: [8, 16] };
    const r = mulberry32(hash32(n, 0x5e4b)), pool = ['piano', 'pluck', 'bell', 'glass', 'wood', 'fm', 'add', 'wt'], pick = a => a[Math.floor(r() * a.length)];
    out.tvar = { sets: [out.voices, ...[0, 1, 2].map(() => out.voices.map(() => pick(pool)))],
      bass: [out.bass, ...[0, 1, 2].map(() => { const src = pick(['keep', 'pulse', 'dual', 'triangle', 'fm']); pick([0]); r(); return { ...out.bass, pal: { ...out.bass.pal, src } }; })] };   // v57: the source changes, the filter does not (a new filter every 8 bars was a jump in cutoff)
  }
  if (n === 494) { out.thin = 0.35; out.swell = SW('rev', { count: 3 });
    out.swells = [SW('rev', { lvl: 0.45 }), SW('dly', { lvl: 0.5, ott: 0.3 }), SW('synth', { lvl: 0.5, notes: 2, bend: 7, wave: 'triangle' }), SW('air', { lvl: 0.5, bend: 12 }), SW('synth', { lvl: 0.45, notes: 3, bend: -12, top: 0.5 }), SW('air', { lvl: 0.45, bend: -8 }), SW('dly', { lvl: 0.45, dt: 0.5 })]; }
  // hx: more from the hi-hats. k16: sixteenths all through when the drawing asks; dcMod: their length rises and falls; vary: more rhythms
  if (n === 824) out.hx = { k16: true, dcMod: true };
  if (n === 503) { out.hx = { vary: true }; out.fxmod = true; out.vibe = { ...out.vibe, targets: [...out.voices] }; out.swell = SW('rev', { count: 3 });
    out.swells = [SW('rev', { lvl: 0.8 }), SW('dly', { lvl: 0.8, ott: 0.4 }), SW('synth', { lvl: 0.7, notes: 2, bend: 12, ott: 0.5 }), SW('air', { lvl: 0.7, bend: 10 })]; }
  if (n === 930) { out.swell = SW('rev', { count: 2 }); out.swells = [SW('rev', { lvl: 0.85 }), SW('dly', { lvl: 0.85, ott: 0.3 })]; }
  // 215: the synths are heard only inside swells (ghost: their dry sound is shut; the throws still hear them)
  if (n === 215) { out.ghost = true; out.hx = { vary: true, dense: 0.6, kMin: 10 }; out.swell = SW('rev', { every: 1, count: 2 });
    out.swells = [SW('rev', { lvl: 0.9 }), SW('dly', { lvl: 0.9, ott: 0.4 }), SW('rev', { lvl: 0.8, ott: 0.6 }), SW('synth', { lvl: 0.7, notes: 2, bend: 7 }), SW('air', { lvl: 0.7, bend: 12 }), SW('dly', { lvl: 0.8, dt: 0.5, fb: 0.75 }), SW('synth', { lvl: 0.6, notes: 3, bend: -12, wave: 'triangle' })]; }
  if (n === 376 || n === 950) out.phr = true;   // busy lines in phrases with spaces, two synths answering each other
  if (n === 59) out.vmix = Object.fromEntries(out.voices.map(v => [v, { lvl: 1.26 }]));
  if (n === 129) { out.thin = 0.5; out.instOct = { bell: 0, glass: 0 }; }   // sparser, and nothing in the upper octave
  // ----- v56. One-map changes asked for by the owner.
  if (n === 758) { out.bass = subB(); out.bass2 = null; out.lean = false; }
  if (n === 726) out.chords = chords;   // one of the maps with a chord progression
  // revLp: a low-pass on the reverb's return (Hz), for maps whose reverb was too bright
  if ([637, 70, 941, 442, 348].includes(n)) out.revLp = 2600;
  // 054: the snare a little brighter (its own low-pass and the drum bus's), the voices darker
  if (n === 54) { out.dr = { ...out.dr, busLP: 2700, snare: { ...out.dr.snare, lp: 6500 } }; out.vmix = Object.fromEntries(out.voices.map(v => [v, { cut: 3 }])); }
  // 429: less low end in the drums' echoes (dfx.hp), a distorted acid line, hats whose tone drifts (hx.tmod) and
  // stretches without ratchets (hx.ratSec)
  if (n === 429) { out.dfx = { ...out.dfx, hp: 450 }; out.tvar = { ...out.tvar, bass: out.tvar.bass.map(b => ({ ...b, pal: { ...b.pal, dist: 0.6 } })) }; out.bass = out.tvar.bass[0]; out.hx = { tmod: true, ratSec: true }; }
  if (n === 503) out.rpan = { p: 0.6, w: 0.8 };   // some notes land at a place of their own in the stereo field, never at the far edge
  // 930: a quieter kick, a sixteenth-note arp in place of the wood voice, louder throws
  if (n === 930) { out.dmix = { lvl: [0.7, 1, 1, 1] }; out.mute = [...out.mute, 'wood'];
    out.seq = { type: 'sawtooth', arp: true, k: 16, span: 0, cyc: 1, grp: 4, rot2: 0, ratP: 0, dec: 0.09, ratio: 1, index: 1, res: 5, oct: 0, pan: 0.25, every: 1 };
    out.swell = SW('rev', { count: 2, long: 0.85 }); out.swells = [SW('rev', { lvl: 1.1 }), SW('dly', { lvl: 1.1, ott: 0.3 })]; }
  // 183: other effects on the synths (was: tremolo, wow, delay, smear, a lossy stage and the glitcher)
  if (n === 183) { out.fx = ['granular', 'shimmer', 'vibrato']; out.targets = out.targets.filter(k => !MODT[k].fx || out.fx.includes(MODT[k].fx));
    out.vibe = { ...out.vibe, targets: [...out.voices], phaser: 0.6, sat: 0.3, lossy: 0, texture: 0.45, glitch: null }; out.lush = { delay: 0.3, fb: 0.4, gran: 0.6, lossy: 0, tape: 0.6, all: false }; }
  // 924, 280: the top of the range comes down a fifth (four scale steps), and the synths answer each other in phrases
  if (n === 924 || n === 280) { out.span -= 4; out.phr = true; }
  // ----- v57. One-map changes asked for by the owner, and two rules.
  const many = () => [SW('rev', { lvl: 0.9 }), SW('dly', { lvl: 0.9, ott: 0.4 }), SW('rev', { lvl: 0.8, ott: 0.6 }), SW('synth', { lvl: 0.7, notes: 2, bend: 7 }), SW('dly', { lvl: 0.8, dt: 0.5, fb: 0.75 }), SW('synth', { lvl: 0.6, notes: 3, bend: -12, wave: 'triangle' })];
  if (n === 364) { out.ghost = true; out.swell = SW('rev', { every: 1, count: 2 }); out.swells = many(); }   // like 215: synths heard only inside swells
  if ([253, 504, 78, 544, 6, 159].includes(n)) { const h = hash32(n, 0x5e4f), three = [SW('rev', { lvl: 0.9 }), SW('synth', { lvl: 0.75, notes: 2, bend: [7, 12, -12][h % 3] }), SW('dly', { lvl: 0.9, ott: 0.3 })];
    out.swell = { ...(out.swell || SW('rev')), every: 2, count: 2 }; out.swells = three.map((_, i) => three[(i + (h >>> 4)) % 3]); }
  if (n === 305) { out.dmix = { lvl: [1.26, 1.26, 1.26, 1.26] };   /* v58: drums 1 dB back down */ out.bass = { ...out.bass, lvl: 1.41 }; }   // drums and bass 3 dB up
  // clean: no distortion or crush anywhere (saturation, the lossy stage, drive on drums and bass)
  if ([18, 327, 253, 717, 503, 214, 560, 473, 895, 946, 612, 493].includes(n)) { out.clean = true; out.vibe = { ...out.vibe, sat: 0, lossy: 0 }; if (out.lush) out.lush = { ...out.lush, lossy: 0 };
    out.dr = { ...out.dr, drive: 0, kick: { ...out.dr.kick, drive: 0 }, snare: { ...out.dr.snare, dust: 0 } };
    if (out.bass) out.bass = { ...out.bass, drive: Math.min(out.bass.drive ?? 0, 0.05), ...(out.bass.pal ? { pal: { ...out.bass.pal, dist: 0, src: out.bass.pal.src === 'fold' ? 'triangle' : out.bass.pal.src } } : {}) }; }
  if (n === 787) { out.poly = true; out.mono = true; }   // voices on cycles of their own length, one note at a time each
  if (n === 907) { out.thin = 0.45; out.erratic = { p: 0.55 }; }   // sparse lines that never fall the same way twice
  if (n === 489) out.phr = true;
  if (n === 761 || n === 317 || n === 609) out.solo = { slots: [4, 8] };
  if (n === 761) out.bass = { ...out.bass, res: 6, envAmt: 2.5, drive: 0.2, pal: { ...out.bass.pal, dist: 0, fmI: 2 } };   // its acid was harsh
  if (n === 738) { out.span = 11; out.colorMod = out.colorMod.map(c => ({ ...c, oct: Math.min(c.oct, 0) })); }   // nothing in the top octaves
  if (n === 726) out.bass = subB({ pool: [0], hold: 16, follow: true, lvl: 1.3 });   // a note on every bar, always the root of the chord in force
  // cfx: things on the canvas bring in effects the map does not have: [effect, which aspect of the canvas, most it can reach]
  // 924, 280: call and answer at one level (measured: the busy synth sat 7 dB under the lines in 924, 2 dB over in 280)
  if (n === 924) { out.seq = { ...out.seq, lvl: 1.6 }; out.vmix = { wt: { lvl: 0.8 }, glass: { lvl: 0.8 }, wave: { lvl: 1.15 } }; }
  if (n === 280) { out.seq = { ...out.seq, lvl: 0.85 }; out.vmix = { glass: { lvl: 0.75 }, pluck: { lvl: 1.4 } }; }
  if (n === 924) out.cfx = [['shimmer', 7, 0.3], ['delay', 1, 0.3], ['smear', 3, 0.3]];
  if (n === 280) out.cfx = [['shimmer', 7, 0.3], ['granular', 1, 0.35], ['tremolo', 8, 0.3]];
  // csnd: a test in five maps: every drum and synth setting except level follows the drawing (canvasSound in arranger.js)
  if ([322, 5, 311, 253, 744, /* v60: ten more */ 8, 34, 166, 172, 321, 374, 485, 551, 684, 818].includes(n)) out.csnd = true;
  // spaces: maps set up like 744 (four line voices and nothing else tonal): sections where the synths leave space
  // ----- v58. One-map changes asked for by the owner, and two rules.
  const dl = (k, sn, h, pc) => { const L = (out.dmix && out.dmix.lvl) || [1, 1, 1, 1]; out.dmix = { ...out.dmix, lvl: [L[0] * k, L[1] * sn, L[2] * h, L[3] * pc] }; };
  const vm = (v, o) => { out.vmix = { ...out.vmix, [v]: { ...(out.vmix || {})[v], ...o } }; };
  // synco: synth rhythms lean off the beat (line notes prefer the off-beats and the 3/16 pulse, as do bass and busy
  // synth), and the phrases have spaces set by the drawing (MAP.spaces)
  if ([517, 787, 473, 907].includes(n)) out.synco = 1 + n % 3;
  if (n === 852 || n === 560) dl(1.5, 1, 1, 1);   // a more pronounced kick (3.5 dB)
  if (n === 597) dl(1, 1, 1.5, 1);   // hats up
  if ([18, 214, 473].includes(n)) dl(1.33, 1.33, 1.33, 1.33);   // drums 2.5 dB up (they lost their drive in v57)
  // 738: its shrill voice was the FM patch with a soft attack (0.17 s) and a modulator seven times the note: now a gentle pluck
  if (n === 738) { out.voices = out.voices.map(v => v === 'fm' ? 'pluck' : v); out.vibe = { ...out.vibe, targets: out.vibe.targets.map(v => v === 'fm' ? 'pluck' : v) }; vm('pluck', { cut: 5 }); }
  // Pad-like voices become sparse plucks: the pad itself, the soft or long synth voice (and 006's wave voice), a held
  // chord part (stabs on a pluck), a dark pad bass (a sub)
  if ([253, 6, 717, 214, 473, 489, 726].includes(n)) {
    const soft = n === 6 ? ['pad', 'wave'] : ['pad', 'add', 'fm', 'wt'], sw = v => soft.includes(v) && !out.mute.includes(v) ? 'pluck' : v;
    out.voices = out.voices.map(sw); out.vibe = { ...out.vibe, targets: [...new Set(out.vibe.targets.map(sw))] }; out.thin = Math.min(out.thin || 1, 0.6);
    if (out.chords && (out.chords.inst === 'pad' || out.chords.style === 'pad')) out.chords = { ...out.chords, inst: 'pluck', style: 'stab', k: 2 };
    if (out.bass && out.bass.kind === 'pad') { out.bass = subB(); out.bass2 = null; }
  }
  // 761: a sub under everything (the acid still takes its turns), and its softest parts down (it has no pad: the wave
  // voice and the grain texture behind it are the nearest things)
  if (n === 761) { out.bass2 = subB(); vm('wave', { lvl: (((out.vmix || {}).wave || {}).lvl || 1) * 0.7 }); out.vibe = { ...out.vibe, texture: out.vibe.texture * 0.5 }; }
  if (n === 364) out.swell = { ...out.swell, every: 1, count: 4 };   // even more swells
  // No acid line in a map with a chord progression (64 maps): a sub takes its place
  if (out.chords && out.bass && out.bass.kind === 'acid') { out.bass = subB(); out.bass2 = null; out.lean = false; out.kickFifth = false; }
  // dstut: a stutter on the drums, a test in five maps that have little else in common: on some half beats the last
  // slice of the drum bus is caught and repeated while the drums themselves duck (scheduleDrumStutter)
  { const DS = { 5: { p: 0.06 }, 442: { p: 0.1 }, 12: { p: 0.07 }, 930: { p: 0.05 }, 503: { p: 0.09 } };   // p: the chance per sixteenth (v59: lengths and slices are picked per instance in the scheduler)
    if (DS[n]) out.dstut = DS[n]; }
  // ----- v59
  // Levels by ear: the owner found the synths too loud and the drums too quiet in these (no measure I have picks them
  // out: per-note levels and note load are both ordinary there). Drums 2.5 dB up, everything tonal 3 dB down.
  // v76: the chord part is not scaled here. A chord on one of the map's own voices is already scaled by that voice's
  // level (voice() reads vmix), so scaling chords.lvl too turned it down or up twice. tnAcc is applied to chords.lvl at
  // the end of gen, only where the chord's instrument is not one of the map's voices.
  let tnAcc = 1;
  const tn = t => { tnAcc *= t; for (const v of out.voices) vm(v, { lvl: (((out.vmix || {})[v] || {}).lvl || 1) * t }); if (out.seq) out.seq = { ...out.seq, lvl: (out.seq.lvl || 1) * t }; if (out.bass) out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * t }; if (out.bass2) out.bass2 = { ...out.bass2, lvl: (out.bass2.lvl || 1) * t }; };
  if ([789, 745, 725, 605, 670, 571, 325, 726, 6, 253, 738, 473, 214, 597, 895].includes(n)) { dl(1.33, 1.33, 1.33, 1.33); tn(0.71); }
  if (n === 305) out.dmix = { ...out.dmix, lvl: [1.41, 1.41, 1.41, 1.41] };   // drums back to v57's level
  if (n === 517) out.solo = { slots: [4, 8] };   // the acid and the other synths take turns
  // 560: a kick with more treble (the drum bus was shut at 1.8 kHz; more click), hats up, more hat rhythms
  if (n === 560) { out.dr = { ...out.dr, busLP: 5200, kick: { ...out.dr.kick, click: 0.8, mul: Math.max(out.dr.kick.mul, 3.6) } }; dl(1, 1, 1.5, 1); out.hx = { vary: true, more: true }; }
  if (n === 496) { dl(1, 1, 1.5, 1); out.hx = { vary: true, more: true }; }
  if (n === 694) out.chords = null;   // no held chords
  if (n === 787) { out.swell = SW('rev', { every: 2, count: 2 }); out.swells = [SW('rev', { lvl: 0.9 }), SW('synth', { lvl: 0.7, notes: 2, bend: 7 }), SW('dly', { lvl: 0.9, ott: 0.3 })]; }
  // 364: a syncopated 808 (a sub on a 3/16 pulse picked over by the drawing), heard dry although the map's synths are not
  if (n === 364) { out.bass = subB({ syn: 2, glide: 1, hold: 5 }); out.ghostBass = true; }
  if ([983, 726, 58, 11].includes(n)) out.dr = { ...out.dr, busLP: clamp(out.dr.busLP * 2.2, 8000, 12000) };   // drums were too dark
  if (n === 789 || n === 853) out.dcap = 0.55;   // the synth lines never get as busy (a ceiling on their density)
  // ----- v60
  // sthin: spectral thinning after the owner's Relay and Prism prototypes (sound/thin-worklet.js), its amount and tilt
  // moving on slow waves; a test: on the drums in three maps of different kits, and on one tone part in others, two maps
  // per kind of voice (on: an instrument, 'bass' or 'seq'; amt: where the amount rests; depth: how far it swings;
  // bars: the length of the main wave; tilt: how far it leans to highs and lows)
  { const CX = { 128: ['drums', 0.6], 118: ['drums', 0.75], 123: ['drums', 0.45], 100: ['piano', 0.7], 101: ['piano', 0.5], 105: ['pluck', 0.7], 106: ['pluck', 0.5], 103: ['wave', 0.7], 104: ['wave', 0.5],
      102: ['bell', 0.7], 108: ['bell', 0.5], 112: ['glass', 0.7], 113: ['glass', 0.5], 107: ['wood', 0.7], 111: ['wood', 0.5], 129: ['pad', 0.7], 137: ['pad', 0.5], 109: ['fm', 0.7], 117: ['fm', 0.5],
      110: ['add', 0.7], 115: ['add', 0.5], 116: ['wt', 0.7], 120: ['wt', 0.5], 114: ['bass', 0.6], 154: ['bass', 0.55], 119: ['seq', 0.7], 122: ['seq', 0.5] };
    if (CX[n]) { const h = hash32(n, 0x5e53); out.sthin = { on: CX[n][0], amt: CX[n][1], depth: 0.28, bars: [3, 5, 7, 11][h % 4], tilt: 0.3 + 0.4 * ((h >>> 4) % 8) / 7 }; } }
  if (n === 167) out.bass = { ...out.bass, half: true };   // its sub plays every other note of its pattern
  // Reverb. revLp darker still in 442; 801 and the maps like it (a clap snare with a bright noise band and an open drum
  // bus, sent to the bigger room) get the dark return too. 364: less of it and shorter (revShort: a 1.2 s room in place
  // of the 3.2 s one; revAmt: a factor on the drawing's reverb amount), a smaller room on the drums, quieter throws
  if (n === 442) out.revLp = 1500;
  if (out.dfx.room > 0 && out.kit !== 'acoustic' && out.dr.snare.claps >= 3 && out.dr.snare.nFreq >= 2500 && out.dr.busLP >= 5500 && !out.revLp) out.revLp = 2600;   // 271, 558, 801, 848, 924
  if (n === 364) { out.revShort = true; out.revAmt = 0.55; out.dfx = { ...out.dfx, room: 0.06 }; out.swells = out.swells.map(w => w.kind === 'rev' ? { ...w, lvl: w.lvl * 0.7 } : w); }
  // 745: snappy drums (short, bright, a single crack in place of the clap), and the acid and the other synths take turns
  if (n === 745) { out.solo = { slots: [4, 8] };
    out.dr = { ...out.dr, kick: { ...out.dr.kick, dec: 0.24, click: 0.45, sweep: 0.03 }, snare: { ...out.dr.snare, claps: 1, nDec: 0.1, toneDec: 0.06, nFreq: 2700, lp: 6000, snap: 1, dust: 0.2 }, hat: { ...out.dr.hat, dec: 0.03 } }; }
  // 747: no acid; a light kit (little drive, short kick and snare, lower levels) that is very busy (sixteenth hats with
  // ratchets, four kicks a bar at least, ghost snares on the 3/16 pulse and beside the main hits, twice the hit allowance)
  if (n === 747) { out.bass = null; out.lean = false;
    out.dr = { ...out.dr, drive: 0.08, busLP: 9000, kick: { ...out.dr.kick, drive: 0.05, dec: 0.2, click: 0.3 }, snare: { ...out.dr.snare, nDec: 0.09, toneDec: 0.05, dust: 0.1 }, hat: { ...out.dr.hat, dec: 0.03, open: 0.14 } };
    out.dx = { ...out.dx, hatK: 16, ratchet: 2, ratchetP: 0.3 }; out.kickK = 4; out.dDens = 2; out.snare = { g316: 2, gp: 0.85, adj: 2, brk: null, bi: -1 }; dl(0.75, 0.75, 0.9, 0.9); }
  if ([58, 560, 252].includes(n)) { dl(1.33, 1.33, 1.33, 1.33); tn(0.71); }   // by ear: drums 2.5 dB up, everything tonal 3 dB down
  // ----- v61
  if (n === 673) out.instOct = { ...out.instOct, wood: 0 };   // the high voice an octave down
  if (n === 946) { out.instOct = { ...out.instOct, glass: 0 }; out.chords = { ...out.chords, oct: 0 }; dl(1.33, 1.33, 1.33, 1.33); tn(0.71); }   // and drums 2.5 dB up, tones 3 dB down
  // tre on the bass alone: the acid line on a 3/16 pulse (it was straight eighths or sixteenths)
  if ([924, 179, 727, 922].includes(n) && out.bass) out.bass = { ...out.bass, tre: 1 + hash32(n, 0x5e55) % 3 };
  // 364, 633: swells from the first stroke (early: the drum lane starts with one stroke, so a swell has a hit to land
  // on), the full kit only once much more is drawn (dslow)
  if (n === 364 || n === 633) { out.early = true; out.dslow = true; }
  if (n === 633) out.swell = { ...out.swell, every: 2 };
  if (n === 745) dl(0.79, 0.79, 0.79, 0.79);   // drums 2 dB down
  // 747: no ratchets, a slightly brighter kit, lots of swells
  if (n === 747) { out.dx = { ...out.dx, ratchet: 0 }; out.dr = { ...out.dr, busLP: 13000, kick: { ...out.dr.kick, click: 0.42 }, snare: { ...out.dr.snare, nFreq: out.dr.snare.nFreq * 1.2, lp: out.dr.snare.lp * 1.35 }, hat: { ...out.dr.hat, freq: Math.min(out.dr.hat.freq * 1.12, 12000) } };
    out.swell = SW('rev', { every: 1, count: 3 }); out.swells = many(); }
  if (n === 612 || n === 968) out.norep = true;   // never the same note twice running (lines, busy synth)
  if (n === 783 || n === 287) { dl(0.84, 0.84, 0.84, 0.84); tn(1.19); }   // drums 1.5 dB down, tones 1.5 dB up
  if (n === 207) out.revLp = 2200;
  // ----- v62
  // hocket (an experiment, 501 and 924): the synths take turns, one note each, never together (scheduler.js); mono cuts
  // each note where its length ends; no call and answer or turns by section on top of it
  if (n === 501 || n === 924) { out.hocket = true; out.mono = true; out.phr = null; out.solo = null; }
  // 922: a kick with air (a breath of noise over it, a longer body, a little room on the kit) and a big punchy clap
  if (n === 922) { out.dr = { ...out.dr, kick: { ...out.dr.kick, air: 0.8, dec: 0.34, click: 0.3 }, snare: { ...out.dr.snare, big: true, claps: 4, nFreq: 1500, nQ: 0.9, nDec: 0.24, tone: 0.25, rim: 0.15, snap: 0.9, beef: 0.8 }, busLP: 11000 };
    out.dfx = { ...out.dfx, room: 0.22 }; dl(1, 1.3, 1, 1); }
  if (n === 747) { dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }   // quiet overall: everything 3 dB up
  // ----- v63. One-map changes asked for by the owner.
  // The owner will supply samples for 943 (impacts, atmospheres), 828, 078 (atmospheres) and 458. Nothing is built for samples yet.
  const three = () => { const h = hash32(n, 0x5e4f), t = [SW('rev', { lvl: 0.9 }), SW('synth', { lvl: 0.75, notes: 2, bend: [7, 12, -12][h % 3] }), SW('dly', { lvl: 0.9, ott: 0.3 })]; return t.map((_, i) => t[(i + (h >>> 4)) % 3]); };
  const busyHats = { k16: true, vary: true, more: true };   // sixteenths all through when the drawing asks, and fifteen hat rhythms to pick from
  // borrow: [least, most]: that share of a progression's chords is borrowed from the parallel scale (arranger.js, pitch.js)
  // 022: the melody parts keep to the chord's root, third and fifth, and a note that is not in the next chord is let go as it arrives
  if (n === 22) { out.strict = true; out.chords = { ...out.chords, loose: false }; }
  // 587: bass plucks (a subtractive voice of its own), FM bleeps (the busy synth) and an acid line, taking turns note by note; no pad, no chord part
  if (n === 587) { out.voices = ['bpluck', 'bpluck', 'bpluck', 'bpluck']; out.mute = []; out.chords = null; out.bass = { ...acid, res: Math.max(acid.res, 10), pal: { ...acid.pal, src: 'keep', filt: 'lowpass', poles: 2, dir: 1 } }; out.bass2 = null; out.lean = false; out.seq = { ...seq, type: 'fm', oct: 1 };
    out.vibe = { ...out.vibe, harm: null }; out.hocket = true; out.mono = true; out.phr = null; out.solo = null; }
  if (n === 818 || n === 880) dl(1.33, 1.33, 1.33, 1.33);   // drums 2.5 dB up
  // 259: breakbeats among its kick and snare patterns (the drawing moves through the list), and the acid and the other synths take turns in sections
  if (n === 259) { const bi = hash32(n, 0x5e56) % BREAKS.length; out.snare = { g316: 0, gp: 0.7, adj: 0, ...out.snare, brk: BREAKS[bi], bi }; out.solo = { slots: [4, 8] }; }
  // 443: the drawing sets more: every drum and synth setting follows it (csnd), the drums can get much busier, and the progression has more to choose from
  if (n === 443) { out.csnd = true; out.hx = busyHats; out.dDens = 1.6; out.snare = { g316: 2, gp: 0.7, adj: 2, brk: null, bi: -1 };
    out.chords = { ...out.chords, roots: [0, 1, 4, 3, 5], types: [...out.chords.types, [0, 2, 4, 6]], count: 4 }; }
  if (n === 303) { dl(1.26, 1.26, 1.26, 1.26); out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * 1.26 }; out.chords = { ...out.chords, borrow: [0.25, 0.5] }; }   // drums and bass 2 dB up; borrowed chords
  // 351: the synths take turns note by note over a progression with borrowed chords (quiet: no chord part is played; the synths and the sub spell it out)
  if (n === 351) { out.chords = { ...chords, quiet: true, borrow: [0.25, 0.5] }; out.hocket = true; out.mono = true; out.phr = null; out.solo = null; }
  if (n === 923) out.bass = { ...out.bass, slow: true };   // its low pad changes note only as the chords do (every 4 bars here)
  if (n === 943) { out.hx = busyHats; out.dx = { ...out.dx, hatK: Math.max(out.dx.hatK, 10) }; out.swell = SW('rev', { every: 2, count: 2 }); out.swells = three(); }
  // 828: kick and snare never on the same sixteenth (ksx), busier hats, more swells
  if (n === 828) { out.ksx = true; out.hx = busyHats; out.swell = { ...out.swell, every: 2, count: 2 }; out.swells = three(); }
  if (n === 78) out.chords = { ...chords, borrow: [0.25, 0.5] };   // a chord progression, with borrowed chords
  // micro: a micro kit (clicks, sine pips, slivers of noise: drumHit), clean and dry. 931 also loses its acid line.
  if ([931, 725, 483, /* v73 */ 886, 867, /* v77 */ 188].includes(n)) { out.dr = { ...out.dr, micro: { zap: 2400 + 350 * (hash32(n, 0x5e57) % 6) }, drive: 0, busLP: 15000, kick: { ...out.dr.kick, drive: 0 }, snare: { ...out.dr.snare, dust: 0 } }; out.dfx = { ...out.dfx, room: 0 }; }
  if (n === 931) { out.bass = null; out.bass2 = null; out.lean = false; }
  if (n === 922) dl(0.75, 0.56, 1, 1);   // kick 2.5 dB and snare 5 dB down
  // ----- v64. One-map changes asked for by the owner.
  // The owner will supply samples for 351 (tom and snare) and 238. Nothing is built for samples yet.
  // 587: the acid 3.5 dB down, and a second bass pluck (bpluck2: a hollow pulse an octave above the first) that takes its turn in the hocket like the others
  if (n === 587) { out.voices = ['bpluck', 'bpluck2', 'bpluck', 'bpluck2']; out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * 0.67 }; }
  // 828, 443: more kicks (at least five a bar once the canvas is busy; no fixed kick pattern in the way)
  if (n === 828 || n === 443) { out.kickK = 5; out.snare = { ...out.snare, brk: null, bi: -1 }; out.dx = { ...out.dx, kick316: null, snare316: null }; }
  // 483: its stutter never stops: the caught slice is renewed every eighth, quarter or half note and its rate changes each time (scheduleGlitch)
  if (n === 483 && out.vibe.glitch) out.vibe = { ...out.vibe, glitch: { ...out.vibe.glitch, always: true } };
  if (n === 931 || n === 725) dl(1, 1.4, 1.4, 1.4);   // everything in the kit but the kick 3 dB up
  if (n === 303) out.chords = { ...out.chords, lvl: out.chords.lvl * 0.63 };   // its arpeggio 4 dB down
  if (n === 922) { dl(0.8, 0.8, 0.8, 0.8); tn(0.8); }   // the whole map 2 dB down
  // ----- v67. One-map changes asked for by the owner.
  // 443, 828, 587, 236, 237: hats in patterns that are mostly sixteenths (hx.six), their length rising and falling on a wave (dcMod); which
  // pattern, the wave's length, where it starts and how deep it goes are the drawing's. In the first three the hats are 3 dB up.
  if ([443, 828, 587, 236, 237].includes(n)) out.hx = { ...out.hx, six: true, dcMod: true };
  if ([443, 828, 587].includes(n)) dl(1, 1, 1.41, 1);
  // Micro kits (931, 725, 483): hats always have some chance of ratchets (a hit split into two or three)
  if (out.dr.micro) out.dx = { ...out.dx, hatK: out.dx.hatK || 8, ratchet: out.dx.ratchet || 2 + hash32(n, 0x5e5b) % 2, ratchetP: Math.max(out.dx.ratchetP, 0.16) };
  if (n === 931) dl(1, 1.41, 1.41, 1.41);   // its kit, all but the kick, another 3 dB up
  // 725: the soft-attack bell (its FM voice) goes through more of the vibe chain (phaser, a lossy stage) and is stuttered
  if (n === 725) out.vibe = { ...out.vibe, targets: ['fm'], phaser: Math.max(out.vibe.phaser, 0.6), lossy: 0.4, glitch: { p: 0.24, slice: 0.25, len: 1 } };
  // ----- v68. One-map changes asked for by the owner.
  // 759: a clap over the snare, always on beats 2 and 4 (bb); hats take one of fifteen rhythms per section, their length jumping hit by hit
  if (n === 759) { out.bb = true; out.dr = { ...out.dr, snare: { ...out.dr.snare, big: true, tone: 0.6, snap: 0.7 } }; out.hx = { vary: true, more: true, dcMod: true }; }
  // 949: drums 3 dB up, snare three semitones higher. 933, 931: drums 3 dB up.
  if (n === 949) { dl(1.41, 1.41, 1.41, 1.41); out.dr = { ...out.dr, snare: { ...out.dr.snare, semi: 3 } }; }
  if (n === 933 || n === 931) dl(1.41, 1.41, 1.41, 1.41);
  // 587: a brighter kit (drum bus and snare opened up), everything but the kick 3.5 dB up
  if (n === 587) { out.dr = { ...out.dr, busLP: 9500, snare: { ...out.dr.snare, lp: 5200, snap: 0.5 } }; dl(1, 1.5, 1.5, 1.5); }
  // 236: a snappier snare (short, bright, a hard front), snare and hats 2.5 dB up
  if (n === 236) { out.dr = { ...out.dr, snare: { ...out.dr.snare, nDec: 0.11, toneDec: 0.07, nFreq: 2700, snap: 1 } }; dl(1, 1.33, 1.33, 1); }
  // 237: its snare roll comes every fourth time round (was every time), and at least three kicks a bar
  if (n === 237) { out.dx = { ...out.dx, rollEvery: 4 }; out.kickK = 3; }
  // 615: less reverb (the drawing's amount at 0.5, a smaller room on the drums) and a kick whose pitch falls less far and faster
  if (n === 615) { out.revAmt = 0.5; out.dfx = { ...out.dfx, room: 0.08 }; out.dr = { ...out.dr, kick: { ...out.dr.kick, mul: 2.2, sweep: 0.05 } }; }
  // ...and the kicks like it (starting 3.7 times over their note or more, taking 0.095 s or more to fall: 108 maps): each by an amount of its own
  else if (!out.dr.micro && out.dr.kick.mul >= 3.7 && out.dr.kick.sweep >= 0.095) { const h = hash32(n, 0x5e59), u = (h & 255) / 255, v = ((h >>> 8) & 255) / 255; out.dr = { ...out.dr, kick: { ...out.dr.kick, mul: 1 + (out.dr.kick.mul - 1) * (0.45 + 0.4 * u), sweep: out.dr.kick.sweep * (0.5 + 0.4 * v) } }; }
  // 238: other effects on its synths (granular, delay and tremolo in place of shimmer, vibrato and smear; a phaser and wow in place of the lossy stage)
  if (n === 238) { out.fx = ['granular', 'delay', 'tremolo']; out.targets = out.targets.filter(k => !MODT[k].fx || out.fx.includes(MODT[k].fx));
    out.vibe = { ...out.vibe, lossy: 0, phaser: 0.6, phBase: out.vibe.phBase || 700, glitch: null, texture: 0.4 }; out.lush = { delay: 0.45, fb: 0.5, gran: 0.5, lossy: 0, tape: 0.3, all: false }; }
  // ----- v69. One-map changes asked for by the owner.
  // 749: clap, snare and kick 2 dB down. 236: synths 1.5 dB up.
  if (n === 749) dl(0.794, 0.794, 1, 1);
  if (n === 236) tn(1.19);
  // 931: its micro kit sat lower than 725's and 483's because those two have their synths 3 dB down and 931's were at full
  // level. Now its synths are 3 dB down too, and v68's extra 3 dB on snare, hats and percussion is taken back.
  if (n === 931) { tn(0.71); dl(1, 0.71, 0.71, 0.71); }
  // 933 and the snares like it (a strongly pitched body: tone 0.7 or more, not the hand or micro kit): the drawing no longer
  // tunes the snare (its body is on a scale note, and the tuning pulled it off)
  if (out.kit !== 'hand' && !out.dr.micro && out.dr.snare.tone >= 0.7) out.snFix = true;
  // 725: a second vibe chain (graph.js: built the first time a map asks) carries its other voices, with the map's own
  // phaser and its octave copies back; the soft bell keeps the first chain (phaser, lossy, stutter) without copies
  if (n === 725) { const V = out.vibe; out.vibe2 = { targets: (out.voices || []).filter(v => v !== 'fm'), phaser: 0.35, phRate: V.phRate, phBase: V.phBase, harm: { up: V.harm.up, down: V.harm.down } }; out.vibe = { ...V, harm: null }; }
  // ----- v71. One-map changes asked for by the owner.
  // The owner will supply breakbeat samples for 305 and 933. Nothing is built for samples yet.
  // 361: its acid line an octave down, in the bass register, with no jumps up an octave
  if (n === 361) out.bass = { ...out.bass, oct: 0, octP: 0 };
  // 305, 933: more on the synths: every voice through the vibe chain, a stutter on about a third of beats, grain texture, echoes and wow
  if (n === 305 || n === 933) { out.vibe = { ...out.vibe, targets: out.voices.filter(v => !out.mute.includes(v)), texture: Math.max(out.vibe.texture, 0.4), phaser: Math.max(out.vibe.phaser, 0.5), phBase: out.vibe.phBase || 700, glitch: { p: 0.32, slice: 0.125, len: 1 } };
    out.lush = { delay: 0.48, fb: 0.5, gran: 0.4, lossy: 0, tape: 0.45, all: false }; }
  // 931: lots of percussion (percK: a floor of hits a bar once the canvas is busy), of nine kinds: clicks, zaps and rims (micro.many, drumHit)
  if (n === 931) { out.dr = { ...out.dr, micro: { ...out.dr.micro, many: true } }; out.percK = 7; }
  // 236: a kit after Burial: a soft short kick, a woody rim-click snare with crackle behind it, thin shaker hats, rim clicks, a room on all of it, more swing
  if (n === 236) { out.kit = 'lofi'; out.swing = Math.max(out.swing, 0.3);
    out.dr = { ...out.dr, perc: 'rim', busLP: 6500, drive: 0.18,
      kick: { ...out.dr.kick, mul: 2.2, sweep: 0.04, dec: 0.2, click: 0.12, drive: 0.15, tri: false },
      snare: { ...out.dr.snare, tone: 0.45, toneDec: 0.05, nDec: 0.07, nFreq: 1900, nQ: 1.6, snap: 0.6, claps: 1, rim: 0.75, dust: 0.9, beef: 0.2, lp: 5200 },
      hat: { ...out.dr.hat, metal: 0.1, freq: 9500, q: 2.2, dec: 0.03, open: 0.12, openProb: 0.08 } };
    out.dfx = { ...out.dfx, room: 0.2 }; }
  // 099: the acid 4 dB down; the synths take turns note by note (hocket); and two vibe chains that differ: the additive
  // voice and the piano are stuttered and scattered into grains (chain 1, no phaser, no copies), the pluck and the stroke
  // wave go through a deep phaser with an octave-up copy (chain 2)
  if (n === 99) { out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * 0.63 }; out.hocket = true; out.mono = true; out.phr = null; out.solo = null;
    const V = out.vibe; out.vibe = { ...V, targets: ['add', 'piano'], phaser: 0, harm: null, texture: 0.5, glitch: { p: 0.3, slice: 0.125, len: 1 } };
    out.vibe2 = { targets: ['pluck', 'wave'], phaser: 0.8, phRate: V.phRate, phBase: V.phBase, harm: { up: 0.4, down: 0 } }; }
  // ----- v72. One-map changes asked for by the owner.
  // clean, as v57's list: no saturation, lossy stage, drum drive, snare dust, acid distortion or folding
  const mkClean = () => { out.clean = true; out.vibe = { ...out.vibe, sat: 0, lossy: 0 }; if (out.lush) out.lush = { ...out.lush, lossy: 0 };
    out.dr = { ...out.dr, drive: 0, kick: { ...out.dr.kick, drive: 0 }, snare: { ...out.dr.snare, dust: 0 } };
    if (out.bass) out.bass = { ...out.bass, drive: Math.min(out.bass.drive ?? 0, 0.05), ...(out.bass.pal ? { pal: { ...out.bass.pal, dist: 0, src: out.bass.pal.src === 'fold' ? 'triangle' : out.bass.pal.src } } : {}) }; };
  const hk = () => { out.hocket = true; out.mono = true; out.phr = null; out.solo = null; };
  // 348, 236: the snare is a rim click, with a very light clap over it on some hits (snare.rimSn, drumHit)
  if (n === 348 || n === 236) out.dr = { ...out.dr, snare: { ...out.dr.snare, rimSn: true } };
  // 236: hocket, swells (one every four bars, three kinds in turn), nothing crushed or distorted
  if (n === 236) { hk(); mkClean(); out.swell = SW('rev', { every: 2, count: 1 }); out.swells = three(); }
  // 206: clean, hocket, its swell 4.5 dB down, and a kit after the 606: a short round kick, a bright tight snare, thin metal hats, toms
  if (n === 206) { hk(); out.kit = 'electro'; if (out.swell) out.swell = { ...out.swell, lvl: out.swell.lvl * 0.6 }; if (out.swells) out.swells = out.swells.map(w => ({ ...w, lvl: w.lvl * 0.6 }));
    out.dr = { ...out.dr, perc: 'tom6', busLP: 12000,
      kick: { ...out.dr.kick, mul: 2.6, sweep: 0.03, dec: 0.22, click: 0.3, tri: false },
      snare: { ...out.dr.snare, tone: 0.4, toneDec: 0.06, nDec: 0.1, nFreq: 5200, nQ: 0.9, snap: 0.8, claps: 1, rim: 0, beef: 0.15, lp: 9000 },
      hat: { ...out.dr.hat, metal: 0.9, freq: 9000, q: 1.2, dec: 0.03, open: 0.22, openProb: 0.15 } };
    out.dfx = { ...out.dfx, room: 0 }; mkClean(); }
  // 038, 966: swells. 908, 966: a chord progression with borrowed chords.
  if (n === 38 || n === 966) { out.swell = SW('rev', { every: 2, count: 1 }); out.swells = three(); }
  if (n === 908 || n === 966) out.chords = { ...chords, borrow: [0.25, 0.5] };
  // 966: synths 3 dB down, no pad (as a voice or as the chord part)
  if (n === 966) { tn(0.71); out.mute = [...new Set([...out.mute, 'pad'])]; if (out.chords.inst === 'pad' || out.chords.style === 'pad') out.chords = { ...out.chords, inst: 'pluck', style: 'stab', k: 2 }; }
  // 015: on each instrument (not the bass) a note may come back only after four other notes; octaves count as different notes
  if (n === 15) out.norep = 4;
  // 757: a less resonant acid (was 9.6)
  if (n === 757) out.bass = { ...out.bass, res: 4.2 };
  // ----- v73. One-map changes asked for by the owner.
  // 449: drums 2.5 dB down (measured: its drums sit 2.7 dB over the middle of all maps, its synths 0.8 dB over)
  if (n === 449) dl(0.75, 0.75, 0.75, 0.75);
  // 526: a darker snare (one burst, lower band, little rim, a low-pass on it); two vibe chains that differ: bell and
  // stroke wave are stuttered and scattered into grains (chain 1), the pluck goes through a deep phaser with an octave-down copy (chain 2)
  if (n === 526) { out.dr = { ...out.dr, snare: { ...out.dr.snare, claps: 1, rim: 0.2, nFreq: 1700, tone: 0.45, snap: 0.2, nDec: 0.12 } }; out.dmix = { ...out.dmix, lp: [0, 2600, 0, 0] };
    const V = out.vibe; out.vibe = { ...V, targets: ['bell', 'wave'], texture: 0.35, glitch: { p: 0.26, slice: 0.125, len: 1 } };
    out.vibe2 = { targets: ['pluck'], phaser: 0.7, phRate: V.phRate, phBase: V.phBase || 700, harm: { up: 0, down: 0.3 } }; }
  // 544: wow and flutter on each synth's own pitch (its tone bus already had the shared wow at 0.97, which is slight)
  if (n === 544) for (const v of [...out.voices, 'pad']) vm(v, { wob: 0.85 });
  // 450, 887, 705, 867: a chord progression with borrowed chords, and nothing in the upper octave (bell, glass, wood and the chord part an octave down)
  if ([450, 887, 705, 867].includes(n)) { out.chords = { ...chords, oct: 0, borrow: [0.25, 0.5] }; out.instOct = { ...out.instOct, bell: 0, glass: 0, wood: 0 }; }
  // 886, 867: the micro kit (set with the others above); their synths 3 dB down, as in the other micro maps
  if (n === 886 || n === 867) tn(0.71);
  // 757: a wider band-pass on its acid (Q 1.4, was 4)
  if (n === 757) out.bass = { ...out.bass, pal: { ...out.bass.pal, bq: 1.4 } };
  // 406: a mellow bell plays the acid's line (bass.bell, bassVoice): same notes, accents and slides; no filter, no distortion
  if (n === 406) { out.bass = { ...out.bass, bell: true, lvl: 1 }; out.lean = false; }
  // 407: the acid and the other synths take turns
  if (n === 407) out.solo = { slots: [4, 8] };
  // 984: acid 3 dB up
  if (n === 984) out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * 1.41 };
  // 290: a second vibe chain, slight: wood and stroke wave through a shallow slow phaser with a faint octave-up copy (the bell keeps chain 1)
  if (n === 290) { const V = out.vibe; out.vibe2 = { targets: ['wood', 'wave'], phaser: 0.22, phRate: V.phRate * 0.6, phBase: 900, harm: { up: 0.1, down: 0 } }; }
  // 908: its swell (a reverb throw, squeezed) 4.5 dB down and squeezed less: the squeeze brought busy moments up
  if (n === 908) out.swell = { ...out.swell, lvl: out.swell.lvl * 0.6, ott: 0.25 };
  // 717: synths 2 dB down (its swell is a reverb throw fed by them, so it follows)
  if (n === 717) tn(0.794);
  // Claps with a flam, after the Roland boxes (snare.flam, drumHit), two maps each: '808' (dark, three quick bursts
  // and a long tail), '909' (bright and tight), 'wide' (four bursts spread over 60 ms), 'double' (two claps 40 ms apart)
  { const FL = { 143: '808', 225: '808', 265: '909', 275: '909', 173: 'wide', 297: 'wide', 182: 'double', 53: 'double' };
    if (FL[n]) out.dr = { ...out.dr, snare: { ...out.dr.snare, flam: FL[n] } }; }
  // ----- v74. One-map changes asked for by the owner. (n is the number a map was made from; eight pairs have since changed places: PLACE below.)
  // The owner will supply snare samples for 449 and 887. Nothing is built for samples yet.
  // Time signatures (meter: sixteenths in a bar). 7/8: 781, 708, 747, 745, 705, 765. 5/4: 501, 510, 512, 556. 3/4: 333, 340.
  { const MT = { 781: 14, 708: 14, 747: 14, 745: 14, 705: 14, 765: 14, 501: 20, 510: 20, 512: 20, 556: 20, 333: 12, 340: 12 }; if (MT[n]) out.meter = MT[n]; }
  if (n === 449) dl(0.794, 1, 1, 1);   // kick 2 dB down again
  if (n === 526) dl(1, 1.26, 1, 1);   // snare 2 dB up
  // 236: louder, all of it. 867: louder; its swells are reverb and delay throws (csw: the swell into a change of scale too,
  // which was three saw notes); its lead (the additive voice) is a soft, slightly detuned pluck
  if (n === 236) { dl(1.33, 2.4, 1.6, 2.4); tn(1.33); }   // measured: after 2.5 dB up all round its snare and rim clicks were still 9 and 12 dB under the middle of the maps
  if (n === 867) { out.voices = out.voices.map(v => v === 'add' ? 'spluck' : v); out.synth = null; out.vibe = { ...out.vibe, targets: ['pluck'] }; vm('spluck', { lvl: 0.71 });
    out.swell = SW('rev', { every: 2, count: 1 }); out.swells = [SW('rev', { lvl: 0.9 }), SW('dly', { lvl: 0.9, ott: 0.3 })]; out.csw = true; dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }
  // 757: no acid; two vibe chains that differ: bell and stroke wave are stuttered and scattered into grains, crushed a little (chain 1);
  // wood and pluck go through a deep phaser with an octave-down copy (chain 2)
  if (n === 757) { out.bass = null; out.bass2 = null; out.lean = false; const V = out.vibe;
    out.vibe = { ...V, targets: ['bell', 'wave'], phaser: 0, harm: null, glitch: { p: 0.3, slice: 0.125, len: 1 } }; out.lush = { ...out.lush, all: false };
    out.vibe2 = { targets: ['wood', 'pluck'], phaser: 0.75, phRate: V.phRate, phBase: 700, harm: { up: 0, down: 0.3 } }; }
  // 407: a brighter snare, and a second kit of hand percussion beside the first (kit2: congas and bongo, clave, woodblock, cowbell, agogo, shaker, cabasa, tambourine, triangle)
  if (n === 407) { out.dr = { ...out.dr, busLP: Math.max(out.dr.busLP, 11000), snare: { ...out.dr.snare, lp: 7500, nFreq: 5600, snap: 0.85, tone: 0.6 } };
    out.kit2 = { kind: 'aux', lvl: 0.9, lines: [[3, 5], [3, 4], [3, 6]] }; }
  // 777: its kit, and a layer of the micro kit over it (hats and the nine kinds of percussion)
  if (n === 777) out.kit2 = { kind: 'micro', lvl: 1.6, micro: { zap: 2400 + 350 * (hash32(n, 0x5e57) % 6), many: true }, lines: [[2, 9], [3, 5], [3, 3]] };
  // Claps (snare.fl). 225, 173: tighter. 182, 053: slightly darker. 275: 4.5 dB down, over a beefy snare. 265: a snare on
  // every hit, the clap (slightly darker) only as an accent on about a third of them.
  { const FL2 = { 225: { tight: 0.65 }, 173: { tight: 0.55, lvl: 1.4 }, 182: { dark: 0.78 }, 53: { dark: 0.78 },
      275: { lvl: 0.45, under: { lvl: 0.8, tone: 0.5, beef: 1, nFreq: 2300, nDec: 0.12, lp: 6500 } },
      265: { p: 0.34, dark: 0.8, under: { lvl: 1.6, tone: 0.45, beef: 0.35, nFreq: 3200, nDec: 0.11, lp: 8000 } } };
    if (FL2[n]) out.dr = { ...out.dr, snare: { ...out.dr.snare, fl: FL2[n] } }; }
  // 173: much less reverb; hats much busier (mostly sixteenths), their length jumping hit by hit, with more open ones
  if (n === 173) { out.revAmt = 0.4; out.revShort = true; out.dfx = { ...out.dfx, room: 0 }; out.hx = { six: true, dcMod: true, open: 0.3 }; }
  // 908: a deep plucked bass on the root of every chord, and a kick with no note to it
  if (n === 908) { out.bass = subB({ follow: true, pluck: true, hold: 4, dec: 0.5, lvl: 1.4 }); dl(1.6, 1, 1, 1); out.dr = { ...out.dr, kick: { ...out.dr.kick, nopitch: true } }; }
  // 742: a soft beep plays the acid's line (bass.beep, bassVoice): a gently folded triangle, no resonance, no distortion
  if (n === 742) { out.bass = { ...out.bass, beep: true, lvl: 0.65 }; out.lean = false; }
  // 707: a snare after the Roland TR-707's. 512: a kit after the TR-505 (dry: no drive, no room).
  if (n === 707) { out.dr = { ...out.dr, snare: { ...out.dr.snare, r707: true, dust: 0 }, busLP: Math.max(out.dr.busLP, 9000) }; out.snFix = true; dl(1, 1.8, 1, 1); }
  if (n === 512) { out.dr = { ...out.dr, r505: true, drive: 0, busLP: 12000, kick: { ...out.dr.kick, drive: 0 }, snare: { ...out.dr.snare, dust: 0 } }; out.dfx = { ...out.dfx, room: 0 }; out.snFix = true; dl(1.5, 1, 1.2, 0.75); }
  // 556, 330: the crackle at the sides was the lossy stage on the granular delay's output (v49 put it there in maps whose
  // granular feedback is pitch-shifted). Its steps are a fourteenth of full level, the grains are far quieter than one step
  // and sit left and right, so only their peaks got through, as clicks.
  // (v77: that stage is never used now, in any map: graph.js)
  // v75 (numbers here are the ones the maps are made from; the owner now names maps by the number shown)
  if (n === 416) out.dx = { ...out.dx, rollEvery: 4 };   // too many snare rolls: one round in four
  // 041: far too much reverb: a big drum room (0.36), a long smear and a loud reverb throw on top of the reverb itself
  if (n === 41) { out.revAmt = 0.45; out.revShort = true; out.smearAmt = 0.35; out.dfx = { ...out.dfx, room: 0.04 }; out.swell = { ...out.swell, lvl: out.swell.lvl * 0.6 }; }
  if (n === 818) dl(1, 1.41, 1, 1);

  // too much echo on the drums: the drums' send to the delay, or their copy through the vibe chain (which feeds the delay
  // and the granular line). 841 has neither: its nearest thing is the ghost snare beside each main one, now gone
  if (n === 896 || n === 783 || n === 243) out.dfx = { ...out.dfx, delay: out.dfx.delay * 0.3 };
  if (n === 173 || n === 757) out.dfx = { ...out.dfx, vibe: out.dfx.vibe * 0.3 };
  if (n === 841) out.snare = { ...out.snare, adj: 0 };
  if (n === 742) { dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }
  if (n === 707) dl(1, 0.69, 1, 1);   // snare 3.2 dB down
  if (n === 747) dl(1, 1.41, 1.41, 1);
  if (n === 708 || n === 333) out.hx = { six: true, dcMod: true };   // busier hats
  if (n === 340) mkClean();
  // 765 (shown as 777): a snare in place of the clap
  if (n === 765) { out.dr = { ...out.dr, snare: { ...out.dr.snare, claps: 1, snap: 0.7, nDec: 0.17, tone: 0.5, rim: 0.2 } }; dl(1, 1.6, 1, 1); }
  // 745 (shown as 740): sections twice as long (the drums' form and the turns of acid and synths), a beefy kick and a
  // snappy snare (kstd: this hand kit's kick and snare are the ordinary drum voices, not a low drum and a slap)
  if (n === 745) { out.secX = 2; out.solo = { slots: [8, 16] };
    out.dr = { ...out.dr, kstd: true, kick: { ...out.dr.kick, mul: 3.3, sweep: 0.07, dec: 0.4, click: 0.4, drive: 0.35, tri: false }, snare: { ...out.dr.snare, claps: 1, tone: 0.3, toneDec: 0.07, nDec: 0.11, nFreq: 3300, nQ: 0.8, snap: 1, rim: 0.3, beef: 0.25, dust: 0, lp: 9000 }, busLP: Math.max(out.dr.busLP, 10000) }; dl(0.6, 1.8, 1, 1); }
  if (n === 510) dl(1.33, 1.33, 1.33, 1.33);   // shown as 540: drums 2.5 dB up
  if (n === 265) out.dr = { ...out.dr, snare: { ...out.dr.snare, fl: { ...out.dr.snare.fl, under: { ...out.dr.snare.fl.under, lvl: out.dr.snare.fl.under.lvl * 1.41 } } } };
  if (n === 407) out.dr = { ...out.dr, busLP: 14000, snare: { ...out.dr.snare, lp: 11000, nFreq: 7000, snap: 1 } };
  if (n === 984) out.bass = { ...out.bass, lvl: out.bass.lvl * 0.63 };   // acid 4 dB down (v73 had turned it up 3)
  // ----- v76 (the owner names maps by the number shown; n here is the number a map is made from)
  if (n === 416) out.dx = { ...out.dx, sync: true };   // its fill: syncopated snare hits in place of the roll
  // 041: less granular and delay (the tones' and the drums'), borrowed chords, a deep analog bass on the chords' roots
  if (n === 41) { out.granAmt = 0.45; out.dlyAmt = 0.5; out.dfx = { ...out.dfx, delay: out.dfx.delay * 0.4 }; out.chords = { ...chords, borrow: [0.25, 0.5] }; out.bass = subB({ follow: true, analog: true, hold: 12, dec: 0.5, lvl: 1.1 }); out.kickFifth = false; }
  if (n === 818) dl(1, 1.26, 1, 1);   // clap another 2 dB up
  if (n === 243) out.dfx = { ...out.dfx, noSn: true };   // no echo on the clap: every other drum still feeds the delay
  // 841: a funky bass plays the acid's lines, an octave lower
  if (n === 841) out.bass = { ...out.bass, funk: true, oct: 0, lvl: 1.7 };   // level: 1.5 dB under the acid's by measurement (its notes are shorter)
  if (n === 510 || n === 747 || n === 742) { dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }   // shown 540, 747, 742: everything 3 dB up
  if (n === 707) dl(0.84, 0.71, 1, 1);   // kick 1.5 dB down, snare 3 dB more down
  if (n === 708 || n === 333) out.hx = { ...out.hx, deep: true };   // hat length: the sample-and-hold at full depth whatever is drawn
  // ----- v77
  if ([737, 683, 553, 191, 31, 33].includes(n)) out.dark = true;   // the drawing moves how much treble feeds the reverb and delay, only ever down from here
  if ([896, 682, 113, 55].includes(n)) { out.dfx = { ...out.dfx, room: -0.05, vibe: Math.min(out.dfx.vibe || 0, 0.25) }; out.swDrum = 0.06; }   // far less reverb on the drums: their own send, and what reached it through the vibe chain and the throws
  if (n === 58) out.vcap = { fm: 1.5 };   // its soft bell pad: at most three notes every two bars
  if (n === 726) dl(0.65, 1, 1, 1);
  if (n === 16) out.bass = { ...out.bass, lvl: (out.bass.lvl ?? 1) * 0.75 };   // acid 2.5 dB down
  if (n === 41) { out.dr = { ...out.dr, kick: { ...out.dr.kick, dec: 0.16 } }; dl(0.7, 1, 1, 1); }
  if (n === 841) out.bb = 'most';   // snare on beats 2 and 4 most of the time
  if (n === 818) out.dr = { ...out.dr, snare: { ...out.dr.snare, rimSn: true } }, dl(1, 2.2, 1, 1);   // a rim in place of the clap (level by measurement, beside 236's)
  if (n === 747) out.dmix = { ...out.dmix, sat: [null, [0.15, 0.7], null, null] };   // mild saturation on the snare alone
  // ----- v79
  if (n === 58) vm('fm', { lvl: 0.71 });   // its bell 3 dB down
  if (n === 553) out.swell = { ...out.swell, lvl: out.swell.lvl * 0.75 };
  if (n === 191) { out.revShort = true; out.smearAmt = 0.4; out.dark = -7; }   // the short room, and what feeds it is never brighter than 7 dB down at the top
  // 041: snare on beats 2 and 4 only, 1.5 dB down, and two or three short dull ghosts a round (its breakbeat keeps the kick)
  if (n === 41) { dl(1, 0.84, 1, 1); out.bb = true; out.snare = { ...out.snare, g316: 0, adj: 0, few: 3 }; out.gk = 2; out.gkLen = 0.4; }
  if (n === 841) dl(1, 0.84, 1, 1);
  // 818: lines and busy synth thinned, a stutter on all the line voices, the rim 3 dB up
  if (n === 818) { out.thin = 0.6; out.seq = { ...out.seq, k: 4, every: 2 }; out.vibe = { ...out.vibe, targets: out.voices.slice(), glitch: { p: 0.32, slice: 0.125, len: 1 } }; dl(1, 1.41, 1, 1); }
  // Some maps for each way of playing ghost snares, held to that one way so the owner can compare them (each already had it among its three)
  { const GK = { 686: 0, 820: 0, 304: 1, 552: 1, 151: 2, 583: 2, 50: 3, 617: 3, 135: 4, 437: 4, 46: 0, 89: 5,   // v81: 046 was the brush
      /* v81, more examples */ 48: 2, 241: 2, 665: 2, 861: 2, 969: 2, 195: 3, 534: 3, 581: 3, 802: 3, 913: 3, 174: 0, 343: 5, 357: 2, 262: 4, 809: 2, /* v82: these four were or could be the brush */ 466: 5, 803: 5 }; if (GK[n] != null) out.gk = GK[n]; }
  // ----- v80
  // 181: the synths take turns note by note (hocket)
  // (v81: its borrowed chords are gone again, and with them the progression that was only there to carry them; 506 has its own back)
  if (n === 181) { out.hocket = true; out.mono = true; out.phr = null; out.solo = null; }
  if (n === 191) dl(0.71, 1, 1, 1);   // kick 3 dB down
  if (n === 841) dl(0.79, 1, 1, 1);   // kick 2 dB down
  // ----- v81
  // 723: every synth but the bass 3 dB down
  if (n === 723) { for (const v of out.voices) vm(v, { lvl: (((out.vmix || {})[v] || {}).lvl || 1) * 0.71 }); out.swell = { ...out.swell, lvl: out.swell.lvl * 0.71 }; }
  // 050: a narrow band near 7 kHz on its ghost snares and very metallic open hats at 4 kHz both rang: the ghosts' band
  // is wide and they are 5 dB down; the hats are more noise than metal, open less often and for less long, 2 dB down
  if (n === 50) { out.gkSet = { nQ: 0.6 }; out.gkLvl = 0.45; out.dr = { ...out.dr, hat: { ...out.dr.hat, metal: 0.35, q: 0.8, freq: 8000, open: 0.12, openProb: 0.08 } }; dl(1, 1, 0.8, 1); }
  // 583: its snare roll comes every eight bars (was two), always at one rate, each hit the same but for its level; no fills
  if (n === 583) out.dx = { ...out.dx, rollEvery: 4, even: true };
  // ----- v82
  // 047: the acid's line on a funky stab; 262: a pulsing 80s synth bass in place of the acid (levels by measurement)
  if (n === 47) out.bass = { ...out.bass, stab: true, lvl: 0.8 };
  if (n === 262) { out.bass = { ...out.bass, pulse: true, run: true, oct: 0, cyc: 1, span: 4, lvl: 1 }; out.lean = false; }
  // 484, 191: syncopated snare figures in place of the roll, every fourth bar (v83: 191 no longer in triplets)
  if (n === 484) out.dx = { ...out.dx, sync: true, rollEvery: 2 };
  if (n === 191) out.dx = { ...out.dx, sync: true, rollEvery: 2 };
  // a busy micro kit beside the first one (056's drum bus is very dark: there it goes round it, kit2.clear)
  if ([262, 56, 617, 911, 181].includes(n)) out.kit2 = { kind: 'micro', lvl: n === 56 || n === 181 ? 1.6 : 2, clear: n === 56, micro: { zap: 2200 + 350 * (hash32(n, 0x5e73) % 8), many: true }, lines: [[2, 11], [3, 7], [3, 5]] };
  if (n === 262 || n === 241) out.dr = { ...out.dr, snare: { ...out.dr.snare, odd: n === 262 ? 'plate' : 'spring' } };   // a strange metal snare
  if (n === 262) out.gkLvl = 1.6;
  if (n === 357) out.gkLvl = 1.8;
  if (n === 398) { dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }   // everything 3 dB up
  if (n === 343) { dl(1, 0.71, 1, 1); out.gkLvl = 1.41; }   // main snare 3 dB down, its ghosts as they were
  // 969: a snappier snare; 802: a tighter one, hats 3.5 dB down
  if (n === 969) out.dr = { ...out.dr, snare: { ...out.dr.snare, nDec: 0.11, toneDec: 0.05, nFreq: 4200, nQ: 0.8, snap: 1, beef: 0.3 } }, dl(1, 1.3, 1, 1), out.gkLvl = 1.4;
  if (n === 802) { out.dr = { ...out.dr, snare: { ...out.dr.snare, nDec: 0.065, toneDec: 0.035, beef: 0.2, snap: 0.8 } }; dl(1, 1.5, 0.67, 1); out.gkLvl = 0.68; }
  if (n === 913) { out.bass = out.bass2; out.bass2 = null; }   // the dark pad that droned is gone; the sub that lay under it is the bass
  // ----- v83
  const bs = t => { if (out.bass) out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * t }; if (out.bass2) out.bass2 = { ...out.bass2, lvl: (out.bass2.lvl || 1) * t }; };
  const tones = t => { tn(t); bs(1 / t); };   // every synth but the bass
  const vl = v => ((out.vmix || {})[v] || {}).lvl || 1;
  const sn = o => { out.dr = { ...out.dr, snare: { ...out.dr.snare, ...o } }; };
  const micro2 = () => { out.kit2 = { kind: 'micro', lvl: 2, micro: { zap: 2200 + 350 * (hash32(n, 0x5e73) % 8), many: true }, lines: [[2, 11], [3, 7], [3, 5]] }; };
  if (n === 247 || n === 241) { out.bass = out.bass2; out.bass2 = null; }   // no pad: the sub that lay under it is the bass
  if (n === 552) hk();
  if ([405, 47, 449, 538, 942].includes(n)) { dl(1.41, 1.41, 1.41, 1.41); bs(1.41); }   // drums and bass 3 dB up
  if ([81, 643, 147].includes(n)) { dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }   // everything 3 dB up
  if (n === 962) { bs(1.26); out.lslow = true; }   // acid 2 dB up; the lines fill in much later
  if (n === 398 || n === 241) tones(0.71);
  if (n === 191 || n === 911) out.chords = { ...chords, borrow: [0.25, 0.5] };
  if (n === 617) out.vibe = { ...out.vibe, targets: out.voices.slice(), glitch: { always: true, sec: true, p: 1, slice: 0.25, len: 1 } };   // a stutter that is on throughout some sections and off throughout the others
  if (n === 342) out.bass = { ...out.bass, envAmt: out.bass.envAmt * 0.7, pal: { ...out.bass.pal, base: out.bass.pal.base * 0.5 } };
  const gk = t => { out.gkLvl = (out.gkLvl || 1) * t; };   // ghost snares keep their level where only the main snare moves
  if (n === 357) { dl(1, 0.71, 1, 1); gk(1.41); }
  if (n === 174) { dl(1, 1.41, 1.41, 1); gk(0.71); out.hx = { six: true, wide: true, vary: true, more: true, dcMod: true, deep: true, open: 0.16 }; out.dx = { ...out.dx, hatK: Math.max(out.dx.hatK, 12) }; }
  if (n === 802) { vm('piano', { wob: 0.45 }); vm('glass', { lvl: vl('glass') * 0.6 }); }   // its chords are on the piano; the glass voice is the high one
  if (n === 489) { out.bass = { ...out.bass, pulse: true, pluckier: true, oct: 0, lvl: 1 }; out.lean = false; }
  if (n === 847) dl(1, 1, 0.67, 1);
  if (n === 320 || n === 951) { out.bass = subB(); out.lean = false; sn({ nFreq: 4800, nQ: 0.8, nDec: 0.09, toneDec: 0.05, lp: 8500, snap: 0.9, rim: 0.2, beef: 0.25, dust: 0.15 }); }
  if (n === 951) { vm('pluck', { lvl: vl('pluck') * 0.63 }); out.dr = { ...out.dr, busLP: 7000 }; dl(1, 3, 1, 1); }   // (its drum bus was so dark that no snare could be bright)
  if (n === 259 || n === 793) { vm('bell', { lvl: vl('bell') * 0.63 }); out.seq = { ...out.seq, lvl: (out.seq.lvl || 1) * 0.63 }; }   // the bell voice and the bell-like busy synth 4 dB down
  if (n === 259) { out.bb = true; out.dr = { ...out.dr, punch: 1 }; out.bass = { ...out.bass, pulse: true, oct: 0, lvl: 1 }; }
  if (n === 138) out.swing = 0;
  if (n === 218) { out.swell = { ...out.swell, kind: 'rev', bend: 0, notes: 1 }; out.swells = [SW('rev', { lvl: 0.9 }), SW('dly', { lvl: 0.9, ott: 0.3 })]; }
  if (n === 492) { sn({ nDec: 0.09, toneDec: 0.045, nFreq: 3600, nQ: 0.9, snap: 1, beef: 0.3, lp: 9000 }); dl(1, 1.5, 1, 1); micro2(); }
  if (n === 749) micro2();
  if (n === 646) { dl(1, 1.41, 1.41, 1); gk(0.71); }
  if (n === 880) { vm('glass', { lvl: vl('glass') * 0.56 }); out.dlyAmt = 0.6; dl(1.41, 1.95, 1.41, 1.41); gk(0.6); sn({ nDec: 0.09, toneDec: 0.05, nFreq: 4400, nQ: 0.8, snap: 0.95, rim: 0.2, beef: 0.25, lp: 9000 }); }
  if (n === 286) { dl(1, 0.71, 1, 1); sn({ rim: 0.2, nQ: 0.6, tone: 0.25 }); }   // its ring was the rim tone in a narrow band
  // ----- v84 (map numbers are the ones shown)
  const sw = t => { if (out.swell) out.swell = { ...out.swell, lvl: out.swell.lvl * t }; if (out.swells) out.swells = out.swells.map(w => ({ ...w, lvl: w.lvl * t })); };
  if (n === 933) { sw(0.71); sn({ tone: 0.35, semi: 7, toneDec: 0.035, nDec: 0.05, nFreq: 7000, nQ: 0.8, lp: 12000, snap: 0.9, rim: 0.05, beef: 0, dust: 0.05 }); out.dr = { ...out.dr, busLP: 12000 }; dl(1, 1.85, 1, 1); out.gk = 5; gk(0.5); }   // (levels here and below by measurement)
  // 342: swells of three kinds; its electric piano always goes through the stutter (nothing else does) with wow and flutter
  if (n === 342) { out.swells = [SW('rev', { lvl: 0.75 }), SW('synth', { lvl: 0.75, notes: 2, bend: 12 }), SW('dly', { lvl: 0.75 })]; out.swell = { ...out.swells[0], every: 2, count: 2 }; vm('piano', { wob: 0.75 }); out.vibe = { ...out.vibe, targets: ['piano'], glitch: { always: true, p: 1, slice: 0.25, len: 1 } }; }
  if (n === 449) { out.bass = subB({ reg: true }); out.mute = ['pad']; sn({ nFreq: 1500, nQ: 0.7, lp: 2600, rim: 0.2, beef: 0.8, tone: 0.45 }); dl(1, 0.52, 1, 1); }
  if (n === 247 || n === 793) { dl(1.41, 1.41, 1.41, 1.41); tn(1.41); }
  if ([709, 74, 977, 881].includes(n)) sw(0.5);
  if (n === 816 || n === 527) tones(0.71);
  if (n === 266) { sn({ rimSn: true }); out.dr = { ...out.dr, busLP: Math.max(out.dr.busLP, 4500) }; dl(1, 7, 1, 1); }
  if (n === 74) dl(0.71, 1, 1, 1);
  if (n === 259) bs(1.41);
  // 009, 977, 507, 063: UK garage. Two-step beats (GARAGE, buildDrums), heavily swung; a short round kick, a crisp snare
  // or clap on 2 and 4, rim-tap ghosts, bright shuffled hats, rims and shakers skipping round them
  if ([9, 977, 507, 63].includes(n)) {
    const clap = n === 9 || n === 63, u = i => (hash32(n, 0x5e75, i) & 255) / 255;
    out.ukg = true; out.kit = 'electro'; out.swing = 0.62; out.tre = 0; out.form = null; out.hx = null; out.gk = 1;
    out.snare = { g316: 0, gp: 0.8, adj: 0, brk: GARAGE[0], bi: 0 }; out.dx = { ...out.dx, hatK: 0, ratchet: 0, kick316: null, snare316: null, roll: 0 };
    out.dr = { ...out.dr, busLP: 13000, drive: 0.1, perc: 'skip',
      kick: { mul: 3 + u(1), sweep: 0.032, dec: 0.2 + 0.08 * u(2), click: 0.35, drive: 0.12, tri: false },
      snare: { tone: 0.4, toneDec: 0.05, nDec: 0.09 + 0.03 * u(3), nFreq: 3200 + 1400 * u(4), nQ: 0.7, snap: 0.9, claps: 1, rim: 0.15, dust: 0.05, beef: 0.3, lp: 10000,
        ...(clap ? { flam: '909', fl: { tight: 0.85, lvl: 0.8, under: { lvl: 0.8, tone: 0.4, beef: 0.3, nFreq: 3600, nDec: 0.08, lp: 9000 } } } : {}) },
      hat: { metal: 0.45, freq: 9000 + 1500 * u(5), q: 0.9, dec: 0.032, open: 0.15, openProb: 0 } };
    dl(1, { 9: 0.7, 63: 0.4, 977: 1.85, 507: 1.7 }[n], 2, 1.4);
  }
  // ----- v85 (map numbers are the ones shown; levels by measurement)
  if (n === 449) { sn({ claps: 1, nFreq: 1900, nQ: 0.6, nDec: 0.17, tone: 0.5, toneDec: 0.13, snap: 0.6, lp: 5200, rim: 0, beef: 1, dust: 0.1 }); dl(1, 7, 1, 1); }   // a thick snare in place of the clap
  if (n === 177) micro2();
  if (n === 816 || n === 527) { sn({ nDec: 0.085, toneDec: 0.045, nFreq: 4600, nQ: 0.8, lp: 9500, snap: 0.95, rim: 0.1, beef: 0.25, dust: 0.1 }); out.dr = { ...out.dr, busLP: Math.max(out.dr.busLP, 7500) }; dl(1, n === 816 ? 1.3 : 3.5, 1, 1); }
  if (n === 74) out.dr = { ...out.dr, drive: 0.25, kick: { ...out.dr.kick, mul: 2, sweep: 0.045, drive: 0.03, dec: 0.45 } }, dl(1.4, 1, 1, 1);   // little drive, little pitch drop
  if (n === 259) bs(1.26);   // acid 2 dB up
  if (n === 25) { dl(1.78, 1.78, 1.78, 1.78); tn(1.78); }
  if (n === 25 || n === 91) { sn({ rimSn: true }); out.dr = { ...out.dr, busLP: Math.max(out.dr.busLP, 6000) }; dl(1, n === 25 ? 2.1 : 5.9, 1, 1); out.gk = n === 25 ? 4 : 0; }
  if (n === 97) { sw(2); out.swell = { ...out.swell, every: 2, long: 0.6 }; }   // its swells came once in eight bars, some a sixteenth long, 8 dB under the music
  // ----- v86 (map numbers are the ones shown; levels by measurement)
  { const id0 = placeOf(n);   // the number shown (the swell lists were measured by it)
    if ([155, 324, 91, 849, 889, 109, 914, 25, 789, 786, 611, 722, 817].includes(id0)) sw(0.71);
    else if ([378, 223, 841].includes(id0)) sw(0.84);
    else if (SW_LOUD.includes(id0)) sw(0.79); }   // the other loud throws that were not among the 20 loudest: 2 dB down
  if (n === 816) { sw(0.79); dl(1.26, 1.26, 1.26, 1.26); tones(0.79); }
  if ([223, 789, 722, 74].includes(n)) { const u = n === 74 ? 1.41 : 1.19; dl(u, u, u, u); tn(u); }   // (v87: 223, 789, 722 back down 1.5 dB)
  if (n === 135 || n === 223) sw(0.71);   // v87: swells 3 dB more down
    // too quiet: everything 3 dB up (a throw follows the synths, so the swell cuts above are against the music)
  if (n === 223) dl(1, 1, 1, 0.5);   // its cowbell
  // 135: a pulsing 80s bass with a run of its own (262's kind), busier hats
  if (n === 135) { out.bass = { ...acid, pulse: true, run: true, oct: 0, cyc: 1, span: 4, lvl: 1 }; out.dx = { ...out.dx, hatK: 12 }; out.hx = busyHats; }
  if (n === 91) { vm('piano', { lvl: vl('piano') * 0.71 }); vm('wood', { lvl: vl('wood') * 0.71 }); }   // the two voices that feed the grain texture
  if (n === 155) { sn({ nFreq: 1500, nQ: 1, clp: 2300, snap: 0, rim: 0.1 }); dl(1, 1.15, 1, 1); }   // a darker clap (v87: clp, the clap's own low-pass; v86's lp never reached it: that one is the lofi kit's)
  if (n === 957) { out.dx = { ...out.dx, ratchet: 0 }; out.hx = { dcMod: true, deep: true }; }   // no ratchets (they read as echoes); the hats' length jumps instead
  // 788: a short, light kick and snare
  if (n === 788) { out.dr = { ...out.dr, kick: { ...out.dr.kick, mul: 2.1, sweep: 0.045, dec: 0.26, drive: 0.15, click: 0.2 } }; sn({ claps: 1, nDec: 0.11, toneDec: 0.05, beef: 0.1, dust: 0.25 }); dl(1.5, 2.3, 1, 1); }
  if (n === 889) out.dr = { ...out.dr, kick: { ...out.dr.kick, mul: 2.1, sweep: 0.05, dec: 0.2, drive: 0.08, click: 0.18 } }, dl(1.3, 1, 1, 1);   // lighter kick
  // ----- v88 (map numbers are the ones shown; none of these is among the swapped places)
  if (n === 566 || n === 107) { dl(1.41, 1.41, 1.41, 1.41); bs(1.41); }   // drums and the sub 3 dB up (566's kit is 708's: DRUM_SWAP)
  if (n === 975) out.dx = { ...out.dx, ratchet: 0 };
  // no pad: the dark pad bass goes and the sub that lay under it is the bass (as in 913, 247, 241); 43's pad line voice too
  if ([43, 134, 271, 308].includes(n) && out.bass2) { out.bass = out.bass2; out.bass2 = null; if (out.voices.includes('pad')) out.mute = [...new Set([...(out.mute || []), 'pad'])]; }
  if (n === 86 || n === 190) micro2();
  if (n === 196) { sn({ nDec: 0.09, toneDec: 0.045, nFreq: 3600, nQ: 0.9, snap: 1, beef: 0.3 }); dl(1.33, 1.33, 1.33, 1.33); }   // drums 2.5 dB up, a short bright snare
  // 242: the pad (the dark pad bass, and the pad line voice with it) gives way to an acid line; the sub goes too, so
  // there is one bass; the acid and the three voices left take turns
  if (n === 242) { out.bass = { ...acid, lvl: 0.8 }; out.bass2 = null; out.lean = false; out.mute = [...new Set([...(out.mute || []), 'pad'])]; hk(); }
  if (n === 390) out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * 0.63 };   // the dark pad 4 dB down; its sub as it was
  if (n === 271) sw(0.71);
  if (n === 280) dl(1.33, 1.33, 1.33, 1.33);
  // ----- v89 (map numbers are the ones shown; none of these is among the swapped places)
  // 783: a lighter kit (short kick with little drive, a short thin clap, less drive on the bus), busy hats for some
  // sections (hx.sec), no tremolo
  if (n === 783) { out.dr = { ...out.dr, drive: 0.45, kick: { ...out.dr.kick, mul: 2.1, sweep: 0.05, dec: 0.22, drive: 0.15, click: 0.12 } }; sn({ nDec: 0.11, toneDec: 0.07, beef: 0.08, dust: 0.3 }); dl(1.33, 1.5, 1, 1);   // (levels by measurement: kick and clap end about 2 dB under what they were)
    out.fx = out.fx.filter(f => f !== 'tremolo'); out.targets = out.targets.filter(k => !MODT[k].fx || out.fx.includes(MODT[k].fx)); out.hx = { ...out.hx, sec: true }; }
  // 107: EDM sounds: a supersaw lead, a bright resonant pluck, a soft detuned pluck and a brighter FM bell for the
  // four voices; supersaw chord stabs; a saw busy synth with more resonance; echoes
  if (n === 107) { const to = { fm: 'ssaw', wave: 'eplk', piano: 'spluck', wood: 'fm' }; out.voices = out.voices.map(v => to[v] || v);
    out.syn = { ...out.syn, ratio: 2, index: 3.4, idxDec: 0.35, index2: 1.1 }; out.vibe = { ...out.vibe, targets: ['pluck'], phaser: 0.35 };
    if (out.chords) out.chords = { ...out.chords, inst: 'ssaw' }; if (out.seq) out.seq = { ...out.seq, type: 'sawtooth', res: 5.5 };
    out.lush = { delay: 0.45, fb: 0.45, gran: 0, lossy: 0, tape: 0, all: false }; }
  // 043: the voices that go through the lossy stage (FM and pluck) play at most a note a bar, and the third voice goes
  // round that stage; busy hats for some sections
  if (n === 43) { out.vcap = { ...out.vcap, fm: 1, pluck: 1 }; if (out.lush) out.lush = { ...out.lush, all: false }; out.hx = { ...out.hx, sec: true }; }
  // 134: hocket; a stronger kick (the ordinary kick voice in its hand kit: kstd 'kick')
  if (n === 134) { hk(); out.dr = { ...out.dr, kstd: 'kick', kick: { ...out.dr.kick, mul: 3.6, sweep: 0.07, dec: 0.42, click: 0.35, drive: 0.4, tri: false } }; dl(0.71, 1, 1, 1); }   // (measured: 3 dB over the old kick)
  if (n === 271) sw(0.71);
  if ([43, 134, 271, 308].includes(n)) micro2();
  // 196: snare 3 dB up; the voices (all four go through the lossy stage) get a phaser, grain texture, a stutter, echoes
  // and wow, and play about two thirds of their notes
  if (n === 196) { dl(1, 1.41, 1, 1); out.vibe = { ...out.vibe, phaser: 0.55, texture: 0.4, glitch: { p: 0.2, slice: 0.125, len: 1 } }; out.lush = { delay: 0.5, fb: 0.5, gran: 0, lossy: 0, tape: 0.6, all: true }; out.thin = 0.68; }
  if (n === 242) out.bass = { ...out.bass, stab: true, lvl: (out.bass.lvl || 1) * 1.5 };   // the acid line on the stabby subtractive bass (047's)
  // A hocket in which only the sounding note is heard (hkMute, scheduler.js): five maps that had no hocket
  if ([355, 419, 467, 475, 899].includes(n)) { hk(); out.hkMute = true; }
  // More kinds of ratchet (dx.rat, buildDrums), each on two maps that already had ratchets
  { const R = { 158: 'rise', 393: 'rise', 176: 'accel', 346: 'accel', 428: 'pitch', 631: 'pitch', 66: 'four', 947: 'four', 804: 'six', 728: 'six' }; if (R[n] && out.dx.ratchet) out.dx = { ...out.dx, rat: R[n] }; }
  // The swell that leads the drums back in after a dropout (buildSwells), in maps with no swell of their own: a synth
  // swell, since a throw would keep one more reverb running for something that seldom happens
  { const h = hash32(n, 0x5e77); out.dsw = SW('synth', { notes: 2 + h % 2, wave: ['sawtooth', 'sawtooth', 'triangle', 'square'][(h >> 3) % 4], bend: [0, 12, -12, 7, 0][(h >> 6) % 5], lvl: 0.75 }); }
  // every snare roll is an even one (583's, v81), and none has a fill on top of it. How often a roll comes is as it was
  if (out.dx.roll && !out.dx.sync) out.dx = { ...out.dx, even: true };
  // A replaced kit takes a trim of its own (graph.js, kitTrim), not the one of the kit it is named after: half its
  // measured distance from the middle of 60 maps (-29.6 dB for one standard pattern). Only kits the owner has not
  // levelled by hand since: 483 and 886 (micro), 512 (shown 505: the 505 kit), 206 (the 606-like kit).
  { const KT = { 188: 1, 483: 0, 886: 0.9, 512: 0.3, 206: 0.3 }; if (KT[n] != null) out.ktrim = KT[n]; }
  if (tnAcc !== 1 && out.chords && !out.voices.includes(out.chords.inst)) out.chords = { ...out.chords, lvl: out.chords.lvl * tnAcc };
  // Dissolve (v69): what a dissolving mark does to its notes, one of five per map: fade, low-pass away, high-pass away,
  // notes dropping out, the dry sound leaving while reverb and echo stay
  out.dz = hash32(n, 0x5e5d) % 5;
  // Moving strokes (v64, Glitch's Loop, Trace and Ripple) reach further in a little over half of all maps: some of them trigger
  // drums, some bend the synths' (v77: none bend the drums' sound any more) (arranger.js: movers; scheduler.js: movAt)
  { const h = hash32(n, 0x5e58), b = k => (h >>> k) & 1, u = k => ((h >>> k) & 15) / 15;
    const trig = (h >>> 3) % 6 === 0, sm = (h >>> 7) % 6 === 0;
    out.mov = trig || sm ? { trig, sm: sm ? { bright: b(22) || !b(23) ? 0.7 + 0.7 * u(24) : 0, pan: b(23) ? 0.8 : 0 } : null } : null; }
  out.spaces = !!out.synco || (!out.bass && !out.seq && !out.chords && !out.phr && !out.ghost);
  // The air swell is gone everywhere: each becomes one of the other kinds (a choice of its own per map)
  { const noAir = (w, k) => w && w.kind === 'air' ? { ...w, kind: ['synth', 'rev', 'dly'][hash32(n, 0x5e4c, k) % 3] } : w;
    out.swell = noAir(out.swell, 0); if (out.swells) out.swells = out.swells.map((w, i) => noAir(w, i + 1)); }
  return out;
}
// v51: maps that trade drums (708's drums and tones were liked, but not together: 566 has few, slow hits)
const DRUM_KEYS = ['kit', 'dr', 'dx', 'snare', 'form', 'drumPerm', 'drumK', 'dfx', 'kickFifth'], DRUM_SWAP = { 708: 566, 566: 708 };
// v57: maps whose tones sat far over their drums (measured, one hit pattern and one phrase per map): [drums dB up, tones dB down]
// Rule: a map whose tones-minus-drums figure was more than 1.2 dB over the median (-5.6 dB) gets 1.5 times its distance from
// (median + 0.7) as a correction, 6 dB at most, half as drums up and half as tones down. One letter per map: a = none, each step 0.5 dB in all.
const BAL_T = 'aadeaaaddaaaaaaaaaacaaamaaaaeamaffahadaaaaaacaaaadaaaahadfecaaeamaaimaeaaaamadaaaaaeahcaaaaaajajcmaaaaacaaaaaaaamdaagafaaaacamfaaaaaeacaaaaadaageiamaaecaaaaaaaaaaaegaaaaaaddahaeiaaaaaaaaaaamaaaafaahcchaaaalaaaaaeaaaciafaafaaacaalmajahagaaagadmaaacafealaaagmhaacaamadaaaaeeaaheacaaaaaakaaaaihdaaaaaaaaeaaaaaamcaaiaalaaaaaaaaaaaaaaaamaaaeaamadaadaaaaacamaamaaaalaidaaafaaacagacaaaaaahaaadaaaaaadcaaakcaaaaaachadaaaaaaacacaamalcaclaaeaahamhaaaeahlaagaaaeacgaicadkaajacagahaggaahacaaaaaamahaamaeaamaaamiaaaakmaaaaammaaaamaaaaaacaaaaadaaafagakmaaaaaaccaaaamadaamaaaaaaaiaaamadeiamaamajajaaaaaaaaaagaadcfaaaaaaaaiaaaaaaaeahaaaakaaaaaiaceeaamcaaaacflaaadmaaaahadfaaaakdaaaaadacaaaaakfaaaaaaahmaaaaaafaaaajacamaaafaaaafamadaagaleaaadaamdalmaaalcacamamaaegaaaadmafaaaaaahacfaaaaafckaaaaaaaaiaaaaaaaaeeaagdaeamaadaaddaaaaecaafcaaaaiaeaaaaaamaamcmaaaalaaaaaaaaaalmaaaaaaecaahaimadjaaeaagagaagaaaaaaaeaaiaaaaahaeaacfaaaaaamiajdaaaaaaahahkfadeaaacadaaaaaaaaaaaaaaaaaamaaaaaaaaaaaaaaadjaafkaaahacaaaakmaaaacaaaakaa';
function balance(out, n) {
  const k = n === 738 ? 6 : BAL_T.charCodeAt(n) - 97;   /* 738 measured only 1.5 dB over; the owner named it, so 3 dB */ if (!(k > 0)) return; const b = [k * 0.25, k * 0.25];
  const d = Math.pow(10, b[0] / 20), t = Math.pow(10, -b[1] / 20), L = (out.dmix && out.dmix.lvl) || [1, 1, 1, 1];
  out.dmix = { ...out.dmix, lvl: L.map(x => x * d) };
  out.vmix = Object.fromEntries(out.voices.map(v => [v, { ...(out.vmix || {})[v], lvl: (((out.vmix || {})[v] || {}).lvl || 1) * t }]));
  if (out.seq) out.seq = { ...out.seq, lvl: (out.seq.lvl || 1) * t };
}
// Acid levels, by measurement. v60: lines that sat far over their drums (twelve acid notes against the map's drum
// pattern, filter at rest and at both ends of its travel) lost 2.5 to 6 dB (50 maps, and 517, 323, 451 by ear).
// v61: the sources levelled. Each acid map's twelve notes with the filter at rest, measured alone (median -25.5 dB;
// they ran from 27 dB under it to 6 over, mostly from the source, the kind of filter and its resonance; by kind of
// source the medians were already within 1 dB). A map over the median by 0.75 dB or more loses the whole excess (or
// its v60 figure if that is more); one under it gains half its shortfall, 3 dB at most (a line that is quiet because
// its filter rests shut gets loud when it opens). Where the filter moves to is not levelled. 179: 2.5 dB more, by ear.
// dB down per map (negative: up):
const ACID_T = {5: -3, 7: 2.5, 8: 1.5, 13: 3, 14: -3, 23: 4, 28: 2, 31: -1, 36: -2.5, 44: 5, 47: -1.5, 57: 3, 64: -0.5, 69: 1.5, 77: -1, 99: -1.5, 111: 4, 115: -2, 116: 3.5, 154: -2, 166: 1.5, 170: 1, 173: -1, 179: 2.5, 182: -2.5, 198: 1.5, 200: -2.5, 203: -2.5, 205: 4.5, 206: -1, 208: -1, 213: -0.5, 215: 1.5, 237: 3, 246: -3, 250: -2, 254: 1, 259: 2, 277: -1, 278: -2, 279: 4.5, 289: -3, 295: -2.5, 296: 4, 302: -1, 306: 3, 316: 2, 320: 3.5, 323: 3, 333: 4, 335: -2, 342: 2, 357: -1, 361: 6, 369: 2.5, 370: 2.5, 374: -3, 384: -2.5, 385: 3, 387: 6, 392: -1, 394: -1, 395: -2.5, 396: -3, 406: -0.5, 407: -1, 410: 2, 429: -0.5, 434: 3, 436: 4, 447: 1.5, 451: 3, 460: -1, 462: 5.5, 463: 2.5, 466: 3.5, 489: -2.5, 490: 4, 498: -1.5, 499: 1, 502: -1.5, 505: 1.5, 516: 4.5, 517: 4.5, 530: 4.5, 531: 2, 540: 1.5, 541: -2.5, 549: -1, 580: 6, 621: 6, 628: -3, 640: -1.5, 641: 2.5, 645: 2.5, 657: 3.5, 679: -1.5, 683: -2, 696: 1.5, 701: 4, 702: 3, 703: 5.5, 709: 2, 721: -3, 723: 4, 727: 3, 737: 3, 741: 1.5, 742: -2.5, 745: 1.5, 749: 4.5, 751: -1, 752: 3, 757: -2.5, 761: -2, 767: -1.5, 768: -3, 773: -0.5, 778: 2.5, 779: -1.5, 781: -3, 797: 1.5, 803: -3, 811: 3.5, 818: -3, 822: -2, 831: 3, 834: -2.5, 841: 5, 868: 3.5, 872: 3.5, 877: -2, 878: -3, 893: -0.5, 904: 3, 905: 4.5, 906: -3, 918: 5, 920: -1.5, 921: -1.5, 922: -1, 924: -2, 926: -3, 927: -0.5, 929: -2.5, 931: -0.5, 939: 5.5, 940: 3.5, 951: -1.5, 954: -3, 962: 4.5, 970: 4.5, 974: 4, 976: -3, 984: 3, 989: 5, 991: 4, 995: -1, 997: 3, 998: 2};
// v72: the tempos the dice may give a map. Acid maps: never under 85, mostly over 105, most of all over 120
// (per tempo: 85 to 104 one part, 105 to 120 four parts, 121 to 149 six parts). Other maps: 62 to 149, all alike.
export function tempoPool(n, from) {
  const acid = (() => { const b = makeMap(n).bass; return !!b && b.kind === 'acid' && !b.bell; })(), ok = [];
  for (let b = acid ? 85 : 62; b <= 149; b++) if (from == null || Math.abs(b - from) > 10) for (let k = acid ? (b > 120 ? 6 : b >= 105 ? 4 : 1) : 1; k > 0; k--) ok.push(b);
  return ok;
}
// v74: maps that have changed places (the number shown on the left plays the map made from the number on the right).
// Everything seeded keeps to the number a map was made from (MAP.n); MAP.id is the number it is shown under.
const PLACE = {};
for (const [a, b] of [[781, 780], [745, 740], [705, 704], [765, 777], [501, 500], [510, 540], [512, 505], [556, 555]]) { PLACE[a] = b; PLACE[b] = a; }
export const placeOf = n => PLACE[n] ?? n;
// v86: maps flagged for loud swells in v84 (throw level 1.6 or more) that were not among the 20 loudest measured in v85
const SW_LOUD = [482, 271, 165, 388, 336, 708, 135, 478, 637, 891, 477, 518, 407, 675, 958, 162, 940, 429, 369, 590, 277, 689, 557, 182, 400, 302, 875, 625, 645, 615, 16, 460, 800, 325, 588, 143, 909, 761, 569, 533, 391, 668, 512, 128, 372, 112, 766, 161, 101, 785, 506, 283, 595, 698, 105, 293, 239, 912, 142, 212, 97, 329, 139, 890, 331, 847, 501, 454, 350, 619, 623, 210, 833, 953, 815, 814, 594, 104, 781, 119, 140, 321];
export function makeMap(id) {
  const n = placeOf(id), out = gen(n), o = DRUM_SWAP[n];
  if (o != null) { const m = gen(o); for (const k of DRUM_KEYS) out[k] = m[k]; out.dn = o; out.dDens = m.density / out.density; }
  balance(out, n);
  if (ACID_T[n] && out.bass && out.bass.kind === 'acid') out.bass = { ...out.bass, lvl: (out.bass.lvl || 1) * Math.pow(10, -ACID_T[n] / 20) };
  out.id = id;
  return out;
}
// v74, time signatures: sixteenths in a bar (16 = 4/4; 14 = 7/8, 20 = 5/4, 12 = 3/4) and beats in a bar
export const meter = () => MAP.meter || 16, bb = () => (MAP.meter || 16) / 4;
// Dorian (2) and Mixolydian (5) are no longer offered (v51): pieces saved in them play in Minor and Major
export function applyKeyScale() { if (score.scale === 2) score.scale = 1; else if (score.scale === 5) score.scale = 0; MAP.root = score.key; MAP.scale = SCALE_DEFS[score.scale]; }
export let MAP = makeMap(score.map);
// v57 (MAP.csnd maps): the drum and synth settings as the drawing has moved them (set by arrange(); null elsewhere)
export let SND = null;
export const setSnd = s => { SND = s; };
export function useMap(n) { MAP = makeMap(n); }
// v58: the scales the dice may pick for a map, each as often as it is listed. Whole tone and the pentatonic scales
// are half as likely as the others (v57); a map with an acid line leans to Minor and Hirajoshi, then Phrygian,
// Harmonic minor and Whole tone; 191, 924 and 280 never get Major, Lydian or Major pentatonic.
export function scalePool(n) {
  const m = makeMap(n), acid = m.bass && m.bass.kind === 'acid' && !m.bass.bell;
  const pool = acid ? [1, 1, 1, 1, 9, 9, 9, 9, 3, 3, 6, 6, 10, 10, 0, 4, 7, 8] : [0, 0, 1, 1, 3, 3, 4, 4, 6, 6, 7, 8, 9, 10];
  return [191, 924, 280].includes(m.n) ? pool.filter(x => x !== 0 && x !== 4 && x !== 7) : pool;
}
applyKeyScale();
