// Input: drawing, erasing (works through copies and tile wrap), pointer handling
import { eraseTester, fs, tiled } from '../canvas/index.js';
import { isVisual } from './layout.js';
import { liveSound, rebuild, strokeAdded } from './settings.js';
import { setLiveStroke } from '../sound/arranger.js';
import { checkpoint, prefs, redoStack, score, takeId, ui, undoStack } from './state.js';
import { prepare, smoothStroke, snapStroke, speedN } from './stroke.js';
import { TOOL, brushSize, stampRadius } from './tools.js';
import { clamp } from './math.js';
import { stampPts } from '../render/stamps.js';
import { audioReady, beatAt, playing, rotAt, scrollAt, tileRot, sessionNow, startAudio, visNow, wantPlay } from './transport.js';
import { syncUI } from './ui.js';
import { optKind, optsFor } from './brushopts.js';
import { cv, geo, redrawSoon } from '../render/compose.js';
import { MATS } from '../styles/index.js';
import { world } from '../worlds/index.js';

export let cur = null, erasing = null;
// How much the line is smoothed, 0 to 1: all the way with the Smooth lines preference; otherwise the style's own
// built-in amount (Materials 1, Comic 0.35), or none
export const smoothAmt = () => prefs.smooth !== false ? 1 : world().render.smooth === true ? 1 : world().render.smooth || 0;
export function toScreen(e) {
  const r = cv.getBoundingClientRect(), k = cv.width / r.width;
  let x = (e.clientX - r.left - r.width / 2) * k / geo.R, y = (e.clientY - r.top - r.height / 2) * k / geo.R;
  const m = Math.hypot(x, y);
  if (m > 1) { x /= m; y /= m; }
  return { x, y };
}
export function unrot(v) {
  const B = beatAt(visNow());
  const k = fs();
  if (tiled()) { const a = -tileRot(B), c = Math.cos(a), s = Math.sin(a); return { x: (v.x * c - v.y * s) / k, y: (v.x * s + v.y * c + scrollAt(B)) / k }; }
  const a = -rotAt(B), c = Math.cos(a), s = Math.sin(a);
  return { x: (v.x * c - v.y * s) / k, y: (v.x * s + v.y * c) / k };
}
export const pressureOf = e => e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5;
export function addPoint(e) {
  const p = unrot(toScreen(e)), t = Math.max(e.timeStamp / 1000 - cur.t0, cur.pts[cur.pts.length - 1][2]);
  { const k = 1 - 0.75 * smoothAmt(); cur.sx += (p.x - cur.sx) * k; cur.sy += (p.y - cur.sy) * k; }   // Preferences: line smoothing off = the line follows the hand exactly
  const last = cur.pts[cur.pts.length - 1];
  if (Math.hypot(cur.sx - last[0], cur.sy - last[1]) > 0.003) cur.pts.push([cur.sx, cur.sy, t, pressureOf(e)]);
  hearSoFar(e.timeStamp);
}
// Sound while drawing: about five times a second the line so far is read into the music (still strokes only: a loop's
// timing is its whole gesture, and effect strokes make no notes of their own)
function hearSoFar(now) {
  if (!cur || cur.pts.length < 4 || cur.pts.length === cur.heardN || now - (cur.heardAt || 0) < 200) return;
  if (TOOL[TOOL[cur.tool].as || cur.tool].kind !== 'static' || MATS[cur.color].under || !audioReady) return;
  cur.heardAt = now; cur.heardN = cur.pts.length;
  if (cur.S0 == null) cur.S0 = sessionNow();
  const t = { id: cur.sid, tool: cur.tool, color: cur.color, tint: cur.tint, tint2: cur.tint2, size: cur.size, pt: cur.pt, pts: cur.pts.slice(), start: cur.S0, startBeat: Math.round(beatAt(cur.S0) * 4) / 4 };
  prepare(t); liveSound(t);
}
export function eraseAt(p) {
  const hit = eraseTester(p), next = [];
  let changed = false;
  for (const s of score.strokes) {
    // A stamp goes all at once, touched anywhere on its outline or in its middle
    if (TOOL[s.tool] && TOOL[s.tool].stamp) {
      const c = s._shape && s._shape.center;
      if (s.pts.some(hit) || (c && hit(c))) changed = true; else next.push(s);
      continue;
    }
    const keep = s.pts.map(pt => !hit(pt));
    if (keep.every(Boolean)) { next.push(s); continue; }
    changed = true;
    let run = [], at = 0;   // at: where the run starts in the stroke
    const flush = () => {
      let rl = 0;
      for (let i = 1; i < run.length; i++) rl += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
      if (run.length >= 3 && rl > 0.025) {
        const t0 = run[0][2];
        const piece = { id: next.some(x => x.id === s.id) ? takeId() : s.id, tool: s.tool, color: s.color, size: s.size, fx: s.fx, tint: s.tint, tint2: s.tint2, pts: run.map(q => [q[0], q[1], q[2] - t0, q[3]]), start: s.start, startBeat: s.startBeat,
          // seeded details (Space) stay where they were: the piece keeps the first stroke's seed and its place along it
          pt: s.pt, head: s.head, rel: s.rel, seed: s.seed == null ? s.id : s.seed, L0: (s.L0 || 0) + (s._L ? s._L[at] : 0), Lt: s.Lt || (s._L ? s._L[s._L.length - 1] : undefined) };   // Lt (v86): the whole stroke's length, so a piece keeps its stretch of a two-colour stroke
        if (!world().legacy) snapStroke(piece);
        prepare(piece); next.push(piece);
      }
      run = [];
    };
    s.pts.forEach((pt, i) => { if (keep[i]) { if (!run.length) at = i; run.push(pt); } else flush(); });
    flush();
  }
  if (changed) { score.strokes = next; erasing.touched = true; redrawSoon(); }
}
export function finishStroke(e, lost) {
  if (erasing && e.pointerId === erasing.id) {
    if (!erasing.touched) { undoStack.pop(); redoStack.push(...erasing.redo); }
    erasing = null; rebuild(undefined, true); syncUI(); return;
  }
  if (!cur || e.pointerId !== cur.id) return;
  if (cur.chain) { cur = null; syncUI(); return; }
  if (cur.stamp) { finishStamp(); return; }
  // v58: whatever happens below, the stroke in hand is let go (a stroke left in hand ignores every later touch)
  const c0 = cur;
  try { finishLine(e, lost); } finally { if (cur === c0) { cur = null; setLiveStroke(null); } }
}
function finishLine(e, lost) {
  const last = cur.pts[cur.pts.length - 1], p = lost ? { x: last[0], y: last[1] } : unrot(toScreen(e));
  const t = Math.max(e.timeStamp / 1000 - cur.t0, last[2]);
  if (Math.hypot(p.x - last[0], p.y - last[1]) > 0.002) cur.pts.push([p.x, p.y, t, pressureOf(e)]);
  const pts = cur.pts.length > 2 && smoothAmt() > 0 ? smoothStroke(cur.pts, cur.size, smoothAmt()) : cur.pts;
  const S = sessionNow();
  const s = { id: cur.sid, tool: TOOL[cur.tool].as || cur.tool, head: cur.tool === 'trace' || undefined, pt: cur.pt, color: cur.color, size: cur.size, fx: MATS[cur.color].live ? score.fx : undefined, tint: cur.tint, tint2: cur.tint2, rel: MATS[cur.color].dye || score.dissolve ? S : undefined, pts, start: S, startBeat: Math.round(beatAt(S) * 4) / 4 };
  cur = null; setLiveStroke(null);
  if (!world().legacy) snapStroke(s);
  prepare(s);
  checkpoint();
  score.strokes.push(s);
  strokeAdded(s); syncUI();
}
// One bead of a run: what the hand was doing there decides it. Slow gives round and large, faster gives more
// corners and smaller (circle, hexagon, square, triangle, star); it is turned to face along the line. Nothing random.
const BEADS = ['circle', 'hexagon', 'square', 'triangle', 'star'];
function layBead(p, speed, rot) {
  const v = speedN(speed), shape = BEADS[Math.min(4, Math.floor(v * 5.5))], r = Math.max(0.012, cur.r0 * (1.5 - 0.9 * v)), S = sessionNow();
  const s = { id: takeId(), tool: shape, color: cur.color, size: clamp(r * 40, 1.5, 24), pts: stampPts(shape, p.x, p.y, r, rot), start: S, startBeat: Math.round(beatAt(S) * 4) / 4 };
  prepare(s); score.strokes.push(s); strokeAdded(s);
  cur.r = r; cur.k++;
}
function finishStamp() {
  const S = sessionNow();
  const s = { id: takeId(), tool: cur.tool, color: cur.color, size: clamp(cur.r * 40, 1.5, 24), pts: stampPts(cur.stamp, cur.cx, cur.cy, cur.r, cur.rot), start: S, startBeat: Math.round(beatAt(S) * 4) / 4 };
  cur = null;
  prepare(s);
  checkpoint();
  score.strokes.push(s);
  strokeAdded(s); syncUI();
}
// Drawing and erasing on the canvas; sound starts with the first touch anywhere
export function initInput() {
  cv.addEventListener('pointerdown', e => {
    // v58: a first finger going down means no other finger is on the screen, so a stroke still in hand has lost its
    // lift (it would block all drawing from here on): finish it where it stands
    if ((cur || erasing) && e.isPrimary && e.pointerType !== 'mouse' && e.pointerId !== (cur || erasing).id) finishStroke({ pointerId: (cur || erasing).id, timeStamp: e.timeStamp, pointerType: e.pointerType }, true);
    if (cur || erasing || isVisual()) return;
    try { cv.setPointerCapture(e.pointerId); } catch (err) {}
    const sc = toScreen(e), p = unrot(sc);
    if (ui.tool === 'erase') {
      erasing = { id: e.pointerId, p, screen: sc, touched: false, redo: redoStack.slice() };
      checkpoint();
      eraseAt(p);
    } else if (TOOL[ui.tool].chain) {
      // Beads (Geometric): shapes are laid along the line as it is drawn. One undo step for the whole run.
      checkpoint();
      cur = { id: e.pointerId, chain: true, tool: ui.tool, color: ui.color, r0: stampRadius(ui.brushV) / fs(), lx: p.x, ly: p.y, lt: e.timeStamp / 1000, r: 0, k: 0, pts: [] };
      layBead(p, 0, -Math.PI / 2);
    } else if (TOOL[ui.tool].stamp) {
      // Stamp: a tap places it at the size bar's size; dragging sets its size and turns it to point at the finger
      cur = { id: e.pointerId, stamp: TOOL[ui.tool].stamp, tool: ui.tool, color: ui.color, cx: p.x, cy: p.y, r: stampRadius(ui.brushV) / fs(), rot: -Math.PI / 2, moved: false, pts: [] };
    } else cur = { id: e.pointerId, sid: takeId(), pt: optKind(MATS[ui.color]) ? { ...optsFor(optKind(MATS[ui.color])) } : undefined, tool: ui.tool, color: ui.color, tint: world().colors && !MATS[ui.color].noTint ? ui.tint : undefined, tint2: MATS[ui.color].two || (MATS[ui.color].grad && ui.two && world().two) ? ui.tint2 : undefined, size: brushSize(MATS[ui.color].noSize ? 70.6 : ui.brushV) / fs(), pts: [[p.x, p.y, 0, pressureOf(e)]], t0: e.timeStamp / 1000, sx: p.x, sy: p.y };
    e.preventDefault();
  });
  cv.addEventListener('pointermove', e => {
    if (cur && cur.chain && e.pointerId === cur.id) {
      const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (list.length ? list : [e])) {
        const p = unrot(toScreen(ev)), d = Math.hypot(p.x - cur.lx, p.y - cur.ly), t = ev.timeStamp / 1000;
        if (d < cur.r * 2.15 + cur.r0 * 0.5) continue;   // far enough from the last one that they just clear each other
        layBead(p, d / Math.max(t - cur.lt, 0.008), Math.atan2(p.y - cur.ly, p.x - cur.lx));
        cur.lx = p.x; cur.ly = p.y; cur.lt = t;
      }
    } else if (cur && cur.stamp && e.pointerId === cur.id) {
      const p = unrot(toScreen(e)), d = Math.hypot(p.x - cur.cx, p.y - cur.cy);
      if (d > 0.012) cur.moved = true;
      if (cur.moved) { cur.r = Math.max(d, 0.012); cur.rot = Math.atan2(p.y - cur.cy, p.x - cur.cx); }
    } else if (cur && e.pointerId === cur.id) {
      const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (list.length ? list : [e])) addPoint(ev);
    } else if (erasing && e.pointerId === erasing.id) {
      erasing.screen = toScreen(e); erasing.p = unrot(erasing.screen); eraseAt(erasing.p);
    }
    e.preventDefault();
  });
  cv.addEventListener('pointerup', finishStroke);
  cv.addEventListener('pointercancel', finishStroke);
  cv.addEventListener('lostpointercapture', e => { if ((cur && e.pointerId === cur.id) || (erasing && e.pointerId === erasing.id)) finishStroke(e, true); });
  // Sound starts with the first touch anywhere, except on the sound button itself
  // (also on touchend, click and keys: an iPhone only lets sound begin when a touch ends)
  for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) document.addEventListener(type, e => { if (!audioReady && wantPlay && !(e.target.closest && e.target.closest('#playBtn'))) startAudio(); }, true);
}
