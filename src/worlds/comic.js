// Comic: flat colour, ink, halftone and hatching. Still strokes are fairly cheap: up to 8 copies, or tiles up to 4 across
// with up to 4 turns (6 turns, a hex tiling with many more copies, took about 300 ms to redraw after each stroke). Comic shading is lit (cel shadows slide away
// from the light), but its light turns with the picture instead of being re-lit (render.fixedLight): re-lighting took
// about a third of all frames in the kaleidoscope and made it stutter; a turning cel-shaded picture looks fine.
// Moving strokes are not cheap: the halftone and ink are rebuilt every frame for every copy, so Comic keeps to still tools.
// Later genres: funk, hip-hop, lofi.
export default {
  id: 'comic', name: 'Comic',
  cut: true,   // v72: no longer offered; its brushes (styles/comic.js: Cel, Pop, Tone, Cloud, Hatch) are kept for a possible other app. Its tab shows only while an old Comic clip is open
  mats: ['Comic red', 'Pop', 'Screentone', 'Comic cloud', 'Ink hatch'],   // shown as Cel, Pop, Tone, Cloud, Hatch; the colour picker tints them (Ink became the Paint style in v27)
  colors: ['#ee3b3f', '#ff8a1f', '#ffcb2b', '#3ccf6e', '#3ea4ea', '#9b6bff', '#ff6fb5', '#f4efe2', '#15151c'],
  tools: ['glow', 'erase'],
  modes: ['free', 'kaleido', 'tiles'],
  limits: { strokes: 30, copies: 6, tiles: 4, turns: 3, rotate: true },
  start: { mode: 'free', copies: 6, spiral: 0, tiles: 4, turns: 1, mirror: true, fscale: 50, frot: false, fmirror: false, tool: 'glow', color: 'Comic red' },
  render: { fixedLight: true, sprites: true, smooth: 0.35 },   // smooth: lines are always lightly smoothed here (v39), as in Materials: corners made kinks in the tubes
};
