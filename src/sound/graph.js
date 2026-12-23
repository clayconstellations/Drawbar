// Audio graph: master bus, compressor, reverb, delay, granular, shimmer, smear, spectral thinning, wobble, tremolo,
// per-family tone chains, N.wet (Space), N.toneVol / N.drumVol (Level knobs)
import { TAU, clamp, mtof, mulberry32 } from '../core/math.js';
import { live, prefs, score, ui } from '../core/state.js';
import { audioReady } from '../core/transport.js';
import { ARR } from './arranger.js';
import { syncDrones } from './drones.js';
import { MAP } from './maps.js';
import { N } from './nodes.js';
import { scaleMidi } from './pitch.js';
import { FAMS as FAMS1, FAMS2, MODT } from './vocab.js';
import { applyMidiMute } from './midi.js';
import { world } from '../worlds/index.js';
const FAMS = FAMS1.concat(FAMS2);

export let actx = null, noiseBuf = null;
// Measured in v42 (same pattern, 40 maps): hand kits sat 3.7 dB under the middle, lofi kits 2.5 dB over. Each kit is
// moved half of the way to the middle, so kits keep their character without the big jumps between maps.
const KIT_TRIM = { hand: 1.9, acoustic: 0.2, electro: -0.2, lofi: -1.25 };
// v76, MAP.ktrim (dB): a map whose kit was replaced by another sound takes a trim of its own, not the one of the kit it is named after
const kitTrim = () => Math.pow(10, (!world().legacy && MAP.ktrim != null ? MAP.ktrim : KIT_TRIM[MAP.kit] || 0) / 20);
export const gain = v => { const g = actx.createGain(); g.gain.value = v; return g; };
export const osc = (type, f) => { const o = actx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
export const filt = (type, f, q) => { const b = actx.createBiquadFilter(); b.type = type; b.frequency.value = Math.min(f, 18000); b.Q.value = q ?? 0.7; return b; };
export const delay = (t, max) => { const d = actx.createDelay(max || 1); d.delayTime.value = t; return d; };
export const panner = p => { if (!actx.createStereoPanner) return gain(1); const n = actx.createStereoPanner(); n.pan.value = clamp(p, -1, 1); return n; };
export function noiseSrc() { const b = actx.createBufferSource(); b.buffer = noiseBuf; b.loop = true; return b; }
export const curves = new Map();
export function driveCurve(a) {
  const key = Math.round(a * 20);
  if (curves.has(key)) return curves.get(key);
  const k = key * 1.2, c = new Float32Array(1024);
  const f = x => k ? (1 + k) * x / (1 + k * Math.abs(x)) : x;
  // Saturation makes a sound louder without raising its peaks; scale the curve so a typical hit comes out at the same loudness either way
  let a2 = 0, b2 = 0;
  for (let i = 0; i < 256; i++) { const x = 0.45 * Math.sin(TAU * i / 256); a2 += x * x; b2 += f(x) * f(x); }
  const g = Math.sqrt(a2 / Math.max(b2, 1e-9));
  for (let i = 0; i < 1024; i++) c[i] = f(i / 511.5 - 1) * g;
  curves.set(key, c);
  return c;
}
export function env(t, a, peak, d) {
  const g = actx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(Math.max(peak, 0.0002), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  return g;
}
export function adsr(t, a, peak, sus, dur, rel) {
  const g = actx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(Math.max(peak, 0.0002), t + a);
  g.gain.setTargetAtTime(peak * sus, t + a, 0.3);
  g.gain.setTargetAtTime(0, t + Math.max(dur, a + 0.02), rel / 3);
  return g;
}
export function makeIR(sec, swell, seed) {
  const len = Math.floor(actx.sampleRate * sec), b = actx.createBuffer(2, len, actx.sampleRate), r = mulberry32(seed);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const x = i / len;
      const e = swell ? Math.pow(Math.sin(Math.PI / 2 * Math.min(x / 0.4, 1)), 2) * Math.pow(1 - x, 1.5) : Math.pow(1 - x, 3.2);
      d[i] = (r() * 2 - 1) * e;
    }
  }
  return b;
}
export function convolver(buf) { const c = actx.createConvolver(); c.buffer = buf; return c; }
export function pitchShifter(semi) {
  const inp = gain(1), out = gain(1);
  const ratio = Math.pow(2, semi / 12), f = 5, A = (1 - ratio) / (2 * f), base = Math.abs(A) + 0.006;
  const cosWave = actx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0]), { disableNormalization: true });
  const t0 = actx.currentTime + 0.05;
  for (let i = 0; i < 2; i++) {
    const d = delay(base, 1), saw = osc('sawtooth', f), sg = gain(A);
    saw.connect(sg).connect(d.delayTime);
    const win = gain(0.5), wo = actx.createOscillator();
    wo.setPeriodicWave(cosWave); wo.frequency.value = f;
    const wg = gain(0.5);
    wo.connect(wg).connect(win.gain);
    inp.connect(d).connect(win).connect(out);
    saw.start(t0 + i * 0.5 / f); wo.start(t0 + i * 0.5 / f);
  }
  return { inp, out };
}

export function buildAudio(ctx) {   // ctx: an offline context, for measuring loudness (tests)
  const AC = window.AudioContext || window.webkitAudioContext;
  actx = ctx || new AC(); curves.clear();
  noiseBuf = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate);
  { const d = noiseBuf.getChannelData(0), r = mulberry32(99); for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1; }
  N.master = gain(0);
  N.comp = actx.createDynamicsCompressor();
  N.comp.threshold.value = -14; N.comp.ratio.value = 3; N.comp.attack.value = 0.01; N.comp.release.value = 0.25;
  N.out = gain(1);
  N.comp.connect(N.master).connect(N.out).connect(actx.destination);
  N.mix = gain(1); N.mix.connect(N.comp);
  // All wet returns meet here; the Space knob turns this one gain, so it answers instantly
  N.wetDuck = gain(1);   // v64: every wet return dips here as a borrowed chord arrives or leaves (scheduleChordDuck)
  N.wet = gain(1); N.wet.connect(N.wetDuck).connect(N.mix);
  N.revSend = gain(1);
  // v77 (MAP.dark): how much treble feeds the reverbs and the delay, moved by the drawing: a high shelf before each. It
  // sits at 0 dB (which changes nothing) in every other map, and only ever turns down
  const shelf = () => { const s = filt('highshelf', 2200); s.gain.value = 0; return s; };
  N.darkRev = shelf(); N.darkDly = shelf(); N.darkSmear = shelf(); N.revSend.connect(N.darkRev);
  N.revLP = filt('lowpass', 18000, 0.5);   // v56, MAP.revLp: a darker reverb in a few maps
  N.revLong = gain(1); N.darkRev.connect(N.revLong).connect(convolver(makeIR(3.2, false, 4242))).connect(N.revLP).connect(gain(0.9)).connect(N.wet);   // v60: revLong shuts while a map with a short reverb plays (MAP.revShort)
  N.dlySend = gain(0); N.dly = delay(0.5, 4); N.dlyFilt = filt('lowpass', 3200); N.dlyFb = gain(0.3);
  N.dlySend.connect(N.darkDly).connect(N.dly).connect(N.dlyFilt).connect(N.dlyFb).connect(N.dly);
  N.dFbBase = 0.3;
  const dOut = gain(0.75); N.dlyFilt.connect(dOut); dOut.connect(N.wet); dOut.connect(gain(0.3)).connect(N.revSend);
  N.granSend = gain(0); N.granOut = gain(0.9);
  N.taps = [];
  for (let i = 0; i < 6; i++) { const d = delay(0.2, 2.5), g = gain(0), p = panner((i % 2 ? 1 : -1) * (0.2 + 0.12 * i)); N.granSend.connect(d).connect(g).connect(p).connect(N.granOut); N.taps.push({ d, g }); }
  N.shimSend = gain(0);
  const sv = convolver(makeIR(4.5, false, 5151)), ps = pitchShifter(12), shimLP = filt('lowpass', 6500), shimFb = N.shimFb = gain(0.38);
  N.shimSend.connect(sv); sv.connect(gain(0.8)).connect(N.wet);
  sv.connect(ps.inp); ps.out.connect(shimLP).connect(shimFb).connect(sv);
  N.smearSend = gain(0);
  N.smearLP = filt('lowpass', 4500);
  N.smearSend.connect(N.darkSmear).connect(convolver(makeIR(6, true, 6161))).connect(N.smearLP).connect(gain(1.1)).connect(N.wet);
  // Melodic bus: wobble (vibrato, wow, flutter) -> tremolo -> spectral thinning
  N.melIn = gain(1); N.wob = delay(0.015, 0.1); N.trem = gain(1);
  N.melIn.connect(N.wob).connect(N.trem);
  N.vibDepth = gain(0); N.wowDepth = gain(0); N.flutDepth = gain(0);
  const vo = osc('sine', 5.6), wo = osc('sine', 0.55), fo = osc('sine', 9.5);
  vo.connect(N.vibDepth).connect(N.wob.delayTime); wo.connect(N.wowDepth).connect(N.wob.delayTime); fo.connect(N.flutDepth).connect(N.wob.delayTime);
  N.tremOsc = osc('sine', 4); N.tremDepth = gain(0); N.tremOsc.connect(N.tremDepth).connect(N.trem.gain);
  N.thinDry = gain(1); N.thinWet = gain(0); N.melOut = gain(1);
  N.trem.connect(N.thinDry).connect(N.melOut);
  N.bps = [];
  for (let i = 0; i < 6; i++) { const b = filt('bandpass', 300 + i * 200, 28); N.trem.connect(b).connect(N.thinWet); N.bps.push(b); }
  N.thinWet.connect(N.melOut);
  N.melOut.connect(N.mix);
  N.melRev = gain(0.25); N.melOut.connect(N.melRev).connect(N.revSend);
  N.melOut.connect(N.dlySend); N.melOut.connect(N.granSend); N.melOut.connect(N.shimSend); N.melOut.connect(N.smearSend);
  [vo, wo, fo, N.tremOsc].forEach(o => o.start());
  N.drumVol = gain(1); N.drumVol.connect(N.mix);
  N.drumIn = gain(0.9); N.drumShape = actx.createWaveShaper(); N.drumShape.oversample = '2x'; N.drumFilt = filt('lowpass', 6000);
  N.drumTrim = gain(1);   // v43: half-way level trim per kit (KIT_TRIM)
  N.k2In = gain(0.9); N.k2In.connect(delay(0.015, 0.1)).connect(N.drumTrim);   // v82 (kit2.clear): a second kit's way past the drum bus's drive and low-pass
  N.dcDry = gain(1); N.drumIn.connect(N.drumShape).connect(N.drumFilt).connect(N.dcDry).connect(delay(0.015, 0.1)).connect(N.drumTrim);
  // v60: spectral thinning (sound/thin-worklet.js), one for the drums and one for a tone part, a test in some maps
  // (MAP.sthin = { on, amt, depth, bars, tilt }; the scheduler moves amount and tilt: scheduleThin). It is loaded after
  // the rest; until then, and where a browser refuses it, sound passes as before. It is late by its frame: the drums
  // use a short frame (512 samples) and their 15 ms alignment delay is shortened to match; a tone part uses a long one
  // (2048, for sharp partials) and its notes are simply started that much early (thinLate).
  N.dcIn = gain(0); N.cxTIn = gain(1); N.cxTOut = gain(1); N.bassThru = gain(1);
  if (!ctx && actx.audioWorklet) actx.audioWorklet.addModule(new URL('./thin-worklet.js', import.meta.url)).then(() => {
    const mk = (n, stab) => new AudioWorkletNode(actx, 'drawbar-thin', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { N: n, stab } });
    N.cxD = mk(512, 0.12); N.cxT = mk(2048, 0.4);
    N.drumFilt.connect(N.dcIn).connect(N.cxD).connect(delay(Math.max(0.001, 0.015 - 512 / actx.sampleRate), 0.1)).connect(N.drumTrim);
    N.cxTIn.connect(N.cxT).connect(N.cxTOut);
    applyVibe(0.02);
  }).catch(() => { /* no worklets here: the test maps play without the effect */ });
  // v58: the drum stutter (MAP.dstut): a short delay line that always holds the last moment of the drums
  N.drumDry = gain(1); N.drumTrim.connect(N.drumDry).connect(N.drumVol);
  N.dsIn = gain(1); N.dsD = delay(0.25, 1.5); N.dsFb = gain(0); N.dsWet = gain(0);
  N.drumTrim.connect(N.dsIn).connect(N.dsD); N.dsD.connect(N.dsFb).connect(N.dsD); N.dsD.connect(N.dsWet).connect(N.drumVol);
  N.drumRev = gain(0.14); N.drumVol.connect(N.drumRev).connect(N.revSend);
  N.toneVol = gain(1); N.toneVol.connect(N.melIn);
  // v55: everything the tones play dry goes through dryTone, so one map (215, MAP.ghost) can shut it and leave only the swells
  N.dryTone = gain(1); N.dryTone.connect(N.toneVol);
  N.linesBus = gain(0.7); N.linesBus.connect(N.dryTone);
  N.dryDirect = gain(0.7); N.dryDirect.connect(N.dryTone);   // v79: notes that skip the effects (the Matte brush), at the lines bus's own level
  N.droneBus = gain(1); N.droneBus.connect(N.dryTone);
  // ----- Vibe chain (v36): the map's targeted voices go through here instead of straight to the lines bus.
  // In series, each with its own dry / wet: gentle saturation, a phaser, a lossy stage (band-limited, coarsely
  // stepped, wavering like a low bit-rate file). From the end of the chain: pitch-shifted copies (an octave up or
  // down, a fifth), a texture of tiny grains, and the beat glitcher. Shifters are only built when a map first needs one.
  const stage = (src, build) => { const out = gain(1), dry = gain(1), wet = gain(0); src.connect(dry).connect(out); build(src).connect(wet).connect(out); return { out, dry, wet }; };
  N.vibeIn = gain(1);
  N.vSat = stage(N.vibeIn, src => { const pre = gain(2.2), ws = actx.createWaveShaper(), c = new Float32Array(1024); for (let i = 0; i < 1024; i++) c[i] = Math.tanh(2.2 * (i / 511.5 - 1)) / Math.tanh(2.2) * 0.6; ws.curve = c; ws.oversample = '2x'; src.connect(pre).connect(ws); return ws; });
  N.vPh = stage(N.vSat.out, src => {
    N.phAps = [0, 1, 2, 3].map(i => filt('allpass', 500 * (1 + i * 0.7), 0.7)); N.phLfo = osc('sine', 0.3); N.phDepth = gain(300);
    N.phLfo.connect(N.phDepth); for (const ap of N.phAps) N.phDepth.connect(ap.frequency);
    src.connect(N.phAps[0]); N.phAps[0].connect(N.phAps[1]).connect(N.phAps[2]).connect(N.phAps[3]); N.phLfo.start();
    return N.phAps[3];
  });
  const lossy = src => {
    const lp = filt('lowpass', 5200, 0.9), d = delay(0.0012, 0.02), ws = actx.createWaveShaper(), c = new Float32Array(1024), hp = filt('highpass', 160), warb = gain(0.8);
    for (let i = 0; i < 1024; i++) c[i] = Math.round((i / 511.5 - 1) * 14) / 14;
    ws.curve = c;
    const nz = noiseSrc(), nlp = filt('lowpass', 9, 0.7), nd = gain(0.012), ng = gain(12); nz.connect(nlp); nlp.connect(nd).connect(d.delayTime); nlp.connect(ng).connect(warb.gain); nz.start();
    src.connect(lp).connect(d).connect(ws).connect(hp).connect(warb);
    return warb;
  };
  N.vLossy = stage(N.vPh.out, lossy);
  N.vibeTap = N.vLossy.out;
  // v49: three more lossy stages that come after a pitch shift instead of before it (see vibeOf): on the voices after
  // the point the copies are taken from, on the copies themselves, and on what comes out of the granular delay
  // (outside its shifted feedback loop). All three pass the sound through untouched until a map asks.
  N.vLossy2 = stage(N.vibeTap, lossy);
  N.vibeDry = gain(0.7); N.vLossy2.out.connect(N.vibeDry).connect(N.dryTone);   // 0.7: the lines bus's own level
  N.hBus = gain(1); N.hLossy = stage(N.hBus, lossy); N.hLossy.out.connect(N.wet);
  N.gLossy = stage(N.granOut, lossy); N.gLossy.out.connect(N.wet); N.gLossy.out.connect(gain(0.5)).connect(N.revSend);
  N.sh = {};
  N.texSend = gain(0); N.vibeTap.connect(N.texSend);
  N.texOut = filt('lowpass', 7000); N.texOut.connect(gain(0.8)).connect(N.wet);
  N.texTaps = [];
  for (let i = 0; i < 4; i++) { const d = delay(0.1, 1), g = gain(0), p = panner((i % 2 ? 1 : -1) * (0.3 + 0.15 * i)); N.texSend.connect(d).connect(g).connect(p).connect(N.texOut); N.texTaps.push({ d, g }); }
  N.loopLag = 128 / actx.sampleRate; if (!ctx) loopLag();
  N.glIn = gain(1); N.glD = delay(0.15, 1.5); N.glFb = gain(0); N.glWet = gain(0);
  N.vibeTap.connect(N.glIn).connect(N.glD); N.glD.connect(N.glFb).connect(N.glD); N.glD.connect(N.glWet).connect(N.dryTone);
  // Drum effects (v38, MAP.dfx): echoes into the delay line, and a copy into the vibe chain
  N.drumDly = gain(0); N.drumDlyHP = filt('highpass', 20, 0.6); N.drumVol.connect(N.drumDly).connect(N.drumDlyHP).connect(N.darkDly); N.drumDlyHit = gain(1); N.drumDlyHit.connect(N.drumDlyHP);   // v76, MAP.dfx.noSn (243): hits send themselves to the echo, so the snare can stay out   // v56, MAP.dfx.hp: less low end in the drums' echoes
  // v50: taken before the drums' 15 ms delay. The copy goes on through the tone bus, which has the same delay of its own;
  // taken after, it landed 15 ms behind the drums (map 245: a flam). Its gain carries the kit trim and the drums' level.
  N.drumVibe = gain(0); N.drumFilt.connect(N.drumVibe).connect(N.vibeIn);
  // Bass (v42): straight to the mix, so a sub stays dry and solid; an acid line also feeds the map's delay a little
  N.bassVol = gain(1); N.bassVol.connect(N.mix); N.bassIn = gain(1); N.bassDry = gain(1); N.bassIn.connect(N.bassThru).connect(N.bassDry).connect(N.bassVol);
  N.bassDly = gain(0); N.bassDry.connect(N.bassDly).connect(N.darkDly);
  N.fam = {};
  for (const f of FAMS) {
    const inp = gain(1), lp = filt('lowpass', 18000), hs = actx.createBiquadFilter(), dry = gain(1), send = gain(0);
    hs.type = 'highshelf'; hs.frequency.value = 3000; hs.gain.value = 0;
    inp.connect(lp).connect(hs); hs.connect(dry).connect(f === 'drums' ? N.drumIn : f === 'drones' ? N.droneBus : N.linesBus);
    if (f !== 'drums' && f !== 'drones') hs.connect(send).connect(N.vibeIn);
    N.fam[f] = { inp, lp, hs, dry, send };
  }
  N.mods = {};
  for (const key of Object.keys(MODT)) {
    const o = osc('sine', 0.1), g = gain(0);
    o.connect(g).connect(MODT[key].p()); o.start();
    N.mods[key] = { o, g };
  }
}

// v67: the delay line's length glides to a new one at a steady rate, so what is inside it bends by about two and a
// half semitones on the way, like tape changing speed (it used to rush there: the echoes jumped in pitch, even backwards)
function glideDelay(goal, t, tc) {
  const p = N.dly.delayTime;
  if (world().legacy) { p.setTargetAtTime(goal, t, tc); return; }
  const last = N.dly._goal ?? -1;
  if (Math.abs(goal - last) < 1e-4) return;
  const from = last < 0 ? goal : p.value; N.dly._goal = goal;
  p.cancelScheduledValues(t); p.setValueAtTime(from, t); p.linearRampToValueAtTime(goal, t + clamp(Math.abs(goal - from) / 0.15, 0.3, 5));
}
export function applyTempoParams(tc = 0.25) {
  if (!audioReady) return;
  const t = actx.currentTime, beat = 60 / score.tempo, barSec = 4 * beat;
  glideDelay(MAP.delayBeats * beat, t, tc);
  N.tremOsc.frequency.setTargetAtTime(1 / (MAP.tremBeats * beat), t, tc);
  if (N.glD && MAP.vibe.glitch && world().legacy) N.glD.delayTime.setTargetAtTime(MAP.vibe.glitch.slice * beat, t, 0.02);   // v80: elsewhere scheduleGlitch sets it, each time (this could bend a loop that was sounding)
  for (const m of ARR.mods) N.mods[m.target].o.frequency.setTargetAtTime(1 / (m.rateBars * barSec), t, tc);
}
export function applyTone(tc) {
  if (!audioReady) return;
  const t = actx.currentTime;
  for (const f of FAMS) {
    const pr = MAP.tone[f], tt = Math.pow(live.tone, pr.e), ch = N.fam[f], k = tc ?? pr.tc;
    ch.lp.frequency.setTargetAtTime(pr.m === 'lp' ? 450 * Math.pow(40, tt) : 18000, t, k);
    ch.lp.Q.setTargetAtTime(pr.m === 'lp' ? pr.q : 0.7, t, k);
    ch.hs.frequency.setTargetAtTime(pr.hz, t, k);
    ch.hs.gain.setTargetAtTime(pr.m === 'shelf' ? -30 * (1 - tt) : 0, t, k);
  }
}
export const toneEnv = f => { const pr = MAP.tone[f]; return pr && pr.m === 'env' ? pr.floor + (1 - pr.floor) * Math.pow(live.tone, pr.e) : 1; };
// Space sets how loud the effects are and, a little, how deep they go: longer echoes, a fuller shimmer, a brighter smear
export const spaceAmt = () => 0.55 + 0.9 * live.space;
export const volGain = v => Math.pow(v / 80, 2);
// v59: the Play pane's mixer: a level, a mute and a solo per track (drums, lead, bass, seq, chord, swell). Mute and
// solo are for the moment (ui), levels are kept (prefs). Not in the legacy worlds.
export const trkGain = k => { if (world().legacy) return k === 'drums' ? volGain(prefs.volDrums) : 1; const anyS = Object.values(ui.solo).some(Boolean); return ui.mute[k] || (anyS && !ui.solo[k]) ? 0 : volGain(k === 'drums' ? prefs.volDrums : (prefs.trk || {})[k] ?? 80); };
const drumVibeGain = () => ((MAP.dfx || {}).vibe || 0) * kitTrim() * trkGain('drums');
export function applyVolumes() { if (!audioReady) return; const t = actx.currentTime; N.toneVol.gain.setTargetAtTime(world().legacy ? volGain(prefs.volTones) : 1, t, 0.03); N.drumVol.gain.setTargetAtTime(trkGain('drums'), t, 0.03); N.drumVibe.gain.setTargetAtTime(drumVibeGain(), t, 0.03); if (N.bassVol) N.bassVol.gain.setTargetAtTime(world().legacy ? volGain(prefs.volTones) : trkGain('bass'), t, 0.03); }
export function applySpace() {
  if (!audioReady) return;
  const t = actx.currentTime, f = spaceAmt();
  N.wet.gain.setTargetAtTime(Math.pow(live.space * 2, 1.2), t, 0.015);
  N.dlyFb.gain.setTargetAtTime(Math.min(N.dFbBase * f, 0.8), t, 0.05);
  N.shimFb.gain.setTargetAtTime(0.16 + 0.42 * live.space, t, 0.05);
  N.smearLP.frequency.setTargetAtTime(2400 + 4200 * live.space, t, 0.05);
}
// v80: some browsers (Chrome among them) take one block of 128 samples longer than the delay's length for every trip round a
// feedback loop. The two stutters (scheduler.js) place short dips over the joins of their loops, so they must know:
// one click is sent round such a loop, off line, and timed. Until the answer is in, Chrome's figure is used.
function loopLag() {
  try {
    const sr = actx.sampleRate, D = 1000, c = new OfflineAudioContext(1, 4000, sr), b = c.createBuffer(1, 1, sr), s = c.createBufferSource(), d = c.createDelay(1), f = c.createGain();
    b.getChannelData(0)[0] = 1; s.buffer = b; d.delayTime.value = D / sr; f.gain.value = 0.9; s.connect(d); d.connect(f).connect(d); d.connect(c.destination); s.start();
    c.startRendering().then(r => { const x = r.getChannelData(0), at = []; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 0.4) at.push(i); const lag = at[1] - at[0] - D; if (lag >= 0 && lag <= 512) N.loopLag = lag / sr; }).catch(() => {});
  } catch { /* keep Chrome's figure */ }
}
// A pitch shifter between two points, built the first time a map asks for it; returns its send gain
function shifter(key, semi, from, to) {
  if (!N.sh[key]) { const ps = pitchShifter(semi), send = gain(0), lp = filt('lowpass', 6000); from.connect(send).connect(ps.inp); ps.out.connect(lp).connect(to); N.sh[key] = send; }
  return N.sh[key];
}
// v69: a second, smaller vibe chain (a phaser, and a point octave copies can be taken from), built the first time a map
// asks (MAP.vibe2), so the voices it names get effects of their own while the map's other voices use the first chain.
// About fifteen nodes; in maps that do not use it nothing is sent in, so it idles.
function vibe2() {
  if (N.v2In) return;
  N.v2In = gain(1); N.v2Dry = gain(1); N.v2Wet = gain(0); N.v2Tap = gain(1);
  N.v2Aps = [0, 1, 2, 3].map(i => filt('allpass', 500 * (1 + i * 0.7), 0.7)); N.v2Lfo = osc('sine', 0.3); N.v2Depth = gain(300);
  N.v2Lfo.connect(N.v2Depth); for (const ap of N.v2Aps) N.v2Depth.connect(ap.frequency);
  N.v2In.connect(N.v2Dry).connect(N.v2Tap); N.v2In.connect(N.v2Aps[0]); N.v2Aps[0].connect(N.v2Aps[1]).connect(N.v2Aps[2]).connect(N.v2Aps[3]).connect(N.v2Wet).connect(N.v2Tap); N.v2Lfo.start();
  N.v2Tap.connect(gain(0.7)).connect(N.dryTone);
  for (const f of FAMS) if (f !== 'drums' && f !== 'drones') { const s = N.fam[f].send2 = gain(0); N.fam[f].hs.connect(s).connect(N.v2In); }
}
// v43: the swells' own bus, built the first time a map has swells. In: swell voices and the two throws (a reverb and
// an echo fed by the tones, their outputs shut until a swell opens one). Out: plain, and through the three-band squeeze.
export function swellBus() {
  if (N.swIn) return;
  N.swIn = gain(1); N.swDry = gain(1); N.swWet = gain(0); N.swOut = gain(1);
  N.swIn.connect(N.swDry).connect(N.swOut); N.swWet.connect(N.swOut); N.swOut.connect(N.toneVol);
  for (const [lo, hi, make] of [[0, 180, 0.8], [180, 2800, 1], [2800, 0, 1.6]]) {
    let n = N.swIn;
    if (lo) n = n.connect(filt('highpass', lo, 0.7));
    if (hi) n = n.connect(filt('lowpass', hi, 0.7));
    const c = actx.createDynamicsCompressor(); c.threshold.value = -42; c.knee.value = 6; c.ratio.value = 14; c.attack.value = 0.003; c.release.value = 0.09;
    n.connect(c).connect(gain(make)).connect(N.swWet);
  }
  N.swSend = gain(0); N.linesBus.connect(N.swSend);
  N.vibeSw = gain(0); N.vibeDry.connect(N.vibeSw).connect(N.swSend);   // v56: the throws hear the voices that go through the vibe chain too (map 930: three of its four voices do, so its throws had almost nothing to work on)
  N.ghostSend = gain(0); N.vibeDry.connect(N.ghostSend).connect(N.swSend); N.bassIn.connect(N.ghostSend);   // ghost maps: the throws also hear the vibe-chain voices and the bass
  N.swDrum = gain(0.25); N.drumVol.connect(N.swDrum).connect(N.swSend);   // v76: the drums feed the throws again (this line sat inside the comment above from v55 to v75)
  N.swRevIn = gain(0); N.swRevOut = gain(0); N.swSend.connect(N.swRevIn).connect(convolver(makeIR(2.8, false, 6161))).connect(N.swRevOut).connect(N.swIn);
  N.swDlyIn = gain(0); N.swDlyOut = gain(0); N.swDly = delay(0.3, 2); const fb = N.swDlyFb = gain(0.7), hp = filt('highpass', 350, 0.7);
  N.swSend.connect(N.swDlyIn).connect(N.swDly).connect(hp).connect(fb).connect(N.swDly); hp.connect(N.swDlyOut).connect(N.swIn);
}
// v47: what the vibe chain is asked for, after two rules (not in the legacy worlds). (1) Pitch-shifted copies (octave or
// fifth copies, or the granular delay's shifted feedback) are never taken from saturated or lossy sound: the stepped,
// clipped sound gains overtones that the shift turns into clashes (map 003). The shift stays and the saturation goes.
// v49: the lossy stage stays too, moved to after the shift (`post`): on the voices and their copies where the map has
// copies, on the granular delay's output where its feedback is shifted (there the voices themselves stay clean, since
// they feed that delay). (2) Saturation and a strong lossy stage together (map 174) are both cut back hard.
export function vibeOf(V, LU, legacy) {
  if (legacy) return { V, LU, post: 0 };
  const ly = Math.max(V.lossy, LU ? LU.lossy : 0);
  if (V.harm || V.grainfb) return { V: { ...V, sat: 0, lossy: 0 }, LU: LU && { ...LU, lossy: 0 }, post: ly };
  if (V.sat > 0 && ly > 0.5) return { V: { ...V, sat: V.sat * 0.4, lossy: V.lossy * 0.35 }, LU: LU && { ...LU, lossy: LU.lossy * 0.35 }, post: 0 };
  return { V, LU, post: 0 };
}
let cxOn = null, thinOn = null;
// Where a voice of this kind goes when its map sends it through the spectral thinning (v60), or null; and how much
// early its notes must start to land on time
export const thinIn = key => !world().legacy && N.cxT && MAP.sthin && MAP.sthin.on === key ? N.cxTIn : null;
export const thinLate = key => thinIn(key) ? 2048 / actx.sampleRate : 0;
export function applyVibe(tc = 0.25) {
  if (!audioReady || !N.vibeIn) return;
  const V0 = MAP.vibe, t = actx.currentTime, set = (prm, v) => prm.setTargetAtTime(v, t, tc), tg = new Set(V0.targets), LU0 = world().legacy ? null : MAP.lush;
  const { V, LU, post } = vibeOf(V0, LU0, world().legacy);
  // v60, spectral thinning test maps: the drums, or one tone part (an instrument, the bass or the busy synth), go through it
  { const C = world().legacy ? null : MAP.sthin, on = C && N.cxT ? C.on : null;
    set(N.dcDry.gain, on === 'drums' ? 0 : 1); set(N.dcIn.gain, on === 'drums' ? 1 : 0); set(N.bassThru.gain, on === 'bass' ? 0 : 1);
    if (N.cxT && cxOn !== on) {
      try { N.cxTOut.disconnect(); } catch (e) { /* not connected yet */ }
      if (cxOn === 'bass') try { N.bassIn.disconnect(N.cxTIn); } catch (e) { /* was not connected */ }
      if (on === 'bass') { N.bassIn.connect(N.cxTIn); N.cxTOut.connect(N.bassDry); } else if (on === 'seq') N.cxTOut.connect(N.linesBus); else if (on && N.fam[on]) N.cxTOut.connect(N.fam[on].inp);
      cxOn = on;
    }
    if (on) { const nd = on === 'drums' ? N.cxD : N.cxT; if (thinOn !== MAP.n) { nd.parameters.get('amt').setTargetAtTime(C.amt, t, 0.05); nd.parameters.get('tilt').setTargetAtTime(0, t, 0.05); } }
    for (const nd of [N.cxD, N.cxT]) if (nd && nd !== (on === 'drums' ? N.cxD : on ? N.cxT : null)) { const pa = nd.parameters.get('amt'); pa.cancelScheduledValues(t); pa.setTargetAtTime(0, t + 0.001, 0.05); }   // the one not in use idles (a wave already scheduled for the next beat is dropped)
    thinOn = on ? MAP.n : null; }
  const V2 = world().legacy ? null : MAP.vibe2;
  if (V2) vibe2();
  for (const f of FAMS) if (f !== 'drums' && f !== 'drones') {
    const two = !!V2 && V2.targets.includes(f), on = !two && (tg.has(f) || !!(LU && LU.lossy && LU.all));
    set(N.fam[f].send.gain, on ? 1 : 0); set(N.fam[f].dry.gain, on || two ? 0 : 1); if (N.v2In) set(N.fam[f].send2.gain, two ? 1 : 0);
  }
  if (N.v2In) {
    if (V2) { set(N.v2Wet.gain, V2.phaser); set(N.v2Lfo.frequency, V2.phRate); set(N.v2Depth.gain, V2.phBase * 0.6); N.v2Aps.forEach((ap, i) => set(ap.frequency, V2.phBase * (1 + i * 0.7))); }
    for (const [key, semi] of [['up', 12], ['down', -12]]) { const amt = V2 && V2.harm ? V2.harm[key] * 0.5 : 0; if (amt > 0 || N.sh['h2' + key]) set(shifter('h2' + key, semi, N.v2Tap, N.hBus).gain, amt); }
  }
  set(N.vSat.wet.gain, V.sat * 0.9); set(N.vSat.dry.gain, 1 - V.sat * 0.75);
  set(N.vPh.wet.gain, V.phaser); set(N.phLfo.frequency, V.phRate); set(N.phDepth.gain, V.phBase * 0.6); N.phAps.forEach((ap, i) => set(ap.frequency, V.phBase * (1 + i * 0.7)));
  { const ly = Math.max(V.lossy, LU ? LU.lossy : 0); set(N.vLossy.wet.gain, ly); set(N.vLossy.dry.gain, 1 - ly); }
  // v77: the lossy stage after the granular delay is never used: it rounds level to coarse steps, the grains are far
  // quieter than a step, and only their peaks came through, as crackle at the sides (first heard in 556 and 330).
  // v80: nor the one on the octave copies, for the same reason (573: 0.1 clicks a second going in, 7.6 coming out)
  for (const [st, amt] of [[N.vLossy2, V.harm && !V.grainfb ? post : 0], [N.hLossy, world().legacy && V.harm ? post : 0], [N.gLossy, 0]]) { set(st.wet.gain, amt); set(st.dry.gain, 1 - amt); }
  for (const [key, semi] of [['up', 12], ['down', -12], ['fifth', 7]]) { const amt = (V.harm ? V.harm[key] : 0) * (world().legacy ? 1 : key === 'fifth' ? 0.3 : 0.5);   /* v46: the octave copies are halved too (maps 571, 180) */   /* v44: the fifth copy is halved: it clashed in most scales (map 198) */ if (amt > 0 || N.sh['h' + key]) set(shifter('h' + key, semi, N.vibeTap, N.hBus).gain, amt); }
  // the granular delay's feedback goes through an octave shift, up or down, so repeats climb or sink
  for (const dir of [1, -1]) { const amt = V.grainfb && V.grainfb.dir === dir ? V.grainfb.amt : 0; if (amt > 0 || N.sh['g' + dir]) set(shifter('g' + dir, 12 * dir, N.granOut, N.granSend).gain, amt); }
  set(N.texSend.gain, V.texture);
  { const D = MAP.dfx || {}; const dd = Math.min((D.delay || 0) * (!world().legacy && ARR && ARR.P.ddly != null ? ARR.P.ddly : 1), 0.6), hit = !world().legacy && D.noSn; N.drumDlyAmt = hit ? dd : 0; set(N.drumDly.gain, hit ? 0 : dd); set(N.drumDlyHP.frequency, (!world().legacy && D.hp) || 20); set(N.revLP.frequency, (!world().legacy && MAP.revLp) || 18000);
    { const sh = !world().legacy && !!MAP.revShort;   // v60 (map 364): a 1.2 s room in place of the 3.2 s one, built the first time it is wanted
      if (sh && !N.revSh) { N.revSh = gain(0); N.darkRev.connect(N.revSh).connect(convolver(makeIR(1.2, false, 4343))).connect(N.revLP); }
      set(N.revLong.gain, sh ? 0 : 1); if (N.revSh) set(N.revSh.gain, sh ? 1 : 0); } set(N.drumRev.gain, 0.14 + (D.room || 0)); set(N.drumVibe.gain, drumVibeGain()); }
  { const dk = !world().legacy && MAP.dark && ARR && ARR.P.dark || 0; for (const s of [N.darkRev, N.darkDly, N.darkSmear]) s.gain.setTargetAtTime(dk, t, 1.2); }   // v77: glides over a few seconds
  if (N.bassDly) set(N.bassDly.gain, MAP.bass && MAP.bass.kind === 'acid' ? 0.12 : 0);
  { const W = world().legacy ? null : MAP.swell, list = W ? MAP.swells || [W] : [], rev = list.some(w => w.kind === 'rev'), dl = list.find(w => w.kind === 'dly'), thr = rev || !!dl, ghost = !world().legacy && !!MAP.ghost;
    if (thr) swellBus();
    if (N.swIn) { set(N.swDrum.gain, MAP.swDrum ?? 0.25); set(N.swSend.gain, thr ? 1 : 0); set(N.swRevIn.gain, rev ? 1 : 0); set(N.swDlyIn.gain, dl ? 1 : 0); if (dl) set(N.swDlyFb.gain, dl.fb); set(N.ghostSend.gain, ghost ? 1 : 0); set(N.vibeSw.gain, thr && !ghost ? 1 : 0); }
    set(N.dryTone.gain, ghost ? 0 : 1); set(N.bassDry.gain, ghost && !MAP.ghostBass ? 0 : 1); }
  if (!V.glitch) { set(N.glWet.gain, 0); set(N.glFb.gain, 0); set(N.glIn.gain, 1); set(N.vibeDry.gain, 0.7); }
}
export function applyAudio(tc = 0.25) {
  if (!audioReady || !ARR) return;
  const t = actx.currentTime, A = ARR.amt, P = ARR.P, set = (prm, v) => prm.setTargetAtTime(v, t, tc);
  const warp = !!MAP.warp, LU = world().legacy ? null : MAP.lush, dFb = Math.max(0.2 + A.delay * 0.35, warp ? 0.45 : 0, LU && LU.delay ? LU.fb : 0);   // warp maps: the delay must be there to be bent
  N._base = { delay: (0.1 + A.delay * 0.45) * ((!world().legacy && MAP.dlyAmt) || 1), reverb: P.wet * ((!world().legacy && MAP.revAmt) || 1), gran: A.granular * 0.6 * ((!world().legacy && MAP.granAmt) || 1), shim: A.shimmer * 0.45 };
  set(N.melRev.gain, P.wet);
  set(N.dlySend.gain, Math.max(0.1 + A.delay * 0.45, warp ? 0.32 : 0, LU ? LU.delay : 0) * ((!world().legacy && MAP.dlyAmt) || 1)); N.dFbBase = dFb;
  set(N.tremDepth.gain, A.tremolo * 0.6); set(N.trem.gain, 1 - A.tremolo * 0.3);
  const V = MAP.vibe;   // tape (vibe): wow and flutter even where the map's own effects have none
  set(N.vibDepth.gain, A.vibrato * 0.00016); { const tp = Math.max(V.tape, LU ? LU.tape : 0); set(N.wowDepth.gain, Math.max(A.wow * 0.0011, tp * 0.0008)); set(N.flutDepth.gain, Math.max(A.wow * 0.00004, tp * 0.00007)); }
  set(N.granSend.gain, Math.max(A.granular * 0.6, V.grainfb ? 0.3 : 0, LU ? LU.gran * 0.6 : 0) * ((!world().legacy && MAP.granAmt) || 1)); set(N.shimSend.gain, A.shimmer * 0.45); set(N.smearSend.gain, A.smear * 0.55 * ((!world().legacy && MAP.smearAmt) || 1));
  set(N.thinWet.gain, A.thin * 2.2); set(N.thinDry.gain, 1 - A.thin * 0.65);
  set(N.drumFilt.frequency, MAP.dr.busLP); set(N.drumTrim.gain, kitTrim());
  N.drumShape.curve = driveCurve(MAP.dr.drive);
  for (const key in N.mods) {
    const m = ARR.mods.find(x => x.target === key);
    let depth = m ? m.depth * MODT[key].scale : 0;
    if (key === 'delay.fb') depth = Math.max(0, Math.min(depth, 0.86 - Math.min(dFb * 1.45, 0.8)));
    set(N.mods[key].g.gain, depth);
  }
  applyVibe(tc); applyMidiMute();
  applyTempoParams(tc); applyTone(tc === 0.25 ? undefined : tc); applySpace(); applyVolumes();
  syncDrones(tc); retuneThin(t);
}
export function retuneThin(t) {
  const ms = [0, 2, 4].map(d => scaleMidi(d, 60));
  N.bps.forEach((b, i) => b.frequency.setTargetAtTime(mtof(ms[i % 3] + (i >= 3 ? 12 : 0)), t, 0.05));
}

// v64: playing on when the page is in the background (Preferences, off by default). A phone stops a page's Web Audio
// when another app comes forward, but lets an <audio> element go on, so the mix is sent to one. Called from a touch
// (the switch, or the first touch that starts the sound). Not possible to check here on a real phone.
let bgEl = null, bgDest = null;
export function applyBg() {
  if (!actx || !N.out || typeof actx.createMediaStreamDestination !== 'function') return;
  const on = !!prefs.bg;
  try { if (navigator.audioSession) navigator.audioSession.type = on ? 'playback' : 'auto'; } catch (e) {}
  if (on === !!bgEl) { if (bgEl) bgEl.play().catch(() => {}); return; }
  try {
    if (on) {
      bgDest = actx.createMediaStreamDestination();
      bgEl = new Audio(); bgEl.srcObject = bgDest.stream; bgEl.setAttribute('playsinline', '');
      N.out.connect(bgDest); N.out.disconnect(actx.destination);
      bgEl.play().catch(() => { N.out.connect(actx.destination); });   // refused: back to the ordinary output
      if (navigator.mediaSession && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Drawbar' });
    } else {
      N.out.connect(actx.destination); N.out.disconnect(bgDest);
      bgEl.pause(); bgEl.srcObject = null; bgEl = null; bgDest = null;
    }
  } catch (e) { try { N.out.connect(actx.destination); } catch (e2) {} bgEl = null; bgDest = null; }
}
