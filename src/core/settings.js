// Settings, undo and randomize
// Re-read the drawing: hidden strokes, the arrangement, and the sound settings that follow from it
import { COPIES, TURNS } from '../canvas/index.js';
import { endPreview, preview } from './clips.js';
import { $ } from './dom.js';
import { clamp, ease } from './math.js';
import { SET_KEYS, checkpoint, dissolving, lost, mix, modBase, prefs, redoStack, savePrefs, score, seeId, snap, ui, undoStack } from './state.js';
import { prepare } from './stroke.js';
import { sessionNow, setBpm } from './transport.js';
import { mapInput, syncChip, syncUI } from './ui.js';
import { appendStroke, trimLater, checkHiddenSoon, ensureCanvases, fb, markGroupsDirty, refreshHidden, releaseCanvases, syncDraw } from '../render/compose.js';
import { ARR, dropDrumTones, rearrange, setLiveStroke } from '../sound/arranger.js';
import { applyAudio, applyTempoParams } from '../sound/graph.js';
import { MAP, applyKeyScale, scalePool, tempoPool, useMap } from '../sound/maps.js';
import { SCALE_DEFS } from '../sound/vocab.js';
import { releaseNotes } from '../sound/instruments.js';
import { midiRelease } from '../sound/midi.js';
import { MATS, matIndex } from '../styles/index.js';
import { dyeGone } from '../render/dye.js';
import { canDissolve, disGone, dropDissolve } from '../render/dissolve.js';
import { TOOL } from './tools.js';
import { WORLD, world } from '../worlds/index.js';
import { layout } from './layout.js';
import { pickAt } from './colorfield.js';

// The hidden-stroke test starts on the next frame and runs a few ms per frame (lazy: a moment later, used while erasing)
export function rebuild(tc, lazy) { if (fb.width > 8) { ensureCanvases(); if (syncDraw) refreshHidden(); else checkHiddenSoon(lazy ? 250 : 0); } rearrange(); markGroupsDirty(); applyAudio(tc); }
// A stroke was just added on top: draw only that stroke, re-arrange the music, and test for hidden strokes a moment later
// Each style holds only so many strokes (limits.strokes, set where its redraw starts to drag): past that, the oldest
// goes as the new one arrives. It goes from the music too. Undo brings it back.
export function strokeAdded(s) {
  ensureCanvases(); appendStroke(s);
  const cap = world().limits.strokes;
  // v58: the oldest stroke leaves the music at once but the picture a moment after the hand rests (trimLater). Redrawing
  // everything for each new stroke past the limit left the picture seconds behind on a slow device (Tubes: 24 soft strokes).
  if (cap && score.strokes.length > cap) { score.strokes.splice(0, score.strokes.length - cap); trimLater(); }
  checkHiddenSoon(); rearrange(); applyAudio();
}
// Sound while drawing (v38): the mark in progress joins the music a few times a second as it grows, so you hear what
// a line is doing before you lift. Its notes shift as the line changes; the finished stroke takes over on lifting.
export function liveSound(s) { setLiveStroke(s); rearrange(); applyAudio(0.08); }
// The hidden-stroke test found a change: hidden strokes are silent, so re-arrange
// v65 (Water): dye that has wholly dissolved leaves the drawing, and so the music. Called with the scheduler's tick,
// so it also happens while the page is in the background.
export function dyeStep() {
  const dis = dissolving();
  if ((!world().render.dye && !dis) || !score.strokes.length) return;
  // v68: with Dissolve on, any still mark leaves the same way
  const S = sessionNow(), gone = s => MATS[s.color].dye ? dyeGone(s, S) : dis && TOOL[s.tool].kind === 'static' && !MATS[s.color].under && disGone(s, S);
  const left = score.strokes.filter(s => !gone(s));
  if (left.length === score.strokes.length) return;
  for (const s of score.strokes) if (!left.includes(s)) { dropDissolve(s); if (!MATS[s.color].dye) lost.list.push(s); }
  score.strokes = left; rearrange(); markGroupsDirty(); applyAudio(); syncUI();
}
export function hiddenChanged() { rearrange(); applyAudio(); }
// v63: a change of map is a note-off for every note playing (the built-in sound and MIDI): they fade at once and
// nothing is held into the next map
const letGo = () => { releaseNotes(); midiRelease(); };
export function applySettings(st, tc) {
  if (st.map !== score.map || MAP.id !== st.map) { score.map = st.map; useMap(st.map); letGo(); }
  for (const k of SET_KEYS) if (k !== 'map' && k !== 'tempo' && k !== 'mods' && st[k] !== undefined) score[k] = st[k];
  // Modulators come as a copy (undo and clips must not share them); the settings above are the knobs' own values
  if (st.lrate === undefined) score.lrate = 100; if (st.krot === undefined) score.krot = true; if (st.trot === undefined) score.trot = false; if (st.tslide === undefined) score.tslide = true; if (score.mode !== 'free' || !canDissolve(world())) score.dissolve = false; else score.dissolve = !!score.dissolve; if (score.trot && score.tslide !== false) score.trot = false;   // pieces from before the Rate knob run at full speed
  if (st.mods !== undefined) score.mods = JSON.parse(JSON.stringify(st.mods || {}));
  for (const k in modBase) delete modBase[k];
  // Clips from before Lattice and Tessellation became Tiles
  if (score.mode === 'lattice') { score.mode = 'tiles'; score.turns = score.mirror ? 1 : 0; }
  else if (score.mode === 'tess') { score.mode = 'tiles'; score.turns = 4; }
  score.copies = clamp(score.copies | 0, 0, COPIES.length - 1); score.fscale = clamp(+score.fscale || 50, 0, 100);
  score.tiles = clamp(score.tiles | 0 || 3, 2, 6); score.turns = clamp(score.turns | 0, 0, TURNS.length - 1);
  applyKeyScale();
  setTempo(st.tempo, true);
  rebuild(tc);
  syncUI();
}
export function restore(o) {
  score.strokes = o.strokes.map(x => { const s = { ...x, pts: x.pts.map(p => p.slice()) }; prepare(s); return s; });
  for (const s of score.strokes) seeId(s.id);
  applySettings({ ...o.set, mods: o.set.mods || {} });
}
export let anim = null;
export function randomize() {
  if (anim) return;
  checkpoint();
  const r = Math.random, w = world(), L = w.limits;
  let map = Math.floor(r() * 1000);
  if (map === score.map) map = (map + 1 + Math.floor(r() * 998)) % 1000;
  if (prefs.rMap === false) map = score.map;
  const target = {
    map, timing: score.timing,
    tempo: prefs.rTempo ? (a => a[Math.floor(r() * a.length)])(tempoPool(map, score.tempo)) : score.tempo,   /* v72: acid maps lean fast (tempoPool in maps.js) */   // 62 to 149, always more than 10 away from the tempo now
    key: prefs.rKey !== false ? Math.floor(r() * 12) : score.key, scale: prefs.rScale !== false ? (a => a[Math.floor(r() * a.length)])(scalePool(map))   /* v58: the map has a say (scalePool in maps.js) */ : score.scale,
    mode: prefs.rMode ? w.modes[Math.floor(r() * w.modes.length)] : score.mode,
    copies: prefs.rFolds ? Math.floor(Math.pow(r(), 1.6) * (L.copies + 1)) : score.copies,
    spiral: prefs.rFolds ? (r() < 0.5 ? 0 : Math.round(r() * 100) / 100) : score.spiral,
    tiles: prefs.rFolds ? 2 + Math.floor(r() * (L.tiles - 1)) : score.tiles,
    turns: prefs.rFolds ? Math.floor(r() * (L.turns + 1)) : score.turns,
    mirror: prefs.rFolds ? r() < 0.6 : score.mirror,
    frot: prefs.rFolds ? r() < 0.4 && L.rotate : score.frot, fmirror: prefs.rFolds ? r() < 0.35 : score.fmirror,
  };
  const d = $('dice'); d.classList.remove('roll'); void d.offsetWidth; d.classList.add('roll');
  // The pattern itself changes straight away; the sound glides into the new map
  Object.assign(score, { mode: target.mode, copies: target.copies, spiral: target.spiral, tiles: target.tiles, turns: target.turns, mirror: target.mirror, frot: target.frot, fmirror: target.fmirror });
  for (const k in modBase) modBase[k] = score[k];   // a modulated knob's own value is what was randomized
  if (prefs.glide <= 0) { applySettings(target); return; }
  rebuild(); syncUI();
  anim = { t0: performance.now(), dur: prefs.glide, fromMap: score.map, fromTempo: score.tempo, target, swapped: false };
  mapInput.classList.add('flip');
}
export function stepRandomize(now) {
  const a = anim, p = clamp((now - a.t0) / a.dur, 0, 1), e = ease(p);
  // Count through the numbers like a flip clock, and glide the tempo
  mapInput.value = String(Math.round(a.fromMap + (a.target.map - a.fromMap) * e)).padStart(3, '0'); syncChip();
  setTempo(a.fromTempo + (a.target.tempo - a.fromTempo) * e, true);
  if (!a.swapped && p >= 0.5) {
    a.swapped = true;
    score.map = a.target.map; useMap(a.target.map); letGo();
    score.key = a.target.key; score.scale = a.target.scale;
    applyKeyScale();
    rebuild(Math.max(0.05, a.dur / 4000));
    syncUI();
  }
  if (p >= 1) { anim = null; mapInput.classList.remove('flip'); mapInput.value = String(score.map).padStart(3, '0'); rebuild(); syncUI(); }
}
export function setMap(n) {
  n = clamp(n | 0, 0, 999);
  if (n === score.map) { mapInput.value = String(n).padStart(3, '0'); return; }
  checkpoint();
  applySettings({ ...snap().set, map: n });
}
export function setTempo(v, silent) {
  v = clamp(Math.round(v), 40, 180);
  $('bpmVal').textContent = v; $('bpm').setAttribute('aria-valuenow', v); syncChip();
  if (v === score.tempo) return;
  score.tempo = v; setBpm(v);
  if (ARR) applyTempoParams(silent ? 0.1 : 0.25);
}
// Tabs: each world keeps its own drawing, sound knobs, undo history, tool and material while you are away from it.
// A world you have not visited yet starts empty, from its own pattern settings, keeping the current map, key, tempo and timing.
const worldStash = {};
// v84: a brush and a colour picked by chance, for the first visit to each style since the app was opened (the dice's
// kind of randomness). Never an effect brush: those only do something once there is a picture under them.
export function pickHand(w) {
  const ok = w.matIdx.filter(i => !MATS[i].under);
  if (ok.length) ui.color = ok[Math.floor(Math.random() * ok.length)];
  if (w.colors) { ui.tint = pickAt(Math.random(), 0.3 + 0.3 * Math.random()); ui.tint2 = pickAt(Math.random(), 0.3 + 0.3 * Math.random()); }
}
export function switchWorld(id) {
  if (id === score.world || !WORLD[id] || anim) return;
  if (preview) endPreview();
  dropDrumTones(); releaseCanvases();   // a tab you are not looking at keeps only its drawing as plain data: no layers, no sound
  worldStash[score.world] = { snap: snap(), mix: { ...mix }, undo: undoStack.splice(0), redo: redoStack.splice(0), tool: ui.tool, color: ui.color, tint: ui.tint, tint2: ui.tint2, lost: lost.list };
  lost.list = (worldStash[id] && worldStash[id].lost) || [];
  const w = WORLD[id], st = worldStash[id];
  if (st) {
    undoStack.push(...st.undo); redoStack.push(...st.redo);
    ui.tool = st.tool; ui.color = st.color; ui.tint = st.tint; ui.tint2 = st.tint2 || ui.tint2; Object.assign(mix, st.mix);
    // v42: the song belongs to the app, not to a style: map, tempo, loop timing, key and scale come along
    restore({ ...st.snap, set: { ...st.snap.set, map: score.map, tempo: score.tempo, timing: score.timing, key: score.key, scale: score.scale } });
  } else {
    const { tool, color, ...set } = w.start;
    ui.tool = tool; ui.color = matIndex(color); if (w.colors) ui.tint = w.colors[0];   // each style keeps its own colour in hand
    if (!w.legacy && !w.cut) pickHand(w);
    restore({ set: { ...snap().set, ...set, world: id }, strokes: [] });
  }
  prefs.world = id; savePrefs();
  layout();   // the Pixel world draws at its own resolution
}
