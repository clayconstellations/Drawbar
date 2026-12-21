// Realistic materials: soft, blurred shading (costly: each S layer is a blurred shadow draw, about 4x a plain fill)
import { tint, shade, toRgb, rgbStr } from '../core/color.js';
import { F, S, CLIP, END, SOFTDROP, STROKE } from '../render/ops.js';
import { rgba } from '../core/color.js';

// For lines: soft bands that follow the line, so it reads as a rounded tube
export const metal = () => [SOFTDROP(0.5), F(1, '#949ca8'), CLIP, S(1, '#2c3138', 0.12, 0.35), S(0.86, '#727a86', 0.2, 0.5), S(0.62, '#bcc3cb', 0.3, 0.45), S(0.4, '#e2e5e9', 0.38, 0.4, 0.9), S(0.28, '#2a2f36', -0.2, 0.3, 0.45), S(0.2, '#f5f6f8', 0.46, 0.4, 0.75), END];
export const cream = c => () => [SOFTDROP(0.35), F(1, tint(c, 0.12)), CLIP, S(1, shade(c, 0.3), 0.1, 0.35), S(0.9, shade(c, 0.12), 0.18, 0.5), S(0.68, c, 0.27, 0.5), S(0.45, tint(c, 0.18), 0.36, 0.45), S(0.25, tint(c, 0.38), 0.45, 0.4, 0.65), END];
export const slime = () => [SOFTDROP(0.4), F(1, '#2f6b12'), CLIP, S(1, '#4f9a1a', 0.1, 0.4), S(0.85, '#79c832', 0.2, 0.5), S(0.6, '#a8e05a', 0.3, 0.45), F('bub', '#c8f28e', 0, 0.6), F('bubHi', '#ffffff', 0, 0.85), S(0.3, '#e9ffd0', 0.4, 0.35, 0.8), S('hi', '#ffffff', 0.5, 0.12, 0.9), END];
export const softPuffs = (dark, a, b, c2, hi) => () => [SOFTDROP(0.3), F(1, dark), CLIP, S(1, a, 0.12, 0.5), S(1, b, 0.32, 0.6), S(1, c2, 0.58, 0.6), S(1, hi, 0.85, 0.5, 0.8), END];

export const liquidMetal = { name: 'Liquid metal', accent: '#c9ced6', glow: '#b9c6da', glowA: 0.12, make: metal,
  swatch: 'radial-gradient(circle at 36% 32%, #f2f4f7 0 6%, #aab1ba 22%, #5c646f 48%, #1f2329 70%, #7d8692 100%)' };
export const creams = [['Strawberry', '#f39bbd'], ['Lemon', '#f7da7a'], ['Mint', '#94ddc6'], ['Blueberry', '#98bff0']].map(([name, c]) => ({
  name, accent: c, glow: c, glowA: 0.06, make: cream(c),
  swatch: `radial-gradient(circle at 36% 32%, ${tint(c, 0.38)} 0 8%, ${tint(c, 0.15)} 24%, ${c} 50%, ${shade(c, 0.3)} 100%)` }));
export const softCloud = { name: 'Cloud', accent: '#e8eef6', glow: '#dfe8f5', glowA: 0.08, make: softPuffs('#8ea3bf', '#b9c8dc', '#dbe4f0', '#f2f6fb', '#ffffff'), puffs: 'cloud',
  swatch: 'radial-gradient(circle at 30% 46%, #f2f6fb 0 18%, #b9c8dc 30%, transparent 32%), radial-gradient(circle at 60% 40%, #fff 0 18%, #dbe4f0 32%, transparent 34%), radial-gradient(circle at 50% 62%, #f2f6fb 0 20%, #8ea3bf 40%, transparent 42%)' };
export const slimeMat = { name: 'Slime', accent: '#79c832', glow: '#a8e05a', glowA: 0.25, make: slime, extra: 'slime',
  swatch: 'radial-gradient(circle at 62% 64%, #c8f28e 0 10%, transparent 12%), radial-gradient(circle at 34% 30%, #fff 0 8%, transparent 10%), radial-gradient(circle at 50% 50%, #a8e05a 0 30%, #79c832 50%, #2f6b12 90%)' };

// ----- Brush and colour picked separately in the Materials style (v28). One colour in, the whole material out.
const metalT = c => [SOFTDROP(0.5), F(1, shade(c, 0.3)), CLIP, S(1, shade(c, 0.8), 0.12, 0.35), S(0.86, shade(c, 0.45), 0.2, 0.5), S(0.62, tint(c, 0.3), 0.3, 0.45), S(0.4, tint(c, 0.65), 0.38, 0.4, 0.9), S(0.28, shade(c, 0.82), -0.2, 0.3, 0.45), S(0.2, tint(c, 0.9), 0.46, 0.4, 0.75), END];
const slimeT = c => [SOFTDROP(0.4), F(1, shade(c, 0.6)), CLIP, S(1, shade(c, 0.25), 0.1, 0.4), S(0.85, c, 0.2, 0.5), S(0.6, tint(c, 0.3), 0.3, 0.45), F('bub', tint(c, 0.5), 0, 0.6), F('bubHi', '#ffffff', 0, 0.85), S(0.3, tint(c, 0.8), 0.4, 0.35, 0.8), S('hi', '#ffffff', 0.5, 0.12, 0.9), END];
const cloudT = c => softPuffs(shade(c, 0.5), shade(c, 0.22), c, tint(c, 0.25), tint(c, 0.6))();   // v51: more of the picked colour (the body was nearly white)
const ball = (c, a, b) => `radial-gradient(circle at 36% 32%, ${a} 0 8%, ${c} 46%, ${b} 100%)`;
liquidMetal.label = 'Metal'; liquidMetal.tintOps = metalT;
liquidMetal.swatchFor = c => `radial-gradient(circle at 36% 32%, ${tint(c, 0.9)} 0 6%, ${tint(c, 0.3)} 22%, ${shade(c, 0.45)} 48%, ${shade(c, 0.82)} 70%, ${shade(c, 0.3)} 100%)`;
creams[0].label = 'Cream'; creams[0].tintOps = c => cream(c)(); creams[0].swatchFor = c => ball(c, tint(c, 0.4), shade(c, 0.3));
softCloud.label = 'Cloud'; softCloud.tintOps = cloudT;
softCloud.swatchFor = c => {
  // v73: one round puff: a lit disc with small puffs all round its edge, the ones on the far side in shadow
  const body = `radial-gradient(ellipse 24% 24% at 41% 39%, ${tint(c, 0.65)} 0, ${rgba(tint(c, 0.3), 0)} 100%), radial-gradient(ellipse 37% 37% at 50% 50%, ${tint(c, 0.12)} 0 55%, ${c} 96%, transparent 100%)`;
  const edge = Array.from({ length: 9 }, (_, i) => { const a = i / 9 * Math.PI * 2 + 0.3, x = 50 + 31 * Math.cos(a), y = 50 + 31 * Math.sin(a), far = (Math.cos(a) + Math.sin(a)) / 1.42 > 0.2, r = i % 2 ? 12 : 15;
    return `radial-gradient(ellipse ${r}% ${r}% at ${x.toFixed(1)}% ${y.toFixed(1)}%, ${far ? shade(c, 0.2) : tint(c, 0.3)} 0 45%, ${far ? shade(c, 0.5) : shade(c, 0.1)} 94%, transparent 100%)`; });
  return [body, ...edge].join(', ');
};
slimeMat.label = 'Slime'; slimeMat.tintOps = slimeT;
slimeMat.swatchFor = c => `radial-gradient(circle at 62% 64%, ${tint(c, 0.5)} 0 10%, transparent 12%), radial-gradient(circle at 34% 30%, #fff 0 8%, transparent 10%), radial-gradient(circle at 50% 50%, ${tint(c, 0.3)} 0 30%, ${c} 50%, ${shade(c, 0.6)} 90%)`;
// Clay (v28): matte. One soft shadow side and one soft light side, no shine: 3 blurred layers where Cream has 5.
const clayT = c => [SOFTDROP(0.4), F(1, shade(c, 0.5)), CLIP, S(1, shade(c, 0.5), 0.14, 0.45), S(0.8, c, 0.3, 0.5), S(0.5, tint(c, 0.22), 0.42, 0.5, 0.85), END];
export const clay = { name: 'Clay', label: 'Clay', accent: '#d98a5f', glow: '#d98a5f', glowA: 0, make: () => clayT('#d98a5f'), tintOps: clayT,
  swatch: ball('#d98a5f', tint('#d98a5f', 0.16), shade('#d98a5f', 0.32)), swatchFor: c => ball(c, tint(c, 0.16), shade(c, 0.32)) };
// Glass: see-through, so it reads by its edge: a hard dark rim with a thin bright line inside it (v29: without the
// hard edge it read as a smudge), a soft shadow side and two hard glints. 2 blurred layers. Hides nothing beneath it.
const RIM = (k0, k, c, a = 1) => ({ t: 'rim', k0, k, c, a });
const glassT = c => [SOFTDROP(0.22), F(1, c, 0, 0.2), CLIP, S(1, shade(c, 0.55), -0.34, 0.3, 0.5), S(0.5, tint(c, 0.7), 0.5, 0.35, 0.55),
  RIM(1, 0.86, shade(c, 0.62), 0.9), RIM(0.86, 0.78, tint(c, 0.85), 0.55), S('hi', '#ffffff', 0.5, 0.12, 0.95), S('hi', '#ffffff', -0.42, 0.12, 0.4), END];
export const glass = { name: 'Glass', label: 'Glass', accent: '#9fd8ee', glow: '#9fd8ee', glowA: 0.1, make: () => glassT('#9fd8ee'), tintOps: glassT, clear: true,
  swatch: '#9fd8ee', swatchFor: c => `radial-gradient(circle at 34% 30%, #fff 0 7%, transparent 9%), radial-gradient(circle at 66% 70%, rgba(255,255,255,.5) 0 5%, transparent 7%), radial-gradient(circle, ${c}44 0 52%, ${tint(c, 0.85)} 54% 60%, ${shade(c, 0.62)} 62% 100%)` };
// ----- v29: four more, none dearer than Cream (5 blurred layers)
// Wax: light gets into it, so the shadow side stays coloured and the shine is wide and dull. 3 blurred layers.
const waxT = c => [SOFTDROP(0.35), F(1, shade(c, 0.26)), CLIP, S(1, shade(c, 0.12), 0.12, 0.5), S(0.8, tint(c, 0.2), 0.26, 0.6), S(0.42, tint(c, 0.62), 0.36, 0.55, 0.6), F(0.2, '#ffffff', 0.5, 0.16), END];
// Pearl: pale, with a pink sheen on the shadow side and a blue one toward the light. 4 blurred layers.
const pearlT = c => { const b = tint(c, 0.42); return [SOFTDROP(0.4), F(1, shade(c, 0.45)), CLIP, S(1, b, 0.14, 0.4), S(0.72, '#ffc4e2', -0.2, 0.5, 0.5), S(0.55, '#c9ffdc', 0.02, 0.5, 0.3), S(0.7, '#c2ecff', 0.26, 0.5, 0.58), S(0.3, '#ffffff', 0.44, 0.35, 0.95), END]; };   // v39: the sheens are back (pink, a new pale green, blue) over a body halfway between v37's and v38's
// Brushed metal: two blurred layers for the round, then fine hard bands along the line (plain fills) for the grain,
// and one soft shine. 3 blurred layers.
const BANDS = [0.95, 0.88, 0.8, 0.73, 0.66, 0.58, 0.5, 0.43, 0.35, 0.27, 0.19, 0.11];
const brushedT = c => [SOFTDROP(0.5), F(1, shade(c, 0.5)), CLIP, S(1, shade(c, 0.34), 0.12, 0.4), S(0.74, tint(c, 0.22), 0.28, 0.55),
  ...BANDS.map((k, i) => F(k, i % 2 ? shade(c, 0.6) : tint(c, 0.7), 0.1, i % 2 ? 0.2 : 0.17)), S(0.34, tint(c, 0.8), 0.4, 0.5, 0.5), END];
// Rubber: dark and matte, with one tight dull sheen. 3 blurred layers.
const rubberT = c => [SOFTDROP(0.45), F(1, shade(c, 0.74)), CLIP, S(1, shade(c, 0.58), 0.12, 0.4), S(0.78, shade(c, 0.34), 0.3, 0.55), S(0.3, tint(c, 0.3), 0.46, 0.4, 0.42), END];
const more = (name, label, c0, ops, sw) => ({ name, label, accent: c0, glow: c0, glowA: 0, make: () => ops(c0), tintOps: ops, swatch: sw(c0), swatchFor: sw });
export const wax = more('Wax', 'Wax', '#f7da7a', waxT, c => `radial-gradient(circle at 38% 34%, ${tint(c, 0.6)} 0 14%, ${tint(c, 0.15)} 50%, ${shade(c, 0.22)} 100%)`);
export const pearl = more('Pearl', 'Pearl', '#eef1f6', pearlT, c => `radial-gradient(circle at 36% 32%, #fff 0 9%, #c2ecff 26%, ${tint(c, 0.42)} 50%, #f3bfd9 76%, ${shade(c, 0.5)} 100%)`);
export const brushed = more('Brushed metal', 'Brushed', '#e2b24a', brushedT, c => `repeating-linear-gradient(100deg, rgba(255,255,255,.2) 0 1px, rgba(0,0,0,.2) 1px 2px, transparent 2px 3px), linear-gradient(190deg, ${tint(c, 0.45)}, ${shade(c, 0.5)})`);
export const rubber = more('Rubber', 'Rubber', '#f08a5c', rubberT, c => `radial-gradient(circle at 36% 32%, ${shade(c, 0.1)} 0 7%, ${shade(c, 0.4)} 34%, ${shade(c, 0.74)} 100%)`);
// Soft highlights on their own smoothed path (v37), as in Comic: Glass and Slime had hard white bands
glass.hi = 0.11; slimeMat.hi = 0.09;

// ----- Tube (v42): one brush whose look is set by four knobs instead of a choice of brushes (Tubes style). The knobs
// are kept on the stroke (s.pt = { shade, gloss, depth, sheen }, each 0 to 100), so a knob changes the next stroke,
// not the ones already drawn. Metal, Cream, Clay, Wax, Rubber and Pearl are all places in this space:
//   shade  how dark the shadow side and the body are (Wax low, Rubber high)
//   gloss  the highlight, from none (Clay) through wide and dull (Wax) to tight and bright with a dark reflection (Metal)
//   depth  how much of the picked colour shows, from nearly grey to full (the knob is labelled Color)
//   sheen  Pearl's pink and blue sheens
// Width factors are fixed (M.ks is worked out once), so only colours, blur and strength move. 3 blurred layers at the
// least, 7 with everything up (Cream has 5, Metal 6).
const grey = (c, k) => { const v = toRgb(c), l = v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11; return rgbStr(v.map(x => l + (x - l) * k)); };
export const TUBE_DEF = { shade: 35, gloss: 55, depth: 100, sheen: 0 };
export function tubeOps(c0, o) {
  const sh = (o.shade ?? 35) / 100, gl = (o.gloss ?? 55) / 100, co = (o.depth ?? 100) / 100, sn = (o.sheen ?? 0) / 100;
  const c = tint(grey(c0, 0.18 + 0.82 * co), 0.3 * (1 - co) * (1 - sh));
  const ops = [SOFTDROP(0.35 + 0.15 * sh), F(1, shade(c, 0.25 + 0.5 * sh)), CLIP,
    S(1, shade(c, 0.1 + 0.55 * sh), 0.12, 0.42),
    S(0.82, sh < 0.5 ? tint(c, 0.2 * (1 - 2 * sh)) : shade(c, 0.4 * (2 * sh - 1)), 0.26, 0.55),
    S(0.5, tint(c, 0.15 + 0.3 * gl + 0.2 * (1 - sh)), 0.38, 0.5 - 0.1 * gl, 0.55 + 0.35 * gl - 0.2 * sh * (1 - gl))];
  if (sn > 0.04) ops.push(S(0.72, '#ffc4e2', -0.2, 0.5, 0.55 * sn), S(0.7, '#c2ecff', 0.26, 0.5, 0.6 * sn));
  if (gl > 0.7) ops.push(S(0.28, shade(c, 0.82), -0.2, 0.3, 0.45 * (gl - 0.7) / 0.3));
  if (gl > 0.12) ops.push(S(0.22, tint(c, 0.4 + 0.58 * gl), 0.46, 0.5 - 0.22 * gl, 0.25 + 0.7 * gl));
  ops.push(END);
  return ops;
}
const tubeSwatch = (c0, o = TUBE_DEF) => {
  const sh = o.shade / 100, gl = o.gloss / 100, co = o.depth / 100, sn = o.sheen / 100, c = tint(grey(c0, 0.18 + 0.82 * co), 0.3 * (1 - co) * (1 - sh));
  return (sn > 0.04 ? `radial-gradient(circle at 70% 72%, rgba(255,196,226,${(0.7 * sn).toFixed(2)}) 0 18%, transparent 46%), radial-gradient(circle at 44% 40%, rgba(194,236,255,${(0.6 * sn).toFixed(2)}) 0 16%, transparent 44%), ` : '')
    + `radial-gradient(circle at 36% 32%, ${tint(c, 0.15 + 0.8 * gl)} 0 ${Math.round(3 + 9 * (1 - gl) * gl * 4 / 4 + 4 * gl)}%, ${tint(c, 0.2 * (1 - sh))} ${Math.round(34 - 14 * gl)}%, ${shade(c, 0.1 + 0.5 * sh)} 62%, ${shade(c, 0.3 + 0.55 * sh)} 100%)`;
};
// v63: the same look as a tube lying on its side (the Paste preview): light along the upper part, dark underside
const tubeBar = (c0, o = TUBE_DEF) => {
  const sh = o.shade / 100, gl = o.gloss / 100, co = o.depth / 100, sn = o.sheen / 100, c = tint(grey(c0, 0.18 + 0.82 * co), 0.3 * (1 - co) * (1 - sh));
  return (sn > 0.04 ? `linear-gradient(180deg, transparent 30%, rgba(194,236,255,${(0.55 * sn).toFixed(2)}) 46%, transparent 60%, rgba(255,196,226,${(0.65 * sn).toFixed(2)}) 76%, transparent 92%), ` : '')
    + `linear-gradient(180deg, ${tint(c, 0.2 * (1 - sh))} 0%, ${tint(c, 0.15 + 0.8 * gl)} ${Math.round(24 - 4 * gl)}%, ${tint(c, 0.2 * (1 - sh))} ${Math.round(46 - 12 * gl)}%, ${shade(c, 0.1 + 0.5 * sh)} 72%, ${shade(c, 0.3 + 0.55 * sh)} 100%)`;
};
export const tube = { name: 'Tube', label: 'Tube', accent: '#f39bbd', glow: '#f39bbd', glowA: 0, tube: true,
  make: () => tubeOps('#f39bbd', { shade: 35, gloss: 100, depth: 100, sheen: 100 }),   // every layer, so every width is built
  tintOps: c => tubeOps(c, TUBE_DEF), paramOps: tubeOps, swatch: tubeSwatch('#f39bbd'), swatchFor: tubeSwatch, barFor: tubeBar };

// ----- v72: three fixed places among the Paste knobs, as brushes of their own in Materials (the Paste style is no longer
// offered): as far apart as the knobs go. Chrome: dark, a tight bright highlight over a dark reflection. Matte: pale and
// flat, no highlight at all. Pearl: light, softly glossy, with the pink and blue sheens.
const preset = (name, label, c0, o) => ({ name, label, accent: c0, glow: c0, glowA: 0, make: () => tubeOps(c0, o), tintOps: c => tubeOps(c, o), swatch: tubeSwatch(c0, o), swatchFor: c => tubeSwatch(c, o) });
export const pasteChrome = preset('Paste chrome', 'Chrome', '#aab1ba', { shade: 85, gloss: 100, depth: 100, sheen: 0 });
export const pasteMatte = preset('Paste matte', 'Matte', '#f08a5c', { shade: 12, gloss: 0, depth: 100, sheen: 0 });
export const pastePearl = preset('Paste pearl', 'Pearl', '#eef1f6', { shade: 0, gloss: 45, depth: 100, sheen: 100 });

// ----- v48: six more for the Materials style (with Cloud and Slime), none dearer than Slime (5 blurred layers)
// Foam: small bubbles, pale, each with a faint rim and a glint. 2 blurred layers.
const foamT = c => [SOFTDROP(0.25), F(1, tint(c, 0.45)), CLIP, S(1, shade(c, 0.12), -0.3, 0.5, 0.5), S(1, tint(c, 0.86), 0.36, 0.6, 0.9), STROKE('bubR', 0.07, rgba(shade(c, 0.4), 0.3)), F('bubHi', '#ffffff', 0, 0.9), END];
// Jelly: see-through, with light gathered down its middle and a coloured shadow, like a gummy sweet. 4 blurred layers.
const jellyT = c => [SOFTDROP(0.2), S(1, c, -0.5, 0.5, 0.32), F(1, c, 0, 0.5), CLIP, S(1, shade(c, 0.45), -0.32, 0.35, 0.55), S(0.5, tint(c, 0.55), 0.12, 0.4, 0.75), S('hi', '#ffffff', 0.5, 0.12, 0.95), END];
// Fur: a soft body fringed with short hairs (plain fills; the fringe is drawn again, lighter, slid toward the light). 2 blurred layers.
const furT = c => [SOFTDROP(0.3), F('fur', shade(c, 0.45)), F('fur', tint(c, 0.12), 0.14, 0.9), F(1, shade(c, 0.3)), CLIP, S(1, shade(c, 0.12), 0.14, 0.5), S(0.75, tint(c, 0.2), 0.3, 0.6), F('furIn', tint(c, 0.5), 0.1, 0.4), F('furIn', shade(c, 0.5), -0.12, 0.25), END];
// Mochi: plump and matte under a dusting of powder; a very soft light side, no shine. 3 blurred layers.
const mochiT = c => [SOFTDROP(0.35), F(1, tint(c, 0.25)), CLIP, S(1, shade(c, 0.2), 0.14, 0.5), S(0.82, tint(c, 0.5), 0.3, 0.6), F('dust', '#ffffff', 0, 0.8), S(0.45, tint(c, 0.82), 0.42, 0.55, 0.5), END];
// Honey: glossy, pooled where the hand slowed, one long wet highlight and a glow on the far side. 5 blurred layers.
const honeyT = c => [SOFTDROP(0.4), F(1, shade(c, 0.5)), CLIP, S(1, shade(c, 0.25), 0.1, 0.4), S(0.8, c, 0.22, 0.5), S(0.5, tint(c, 0.4), 0.34, 0.45, 0.85), S('hi', tint(c, 0.7), -0.42, 0.14, 0.5), S('hi', '#ffffff', 0.5, 0.1, 0.95), END];
// Wool: yarn. A soft halo, a sparse fuzz, and slanted bands for the twist of its two strands. 3 blurred layers.
const woolT = c => [SOFTDROP(0.3), S(1.25, c, 0, 0.45, 0.3), F('fuzz', tint(c, 0.2), 0, 0.75), F(1, shade(c, 0.25)), CLIP, S(1, shade(c, 0.3), 0.1, 0.45), S(0.78, tint(c, 0.18), 0.3, 0.55), F('twist', shade(c, 0.6), 0, 0.24), F('twistHi', tint(c, 0.65), 0.1, 0.18), END];
export const foam = { ...more('Foam', 'Foam', '#eef1f6', foamT, c => `radial-gradient(circle at 34% 38%, #fff 0 5%, ${tint(c, 0.8)} 7% 20%, ${shade(c, 0.2)} 22% 24%, transparent 25%), radial-gradient(circle at 66% 34%, #fff 0 4%, ${tint(c, 0.8)} 6% 15%, ${shade(c, 0.2)} 17% 19%, transparent 20%), radial-gradient(circle at 56% 68%, #fff 0 5%, ${tint(c, 0.8)} 7% 22%, ${shade(c, 0.2)} 24% 26%, transparent 27%), ${tint(c, 0.45)}`), puffs: 'foam', extra: 'foam' };
export const jelly = { ...more('Jelly', 'Jelly', '#f39bbd', jellyT, c => `radial-gradient(circle at 34% 30%, #fff 0 7%, transparent 10%), radial-gradient(circle at 54% 56%, ${tint(c, 0.6)} 0 14%, ${c} 44%, ${shade(c, 0.45)} 100%)`), clear: true, hi: 0.1 };
export const fur = { ...more('Fur', 'Fur', '#e2b24a', furT, c => `repeating-conic-gradient(from 8deg, ${shade(c, 0.4)} 0 6deg, transparent 6deg 14deg), radial-gradient(circle at 40% 36%, ${tint(c, 0.3)} 0 20%, ${c} 50%, ${shade(c, 0.35)} 100%)`), extra: 'fur' };
export const mochi = { ...more('Mochi', 'Mochi', '#94ddc6', mochiT, c => `radial-gradient(circle at 62% 64%, #fff 0 3%, transparent 4%), radial-gradient(circle at 44% 58%, #fff 0 2.5%, transparent 3.5%), radial-gradient(circle at 60% 36%, #fff 0 2.5%, transparent 3.5%), radial-gradient(circle at 38% 34%, ${tint(c, 0.8)} 0 16%, ${tint(c, 0.4)} 52%, ${shade(c, 0.15)} 100%)`), extra: 'mochi' };
export const honey = { ...more('Honey', 'Honey', '#e2b24a', honeyT, c => `radial-gradient(ellipse 22% 9% at 40% 28%, #fff 0 90%, transparent 100%), radial-gradient(circle at 44% 40%, ${tint(c, 0.4)} 0 16%, ${c} 44%, ${shade(c, 0.5)} 100%)`), extra: 'honey', hi: 0.13 };
export const wool = { ...more('Wool', 'Wool', '#b79cf0', woolT, c => `repeating-linear-gradient(60deg, ${shade(c, 0.45)} 0 2px, transparent 2px 6px), radial-gradient(circle at 40% 36%, ${tint(c, 0.25)} 0 20%, ${c} 55%, ${shade(c, 0.3)} 100%)`), extra: 'wool' };
