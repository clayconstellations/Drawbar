// Paint: three brushes, in any colour from the picker, or in two. Ink's marks are brush hairs (extraPieces 'bristle'
// in render/shapes.js): slow strokes come out full and a little thicker, fast ones dry and streaky. Unlit, one flat
// fill per stroke per copy, so it runs in every pattern. The app opens here.
// Later genres: to be decided.
export default {
  id: 'paint', name: 'Paint',
  mats: ['Brush ink', 'Ink wet', 'Ink flat'],   // shown as Ink, Wet, Flat (v86: Dry and the Two-color brush are no longer offered; two colours is a setting for any of the three)
  two: true,   // the Two colors key: a stroke runs from the first colour to the second along its length
  colors: ['#f2efe6', '#4d74e6', '#c8281e', '#e2681c', '#d9a514', '#2f8f4e', '#2f7fd6', '#7a48c8', '#d6468f'],   // nine, for the 3 x 3 colour grid
  tools: ['glow', 'erase'],
  modes: ['free', 'kaleido', 'tiles'],
  limits: { strokes: 40, copies: 6, tiles: 4, turns: 3, rotate: true },
  start: { mode: 'free', copies: 6, spiral: 0, tiles: 4, turns: 1, mirror: true, fscale: 50, frot: false, fmirror: false, tool: 'glow', color: 'Brush ink' },
  // Dark canvas like the other styles (v30; it was paper). Light mode in Preferences turns the whole app light.
  render: { sprites: true, noGuides: true },
};
