// Drawbar: a generative music instrument where the drawing is the score.
// Entry point. Set-up runs in the same order as the original single-file version.
import { $ } from './core/dom.js';
import { initInput } from './core/input.js';
import { initKnobs } from './core/knobs.js';
import { initSizeBar } from './core/sizebar.js';
import { initClips } from './core/clips.js';
import { initExport } from './core/export.js';
import { initControls, applyView, syncUI } from './core/ui.js';
import { layout } from './core/layout.js';
import { initMod } from './core/modui.js';
import { playing, lastEnd, setLastEnd, sessionNow } from './core/transport.js';
import { rearrange } from './sound/arranger.js';
import { applySettings, dyeStep, switchWorld } from './core/settings.js';
import { tempoPool } from './sound/maps.js';
import { prefs, savePrefs, snap, ui } from './core/state.js';
import { TABS, world } from './worlds/index.js';
import { MATS } from './styles/index.js';
import { pickAt } from './core/colorfield.js';
import { schedule } from './sound/scheduler.js';
import { frame } from './render/compose.js';

initInput();
initKnobs();
initSizeBar();
initClips();
initExport();
initControls();
initMod();

rearrange();
{
  let pend = 0;
  const ro = new ResizeObserver(() => { if (!pend) pend = requestAnimationFrame(() => { pend = 0; layout(); }); });
  for (const id of ['app', 'topArea', 'drawPane', 'playPane']) ro.observe($(id));
}
// Reopen the style tab used last time
// (once, the first time v27 runs, everyone starts in Paint, the new default)
if (!prefs.paint27) { prefs.paint27 = true; prefs.world = 'paint'; savePrefs(); }
// v64: every visit opens in a style, with a brush and a colour, picked by chance (the dice's kind of randomness).
// Never an effect brush: those only do something once there is a picture under them.
switchWorld(TABS[Math.floor(Math.random() * TABS.length)].id);
{ const w = world(), ok = w.matIdx.filter(i => !MATS[i].under);
  if (ok.length) ui.color = ok[Math.floor(Math.random() * ok.length)];
  if (w.colors) ui.tint = pickAt(Math.random(), 0.3 + 0.3 * Math.random()); }
// A different map every visit (the dice's kind of randomness: it only picks which map)
{ const map = Math.floor(Math.random() * 1000), tp = tempoPool(map); applySettings({ ...snap().set, map, tempo: tp[Math.floor(Math.random() * tp.length)] }); }   // v52: and a tempo, 62 to 149 as the dice give
applyView();
layout();
syncUI();
requestAnimationFrame(frame);
// v64: the scheduler's tick comes from a worker, whose timer a browser does not slow down when the page is in the
// background (a page's own timers drop to about one a second there). Where a worker is refused, the page's timer.
{ let iv = 0; const tick = () => { dyeStep(); schedule(); }, own = () => { if (!iv) iv = setInterval(tick, 25); };
  try {
    const wk = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 25)'], { type: 'text/javascript' })));
    wk.onmessage = tick; wk.onerror = () => { wk.terminate(); own(); };
    setInterval(tick, 1000);   // a safety net, should the worker ever fall silent
  } catch (e) { own(); } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && playing) setLastEnd(Math.max(lastEnd, sessionNow())); });
