// Knobs: drawn like a stroke, thin at zero and thick at full (the ring grows thicker with value)
import { COPIES, TURNS } from '../canvas/index.js';
import { $ } from './dom.js';
import { clamp } from './math.js';
import { rebuild } from './settings.js';
import { MIX_DEF, checkpoint, gv, live, mix, prefs, savePrefs, score, sv, ui } from './state.js';
import { modOn } from './mod.js';
import { syncUI } from './ui.js';
import { redrawSoon } from '../render/compose.js';
import { applySpace, applyTone, applyVolumes } from '../sound/graph.js';
import { accent, world } from '../worlds/index.js';
import { MATS } from '../styles/index.js';
import { OPTS, optKind, optsFor } from './brushopts.js';

export function ringPath(f0, f1) {
  const n = Math.max(2, Math.ceil((f1 - f0) * 60)), r = 17, out = [], inn = [];
  const wAt = f => 0.6 + 5.4 * f, pt = (a, rr) => [22 + rr * Math.sin(a), 22 - rr * Math.cos(a)];
  for (let i = 0; i <= n; i++) {
    const f = f0 + (f1 - f0) * i / n, a = (-135 + 270 * f) * Math.PI / 180, w = wAt(f);
    out.push(pt(a, r + w / 2)); inn.push(pt(a, r - w / 2));
  }
  const fmt = q => q[0].toFixed(2) + ' ' + q[1].toFixed(2);
  const [cx, cy] = pt((-135 + 270 * f1) * Math.PI / 180, r);
  return { d: 'M' + out.map(fmt).join('L') + 'L' + inn.reverse().map(fmt).join('L') + 'Z', cx, cy, cr: wAt(f1) / 2 };
}
export const TRACK_D = ringPath(0, 1);
export function knob(el, o) {
  el.innerHTML = `<svg viewBox="0 0 44 44" aria-hidden="true"><g fill="#232839"><path d="${TRACK_D.d}"/><circle cx="${TRACK_D.cx}" cy="${TRACK_D.cy}" r="${TRACK_D.cr}"/></g><g class="ka"><path/><circle/></g></svg><span class="kv"></span>`;
  const ka = el.querySelector('.ka'), kp = ka.querySelector('path'), kc = ka.querySelector('circle'), kv = el.querySelector('.kv');
  const off = () => el.getAttribute('aria-disabled') === 'true';
  const isInt = () => typeof o.int === 'function' ? o.int() : !!o.int, pxOf = () => typeof o.px === 'function' ? o.px() : o.px;
  const k = {
    draw() {
      const [lo, hi] = o.range(), v = o.get();
      // smooth: the ring follows the finger, not the steps (so a knob with three settings looks like any other)
      if (pos == null || (isInt() ? Math.round(pos) !== v : Math.abs(pos - v) > 1e-6)) pos = v;
      const f = clamp(((o.smooth ? clamp(pos, lo, hi) : v) - lo) / ((hi - lo) || 1), 0, 1);
      const rp = ringPath(0, Math.max(f, 0.001));
      kp.setAttribute('d', rp.d); kc.setAttribute('cx', rp.cx); kc.setAttribute('cy', rp.cy); kc.setAttribute('r', rp.cr);
      { const c = o.color ? o.color(v) : '#ece8dc'; ka.setAttribute('fill', c); ka.style.color = c; }   // (colour too: the soft look's glow reads it)
      kv.textContent = o.plain ? '' : o.fmt(v);
      el.setAttribute('aria-valuenow', o.fmt(v));
    },
  };
  let pos = null;
  const put = v => {
    const [lo, hi] = o.range();
    v = clamp(v, lo, hi);
    if (isInt()) v = Math.round(v);
    if (v === o.get()) return;
    o.set(v); k.draw();
  };
  let drag = null, lastTap = 0;
  // Double tap (or double click): back to the default, where there is one
  const reset = () => { const d = o.def ? o.def() : null; if (d == null) return false; o.onStart && o.onStart(); put(d); o.onEnd && o.onEnd(); return true; };
  el.addEventListener('pointerdown', e => { if (off()) return; const now = performance.now(); if (now - lastTap < 330 && reset()) { lastTap = 0; drag = null; e.preventDefault(); return; } lastTap = now; drag = { id: e.pointerId, y: e.clientY, x: e.clientX, v: o.get(), started: false, held: true }; try { el.setPointerCapture(e.pointerId); } catch (err) {} e.preventDefault(); });
  el.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    // v77: a touch has to travel before a knob answers, so a finger resting on one or brushing past leaves it alone
    if (drag.held) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return; drag.held = false; drag.x = e.clientX; drag.y = e.clientY; return; }
    const [lo, hi] = o.range(), nv = drag.v + ((e.clientX - drag.x) - (e.clientY - drag.y)) * (hi - lo) / pxOf();
    if (!drag.started && (isInt() ? Math.round(nv) !== drag.v : Math.abs(nv - drag.v) > 0.004)) { drag.started = true; o.onStart && o.onStart(); }
    if (drag.started) { pos = nv; put(nv); if (o.smooth) k.draw(); }
  });
  const end = () => { if (drag) { if (drag.started) o.onEnd && o.onEnd(); drag = null; } };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', e => {
    if (off()) return;
    const [lo, hi] = o.range(), u = isInt() ? 1 : (hi - lo) / 50;
    const step = { ArrowUp: u, ArrowRight: u, ArrowDown: -u, ArrowLeft: -u, PageUp: u * 5, PageDown: -u * 5 }[e.key];
    if (step != null) { o.onStart && o.onStart(); put(o.get() + step); o.onEnd && o.onEnd(); e.preventDefault(); }
  });
  k.draw();
  return k;
}
export const mixKnobs = {};
export const P1 = { free: ['fscale', 0, 100, 'Zoom', v => Math.round(v)], kaleido: ['copies', 0, COPIES.length - 1, 'Copies', v => COPIES[v]], tiles: ['tiles', 2, 6, 'Tiles', v => v] };
export const P2 = { kaleido: ['spiral', 0, 1, 'Spiral', v => Math.round(v * 100), false], tiles: ['turns', 0, TURNS.length - 1, 'Turns', v => TURNS[v], true] };
P2.free = P2.kaleido;
// Each world caps how far the pattern knobs go (see worlds/index.js)
const capped = (mode, key, r) => {
  const L = world().limits;
  return key === 'copies' ? [r[0], Math.min(r[1], L.copies)] : key === 'tiles' ? [r[0], Math.min(r[1], L.tiles)] : key === 'turns' ? [r[0], Math.min(r[1], L.turns)] : r;
};
export const pm = () => score.mode;
export let pk1, pk2, pk3, pk4, ptKnob;
export const tubeKnobs = [];
// The four sound knobs, the two level knobs, and the two pattern knobs
export function initKnobs() {
  for (const [id, key, onChange, col] of [['knDensity', 'density', () => {}, '#62c6ff'], ['knProb', 'prob', () => {}, '#f58bc0'], ['knSpace', 'space', () => applySpace(), '#5fe6c0'], ['knTone', 'tone', () => applyTone(), '#ffd76b']]) {
    mixKnobs[key] = knob($(id), {
      range: () => [0, 1], px: 170, def: () => MIX_DEF[key],
      get: () => mix[key], set: v => { mix[key] = v; if (!modOn(key)) live[key] = v; onChange(); },
      fmt: v => Math.round(v * 100),
      color: () => col,
    });
  }
  for (const [id, key] of [['volDrums', 'volDrums']]) knob($(id), {   // (v59: the Synths level knob is gone)
    range: () => [0, 100], px: 160, def: () => 80, get: () => prefs[key], set: v => { prefs[key] = Math.round(v); applyVolumes(); savePrefs(); },
    fmt: v => Math.round(v), color: () => '#ece8dc',
  });
  // v58: a level per track (the ones the map has: syncTracks in ui.js)
  for (const k of ['lead', 'bass', 'seq', 'chord', 'swell']) knob($('trk-' + k), {
    range: () => [0, 100], px: 160, def: () => 80, get: () => (prefs.trk || {})[k] ?? 80, set: v => { prefs.trk = { ...prefs.trk, [k]: Math.round(v) }; applyVolumes(); savePrefs(); },
    fmt: v => Math.round(v), color: () => '#ece8dc',
  });
  pk1 = knob($('pk1'), {
    range: () => capped(pm(), P1[pm()][0], P1[pm()].slice(1, 3)), smooth: true, plain: true, int: true, px: () => pm() === 'kaleido' ? 140 : pm() === 'free' ? 220 : 90, def: () => pm() === 'free' ? 50 : world().start[P1[pm()][0]],
    get: () => gv(P1[pm()][0]),
    set: v => { sv(P1[pm()][0], v); redrawSoon(); },
    fmt: v => P1[pm()][4](v),
    color: accent, onStart: checkpoint, onEnd: () => { rebuild(); syncUI(); },
  });
  pk2 = knob($('pk2'), {
    range: () => capped(pm(), P2[pm()][0], P2[pm()].slice(1, 3)), smooth: true, plain: true, int: () => P2[pm()][5], px: () => pm() === 'kaleido' ? 160 : 90, def: () => pm() === 'kaleido' ? 0 : world().start.turns,
    get: () => gv(P2[pm()][0]),
    set: v => { sv(P2[pm()][0], P2[pm()][5] ? v : Math.round(v * 100) / 100); redrawSoon(); },
    fmt: v => P2[pm()][4](v),
    color: accent, onStart: checkpoint, onEnd: () => { rebuild(); syncUI(); },
  });
  // Brush options (Glitch): the Variety knob, for whichever brush is in hand
  ptKnob = knob($('ptVary'), { range: () => [0, 100], smooth: true, plain: true, int: true, px: 150, def: () => { const k = optKind(MATS[ui.color]); return k ? OPTS[k].def.vary : 50; }, get: () => { const o = optsFor(optKind(MATS[ui.color])); return o ? o.vary : 50; }, set: v => { const o = optsFor(optKind(MATS[ui.color])); if (o) o.vary = v; }, fmt: v => Math.round(v), color: accent });
  // Tube (Tubes style): the four look knobs. A turn changes the next stroke; the brush swatch shows the result.
  for (const k of ['shade', 'gloss', 'sheen']) tubeKnobs.push(knob($('tk-' + k), { range: () => [0, 100], smooth: true, plain: true, int: true, px: 150, def: () => OPTS.tube.def[k], get: () => optsFor('tube')[k], set: v => { optsFor('tube')[k] = Math.round(v / 5) * 5; syncUI(); }, fmt: v => Math.round(v), color: accent }));
  // Dye (Water): how fast the next line dissolves, and how hard the water stirs it
  for (const k of ['rate', 'turb']) tubeKnobs.push(knob($('dk-' + k), { range: () => [0, 100], smooth: true, plain: true, int: true, px: 150, def: () => OPTS.dye.def[k], get: () => optsFor('dye')[k], set: v => { optsFor('dye')[k] = Math.round(v); }, fmt: v => Math.round(v), color: accent }));
  // Size in kaleidoscope and tiles (in free mode the first knob is Size)
  // Rate (Glitch): how fast Loop and Trace strokes go round. 100 = as drawn, 1 = slowest (see loopSlow in state.js)
  pk4 = knob($('pk4'), { range: () => [1, 100], smooth: true, int: true, px: 200, def: () => 100, get: () => gv('lrate') == null ? 100 : gv('lrate'), set: v => { sv('lrate', v); rebuild(); }, fmt: v => Math.round(v), color: accent, onStart: checkpoint, onEnd: () => { rebuild(); syncUI(); } });
  pk3 = knob($('pk3'), {
    range: () => [0, 100], smooth: true, plain: true, int: true, px: 220, def: () => 50,
    get: () => gv('fscale'), set: v => { sv('fscale', v); redrawSoon(); },
    fmt: v => Math.round(v),
    color: accent, onStart: checkpoint, onEnd: () => { rebuild(); syncUI(); },
  });
}
