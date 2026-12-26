// State: score (everything saved with a piece), mix (the four macro knobs), ui, prefs, undo/redo
export const score = { mode: 'kaleido', copies: 4, spiral: 0, tiles: 3, turns: 1, mirror: true, fscale: 50, frot: false, krot: true, trot: false, tslide: true, fmirror: false, timing: 'clocked', inst: 'both', world: 'classic', pixel: false, fx: 'smear', lrate: 100, map: 417, tempo: 92, key: 2, scale: 2, mods: {}, strokes: [] };
export const MIX_DEF = { density: 1, prob: 1, space: 0.5, tone: 0.7 };
export const mix = { ...MIX_DEF };
// Modulation (core/mod.js). live: the sound knobs as they are right now (the knob's own value, moved by its modulator);
// the sound engine reads these. modBase: the knob's own value for a modulated pattern knob, while score holds where the
// modulator has put it. gv / sv read and write a setting's own value either way.
export const live = { ...MIX_DEF };
export const modBase = {};
export const gv = k => k in modBase ? modBase[k] : score[k];
export const sv = (k, v) => { if (k in modBase) modBase[k] = v; else score[k] = v; };
export const ui = { tool: 'glow', color: 1, brushV: 70.6, eraseV: 45, tint: '#ee3b3f', tint2: '#4d74e6', two: false, opts: {}, tab: 'draw', modKey: 'density', mute: {}, solo: {} };   // opts: brush options in hand, per kind of brush (brushopts.js)
export const prefs = { rMap: true, rKey: true, rScale: true, rTempo: true, rMode: false, rFolds: true, glide: 1200, shape: 'circle', volTones: 80, volDrums: 80, world: 'paint', smooth: false, light: false, midi: false, midiPort: '', midiMute: false, midiClock: false, half: false, disBars: 4 };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('visual-score-prefs') || '{}')); } catch (e) {}
// Line smoothing is off by default since v34 (once, for everyone; it can be turned back on in Preferences)
if (!prefs.smooth34) { prefs.smooth34 = true; prefs.smooth = false; }
if (!prefs.dis89) { prefs.dis89 = true; prefs.disBars = 4; }   // v89: Dissolve's default is 4 bars (once, for everyone)
// v77: Synths / Drums / Both belongs to the app, not to a piece: kept in the preferences, untouched by undo, clips and styles
if (['tones', 'both', 'drums'].includes(prefs.inst)) score.inst = prefs.inst;
export const savePrefs = () => { try { localStorage.setItem('visual-score-prefs', JSON.stringify(prefs)); } catch (e) {} };
let nextId = 1;
export const takeId = () => nextId++;
export const seeId = id => { nextId = Math.max(nextId, id + 1); };
export const undoStack = [], redoStack = [];
export const SET_KEYS = ['map', 'key', 'scale', 'tempo', 'mode', 'copies', 'spiral', 'tiles', 'turns', 'mirror', 'fscale', 'frot', 'krot', 'trot', 'tslide', 'dissolve', 'fmirror', 'timing', 'world', 'pixel', 'fx', 'lrate', 'mods'];
export const snap = () => ({
  set: Object.fromEntries(SET_KEYS.map(k => [k, k === 'mods' ? JSON.parse(JSON.stringify(score.mods || {})) : gv(k)])),
  strokes: score.strokes.map(s => ({ id: s.id, tool: s.tool, color: s.color, size: s.size, fx: s.fx, tint: s.tint, tint2: s.tint2, head: s.head, pt: s.pt, seed: s.seed, L0: s.L0, Lt: s.Lt, pts: s.pts.map(p => p.slice()), start: s.start, startBeat: s.startBeat })),
});
export function checkpoint() { undoStack.push(snap()); redoStack.length = 0; if (undoStack.length > 120) undoStack.shift(); }

// Loop rate (Glitch, v39): score.lrate runs 100 (as drawn) down to 1 (slowest). How many times longer a loop's trip
// takes: with clocked timing it moves in musical steps (1.5, 2, 3, 4, 6, 8 times), so slowed loops still lock to the
// beat and to each other; with hand timing it slides smoothly from 1 to 8.
// v60: the Rate knob is gone; everything runs as drawn (a piece saved with a slower rate now plays at full speed).
export const loopSlow = () => 1;
// Rate also slows everything else that moves in Glitch (tumbling, character churn, smear, jitter, the effect brushes):
// their clock runs at this share of real time, from 1 down to 1/8
export const rateSpeed = () => 1;

// v64: is the picture turning? Each pattern keeps its own answer (the kaleidoscope turns unless told not to).
export const ROTK = { free: 'frot', kaleido: 'krot', tiles: 'trot' };
export const dissolving = () => !!score.dissolve && score.mode === 'free';   // v68
// v69: marks that dissolved away and left the drawing, kept (not saved) so switching Dissolve off can put them back
export const lost = { list: [] };
export const rotOn = () => score.mode === 'kaleido' ? score.krot !== false : !!score[ROTK[score.mode]];
