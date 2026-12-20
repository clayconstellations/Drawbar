// Water (v65): food colouring in water. Lines of dye wander by Brownian motion, spread and fade until they are gone,
// from the picture and from the music. Every stroke is redrawn every frame as soft blobs (up to about 220 image copies
// a stroke per copy), so copies are kept few: the plain canvas and tiles, no kaleidoscope. Still tools only.
const PALE = false;
export default {
  id: 'water', name: 'Water', cut: true,   // v69: no longer offered (Dissolve is in every style); its tab shows only while an old Water clip is open
  mats: ['Dye'],
  colors: ['#e0245e'],
  tools: ['glow', 'erase'],
  modes: ['free', 'tiles'],
  limits: { strokes: 14, copies: 0, tiles: 3, turns: 1, rotate: true },
  start: { mode: 'free', copies: 2, spiral: 0, tiles: 3, turns: 1, mirror: false, fscale: 50, frot: false, fmirror: false, tool: 'glow', color: 'Dye' },
  // v66: on the dark canvas the dye adds light (screen), so colours mix toward white. PALE = true gives v65's pale
  // water back, where dye darkens (multiply) and colours mix toward black.
  render: { smooth: 0.35, dye: true, ...(PALE ? { bg: 'water', blend: 'multiply' } : {}) },
};
