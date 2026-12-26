// Rendering: the canvases, cached still-stroke layers (pool), glow, re-lighting with cross-fade, auto quality, and frame()
import { COPIES, cellDims, effEraseR, forCopies, fs, setSolo, tileGeo } from '../canvas/index.js';
import { page, preview } from '../core/clips.js';
import { $ } from '../core/dom.js';
import { cur, eraseAt, erasing, smoothAmt, unrot } from '../core/input.js';
import { relayout } from '../core/layout.js';
import { SQ3, TAU, clamp, mod } from '../core/math.js';
import { anim, hiddenChanged, rebuild, stepRandomize } from '../core/settings.js';
import { modTick } from '../core/mod.js';
import { applySpace, applyTone } from '../sound/graph.js';
import { dissolving, loopSlow, prefs, score } from '../core/state.js';
import { BEAD_R, NEON_W, prepare, smoothStroke } from '../core/stroke.js';
import { drawUpright } from './space.js';
import { LINE, TOOL } from '../core/tools.js';
import { drawDye } from './dye.js';
import { disHold, disU, drawDissolve, dropDissolve } from './dissolve.js';
import { beatAt, rotAt, scrollAt, tileRot, visNow } from '../core/transport.js';
import { composeRot, drawShape, setComposeRot } from './ops.js';
import { buildShape, capsAlong, centerPath, geoChain } from './shapes.js';
import { ARR } from '../sound/arranger.js';
import { MATS, colorOf, opsOf } from '../styles/index.js';
import { pixelScale, world } from '../worlds/index.js';
import { GCELL, glyphCells, glyphShape, lineSamples } from './glyphs.js';
import { stampPts, stampShape } from './stamps.js';
import { drawLive, liveFrame } from './glitchfx.js';
import { pulseFrame } from '../sound/pulse.js';
import { crowd, drawBgStars, drawFilm, drawSpaceBg, drawTwinkles } from './space.js';
import { drawMicroBg, drawPaperBg } from './micro.js';

export const cv = $('cv'), ctx = cv.getContext('2d');
export const fb = document.createElement('canvas'), fctx = fb.getContext('2d');
export const glowC = document.createElement('canvas'), gctx = glowC.getContext('2d');
export let glowS = document.createElement('canvas'), gsctx = glowS.getContext('2d');
let glowT = document.createElement('canvas'), gtctx = glowT.getContext('2d');   // spare, for a redraw in the background
// Tests set this to draw everything at once, as before v25, so results are ready straight away
export let syncDraw = false;
export const setSyncDraw = v => { syncDraw = v; };
export const geo = { W: 600, H: 600, R: 282, Rcss: 282, wide: false };
export let groupsDirty = true, discGrad = null, ITEMS = [], pool = [], poolB = [], canKey = '';
// Ask for the still strokes to be redrawn on the next frame
export const markGroupsDirty = () => { groupsDirty = true; };
// Redraw now, and rebuild the music soon (throttled): used while erasing or turning a pattern knob
export const redrawSoon = () => { groupsDirty = true; needsRebuild = true; };
export function resizeCanvas(w, h, wide) {
  const Rcss = wide ? Math.hypot(w, h) / 2 : w * 0.49;
  let dpr = Math.min(window.devicePixelRatio || 1, 2) * quality;
  if (2.12 * Rcss * dpr > 2300) dpr = 2300 / (2.12 * Rcss);
  // Pixel world: one canvas pixel per few screen pixels, scaled up crisp by CSS
  const px = pixelScale();
  if (px) dpr = 1 / px;
  cv.classList.toggle('pixel', !!px);
  cv.classList.toggle('wide', wide);
  geo.W = cv.width = Math.round(w * dpr); geo.H = cv.height = Math.round(h * dpr);
  geo.R = Rcss * dpr; geo.Rcss = Rcss; geo.wide = wide;
  discGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  discGrad.addColorStop(0, '#1c2134'); discGrad.addColorStop(0.7, '#161a29'); discGrad.addColorStop(1, '#131623');
  canKey = ''; ensureCanvases();
}
export function ensureCanvases() {
  // Lattice and tessellation compose one repeating cell, then fill the view with it as a pattern
  const cd = cellDims();
  let fw, fh;
  if (cd) { fw = Math.max(16, Math.round(cd[0] * geo.R)); fh = Math.max(16, Math.round(cd[1] * geo.R)); }
  else fw = fh = Math.ceil(geo.R * 2.12);
  const key = fw + 'x' + fh;
  if (key === canKey) return;
  canKey = key;
  holdPicture();
  fb.width = fw; fb.height = fh;
  glowC.width = glowS.width = glowT.width = Math.max(8, Math.round(fw / 6)); glowC.height = glowS.height = glowT.height = Math.max(8, Math.round(fh / 6));
  trimPool(pool, 0); trimPool(poolB, 0);
  for (const s of score.strokes) dropDissolve(s);
  DSP.c.width = DSP.c.height = 0; DSP.owner = null;
  ITEMS = []; relight = null; fade = null; groupsDirty = true; pending.length = 0;
}
// v82: when the picture's canvas changes size (to or from Tiles, or a change of picture quality) the layers start again
// from nothing. What was on screen is kept and shown until the new picture is whole, then fades out over it. Before, the
// new one was drawn stroke by stroke in plain view, so strokes that end up covered flashed by (most in the kaleidoscope).
let hold = null;
const holdC = document.createElement('canvas');
let shownCd = null;   // the tile cell the picture on screen was drawn with (null: not tiles)
function holdPicture() {
  if (syncDraw || !ITEMS.length || fb.width < 9 || hold) return;   // (a second change while one is under way keeps the first picture)
  holdC.width = fb.width; holdC.height = fb.height; holdC.getContext('2d').drawImage(fb, 0, 0);
  hold = { cd: shownCd, t0: 0 };
}
const dropHold = () => { if (hold) { hold = null; holdC.width = holdC.height = 0; } };
export function frameNorm(c, can) {
  const cd = cellDims();
  if (cd) c.setTransform(can.width / cd[0], 0, 0, can.height / cd[1], 0, 0);
  else { const k = can.width / 2.12; c.setTransform(k, 0, 0, k, can.width / 2, can.height / 2); }
}
export const setNorm = c => c.setTransform(geo.R, 0, 0, geo.R, geo.W / 2, geo.H / 2);
export const bloomW = s => 0.016 + 0.022 * Math.sqrt(s._sz);
export function drawUnit(c, u) {
  drawShape(c, u.shape, opsOf(u.list[0]));
}
// ----- Sprites (v28). In styles marked render.sprites (unlit, or lit with the light fixed to the stroke), a still
// stroke is drawn once into a spare canvas and that picture is pasted for every copy, instead of running the whole
// recipe per copy. Nothing is kept: the spare is reused for the next stroke, so it costs no memory to speak of, and a
// full redraw is one recipe per stroke plus pastes. Pasted pictures are turned and resampled, so they are very
// slightly softer than fresh drawing. Tests (syncDraw) and other styles draw every copy fresh, as before.
const SPR = { c: document.createElement('canvas'), owner: null }, PRE = { c: document.createElement('canvas'), owner: null };
SPR.x = SPR.c.getContext('2d'); PRE.x = PRE.c.getContext('2d');
const useSprite = s => !syncDraw && world().render.sprites && s._shape && s._bb && !MATS[s.color].live;
function renderSprite(S, s, k) {
  const b = s._bb, w = Math.ceil((b[2] - b[0]) * k) + 2, h = Math.ceil((b[3] - b[1]) * k) + 2;
  if (w * h > 6e6 || w > 4096 || h > 4096) return null;
  const key = s.id + ':' + s.pts.length + ':' + k.toFixed(3) + ':' + (s.tint || '') + (s.tint2 || '') + s.color;
  if (S.owner !== key || S.w !== w || S.h !== h) {
    if (S.c.width < w) S.c.width = w;
    if (S.c.height < h) S.c.height = h;
    S.x.setTransform(1, 0, 0, 1, 0, 0); S.x.globalAlpha = 1; S.x.globalCompositeOperation = 'source-over'; S.x.clearRect(0, 0, S.c.width, S.c.height);
    S.x.setTransform(k, 0, 0, k, 1 - b[0] * k, 1 - b[1] * k);
    const saved = composeRot;
    setComposeRot(0);   // the light sits in the stroke's own space, so every copy carries its own (as in a real kaleidoscope)
    S.x.sprite = true;
    drawShape(S.x, s._shape, opsOf(s));
    setComposeRot(saved);
    S.owner = key; S.w = w; S.h = h;
  }
  return S;
}
// Draw copies from..to-1 of a still stroke into a layer (c is already in the layer's drawing space). Returns the number of copies.
function drawCopies(c, s, from, to, S = SPR) {
  if (useSprite(s)) {
    const m = c.getTransform(), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * fs(), sp = renderSprite(S, s, k);
    if (sp) {
      const b = s._bb;
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
      const total = forCopies(c, () => c.drawImage(sp.c, 0, 0, sp.w, sp.h, b[0] - 1 / k, b[1] - 1 / k, sp.w / k, sp.h / k), s, from, to);
      // pieces that must stay upright whatever the copy's turn (Space: star spikes), drawn straight into the layer
      if (s._shape.up && s._shape.up.length) forCopies(c, () => drawUpright(c, s._shape.up), s, from, to);
      return total;
    }
  }
  return forCopies(c, () => { drawShape(c, s._shape, opsOf(s)); if (s._shape.up) drawUpright(c, s._shape.up); }, s, from, to);
}
// Still: drawn once into a cached layer. Moving tools (Loop, Ripple) and live materials (Glitch) are drawn every frame.
// v68: with Dissolve on, every mark is drawn each frame too (as drifting pieces of its own picture)
const disOf = s => dissolving() && TOOL[s.tool].kind === 'static' && !MATS[s.color].under && !MATS[s.color].dye;
const isStill = s => TOOL[s.tool].kind === 'static' && !MATS[s.color].live && !disOf(s);
// The stroke's whole picture for Dissolve, uprights (Space: star spikes) included, on a spare canvas of its own
const DSP = { c: document.createElement('canvas'), owner: null }; DSP.x = DSP.c.getContext('2d');
// v70: a live (Glitch) mark as it looks this frame, drawn once without copies into the spare canvas, with room round
// it for what reaches past the line (solids, trails)
let LNOW = null;
function liveSprite(s, k) {
  const pad = 0.05 + 2 * LINE * (s.size || 1), b0 = s._bb, b = [b0[0] - pad, b0[1] - pad, b0[2] + pad, b0[3] + pad];
  const w = Math.ceil((b[2] - b[0]) * k) + 2, h = Math.ceil((b[3] - b[1]) * k) + 2;
  if (w * h > 6e6 || w > 4096 || h > 4096 || !LNOW) return null;
  const x = DSP.x;
  if (DSP.c.width < w) DSP.c.width = w; if (DSP.c.height < h) DSP.c.height = h;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, DSP.c.width, DSP.c.height);
  x.setTransform(k, 0, 0, k, 1 - b[0] * k, 1 - b[1] * k);
  setSolo(true);
  try { drawLive(x, s, LNOW.S, LNOW.B, LNOW.now, NOPULSE); } finally { setSolo(false); }
  x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  DSP.owner = null;
  return { c: DSP.c, w, h, bb: b };
}
function disSprite(s, k) {
  if (MATS[s.color].live) return liveSprite(s, k);
  const was = DSP.owner, sp = renderSprite(DSP, s, k);
  if (sp && (sp.owner !== was || !sp.ups) && s._shape.up && s._shape.up.length) { const saved = composeRot; setComposeRot(0); drawUpright(DSP.x, s._shape.up); setComposeRot(saved); }
  if (sp) sp.ups = true;
  return sp;
}
export const bbHit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
// Find still strokes that newer still strokes cover completely (checked on a small mask of the drawing, copies included).
// They are skipped when drawing; undo or erasing the stroke on top brings them straight back.
export let HIDDEN = new Set();
export function refreshHidden() { HIDDEN = computeHidden(); hiddenAt = 0; hiddenJob = null; }
export const maskC = document.createElement('canvas'), maskX = maskC.getContext('2d', { willReadFrequently: true });
const inky = s => (MATS[s.color].extra === 'bristle' || MATS[s.color].inky) && useSprite(s), MSPR = { c: document.createElement('canvas'), owner: null, w: 0, h: 0 };
MSPR.x = MSPR.c.getContext('2d', { willReadFrequently: true });   // kept beside the mask, so reading it back never waits for the graphics chip
// The work is cut into steps (one stroke each) so it can also run a little per frame: see checkHiddenSoon.
function hiddenStart() {
  const S = score.strokes.slice(), sc = Math.min(1, 200 / Math.max(fb.width, fb.height)), W = Math.max(8, Math.round(fb.width * sc)), H = Math.max(8, Math.round(fb.height * sc));
  if (maskC.width !== W || maskC.height !== H) { maskC.width = W; maskC.height = H; }
  return { S, i: S.length < 2 ? -1 : S.length - 1, hid: new Set(), thru: null, cov: new Uint8Array(W * H), any: false, W, H };
}
// Runs for about ms milliseconds; true when finished
function hiddenStep(J, ms) {
  const { S, hid, cov, W, H } = J, t0 = performance.now();
  while (J.i >= 0) {
    const s = S[J.i];
    if (!isStill(s) || !s._shape) { J.i--; continue; }
    const sh = s._shape, sil = sh.ink || sh.paths[1];
    if (inky(s)) {
      // v82, Paint: a dry brush has gaps, so it never counted as covering or covered. Here each stroke's own picture is
      // made small, copies and all, and how much of it still shows through the ink of the newer ones is added up. Under
      // about a hundredth, and nowhere more than a hint: it counts as covered, so it is neither drawn nor heard (v83).
      if (!J.thru) J.thru = new Float32Array(W * H).fill(1);
      maskX.setTransform(1, 0, 0, 1, 0, 0); maskX.clearRect(0, 0, W, H); frameNorm(maskX, maskC); drawCopies(maskX, s, 0, Infinity, MSPR);
      const d = maskX.getImageData(0, 0, W, H).data, T = J.thru; let sum = 0, seen = 0, top = 0;
      for (let p = 0, q = 3; p < W * H; p++, q += 4) if (d[q]) { const a = d[q] / 255, v = a * T[p]; sum += a; seen += v; if (v > top) top = v; }
      if (sum && top < 0.3 && seen < sum * 0.012) hid.add(s);
      else for (let p = 0, q = 3; p < W * H; p++, q += 4) if (d[q]) T[p] *= 1 - d[q] / 255;
      J.i--; if (performance.now() - t0 > ms) break; continue;
    }
    if (!sil || sh.noHide) { J.i--; continue; }   // noHide: soft light (Space) neither hides nor is hidden
    // Two phases per stroke (test it, then add its cover), so a step can pause between them
    // Nothing above it yet covers anything: it cannot be hidden, so skip the test
    if (J.any && !J.tested) {
      J.tested = true;
      maskX.setTransform(1, 0, 0, 1, 0, 0); maskX.clearRect(0, 0, W, H);
      frameNorm(maskX, maskC); maskX.fillStyle = '#000';
      // Test a slightly fattened outline (shadows and outlines reach a little further than the body)
      forCopies(maskX, () => { maskX.fill(sil); maskX.lineWidth = sh.w0 * 0.6; maskX.strokeStyle = '#000'; maskX.stroke(sil); if (sh.paths.all) maskX.fill(sh.paths.all); else if (s.color != null && MATS[s.color].extra === 'vine') { for (const k of ['leaf', 'pet']) sh.paths[k] && (maskX.fill(sh.paths[k]), maskX.stroke(sh.paths[k])); } }, s);
      const d = maskX.getImageData(0, 0, W, H).data;
      let covered = true, any = false;
      for (let p = 0, q = 3; p < W * H; p++, q += 4) if (d[q] > 6) { any = true; if (!cov[p]) { covered = false; break; } }
      if (any && covered) { hid.add(s); J.i--; J.tested = false; continue; }
      if (performance.now() - t0 > ms) break;
    }
    J.i--; J.tested = false;
    // Only the solid middle of this stroke counts as covering what lies beneath
    maskX.setTransform(1, 0, 0, 1, 0, 0); maskX.clearRect(0, 0, W, H); frameNorm(maskX, maskC);
    forCopies(maskX, () => maskX.fill(sh.paths[1]), s);
    const e = maskX.getImageData(0, 0, W, H).data;
    for (let p = 0, q = 3; p < W * H; p++, q += 4) if (e[q] > 250) { cov[p] = 1; J.any = true; }
    if (performance.now() - t0 > ms) break;
  }
  return J.i < 0;
}
export function computeHidden() { const J = hiddenStart(); hiddenStep(J, Infinity); return J.hid; }
// After a new stroke or an erase, the hidden-stroke test runs a moment later, a few milliseconds per frame, so drawing
// never waits for it. If the answer changed, the music is re-arranged and the layers are redrawn in the background.
let hiddenAt = 0, hiddenJob = null, softWanted = false, testFirst = false;
export function checkHiddenSoon(wait = 250) { hiddenAt = performance.now() + wait; hiddenJob = null; testFirst = !wait; }
function stepHiddenCheck(now) {
  if (!hiddenAt || now < hiddenAt || cur || erasing || (pending.length && !groupsDirty)) return;
  if (!hiddenJob) hiddenJob = hiddenStart();
  if (!hiddenStep(hiddenJob, testFirst ? 9 : 3)) return;
  const first = testFirst; testFirst = false;
  const hid = hiddenJob.hid, live = new Set(score.strokes);
  hiddenAt = 0; hiddenJob = null;
  let same = true;
  for (const s of hid) if (!HIDDEN.has(s)) same = false;
  for (const s of HIDDEN) if (live.has(s) && !hid.has(s)) same = false;
  HIDDEN = hid;
  if (!same) { hiddenChanged(); softWanted = true; }
  if (first && groupsDirty) softWanted = false;   // the redraw has waited for this answer: one redraw, not two
}
// Still strokes become units, drawn into the cached layers; moving strokes are passed through and drawn every frame
export function unitsOf(strokes) {
  const out = [];
  for (const s of strokes) {
    if (HIDDEN.has(s)) continue;
    if (!isStill(s)) { out.push({ s }); continue; }
    const bb = s._bb.slice();
    out.push({ list: [s], color: s.color, tool: s.tool, bb, _bb: bb, shape: s._shape });
  }
  return out;
}
export let litRot = 0, litAt = 0, renderMs = 0, relight = null, fade = null;
// Whether any still stroke on screen is lit (see M.lit). If none is, turning the picture never triggers re-lighting:
// the cached layers simply turn with it. Flat, code and garden styles are never lit.
let lightNeeded = false;
// Re-lighting while the picture turns: redraw the still strokes a slice per frame into a spare set of layers,
// then cross-fade to them, so the light keeps up without ever stalling a frame
export function stepRelight(now) {
  const R = relight, S = R.list || (R.list = unitsOf(score.strokes)), ms = R.build ? 8 : 6;
  // A full redraw tunes its own budget: the browser paints after this returns, so only the frame gap shows the real cost
  if (R.build && R.frames) buildBudget = frameDt > 30 ? Math.max(30, buildBudget * 0.6) : frameDt < 20 ? Math.min(4000, buildBudget * 1.25) : buildBudget;
  const budget = R.build ? buildBudget : 500;
  let cost = 0;
  const saved = composeRot, P = poolB;
  setComposeRot(R.rot);
  const t0 = performance.now();
  R.frames = (R.frames || 0) + 1;
  // Stop on the cost budget or after a few ms, whichever comes first, so a redraw never holds a frame for long
  while (R.i < S.length && cost < budget && performance.now() - t0 < ms) {
    const it = S[R.i++];
    if (it.list) {
      if (!R.cur) {
        if (!P[R.gi]) { const c = document.createElement('canvas'); c.width = fb.width; c.height = fb.height; P[R.gi] = c; }
        const c = P[R.gi++], x = c.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); frameNorm(x, c);
        R.cur = { canvas: c, x }; R.items.push(R.cur);
      }
      const ops = MATS[it.color].cost + (it.shape.stamps ? it.shape.stamps.length / 6 : 0);
      crowd.on = score.mode !== 'free';
      const drawn = drawCopies(R.cur.x, it.list[0]); crowd.on = false;
      cost += drawn * (useSprite(it.list[0]) ? 2 : ops);
      if (R.build) for (const s of it.list) glowOf(R.g, s);
    } else { R.cur = null; R.items.push({ s: it.s }); }
  }
  setComposeRot(saved);
  if (R.i >= S.length) {
    relight = null; pending.length = 0;
    // v83: a redraw appears whole, in one frame, as soon as it is ready (no fade). Only a change of light is cross-faded
    if (!R.build) fade = { old: ITEMS, t0: now }; else if (hold) dropHold();
    ITEMS = R.items; [pool, poolB] = [poolB, pool]; litRot = R.rot;
    if (R.build) { [glowS, glowT] = [glowT, glowS]; [gsctx, gtctx] = [gtctx, gsctx]; trimPool(pool, R.gi); }
  }
}
// The soft glow of one still stroke, into a glow layer
function glowOf(g, s) {
  const M = MATS[s.color];
  if (!M.glowA) return;
  frameNorm(g, g.canvas); g.lineCap = 'round'; g.lineJoin = 'round'; g.shadowBlur = 4;
  g.globalAlpha = M.glowA; g.strokeStyle = g.shadowColor = M.glow; g.lineWidth = bloomW(s);
  forCopies(g, () => g.stroke(s._path), s);
  g.globalAlpha = 1; g.shadowBlur = 0;
}
// A full redraw (pattern or knob change, undo, clip load) is spread over frames, about 8 ms each, so the animation never
// stops for it (v25; it used to be one long pause, growing with strokes x copies). With something on screen, the new
// picture is drawn out of sight and put up in one piece when it is whole (v83; no fade).
let buildBudget = 150, frameDt = 16, trimAt = 0;
// A stroke went over the style's limit: redraw without the oldest once drawing has paused (v58)
export const trimLater = () => { trimAt = performance.now() + 450; };
function startBuild(rot) {
  groupsDirty = false; trimAt = 0; fade = null; pending.length = 0;
  buildBudget = Math.min(buildBudget, 200);   // start gently: the last build's budget says nothing about this picture
  lightNeeded = score.strokes.some(s => isStill(s) && MATS[s.color].lit);
  const g = gtctx;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  relight = { rot, i: 0, gi: 0, items: [], cur: null, build: true, g };
  crowd.reset();
}
// Layers no longer used give their memory back at once (setting a canvas to 0 x 0 frees it; phones have little canvas memory)
function trimPool(list, used) {
  for (let i = used; i < list.length; i++) list[i].width = list[i].height = 0;
  list.length = Math.min(list.length, used);
}
// Leaving a tab: drop its cached layers and any re-lighting in progress, and let the next tab measure its own speed
export function releaseCanvases() {
  trimPool(pool, 0); trimPool(poolB, 0);
  ITEMS = []; relight = null; fade = null; groupsDirty = true; pending.length = 0; dropHold(); crowd.reset();
  starC.width = starC.height = 0; starKey = '';
  if (quality !== 1) { quality = 1; relayout(); }
  slowFor = fastFor = 0; frameEma = 16; buildBudget = 150;
}
// A new stroke on top: draw just that stroke into the top cached layer (one stroke x copies), instead of redrawing
// every stroke. This is what keeps drawing fluid: the pause after a stroke no longer grows with the drawing.
export function appendStroke(s) {
  if (groupsDirty) return;
  const M = MATS[s.color];
  // A re-light in progress would miss the new stroke (it starts again by itself); a full redraw in progress takes it along
  if (relight && relight.build) { if (relight.list) relight.list.push(...unitsOf([s])); }
  else if (relight && !relight.build) relight = null;
  if (!isStill(s)) { ITEMS.push({ s }); return; }
  let top = ITEMS[ITEMS.length - 1];
  if (!top || !top.canvas) {
    const gi = ITEMS.filter(it => it.canvas).length;
    if (!pool[gi]) { const c = document.createElement('canvas'); c.width = fb.width; c.height = fb.height; pool[gi] = c; }
    const c = pool[gi], x = c.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
    top = { canvas: c, x }; ITEMS.push(top);
  }
  if (M.lit) lightNeeded = true;
  glowOf(gsctx, s);
  // The copies are drawn a few per frame (v27): all of them at once was the freeze after a stroke at heavy settings
  // (the browser paints after we return, so 16 copies of a costly stroke held one frame for 70-150 ms)
  pending.push({ s, top, next: 0, n: 1 });
  if (pending.length === 1) stepAppend(true);
}
// New strokes whose copies are still being drawn, oldest first (one at a time, so strokes keep their order)
const pending = [];
function stepAppend(first) {
  const p = pending[0], s = p.s;
  // How many copies this frame: one in the frame the stroke ends in (the copy under the finger; that frame is already
  // busy), then doubling while frames stay quick and halving when one runs long. Counting copies and watching the
  // real frame gap needs no guess at what a copy costs (the browser paints after we return).
  if (first) p.n = 1; else p.n = frameDt > 30 ? Math.max(1, p.n >> 1) : frameDt < 21 ? p.n * 2 : p.n;
  const saved = composeRot;
  setComposeRot(litRot);
  frameNorm(p.top.x, p.top.canvas);
  const n = syncDraw ? 1e9 : p.n, total = (crowd.on = score.mode !== 'free', drawCopies(p.top.x, s, p.next, p.next + n)); crowd.on = false;
  p.next += n;
  setComposeRot(saved);
  if (p.next >= total) { pending.shift(); if (pending.length) pending[0].n = 1; }
}
export function renderGroups(rot = 0) {
  relight = null; fade = null; pending.length = 0; dropHold();
  const t0 = performance.now();
  setComposeRot(litRot = rot); litAt = t0;
  ITEMS = [];
  let gi = 0, cur = null;
  lightNeeded = false;
  for (const it of unitsOf(score.strokes)) {
    if (it.list) {
      if (MATS[it.color].lit) lightNeeded = true;
      if (!cur) {
        if (!pool[gi]) { const c = document.createElement('canvas'); c.width = fb.width; c.height = fb.height; pool[gi] = c; }
        const c = pool[gi++], x = c.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
        frameNorm(x, c);
        cur = { canvas: c, x };
        ITEMS.push(cur);
      }
      drawCopies(cur.x, it.list[0]);
    } else { cur = null; ITEMS.push({ s: it.s }); }
  }
  gsctx.setTransform(1, 0, 0, 1, 0, 0); gsctx.clearRect(0, 0, glowS.width, glowS.height);
  frameNorm(gsctx, glowS); gsctx.lineCap = 'round'; gsctx.lineJoin = 'round';
  gsctx.shadowBlur = 4;
  for (const s of score.strokes) {
    if (!isStill(s) || HIDDEN.has(s)) continue;
    const M = MATS[s.color];
    if (!M.glowA) continue;
    gsctx.globalAlpha = M.glowA; gsctx.strokeStyle = gsctx.shadowColor = M.glow; gsctx.lineWidth = bloomW(s);
    forCopies(gsctx, () => gsctx.stroke(s._path), s);
    gsctx.globalAlpha = 1;
  }
  gsctx.shadowBlur = 0;
  trimPool(pool, gi);
  groupsDirty = false;
  renderMs = performance.now() - t0;
}
// The shape of a moving stroke for this frame (round capsules, or polygons for geometric materials)
function animBody(M, xs, ys, w, i1, sz, s, head) {
  const w0 = NEON_W * sz;
  if (M.glyph) { const smp = lineSamples(xs, ys, w, i1, s._L); return glyphShape(glyphCells(smp, s.id, head ? smp.length - 3 : Infinity), w0); }
  if (M.geo) return buildShape([], geoChain(xs, ys, w, 0, i1, M.geo), M.ks, w0 * 0.9, (M.ink || 0) * w0);
  return buildShape(capsAlong(xs, ys, w, 0, i1, 3), [], M.ks, NEON_W * sz * 0.9, M.comic ? 0.26 * NEON_W * sz : 0);
}
export function drawAnim(X, s, S, B) {
  const M = MATS[s.color], n = s.pts.length;
  if (s.tool === 'loop') {
    const ph = score.timing === 'clocked' ? mod((B - s.startBeat) / (s._Pb || 4), 1) : mod((S - s.start) / (s._dur * loopSlow()), 1), T = ph * s._dur;
    let iT = 0;
    while (iT < n - 1 && s.pts[iT + 1][2] <= T) iT++;
    if (iT < 1) return null;
    const body = animBody(M, s._xs, s._ys, s._w, iT, s._sz, s, true);
    forCopies(X, () => drawShape(X, body, M.animOps), s);
    return centerPath(s._xs, s._ys, 0, iT, 4);
  }
  // Ripple: slower parts of the gesture ripple wider
  const rx = s._rx, ry = s._ry, L = s._L, amp = 0.006 * s._sz;
  for (let i = 0; i < n; i++) {
    const u = L[i] / Math.max(s._len, 1e-4), off = amp * s._amp[i] * Math.sin(Math.PI * u) * Math.sin(TAU * (u * s._waves - s._rate * S));
    rx[i] = s._xs[i] + s._nx[i] * off; ry[i] = s._ys[i] + s._ny[i] * off;
  }
  const body = animBody(M, rx, ry, s._w, n - 1, s._sz, s, false);
  forCopies(X, () => drawShape(X, body, M.animOps), s);
  return centerPath(rx, ry, 0, n - 1, 4);
}
export function drawPreview(X, S, B, now) {
  if (cur && cur.chain) return;   // Geometric Beads: each shape is already in the drawing as it is laid
  if (cur && cur.stamp) {
    // A stamp being placed: the real shape, a little see-through, in every copy
    const sh = stampShape(cur.stamp, stampPts(cur.stamp, cur.cx, cur.cy, cur.r, cur.rot)), r = cur.r + 0.03;
    X.fillStyle = colorOf(cur); X.globalAlpha = 1;   // opaque while placing, as it will be (v37)
    forCopies(X, () => X.fill(sh.paths[1]), { _bb: [cur.cx - r, cur.cy - r, cur.cx + r, cur.cy + r] });
    X.globalAlpha = 1;
    return;
  }
  if (!cur || cur.pts.length < 2) return;
  const M = MATS[cur.color], sz = cur.size;
  // Where it is cheap, the mark shows in its finished style as you draw: the stroke so far is prepared afresh whenever
  // a point is added, then drawn once (Glitch) or pasted from a sprite (sprite styles). Its id is already the one the
  // finished stroke will have, so seeded details do not jump when you lift.
  if (M.live || world().render.sprites || world().render.preview) {
    if (cur._pvN !== cur.pts.length) {
      // v63: smoothed as the finished line will be. Smoothing also evens out the hand's speed, and a line is thinner where
      // the hand is fast, so a quick mark was thin while drawn and filled out on lifting (seen in Comic, which always smooths).
      const sm = smoothAmt();
      const t = { id: cur.sid, tool: 'glow', color: cur.color, tint: cur.tint, tint2: cur.tint2, size: sz, fx: score.fx, pt: cur.pt, pts: sm > 0 && cur.pts.length > 2 ? smoothStroke(cur.pts, sz, sm) : cur.pts, _pv: true };   // v62: _pv is set before prepare, so a Comic line that crosses itself is not cut into pieces while it is being drawn
      prepare(t); t._pv = true; cur._pv = t; cur._pvN = cur.pts.length;
    }
    const t = cur._pv;
    if (M.under) {
      // An effect brush shows nothing over empty canvas, so while it is being drawn its patch is marked: a pale
      // band as wide as the patch with a sheen sliding across it (no outline). It goes when you lift.
      const path = new Path2D(), bb = [1e9, 1e9, -1e9, -1e9], lw = NEON_W * 2 * sz * 3;
      path.moveTo(cur.pts[0][0], cur.pts[0][1]);
      for (const q of cur.pts) { path.lineTo(q[0], q[1]); bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]); bb[2] = Math.max(bb[2], q[0]); bb[3] = Math.max(bb[3], q[1]); }
      bb[0] -= lw; bb[1] -= lw; bb[2] += lw; bb[3] += lw;
      X.lineCap = 'round'; X.lineJoin = 'round';
      const ph = (now / 1400) % 1, gr = X.createLinearGradient(-1.6 + ph * 3.2, -1.6 + ph * 3.2, -0.6 + ph * 3.2, -0.6 + ph * 3.2);
      gr.addColorStop(0, 'rgba(238,242,255,0.16)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.4)'); gr.addColorStop(1, 'rgba(238,242,255,0.16)');
      forCopies(X, () => { X.strokeStyle = gr; X.lineWidth = lw; X.stroke(path); }, { _bb: bb });
    }
    if (M.dye) { drawDye(X, t, S, true); return; }
    if (M.live) { drawLive(X, t, S, B, now, NOPULSE); return; }
    if (t._shape) { drawCopies(X, t, 0, Infinity, PRE); return; }
  }
  // Otherwise a plain line in the colour in hand
  const path = new Path2D(), bb = [1e9, 1e9, -1e9, -1e9];
  path.moveTo(cur.pts[0][0], cur.pts[0][1]);
  for (const q of cur.pts) { path.lineTo(q[0], q[1]); bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]); bb[2] = Math.max(bb[2], q[0]); bb[3] = Math.max(bb[3], q[1]); }
  const bm = 0.015 * sz + 0.03; bb[0] -= bm; bb[1] -= bm; bb[2] += bm; bb[3] += bm;
  X.lineCap = 'round'; X.lineJoin = 'round'; X.strokeStyle = colorOf(cur);
  X.lineWidth = (cur.tool === 'beads' ? BEAD_R * 4 : NEON_W * 2) * sz;
  forCopies(X, () => X.stroke(path), { _bb: bb });
}
const NOPULSE = { drum: 0, by: new Map() };
export function drawGuides(B, rot) {
  // No fold or tile lines in any style (v31: on the dark canvas they read as faint seams). Only Glitch's code grid is left.
  // (The legacy Classic world keeps them under the equivalence test, so its pixels still match v18.)
  if (!(score.mode === 'free' && world().render.grid) && !(syncDraw && world().legacy)) return;
  const m = score.mode, ext = Math.hypot(geo.W, geo.H) / 2 / geo.R + 0.05;
  ctx.strokeStyle = world().render.bg ? 'rgba(70,60,100,0.14)' : '#1c2132'; ctx.lineWidth = 0.003; ctx.beginPath();
  if (m === 'kaleido' && score.spiral < 0.04) {
    ctx.save(); ctx.rotate(rot);
    const n = COPIES[score.copies] * (score.mirror ? 2 : 1);
    if (n <= 24) for (let k = 0; k < n; k++) { const a = TAU * k / n; ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * ext, Math.sin(a) * ext); }
    ctx.stroke(); ctx.restore(); return;
  }
  if (m === 'free' && world().render.grid) {
    // Code grid (Glitch): the cells marks snap to, faintly
    const g = GCELL * fs(), e = Math.ceil(ext / g) * g;
    for (let x = -e; x <= ext; x += g) { ctx.moveTo(x, -ext); ctx.lineTo(x, ext); }
    for (let y = -e; y <= ext; y += g) { ctx.moveTo(-ext, y); ctx.lineTo(ext, y); }
    ctx.strokeStyle = '#162019';
  }
  if (m === 'tiles') {
    const g = tileGeo(), sc = scrollAt(B), A = g.a;
    if (!g.hex) {
      for (let x = -Math.ceil(ext / A) * A; x <= ext; x += A) { ctx.moveTo(x, -ext); ctx.lineTo(x, ext); }
      for (let y = mod(-sc, A) - Math.ceil(ext / A) * A; y <= ext; y += A) { ctx.moveTo(-ext, y); ctx.lineTo(ext, y); }
    } else {
      const H = g.rowH, r = A / SQ3;
      for (let j = -Math.ceil(ext / H) - 1; j <= Math.ceil((ext + sc) / H) + 1; j++) {
        const cy = j * H - sc, ox = g.offX(j);
        if (cy < -ext - H || cy > ext + H) continue;
        for (let i = -Math.ceil(ext / A) - 1; i <= Math.ceil(ext / A) + 1; i++) {
          const cx = i * A + ox;
          for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a); if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
          ctx.closePath();
        }
      }
    }
  }
  ctx.stroke();
}

export let lastRebuildT = 0, needsRebuild = false;
// Automatic quality: if frames run slow for a while, draw at a lower resolution; step back up when there's headroom
export let quality = 1, frameEma = 16, lastFrameT = 0, slowFor = 0, fastFor = 0;
export function watchFrameRate(now, real = now) {   // (at half frame rate a frame's time counts half, so the picture quality is judged as before)
  const dt = lastFrameT ? Math.min(now - lastFrameT, 100) : 16;
  lastFrameT = real; frameDt = dt;
  if (document.hidden || erasing || cur || syncDraw || (relight && relight.build)) return;   // (tests hold the quality still)
  frameEma += (dt - frameEma) * 0.05;
  if (frameEma > 26) { slowFor++; fastFor = 0; } else if (frameEma < 15) { fastFor++; slowFor = 0; } else { slowFor = 0; fastFor = 0; }
  const next = slowFor > 90 && quality > 0.55 ? Math.max(0.55, quality - 0.15) : fastFor > 400 && quality < 1 ? Math.min(1, quality + 0.15) : quality;
  if (next !== quality) { quality = next; slowFor = fastFor = 0; frameEma = 16; relayout(); }
}
// v87: a frame in which nothing changed is not drawn (the picture used to be composed and laid on the screen again
// every frame, moving or not: over half of one processor's time for a still drawing). What is on screen is described
// by idleKey; three quiet frames in a row and the drawing stops, until something changes. As a safety net against a
// change this does not know of, the picture is still drawn twice a second.
// v89 (owner: 30 frames a second is the frame rate, with no other choice): at most about 30 frames a second, everything included.
let idleKey = '', quietN = 0, paintT = 0, halfT = 0;
export function frame(now) {
  requestAnimationFrame(frame);
  if (!ARR) return;
  if (!syncDraw) { if (now - halfT < 30) return; halfT = now; }   // v89: always (it was the Half frame rate preference)
  watchFrameRate(!syncDraw ? lastFrameT + (now - lastFrameT) / 2 : now, now);
  if (anim) stepRandomize(now);
  if (erasing) { erasing.p = unrot(erasing.screen); eraseAt(erasing.p); }
  { const S0 = visNow(), mc = modTick(beatAt(S0), S0); if (mc.space) applySpace(); if (mc.tone) applyTone(); if (mc.pattern) { groupsDirty = true; needsRebuild = true; } }
  if (needsRebuild && now - lastRebuildT > 120) { needsRebuild = false; lastRebuildT = now; rebuild(undefined, true); }
  if (trimAt && now > trimAt && !cur && !pending.length) { trimAt = 0; groupsDirty = true; }
  ensureCanvases();
  const S = visNow(), B = beatAt(S), rot = rotAt(B), W = geo.W, H = geo.H, cd = cellDims();
  // While the picture turns, re-light the still strokes now and then so the light stays put (only when that is cheap)
  stepHiddenCheck(now);
  if (groupsDirty && syncDraw) { renderGroups(rot); softWanted = false; }
  // v82: a full redraw waits for the test of what is covered (a few frames), so covered strokes are never drawn
  else if ((groupsDirty || (softWanted && !fade)) && !(relight && relight.build) && !(testFirst && hiddenAt && !cur && !erasing)) { softWanted = false; startBuild(rot); }
  if (pending.length && !groupsDirty) stepAppend();
  else if (relight) stepRelight(now);
  else if (!fade && lightNeeded && !world().render.fixedLight && rot !== litRot && Math.abs(mod(rot - litRot + Math.PI, TAU) - Math.PI) > 0.1) relight = { rot: rot + 0.03, i: 0, gi: 0, items: [], cur: null };
  if (fade && now - fade.t0 > 160) fade = null;
  { const R = world().render, rm = reduceMotion.matches;
    const busy = syncDraw || groupsDirty || softWanted || pending.length || relight || fade || hold || cur || erasing || anim || needsRebuild
      || (R.twinkle && !rm) || (R.film && !rm) || (preview && page === 'clips') || ITEMS.some(it => !it.canvas);
    const key = busy ? '' : [rot, cd ? scrollAt(B) + ':' + tileRot(B) + ':' + cd : 0, W, H, fb.width, fb.height, geo.wide, world().id, ITEMS.length, document.documentElement.className].join();
    if (busy || key !== idleKey) { quietN = 0; idleKey = key; }
    else if (++quietN > 3 && now - paintT < 500) return;
    paintT = now; }
  setComposeRot(rot);
  fctx.setTransform(1, 0, 0, 1, 0, 0); fctx.clearRect(0, 0, fb.width, fb.height);
  gctx.setTransform(1, 0, 0, 1, 0, 0); gctx.clearRect(0, 0, glowC.width, glowC.height); gctx.drawImage(glowS, 0, 0);
  const fa = fade ? clamp((now - fade.t0) / 160, 0, 1) : 1;
  let pulses = null;
  liveFrame();
  const still = reduceMotion.matches;   // reduced motion: live strokes hold still
  for (let j = 0; j < ITEMS.length; j++) {
    const it = ITEMS[j];
    if (it.canvas) {
      fctx.setTransform(1, 0, 0, 1, 0, 0);
      // Re-light: new over old
      if (fade && fade.old[j] && fade.old[j].canvas) { fctx.globalAlpha = 1; fctx.drawImage(fade.old[j].canvas, 0, 0); fctx.globalAlpha = fa; }
      fctx.drawImage(it.canvas, 0, 0); fctx.globalAlpha = 1;
      continue;
    }
    frameNorm(fctx, fb);
    if (MATS[it.s.color].dye) { drawDye(fctx, it.s, S); continue; }
    if (disOf(it.s)) { const lv = MATS[it.s.color].live; LNOW = { S, B, now }; if (drawDissolve(fctx, it.s, S, disSprite, fs(), lv ? disHold() : 0) !== false) continue; frameNorm(fctx, fb); }
    if (TOOL[it.s.tool].kind === 'static' && !MATS[it.s.color].live) continue;   // (Dissolve was just switched off: the still layers are on their way)
    if (MATS[it.s.color].live) { pulses = pulses || pulseFrame(S); drawLive(fctx, it.s, still ? 0 : S, still ? 0 : B, still ? 0 : now, pulses); continue; }
    const path = drawAnim(fctx, it.s, S, B);
    if (!path) continue;
    frameNorm(gctx, glowC); gctx.lineCap = 'round';
    const M = MATS[it.s.color];
    if (!M.glowA) continue;
    gctx.globalAlpha = M.glowA; gctx.strokeStyle = M.glow; gctx.lineWidth = bloomW(it.s);
    forCopies(gctx, () => gctx.stroke(path), it.s);
    gctx.globalAlpha = 1;
  }
  if (world().render.twinkle && !reduceMotion.matches) { frameNorm(fctx, fb); drawTwinkles(fctx, score.strokes, HIDDEN, S, score.mode === 'free' ? 7 : 0, dissolving() ? s => disOf(s) ? disU(s, S) : -1 : null); }
  frameNorm(fctx, fb);
  drawPreview(fctx, S, B, now);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
  setNorm(ctx);
  ctx.save();
  ctx.beginPath();
  if (geo.wide) ctx.rect(-W / 2 / geo.R, -H / 2 / geo.R, W / geo.R, H / geo.R); else ctx.arc(0, 0, 1, 0, TAU);
  ctx.fillStyle = discGrad; ctx.fill(); ctx.clip();
  if (world().render.space) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); drawSpaceBg(ctx, W, H); ctx.restore(); }
  if (world().render.bg === 'paper') { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); drawPaperBg(ctx, W, H); ctx.restore(); }
  if (world().render.bg === 'water') { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = waterBg(ctx, W, H); ctx.fillRect(0, 0, W, H); ctx.restore(); }
  if (world().render.bg === 'micro') { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); drawMicroBg(ctx, W, H); ctx.restore(); }
  drawGuides(B, rot);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (world().render.space && fb.width > 8) blitLayer(ctx, starLayer(), W, H, B, rot, cd);
  if (hold) blitHold(ctx, W, H, B, rot, 1);
  blitPicture(ctx, W, H, B, rot, cd, true); shownCd = cd; shownRot = rot;
  if (world().render.film) drawFilm(ctx, W, H, now, reduceMotion.matches);
  ctx.restore();
  setNorm(ctx);
  if (!geo.wide) { ctx.strokeStyle = '#262b3e'; ctx.lineWidth = 0.004; ctx.beginPath(); ctx.arc(0, 0, 1, 0, TAU); ctx.stroke(); }
  if (erasing) {
    ctx.save(); ctx.beginPath(); ctx.arc(erasing.screen.x, erasing.screen.y, effEraseR(), 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fill();
    ctx.shadowColor = 'rgba(236,232,220,0.8)'; ctx.shadowBlur = 10; ctx.strokeStyle = 'rgba(236,232,220,0.85)'; ctx.lineWidth = 0.005; ctx.stroke(); ctx.restore();
  }
  if (preview && page === 'clips') { const nc = $('nowCv'), nx = nc.getContext('2d'); nx.clearRect(0, 0, 128, 128); const s = Math.min(W, H); nx.drawImage(cv, (W - s) / 2, (H - s) / 2, s, s, 0, 0, 128, 128); }
}
// Water's backdrop: pale, a little brighter in the middle (kept per size)
let waterG = null, waterKey = '';
function waterBg(c, W, H) {
  if (waterKey !== W + 'x' + H) { waterKey = W + 'x' + H; waterG = c.createRadialGradient(W / 2, H * 0.46, 0, W / 2, H / 2, Math.max(W, H) * 0.62); waterG.addColorStop(0, '#f4f8fa'); waterG.addColorStop(0.7, '#e3ecf1'); waterG.addColorStop(1, '#cfdde6'); }
  return waterG;
}
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
// Put the composed picture (and its glow) on a screen-sized context: turned for free and kaleidoscope, tiled and
// scrolled for tiles. c's transform is kept as the base (identity for the screen, a scale for smaller targets).
// Space: the backdrop's stars go through the pattern like a stroke would (v30). They are drawn once per copy into a
// layer the size of the picture's, redrawn only when the pattern settings change, and placed like the picture.
const starC = document.createElement('canvas'), starX = starC.getContext('2d');
let starKey = '';
const STAR_DEPTH = [[0.14, 0.56, 0.85], [0.32, 0.32, 1.05], [0.58, 0.12, 1.45]];   // how much of the zoom each depth takes, its share of the stars, their size
function starLayer() {
  const key = [fb.width, fb.height, score.mode, score.copies, score.spiral, score.mirror, score.tiles, score.turns, score.fscale, score.fmirror].join();
  if (key === starKey) return starC;
  starKey = key;
  if (starC.width !== fb.width || starC.height !== fb.height) { starC.width = fb.width; starC.height = fb.height; }
  starX.setTransform(1, 0, 0, 1, 0, 0); starX.clearRect(0, 0, starC.width, starC.height); frameNorm(starX, starC);
  // v82: the sky answers Zoom, in three depths: far stars hardly move, near ones move most, and none as much as the drawing
  // in front of them. Zooming out draws them together and brings more in from the sides; zooming in spreads them. Their
  // size on screen changes only a little (they used to shrink with the drawing until they could not be seen). The copies
  // carry the drawing's zoom, so each depth takes it out again and puts its own in. About as many however many copies.
  const z = fs(), E = 1.15 / z, box = { _bb: [-E, -E, E, E] }, copies = Math.max(1, forCopies(starX, () => {}, box)), n = clamp(700 / copies, 30, 700);
  forCopies(starX, () => STAR_DEPTH.forEach(([p, share, big], i) => { const k = Math.pow(z, p); starX.save(); starX.scale(k / z, k / z); drawBgStars(starX, i, n * share, 1.15 / k, big * Math.pow(z, 0.18) / k); starX.restore(); }), box);
  return starC;
}
// Where the repeating cell lands on screen: scaled, slid (Slide) and, since v64, turned about the middle (Rotate)
const tileM = (img, cd, W, H, B) => new DOMMatrix().translateSelf(W / 2, H / 2).rotateSelf(tileRot(B) * 180 / Math.PI).translateSelf(0, -scrollAt(B) * geo.R).scaleSelf(geo.R * cd[0] / img.width, geo.R * cd[1] / img.height);
function blitLayer(c, img, W, H, B, rot, cd) {
  if (cd) {
    const pat = c.createPattern(img, 'repeat');
    pat.setTransform(tileM(img, cd, W, H, B));
    c.fillStyle = pat; c.fillRect(0, 0, W, H);
  } else { c.save(); c.translate(W / 2, H / 2); c.rotate(rot); c.drawImage(img, -img.width / 2, -img.height / 2); c.restore(); }
}
// The picture kept over a change of canvas size, where it was and still turning or sliding as the pattern does
let shownRot = 0;
function blitHold(c, W, H, B, rot, a) {
  if (hold.r0 === undefined) hold.r0 = hold.cd ? 0 : shownRot - rot;
  c.save(); c.globalAlpha = a; c.globalCompositeOperation = world().render.blend || 'source-over';
  if (hold.cd) { const pat = c.createPattern(holdC, 'repeat'); pat.setTransform(tileM(holdC, hold.cd, W, H, B)); c.fillStyle = pat; c.fillRect(0, 0, W, H); }
  else { const f = 2.12 * geo.R; c.translate(W / 2, H / 2); c.rotate(rot + hold.r0); c.drawImage(holdC, -f / 2, -f / 2, f, f); }
  c.restore();
}
function blitPicture(c, W, H, B, rot, cd, glow) {
  if (cd) {
    const sc = scrollAt(B);
    const fillPat = (img, alpha, op) => {
      const pat = c.createPattern(img, 'repeat');
      pat.setTransform(tileM(img, cd, W, H, B));
      c.globalAlpha = alpha; c.globalCompositeOperation = op; c.fillStyle = pat; c.fillRect(0, 0, W, H);
    };
    if (glow) fillPat(glowC, 0.32, 'lighter');
    fillPat(fb, 1, world().render.blend || 'source-over');
    c.globalAlpha = 1;
  } else {
    c.save();
    c.translate(W / 2, H / 2); c.rotate(rot);
    const F = fb.width;
    if (glow) { c.globalCompositeOperation = 'lighter'; c.globalAlpha = 0.32; c.drawImage(glowC, -F / 2, -F / 2, F, F); }
    c.globalAlpha = 1; c.globalCompositeOperation = world().render.blend || 'source-over';   // Water: dye darkens the water, as ink does paper
    c.drawImage(fb, -F / 2, -F / 2);
    c.restore();
  }
}
