// Water (v65): dye. One brush, any colour. Drawn every frame by render/dye.js (live), never cached; it covers nothing.
import { F } from '../render/ops.js';
const drop = c => `radial-gradient(circle at 50% 46%, ${c} 0 26%, transparent 62%), #14172a`;
export const dye = { name: 'Dye', label: 'Dye', accent: '#e0245e', glow: '#e0245e', glowA: 0, dye: true, live: true, clear: true, make: () => [F(1, '#e0245e')], swatch: drop('#e0245e'), swatchFor: drop };
