// Comic materials: flat colour, ink outlines, halftone and hatching (cheap: no blurred layers except the drips' highlights)
import { tint, shade, toRgb, rgbStr } from '../core/color.js';
import { GRAD_K } from '../render/shapes.js';
import { F, S, CLIP, END, INKL, HALF, PAT } from '../render/ops.js';

// The ink is drawn twice, once slid away from the light, so the outline is heavier on the shadow side (v38).
// The highlight is a crisp tapered ribbon in two steps (a see-through edge, a white core): no blur in Comic.
const INK2 = [INKL(0), INKL(-0.2)], HI = [F('hi', '#ffffff', 0.5, 0.42), F('hiC', '#ffffff', 0.5)];
// A cool light bounced back onto the shadow side: the body's base colour, left showing as a sliver along the dark edge
const bounce = c => { const a = toRgb(tint(c, 0.3)), b = [150, 190, 255]; return 'rgb(' + a.map((v, i) => Math.round(v * 0.55 + b[i] * 0.45)).join(',') + ')'; };
export const comic = (c, sh, dk, rim) => () => [...INK2, F(1, rim), CLIP, F(1, dk, 0.15), HALF(shade(dk, 0.45), 0.55, 0.15), F(1, sh, 0.36), F(1, c, 0.6), ...HI, END];
export const cloud = () => [...INK2, F(1, '#a6d6f3'), CLIP, HALF('#6f9fc0', 0.6), F(1, '#ffffff', 0.36), END];
export const hatch = paper => () => [...INK2, F(1, paper), CLIP, PAT('cross', '#0c0c12'), F(1, paper, 0.42), PAT('hatch', '#0c0c12', 0.42), F(1, paper, 0.85), END];
export const drip = (c, sh) => () => [F(1, sh), CLIP, F(1, c, 0.22), S(0.5, tint(c, 0.35), 0.4, 0.45), S(0.24, '#ffffff', 0.5, 0.45, 0.75), END];
// Flower vine: stem, leaves and petals in flat colour, no outlines (lost its comic ink in v20; now in the Garden tab).
// Nothing is slid toward the light, so it never needs re-lighting.
export const vine = () => [F(1, '#127a6b'), F(0.6, '#1fd1b2'), F(0.22, '#b6fff0'),
  F('leaf', '#19b89a'), F('leafHi', '#7dffe0'),
  F('petA', '#ff3fb4'), F('petAHi', '#ffb3e3'), F('petB', '#ffe14d'), F('petBHi', '#fff6b8'),
  F('ctr', '#7a5cff'), F('ctrHi', '#c9b8ff')];

export const comics = [['Comic red', '#ee3b3f', '#c4202f', '#7e0f22', '#f2717a'], ['Comic yellow', '#ffcb2b', '#f39a1c', '#b45a0c', '#ffe08a'], ['Comic blue', '#3ea4ea', '#2470c4', '#123c7c', '#7cc4f2']].map(([name, c, sh, dk, rim]) => ({
  name, accent: c, glow: c, glowA: 0, make: comic(c, sh, dk, rim), comic: true,
  swatch: `radial-gradient(circle at 34% 30%, #fff 0 11%, transparent 12%), radial-gradient(circle at 40% 36%, ${c} 0 36%, ${sh} 37% 50%, ${dk} 51% 62%, #0c0c12 64%)` }));
export const comicCloud = { name: 'Comic cloud', accent: '#ffffff', glow: '#fff', glowA: 0, make: cloud, comic: true, puffs: 'comic',
  swatch: 'radial-gradient(circle at 30% 40%, #fff 0 22%, transparent 23%), radial-gradient(circle at 62% 38%, #fff 0 24%, transparent 25%), radial-gradient(circle at 48% 62%, #fff 0 26%, #a6d6f3 27% 34%, #0c0c12 36%)' };
export const inkHatch = { name: 'Ink hatch', accent: '#f4efe2', glow: '#fff', glowA: 0, make: hatch('#f4efe2'), comic: true,
  swatch: 'repeating-linear-gradient(45deg, #0c0c12 0 1.5px, transparent 1.5px 5px), radial-gradient(circle at 36% 32%, #f4efe2 0 40%, #cfc9b8 41% 62%, #0c0c12 64%)' };
export const drips = [['Drip magenta', '#d83c9e', '#8c1c68'], ['Drip violet', '#7d5ce0', '#43309a']].map(([name, c, sh]) => ({
  name, accent: c, glow: c, glowA: 0, make: drip(c, sh), drip: true,
  swatch: `radial-gradient(circle at 36% 30%, #fff 0 9%, transparent 10%), radial-gradient(ellipse 30% 60% at 62% 82%, ${c} 0 60%, transparent 62%), radial-gradient(circle at 46% 40%, ${c} 0 42%, ${sh} 43% 55%, #0c0c12 57%)` }));
export const flowerVine = { name: 'Flower vine', accent: '#ff3fb4', glow: '#1fd1b2', glowA: 0.22, make: vine, extra: 'vine', reach: 0.03,
  swatch: 'radial-gradient(circle at 50% 50%, #f2b01e 0 12%, transparent 13%), radial-gradient(circle at 50% 28%, #f27aa8 0 16%, transparent 17%), radial-gradient(circle at 71% 46%, #f27aa8 0 16%, transparent 17%), radial-gradient(circle at 63% 72%, #f27aa8 0 16%, transparent 17%), radial-gradient(circle at 37% 72%, #f27aa8 0 16%, transparent 17%), radial-gradient(circle at 29% 46%, #f27aa8 0 16%, transparent 17%), radial-gradient(circle, #3a8028 0 60%, #2e5a1e 70%)' };

// ----- One colour in, a whole comic palette out: the Comic tab picks brush and colour separately (v24) -----
const INKC = '#0c0c12';
const celT = c => comic(c, shade(c, 0.2), shade(c, 0.48), bounce(c))();
const popT = c => [...INK2, F(1, bounce(c)), CLIP, F(1, shade(c, 0.3), 0.13), F(1, c, 0.36), HALF(shade(c, 0.42), 0.8, 0.08), ...HI, END];
const cloudT = c => [...INK2, F(1, tint(c, 0.3)), CLIP, HALF(shade(c, 0.2), 0.6), F(1, tint(c, 0.9), 0.36), END];
const hatchT = c => hatch(tint(c, 0.72))();
comics[0].tintOps = celT; comics[0].label = 'Cel';
comics[0].swatchFor = c => `radial-gradient(circle at 34% 30%, #fff 0 11%, transparent 12%), radial-gradient(circle at 40% 36%, ${c} 0 36%, ${shade(c, 0.2)} 37% 50%, ${shade(c, 0.48)} 51% 62%, ${INKC} 64%)`;
comicCloud.tintOps = cloudT; comicCloud.label = 'Cloud';
comicCloud.swatchFor = c => `radial-gradient(circle at 30% 40%, ${tint(c, 0.9)} 0 22%, transparent 23%), radial-gradient(circle at 62% 38%, ${tint(c, 0.9)} 0 24%, transparent 25%), radial-gradient(circle at 48% 62%, ${tint(c, 0.9)} 0 26%, ${tint(c, 0.3)} 27% 34%, ${INKC} 36%)`;
inkHatch.tintOps = hatchT; inkHatch.label = 'Hatch';
inkHatch.swatchFor = c => `repeating-linear-gradient(45deg, ${INKC} 0 1.5px, transparent 1.5px 5px), radial-gradient(circle at 36% 32%, ${tint(c, 0.72)} 0 40%, ${tint(c, 0.5)} 41% 62%, ${INKC} 64%)`;
// Screentone: dots that shrink across the mark, from heavy on the shadow side to fine on the light side
const toneT = c => { const paper = tint(c, 0.86); return [...INK2, F(1, paper), CLIP, PAT('dotsL', c), F(1, paper, 0.75), PAT('dots', c, 0.75), F(1, paper, 1.55), PAT('dotsS', c, 1.55), END]; };
export const screentone = { name: 'Screentone', label: 'Tone', accent: '#ee3b3f', glow: '#ee3b3f', glowA: 0, make: () => toneT('#ee3b3f'), comic: true, tintOps: toneT,
  swatch: '#ee3b3f', swatchFor: c => `radial-gradient(${c} 0 38%, transparent 40%) 0 0 / 6px 6px, radial-gradient(circle, ${tint(c, 0.86)} 0 60%, ${INKC} 64%)` };
// Brush ink: all brush hairs, close-packed where the brush is loaded, thinning and skipping as each hair runs dry. No outline, unlit.
const inkT = c => [F('br', c), { t: 'tooth' }];
// v86: a stroke in two colours runs from one to the other along its length (GRAD_K steps of colour, mixed in linear
// light so the middle is not muddy). A brush that can do it has grad and gradOps(colours): the same layers as its
// one-colour list, each drawn step by step before the next layer, so no step's edge lies over the next step's body.
const lin = v => Math.pow(v / 255, 2.2), unlin = v => 255 * Math.pow(v, 1 / 2.2);
export const gradCols = (a, b) => { const A = toRgb(a).map(lin), B = toRgb(b).map(lin); return Array.from({ length: GRAD_K }, (_, j) => { const t = j / (GRAD_K - 1); return rgbStr(A.map((v, i) => unlin(v + (B[i] - v) * t))); }); };
export const brushInk = { name: 'Brush ink', label: 'Ink', accent: '#0c0c12', glow: '#0c0c12', glowA: 0, make: () => inkT('#ee3b3f'), extra: 'bristle', tintOps: inkT,
  swatch: '#ee3b3f', swatchFor: c => `repeating-linear-gradient(100deg, ${c} 0 2px, transparent 2px 3.5px), linear-gradient(90deg, ${c} 0 45%, transparent 45%), #1a1e2e` };
// v85, four more Paint brushes beside Ink (which is the one of middling dryness). M.hair tells the hair generator
// (extraPieces 'bristle' in render/shapes.js) how: dry (ink added or taken away), flat (a chisel-edged brush held at one
// angle), two (hairs loaded with two colours, the second on the stroke as s.tint2).
// swatch pictures: a short stroke drawn as SVG, in the colour in hand
const gdef = (c, c2) => `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="5" y1="0" x2="35" y2="0"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>`;
const svgSw = body => `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">' + body + '</svg>')}") center / contain no-repeat`;
const hairSw = (c, n, gap, w, c2, defs) => { let o = defs || ''; for (let i = 0; i < n; i++) { const y = 12 + 16 * i / (n - 1), h = (i * 7919 + 13) % 17 / 17, g = (i * 104729 + 5) % 23 / 23, x0 = 3 + 4 * h, x1 = 37 - 6 * g, m = 9 + 20 * h, col = c2 && (i / n + (h - 0.5) * 0.35 > 0.5) ? c2 : c;
  const seg = (a, b) => `<path d="M${a} ${y + 3 - (a - 3) * 0.2}L${b} ${y + 3 - (b - 3) * 0.2}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`; o += h < gap ? seg(x0, m) + seg(m + 3 + 8 * g, Math.max(m + 5 + 8 * g, x1)) : seg(x0, x1); } return svgSw(o); };
brushInk.swatchFor = (c, o, c2) => hairSw(c2 ? 'url(#g)' : c, 11, 0.3, 1.5, null, c2 && gdef(c, c2));
brushInk.grad = true; brushInk.gradOps = cols => [...cols.map((c, j) => F('br' + j, c)), { t: 'tooth' }];
const wetT = c => [F(1, shade(c, 0.24)), F(0.84, c), S(0.42, tint(c, 0.2), 0, 0.5, 0.55)];
const paintMat = (name, label, ops, o) => ({ name, label, accent: '#ee3b3f', glow: '#ee3b3f', glowA: 0, make: () => ops('#ee3b3f'), tintOps: ops, swatch: '#ee3b3f', ...o });
export const paints = [
  paintMat('Ink dry', 'Dry', c => [F('br', c), { t: 'tooth' }, { t: 'tooth' }], { extra: 'bristle', hair: { dry: 0.42 }, swatchFor: c => hairSw(c, 8, 0.8, 0.9) }),
  paintMat('Ink wet', 'Wet', wetT, { extra: 'wet', inky: true, grad: 'band', gradOps: cols => [...cols.map((c, j) => F('ga' + j, shade(c, 0.24))), ...cols.map((c, j) => F('gb' + j, c)), S(0.42, '#ffffff', 0, 0.5, 0.12)],
    swatchFor: (c0, o, c2) => (c => svgSw(`${c2 ? gdef(c0, c2) : ''}<path d="M8 27C15 27 20 17 32 14" fill="none" stroke="${c2 ? shade(c2, 0.24) : shade(c, 0.24)}" stroke-width="15" stroke-linecap="round"/><path d="M8 27C15 27 20 17 32 14" fill="none" stroke="${c}" stroke-width="12" stroke-linecap="round"/><path d="M9 25C15 25 20 16 31 13" fill="none" stroke="${c2 ? 'rgba(255,255,255,.25)' : tint(c, 0.25)}" stroke-width="4" stroke-linecap="round"/>`))(c2 ? 'url(#g)' : c0) }),
  // v86: Flat is full and wet (it was hairs): the swept print of the brush's edge, filled (flatBody in shapes.js)
  paintMat('Ink flat', 'Flat', c => [F('fl', c), F('fm', c)], { hair: { flat: true }, inky: true, grad: true, gradOps: cols => [...cols.map((c, j) => F('fl' + j, c)), ...cols.map((c, j) => F('fm' + j, c))],
    swatchFor: (c, o, c2) => svgSw(`${c2 ? gdef(c, c2) : ''}<path d="M4 25L12 13C18 21 25 21 36 9L28 23C20 33 10 33 4 25Z" fill="${c2 ? 'url(#g)' : c}"/>`) }),
  paintMat('Ink two', 'Two-color', (c, c2 = '#4d74e6') => [F('br', c), F('br2', c2), { t: 'tooth' }], { extra: 'bristle', hair: { two: true, dry: -0.1 }, two: true, swatchFor: (c, o, c2) => hairSw(c, 11, 0.12, 1.6, c2 || '#4d74e6') }),
];
// Pop: flat colour under big Ben-Day dots, one hard highlight
export const pop = { name: 'Pop', label: 'Pop', accent: '#ee3b3f', glow: '#ee3b3f', glowA: 0, make: () => popT('#ee3b3f'), comic: true, tintOps: popT,
  swatch: '#ee3b3f', swatchFor: c => `radial-gradient(circle at 30% 30%, #fff 0 9%, transparent 10%), radial-gradient(${shade(c, 0.42)} 0 30%, transparent 32%) 0 0 / 7px 7px, radial-gradient(circle, ${c} 0 60%, ${INKC} 64%)` };
// Highlights (v37): Cel and Pop get a soft-edged highlight on its own smoothed path (shape.paths.hi, see hiPath in
// render/shapes.js) in place of a hard white band, which read as a line drawn inside the shape and could touch the ink.
for (const m of comics) m.hi = 0.17;
pop.hi = 0.19;
