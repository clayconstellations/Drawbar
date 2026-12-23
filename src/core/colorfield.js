// Colour field (v49): any colour for the brush, in the styles that pick brush and colour separately. One rectangle
// that sits in the colour row itself (nothing opens over the drawing): hue runs left to right, with a strip of greys
// at the left end; top to bottom goes from white through the full colour to nearly black. It replaces v48's nine set
// colours and pop-up wheel. (In the music a picked colour counts by its hue, in twelve steps, with pale and dark greys
// as two more: see tintStep in styles/index.js. So a new shade of the same hue does not change the notes.)
const GREY = 0,   /* v53: no strip of greys (white is still the top edge) */ TOP = 0.42, BOT = 0.58, DARK = 0.42;   // greys' share of the width; the full colour's band; the darkest value (v52: 0.42, was 0.14, which could not be seen on the dark canvas)
const hex = v => Math.round(v).toString(16).padStart(2, '0');
const rgb = (h, s, v) => { const f = n => { const k = (n + h * 6) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); }; return [f(5), f(3), f(1)]; };
// where in the rectangle (0 to 1 each way) -> hue, saturation, value
function at(x, y) {
  if (x < GREY) return [0, 0, 1 - (1 - DARK) * y];
  const h = Math.min(0.9999, (x - GREY) / (1 - GREY));
  return y < TOP ? [h, y / TOP, 1] : y <= BOT ? [h, 1, 1] : [h, 1, 1 - (1 - DARK) * (y - BOT) / (1 - BOT)];
}
// a colour -> the nearest place in the rectangle (colours that are both pale and dark have no exact place)
function where(c) {
  const r = parseInt(c.slice(1, 3), 16) / 255, g = parseInt(c.slice(3, 5), 16) / 255, b = parseInt(c.slice(5, 7), 16) / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  const h = !d ? 0 : (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6, s = mx ? d / mx : 0;
  if (s < 0.1) return [0.5, 0];   // greys have no place since v53: the marker goes to the white edge
  const x = GREY + h * (1 - GREY), dark = 1 - mx, pale = 1 - s;
  return [x, dark > pale ? BOT + (1 - BOT) * Math.min(1, dark / (1 - DARK)) : pale < 0.03 ? (TOP + BOT) / 2 : TOP * s];
}
export const pickAt = (x, y) => { const [r, g, b] = rgb(...at(Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y)))); return '#' + hex(r) + hex(g) + hex(b); };
// Builds the field inside `host` (once); onPick(hex) runs on every move of the finger
export function colorField(host, onPick, name = 'Color') {
  host.innerHTML = '<canvas width="360" height="48" aria-hidden="true"></canvas><i class="cfdot"></i>';
  host.setAttribute('role', 'slider'); host.setAttribute('aria-label', name); host.tabIndex = 0;
  const cv = host.querySelector('canvas'), dot = host.querySelector('i'), x = cv.getContext('2d'), W = cv.width, H = cv.height, img = x.createImageData(W, H);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) { const c = rgb(...at((px + 0.5) / W, (py + 0.5) / H)), i = (py * W + px) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255; }
  x.putImageData(img, 0, 0);
  let on = false, pos = [0.5, 0.5];
  const show = () => { dot.style.left = pos[0] * 100 + '%'; dot.style.top = pos[1] * 100 + '%'; };
  const take = e => { const r = host.getBoundingClientRect(); pos = [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]; show(); const c = pickAt(...pos); dot.style.background = c; onPick(c); };
  host.addEventListener('pointerdown', e => { on = true; try { host.setPointerCapture(e.pointerId); } catch (err) {} take(e); e.preventDefault(); });
  host.addEventListener('pointermove', e => { if (on) take(e); });
  const end = () => { on = false; }; host.addEventListener('pointerup', end); host.addEventListener('pointercancel', end);
  host.addEventListener('keydown', e => { const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.06], ArrowDown: [0, 0.06] }[e.key]; if (!d) return; pos = [Math.max(0, Math.min(1, pos[0] + d[0])), Math.max(0, Math.min(1, pos[1] + d[1]))]; show(); const c = pickAt(...pos); dot.style.background = c; onPick(c); e.preventDefault(); });
  // set(hex): put the marker on a colour that came from elsewhere (a style's starting colour, undo of a tab switch)
  return { set(c) { if (on) return; dot.style.background = c; if (pickAt(...pos).toLowerCase() === c.toLowerCase()) return; pos = where(c); show(); } };
}
