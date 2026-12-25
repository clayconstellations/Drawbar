// Controls: wiring for all buttons, preferences, full screen, and syncUI()
import { MODES, mirrored } from '../canvas/index.js';
import { endPreview, keepClip, page, preview, showPage } from './clips.js';
import { $ } from './dom.js';
import { openExport } from './export.js';
import { P1, P2, mixKnobs, pk1, pk2, pk3, pk4, pm, ptKnob, tubeKnobs } from './knobs.js';
import { OPTS, optKind, optsFor } from './brushopts.js';
import { isVisual, layout } from './layout.js';
import { anim, randomize, rebuild, restore, setMap, setTempo } from './settings.js';
import { drawSizeBar } from './sizebar.js';
import { canDissolve, dropDissolve } from '../render/dissolve.js';
import { ROTK, checkpoint, dissolving, lost, prefs, redoStack, rotOn, savePrefs, score, snap, ui, undoStack } from './state.js';
import { TOOL, TOOLS } from './tools.js';
import { MAP, applyKeyScale } from '../sound/maps.js';
import { audioReady, paused, playing, setPaused, setWantPlay, startAudio, wantPlay } from './transport.js';
import { MATS, PALETTE } from '../styles/index.js';
import { accent } from '../worlds/index.js';
import { switchWorld } from './settings.js';
import { applyBg, applyVolumes } from '../sound/graph.js';
import { TABS, WORLDS, world } from '../worlds/index.js';
import { colorField } from './colorfield.js';
import { syncMod } from './modui.js';
import { closeMenu, pickFrom, place, syncPicks } from './menu.js';
import { applyMidiMute, midi, midiEnable, midiPanic, midiPort } from '../sound/midi.js';

export const mapInput = $('mapInput');
// The chip in the top bar: map number and tempo, always in view. Tapping it opens the song sheet (map and dice,
// tempo, loop timing, key, scale): things decided early and revisited now and then.
export const syncChip = () => { $('chipMap').textContent = mapInput.value || String(score.map).padStart(3, '0'); $('chipBpm').textContent = score.tempo; };
export const openSong = open => { closeMenu(); $('songSheet').hidden = !open; if (open) { $('songSheet').style.right = 'auto'; place($('songSheet'), $('songBtn')); }   /* under its chip, wherever the chip is (v46) */ $('songBtn').setAttribute('aria-expanded', String(open)); };
// Draw / Play (a phone shows one at a time; a wide screen shows both and ignores this)
export function setTab(tab) { ui.tab = tab; const a = $('app'); a.classList.toggle('tab-play', tab === 'play'); a.classList.toggle('tab-draw', tab !== 'play'); for (const b of $('tabSeg').children) b.setAttribute('aria-pressed', String(b.dataset.v === tab)); requestAnimationFrame(layout); }
// A wide screen shows both panes, either side of the drawing (the CSS reads the .wide class)
const wideMq = window.matchMedia('(min-width:700px) and (min-aspect-ratio:5/4)');
export function placeKnobs() { $('app').classList.toggle('wide', wideMq.matches); }
let lastTool = 'glow', wasOn = false, field = null, field2 = null;
export const change = fn => { checkpoint(); fn(); rebuild(); syncUI(); };
// Preferences
export const settings = $('settings');
// Preferences fill the screen below the top row of buttons (v46); the row itself stays in reach
export function fitSettings() {
  const r = document.querySelector('.bar1').getBoundingClientRect(), T = Math.round(r.bottom + 6), X = Math.round(r.right + 8);
  settings.style.paddingTop = T + 14 + 'px';
  settings.style.clipPath = X >= innerWidth - 24 ? `inset(${T}px 0 0 0)` : `polygon(0 ${T}px, ${X}px ${T}px, ${X}px 0, 100% 0, 100% 100%, 0 100%)`;
}
export const openSettings = open => { if (open) fitSettings(); closeMenu(); settings.hidden = !open; for (const b of document.querySelectorAll('.cogbtn')) b.setAttribute('aria-expanded', String(open)); };
export const applyLight = () => document.documentElement.classList.remove('light');   // light mode is no longer offered (v46)
// v49: the look of the controls. 'soft' = moulded (raised keys and inset wells shaped by a light edge and a dark edge,
// what is on glows); 'flat' = the look up to v48. Only colours, shadows and the typeface differ, never a size.
export function applyLook() { document.documentElement.classList.toggle('neu', prefs.look !== 'flat'); for (const b of $('lookSeg').children) b.setAttribute('aria-pressed', String(b.dataset.v === (prefs.look === 'flat' ? 'flat' : 'soft'))); }
// v85: the colour behind the controls. It works in both looks; the drawing keeps its own dark canvas. The app.css block
// 'Backgrounds' holds the colours; pale ones also need dark text and a darker accent (paleBg, read by accent())
const BGS = [['soft', 'Navy', '#1c1f31'], ['chrome', 'Chrome', 'linear-gradient(160deg, #f6f8fa, #aab1bc 48%, #e6e9ee 56%, #9aa2ae)'], ['indigo', 'Indigo', '#2c2a6b'], ['eggshell', 'Eggshell', '#efe8d8'], ['pink', 'Pink', '#ffa3cf']];   // (v88: Black is gone; a saved 'black' falls back to Navy. Pink is Wonky's)
export function applyBack() {
  const v = BGS.some(b => b[0] === prefs.back) ? prefs.back : 'soft', el = document.documentElement;
  el.dataset.back = v; el.classList.toggle('pale', ['chrome', 'eggshell', 'pink'].includes(v)); el.style.setProperty('--ink', accent());
  for (const b of $('bgRow').children) b.setAttribute('aria-pressed', String(b.dataset.v === v));
}
export const showGlide = () => { $('prGlide').value = prefs.glide; $('prGlideOut').textContent = (prefs.glide / 1000).toFixed(1) + ' s'; };
export function applyView() {
  for (const b of $('shapeSeg').children) b.setAttribute('aria-pressed', String(b.dataset.v === prefs.shape));
  requestAnimationFrame(layout);
}
// Visual only: full screen, nothing else. Any tap comes back
export function setVisual(on) {
  if (on === isVisual()) return;
  if (on && page === 'clips') showPage('canvas');
  openSettings(false);
  $('app').classList.toggle('visual', on);
  if (on) { const el = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); }
  else if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  requestAnimationFrame(layout);
}
export function openStyles(open) {
  const list = $('worldTabs');
  list.hidden = !open; $('styleBtn').setAttribute('aria-expanded', String(open));
  if (open) place(list, $('styleBtn'));   // under its button (v46)
}
// v58: the track level knobs: only the tracks this map has
export function syncTracks() {
  const lg = !!world().legacy, has = { drums: true, lead: !lg, bass: !lg && !!(MAP.bass || MAP.bass2), seq: !lg && !!MAP.seq, chord: !lg && !!MAP.chords, swell: !lg && !!(MAP.swell || MAP.swells) };
  let ch = false;
  for (const k in has) {
    $('trkW-' + k).hidden = !has[k];
    if (!has[k] && (ui.mute[k] || ui.solo[k])) { ui.mute[k] = ui.solo[k] = false; ch = true; }   // a solo on a track this map lacks would silence everything
    $('trkW-' + k).querySelector('[data-m]').setAttribute('aria-pressed', String(!!ui.mute[k])); $('trkW-' + k).querySelector('[data-s]').setAttribute('aria-pressed', String(!!ui.solo[k]));
    $('trkW-' + k).querySelector('.ms').hidden = lg;
  }
  if (ch) applyVolumes();
}
export function syncSound() {
  const on = (playing || (!audioReady && wantPlay)) && !paused;
  $('playBtn').classList.toggle('paused', !on);
  $('playBtn').setAttribute('aria-label', on ? 'Stop' : 'Play');
  if (!on && midi.on && wasOn) midiPanic();   // stopping: silence anything held over MIDI
  wasOn = on;
}
export function syncUI() {
  const m = score.mode, free = m === 'free', w = world(), L = w.limits;
  // Only what this world offers is shown
  if (!w.tools.includes(ui.tool)) ui.tool = w.tools[0];
  if (!w.matIdx.includes(ui.color)) ui.color = w.matIdx[0];
  for (const x of WORLDS) { const b = $('world-' + x.id); b.setAttribute('aria-selected', String(x === w)); b.tabIndex = x === w ? 0 : -1; b.hidden = !!(x.legacy || x.cut) && x !== w; }
  $('fxGroup').hidden = !(w.options && w.options.fx);
  // Effect brushes work on what is beneath them: greyed out until a regular brush has drawn something
  const noBase = !score.strokes.some(s => !MATS[s.color].under);
  if (noBase && MATS[ui.color].under) ui.color = w.matIdx.find(i => !MATS[i].under);
  for (const i of w.matIdx) if (MATS[i].under) $('sw-' + i).disabled = noBase;
  // Brush options: the shape choices and Variety knob of the brush in hand
  { const kind = ui.tool === 'erase' || MATS[ui.color].under ? null : optKind(MATS[ui.color]), O = kind && OPTS[kind], o = optsFor(kind), seg = $('ptShape');
    // In a style with brush options (Glitch) the row keeps its place even when the brush in hand has none,
    // so the brushes above it never move
    $('optGroup').hidden = false; $('optGroup').classList.toggle('empty', !kind);
    if (kind) {
      if (seg.dataset.kind !== kind) { seg.dataset.kind = kind; seg.innerHTML = (O.shapes || []).map(([v, name, svg]) => `<button data-v="${v}" aria-label="${name}" title="${name}">${svg}</button>`).join(''); seg.hidden = !O.shapes; $('ptVaryL').textContent = O.vary; $('ptVary').setAttribute('aria-label', O.vary); $('optTitle').textContent = O.title; }
      $('ptKnobs').hidden = kind !== 'tube'; $('dyeKnobs').hidden = kind !== 'dye'; $('ptVaryW').hidden = true;   /* v60: Variety, Churn and Roughness are no longer offered: they stay at their defaults */ if (O.knobs) seg.hidden = true;
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.v === o.shape));
      if (O.knobs) tubeKnobs.forEach(k => k.draw());
    } }
  $('keySel').value = score.key; $('scaleSel').value = score.scale; syncPicks();
  for (const b of $('fxSeg').children) b.setAttribute('aria-pressed', String(b.dataset.v === score.fx));
  $('styleName').textContent = w.name; $('styleName').dataset.long = [...TABS, w].map(x => x.name).reduce((a, b) => b.length > a.length ? b : a, '');   // v62: the key is as wide as the longest style name
  for (const md of MODES) $('mode-' + md.id).hidden = !w.modes.includes(md.id);
  $('disBtn').classList.toggle('gone', !canDissolve(w) || score.mode !== 'free');   // v69: only on the plain canvas
  for (const t of TOOLS) $('tool-' + t.id).hidden = !w.tools.includes(t.id);
  $('tools').classList.toggle('many', w.tools.filter(x => x !== 'erase').length > 4);
  $('matGroup').classList.toggle('off', w.matIdx.length < 2 && !MATS[w.matIdx[0]].tube);   // (Tube: the one swatch shows what the knobs give)
  $('matGroup').classList.toggle('plainkeys', w.id === 'glitch');
  $('matGroup').classList.toggle('solo', !!MATS[w.matIdx[0]].tube);   // one brush: nothing to pick (the row keeps its place)
  // v63: outside Glitch the two brush rows have room to spare, so what is the style's own is larger there: the brushes
  // (one box over both rows), or Paste's three knobs under a thin tube. The rows keep their heights: nothing else moves.
  { const plain = w.matIdx.length > 1 && !w.matIdx.some(i => MATS[i].under || (optKind(MATS[i]) && !MATS[i].tube)) && !(w.options && w.options.gridMats);
    $('brushBox').classList.toggle('roomy', plain); $('brushBox').classList.toggle('tube', !!(MATS[w.matIdx[0]].tube || MATS[w.matIdx[0]].dye)); $('swatches').style.setProperty('--n', w.matIdx.length); }
  // Effect brushes (they work on what is beneath them) are square, after a divider
  { const first = w.matIdx.find(i => MATS[i].under); MATS.forEach((M, i) => { const b = $('sw-' + i); b.hidden = !w.matIdx.includes(i); b.style.order = w.matIdx.indexOf(i); b.classList.toggle('fxfirst', i === first); b.classList.toggle('strokesw', !!M.hair || !!M.inky || M.name === 'Brush ink'); }); }
  $('pixBtn').hidden = !(w.options && w.options.pixel); $('pixBtn').setAttribute('aria-pressed', String(!!score.pixel));
  $('pk2w').hidden = free;
  for (const md of MODES) $('mode-' + md.id).setAttribute('aria-pressed', String(m === md.id && !(m === 'free' && score.dissolve)));
  $('disBtn').setAttribute('aria-pressed', String(dissolving()));
  for (const v of ['tones', 'both', 'drums']) $('inst-' + v).setAttribute('aria-pressed', String(score.inst === v));
  $('timeC').setAttribute('aria-pressed', String(score.timing === 'clocked'));
  $('timeH').setAttribute('aria-pressed', String(score.timing === 'hand'));
  $('pk2').hidden = free;
  // v85: motion in the manner of the pattern keys: each key is one thing, lit while it is on; neither lit is a still picture.
  // Slide only means something in tiles and Dissolve only on the plain canvas, so they share a place.
  { const tl = m === 'tiles'; $('slideBtn').hidden = !tl; $('disBtn').hidden = tl;
    $('slideBtn').setAttribute('aria-pressed', String(tl && !score.trot && score.tslide !== false));
    $('turnBtn').setAttribute('aria-pressed', String(tl ? !!score.trot : rotOn())); $('turnBtn').classList.toggle('gone', free && !L.rotate); }
  $('pk1l').textContent = P1[pm()][3]; $('pk1').setAttribute('aria-label', P1[pm()][3]);
  $('pk2l').textContent = P2[pm()][3]; $('pk2').setAttribute('aria-label', P2[pm()][3]);
  $('mirrorBtn').setAttribute('aria-pressed', String(mirrored()));
  for (const t of TOOLS) $('tool-' + t.id).setAttribute('aria-pressed', String(ui.tool === t.id));
  $('toolLbl').textContent = ui.tool === 'erase' ? 'Eraser' : TOOL[ui.tool].name;   // v49: the tool in hand, named under the row
  // Colour picker (tabs with a palette): rebuilt when the tab changes; brush swatches are shown in the colour picked
  const cg = $('colors');
  $('colorGroup').classList.toggle('off', !w.colors);
  $('colorGroup').classList.toggle('dim', ui.tool !== 'erase' && !!(MATS[ui.color].under || MATS[ui.color].noTint));   // effect brushes have no colour of their own
  $('fxSwatches').hidden = !w.matIdx.some(i => MATS[i].under);
  // A style whose brushes are plain colours (Geometric) shows them in the same 3 x 3 grid as the colour picker
  $('swatches').classList.toggle('grid9', !!(w.options && w.options.gridMats));
  let two = false;
  $('twoBtn').hidden = !w.two; $('colorGroup').classList.toggle('hastwo', !!w.two);
  if (w.colors) {
    if (!/^#[0-9a-f]{6}$/i.test(ui.tint || '')) ui.tint = w.colors[0];   // v48: any colour may be in hand, not only the style's nine
    // v49: one rectangle of every colour, in the row itself (the nine set colours and the pop-up wheel are gone)
    if (!field) field = colorField(cg, c => { ui.tint = c; if (ui.tool === 'erase') ui.tool = world().tools[0]; syncUI(); });
    field.set(ui.tint);
    // v85: with two colours the rectangle becomes two of half the width. v86: two colours is a key of its own beside the
    // rectangle (Paint: w.two), for whichever brush is in hand: the stroke runs from the first colour to the second
    two = ui.tool !== 'erase' && (!!MATS[ui.color].two || (!!w.two && ui.two && !!MATS[ui.color].grad)); if (!/^#[0-9a-f]{6}$/i.test(ui.tint2 || '')) ui.tint2 = '#4d74e6';
    if (!field2) field2 = colorField($('colors2'), c => { ui.tint2 = c; syncUI(); }, 'Second color');
    $('colors2').hidden = !two; $('colorGroup').classList.toggle('two', two); field2.set(ui.tint2); cg.setAttribute('aria-label', two ? 'First color' : 'Color');
    { const tb = $('twoBtn'); tb.setAttribute('aria-pressed', String(!!ui.two)); tb.style.setProperty('--c1', ui.tint); tb.style.setProperty('--c2', ui.tint2); }
  }
  // Brushes show in the tab's own order (w.mats), whatever their place in MATS
  // (v80: with the eraser in hand none of them shows as chosen)
  const inHand = i => ui.tool !== 'erase' && ui.color === i;
  MATS.forEach((M, i) => { const b = $('sw-' + i); b.setAttribute('aria-pressed', String(inHand(i))); if (!b.hidden) { b.style.order = w.matIdx.indexOf(i); b.style.setProperty('--c', w.colors && M.swatchFor ? M.swatchFor(w.id === 'glitch' && !inHand(i) ? '#8c91a8' /* v73: a Glitch brush not in hand is a plain grey key, like a tool not in hand */ : M.under ? '#aeb6d6' : ui.tint, M.tube ? optsFor('tube') : undefined, M.two ? ui.tint2 : two && M.grad ? ui.tint2 : undefined) : M.swatch); if (M.barFor) b.style.setProperty('--bar', M.barFor(ui.tint, optsFor('tube'))); b.title = M.label && w.colors ? M.label : M.name; b.setAttribute('aria-label', b.title); } });
  // The accent follows the colour in hand, unless that is too dark to see on the dark panel
  document.documentElement.style.setProperty('--ink', accent());
  if (!anim) mapInput.value = String(score.map).padStart(3, '0');
  $('bpmVal').textContent = score.tempo; syncChip();
  $('undoBtn').disabled = !undoStack.length;
  $('redoBtn').disabled = !redoStack.length;
  $('clearBtn').disabled = !score.strokes.length;
  // Size keeps its corner (bottom left) in every pattern (v39: in the plain canvas it used to sit top left). The top
  // left corner is then free there.
  $('pk3w').hidden = false; $('pk1w').hidden = free;
  $('pk4w').hidden = true;   // v60: the Rate knob is no longer offered
  pk1.draw(); pk2.draw(); pk3.draw(); pk4.draw(); for (const key in mixKnobs) mixKnobs[key].draw();
  drawSizeBar(); syncSound(); syncMod(); syncTracks();
}
// All the buttons, the tempo box, the map number and preferences
export function initControls() {
  // Style tabs: one per world
  WORLDS.forEach(w => {
    const b = document.createElement('button');
    b.id = 'world-' + w.id; b.setAttribute('role', 'tab'); b.textContent = w.name;
    b.addEventListener('click', () => { openStyles(false); switchWorld(w.id); });
    $('worldTabs').appendChild(b);
  });
  // The style picker: one button showing the current style; tap for the list
  $('styleBtn').addEventListener('click', () => openStyles($('worldTabs').hidden));
  document.addEventListener('pointerdown', e => { if (!$('worldTabs').hidden && !e.target.closest('.stylewrap')) openStyles(false); });
  // Key and scale
  for (const id of ['keySel', 'scaleSel', 'midiPort']) pickFrom($(id));
  $('keySel').addEventListener('change', e => change(() => { score.key = +e.target.value; applyKeyScale(); }));
  $('scaleSel').addEventListener('change', e => change(() => { score.scale = +e.target.value; applyKeyScale(); }));
  // Points brush: shape and size variety, kept on each stroke as it is drawn
  $('ptShape').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; const o = optsFor(optKind(MATS[ui.color])); if (v && o) { o.shape = v; syncUI(); } });
  $('worldTabs').addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    const i = TABS.findIndex(w => w.id === score.world), next = TABS[(i + d + TABS.length) % TABS.length];
    switchWorld(next.id); $('world-' + next.id).focus(); e.preventDefault();
  });
  TOOLS.forEach(t => {
    const b = document.createElement('button');
    b.className = 'tool'; b.id = 'tool-' + t.id;
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg><span>${t.name}</span>`;
    b.addEventListener('click', () => { if (t.id === 'erase' && ui.tool === 'erase') ui.tool = lastTool; else { if (ui.tool !== 'erase') lastTool = ui.tool; ui.tool = t.id; } syncUI(); });
    // The eraser lives in the drawing's bottom right corner; tapping it again goes back to the tool before
    (t.id === 'erase' ? $('eraseSlot') : $('tools')).appendChild(b);
  });
  PALETTE.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = MATS[i].under ? 'sw fxsw' : 'sw'; b.id = 'sw-' + i; b.style.setProperty('--c', MATS[i].swatch); b.setAttribute('aria-label', MATS[i].name); b.title = MATS[i].name;
    b.addEventListener('click', () => { ui.color = i; if (ui.tool === 'erase') ui.tool = 'glow'; syncUI(); });
    (MATS[i].under ? $('fxSwatches') : $('swatches')).appendChild(b);   // effect brushes sit in a box of their own
  });
  // Pixel toggle (Geometric): sits after the colours
  const pix = document.createElement('button');
  pix.id = 'pixBtn'; pix.className = 'sw pixtoggle'; pix.hidden = true; pix.title = 'Pixel'; pix.setAttribute('aria-label', 'Pixel');
  pix.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="5" height="5"/><rect x="9.5" y="9.5" width="5" height="5"/><rect x="15" y="4" width="5" height="5"/><rect x="4" y="15" width="5" height="5"/><rect x="15" y="15" width="5" height="5"/></svg>';
  pix.addEventListener('click', () => { change(() => score.pixel = !score.pixel); layout(); });
  $('swatches').appendChild(pix);
  // v64: Tile first (every style has it), then Kaleido; both are pictures, each on or off; both off is the plain canvas
  [...MODES].sort((a, b) => (b.id === 'free') - (a.id === 'free') || (b.id === 'tiles') - (a.id === 'tiles')).forEach(md => {
    const b = document.createElement('button');
    b.id = 'mode-' + md.id; b.dataset.v = md.id; b.title = md.id === 'free' ? 'Plain' : md.name; b.setAttribute('aria-label', b.title);
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + md.icon + '</svg>';
    $('modeSeg').appendChild(b);
  });
  // v68: Plain, Tile, Kaleido and Dissolve are one family: exactly one is lit; a tap on the lit one goes back to Plain
  const setDis = on => {
    score.dissolve = on;
    // v69: switching it off puts back every mark that dissolved away (unless undo already has), in the order drawn
    if (!on && lost.list.length) { const have = new Set(score.strokes.map(s => s.id)); score.strokes = [...score.strokes, ...lost.list.filter(s => !have.has(s.id))].sort((a, b) => a.id - b.id); }
    lost.list = [];
    for (const s of score.strokes) { delete s.rel; dropDissolve(s); }
  };
  $('modeSeg').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (!v || (v === 'free' && score.mode === 'free' && !score.dissolve)) return; change(() => { score.mode = v === score.mode ? 'free' : v; setDis(false); }); });
  $('twoBtn').addEventListener('click', () => { ui.two = !ui.two; if (ui.tool === 'erase') ui.tool = world().tools[0]; syncUI(); });
  $('disBtn').addEventListener('click', () => change(() => { const on = !dissolving(); score.mode = 'free'; setDis(on); }));
  $('fxSeg').addEventListener('click', e => { let v = e.target.closest('button')?.dataset.v; if (!v) return; if (v === score.fx) v = v === 'smear' ? 'jitter' : 'smear'; score.fx = v; syncUI(); });   // tapping the one in hand switches (on a phone only that one shows)   // applies to the strokes drawn next
  $('timeSeg').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v && v !== score.timing) change(() => score.timing = v); });
  // v59: mute and solo per track (for the moment only: not saved)
  $('trkRow').addEventListener('click', e => { const b = e.target.closest('.ms button'); if (!b) return; const m = b.dataset.m, k = m || b.dataset.s, o = m ? ui.mute : ui.solo; o[k] = !o[k]; syncTracks(); applyVolumes(); });
  $('instSeg').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v && v !== score.inst) { score.inst = prefs.inst = v; savePrefs(); rebuild(); syncUI(); } });
  $('mirrorBtn').addEventListener('click', () => change(() => { if (score.mode === 'free') score.fmirror = !score.fmirror; else score.mirror = !score.mirror; }));
  // v64: Rotate is in the pattern row and works in every pattern (each remembers its own); Slide is the tiles' travel
  // Tiles slide or turn, never both: switching one on switches the other off. A tap on the lit one holds the picture still
  $('turnBtn').addEventListener('click', () => change(() => { const m = score.mode; if (m === 'tiles') { score.trot = !score.trot; score.tslide = false; } else score[ROTK[m]] = !rotOn(); }));
  $('slideBtn').addEventListener('click', () => change(() => { const on = !(score.tslide !== false && !score.trot); score.tslide = on; score.trot = false; }));
  $('undoBtn').addEventListener('click', () => { if (undoStack.length && !anim) { if (preview) endPreview(); redoStack.push(snap()); restore(undoStack.pop()); } });
  $('redoBtn').addEventListener('click', () => { if (redoStack.length && !anim) { if (preview) endPreview(); undoStack.push(snap()); restore(redoStack.pop()); } });
  $('clearBtn').addEventListener('click', () => { if (score.strokes.length) change(() => { score.strokes = []; lost.list = []; }); });
  $('playBtn').addEventListener('click', () => {
    // Before any sound has started the button already reads "playing": a tap then means stop (nothing starts on the next touch)
    if (!audioReady && wantPlay && !playing) { setWantPlay(false); syncSound(); return; }
    setWantPlay(true);
    if (!playing) { startAudio(); setPaused(false); } else setPaused(!paused);
  });
  $('dice').addEventListener('click', randomize);
  $('clipBtn').addEventListener('click', keepClip);
  $('clipsNav').addEventListener('click', () => showPage(page === 'clips' ? 'canvas' : 'clips'));
  $('clipsBack').addEventListener('click', () => showPage('canvas'));
  $('nowStop').addEventListener('click', endPreview);
  $('nowExport').addEventListener('click', openExport);
  $('exportBtn').addEventListener('click', () => { if (preview) endPreview(); openExport(); });   // "Export current": what is on the canvas, kept as a clip or not

  // BPM box: drag up or down
  {
    const el = $('bpm');
    let drag = null;
    el.addEventListener('pointerdown', e => {
      drag = { y: e.clientY, x: e.clientX, v: score.tempo, started: false }; try { el.setPointerCapture(e.pointerId); } catch (err) {} el.classList.add('dragging'); e.preventDefault(); });
    el.addEventListener('pointermove', e => {
      if (!drag) return;
      const nv = drag.v + ((e.clientX - drag.x) - (e.clientY - drag.y)) / 3;
      if (!drag.started && Math.round(nv) !== drag.v) { drag.started = true; checkpoint(); }
      if (drag.started) setTempo(nv);
    });
    const end = () => { if (drag) { if (drag.started) { rebuild(); syncUI(); } drag = null; el.classList.remove('dragging'); } };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', e => {
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
      if (step) { checkpoint(); setTempo(score.tempo + step); rebuild(); syncUI(); e.preventDefault(); }
    });
  }
  // v58: the app's own number pad (inputmode="none" keeps the phone's keyboard away), and one map down or up.
  // v59: the pad no longer leans on the box keeping the focus or on click events (a phone gave it neither, so its
  // keys did nothing): it acts on the press itself and stays open until OK, three digits, or a touch elsewhere.
  // v67: OK closes the pad when the finger lifts, and the click that follows is swallowed: the pad closed on the
  // press, the rows under it moved up, and the click opened whatever now lay under the finger (the Scale list)
  let fresh = false, padOpen = false, eat = 0;
  document.addEventListener('click', e => { if (performance.now() < eat) { e.stopPropagation(); e.preventDefault(); } }, true);
  const pad = $('mapPad');
  const closePad = apply => {
    if (!padOpen) return;
    padOpen = false; pad.hidden = true;
    const v = mapInput.value.replace(/\D/g, '');
    if (apply && v && +v !== score.map && +v <= 999) setMap(+v);
    mapInput.value = String(score.map).padStart(3, '0'); syncChip();
    if (document.activeElement === mapInput) mapInput.blur();
  };
  mapInput.addEventListener('focus', () => { mapInput.select(); fresh = true; padOpen = true; pad.hidden = false; });
  pad.addEventListener('pointerdown', e => {
    e.preventDefault();
    const k = e.target.closest('button')?.dataset.k; if (!k) return;
    if (k === 'ok') { const up = () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); eat = performance.now() + 450; closePad(true); }; addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true); return; }
    let v = fresh ? '' : mapInput.value.replace(/\D/g, ''); fresh = false;
    v = k === 'del' ? v.slice(0, -1) : v.length >= 3 ? k : v + k;   // v64: nothing changes until OK; a fourth digit starts the number again
    mapInput.value = v;
  });
  pad.addEventListener('mousedown', e => e.preventDefault());
  document.addEventListener('pointerdown', e => { if (padOpen && !pad.contains(e.target) && e.target !== mapInput) closePad(true); }, true);
  for (const [id, d] of [['mapDn', -1], ['mapUp', 1]]) $(id).addEventListener('click', () => setMap((score.map + d + 1000) % 1000));
  // The map box can also be dragged, up or right for higher numbers; a plain tap still lets you type
  { let d = null;
    mapInput.addEventListener('pointerdown', e => { d = { x: e.clientX, y: e.clientY, v: score.map, on: false, n: score.map }; mapInput.setPointerCapture(e.pointerId); });
    mapInput.addEventListener('pointermove', e => {
      if (!d) return;
      const dv = ((e.clientX - d.x) - (e.clientY - d.y)) / 3;
      if (!d.on && Math.abs(dv) > 2) { d.on = true; mapInput.blur(); }
      if (d.on) { d.n = Math.max(0, Math.min(999, Math.round(d.v + dv))); mapInput.value = String(d.n).padStart(3, '0'); syncChip(); e.preventDefault(); }
    });
    const end = () => { if (d && d.on) { mapInput.blur(); if (d.n !== score.map) setMap(d.n); } d = null; };
    mapInput.addEventListener('pointerup', end); mapInput.addEventListener('pointercancel', end); }
  mapInput.addEventListener('input', () => {
    fresh = false;
    const v = mapInput.value.replace(/\D/g, '').slice(0, 3);
    mapInput.value = v;
  });
  mapInput.addEventListener('keydown', e => { if (e.key === 'Enter') { if (padOpen) { closePad(true); return; } const v = mapInput.value.replace(/\D/g, ''); if (v) setMap(+v); mapInput.blur(); } });
  // v55: one or two digits count as typed (59 is map 059) when the field is left, not only on Enter
  mapInput.addEventListener('blur', () => { if (padOpen || anim) return; const v = mapInput.value.replace(/\D/g, ''); if (v && +v !== score.map && +v <= 999) setMap(+v); mapInput.value = String(score.map).padStart(3, '0'); });

  // The chip: a tap opens the sheet; a drag (up or right for higher) changes the number it began on, map or tempo (v47)
  { const chip = $('songBtn'); let d = null, dragged = false;
    chip.style.touchAction = 'none';
    chip.addEventListener('pointerdown', e => { const r = chip.querySelector('i').getBoundingClientRect(); d = { x: e.clientX, y: e.clientY, map: e.clientX < r.left, v: e.clientX < r.left ? score.map : score.tempo, on: false, n: score.map }; dragged = false; try { chip.setPointerCapture(e.pointerId); } catch (err) {} });
    chip.addEventListener('pointermove', e => {
      if (!d) return;
      const dv = ((e.clientX - d.x) - (e.clientY - d.y)) / 3;
      if (!d.on && Math.abs(dv) > 2) { d.on = true; dragged = true; openSong(false); if (!d.map) checkpoint(); }
      if (!d.on) return;
      if (d.map) { d.n = Math.max(0, Math.min(999, Math.round(d.v + dv))); mapInput.value = String(d.n).padStart(3, '0'); syncChip(); }
      else setTempo(d.v + dv);
    });
    const end = () => { if (d && d.on) { if (d.map) setMap(d.n); else { rebuild(); syncUI(); } } d = null; };
    chip.addEventListener('pointerup', end); chip.addEventListener('pointercancel', end);
    chip.addEventListener('click', () => { if (dragged) { dragged = false; return; } openSong($('songSheet').hidden); }); }
  document.addEventListener('pointerdown', e => { if (!$('songSheet').hidden && !$('songSheet').contains(e.target) && !e.target.closest('#songBtn') && !e.target.closest('.menu')) openSong(false); });
  $('tabSeg').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) setTab(v); });
  setTab('draw'); placeKnobs(); wideMq.addEventListener('change', () => { placeKnobs(); requestAnimationFrame(layout); });
  for (const b of document.querySelectorAll('.cogbtn')) b.addEventListener('click', () => openSettings(settings.hidden));
  $('closeSettings').addEventListener('click', () => openSettings(false));
  document.addEventListener('pointerdown', e => { if (!settings.hidden && !settings.contains(e.target) && !e.target.closest('.cogbtn') && !e.target.closest('.menu')) openSettings(false); });
  window.addEventListener('resize', () => { if (!settings.hidden) fitSettings(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { openSettings(false); openSong(false); openStyles(false); $('exportDlg').hidden = true; setVisual(false); } });
  // Light mode turns every colour in the app over (dark to light, hues kept). Picture only: the sound never changes.
  applyLight();
  $('prHalf').checked = !!prefs.half; $('prHalf').addEventListener('change', e => { prefs.half = e.target.checked; savePrefs(); });
  $('prBg').checked = !!prefs.bg; $('prBg').addEventListener('change', e => { prefs.bg = e.target.checked; savePrefs(); applyBg(); });
  for (const [id, k] of [['prMap', 'rMap'], ['prKey', 'rKey'], ['prScale', 'rScale'], ['prTempo', 'rTempo'], ['prMode', 'rMode'], ['prFolds', 'rFolds'], ['prSmooth', 'smooth']]) {
    $(id).checked = !!prefs[k];
    $(id).addEventListener('change', e => { prefs[k] = e.target.checked; savePrefs(); applyLight(); });
  }
  // MIDI out
  { const HELP = 'Voices go out on channels 1 to 4, drones on 5, bass on 6, busy synth on 7, chords on 8, drums on 10.';
    const show = msg => {
      $('prMidi').checked = midi.on; $('prMidiMute').checked = !!prefs.midiMute; $('prMidiClock').checked = !!prefs.midiClock;
      $('midiPort').innerHTML = midi.outs.map(o => `<option value="${o.id}">${o.name.replace(/[<>&"]/g, '')}</option>`).join('') || '<option value="">None found</option>';
      $('midiPort').value = prefs.midiPort || ''; $('midiPort').disabled = !midi.on || !midi.outs.length; syncPicks();
      $('midiNote').textContent = msg || midi.err || HELP;
    };
    const turn = async on => { prefs.midi = on; savePrefs(); show(await midiEnable(on, () => show())); };
    $('prMidi').addEventListener('change', e => turn(e.target.checked));
    $('midiPort').addEventListener('change', e => { midiPort(e.target.value); show(); });
    $('prMidiMute').addEventListener('change', e => { prefs.midiMute = e.target.checked; savePrefs(); applyMidiMute(); });
    $('prMidiClock').addEventListener('change', e => { prefs.midiClock = e.target.checked; savePrefs(); });
    show(); if (prefs.midi) turn(true); }
  { const show = () => { const n = Math.min(16, Math.max(1, Math.round(prefs.disBars) || 16)); $('prDis').value = n; $('prDisOut').textContent = n + (n === 1 ? ' bar' : ' bars'); }; show(); $('prDis').addEventListener('input', e => { prefs.disBars = +e.target.value; show(); savePrefs(); }); }
  $('prGlide').addEventListener('input', e => { prefs.glide = +e.target.value; showGlide(); savePrefs(); });
  showGlide();
  $('lookSeg').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) { prefs.look = v; savePrefs(); applyLook(); drawSizeBar(); requestAnimationFrame(layout); } });
  applyLook();
  $('bgRow').innerHTML = BGS.map(([v, name, c]) => `<button data-v="${v}" aria-pressed="false"><i style="background:${c}"></i>${name}</button>`).join('');
  $('bgRow').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) { prefs.back = v; savePrefs(); applyBack(); syncUI(); } });
  applyBack();
  $('shapeSeg').addEventListener('click', e => { const v = e.target.closest('button')?.dataset.v; if (v) { prefs.shape = v; savePrefs(); applyView(); } });
  $('visualBtn').addEventListener('click', () => setVisual(true));
  $('left').addEventListener('click', () => { if (isVisual()) setVisual(false); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && isVisual()) setVisual(false); });

}
