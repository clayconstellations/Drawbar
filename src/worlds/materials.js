// Tubes (called Materials until v41; the id stays 'materials' so saved clips still open here): the soft, shaded tubes. Heaviest per copy: every soft layer is a blurred draw, about 4x a plain fill.
// No kaleidoscope: it turns all the time, so every soft stroke in every copy is re-lit several times a second, and the
// light visibly steps (the jitter seen on tablets). Free (turning re-lights only one or two copies) and tiles (never
// turns, never re-lights) instead, square tiles with 1 or 2 turns (hex tilings took ~300 ms to redraw per stroke),
// with still tools only.
// Later genres: classical (romantic, impressionist), jazz, soundscape.
export default {
  id: 'materials', name: 'Paste',
  cut: true,   // v72: no longer offered (three of its looks are brushes in Materials); its tab shows only while an old Paste clip is open
  mats: ['Tube'],   // v42: one brush with four look knobs (Shade, Gloss, Color, Sheen: see tubeOps in styles/realistic.js) in place of the six brushes Metal, Cream, Clay, Wax, Rubber, Pearl, which stay in MATS for older drawings
  colors: ['#aab1ba', '#e2b24a', '#f39bbd', '#f08a5c', '#79c832', '#94ddc6', '#98bff0', '#b79cf0', '#eef1f6'],
  tools: ['glow', 'erase'],
  modes: ['free', 'tiles'],
  limits: { strokes: 24, copies: 0, tiles: 4, turns: 1, rotate: true },
  start: { mode: 'free', copies: 2, spiral: 0, tiles: 3, turns: 1, mirror: true, fscale: 50, frot: false, fmirror: false, tool: 'glow', color: 'Tube' },
  render: { smooth: true },   // lines are always smoothed here, whatever the preference: these are meant to be soft, blobby shapes
};
