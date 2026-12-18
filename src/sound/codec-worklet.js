// Codec (v59): what a low bit-rate audio codec does to sound, done for effect. The sound is cut into short overlapping
// frames and each is turned into its spectrum; only the strongest few parts are kept, the top is cut off, levels are
// rounded to coarse steps, and now and then a frame's spectrum is held over. Put back together it warbles and rings
// the way a starved MP3 does. Runs in an AudioWorklet (the one part of the sound engine that is not built from the
// browser's own nodes); it is 512 samples late (about 11 ms), which the graph allows for on the drums.
const N = 512, HOP = 128, H = N / 2;
const WIN = new Float32Array(N); for (let i = 0; i < N; i++) WIN[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const COS = new Float32Array(H), SIN = new Float32Array(H); for (let i = 0; i < H; i++) { COS[i] = Math.cos(2 * Math.PI * i / N); SIN[i] = Math.sin(2 * Math.PI * i / N); }
const REV = new Uint16Array(N); for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); REV[i] = r; }
function fft(re, im, inv) {
  for (let i = 0; i < N; i++) { const j = REV[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) for (let k = 0; k < half; k++) {
      const c = COS[k * step], s = inv ? SIN[k * step] : -SIN[k * step], a = i + k, b = a + half;
      const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
class Codec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.amt = 0.6;
    this.port.onmessage = e => { if (e.data && typeof e.data.amt === 'number') this.amt = Math.max(0, Math.min(1, e.data.amt)); };
    this.ch = [0, 1].map(() => ({ inp: new Float32Array(N), out: new Float32Array(N + HOP), hold: new Float32Array(H + 1), frame: 0 }));
    this.pos = 0; this.re = new Float32Array(N); this.im = new Float32Array(N); this.mag = new Float32Array(H + 1); this.srt = new Float32Array(H + 1);
  }
  frame(c) {
    const { re, im, mag, srt } = this, a = this.amt;
    for (let i = 0; i < N; i++) { re[i] = c.inp[i] * WIN[i]; im[i] = 0; }
    fft(re, im, false);
    // how much is kept: bins (of 257), band width, level steps
    const keep = Math.round(70 * Math.pow(1 - a, 1.6) + 5), top = Math.round(H * (0.62 - 0.42 * a)), stepDb = 2 + 7 * a;
    for (let k = 0; k <= H; k++) { mag[k] = k < top ? Math.hypot(re[k], im[k]) : 0; srt[k] = mag[k]; }
    srt.sort(); const thr = srt[Math.max(0, H - keep)];
    const held = a > 0.35 && (c.frame++ % 5) === 3;   // every fifth frame repeats the last spectrum's levels: the smear of a codec
    for (let k = 0; k <= H; k++) {
      let m = mag[k];
      if (m < thr || m < 1e-7) m = 0;
      else { const db = 20 * Math.log10(m); m = Math.pow(10, Math.round(db / stepDb) * stepDb / 20); }
      if (held) m = c.hold[k]; else c.hold[k] = m;
      const g = mag[k] > 1e-9 ? m / mag[k] : 0;
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < H) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) c.out[i] += re[i] / N * WIN[i] * 0.5;
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0], n = out[0] ? out[0].length : 0;
    for (let i = 0; i < n; i++) {
      for (let q = 0; q < out.length && q < 2; q++) {
        const c = this.ch[q], x = inp[q] ? inp[q][i] : inp[0] ? inp[0][i] : 0;
        c.inp[N - HOP + this.pos] = x;
        out[q][i] = c.out[this.pos];
      }
      if (++this.pos === HOP) {
        this.pos = 0;
        for (let q = 0; q < 2; q++) {
          const c = this.ch[q];
          c.out.copyWithin(0, HOP); c.out.fill(0, N);
          this.frame(c);
          c.inp.copyWithin(0, HOP);
        }
      }
    }
    return true;
  }
}
registerProcessor('drawbar-codec', Codec);
