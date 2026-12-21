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
const cloud = (a, b) => `radial-gradient(circle at 40% 42%, #fff 0 5%, ${a} 18%, ${b}cc 44%, #03040a 70%)`;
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
const worldSw = c => `radial-gradient(circle at 78% 24%, ${near(c, 0.9, 0.3)} 0 7%, transparent 9%), radial-gradient(circle at 22% 80%, ${near(c, 0.1, 0.6, 0.4)} 0 4%, transparent 6%), radial-gradient(circle at 38% 40%, #fff8 0 4%, ${c} 16%, ${near(c, 0.5, 0.9)} 30%, #0a0a18 40%, transparent 42%), #03040a`;
const starSw = c => `radial-gradient(circle at 30% 34%, #fff 0 5%, ${c} 8%, transparent 11%), radial-gradient(circle at 66% 58%, #fff 0 4%, ${pale(c)} 9%, transparent 14%), radial-gradient(circle at 44% 78%, #fff 0 3%, ${c} 5%, transparent 8%), radial-gradient(circle at 74% 24%, ${pale(c)} 0 3%, transparent 5%), #03040a`;
export const spaceMats2 = [
  { ...mat('Worlds', 'worlds', '#d9a066', '#8fb7e8', worldSw('#d9a066')), noTint: false, swatchFor: worldSw, label: 'Planets' },
  { ...mat('Star field', 'stars', '#dfe9ff', '#9db8ff', starSw('#9db8ff')), noTint: false, swatchFor: starSw, label: 'Stars' },
];
spaceMats2[1].space.tinted = true;
