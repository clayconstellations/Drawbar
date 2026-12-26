// Space: nebulae, stars and galaxies made from soft pre-drawn sprites. Stars add light; gas is laid over like paint. A stroke is a seeded list of stamps, built once (spaceShape) and drawn
// with one image copy per stamp. Stars twinkle through a small per-frame overlay on a few stars per stroke.
import { TAU, mulberry32, hash32, hashFrac, clamp } from '../core/math.js';
import { hexRgb } from '../core/color.js';
import { forCopies, fs } from '../canvas/index.js';
import { second, near as hueNear, pale } from '../styles/space.js';

const SZ = 128, sprites = new Map();
function make(key, paint) {
  let c = sprites.get(key);
  if (!c) { if (sprites.size > 400) sprites.delete(sprites.keys().next().value);   /* v62: any colour may be asked for, so the store is capped (a sprite in use by a stroke lives on) */ c = document.createElement('canvas'); c.width = c.height = SZ; paint(c.getContext('2d')); sprites.set(key, c); }
  return c;
}
const rg = (g, x, y, r, stops) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); stops.forEach(([o, c]) => gr.addColorStop(o, c)); g.fillStyle = gr; g.fillRect(0, 0, SZ, SZ); };
const rgba = (hex, a) => { const [r, g, b] = hexRgb(hex); return `rgba(${r},${g},${b},${a})`; };
// A lumpy cloud of gas: several overlapping soft lobes, so stamps never look like plain discs (3 variants per colour)
const puff = (color, v) => make('puff' + color + v, g => {
  const r = mulberry32(hash32(v, 51));
  for (let i = 0; i < 6; i++) { const a = r() * TAU, d = r() * SZ * 0.2, rad = SZ * (0.2 + 0.18 * r()); rg(g, SZ / 2 + Math.cos(a) * d, SZ / 2 + Math.sin(a) * d, rad, [[0, rgba(color, 0.34)], [0.5, rgba(color, 0.14)], [1, rgba(color, 0)]]); }
});
// Filaments: a few thin curved strands, fading at both ends (the wispy threads at a nebula's edge)
const filament = (color, v) => make('fil' + color + v, g => {
  const r = mulberry32(hash32(v, 57));
  g.lineCap = 'round'; g.shadowColor = color; g.shadowBlur = 3;
  for (let i = 0; i < 5; i++) {
    const y0 = SZ * (0.3 + 0.4 * r()), y1 = SZ * (0.3 + 0.4 * r()), c1 = SZ * (0.15 + 0.7 * r()), c2 = SZ * (0.15 + 0.7 * r()), x0 = SZ * (0.04 + 0.2 * r()), x1 = SZ * (0.76 + 0.2 * r());
    const gr = g.createLinearGradient(x0, 0, x1, 0); gr.addColorStop(0, rgba(color, 0)); gr.addColorStop(0.3 + 0.4 * r(), rgba(color, 0.35 + 0.35 * r())); gr.addColorStop(1, rgba(color, 0));
    g.strokeStyle = gr; g.lineWidth = 0.7 + 1.3 * r();
    g.beginPath(); g.moveTo(x0, y0); g.bezierCurveTo(SZ * 0.35, c1, SZ * 0.65, c2, x1, y1); g.stroke();
  }
});
// Dark dust: soaks up the light behind it
const dust = v => make('dust' + v, g => {
  const r = mulberry32(hash32(v, 52));
  for (let i = 0; i < 5; i++) { const a = r() * TAU, d = r() * SZ * 0.2; rg(g, SZ / 2 + Math.cos(a) * d, SZ / 2 + Math.sin(a) * d, SZ * (0.2 + 0.16 * r()), [[0, 'rgba(6,5,12,0.55)'], [0.6, 'rgba(6,5,12,0.2)'], [1, 'rgba(6,5,12,0)']]); }
});
// A small planet. Always upright and lit from the upper left, so every planet in the picture agrees about where the
// light is. Three kinds (v29), each in two variants: gas giants (uneven bands that bow with the globe, sometimes a
// storm), rocky (blotches and craters) and icy (pale, with bright cracks). The disc fades out over its last tenth,
// like something a little out of focus, and a faint haze sits around it.
const planet = (color, kind = 0, v = 0) => make('planet' + color + kind + v, g => {
  const c = SZ / 2, R = SZ * 0.3, r = mulberry32(hash32(kind, v, 311)), [cr, cg, cb] = hexRgb(color);
  const mixc = (k, a) => `rgba(${Math.round(cr + (k > 0 ? 255 - cr : cr) * k)},${Math.round(cg + (k > 0 ? 255 - cg : cg) * k)},${Math.round(cb + (k > 0 ? 255 - cb : cb) * k)},${a})`;
  g.save(); g.beginPath(); g.arc(c, c, R, 0, TAU); g.clip();
  g.fillStyle = kind === 2 ? mixc(0.55, 1) : color; g.fillRect(0, 0, SZ, SZ);
  if (kind === 0) {
    // bands of uneven width and strength, bowed like lines of latitude seen from a little above
    const tilt = (r() - 0.5) * 0.5, bow = 0.1 + 0.2 * r();
    g.translate(c, c); g.rotate(tilt);
    for (let y = -R; y < R;) {
      const h = R * (0.05 + 0.22 * r() * r()), k = (r() - 0.5) * 0.7;
      g.strokeStyle = mixc(k, 0.35 + 0.5 * r()); g.lineWidth = h;
      g.beginPath(); g.ellipse(0, y + h / 2 - R * bow, R * 1.6, R * bow * 2, 0, 0.05 * Math.PI, 0.95 * Math.PI); g.stroke();
      y += h * (0.7 + 0.9 * r());
    }
    if (r() < 0.6) { g.fillStyle = mixc(r() < 0.5 ? 0.45 : -0.35, 0.6); g.beginPath(); g.ellipse((r() - 0.5) * R, (r() - 0.3) * R * 0.8, R * 0.2, R * 0.1, 0, 0, TAU); g.fill(); }   // a storm
    g.setTransform(1, 0, 0, 1, 0, 0);
  } else if (kind === 1) {
    for (let i = 0; i < 16; i++) { const x = c + (r() - 0.5) * R * 2, y = c + (r() - 0.5) * R * 2, rad = R * (0.12 + 0.4 * r() * r()), gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, mixc((r() - 0.6) * 0.8, 0.5)); gr.addColorStop(1, mixc(0, 0)); g.fillStyle = gr; g.fillRect(0, 0, SZ, SZ); }
    for (let i = 0; i < 9; i++) {   // craters: a dark bowl with a lit lower-right lip
      const x = c + (r() - 0.5) * R * 1.7, y = c + (r() - 0.5) * R * 1.7, rad = R * (0.03 + 0.1 * r() * r());
      g.fillStyle = mixc(-0.5, 0.5); g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill();
      g.strokeStyle = mixc(0.5, 0.5); g.lineWidth = 0.8; g.beginPath(); g.arc(x, y, rad, 0.1 * Math.PI, 0.8 * Math.PI); g.stroke();
    }
  } else {
    for (let i = 0; i < 8; i++) { const x = c + (r() - 0.5) * R * 2, y = c + (r() - 0.5) * R * 2, rad = R * (0.2 + 0.4 * r()), gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, mixc(r() < 0.5 ? 0.9 : 0.15, 0.45)); gr.addColorStop(1, mixc(0.5, 0)); g.fillStyle = gr; g.fillRect(0, 0, SZ, SZ); }
    g.lineCap = 'round';
    for (let i = 0; i < 7; i++) {   // cracks
      let x = c + (r() - 0.5) * R * 1.6, y = c + (r() - 0.5) * R * 1.6, a = r() * TAU;
      g.strokeStyle = r() < 0.6 ? 'rgba(255,255,255,0.55)' : mixc(-0.3, 0.45); g.lineWidth = 0.5 + 0.6 * r(); g.beginPath(); g.moveTo(x, y);
      for (let q = 0; q < 4; q++) { a += (r() - 0.5) * 1.1; x += Math.cos(a) * R * 0.22; y += Math.sin(a) * R * 0.22; g.lineTo(x, y); }
      g.stroke();
    }
  }
  // the light: bright up-left, falling to a dark side that is not quite black
  const sh = g.createRadialGradient(c - R * 0.55, c - R * 0.6, 0, c - R * 0.55, c - R * 0.6, R * 2.1);
  [[0, 'rgba(255,250,240,0.5)'], [0.14, 'rgba(255,250,240,0.08)'], [0.36, 'rgba(10,10,24,0.25)'], [0.6, 'rgba(10,10,24,0.9)'], [1, 'rgba(6,6,14,0.97)']].forEach(([o, col]) => sh.addColorStop(o, col));
  g.fillStyle = sh; g.fillRect(0, 0, SZ, SZ);
  g.restore();
  // out of focus at the edge: the disc fades over its last tenth
  g.globalCompositeOperation = 'destination-in';
  const ed = g.createRadialGradient(c, c, R * 0.86, c, c, R); ed.addColorStop(0, '#000'); ed.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = ed; g.fillRect(0, 0, SZ, SZ);
  g.globalCompositeOperation = 'destination-over';
  rg(g, c, c, SZ * 0.5, [[0, rgba(color, 0.2)], [0.56, rgba(color, 0.14)], [0.72, rgba(color, 0.05)], [1, rgba(color, 0)]]);   // haze, behind the disc
});
// v74: a lump of rock: an uneven outline, lit from the upper left like the planets, with a pit or two. Four shapes.
const rock = (color, v) => make('rock' + color + v, g => {
  const c = SZ / 2, r = mulberry32(hash32(v, 313)), n = 9 + Math.floor(r() * 4), R = SZ * 0.4, sq = 0.6 + 0.4 * r(), tl = r() * TAU;
  g.translate(c, c); g.rotate(tl); g.scale(1, sq); g.beginPath();
  for (let i = 0; i < n; i++) { const a = i / n * TAU, d = R * (0.62 + 0.38 * r()); i ? g.lineTo(Math.cos(a) * d, Math.sin(a) * d) : g.moveTo(Math.cos(a) * d, Math.sin(a) * d); }
  g.closePath(); g.setTransform(1, 0, 0, 1, 0, 0); g.save(); g.clip();
  g.fillStyle = color; g.fillRect(0, 0, SZ, SZ);
  for (let i = 0; i < 4; i++) { const x = c + (r() - 0.5) * R * 1.3, y = c + (r() - 0.5) * R * 1.3, rad = R * (0.08 + 0.14 * r()); g.fillStyle = 'rgba(8,8,18,0.4)'; g.beginPath(); g.arc(x, y, rad, 0, TAU); g.fill(); }
  const sh = g.createRadialGradient(c - R * 0.6, c - R * 0.65, 0, c - R * 0.6, c - R * 0.65, R * 2);
  [[0, 'rgba(255,250,240,0.45)'], [0.2, 'rgba(255,250,240,0.05)'], [0.45, 'rgba(10,10,24,0.4)'], [0.75, 'rgba(8,8,18,0.92)']].forEach(([o, col]) => sh.addColorStop(o, col));
  g.fillStyle = sh; g.fillRect(0, 0, SZ, SZ); g.restore();
});
// A point of light
const dot = color => make('dot' + color, g => rg(g, SZ / 2, SZ / 2, SZ / 2, [[0, '#ffffff'], [0.12, rgba(color, 0.95)], [0.4, rgba(color, 0.25)], [1, rgba(color, 0)]]));
// A bright star with diffraction spikes (4 like Hubble, or 6 with two short ones like Webb)
const star = (color, spikes) => make('star' + color + spikes, g => {
  g.globalCompositeOperation = 'lighter';
  rg(g, SZ / 2, SZ / 2, SZ * 0.3, [[0, '#ffffff'], [0.1, '#ffffff'], [0.25, rgba(color, 0.7)], [1, rgba(color, 0)]]);
  for (let k = 0; k < spikes; k++) {
    const a = Math.PI * k / (spikes / 2) + (spikes === 4 ? 0 : Math.PI / 6), len = SZ * (spikes === 6 && k % 3 === 0 ? 0.3 : 0.5);
    const x1 = SZ / 2 + Math.cos(a) * len, y1 = SZ / 2 + Math.sin(a) * len, gr = g.createLinearGradient(SZ / 2, SZ / 2, x1, y1);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.3, rgba(color, 0.5)); gr.addColorStop(1, rgba(color, 0));
    g.strokeStyle = gr; g.lineWidth = 1.6; g.beginPath(); g.moveTo(SZ / 2, SZ / 2); g.lineTo(x1, y1); g.stroke();
  }
});
// A spiral galaxy seen at a tilt: warm core, two dusty blue arms of small stars
const galaxy = (color, v) => make('gal' + color + v, g => {
  const r = mulberry32(hash32(v, 53)); g.globalCompositeOperation = 'lighter';
  g.translate(SZ / 2, SZ / 2); g.scale(1, 0.55 + 0.3 * r()); g.translate(-SZ / 2, -SZ / 2);
  rg(g, SZ / 2, SZ / 2, SZ * 0.46, [[0, rgba(color, 0.35)], [0.5, rgba(color, 0.1)], [1, rgba(color, 0)]]);
  for (let arm = 0; arm < 2; arm++) for (let i = 0; i < 90; i++) {
    const t = i / 90, a = arm * Math.PI + t * 4.4, rad = SZ * (0.05 + 0.4 * t), j = (r() - 0.5) * SZ * 0.07;
    const x = SZ / 2 + Math.cos(a) * rad + j, y = SZ / 2 + Math.sin(a) * rad + (r() - 0.5) * SZ * 0.07, s = 1 + 3.5 * r() * (1 - t * 0.5);
    const gr = g.createRadialGradient(x, y, 0, x, y, s); gr.addColorStop(0, rgba(color, 0.55)); gr.addColorStop(1, rgba(color, 0)); g.fillStyle = gr; g.fillRect(x - s, y - s, s * 2, s * 2);
  }
  rg(g, SZ / 2, SZ / 2, SZ * 0.16, [[0, '#fffaf0'], [0.3, 'rgba(255,224,170,0.7)'], [1, 'rgba(255,200,120,0)']]);
});

// Build a stroke's stamps. M.space: { kind: 'nebula' | 'stars' | 'galaxy' | 'dust', a, b: colours }.
// line: { xs, ys, w, L, n, w0 } or beads: [{ x, y, r }]. Stamps are [sprite, x, y, r, turn, alpha, over?].
// Gas is laid "over" (ordinary see-through paint), so stacked clouds mix their colours but never get brighter than
// the colours themselves; only stars add light. To keep the stroke's line from showing, the cloud wanders off the
// line, thins and thickens along it, and its stars, wisps and the odd planet scatter far out, fainter with distance.
const PLANETS = ['#d9a066', '#8fb7e8', '#c9785a', '#b7a6d9', '#9ad0b0'];
// L0: where this stroke starts along the stroke it was cut from (0 if never erased). Along a line, every knot of
// stamps sits at a fixed place on that original line and is seeded by the place alone (v30), so erasing part of a
// stroke removes the knots under the eraser and leaves every other one exactly as it was. (Before, each remaining
// piece was seeded afresh from its own start, so one touch of the eraser rearranged the whole stroke.)
export function spaceShape(M, id, line, beads, L0 = 0, tint = null) {
  let rr = mulberry32(hash32(id, 808)), rr2 = mulberry32(hash32(id, 809));
  const r = () => rr(), r2 = () => rr2();
  const st = [], tw = [], dr = [], up = [], K = tint && M.space.kind === 'nebula' ? { ...M.space, a: tint.toLowerCase(), b: second(M.space, tint) } : tint && M.space.tinted ? { ...M.space, a: pale(tint), b: tint.toLowerCase() } : M.space, path = new Path2D();
  const TC = (tint || M.space.a).toLowerCase();   // v74: the colour the Planets brush works round
  // A planet: upright (see drawUpright), laid over, sized so its disc is r across
  const addPlanet = (x, y, rad) => { const q = Math.floor(r() * PLANETS.length * 6); up.push([planet(PLANETS[q % PLANETS.length], Math.floor(q / PLANETS.length) % 3, q % 2), x, y, rad / 0.6, 0.94, true]); };
  // Star brushes keep to the line you draw (v25): no wandering, no thin patches, a short scatter
  const tight = K.kind === 'stars' || K.kind === 'worlds';   // r2: seeds for v25's additions, so older parts stay as they were
  const around = (x, y, d) => { const a = r() * TAU, k = d * Math.sqrt(r()); return [x + Math.cos(a) * k, y + Math.sin(a) * k]; };
  // Far scatter: most land near, a few very far (reach = how many R out the farthest go); returns [x, y, 0..1 distance]
  const far = (x, y, R, reach) => { const a = r() * TAU, u = Math.pow(r(), 1.7), d = R * (0.2 + reach * u); return [x + Math.cos(a) * d, y + Math.sin(a) * d, u]; };
  const tiny = (x, y, R, col, reach = 3.4) => { const [px, py, u] = far(x, y, R, reach), s = R * (0.02 + 0.09 * r() * r()) * (1 - 0.4 * u); st.push([dot(col), px, py, s, 0, (0.2 + 0.8 * r() * r()) * (1 - 0.55 * u) + 0.1]); };
  const bright = (x, y, s, col) => { const sp = 6; r(); r(); /* always six spikes (v29) */ up.push([star(col, sp), x, y, s, 0.6 + 0.35 * r()]); tw.push([x, y, s, r() * TAU, 0.6 + 2.2 * r(), 0, sp]); };
  const extras = (x, y, R) => {
    if (r() < 0.035) { const [px, py] = far(x, y, R, tight ? 1.2 : 3); addPlanet(px, py, R * (0.05 + 0.1 * r())); r(); }
    if (r() < 0.03) { const [px, py] = far(x, y, R, tight ? 1.4 : 3.5); st.push([galaxy('#a9c4ff', Math.floor(r() * 3)), px, py, R * (0.2 + 0.25 * r()), r() * TAU, 0.5 + 0.4 * r()]); }
  };
  const near = (x, y, Rs) => { const a = r() * TAU, d = Rs * Math.sqrt(r()); return [x + Math.cos(a) * d, y + Math.sin(a) * d]; };   // v63: spread evenly over the disc (they crowded the middle, so the band read as thinner than the brush)
  let one = false;
  const knot = (x, y, R, ang = 0, Rs = R) => {
    if (K.kind === 'nebula') {
      { r2(); r2(); r2(); r2(); r2(); }   // (seeds once spent on v25's filaments, removed in v27: kept so drift stays as it was)
      // Slow drift: now and then a puff or a filament that wanders about its place (drawn each frame, see drawTwinkles)
      if (r2() < 0.22) { const fil = r2() < 0 * 0.35, [hx, hy] = [x + (r2() - 0.5) * R * 1.6, y + (r2() - 0.5) * R * 1.6]; dr.push([fil ? filament('#ffffff', Math.floor(r2() * 4)) : puff(r2() < 0.5 ? K.a : K.b, Math.floor(r2() * 3)), hx, hy, R * (fil ? 1.1 + 0.8 * r2() : 0.5 + 0.6 * r2()), r2() * TAU, 0.05 + 0.09 * r2(), R * (0.5 + 0.7 * r2()), fil ? ang + (r2() - 0.5) : r2() * TAU, fil ? 0.4 : 0.3]); }
      const [ox, oy] = around(x, y, R * 0.7); st.push([puff(K.b, Math.floor(r() * 3)), ox, oy, R * (0.9 + 0.9 * r()), r() * TAU, 0.35 + 0.3 * r(), true]);
      const [mx, my] = around(x, y, R * 0.4); st.push([puff(K.a, Math.floor(r() * 3)), mx, my, R * (0.45 + 0.6 * r()), r() * TAU, 0.4 + 0.4 * r(), true]);
      if (r() < 0.3) { const [wx, wy, u] = far(x, y, R, 2.6); st.push([puff(r() < 0.5 ? K.a : K.b, Math.floor(r() * 3)), wx, wy, R * (0.3 + 0.5 * r()), r() * TAU, 0.3 * (1 - 0.6 * u), true]); }   // outlying wisp
      // Gas only (v28): the stars, planets and galaxies a nebula used to bring are made and thrown away, so the
      // clouds of existing drawings stay where they were
      const k0 = [st.length, tw.length, up.length];
      for (let k = 0, n = Math.floor(r() * r() * 7); k < n; k++) tiny(x, y, R, r() < 0.75 ? '#ffffff' : K.a);
      if (r() < 0.1) { const [sx, sy] = far(x, y, R, 2.5); bright(sx, sy, R * (0.18 + 0.4 * r() * r()), '#dfe9ff'); }
      extras(x, y, R);
      st.length = k0[0]; tw.length = k0[1]; up.length = k0[2];
    } else if (K.kind === 'dust') {
      st.push([dust(st.length % 3), ...around(x, y, R * 0.4), R * (0.7 + 0.6 * r()), r() * TAU, 0.9, true]);
    } else if (K.kind === 'worlds') {
      // v74: planets, moons, asteroids and debris. Each takes a shade of its own near the colour in hand. Planets are
      // mostly a fraction of the brush's width; about one in eight is as wide as the brush. Rs: half the brush's width.
      Rs *= 0.5;   // the star brushes' band is twice the brush's width; here Rs is half the width of the line itself
      const world = (x, y, rad) => { const col = hueNear(TC, r(), r()), q = Math.floor(r() * 6); up.push([planet(col, q % 3, q >> 1 & 1), x, y, rad / 0.6, 0.96, true]); };
      for (let k = 0, n = 3 + Math.floor(r() * 6); k < n; k++) { const [px, py] = near(x, y, Rs); up.push([rock(hueNear(TC, r(), r(), 0.3), Math.floor(r() * 4)), px, py, Rs * (0.012 + 0.03 * r() * r()), 0.5 + 0.45 * r(), true]); }   // debris
      for (let k = 0, n = Math.floor(r() * 3.2); k < n; k++) { const [px, py] = near(x, y, Rs * 0.95); up.push([rock(hueNear(TC, r(), r(), 0.4), Math.floor(r() * 4)), px, py, Rs * (0.05 + 0.1 * r() * r()), 0.95, true]); }   // asteroids
      if (r() < 0.34) { const [px, py] = near(x, y, Rs * 0.85); world(px, py, Rs * (0.08 + 0.1 * r())); }   // a moon
      const u = r();
      if (one || u < 0.06) { world(x, y, Rs * (one ? 0.7 + 0.3 * r() : 0.86 + 0.14 * r())); one = false; }
      else if (u < 0.3) { const rad = Rs * (0.26 + 0.5 * r() * r())   /* v75: planets generally larger (were 0.14 to 0.5) */, [px, py] = near(x, y, Math.max(0, Rs - rad)); world(px, py, rad); }
    } else if (K.kind === 'stars') {
      // Stars stay inside the brush's own width (Rs), whatever the brush size; only their sizes follow R
      for (let k = 0, n = 4 + Math.floor(r() * r() * 14); k < n; k++) { const [px, py] = near(x, y, Rs); st.push([dot(r() < 0.7 ? K.a : K.b), px, py, R * (0.02 + 0.09 * r() * r()), 0, 0.3 + 0.7 * r() * r()]); }
      if (r() < 0.25) { const [sx, sy] = near(x, y, Rs * 0.8); bright(sx, sy, Math.min(R * (0.15 + 0.4 * r() * r() * r()), Rs * 1.45), r() < 0.6 ? K.a : K.b); }
      if (r() < 0.06 && K.planets) { const [px, py] = near(x, y, Rs); addPlanet(px, py, R * (0.05 + 0.08 * r())); r(); }
    }
  };
  if (beads) {
    for (const [bi, b] of beads.entries()) {
      const R = b.r * 4;
      path.moveTo(b.x + b.r, b.y); path.arc(b.x, b.y, b.r, 0, TAU);
      if (bi % 2 && beads.length > 2) continue;   // every other bead: big stamps overlap otherwise
      if (K.kind === 'worlds') { one = true; knot(b.x, b.y, R, 0, b.r * 2); }   // v74: a tap is one planet the size of the dot
      else if (K.kind === 'stars') { bright(b.x, b.y, R * (0.3 + 0.48 * r() * r()), r() < 0.6 ? K.a : K.b); for (let k = 0; k < 3; k++) tiny(b.x, b.y, R, K.a, 2.5); }
      else if (K.kind === 'galaxy') st.push([galaxy(K.a, st.length % 3), b.x, b.y, R * (0.8 + 0.4 * r()), r() * TAU, 1]);
      else knot(b.x, b.y, R * 0.8);
    }
  } else {
    const { xs, ys, w, L, n, w0 } = line, R0 = w0 * 4.5;
    // The cloud's centre line wanders either side of the drawn line, and its density swells and thins
    const p1 = r() * TAU, p2 = r() * TAU, p3 = r() * TAU, f1 = 1 / (R0 * (2.5 + 2 * r())), f2 = 1 / (R0 * (0.9 + 0.8 * r())), f3 = 1 / (R0 * (3 + 3 * r()));
    // Knots sit on a fixed grid along the original line, a third of a cloud's radius apart, each seeded by its place
    const step = R0 * 0.34;
    one = K.kind === 'worlds' && !L0 && L[n - 1] < step * 1.5;   // a tap with the Planets brush is one planet
    let gap = 0, kNext = Math.ceil((L0 - 1e-6) / step);
    for (let i = 0; i < n; i++) {
      path.moveTo(xs[i] + w[i], ys[i]); path.arc(xs[i], ys[i], Math.max(w[i], 1e-4), 0, TAU);
      const La = L0 + L[i];
      if (La < kNext * step) continue;
      const kk = Math.floor(La / step); kNext = kk + 1;
      rr = mulberry32(hash32(id, kk, 808)); rr2 = mulberry32(hash32(id, kk, 809));
      const R = R0 * (0.5 + 0.5 * w[i] / (w0 * 1.35) + 0.2) * (0.7 + 0.6 * r());
      const a = Math.max(i - 1, 0), b = Math.min(i + 1, n - 1), dx = xs[b] - xs[a], dy = ys[b] - ys[a], d = Math.hypot(dx, dy) || 1;
      const off = tight ? 0 : R0 * (0.75 * Math.sin(La * f1 + p1) + 0.4 * Math.sin(La * f2 + p2)), x = xs[i] - dy / d * off, y = ys[i] + dx / d * off;
      if (K.kind !== 'galaxy' && !tight && Math.sin(La * f3 + p3) < -0.55 && r() < 0.75) { if (r() < 0.5) { tiny(x, y, R, '#ffffff'); if (K.kind === 'nebula') st.pop(); } continue; }   // a thin patch
      if (K.kind === 'galaxy') {
        if (gap <= 0) { st.push([galaxy(K.a, st.length % 3), ...around(x, y, R * 0.5), R * (0.6 + 0.6 * r()), r() * TAU, 1]); gap = 4 + Math.floor(r() * 4); }
        gap--; if (r() < 0.5) tiny(x, y, R * 1.5, '#ffffff');
      } else knot(x, y, R, Math.atan2(dy, dx), tight ? Math.max(w[i], w0 * 0.85) * 2 : w[i] * 1.5);   // v63: star brushes fill the brush's whole width, and a quick hand no longer thins them
    }
  }
  return { paths: { 1: path }, w0: line ? line.w0 : beads[0].r, ink: null, stamps: st, up, tw: tw.slice(0, 8), drift: dr, noHide: true };
}
// Star spikes all point the same way, whatever the copy's turn (v28): bright stars are kept apart from the other stamps
// (shape.up: [sprite, x, y, r, alpha]) and drawn upright at each copy's place. The whole picture still turns as one.
// v83: how much starlight each part of the picture has already been given, in a pattern (Tiles, Kaleido): a grid over the layer.
// Copies that meet pile star on star until the spot is plain white, so a star that would land where there is enough light
// already is left out. Switched on by compose.js while it draws the still layers; cleared at every full redraw.
export const crowd = { on: false, g: null, n: 0, reset() { this.g = null; } };
const CG = 96;
function crowded(c, px, py, R, a) {
  const W = c.canvas.width, H = c.canvas.height, q = Math.max(W, H) / CG;
  if (!crowd.g || crowd.n !== W * 8192 + H) { crowd.g = new Float32Array(CG * CG); crowd.n = W * 8192 + H; }
  const x0 = Math.max(0, Math.floor((px - R) / q)), x1 = Math.min(CG - 1, Math.floor((px + R) / q)), y0 = Math.max(0, Math.floor((py - R) / q)), y1 = Math.min(CG - 1, Math.floor((py + R) / q));
  if (x1 < x0 || y1 < y0) return false;
  const cells = (x1 - x0 + 1) * (y1 - y0 + 1), add = a * Math.min(1, Math.PI * R * R / (cells * q * q)); let sum = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) sum += crowd.g[y * CG + x];
  if (sum / cells > CROWD_MAX) return true;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) crowd.g[y * CG + x] += add;
  return false;
}
const CROWD_MAX = 0.16;
export function drawUpright(c, up) {
  const m = c.getTransform(), k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  c.save(); c.globalCompositeOperation = 'lighter';
  for (const [img, x, y, r, a, over] of up) {
    const px = m.a * x + m.c * y + m.e, py = m.b * x + m.d * y + m.f, R = r * k;
    if (crowd.on && !over && crowded(c, px, py, R * 0.3, a)) continue;
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = a; c.globalCompositeOperation = over ? 'source-over' : 'lighter'; c.drawImage(img, px - R, py - R, 2 * R, 2 * R);
  }
  c.restore();
}
export function drawStamps(c, stamps) {
  const m = crowd.on ? c.getTransform() : null, k = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
  for (const [img, x, y, r, turn, a, over] of stamps) {
    if (m && !over && crowded(c, m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f, r * k * 0.5, a)) continue;
    c.globalCompositeOperation = over ? 'source-over' : 'lighter'; c.globalAlpha = a;
    if (turn) { c.save(); c.translate(x, y); c.rotate(turn); c.drawImage(img, -r, -r, 2 * r, 2 * r); c.restore(); }
    else c.drawImage(img, x - r, y - r, 2 * r, 2 * r);
  }
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
}
// Twinkle: a few stars per stroke swell and fade, each at its own pace. X is the frame buffer, in drawing space.
// maxDrift: how many drifting pieces per stroke (7 in free mode, none with copies: each is an image copy per copy per frame)
// uOf (v89, Dissolve): how far through its life a dissolving mark is (0 to 1), else -1: each drifting puff and each
// twinkling star leaves at a moment of its own, shrinking to nothing (they used to stay whole until the mark was removed)
const leaveF = (s, U, q, salt) => { if (U < 0) return 1; const at = 0.08 + 0.72 * hashFrac(s.seed == null ? s.id : s.seed, q, salt), x = clamp((U - at) / 0.14, 0, 1); return 1 - x * x * (3 - 2 * x); };
export function drawTwinkles(X, strokes, hidden, S, maxDrift = 7, uOf = null) {
  const flare = star('#ffffff', 4), flare6 = star('#ffffff', 6), maxTw = maxDrift > 1 ? 8 : 2;   // fewer twinklers where there are many copies
  // Drifting gas and filaments: each circles its place slowly, turning a little (laid over, like the rest of the gas)
  for (const s of strokes) {
    const dr = s._shape && s._shape.drift;
    if (!dr || !dr.length || hidden.has(s)) continue;
    const U = uOf ? uOf(s) : -1;
    forCopies(X, () => {
      for (let k = 0; k < dr.length && k < maxDrift; k++) {
        const [img, x, y, r0, ph, rate, reach, turn, a] = dr[k], r = r0 * leaveF(s, U, k, 0x7e);
        if (r < r0 * 0.02) continue;
        const t = S * rate + ph;
        X.globalAlpha = a * (0.65 + 0.35 * Math.sin(t * 1.7));
        X.save(); X.translate(x + Math.cos(t) * reach, y + Math.sin(t * 0.8) * reach * 0.7); X.rotate(turn + 0.25 * Math.sin(t * 0.6)); X.drawImage(img, -r, -r, 2 * r, 2 * r); X.restore();
      }
    }, s);
  }
  X.globalCompositeOperation = 'lighter';
  for (const s of strokes) {
    const tw = s._shape && s._shape.tw;
    if (!tw || !tw.length || hidden.has(s)) continue;
    const U = uOf ? uOf(s) : -1;
    forCopies(X, () => {
      const m = X.getTransform(), kk = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
      X.save(); X.setTransform(1, 0, 0, 1, 0, 0);
      for (let q = 0; q < tw.length && q < maxTw; q++) { const [x, y, r, ph, rate, , sp = 4] = tw[q], a = 0.5 + 0.5 * Math.sin(S * rate + ph), k = r * (0.7 + 0.7 * a) * kk * leaveF(s, U, q, 0x7f), px = m.a * x + m.c * y + m.e, py = m.b * x + m.d * y + m.f; X.globalAlpha = (0.15 + 0.75 * a * a) * (maxTw > 2 ? 1 : 0.45); X.drawImage(sp === 6 ? flare6 : flare, px - k, py - k, 2 * k, 2 * k); }
      X.restore();
    }, s);
  }
  X.globalCompositeOperation = 'source-over'; X.globalAlpha = 1;
}
// The backdrop's faint stars, as one motif (v30). compose.js draws it once per copy into a layer of its own, so the stars
// turn, fold, spiral and tile with the picture. v82: one depth of the sky at a time (i). Its stars are fixed places in
// rings going outward, so a wider view (E: half the width seen) only adds more round the ones already there. n: how many
// in the view at the middle zoom; size: how large. Seeded: the same sky every time.
export function drawBgStars(c, i, n, E, size) {
  const r = mulberry32(2024 + i * 977), all = Math.min(2500, Math.round(n * (E / 1.15) ** 2 * 1.02));
  for (let j = 0; j < all; j++) {
    // (star j lies on the edge of the square that holds j stars at this density)
    const e = 1.15 * Math.sqrt((j + r()) / n), u = (r() * 2 - 1) * e, side = Math.floor(r() * 4), s = (0.0012 + 0.0042 * r() * r()) * size, a = 0.25 + 0.75 * r() * r(), red = 200 + 55 * r() | 0, gr = 205 + 50 * r() | 0;
    c.fillStyle = `rgba(${red},${gr},255,${a})`;
    c.beginPath(); c.arc(side === 0 ? e : side === 1 ? -e : u, side === 2 ? e : side === 3 ? -e : u, s, 0, TAU); c.fill();
  }
}
// Deep-field backdrop: black with a faint colour haze, drawn once and reused (its stars are a layer of their own)
let bg = null;
export function drawSpaceBg(ctx, W, H) {
  if (!bg) {
    bg = document.createElement('canvas'); bg.width = bg.height = 768;
    const g = bg.getContext('2d'), r = mulberry32(2024);
    g.fillStyle = '#03040a'; g.fillRect(0, 0, 768, 768);
    g.globalCompositeOperation = 'lighter';
    for (const [x, y, rad, col] of [[200, 240, 420, 'rgba(40,24,90,0.35)'], [560, 520, 380, 'rgba(12,50,84,0.3)'], [420, 120, 260, 'rgba(84,24,50,0.2)']]) { const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 768, 768); }
  }
  const k = Math.max(W, H);
  ctx.drawImage(bg, (W - k) / 2, (H - k) / 2, k, k);
}
// Film grain over the whole view (Space). One pattern fill per
// frame. The grain holds still and there are no scratches or specks (v30: both removed at the owner's request).
let grain = null;
export function drawFilm(ctx, W, H, now, still) {
  if (!grain) {
    grain = document.createElement('canvas'); grain.width = grain.height = 256;
    const g = grain.getContext('2d'), r = mulberry32(1927), im = g.createImageData(256, 256), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const v = r(), lum = v < 0.5 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = lum; d[i + 3] = Math.floor(Math.pow(Math.abs(v - 0.5) * 2, 2.2) * 34); }
    g.putImageData(im, 0, 0);
  }
  // Film grain again (v39): the sheet lands somewhere new 12 times a second, turned or flipped, so no fixed layer and
  // no tile edge can be picked out. No scratches or specks. (v38's two slowly drifting grains still read as a still
  // sheet, and its tiling showed.) One pattern fill per frame. It holds still with reduced motion. Grows with Size.
  const sc = Math.max(1, Math.round(Math.max(W, H) / 700)) * fs(), r = mulberry32(still ? 7 : 9000 + Math.floor(now / 1000 * 12));
  const q = Math.floor(r() * 4), fx = r() < 0.5 ? -1 : 1, pat = ctx.createPattern(grain, 'repeat');
  pat.setTransform(new DOMMatrix().translate(r() * 256 * sc, r() * 256 * sc).rotate(q * 90).scale(sc * fx, sc));
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pat; ctx.fillRect(0, 0, W, H);
  // (No shading toward the edge: v30's blended through a warm grey on its way to black, which showed as a bright ring.)
  ctx.restore();
}
