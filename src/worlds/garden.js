// Garden: magical plants, fungi and fruit that glow on the dark canvas. One brush each, flat colour, no outlines. Plants are many small pieces, so each new stroke costs a
// redraw that grows with copies; nothing is lit, so the turning kaleidoscope never re-lights them. Still tools only.
// Later genres: to be decided (soundscape, impressionist, lofi).
export default {
  id: 'garden', name: 'Garden', cut: true,   // v47: no longer offered; its tab shows only while an old Garden clip is open. Unlike legacy, the sound is unchanged.
  // v38: five vine flowers took the places of Glowcaps, Bellcaps, Trumpets, Puffballs and Lanterns (those stay in MATS, so old drawings still open)
  mats: ['Daisies', 'Bluebells', 'Sunflowers', 'Blossom', 'Spirals', 'Starbloom', 'Moonberries', 'Marigolds'],
  tools: ['glow', 'erase'],
  modes: ['free', 'kaleido', 'tiles'],
  limits: { strokes: 24, copies: 6, tiles: 4, turns: 3, rotate: true },   // no 6-turn hex tiling: ~300 ms to redraw with the film grain
  start: { mode: 'free', copies: 4, spiral: 0, tiles: 3, turns: 1, mirror: true, fscale: 50, frot: false, fmirror: false, tool: 'glow', color: 'Daisies' },
  render: { sprites: true },
};
