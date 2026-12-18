// Spectral thinning (v60), after the Thin stage of the owner's Relay and Prism module prototypes. The sound is cut
// into overlapping frames and each is turned into its spectrum. The parts of the spectrum are ranked by level (only
// those within 50 dB of the frame's loudest, so "quiet" means quiet sound and not the noise floor), and only a window
// of that ranking is let through: at a low amount nearly everything, at a high amount a few sharp partials. The mask
// is smoothed over time (stability), so partials fade in and out and never switch, and the level is made up to that
// of the sound going in. Tilt leans the ranking toward highs or lows. Amount and tilt are audio parameters, moved by
// the scheduler on slow waves (scheduleThin). Late by one frame (N samples: options.processorOptions.N).
class Thin extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'amt', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }, { name: 'tilt', defaultValue: 0, minValue: -1, maxValue: 1, automationRate: 'k-rate' }];
  }
  constructor(o) {
    super();
    const P = (o && o.processorOptions) || {}, N = this.N = P.N || 2048, H = this.H = N / 4, nb = this.nb = N / 2 + 1;
    this.keep = P.keep == null ? 1 : P.keep; this.stab = P.stab == null ? 0.4 : P.stab;
    this.win = new Float32Array(N); for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.cs = new Float32Array(N / 2); this.sn = new Float32Array(N / 2); for (let i = 0; i < N / 2; i++) { this.cs[i] = Math.cos(2 * Math.PI * i / N); this.sn[i] = Math.sin(2 * Math.PI * i / N); }
    const bits = Math.round(Math.log2(N)); this.rev = new Uint32Array(N); for (let i = 0; i < N; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } this.rev[i] = r; }
    this.oct = new Float32Array(nb); for (let k = 0; k < nb; k++) this.oct[k] = Math.log2(Math.max(20, k * sampleRate / N) / 1000);
    this.ch = [0, 1].map(() => ({ inp: new Float32Array(N), out: new Float32Array(N + H), mk: new Float32Array(nb).fill(1), g: 1 }));
    this.pos = 0; this.re = new Float32Array(N); this.im = new Float32Array(N); this.mag = new Float32Array(nb); this.rk = new Float32Array(nb); this.srt = new Float32Array(nb);
    this.port.onmessage = e => { const d = e.data || {}; if (typeof d.keep === 'number') this.keep = d.keep; if (typeof d.stab === 'number') this.stab = d.stab; };
  }
  fft(re, im, inv) {
    const N = this.N, rev = this.rev, cs = this.cs, sn = this.sn;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half, c = cs[k], s = inv ? sn[k] : -sn[k];
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  frame(c, t, tt) {
    const { re, im, mag, rk, srt, N, H, nb } = this, Mk = c.mk, q = 1 - 0.992 * Math.pow(t, 0.7);
    // nothing to thin (every map but the test maps): the frame goes straight back, with no transform, so an idle instance costs next to nothing
    if (q >= 0.999) { if (!c.idle) { Mk.fill(1); c.g = 1; c.idle = true; } const w = this.win; for (let i = 0; i < N; i++) c.out[i] += c.inp[i] * w[i] * w[i] * 0.5; return; }
    c.idle = false;
    for (let i = 0; i < N; i++) { re[i] = c.inp[i] * this.win[i]; im[i] = 0; }
    this.fft(re, im, false);
    let g = 1;
    if (q < 0.999) {
      let pk = 0;
      for (let k = 0; k < nb; k++) { const m = mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]), r = rk[k] = tt ? m * Math.pow(2, tt * 1.6 * this.oct[k]) : m; if (r > pk) pk = r; }
      const fl = pk * 0.00316; let na = 0;
      for (let k = 0; k < nb; k++) if (rk[k] >= fl) srt[na++] = rk[k];
      const act = srt.subarray(0, Math.max(1, na)); act.sort(); const top = act.length - 1;
      const lo = Math.pow(this.keep, 0.3) * (1 - q), tLo = Math.max(fl, act[Math.floor(lo * top)]), tHi = act[Math.min(top, Math.ceil((lo + q) * top))];
      const s = Math.exp(-H / (0.005 * Math.pow(400, this.stab) * sampleRate)); let ein = 0, eout = 0;
      for (let k = 0; k < nb; k++) { const m = mag[k], r = rk[k], tg = r >= tLo && r <= tHi ? 1 : 0; Mk[k] = Mk[k] * s + tg * (1 - s); ein += m * m; const o = m * Mk[k]; eout += o * o; }
      if (eout > 1e-14 && ein > 1e-14) g = Math.pow(Math.min(40, Math.sqrt(ein / eout)), 0.86);
    } else Mk.fill(1);
    c.g += (g - c.g) * 0.35; g = c.g;
    for (let k = 0; k < nb; k++) { const f = Mk[k] * g; re[k] *= f; im[k] *= f; }
    for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; } im[0] = 0; im[N / 2] = 0;
    this.fft(re, im, true);
    const sc = 0.5 / N; for (let i = 0; i < N; i++) c.out[i] += re[i] * sc * this.win[i];
  }
  process(inputs, outputs, prm) {
    const inp = inputs[0], out = outputs[0], n = out[0] ? out[0].length : 0, N = this.N, H = this.H, t = prm.amt[0], tt = prm.tilt[0];
    for (let i = 0; i < n; i++) {
      for (let q = 0; q < out.length && q < 2; q++) {
        const c = this.ch[q], x = inp[q] ? inp[q][i] : inp[0] ? inp[0][i] : 0;
        c.inp[N - H + this.pos] = x;
        out[q][i] = c.out[this.pos];
      }
      if (++this.pos === H) {
        this.pos = 0;
        for (let q = 0; q < 2; q++) { const c = this.ch[q]; c.out.copyWithin(0, H); c.out.fill(0, N); this.frame(c, t, tt); c.inp.copyWithin(0, H); }
      }
    }
    return true;
  }
}
registerProcessor('drawbar-thin', Thin);
