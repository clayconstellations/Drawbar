// Materials (v41): Cloud and Slime, the two brushes that are not tubes (puffs; a lumpy, bubbling body), moved here from
// the style now called Tubes. Same rules as Tubes: soft shading is the costliest thing per copy, so no kaleidoscope.
export default {
  id: 'soft', name: 'Materials',
  mats: ['Cloud', 'Slime', 'Fur', 'Mochi', 'Honey', 'Paste chrome', 'Paste matte', 'Paste pearl'],   // v72: three fixed Paste looks (Chrome, Matte, Pearl) now that Paste is no longer a style;   // v48 added six; v49 took Foam, Jelly and Wool out again (they stay in MATS)
  colors: ['#aab1ba', '#e2b24a', '#f39bbd', '#f08a5c', '#79c832', '#94ddc6', '#98bff0', '#b79cf0', '#eef1f6'],
  tools: ['glow', 'erase'],
  modes: ['free', 'tiles'],
  limits: { strokes: 24, copies: 0, tiles: 4, turns: 1, rotate: true },
  start: { mode: 'free', copies: 2, spiral: 0, tiles: 3, turns: 1, mirror: true, fscale: 50, frot: false, fmirror: false, tool: 'glow', color: 'Cloud' },
  render: { smooth: true },
};
