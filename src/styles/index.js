// All materials, in swatch order. One light for the whole picture (up and to the left on screen); every copy is shaded
// for where it sits, so a turned or mirrored copy is lit from the same side as the original.
// Keyed layers (string k) are extra pieces made for a material: bubbles, leaves, flowers (see extraPieces in render/shapes.js).
import { tint, toRgb } from '../core/color.js';
import { liquidMetal, creams, softCloud, slimeMat } from './realistic.js';
import { gradCols, comics, comicCloud, inkHatch, drips, flowerVine } from './comic.js';
import { pixels, shapes, neons } from './retired.js';
import { sprays } from './graffiti.js';
import { flats } from './flat.js';
import { glyphMats } from './code.js';
import { plants } from './garden.js';
import { signals } from './signal.js';
import { spaceMats, spaceMats2 } from './space.js';
import { pop } from './comic.js';
import { nodes } from './signal.js';
import { screentone, brushInk } from './comic.js';
import { solids, lineMats, underMats } from './signal.js';
import { microMats } from './micro.js';
import { clay, glass, wax, pearl, brushed, rubber } from './realistic.js';
import { flatGreen } from './flat.js';
import { vineFlowers } from './garden.js';
import { tube, pasteChrome, pasteMatte, pastePearl } from './realistic.js';
import { foam, jelly, fur, mochi, honey, wool } from './realistic.js';
import { dye } from './water.js';
import { paints } from './comic.js';

// New materials are only ever appended: a stroke stores its material as an index into this list (clips depend on it)
export const MATS = [liquidMetal, ...creams, ...comics, comicCloud, inkHatch, ...drips, softCloud, slimeMat, flowerVine,
  ...pixels, ...shapes, ...neons, ...sprays, ...flats, ...glyphMats, ...plants, ...signals, ...spaceMats, pop, nodes, screentone, brushInk, solids, ...lineMats, ...underMats, ...microMats, clay, glass, wax, pearl, brushed, rubber, flatGreen, ...vineFlowers, tube, foam, jelly, fur, mochi, honey, wool, dye, pasteChrome, pasteMatte, pastePearl, ...spaceMats2, ...paints];
export const matIndex = name => { const i = MATS.findIndex(m => m.name === name); if (i < 0) throw new Error('No material ' + name); return i; };
for (const M of MATS) { M.ops = M.make();
  // Moving strokes are redrawn every frame, so they use crisp layers instead of the costly blurred ones
  M.animOps = M.ops.filter(o => typeof o.k !== 'string').map(o => o.t === 'drop' ? { ...o, hard: true, a: o.a * 0.6 } : o.blur ? { ...o, blur: 0 } : o); M.ks = [...new Set(M.ops.filter(o => typeof o.k === 'number').map(o => o.k).concat(M.ops.filter(o => o.k0).map(o => o.k0), 1))]; M.cost = M.ops.reduce((a, o) => a + (o.blur || o.t === 'drop' ? 4 : 1), 0); M.light = tint(M.accent, 0.6);
  // Lit: the look depends on where the light is (layers slid toward it, drop shadows). Only lit strokes need re-lighting
  // while the picture turns; flat, glyph and garden materials just turn with the picture.
  M.lit = M.ops.some(o => o.t === 'drop' || !!o.off); }
export const PALETTE = MATS.map(m => m.accent);
// Tabs with separate brush and colour pickers (Comic, Glitch) store the colour on the stroke (s.tint).
// The colour a stroke shows in, and its op list (tintable materials build one per colour, cached)
export const colorOf = s => s.tint || MATS[s.color].accent;
export function opsOf(s) {
  const M = MATS[s.color];
  if (M.paramOps && s.pt && s.pt.shade != null) {
    // Tube (v42): the look comes from the stroke's own knob settings; one op list per colour and setting, kept
    const key = (s.tint || M.accent) + '|' + s.pt.shade + '|' + s.pt.gloss + '|' + s.pt.depth + '|' + s.pt.sheen, cache = M._params || (M._params = new Map());
    if (!cache.has(key)) { if (cache.size > 300) cache.clear(); cache.set(key, M.paramOps(s.tint || M.accent, s.pt)); }
    return cache.get(key);
  }
  if (M.grad && s.tint2 && s.tint && s._grad) {   // v86: a Paint stroke that runs from one colour to another
    const key = s.tint + s.tint2, cache = M._grads || (M._grads = new Map());
    if (!cache.has(key)) { if (cache.size > 200) cache.clear(); cache.set(key, M.gradOps(gradCols(s.tint, s.tint2))); }
    return cache.get(key);
  }
  if (M.two && s.tint) {   // v85, Paint's Two-color: one op list per pair of colours
    const key = s.tint + s.tint2, cache = M._pairs || (M._pairs = new Map());
    if (!cache.has(key)) { if (cache.size > 300) cache.clear(); cache.set(key, M.tintOps(s.tint, s.tint2)); }
    return cache.get(key);
  }
  if (!s.tint || !M.tintOps) return M.ops;
  const cache = M._tints || (M._tints = new Map());
  if (!cache.has(s.tint)) cache.set(s.tint, M.tintOps(s.tint));
  return cache.get(s.tint);
}
// The stroke's colour as the music hears it: the material's place in MATS, moved on by the picked colour's hue where
// the tab has a colour picker (v25: in v24 a picked colour changed nothing in the music). 12 hue steps, then pale and
// dark greys. Drawings without a picked colour sound exactly as before.
const tintSteps = new Map();
function tintStep(c) {
  let k = tintSteps.get(c);
  if (k === undefined) {
    const [r, g, b] = toRgb(c).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 0.12) k = mx > 0.5 ? 12 : 13;
    else { const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; k = Math.floor(h * 2) % 12; }
    tintSteps.set(c, k);
  }
  return k;
}
// Tube strokes (v42): each of the four look knobs counts as below or above its middle, so a stroke's settings move it
// on by 0 to 15 places, as a choice among sixteen brushes would
const tubeStep = p => p && p.shade != null ? (p.shade >= 50 ? 1 : 0) + (p.gloss >= 50 ? 2 : 0) + (p.depth < 50 ? 4 : 0) + (p.sheen >= 50 ? 8 : 0) : 0;
// v46: the Tubes knobs no longer count as a choice among sixteen brushes; each map reads them in its own way (tubeFeed in arranger.js)
// v85: a second colour (Paint's Two-color) is heard too, counted twice so that swapping the two is a different choice
export const toneIdx = s => s.tint ? s.color + tintStep(s.tint) + (s.tint2 ? 2 * tintStep(s.tint2) : 0) : s.color;
