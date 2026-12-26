// Instruments: voice() (piano, pluck, wave = stroke wavetable, bell, glass, wood, pad) and drumHit() (hand / acoustic / electro / lofi kits)
import { TAU, clamp, hashFrac, mod, mtof } from '../core/math.js';
import { actx, adsr, delay, driveCurve, env, filt, gain, noiseSrc, osc, panner, swellBus, thinIn, thinLate } from './graph.js';
import { MAP, SND } from './maps.js';
import { live, score } from '../core/state.js';
import { N } from './nodes.js';
import { clapOld, clapUp, ghostUp, pieceTrim } from './trim.js';
import { world } from '../worlds/index.js';

export let voiceEnds = [];
// v63: every tonal note still sounding (its output gain and when it ends), so a change of map can let them all go
let sounding = [];
// v64: a cut the scheduler has asked for (setCut): every note started while it is set ends there, very quickly (a
// change into or out of a borrowed chord: the old scale's notes must not hang over the new one)
let CUT = null;
export const setCut = at => { CUT = at; };
// v69, v70 (Dissolve, MAP.dz): how a note read from a dissolving mark leaves, by how much of the mark is left (lv). Set by
// the scheduler round one note; every instrument's output goes to its bus through dzTo: a low-pass that has closed
// that far (1), a high-pass that has risen that far (2), or the dry sound turned down with sends to the reverb and
// the echo turned up (4)
let DZ = null;
export const setDz = d => { DZ = d; };
function dzTo(src, dest) {
  const d = DZ;
  if (!d) { src.connect(dest); return; }
  const u = d.lv;
  if (d.k === 1) src.connect(filt('lowpass', 160 * Math.pow(110, u), 0.7)).connect(dest);
  else if (d.k === 2) src.connect(filt('highpass', 20 * Math.pow(450, 1 - u), 0.7)).connect(dest);
  else if (d.k === 4) { src.connect(gain(u * u)).connect(dest); src.connect(gain(0.55 * (1 - u))).connect(N.revSend); src.connect(gain(0.4 * (1 - u))).connect(N.dly); }
  else src.connect(dest);
}
const hold = (g, end, key) => { const now = actx.currentTime; if (sounding.length > 40) sounding = sounding.filter(x => x.end > now); sounding.push({ g, end, key });
  if (CUT != null && CUT < end) { const c = Math.max(CUT - 0.02, now); g.setValueAtTime(g.value, c);   /* v74: from the part's own level (it was set to 1, which made a bass or busy-synth note with a level under 1 jump up for 20 ms before the cut) */ g.setTargetAtTime(0, c, 0.008); } };
// A change of map is a note-off for everything: each note fades over about a third of a second from where it is
// (reverb and echo tails ring on as they do), so nothing is held into the next map
// v69: no one fade time: each synth lets go over 30 to 70% of the time its note had left, the share its own per
// synth per map (seeded), so the parts leave one after another; a note is never faded slower than it would have ended
export function releaseNotes() {
  if (!actx) return;
  const now = actx.currentTime;
  for (const x of sounding) if (x.end > now) try {
    let h = 0; for (const c of String(x.key)) h = h * 31 + c.charCodeAt(0) | 0;
    const len = clamp((x.end - now) * (0.3 + 0.4 * hashFrac(MAP.n, h, 0x5e5e)), 0.12, 2.4);
    x.g.cancelScheduledValues(now); x.g.setTargetAtTime(0, now, len / 3);
  } catch (e) {}
  sounding = [];
}
// v89 (MAP.hkMute): everything a synth still has sounding is shut at t (a sub or dark pad stays: it is outside the hocket)
export function cutNotes(t) {
  const acid = MAP.bass && MAP.bass.kind === 'acid';
  for (const x of sounding) if (x.end > t && (x.key !== 'bass' || acid)) try { x.g.setTargetAtTime(0, t, 0.0025); } catch (e) {}
}
export const resetVoices = () => { voiceEnds = []; drumEnds = []; lowEnds = []; snHits = []; seqEnds = []; swEnds = []; waves.clear(); pWaves.clear(); };
// Wavetable: two seeded spectra per map, as periodic waves (made once per map)
const waves = new Map();
function mapWaves() {
  let w = waves.get(MAP.n);
  if (!w) { const mk = a => actx.createPeriodicWave(new Float32Array([0, ...a.map(() => 0)]), new Float32Array([0, ...a])); w = { a: mk(MAP.syn.waveA), b: mk(MAP.syn.waveB) }; waves.set(MAP.n, w); }
  return w;
}
export function strokeWave(s) {
  if (!s) return null;
  if (s._wave) return s._wave;
  const NP = 64, pts = [], p = s.pts, L = s._L, n = p.length;
  let j = 1;
  for (let k = 0; k < NP; k++) {
    const target = s._len * k / NP;
    while (j < n - 1 && L[j] < target) j++;
    const a = p[j - 1], b = p[j], seg = (L[j] - L[j - 1]) || 1e-6, u = clamp((target - L[j - 1]) / seg, 0, 1);
    pts.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  }
  let cx = 0, cy = 0;
  for (const q of pts) { cx += q[0]; cy += q[1]; }
  cx /= NP; cy /= NP;
  const d = pts.map(q => Math.hypot(q[0] - cx, q[1] - cy)), mean = d.reduce((a, b) => a + b, 0) / NP;
  const H = 32, re = new Float32Array(H + 1), im = new Float32Array(H + 1);
  for (let h = 1; h <= H; h++) {
    let a = 0, b = 0;
    for (let k = 0; k < NP; k++) { const x = d[k] - mean, ph = TAU * h * k / NP; a += x * Math.cos(ph); b += x * Math.sin(ph); }
    const tilt = 1 / (1 + h * 0.08);
    re[h] = a * tilt; im[h] = b * tilt;
  }
  im[1] += 0.02 * (Math.abs(re[1]) + Math.abs(im[1]) + 0.01);
  s._wave = actx.createPeriodicWave(re, im);
  return s._wave;
}
const envG = (...a) => env(...a), RINGS = new Set(['bell', 'glass', 'pluck', 'spluck', 'bpluck', 'bpluck2', 'wood', 'eplk']), PLUCKS = new Set(['bpluck', 'bpluck2', 'spluck', 'ssaw', 'eplk']);   // PLUCKS: voices that share the pluck's family (its tone chain and effects)
export const voicesNow = () => { const now = actx.currentTime; voiceEnds = voiceEnds.filter(e => e > now); return voiceEnds.length; };
// A (v79, the Materials brushes' actions, from brushAct in scheduler.js): dec: the note's decay, times this; fade: seconds
// to fade in over; rev: an extra send to the reverb; from: slide in from this many cents away, over `slide` seconds;
// lp: a low-pass in Hz; dry: straight to the mix, past the effects; pulse: see below
export function voice(type, f, t, vel, dur, pan, bright, s, cutAt, A) {
  const env = A && A.dec ? (t, a, p, d) => envG(t, a, p, d * A.dec) : envG;
  const now = actx.currentTime;
  t = Math.max(now, t - thinLate(type));   // v60: a voice through the spectral thinning starts early by the thinning's lateness
  voiceEnds = voiceEnds.filter(e => e > now);
  if (voiceEnds.length > 48) return;
  const out = gain(1), pn = panner(pan || 0);
  // v52, MAP.vmix: one map's own mix for one voice: level, a low-pass that follows the note (cut x its pitch), a send
  // to the map's delay, and a tape wobble (wob) on that voice alone
  const X = !world().legacy && MAP.vmix ? MAP.vmix[type] : null;
  let body = out;
  if (A && A.lp) body = body.connect(filt('lowpass', A.lp, 0.6));
  if (A && A.fade) { const g = gain(1); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + A.fade); body = body.connect(g); }
  if (A && A.pulse) {   // [[when, level], …]: the held note dips and comes back at each
    const g = gain(1); g.gain.setValueAtTime(1, t); let was = t;
    for (const [at, lv] of A.pulse) { const gap = (at - was) * 0.4; g.gain.setTargetAtTime(0.06, at - gap, gap / 4); g.gain.setTargetAtTime(lv, at, 0.012); was = at; }
    body = body.connect(g);
  }
  if (X && (X.lvl != null || X.cut)) { const g = gain(X.lvl ?? 1), lp = filt('lowpass', X.cut ? clamp(f * X.cut, 200, 16000) : 18000, 0.7); body.connect(lp).connect(g).connect(pn); if (X.dly) g.connect(gain(X.dly)).connect(N.dly); }
  else body.connect(pn);
  if (A && A.rev) pn.connect(gain(A.rev)).connect(N.revSend);
  if (A && A.dry && !MAP.ghost && !thinIn(type)) dzTo(pn, N.dryDirect);
  else dzTo(pn, thinIn(type) || N.fam[PLUCKS.has(type) ? 'pluck' : type].inp);   // the bass pluck shares the pluck's family (its tone chain and effects)
  if (cutAt != null) { out.gain.setValueAtTime(1, Math.max(t, cutAt)); out.gain.setTargetAtTime(0, Math.max(t, cutAt), 0.06); }   // v63 (MAP.strict): let go as the next chord arrives
  if (MAP.mono && !world().legacy) { out.gain.setValueAtTime(1, t); out.gain.setTargetAtTime(0, t + Math.max(dur, 0.08), 0.02); }   // v57 (map 787): one note at a time: a note ends where the voice's next begins
  const src = [];
  let end = t + 2;
  dur = Math.max(dur, 0.08);
  switch (type) {
    case 'piano': {
      end = t + Math.min(dur + 0.7, 4);
      const damp = gain(1);
      damp.gain.setValueAtTime(1, t); damp.gain.setTargetAtTime(0, t + Math.max(dur, 0.3), 0.15);
      damp.connect(out);
      for (let k = 1; k <= 6; k++) {
        const fk = f * k * Math.sqrt(1 + 0.00035 * k * k);
        if (fk > 11000) break;
        const amp = vel * 0.24 * Math.pow(k, -1.25) * (k > 2 ? Math.min(bright, 1.4) : 1);
        const o = osc('sine', fk); o.connect(env(t, 0.003, amp, 2.8 / (1 + 0.55 * k))).connect(damp); src.push(o);
        if (k === 1) { const o2 = osc('sine', fk * 1.0011); o2.connect(env(t, 0.003, amp * 0.45, 2.6)).connect(damp); src.push(o2); }
      }
      const nz = noiseSrc(); nz.connect(filt('bandpass', Math.min(f * 3, 9000), 1.5)).connect(env(t, 0.001, vel * 0.05 * bright, 0.025)).connect(damp); src.push(nz);
      break;
    }
    case 'pluck': {
      end = t + 1.6;
      const o = osc('sawtooth', f), lp = filt('lowpass', Math.min(f * 10 * bright, 12000), 2);
      lp.frequency.setValueAtTime(Math.max(Math.min(f * 10 * bright, 12000), f * 1.3), t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(f * 1.2, 80), t + 0.5);
      o.connect(lp).connect(env(t, 0.004, vel * 0.2, 1.4)).connect(out); src.push(o);
      break;
    }
    case 'spluck': {
      // v74 (map 867): a soft pluck, slightly detuned: two triangles a few cents apart and a little saw, through a low-pass that closes gently
      end = t + 1.9;
      const lp = filt('lowpass', 800, 0.8), top = Math.min(f * (3 + 3 * Math.min(bright, 1.5)), 6000), e = env(t, 0.009, vel * 0.3, 1.3);
      lp.frequency.setValueAtTime(top, t); lp.frequency.setTargetAtTime(Math.max(f * 1.3, 200), t + 0.01, 0.28);
      for (const [ty, cents, amp] of [['triangle', -8, 0.6], ['triangle', 8, 0.6], ['sawtooth', 0, 0.16]]) { const o = osc(ty, f); o.detune.value = cents; o.connect(gain(amp)).connect(lp); src.push(o); }
      lp.connect(e).connect(out);
      break;
    }
    case 'ssaw': {
      // v89 (map 107): a supersaw: seven saws spread over a third of a semitone, through a low-pass that opens bright
      // and settles; a stab when short, a lead when held
      const hd = Math.min(dur, 1.4);
      end = t + hd + 0.45;
      const lp = filt('lowpass', 1000, 1.1), top = Math.min(f * (6 + 7 * Math.min(bright, 1.6)), 11000), rest = Math.min(Math.max(f * 2.6, 600), top), e = gain(0);
      lp.frequency.setValueAtTime(top, t); lp.frequency.setTargetAtTime(rest, t + 0.01, 0.18);
      e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(vel * 0.075, t + 0.007); e.gain.setTargetAtTime(vel * 0.05, t + 0.01, 0.15); e.gain.setTargetAtTime(0, t + hd, 0.09);
      for (const c of [-17, -11, -5, 0, 5, 11, 17]) { const o = osc('sawtooth', f); o.detune.value = c; o.connect(lp); src.push(o); }
      lp.connect(e).connect(out);
      break;
    }
    case 'eplk': {
      // v89 (map 107): a bright resonant pluck: two saws and a square an octave up, through a resonant low-pass that snaps shut
      end = t + 1.1;
      const lp = filt('lowpass', 1000, 5), top = Math.min(f * (9 + 8 * Math.min(bright, 1.6)), 13000), e = env(t, 0.003, vel * 0.16, 0.8);
      lp.frequency.setValueAtTime(top, t); lp.frequency.setTargetAtTime(Math.max(f * 1.4, 240), t + 0.004, 0.075);
      for (const [ty, mul, cents, amp] of [['sawtooth', 1, -9, 0.5], ['sawtooth', 1, 9, 0.5], ['square', 2, 0, 0.18]]) { const o = osc(ty, f * mul); o.detune.value = cents; o.connect(gain(amp)).connect(lp); src.push(o); }
      lp.connect(e).connect(out);
      break;
    }
    case 'bpluck2': {
      // v64 (map 587): a second bass pluck, hollow where the first is fat: a narrow pulse (two squares, one turned over
      // and a little late) with a sine under it, through a band that sweeps down fast, then a low-pass
      while (f < 55) f *= 2;
      end = t + 0.7;
      const bp = filt('bandpass', 900, 2.2), lp = filt('lowpass', 2400, 0.7), top = Math.min(f * (7 + 8 * Math.min(bright, 1.6)), 7000), e = env(t, 0.002, vel * 0.34, 0.36);
      bp.frequency.setValueAtTime(top, t); bp.frequency.setTargetAtTime(Math.max(f * 1.5, 110), t + 0.003, 0.045);
      { const a = osc('square', f), b = osc('square', f), dl = actx.createDelay(0.05), inv = gain(-1); dl.delayTime.value = 0.22 / f; a.connect(gain(0.5)).connect(bp); b.connect(inv).connect(dl).connect(gain(0.5)).connect(bp); src.push(a, b); }
      { const o = osc('sine', f); o.connect(gain(0.3)).connect(lp); src.push(o); }
      bp.connect(lp).connect(e).connect(out);
      break;
    }
    case 'bpluck': {
      // v63 (map 587): a subtractive bass pluck: two saws a few cents apart and a square an octave down, through a
      // resonant low-pass that snaps shut
      while (f < 41) f *= 2;
      end = t + 0.9;
      const lp = filt('lowpass', 400, 5), lp2 = filt('lowpass', 400, 0.7), top = Math.min(f * (5 + 9 * Math.min(bright, 1.6)), 9000), rest = Math.max(f * 1.1, 70), e = env(t, 0.003, vel * 0.2, 0.5);
      for (const fl of [lp, lp2]) { fl.frequency.setValueAtTime(top, t); fl.frequency.setTargetAtTime(rest, t + 0.004, 0.06); }
      for (const [ty, mul, cents, amp] of [['sawtooth', 1, -6, 0.5], ['sawtooth', 1, 6, 0.5], ['square', 0.5, 0, 0.35]]) { const o = osc(ty, f * mul); o.detune.value = cents; o.connect(gain(amp)).connect(lp); src.push(o); }
      lp.connect(lp2).connect(e).connect(out);
      break;
    }
    case 'wave': {
      end = t + Math.min(dur + 1.2, 3);
      const o = actx.createOscillator(), w = strokeWave(s);
      if (w) o.setPeriodicWave(w); else o.type = 'triangle';
      o.frequency.value = f;
      o.connect(filt('lowpass', f * 6 * bright + 200, 0.8)).connect(env(t, 0.012, vel * 0.28, Math.min(dur + 1, 2.6))).connect(out); src.push(o);
      break;
    }
    case 'bell': {
      end = t + 3.3;
      const c = osc('sine', f), m = osc('sine', f * MAP.fmRatio), mg = gain(0);
      mg.gain.setValueAtTime(f * MAP.fmRatio * 1.1 * bright, t); mg.gain.exponentialRampToValueAtTime(f * 0.05 + 1, t + 1.4);
      m.connect(mg).connect(c.frequency);
      c.connect(env(t, 0.003, vel * (world().legacy ? 0.18 : 0.14), 3)).connect(out); src.push(c, m);   // v48: bells about 2 dB down (map 349)
      break;
    }
    case 'glass': {
      end = t + 3.5;
      const a = osc('sine', f), b = osc('sine', f * 3);
      a.connect(env(t, 0.004, vel * 0.22, 3.2)).connect(out); b.connect(env(t, 0.002, vel * 0.07 * bright, 1.2)).connect(out); src.push(a, b);
      break;
    }
    case 'wood': {
      end = t + 0.5;
      const o = osc('triangle', f); o.frequency.setValueAtTime(f * 1.5, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
      const k = osc('sine', f * 2.01);
      o.connect(env(t, 0.002, vel * 0.3, 0.3)).connect(out); k.connect(env(t, 0.001, vel * 0.1 * Math.min(bright, 1.3), 0.08)).connect(out); src.push(o, k);
      break;
    }
    case 'fm': {
      // Two-operator FM (in some maps the modulator is itself modulated): the index starts high and falls, so each
      // note opens bright and settles. Ratio, index and envelope are the map's own. The index eases off up high.
      const P = (SND && SND.syn) || MAP.syn; end = t + Math.min(dur + P.rel * 3 + 0.3, 4);
      const c = osc('sine', f), m = osc('sine', f * P.ratio), mg = gain(0);
      const idx = f * P.ratio * P.index * (0.45 + 0.7 * Math.min(bright, 1.6)) * (0.5 + 0.5 * vel) * Math.min(1, 900 / f);
      mg.gain.setValueAtTime(idx, t); mg.gain.exponentialRampToValueAtTime(Math.max(idx * P.sus, 1), t + P.idxDec);
      m.connect(mg).connect(c.frequency); src.push(c, m);
      if (P.index2) { const m2 = osc('sine', f * P.ratio * P.ratio2), g2 = gain(f * P.ratio * P.index2 * Math.min(1, 700 / f)); m2.connect(g2).connect(m.frequency); src.push(m2); }
      c.connect(adsr(t, P.att, vel * 0.15, P.hold, dur, P.rel)).connect(out);   // levels of the three synth voices are set by measurement, to sit in the middle of the older instruments
      break;
    }
    case 'add': {
      // Additive: up to ten sine partials from the map's own spectrum, each with its own attack and decay (higher
      // ones speak later and die sooner), in some maps slightly stretched like a struck bar
      const P = (SND && SND.syn) || MAP.syn; end = t + Math.min(dur + P.dec + 0.4, 4.5);
      for (let k = 1; k <= 10; k++) {
        const fk = f * k * (1 + P.stretch * k * k);
        if (fk > 10000) break;
        const amp = vel * 0.28 * P.amps[k - 1] * (k > 3 ? Math.min(bright, 1.5) : 1);
        const o = osc('sine', fk); o.connect(env(t, P.att * (1 + P.spread * k), amp, Math.max(0.12, (P.dec + dur * 0.5) / (1 + P.damp * k)))).connect(out); src.push(o);
      }
      break;
    }
    case 'wt': {
      // Wavetable: two of the map's own waveforms, the first giving way to the second over the note, a little detuned
      const P = MAP.syn, w = mapWaves(); end = t + Math.min(dur + 1.3, 3.6);
      const a = actx.createOscillator(), b = actx.createOscillator(); a.setPeriodicWave(w.a); b.setPeriodicWave(w.b); a.frequency.value = b.frequency.value = f; b.detune.value = P.detune;
      const ga = gain(1), gb = gain(0), T = P.morph * (dur + 0.5);
      ga.gain.setValueAtTime(1, t); ga.gain.linearRampToValueAtTime(0.15, t + T); gb.gain.setValueAtTime(0, t); gb.gain.linearRampToValueAtTime(1, t + T);
      const lp = filt('lowpass', Math.min(f * (3 + 5 * bright) + 300, 12000), 0.9), e = env(t, P.att, vel * 0.3, Math.min(dur + 1, 2.8));
      a.connect(ga).connect(lp); b.connect(gb).connect(lp); lp.connect(e).connect(out); src.push(a, b);
      break;
    }
    case 'pad': {
      end = t + dur + 1.6;
      const a = osc('sawtooth', f), b = osc('sawtooth', f); a.detune.value = -9; b.detune.value = 9;
      const lp = filt('lowpass', f * 1.2, 2.5);
      lp.frequency.setValueAtTime(f * 1.2, t); lp.frequency.linearRampToValueAtTime(Math.max(Math.min(f * (2.5 + 3 * bright), 8000), f * 1.3), t + 0.9);
      a.connect(lp); b.connect(lp); lp.connect(adsr(t, 0.45, vel * 0.075, 0.85, dur, 1.2)).connect(out); src.push(a, b);
      break;
    }
  }
  if (X && X.wob) {   // slow wow and a quick flutter, on this voice's pitch only (each note's wow at its own pace, set by its pitch)
    const tuned = src.filter(o => o.detune);
    for (const [hz, cents] of [[0.35 + (f % 11) / 28, 26 * X.wob], [5.7 + (f % 5) / 4, 5 * X.wob]]) { const l = osc('sine', hz), g = gain(cents); l.connect(g); tuned.forEach(o => g.connect(o.detune)); src.push(l); }
  }
  if (A && A.dec && (A.dec > 1 || RINGS.has(type))) end = t + (end - t) * A.dec + 0.03;
  if (A && A.from) for (const o of src) if (o.detune) { const d = o.detune.value; o.detune.setValueAtTime(d + A.from, t); o.detune.setTargetAtTime(d, t + 0.01, A.slide / 3); }
  src.forEach(o => { o.start(t); o.stop(end); });
  voiceEnds.push(end); hold(out.gain, end, type);
  setTimeout(() => { try { out.disconnect(); pn.disconnect(); } catch (e) {} }, (end - now + 0.5) * 1000);
}

// v74: drums are counted apart from the synths. They shared one count, so while many long notes rang (pads, bells,
// glass: up to 48) the count ran out and hits were dropped without a sound.
let drumEnds = [];
// v78: the ways a ghost snare can differ from the main one (drumTone in scheduler.js picks one per section, tw.g). All are
// shorter. set: changes to the snare's own settings (u: a seeded 0 to 1); f: a filter over the hit, which is also what
// sets a ghost apart in the kits with a snare of their own (rim, flam, 707, 505, micro, hand).
const GHOST = [
  { set: s => s },   // the same drum, touched short
  { set: (s, u) => ({ ...s, claps: 1, big: false, rim: 0.6 + 0.35 * u, tone: s.tone * 0.4, snap: s.snap * 0.4, nDec: s.nDec * 0.6 }), f: u => ['bandpass', 1500 + 900 * u, 0.6] },   // a tap on the rim
  { set: s => ({ ...s, claps: 1, big: false, snap: 0, rim: 0 }), f: u => ['lowpass', 1300 + 1300 * u, 0.6] },   // dark and muffled
  { set: (s, u) => ({ ...s, claps: 1, big: false, tone: s.tone * 0.2, beef: 0, rim: 0, snap: 0.7, nFreq: clamp(s.nFreq * (1.5 + 0.6 * u), 3500, 8000), lp: 9000 }), f: () => ['highpass', 1600, 0.6] },   // thin and bright, only the wires
  { set: s => ({ ...s, claps: 1, big: false, tone: Math.max(s.tone, 0.85), snap: 0, rim: 0, dust: 0, nDec: s.nDec * 0.35 }), f: u => ['lowpass', 2600 + 1400 * u, 0.6] },   // mostly the drum's body
  { set: s => ({ ...s, claps: 1, big: false, tone: 0, snap: 0, rim: 0, att: 0.012, nQ: 0.6 }), f: u => ['bandpass', 2600 + 1800 * u, 0.5] },   // a brush: noise that swells in
];
export const GHOSTS = GHOST.length;
export function drumHit(piece, t, v, open, tw, ix = 0, k2 = null) {
  const tn = tw ? (piece === 1 && !world().legacy ? 1 : piece === 1 && MAP.tnMax ? Math.min(tw.tn, MAP.tnMax) : tw.tn) : 1, GH = tw && tw.g ? { ...GHOST[tw.g.kind], u: tw.g.u } : null, rl = tw && tw.rl, dc = rl ? Math.min(tw.dc, 60 / score.tempo / 8 * 0.9 / Math.max(MAP.dr.snare.nDec * (1 + 0.5 * MAP.dr.snare.beef), MAP.dr.snare.toneDec * (1 + MAP.dr.snare.beef))) : tw ? tw.dc * (GH ? tw.g.len : 1) : 1;   // v81, rl (an even roll): the hit is played at the roll's full strength, short enough to end before the next one, and only its level is set, after everything that would colour it
  const rg = rl ? 60 / score.tempo / 8 * 0.9 : 0;   // v82: the time one hit of a roll has, whatever the kit
  if (rl) v /= rl;   // v43: tuning and length for this section (v78: settled as the section begins, drumTone in scheduler.js)
  const now = actx.currentTime;
  drumEnds = drumEnds.filter(e => e > now);
  if (drumEnds.length > 40) return;
  const LEG = world().legacy, K2 = k2 != null && !LEG ? MAP.kit2 : null;   // v74: a hit of the map's second kit (k2: which of its lines)
  const D = K2 && K2.kind === 'micro' ? { ...MAP.dr, micro: K2.micro } : (tw && tw.dr) || MAP.dr, kit = MAP.kit, DM = LEG ? null : MAP.dmix, out = gain(K2 ? K2.lvl || 1 : (((D.micro || D.r505) && !LEG) ? 1 : pieceTrim(piece, MAP.dn ?? MAP.n, LEG)) * (DM && DM.lvl ? DM.lvl[piece] : 1) * (GH ? ghostUp(MAP.dn ?? MAP.n, tw.g.kind) * (MAP.gkLvl || 1) : 1) * (rl || 1));   // (the trims were measured for the kit a micro map had before)
  // v83: the snare is one drum: a new hit cuts off what is left of the last one, and never rings over it
  if (piece === 1 && !LEG && !K2) {
    const cut = (o, at) => { o.gain.cancelScheduledValues(at); o.gain.setValueAtTime(o.gain.value, at); o.gain.setTargetAtTime(0, at, 0.003); };
    snHits = snHits.filter(x => x.t > now - 1.5 && x.t <= now + 3);
    for (const x of snHits) if (x.t <= t && !x.cut) { x.cut = true; cut(x.out, t); }
    const nx = snHits.filter(x => x.t > t).sort((a, b) => a.t - b.t)[0]; if (nx) cut(out, nx.t);
    snHits.push({ t, out, cut: !!nx });
  }
  const oz = GH && GH.f ? out.connect(filt(...GH.f(GH.u))) : out;
  if (K2 && K2.clear) out.connect(N.k2In); else   // v82 (056): a second kit that skips the first one's dark top and drive
  if (DM && DM.sat && DM.sat[piece]) { const ws = softClip(DM.sat[piece][0]); oz.connect(ws).connect(gain(DM.sat[piece][1])).connect(N.fam.drums.inp); }   // v77 (747): saturation on one drum alone [amount, make-up]
  else if (DM && DM.lp && DM.lp[piece]) dzTo(oz.connect(filt('lowpass', DM.lp[piece], 0.6)), N.fam.drums.inp); else dzTo(oz, N.fam.drums.inp);   // v55, MAP.dmix: one map's own top and level per drum
  if (N.drumDlyAmt && piece !== 1) out.connect(gain(N.drumDlyAmt * 0.9)).connect(N.drumDlyHit);   // v76 (243): every drum but the snare feeds the echo
  const src = [];
  let end = t + 0.3;
  const tone = (f0, f1, sw, dec, amp, type, dest) => {
    const o = osc(type || 'sine', f0);
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + sw);
    o.connect(env(t, 0.001, amp, dec)).connect(dest || out); src.push(o); end = Math.max(end, t + dec + 0.05);
  };
  // A burst that starts after t is silent until its moment. (env's gain is 1 before its first point, so until v74 the
  // older claps let band-passed noise through at full level before their later bursts, whatever the hit's loudness.
  // That leak was most of their sound. Now every burst is shut outside the legacy worlds and the claps were levelled
  // again by measurement: clapUp in trim.js.)
  const nz = (dec, amp, type, freq, q, att, at, dest, shut) => {
    at = at ?? t; const b = noiseSrc(), e = env(at, att ?? 0.001, amp, dec); if ((shut || !LEG) && at > t) e.gain.setValueAtTime(0, t);
    b.connect(filt(type, freq, q ?? 0.8)).connect(e).connect(dest || out);
    src.push(b); end = Math.max(end, at + (att ?? 0.001) + dec + 0.05);
  };
  const metal = (dec, amp, freq, dest) => {
    const hp = filt('highpass', freq * 0.7), bp = filt('bandpass', freq, 0.8);
    hp.connect(bp).connect(env(t, 0.001, amp, dec)).connect(dest || out);
    for (const fr of [205.3, 304.4, 369.6, 522.7, 540, 800]) { const o = osc('square', fr); o.connect(hp); src.push(o); }
    end = Math.max(end, t + dec + 0.05);
  };
  const sc = MAP.scale, L = sc.length, rt = MAP.root;
  const pcHz = (pc, lo) => { let f = mtof(12 + mod(pc, 12)); while (f < lo) f *= 2; return f; };
  const kick = pcHz(rt, 40), fifth = pcHz(rt + sc[Math.min(4, L - 1)], 100), third = pcHz(rt + sc[2 % L], 380);
  const K = { ...D.kick, dec: D.kick.dec * dc }, S0 = GH ? { ...GH.set(D.snare, GH.u), ...MAP.gkSet } : D.snare, Sn = { ...S0, nDec: S0.nDec * dc, toneDec: S0.toneDec * dc, nFreq: S0.nFreq * tn }, H = { ...D.hat, freq: D.hat.freq * tn, dec: D.hat.dec * dc, open: D.hat.open * dc, metal: clamp(D.hat.metal + ((tw && tw.mt) || 0), 0, 1) };
  // metal hats at a low pitch let far more through, and open ones ring long: both are turned down (map 577)
  const hLev = 0.32 * clamp(Math.pow(H.freq / 9000, 0.9), 0.5, 1) * (open ? 0.75 : 1) * (kit === 'hand' && !world().legacy ? 0.75 : 1) * (H.metal > 0.7 && !world().legacy ? 0.7 : 1);   /* v53 (map 348): very metallic hats 3 dB down */   // v51: the hand kit's hats 2.5 dB down (map 378; the kit is trimmed up as a whole)
  if (K2 && K2.kind === 'aux') {
    // v74 (map 407, kit2 'aux'): hand percussion. Three lines: skins (two congas, a bongo, a slap), wood and metal (clave,
    // woodblock, cowbell, agogo), shaken things (shaker, cabasa, tambourine, triangle). Which one a hit takes goes by
    // where it falls (seeded by the beat counted from the start, so it keeps changing and is the same every playing)
    const kd = Math.floor(hashFrac(MAP.n, ix, k2, 0x5e67) * 4), u = hashFrac(MAP.n, ix, 0x5e69), lo = pcHz(rt, 170), hi = pcHz(rt + sc[Math.min(4, L - 1)], 240);
    const bell = (f, dec, amp) => { const bp = filt('bandpass', f * 1.25, 2); bp.connect(env(t, 0.001, amp, dec)).connect(out); for (const fr of [f, f * 1.48]) { const o = osc('square', fr); o.connect(bp); src.push(o); } end = Math.max(end, t + dec + 0.05); };
    if (k2 === 0) {
      if (kd === 0) { tone(lo * 1.25, lo, 0.02, 0.2, v * 0.6); nz(0.006, v * 0.12, 'bandpass', 1400, 1.2, 0.0005); }   // low conga
      else if (kd === 1) { tone(hi * 1.2, hi, 0.015, 0.14, v * 0.55); nz(0.005, v * 0.12, 'bandpass', 1800, 1.2, 0.0005); }   // high conga
      else if (kd === 2) tone(hi * 2.3, hi * 2, 0.008, 0.07, v * 0.45);   // bongo
      else { nz(0.02, v * 0.55, 'bandpass', 2300 + 600 * u, 1.6, 0.0005); tone(hi * 1.5, hi * 1.5, 0.001, 0.03, v * 0.2); }   // a slap
    } else if (k2 === 1) {
      if (kd === 0) tone(2450, 2450, 0.001, 0.035, v * 0.42);   // clave
      else if (kd === 1) { const bp = filt('bandpass', 1050 + 300 * u, 5); bp.connect(out); tone(520 + 150 * u, 520 + 150 * u, 0.001, 0.04, v * 0.75, 'square', bp); }   // woodblock
      else if (kd === 2) bell(pcHz(rt + 7, 500), 0.12, v * 0.2);   // cowbell
      else bell(pcHz(rt + (u < 0.5 ? 0 : 7), 800), 0.16, v * 0.16);   // agogo, one of two
    } else {
      if (kd === 0) nz(0.06, v * 0.3, 'bandpass', 6500, 1.6, 0.012);   // shaker
      else if (kd === 1) nz(0.03, v * 0.3, 'highpass', 8000, 0.7, 0.004);   // cabasa
      else if (kd === 2) { metal(0.08, v * 0.16, 8500); nz(0.05, v * 0.16, 'highpass', 7000, 0.7, 0.002); }   // tambourine
      else { const f = pcHz(rt + 7, 3800); tone(f, f, 0.001, 0.45, v * 0.07); tone(f * 2.76, f * 2.76, 0.001, 0.25, v * 0.035); }   // triangle
    }
  } else if (D.r505 && !LEG) {
    // v74 (map 512, dr.r505): a kit after the Roland TR-505: short, dry, bright sample-like hits at fixed pitches: a clicky
    // kick, a thin cracking snare, thin metal hats, and for percussion its congas, cowbell, timbale and rim
    const top = filt('lowpass', 11000, 0.6); top.connect(out);
    if (piece === 0) { tone(175, 56, 0.032, 0.15, v * 0.85, 'sine', top); nz(0.004, v * 0.4, 'highpass', 1800, 0.7, 0.0004, t, top); }
    else if (piece === 1) { tone(330, 212, 0.012, 0.055, v * 0.42, 'triangle', top); nz(0.085 * dc, v * 0.62, 'highpass', 1700, 0.7, 0.0006, t, top); nz(0.03, v * 0.3, 'bandpass', 5200, 1, 0.0006, t, top); }
    else if (piece === 2) { const hp = filt('highpass', 7000, 0.7); hp.connect(top); metal(open ? 0.2 : 0.026, v * 0.34, 9000, hp); }
    else { const kd = Math.floor(hashFrac(MAP.n, ix, 0x5e67) * 5);
      if (kd === 0) tone(215, 185, 0.02, 0.13, v * 0.55, 'sine', top);   // low conga
      else if (kd === 1) tone(330, 290, 0.015, 0.09, v * 0.5, 'sine', top);   // high conga
      else if (kd === 2) { const bp = filt('bandpass', 700, 2); bp.connect(env(t, 0.001, v * 0.17, 0.1)).connect(top); for (const fr of [540, 800]) { const o = osc('square', fr); o.connect(bp); src.push(o); } }   // cowbell
      else if (kd === 3) { tone(520, 440, 0.01, 0.1, v * 0.4, 'triangle', top); nz(0.03, v * 0.25, 'bandpass', 3000, 1, 0.0005, t, top); }   // timbale
      else { const bp = filt('bandpass', 1700, 5); bp.connect(top); tone(820, 820, 0.001, 0.025, v * 0.6, 'square', bp); } }   // rim shot
  } else if (D.micro && !LEG) {
    // v63 (maps 931, 725, 483, dr.micro): a micro kit: clicks, sine pips and slivers of noise, all a few milliseconds
    // long, clean and dry. Which of a piece's few sounds a hit takes follows its loudness, so ghosts and accents differ.
    const vr = Math.floor(v * 61) % 3, m = D.micro;
    if (piece === 0) {
      tone(kick * 3.2, kick, 0.012, 0.12 + 0.2 * K.dec, v * 0.85);   // a short sine thump on the key note
      nz(0.0015, v * 0.5, 'highpass', 3000, 0.7, 0.0003);   // and a one-sample-like click on its front
    } else if (piece === 1) {
      if (vr === 0) nz(0.012 + 0.02 * Sn.nDec, v * 0.55, 'bandpass', clamp(Sn.nFreq * 1.4, 1800, 7000), 2.5, 0.0005);   // a sliver of noise in a narrow band
      else if (vr === 1) { nz(0.004, v * 0.5, 'highpass', 5000, 0.7, 0.0003); tone(1900 * tn, 1900 * tn, 0.001, 0.016, v * 0.3, 'square'); }   // a tick and a square pip
      else { tone(3400 * tn, 420, 0.02, 0.03, v * 0.4, 'sine'); nz(0.008, v * 0.3, 'bandpass', 3200, 1.2, 0.0005); }   // a zap falling through three octaves
    } else if (piece === 2) {
      const hz = clamp(H.freq * 1.15, 6500, 13000);
      if (open) { tone(hz, hz, 0.001, 0.05 + 0.2 * H.open, v * 0.1); nz(0.03 + 0.1 * H.open, v * 0.07, 'highpass', 9000, 0.7, 0.001); }
      else if (vr === 0) tone(hz, hz, 0.001, 0.008 + 0.1 * H.dec, v * 0.16);   // a high sine pip
      else nz(0.002 + 0.03 * H.dec, v * 0.34, 'highpass', vr === 1 ? 7500 : 10500, 0.7, 0.0003);   // or a hair of hiss
    } else if (m.many) {
      // v71 (map 931): nine kinds of percussion: clicks, zaps and rims, the kind picked by where the hit falls (seeded)
      const kd = Math.floor(hashFrac(MAP.n, ix, 0x5e60) * 9), u = hashFrac(MAP.n, ix, 0x5e61), rim = (f, q, len) => { const bp = filt('bandpass', f, q); bp.connect(out); tone(f * 0.5, f * 0.5, 0.001, len, v * 0.5, 'square', bp); nz(0.002, v * 0.25, 'highpass', 3500, 0.7, 0.0003); };
      if (kd === 0) nz(0.0015, v * 0.6, 'highpass', 5500, 0.7, 0.0003);   // a dry tick
      else if (kd === 1) nz(0.004, v * 0.5, 'bandpass', 2200 + 2600 * u, 3, 0.0003);   // a tock in a narrow band
      else if (kd === 2) { nz(0.0015, v * 0.6, 'highpass', 7000, 0.7, 0.0002); nz(0.0015, v * 0.5, 'highpass', 7000, 0.7, 0.0002, t + 0.011 + 0.012 * u); }   // a double tick (v74: truly two ticks; noise used to run from the first to the second at full level)
      else if (kd === 3) { tone(m.zap * (1 + u), 160, 0.014, 0.02, v * 0.4); nz(0.002, v * 0.25, 'highpass', 4000, 0.7, 0.0003); }   // a zap falling
      else if (kd === 4) tone(300 + 300 * u, m.zap * 1.6, 0.03, 0.032, v * 0.3);   // a zap rising
      else if (kd === 5) tone(m.zap * 2.2, 90, 0.05 + 0.04 * u, 0.07, v * 0.32, 'triangle');   // a long laser fall
      else if (kd === 6) rim(1800, 5, 0.03);   // a rim
      else if (kd === 7) rim(2700 + 500 * u, 7, 0.02);   // a higher, shorter rim
      else { rim(1250, 4, 0.045); tone(third * 2, third * 2, 0.001, 0.02, v * 0.15); }   // a low woody rim with a tuned pip
    } else {
      if (vr === 2) tone(third * 4, third * 4, 0.001, 0.012, v * 0.22, 'square');   // a tuned blip
      else { tone(m.zap, 180, 0.012, 0.018, v * 0.4); nz(0.002, v * 0.3, 'highpass', 4000, 0.7, 0.0003); }   // a chirp
    }
  } else if (kit === 'hand' && !(D.kstd && piece < (D.kstd === 'kick' ? 1 : 2) && !LEG)) {   // (v89: kstd 'kick': only the kick is the ordinary voice)
    if (piece === 0) { const cg = pcHz(rt + sc[Math.min(4, L - 1)], 150); tone(cg * 1.15, cg, 0.04, 0.22 + 0.35 * K.dec, v * 0.65); nz(0.02, v * 0.12, 'bandpass', 1600, 1.5); }
    else if (piece === 1) { const sl = pcHz(rt, 260); tone(sl * 1.12, sl, 0.02, rl ? Math.min(0.06 + 0.12 * Sn.beef, rg) : 0.06 + 0.12 * Sn.beef, v * 0.35); nz(0.03 + 0.06 * Sn.nDec * 3, v * 0.42, 'bandpass', 1800 + Sn.nFreq * 0.3, 1.3); }
    else if (piece === 2) nz(H.dec * 1.3 + 0.02, v * 0.32, 'bandpass', 5500 + H.freq * 0.3, 1.6, 0.012);
    else tone(third * 1.1, third, 0.02, 0.15, v * 0.45);
  } else if (piece === 0) {
    let dest = out;
    if (K.drive > 0.12) { const ws = actx.createWaveShaper(); ws.curve = driveCurve(K.drive); ws.connect(out); dest = ws; }
    // v46: the kick sits on the key note (it was a tenth above it outside the electro kit, between two notes), or in
    // some maps on the fifth above, where the scale has one
    const f1 = world().legacy ? (kit === 'electro' ? kick : kick * 1.1) : MAP.kickFifth && sc.includes(7) ? pcHz(rt + 7, 40) : kick;
    // Longer, deeper kicks carry more energy, so they're turned down to sit at the same level as short ones
    const kd = K.dec * (kit === 'electro' ? 1.25 : 0.75);
    const kUp = kit !== 'acoustic' && Sn.claps >= 3 && Sn.rim > 0.6 && !world().legacy ? 1.19 : 1;   // v50: and the kick 1.5 dB up in those maps
    // v74 (map 908, kick.nopitch): a thud with no note to it: a sine that falls straight through to below hearing, and low noise
    if (K.nopitch && !LEG) { tone(150, 30, 0.06, 0.1, v * 1.1, 'sine', dest); nz(0.07, v * 7, 'lowpass', 170, 0.5, 0.001, t, dest); }
    else tone(f1 * K.mul, f1, K.sweep, kd, v * 0.78 * kUp * clamp(Math.sqrt(0.3 / kd), 0.6, 1.1), K.tri ? 'triangle' : 'sine', dest);
    if (K.click > 0.03) nz(0.006 + 0.01 * K.click, v * 0.4 * K.click, 'highpass', 2200, 0.7, 0.0005, t, out);
    if (K.air && !world().legacy) nz(0.05 + 0.09 * K.air, v * 0.2 * K.air, 'bandpass', 4200, 0.45, 0.002, t, out);   // v62 (map 922): a breath of noise over the kick
  } else if (piece === 1 && D.snare.rimSn && !world().legacy) {
    // v72 (maps 348, 236, snare.rimSn): a rim click in place of the snare (a square pip through a narrow band, a tick on
    // its front), and on about a third of hits a very light clap over it (three faint bursts)
    // v73: the rim 2 dB down and darker (a lower band, a low-pass over rim and clap). The clap layer had been letting
    // noise through at full level before its second and third bursts (see nz): that was the loud part. Now it is truly light.
    const top = filt('lowpass', 2800, 0.6); top.connect(out);
    const f = pcHz(rt + 7, 700), bp = filt('bandpass', 1350 * tn, 4); bp.connect(top);
    tone(f, f, 0.001, 0.035, v * 0.6, 'square', bp); nz(0.003, v * 0.12, 'highpass', 2400, 0.7, 0.0003, t, top); tone(f * 0.5, f * 0.5, 0.001, 0.02, v * 0.1, 'triangle', top);
    if (hashFrac(MAP.n, ix, 0x5e62) < 0.34) for (let i = 0; i < 3; i++) nz(i < 2 ? 0.009 : 0.07, v * 0.1, 'bandpass', 1150, 1.1, 0.001, t + i * 0.011, top, true);
  } else if (piece === 1 && D.snare.odd && !GH && !LEG) {
    // v82 (maps 262, 241, snare.odd): a strange metal snare (their ghosts stay with the ordinary drum). plate: a struck
    // sheet: five squares in no simple relation, bending down a little, with a crack of wires and a short thump.
    // spring: a sine rung against another so it clangs, and noise caught in a very short echo, like a spring being hit
    const lp = filt('lowpass', 9000, 0.6); lp.connect(gain(D.snare.odd === 'plate' ? 0.38 : 1.1)).connect(out); a: {
      if (D.snare.odd === 'plate') {
        const bp = filt('bandpass', 1500, 0.45), hp = filt('highpass', 420, 0.6); bp.connect(hp).connect(lp);
        [[311, 0.15, 0.3], [437, 0.11, 0.26], [683, 0.13, 0.22], [1013, 0.08, 0.2], [1597, 0.06, 0.16]].forEach(([f, d, a]) => tone(f * 1.12, f, 0.035, d * dc, v * a, 'square', bp));
        tone(260, 170, 0.02, 0.06, v * 0.4, 'triangle', lp); nz(0.09 * dc, v * 0.5, 'highpass', 2600, 0.6, 0.0006, t, lp); break a;
      }
      const c = osc('triangle', 910), m = osc('sine', 1373), m2 = osc('sine', 3170), rg2 = gain(0), e = env(t, 0.001, v * 0.6, 0.13 * dc), dl = delay(0.0043, 0.05), fb = gain(0.62), ni = gain(1), ne = env(t, 0.001, v * 0.5, 0.17 * dc);
      c.frequency.setValueAtTime(1250, t); c.frequency.exponentialRampToValueAtTime(560, t + 0.09); m.connect(gain(0.55)).connect(rg2.gain); m2.connect(gain(0.6)).connect(rg2.gain); c.connect(rg2).connect(e).connect(lp); src.push(c, m, m2);
      nz(0.03, 1.1, 'bandpass', 2400, 0.7, 0.0005, t, ni); ni.connect(dl).connect(fb).connect(dl); dl.connect(ne).connect(lp); ni.connect(gain(v * 0.5)).connect(lp);
      tone(300, 185, 0.018, 0.055, v * 0.45, 'triangle', lp); nz(0.05 * dc, v * 0.25, 'highpass', 4200, 0.7, 0.0005, t, lp); end = Math.max(end, t + 0.3);
    }
  } else if (piece === 1 && D.snare.r707 && !LEG) {
    // v74 (map 707, snare.r707): after the Roland TR-707's snare: a tight punchy body at a fixed pitch with a crisp, slightly crunchy crack of noise, short and dry
    const lp = filt('lowpass', 9500, 0.6), ws = actx.createWaveShaper(); ws.curve = driveCurve(0.3); ws.connect(lp).connect(out);
    tone(340, 186, 0.012, 0.075, v * 0.62, 'triangle', ws); tone(470, 331, 0.008, 0.04, v * 0.3, 'sine', ws);
    nz(0.115 * dc, v * 0.8, 'highpass', 1500, 0.7, 0.0008, t, ws); nz(0.05 * dc, v * 0.45, 'bandpass', 4300, 0.9, 0.0008, t, ws);
  } else if (piece === 1 && D.snare.flam && !(GH && MAP.ukg) && !world().legacy) {
    // v73 (snare.flam): claps with a flam, after the Roland boxes. Bursts of band-passed noise, the last one the tail;
    // the spacing breathes a little from hit to hit (seeded by where the hit falls)
    const P = { 808: { f: 1100, q: 1.7, gaps: [0, 0.011, 0.022, 0.033], b: 0.009, tail: 0.17, lp: 5000, top: 0 }, 909: { f: 1750, q: 1.1, gaps: [0, 0.009, 0.018, 0.028], b: 0.007, tail: 0.1, lp: 8500, top: 0.35 },
      wide: { f: 1300, q: 1.3, gaps: [0, 0.016, 0.035, 0.058], b: 0.012, tail: 0.2, lp: 6000, top: 0.1 }, double: { f: 1500, q: 1.2, gaps: [0, 0.008, 0.042, 0.05], b: 0.008, tail: 0.13, lp: 7000, top: 0.2 } }[D.snare.flam];
    // v74, snare.fl: one map's own clap: tight (bursts closer and a shorter tail), dark (a lower top), lvl, p (the clap only
    // on that share of hits, as an accent) and under (a plain snare beneath every hit: { lvl, tone, beef, nFreq, nDec, lp })
    const F = D.snare.fl || {}, tg = F.tight || 1, cl = v * (F.lvl || 1);
    const j = (0.9 + 0.25 * hashFrac(MAP.n, ix, 0x5e63)) * tg, lp = filt('lowpass', P.lp * (F.dark || 1), 0.6), last = P.gaps.length - 1; lp.connect(out);   // (levels set by measurement, to sit where the older claps do)
    if (F.p == null || hashFrac(MAP.n, ix, 0x5e64) < F.p) {
      P.gaps.forEach((gp, i) => nz(i === last ? P.tail * dc * Math.sqrt(tg) * tg : P.b, cl * (i === last ? 4.4 : 3.6), 'bandpass', P.f * tn * (F.dark ? 0.5 + 0.5 * F.dark : 1), P.q, 0.001, t + gp * j, lp, true));
      if (P.top) nz(P.tail * 0.5 * dc * tg, cl * 1.8 * P.top, 'highpass', 5000, 0.7, 0.001, t + P.gaps[last] * j, lp, true);
    }
    if (F.under) { const U = F.under, ul = filt('lowpass', U.lp || 7000, 0.6), body = pcHz(rt + sc[Math.min(4, L - 1)], 150) * (1 - 0.22 * U.beef), a = v * U.lvl; ul.connect(out);
      tone(body * 1.5, body, 0.03, 0.09 * (1 + U.beef) * dc, a * 0.5 * (0.25 + U.tone) * (0.6 + 0.5 * U.beef), 'triangle', ul);
      if (U.beef > 0.5) tone(body * 0.8, body * 0.5, 0.04, 0.13 * dc, a * 0.35 * U.beef, 'sine', ul);   // weight under the body
      nz(U.nDec * dc * (1 + 0.5 * U.beef), a * 0.6 * (1 - 0.5 * U.tone), 'bandpass', U.nFreq * tn, 1, 0.001, t, ul); nz(0.008, a * 0.3, 'highpass', 4000, 0.7, 0.0005, t, ul); }
  } else if (piece === 1) {
    // Snare world: tonal or noisy, snappy or beefy, rim-like or clap-like, clean or dusty
    let dest = out;
    if (kit === 'lofi') {
      const lp = filt('lowpass', Sn.lp, 0.8); lp.connect(out); dest = lp;
      if (Sn.dust > 0.2) { const ws = actx.createWaveShaper(); ws.curve = driveCurve(Sn.dust); ws.connect(lp); dest = ws; }
    }
    const body = pcHz(rt + sc[Math.min(4, L - 1)], 150) * (1 - 0.22 * Sn.beef) * tn * (Sn.semi && !world().legacy ? Math.pow(2, Sn.semi / 12) : 1);
    // v44: the clap snares (three or four bursts) were harsh: their top is rolled off and they are a little quieter
    const big = Sn.big && !world().legacy, clap = big || (kit !== 'acoustic' && Sn.claps >= 3);   // v62 (map 922, snare.big): a big clap in any kit: four bursts, a low thump under them, brighter and louder than the other claps
    const hardRim = clap && Sn.rim > 0.6;   // v50 (maps 695, 649): a clap with a strong rim tone was harsh: darker top, the rim tone softer and wider
    if (clap) { const lp = filt('lowpass', big ? 7500 : Sn.clp && !world().legacy ? Sn.clp : hardRim ? 5200 - 3000 * (Sn.rim - 0.6) : 5200, 0.6), g = gain(big ? 0.8 : 0.477); lp.connect(g).connect(dest); dest = lp; }
    const nAmt = v * 0.44 * (1 - 0.55 * Sn.tone) * (1 - 0.5 * Sn.rim);
    tone(body * 1.5, body, 0.03, Sn.toneDec * (1 + Sn.beef), v * 0.4 * (0.25 + Sn.tone) * (0.6 + 0.5 * Sn.beef), 'triangle', dest);
    const nClaps = big ? 4 : kit === 'acoustic' ? 1 : Sn.claps, gapT = rl ? Math.min(0.0105, rg * 0.12) : 0.0105, tailD = Sn.nDec * (1 + 0.5 * Sn.beef);   // v82: in a roll a clap's bursts sit closer, so a hit ends before the next
    // v75: most claps are back to the sound they had before v74: a slab of band-passed noise from the hit to each later
    // burst's moment, cut dead (that was the leak; now it is made on purpose, follows the hit's level, and has a level
    // per map: clapOld in trim.js). Maps in CLAP_KEEP stay on v74's claps (bursts turned up, clapUp).
    const ck = MAP.dn ?? MAP.n, slabL = LEG || nClaps < 2 || Sn.nUp != null ? 0 : (Sn.slab ?? clapOld(ck)) * Math.sqrt(v / 0.43);
    const nUp = LEG || nClaps < 2 || slabL ? 1 : Sn.nUp ?? clapUp(ck);   // v74: the make-up for the leak that is gone (measured per map)
    const slab = (to, freq, q) => { const b = noiseSrc(), e = gain(0); e.gain.setValueAtTime(slabL, t); e.gain.setValueAtTime(0, to); b.connect(filt('bandpass', freq, q)).connect(e).connect(dest); src.push(b); };
    if (slabL) { for (let i = 1; i < nClaps - 1; i++) slab(t + i * gapT, Sn.nFreq * 0.8, 1.2); slab(t + (nClaps - 1) * gapT, Sn.nFreq, Sn.nQ); }
    if (big) tone(260, 150, 0.025, 0.09, v * 0.5, 'sine', dest);
    for (let i = 0; i < nClaps - 1; i++) nz(0.01, nAmt * 0.9 * nUp, 'bandpass', Sn.nFreq * 0.8, 1.2, 0.001, t + i * gapT, dest);
    nz(rl ? Math.min(tailD, rg - (nClaps - 1) * gapT) : tailD, nAmt * nUp, 'bandpass', Sn.nFreq, Sn.nQ, Sn.att || 0.001, t + (nClaps - 1) * gapT, dest);
    if (Sn.snap > 0.1) nz(0.005 + 0.008 * Sn.snap, v * 0.3 * Sn.snap, 'highpass', 4000, 0.7, 0.0005, t, dest);
    if (Sn.rim > 0.25) { const bp = filt('bandpass', 1900, hardRim ? 2.5 : 6); bp.connect(dest); tone(pcHz(rt + 7, 700), pcHz(rt + 7, 700), 0.001, 0.02 + 0.03 * Sn.rim, v * 0.5 * Sn.rim * (hardRim ? 0.45 : 1), 'square', bp); }
    if (kit === 'lofi' && Sn.dust > 0.15 && !rl) nz(0.12 + 0.1 * Sn.dust, v * 0.05 * Sn.dust, 'highpass', 5000, 0.7, 0.001, t, dest);
  } else if (piece === 2) {
    let dest = out;
    if (kit === 'lofi') { const lp = filt('lowpass', Math.min(H.freq * 0.75, 7000), 0.7); lp.connect(out); dest = lp; }
    const dec = open ? H.open : H.dec;
    if (H.metal > 0.2 || kit === 'electro') metal(dec, v * hLev * Math.max(H.metal, 0.4), H.freq, dest);   // v42: hats were 0.2 and sat far under the kick and snare
    if (H.metal < 0.8) nz(dec, v * (open ? 0.24 : 0.32) * (kit === 'hand' && !world().legacy ? 0.75 : 1) * (1 - H.metal * 0.6), 'bandpass', H.freq, H.q, 0.001, t, dest);
  } else {
    if (kit === 'acoustic' && D.perc !== 'skip') tone(fifth * 1.35, fifth, 0.1, 0.35, v * 0.6);
    else if (D.perc === 'skip' && !LEG) {   // v84 (MAP.ukg): a rim, a woodblock and a shaker taking turns, by where the hit falls
      const kd = Math.floor(hashFrac(MAP.n, ix, 0x5e76) * 3), bp = filt('bandpass', kd ? 1150 : 1900, 5);
      if (kd === 2) nz(0.045, v * 0.3, 'bandpass', 7000, 1.4, 0.008); else { bp.connect(out); tone(kd ? 640 : 830, kd ? 610 : 830, 0.004, kd ? 0.045 : 0.03, v * 0.5, 'square', bp); }
    }
    else if (D.perc === 'tom6' && !world().legacy) tone(fifth * 1.7, fifth * 1.05, 0.05, 0.16, v * 0.5);   // v72 (map 206): a short 606-like tom
    else if (kit === 'electro') { const cb = pcHz(rt + 7, 500), bp = filt('bandpass', cb * 1.25, 1.5); bp.connect(env(t, 0.001, v * 0.15, 0.14)).connect(out); /* v42: the cowbell was 0.3, too loud (map 971) */ for (const fr of [cb, cb * 1.5]) { const o = osc('square', fr); o.connect(bp); src.push(o); } end = t + 0.25; }
    else if (D.perc === 'shaker') nz(0.07, v * 0.13, 'bandpass', 6500, 1.6, 0.015);   // v51: the shaker was 0.2 (map 378)
    else if (D.perc === 'rim') { const bp = filt('bandpass', 1800, 5); bp.connect(out); tone(pcHz(rt + 7, 700), pcHz(rt + 7, 700), 0.001, 0.035, v * 0.45, 'square', bp); }
    else tone(fifth * 1.3, fifth, 0.08, 0.3, v * 0.55);
  }
  if (D.punch && !LEG && !K2 && !GH && !rl && piece < 2) {
    // v83 (map 259, dr.punch): a punchier kit under the map's own: a hard short kick, a tight snare and clap together
    const a = v * D.punch;
    if (piece === 0) { tone(190, 52, 0.035, 0.17, a * 0.9); nz(0.005, a * 0.5, 'highpass', 2200, 0.7, 0.0004); }
    else { tone(330, 190, 0.014, 0.075, a * 0.7, 'triangle'); nz(0.1, a * 0.75, 'highpass', 2000, 0.7, 0.0006); [0, 0.009, 0.019].forEach((d, i) => nz(i === 2 ? 0.12 : 0.008, a * 1.5, 'bandpass', 1500, 1.1, 0.0008, t + d)); }
  }
  src.forEach(o => { o.start(t); o.stop(end); });
  drumEnds.push(end);
  setTimeout(() => { try { out.disconnect(); } catch (e) {} }, (end - now + 0.5) * 1000);
}

// ----- v42: bass and the busy synth
let lowEnds = [], snHits = [];
const softClip = a => { const ws = actx.createWaveShaper(); ws.curve = driveCurve(a); ws.oversample = '2x'; return ws; };
// sub:  a sine that drops onto its note (the punch), held, then let go slowly; a little drive and a quiet layer an
//       octave up give it harmonics, so it can still be heard on small speakers that cannot play the low note itself
// acid: saw or square through a resonant low-pass whose cutoff snaps open and falls on every note (further on an
//       accent); a slid note glides into the next pitch without a new attack. The Tone knob sets the resting cutoff.
const pWaves = new Map(), fCurves = new Map();
function pulseWave(duty) {
  const k = Math.round(duty * 50); let w = pWaves.get(k);
  if (!w) { const re = new Float32Array(48), im = new Float32Array(48); for (let n = 1; n < 48; n++) re[n] = 2 * Math.sin(n * Math.PI * k / 50) / (n * Math.PI); w = actx.createPeriodicWave(re, im); pWaves.set(k, w); }
  return w;
}
let dCurve = null;
function distCurve() { if (!dCurve) { dCurve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; dCurve[i] = Math.tanh(2.5 * x) * (1 - 0.15 * x * x); } } return dCurve; }
function foldCurve(amt) {
  const k = Math.round(amt * 10); let c = fCurves.get(k);
  if (!c) { c = new Float32Array(1024); for (let i = 0; i < 1024; i++) c[i] = Math.sin((i / 511.5 - 1) * Math.PI * (0.5 + 0.11 * k));   /* v44: was up to three and a half folds, which was harsh; now at most one and a half */ fCurves.set(k, c); }
  return c;
}
export function bassVoice(B, hz, hz2, t, vel, dur, acc, mv) {   // mv (v53): { c, e }, -1 to 1: where the acid filter sits and how far its envelope reaches, now
  const now = actx.currentTime;
  t = Math.max(now, t - thinLate('bass'));
  lowEnds = lowEnds.filter(e => e > now);
  if (lowEnds.length > 14) return;
  const src = [], out = gain(B.lvl || 1); dzTo(out, N.bassIn);
  let end;
  if (B.kind === 'sub' && B.pluck && !world().legacy) {
    // v74 (map 908, bass.pluck): a deep plucked bass: a saw and a square through a low-pass that snaps shut, over a sine; it dies away whatever the note's length
    while (hz < 36) hz *= 2;
    const d = 0.2 + 0.35 * B.dec, g = gain(0), lp = filt('lowpass', 300, 1.8), peak = vel * 0.2;
    end = t + d * 4.5;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.003); g.gain.setTargetAtTime(0, t + 0.003, d);
    lp.frequency.setValueAtTime(Math.min(hz * 10, 1500), t); lp.frequency.setTargetAtTime(hz * 1.5, t + 0.004, 0.065);
    for (const [ty, amp, dest] of [['sawtooth', 0.5, lp], ['square', 0.22, lp], ['sine', 0.9, g]]) { const o = osc(ty, hz); o.connect(gain(amp)).connect(dest); src.push(o); }
    lp.connect(g).connect(out);
  } else if (B.kind === 'sub' && B.reg && !world().legacy) {
    // v84 (map 449, bass.reg): a deep reggae bass: a round finger-played note, all low end: a sine and a triangle, a little
    // of the octave above so small speakers show it, a dark low-pass that shuts softly, a thud of the finger on the front
    while (hz < 32) hz *= 2;
    const g = gain(0), lp = filt('lowpass', 300, 0.8), peak = vel * 0.3;
    end = t + dur + 0.35;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.009); g.gain.setTargetAtTime(peak * 0.6, t + 0.01, 0.28); g.gain.setTargetAtTime(0, t + dur, 0.05);
    lp.frequency.setValueAtTime(Math.min(hz * 8, 620), t); lp.frequency.setTargetAtTime(Math.max(hz * 3, 170), t + 0.01, 0.09);
    for (const [ty, mul, amp] of [['sine', 1, 0.75], ['triangle', 1, 0.5], ['triangle', 2, 0.22]]) { const o = osc(ty, hz * mul); o.connect(gain(amp)).connect(lp); src.push(o); }
    lp.connect(g).connect(out);
  } else if (B.kind === 'sub' && B.analog && !world().legacy) {
    // v76 (map 041, bass.analog): a deep analog bass: two saws a little apart and a square an octave down through a
    // four-pole low-pass that opens on the note and settles low, over a sine; held for the note, a short release
    while (hz < 32) hz *= 2;
    const g = gain(0), l1 = filt('lowpass', 200, 2), l2 = filt('lowpass', 200, 0.7), peak = vel * 0.17, rel = 0.1 + 0.25 * B.dec, top = Math.min(hz * 7, 900) * (0.75 + 0.5 * live.tone);
    end = t + dur + rel * 4 + 0.05;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.012); g.gain.setTargetAtTime(peak * 0.72, t + 0.012, 0.3); g.gain.setTargetAtTime(0, t + dur, rel);
    for (const l of [l1, l2]) { l.frequency.setValueAtTime(top, t); l.frequency.setTargetAtTime(hz * 2.4, t + 0.01, 0.2); }
    for (const [ty, mul, cents, amp, dest] of [['sawtooth', 1, -7, 0.42, l1], ['sawtooth', 1, 7, 0.42, l1], ['square', 0.5, 0, 0.2, l1], ['sine', 1, 0, 0.8, g]]) { const o = osc(ty, hz * mul); o.detune.value = cents; o.connect(gain(amp)).connect(dest); src.push(o); }
    l1.connect(l2).connect(g).connect(out);
  } else if (B.kind === 'sub') {
    while (hz < 36) hz *= 2; while (hz2 && hz2 < 36) hz2 *= 2;
    const rel = B.dec, g = gain(0), ws = softClip(B.drive), peak = vel * 0.13;   // set by measurement: a held sub at about the level of the kick's hits
    end = t + dur + rel * 3 + 0.05;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.005); g.gain.setTargetAtTime(0, t + 0.005, 0.55 + 0.9 * B.dec); g.gain.setTargetAtTime(0, t + dur, rel / 2.5);   // v44: like an 808, it fades from the moment it lands (to a third in about a second), however long the note
    g.connect(ws).connect(out);
    for (const [mul, amp, type] of [[1, 1, 'sine'], [2, 0.16, 'triangle']]) {
      const o = osc(type, hz * mul), a = gain(amp);
      o.frequency.setValueAtTime(hz * mul * (1 + B.punch), t); o.frequency.exponentialRampToValueAtTime(hz * mul, t + 0.035);
      if (hz2) o.frequency.setTargetAtTime(hz2 * mul, t + dur * 0.55, B.glide / 2);
      o.connect(a).connect(g); src.push(o);
    }
  } else if (B.kind === 'pad') {
    // dark pad: two detuned waves an octave over a sine, through a low filter that opens slowly; long attack and release
    while (hz < 40) hz *= 2;
    const att = Math.min(B.att, dur * 0.5), rel = B.rel, peak = vel * 0.085, lp = filt('lowpass', 200, B.res), g = gain(0), cut = B.cut * (0.6 + 1.2 * live.tone);
    end = t + dur + rel * 3;
    lp.frequency.setValueAtTime(cut * 0.5, t); lp.frequency.linearRampToValueAtTime(cut * (1 + B.drift), t + Math.min(dur, att * 3)); lp.frequency.setTargetAtTime(cut * 0.5, t + dur, rel / 2);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + att); g.gain.setTargetAtTime(0, t + dur, rel / 2.5);
    for (const [type, mul, cents, amp, thru] of [[B.wave, 2, B.det, 0.5, 0], [B.wave, 2, -B.det, 0.5, 0], ['sine', 1, 0, (0.6 + 0.6 * B.sub) * (B.up ? 0.35 : 1), 1]]) {
      const o = osc(type, hz * mul), a = gain(amp); o.detune.value = cents;
      o.connect(a).connect(thru ? g : lp); src.push(o);
    }
    lp.connect(g).connect(out);
  } else if (B.bell && !world().legacy) {
    // v73 (map 406, bass.bell): a mellow bell on the acid's line: a sine with a soft FM strike that dies at once, a quiet
    // octave over it, a gentle low-pass; it rings on a little past the note
    const d = 0.22 + 0.5 * B.dec, g = gain(0), peak = vel * 0.11 * (acc ? 1.2 : 1), c = osc('sine', hz), m = osc('sine', hz * 3.5), mg = gain(0), o2 = osc('sine', hz * 2);
    end = t + Math.max(dur, 0.08) + d * 3.5;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.004); g.gain.setTargetAtTime(0, t + 0.004, d);
    mg.gain.setValueAtTime(hz * 0.8 * (acc ? 1.4 : 1), t); mg.gain.setTargetAtTime(hz * 0.04, t, 0.09);
    m.connect(mg).connect(c.frequency); c.connect(g); o2.connect(gain(0.16)).connect(g); src.push(c, m, o2);
    if (hz2) for (const [o, mul] of [[c, 1], [m, 3.5], [o2, 2]]) o.frequency.setTargetAtTime(hz2 * mul, t + dur * 0.45, 0.02);
    g.connect(filt('lowpass', 2400, 0.5)).connect(out);
  } else if (B.funk && !world().legacy) {
    // v76 (map 841, bass.funk): a funky bass on the acid's line: a pulse and a saw over a sine, through a low-pass that
    // snaps open and shut on every note (further on an accent: the quack); short notes, slides kept
    const g = gain(0), peak = vel * 0.15 * (acc ? 1.25 : 1), lp = filt('lowpass', 300, acc ? 5.5 : 3.5), o1 = actx.createOscillator(), o2 = osc('sawtooth', hz), o3 = osc('sine', hz), on = Math.min(dur * 0.7, 0.22);
    o1.setPeriodicWave(pulseWave(0.3)); o1.frequency.value = hz;
    end = t + on + 0.25;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.003); g.gain.setTargetAtTime(peak * 0.6, t + 0.003, 0.07); g.gain.setTargetAtTime(0, t + on, 0.022);
    lp.frequency.setValueAtTime(clamp(hz * (acc ? 18 : 11), 500, 4500) * (0.7 + 0.6 * live.tone), t); lp.frequency.setTargetAtTime(hz * 2.2, t + 0.003, acc ? 0.07 : 0.045);
    if (hz2) for (const o of [o1, o2, o3]) o.frequency.setTargetAtTime(hz2, t + on * 0.5, 0.02);
    o1.connect(gain(0.5)).connect(lp); o2.connect(gain(0.35)).connect(lp); o3.connect(gain(0.55)).connect(g); lp.connect(g).connect(out); src.push(o1, o2, o3);
  } else if (B.stab && !world().legacy) {
    // v82 (map 047, bass.stab): a funky stab on the acid's line: a narrow pulse, a saw and a square an octave up, a hair
    // apart, falling onto the note from above, through a low-pass that shuts at once (wider and more nasal on an accent),
    // over a sine. Cut short whatever the note's length; no distortion. Slides kept
    const g = gain(0), peak = vel * 0.15 * (acc ? 1.25 : 1), lp = filt('lowpass', 300, acc ? 4.5 : 2.5), pk = actx.createBiquadFilter(), on = clamp(dur * 0.5, 0.05, 0.12), O = [];
    pk.type = 'peaking'; pk.frequency.value = clamp(hz * 7, 500, 1500); pk.Q.value = 1.4; pk.gain.value = acc ? 9 : 5;
    end = t + on + 0.3;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.002); g.gain.setTargetAtTime(peak * 0.55, t + 0.002, 0.04); g.gain.setTargetAtTime(0, t + on, 0.028);
    lp.frequency.setValueAtTime(clamp(hz * (acc ? 26 : 16), 900, 7000) * (0.7 + 0.6 * live.tone), t); lp.frequency.setTargetAtTime(hz * 3, t + 0.004, acc ? 0.05 : 0.032);
    for (const [ty, mul, c, amp, dest] of [['pulse', 1, -5, 0.5, lp], ['sawtooth', 1, 6, 0.42, lp], ['square', 2, 0, 0.16, lp], ['sine', 1, 0, 0.6, g]]) {
      const o = ty === 'pulse' ? actx.createOscillator() : osc(ty, hz * mul); if (ty === 'pulse') o.setPeriodicWave(pulseWave(0.2)); o.detune.value = c;
      o.frequency.setValueAtTime(hz * mul * 1.5, t); o.frequency.exponentialRampToValueAtTime(hz * mul, t + 0.014); if (hz2) o.frequency.setTargetAtTime(hz2 * mul, t + on * 0.6, 0.015);
      o.connect(gain(amp)).connect(dest); src.push(o); O.push(o);
    }
    lp.connect(pk).connect(g).connect(out);
  } else if (B.pulse && !world().legacy) {
    // v82 (map 262, bass.pulse): an 80s synth bass: two saws apart and a square an octave down through a four-pole low-pass
    // with a small pluck to it, each note alike and shut before the next, so a run of them pulses (buildBass writes the run)
    const g = gain(0), l1 = filt('lowpass', 300, 1.6), l2 = filt('lowpass', 300, 0.8), peak = vel * 0.15 * (B.run || !acc ? 1 : 1.2), pl = B.pluckier ? 0.55 : 1, on = Math.max(0.05, B.run ? dur * 0.8 : Math.min(dur * 0.8, 0.45 * pl)), rest = clamp(hz * 5 * (0.6 + 0.9 * live.tone) * Math.pow(2, mv ? mv.c * 0.7 : 0), 180, 2400);
    end = t + on + 0.25;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.004); g.gain.setTargetAtTime(peak * (B.pluckier ? 0.25 : 0.7), t + 0.004, 0.09); g.gain.setTargetAtTime(0, t + on, 0.02);
    for (const l of [l1, l2]) { l.frequency.setValueAtTime(Math.min(rest * (B.pluckier ? 5 : 2.6), 7000), t); l.frequency.setTargetAtTime(rest * pl, t + 0.004, 0.06); }
    for (const [ty, mul, c, amp, dest] of [['sawtooth', 1, -9, 0.42, l1], ['sawtooth', 1, 9, 0.42, l1], ['square', 0.5, 0, 0.26, l1], ['sine', 1, 0, 0.35, g]]) { const o = osc(ty, hz * mul); o.detune.value = c; if (hz2 && !B.run) { o.frequency.setValueAtTime(hz * mul, t); o.frequency.setTargetAtTime(hz2 * mul, t + on * 0.6, 0.02); } o.connect(gain(amp)).connect(dest); src.push(o); }
    l1.connect(l2).connect(g).connect(out);
  } else if (B.beep && !world().legacy) {
    // v74 (map 742, bass.beep): a soft beep on the acid's line: a gently folded triangle through a low-pass, a plain
    // envelope (no filter sweep, no resonance, no distortion); slides and accents as before
    const g = gain(0), peak = vel * 0.13 * (acc ? 1.2 : 1), o = osc('triangle', hz), ws = actx.createWaveShaper(), lp = filt('lowpass', clamp(hz * 5, 700, 3200) * (0.7 + 0.6 * live.tone), 0.6);
    ws.curve = foldCurve(0.25); end = t + dur + 0.3;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.006); g.gain.setTargetAtTime(peak * 0.7, t + 0.006, 0.06); g.gain.setTargetAtTime(0, t + dur, 0.035);
    if (hz2) o.frequency.setTargetAtTime(hz2, t + dur * 0.45, 0.02);
    o.connect(gain(acc ? 0.78 : 0.62)).connect(ws).connect(lp).connect(g).connect(out); src.push(o);
  } else {
    // v43: acid only in the lines it plays. The source is one of seven (saw, square, triangle, narrow pulse, folded
    // sine, FM, two saws apart), the filter one of four, and the envelope can open instead of close (MAP.bass.pal).
    const P = B.pal || { src: 'keep', filt: 'lowpass', poles: 2, dir: 1, base: 1, sub: 0 }, kind = P.src === 'keep' ? B.wave : P.src;
    const pre = gain(1), tune = [], add = (o, mul, amp, dest) => { tune.push([o, mul]); src.push(o); o.connect(gain(amp)).connect(dest || pre); return o; };
    const dec = B.dec * (acc ? 0.7 : 1);
    if (kind === 'pulse') { const o = actx.createOscillator(); o.setPeriodicWave(pulseWave(P.duty)); o.frequency.value = hz; add(o, 1, 0.9); }
    else if (kind === 'fold') { const ws0 = actx.createWaveShaper(); ws0.curve = foldCurve(P.fold); ws0.connect(pre); add(osc('sine', hz), 1, acc ? 1 : 0.8, ws0); }
    else if (kind === 'fm') {
      const c = add(osc('sine', hz), 1, 1), m = osc('sine', hz * P.ratio), mg = gain(0);
      mg.gain.setValueAtTime(hz * P.fmI * (0.4 + live.tone) * (acc ? 1.4 : 1), t); mg.gain.setTargetAtTime(hz * P.fmI * 0.12, t, dec);
      m.connect(mg).connect(c.frequency); tune.push([m, P.ratio]); src.push(m);
    }
    else if (kind === 'dual') { add(osc('sawtooth', hz), 1, 0.6); add(osc('sawtooth', hz), 1, 0.6).detune.value = P.spread; }
    else add(osc(kind, hz), 1, kind === 'triangle' ? 1.3 : 1);
    const band = P.filt === 'bandpass', hpf = P.filt === 'highpass';
    const lp = filt(P.filt, 300, P.filt === 'notch' ? 2 : band ? Math.min(B.res, P.bq || 4) : hpf ? Math.min(B.res, 7) : B.res), lp2 = P.poles > 1 ? filt(P.filt === 'notch' ? 'lowpass' : P.filt, 300, 0.7) : null, g = gain(0), ws = softClip(B.drive), post = gain(0.453 * (band ? 1.6 : hpf ? 0.8 : 1) * (kind === 'fold' ? 0.75 : kind === 'triangle' || kind === 'fm' ? 1.2 : 1) * (P.dist ? 0.8 * (1 - 0.5 * P.dist) : 1));   // far quieter than v42; evened out by measurement; v56: every acid line 2 dB up (0.36 before)
    const peak = vel * (kind === 'square' ? 0.15 : 0.18);
    // low-pass and notch rest where the Tone knob puts them; a band-pass or high-pass has to stay near the note or nothing gets through
    const rest = clamp((band ? hz * (1 + P.base * (0.5 + 1.5 * live.tone)) : hpf ? hz * 0.35 * P.base : 160 * Math.pow(18, live.tone * 0.9) * P.base) * Math.pow(2, (mv ? mv.c : 0) * (band || hpf ? 0.8 : 1.5)), 50, 9000);
    const top = Math.min(rest * Math.pow(2, B.envAmt * (1 + 0.6 * (mv ? mv.e : 0)) * (band || hpf ? 0.6 : 1) * (acc ? 1.35 : 0.8)), 15000);
    end = t + dur + 0.2;
    for (const f of [lp, lp2]) if (f) {
      if (P.dir > 0) { f.frequency.setValueAtTime(top, t); f.frequency.setTargetAtTime(rest, t + 0.003, dec / 2); }
      else { f.frequency.setValueAtTime(rest, t); f.frequency.setTargetAtTime(top, t, Math.max(dur, 0.04) / 1.5); }
    }
    if (hz2) for (const [o, mul] of tune) o.frequency.setTargetAtTime(hz2 * mul, t + dur * 0.45, 0.02);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.003); g.gain.setTargetAtTime(peak * 0.75, t + 0.003, 0.08); g.gain.setTargetAtTime(0, t + dur, 0.012);
    pre.connect(lp);
    let tail = (lp2 ? lp.connect(lp2) : lp).connect(g).connect(ws);
    // v44 distortion (some maps): pushed hard into a clipper, then the fizz taken off the top
    if (P.dist) { const push = gain(3 + 9 * P.dist), cl = actx.createWaveShaper(), back = gain(0.42 / (1 + P.dist)); cl.curve = distCurve(); cl.oversample = '2x'; tail = tail.connect(push).connect(cl).connect(filt('lowpass', 5200 + 3000 * live.tone, 0.6)).connect(back); }
    tail.connect(post).connect(out);
    if (P.sub) { const o = osc('sine', hz / 2); tune.push([o, 0.5]); src.push(o); o.connect(gain(P.sub * 0.35)).connect(g); }
  }
  src.forEach(o => { o.start(t); o.stop(end); });
  lowEnds.push(end); hold(out.gain, end, 'bass');
  setTimeout(() => { try { out.disconnect(); } catch (e) {} }, (end - now + 0.5) * 1000);
}
// The busy synth: a short bleep. fm: a sine bent by a second one whose push dies away in an instant (glassy, metallic);
// square or saw: through a low-pass that snaps shut. Goes to the lines bus, so it gets the map's effects.
let seqEnds = [];
export function seqVoice(Q, hz, t, vel, dur, pan) {
  const now = actx.currentTime;
  t = Math.max(now, t - thinLate('seq'));
  seqEnds = seqEnds.filter(e => e > now);
  if (seqEnds.length > 14) return;
  while (hz > (Q.type === 'fm' ? 2600 : 1400)) hz /= 2;
  // v50: a square measured 4.5 dB over a saw at the same peak (maps 271, 378), more with a sharp filter
  const src = [], out = gain(Q.lvl || 1), pn = panner(pan), g = gain(0), peak = vel * (Q.type === 'fm' ? 0.25 : Q.type === 'square' ? 0.085 / (1 + 0.04 * Math.max(0, Q.res - 4)) : 0.15)   /* v48: the bell-like FM kind 3 dB down (map 349) */   /* v46: the saw and square leads were too loud (map 012) */, dec = Q.dec, end = t + dur + dec * 4 + 0.05;
  dzTo(out.connect(pn), thinIn('seq') || N.linesBus);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.002); g.gain.setTargetAtTime(0, t + 0.002 + dur * 0.5, dec / 2);
  g.connect(out);
  if (Q.type === 'fm') {
    const c = osc('sine', hz), m = osc('sine', hz * Q.ratio), mg = gain(0), bright = 0.35 + 0.9 * live.tone;
    mg.gain.setValueAtTime(hz * Q.index * bright, t); mg.gain.setTargetAtTime(hz * Q.index * 0.08, t, dec / 3);
    m.connect(mg).connect(c.frequency); c.connect(g); src.push(c, m);
  } else {
    const o = osc(Q.type, hz), lp = filt('lowpass', 800, Q.res), rest = Math.min(hz * 1.5, 6000), top = Math.min(hz * (3 + 14 * live.tone), 14000);
    lp.frequency.setValueAtTime(top, t); lp.frequency.setTargetAtTime(rest, t + 0.002, dec / 2.5);
    o.connect(lp).connect(g); src.push(o);
  }
  src.forEach(o => { o.start(t); o.stop(end); });
  seqEnds.push(end); hold(out.gain, end, 'seq');
  setTimeout(() => { try { out.disconnect(); pn.disconnect(); } catch (e) {} }, (end - now + 0.5) * 1000);
}

// v43 swells. Whatever it is made of, its level follows one curve from nothing to full over its length and is shut in
// a few milliseconds where the kick or snare lands. synth: a chord of detuned waves through a filter that opens;
// air: noise through a band that sweeps; rev / dly: nothing new is played: a reverb or echo of the tones, which is
// always running unheard, is turned up (a throw). bend: the pitch (or the band) starts away from its mark and arrives.
// ott: the swell's bus ends in three bands, each squeezed hard; the mix of squeezed to plain grows through the swell.
let swEnds = [];
export function swellVoice(W, hzs, t, dur, w, beatSec) {
  const now = actx.currentTime;
  swEnds = swEnds.filter(e => e > now);
  if (swEnds.length) return;
  swellBus();
  const end = t + dur, curve = peak => { const c = new Float32Array(48); for (let i = 0; i < 48; i++) c[i] = peak * Math.pow(i / 47, W.curve); return c; };
  const rise = (prm, peak, rest = 0) => { try { prm.cancelScheduledValues(t); prm.setValueCurveAtTime(curve(peak), t, dur); prm.setValueAtTime(peak, end); prm.linearRampToValueAtTime(rest, end + 0.025); } catch (e) {} };
  const src = [], out = gain(0); dzTo(out, N.swIn);
  if (W.kind === 'rev' || W.kind === 'dly') {
    if (W.kind === 'dly') N.swDly.delayTime.setTargetAtTime(clamp(W.dt * beatSec, 0.05, 1.9), now, 0.01);
    rise(W.kind === 'rev' ? N.swRevOut.gain : N.swDlyOut.gain, w * W.lvl * (W.kind === 'rev' ? 7.5 : 2.3) * (1 + 1.5 * W.ott))   /* v44: v43's throws added under 1 dB and could not be heard; now about 5 dB over the dry sound at their peak */;
  } else if (W.kind === 'air') {
    const n = noiseSrc(), bp = filt('bandpass', 800, 0.6), up = W.bend >= 0, span = 2 + Math.abs(W.bend) / 6;
    bp.frequency.setValueAtTime(up ? 6500 / Math.pow(2, span) : 6500, t); bp.frequency.exponentialRampToValueAtTime(up ? 6500 : 6500 / Math.pow(2, span), end);
    n.connect(bp).connect(out); src.push(n); rise(out.gain, w * W.lvl * 0.15);
  } else {
    const lp = filt('lowpass', 300, 1.2), top = (1500 + 7000 * live.tone) * (W.top || 1);
    lp.frequency.setValueAtTime(250, t); lp.frequency.exponentialRampToValueAtTime(top, end);
    for (const hz of hzs) for (const c of [W.det, -W.det]) {
      const o = osc(W.wave, hz);
      if (W.bend) { o.detune.setValueAtTime(c - W.bend * 100, t); o.detune.linearRampToValueAtTime(c, end); } else o.detune.value = c;
      o.connect(lp); src.push(o);
    }
    lp.connect(out); rise(out.gain, w * W.lvl * 0.09 / Math.sqrt(hzs.length) * (W.wave === 'square' ? 0.6 : 1) * (1 - 0.35 * (W.ott || 0)));   // v51 (map 979): a square is the loudest wave, and the squeeze adds level
  }
  if (W.ott) { rise(N.swWet.gain, W.ott); try { N.swDry.gain.cancelScheduledValues(t); N.swDry.gain.setValueAtTime(1, t); N.swDry.gain.linearRampToValueAtTime(1 - 0.7 * W.ott, end); N.swDry.gain.linearRampToValueAtTime(1, end + 0.03); } catch (e) {} }
  src.forEach(o => { o.start(t); o.stop(end + 0.06); });
  swEnds.push(end + 0.03);
  setTimeout(() => { try { out.disconnect(); } catch (e) {} }, (end - now + 0.5) * 1000);
}
