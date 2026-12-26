// Space: nebulae in the colour pairs of telescope composites, star fields, galaxies and dark dust lanes.
// Drawn as additive sprite stamps (render/space.js): unlit, nothing to re-light, a still stroke costs one image copy
// per stamp. space: { kind, a, b } picks the generator and its two colours.
import { hexRgb } from '../core/color.js';
// v62: any colour for a nebula. Each nebula brush is a relation between its two colours (the one in hand in the
// middle, a second one around it), kept from the brush's first pair: Orion's second colour is 65 degrees further round
// the wheel and darker, Carina's is nearly opposite, Veil's a step cooler, Eagle's a step warmer and much darker. With
// a brush's first colour in hand the pair comes out as it always was.
const hsl = h => { const [r, g, b] = hexRgb(h).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)), hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [(hh * 60 + 360) % 360, s, l]; };
const hex = (h, s, l) => { const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]; return '#' + [r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join(''); };
const cl = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export function second(K, tint) {
  if (!tint || tint.toLowerCase() === K.a) return K.b;
  const A = hsl(K.a), B = hsl(K.b), T = hsl(tint);
  return hex((T[0] + B[0] - A[0] + 720) % 360, cl(T[1] * (A[1] ? B[1] / A[1] : 1)), cl(T[2] * B[2] / A[2], 0.08, 0.8));
}
const cloud = (a, b) => `radial-gradient(ellipse 30% 24% at 34% 40%, ${a}f2 0, ${a}99 45%, transparent 100%), radial-gradient(ellipse 26% 30% at 66% 60%, ${a}e6 0, ${a}80 50%, transparent 100%), radial-gradient(ellipse 22% 18% at 62% 28%, ${b}e6 0, transparent 100%), radial-gradient(ellipse 24% 20% at 30% 70%, ${b}cc 0, transparent 100%), radial-gradient(ellipse 46% 40% at 50% 50%, ${b}b3 0, ${b}59 55%, transparent 100%), #03040a`;
const mat = (name, kind, a, b, swatch) => ({ name, accent: a, glow: a, glowA: 0, space: { kind, a, b }, reach: 0.2, make: () => [{ t: 'stamps' }], swatch,
  ...(kind === 'nebula' ? { swatchFor: c => cloud(c, second({ a, b }, c)) } : { noTint: true }) });   // stars, galaxies and dust keep their own colours (noTint: the colour picker is greyed out)
export const spaceMats = [
  mat('Orion', 'nebula', '#ff5fa8', '#7a3cff', cloud('#ff5fa8', '#7a3cff')),
  mat('Carina', 'nebula', '#ffb347', '#1fb8c9', cloud('#ffb347', '#1fb8c9')),
  mat('Veil', 'nebula', '#39e0d0', '#2a5cff', cloud('#39e0d0', '#2a5cff')),
  mat('Eagle', 'nebula', '#ff8a4a', '#b0341e', cloud('#ff8a4a', '#b0341e')),
  mat('Stars', 'stars', '#dfe9ff', '#9db8ff', 'radial-gradient(circle at 30% 34%, #fff 0 6%, transparent 9%), radial-gradient(circle at 66% 58%, #cfe0ff 0 9%, transparent 13%), radial-gradient(circle at 44% 76%, #fff 0 4%, transparent 7%), #03040a'),
  mat('Gold stars', 'stars', '#ffe2a8', '#ffb86b', 'radial-gradient(circle at 34% 40%, #fff3d6 0 8%, transparent 12%), radial-gradient(circle at 68% 62%, #ffc880 0 7%, transparent 11%), #03040a'),
  mat('Galaxy', 'galaxy', '#a9c4ff', '#ffe2a8', 'radial-gradient(ellipse 46% 24% at 50% 50%, #fff6e0 0 20%, #a9c4ff 50%, transparent 100%), #03040a'),
  mat('Dust', 'dust', '#3a3148', '#3a3148', 'radial-gradient(circle, #05040a 0 40%, #2a2338 75%)'),
];
// Stars is stars only; Gold stars also brings the odd planet (v28)
spaceMats[5].space.planets = true;
spaceMats[0].label = 'Nebula';   // v63: the one nebula brush offered
// v74: two brushes that take the colour in hand, in place of Stars and Gold stars (those stay in MATS for older
// drawings). Worlds: planets, moons, asteroids and debris, each a shade of its own round the colour picked (near()).
// Star field: stars only, in the colour picked and a paler one.
// near: a colour close to c. u, v: 0 to 1 (seeded by the caller). The hue goes up to 36 degrees either way in five
// steps and the colour is full or muted, light or dark, so one colour in hand gives twenty and sprites can be shared.
export function near(c, u, v, grey = 1) {
  const T = hsl(c), q = Math.floor(v * 4) % 4;
  return hex((T[0] + (Math.floor(u * 5) % 5 - 2) * 18 + 360) % 360, cl(T[1] * (q & 1 ? 0.55 : 0.95) * grey), cl(T[2] * (q & 2 ? 0.72 : 1.08), 0.2, 0.74));
}
export const pale = c => { const T = hsl(c); return hex(T[0], cl(T[1] * 0.55), cl(0.5 + T[2] * 0.42, 0, 0.92)); };
// v89 icons: one planet (a disc lit from the upper left, its far side in shadow), one star with points (an SVG: four
// long spikes, four short, a glow), and a nebula as it comes out on the canvas (lumps of gas in its two colours)
const svgBg = x => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'>${x}</svg>`)}") center / 100% 100% no-repeat`;
const worldSw = c => svgBg(`<defs><radialGradient id='l' cx='.34' cy='.3' r='.8'><stop offset='0' stop-color='#fff' stop-opacity='.55'/><stop offset='.3' stop-color='#fff' stop-opacity='0'/><stop offset='.5' stop-color='#04040c' stop-opacity='.15'/><stop offset='.95' stop-color='#04040c' stop-opacity='.9'/></radialGradient><clipPath id='d'><circle cx='20' cy='20' r='15'/></clipPath></defs><circle cx='20' cy='20' r='15' fill='${c}'/><g clip-path='url(#d)' fill='none' stroke='${near(c, 0.5, 0.9)}' stroke-width='2.4' opacity='.7'><path d='M2 15 Q20 21 38 13'/><path d='M2 25 Q20 31 38 23'/></g><circle cx='20' cy='20' r='15' fill='url(#l)'/>`);
const starSw = c => svgBg(`<defs><radialGradient id='g'><stop offset='0' stop-color='${pale(c)}' stop-opacity='.95'/><stop offset='.5' stop-color='${c}' stop-opacity='.45'/><stop offset='1' stop-color='${c}' stop-opacity='0'/></radialGradient></defs><circle cx='20' cy='20' r='12' fill='url(#g)'/><path d='M11.5 11.5 L20.9 19.1 L28.5 11.5 L20.9 20.9 L28.5 28.5 L19.1 20.9 L11.5 28.5 L19.1 19.1Z' fill='${c}'/><path d='M20 2 L21.8 18.2 L38 20 L21.8 21.8 L20 38 L18.2 21.8 L2 20 L18.2 18.2Z' fill='${pale(c)}'/><circle cx='20' cy='20' r='2.8' fill='#fff'/>`);
export const spaceMats2 = [
  { ...mat('Worlds', 'worlds', '#d9a066', '#8fb7e8', worldSw('#d9a066')), noTint: false, swatchFor: worldSw, label: 'Planets' },
  { ...mat('Star field', 'stars', '#dfe9ff', '#9db8ff', starSw('#9db8ff')), noTint: false, swatchFor: starSw, label: 'Stars' },
];
spaceMats2[1].space.tinted = true;
