/* The bitmaps and the seeded particle sets of the cinematic scene, each made once when the scene is mounted
 * (cinematicEngine.ts). Every set has its own seed, so the same scene is drawn every time. */
import { rng } from './timeline';

export function svgImage(markup: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img); img.onerror = () => resolve(null);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  });
}
export function sprite(size: number, stops: [number, string][]): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, size, size);
  return c;
}

// tinted copies of the soft sprite (cached per colour)
export function tinter(bokehSprite: HTMLCanvasElement) {
  const tints = new Map<string, HTMLCanvasElement>();
  return function tint(col: [number, number, number]) {
    const key = col.join(','); let c = tints.get(key);
    if (!c) {
      c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d')!; g.drawImage(bokehSprite, 0, 0, 64, 64);
      g.globalCompositeOperation = 'source-in'; g.fillStyle = `rgb(${key})`; g.fillRect(0, 0, 64, 64);
      tints.set(key, c);
    }
    return c;
  };
}

export function makeDust(high: boolean) {
  const r0 = rng(3);
  return Array.from({ length: high ? 70 : 34 }, () => ({
    x: (r0() - 0.5) * 12, y: (r0() - 0.5) * 11, z: -3 + r0() * 17, s: 0.03 + r0() * 0.09, sp: 0.4 + r0(), ph: r0() * 6.28,
    c: r0() < 0.15 ? [240, 190, 90] : r0() < 0.55 ? [43, 182, 115] : [45, 127, 249] as number[],
  }));
}
export function makeBurst(high: boolean) {
  const r1 = rng(19);
  return Array.from({ length: high ? 80 : 40 }, (_, i) => {
    const a = r1() * Math.PI * 2, el = (r1() - 0.3) * 1.2, v = 1.6 + r1() * 2.6;
    return { leaf: i % 3 !== 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.9 - 1.2, vz: el * v * 0.6, spin: (r1() - 0.5) * 14, rot: r1() * 6.28,
             size: 0.08 + r1() * 0.1, delay: r1() * 180, col: [[30, 158, 90], [130, 190, 30], [19, 168, 160], [240, 190, 90], [45, 127, 249]][i % 5] as [number, number, number] };
  });
}
// information packets: a burst from each told orb as it lights, then a trickle until the lock
export function makeFeed(lights: readonly unknown[], high: boolean) {
  const r2 = rng(47);
  return lights.map(() => Array.from({ length: high ? 12 : 6 }, (_, j) => ({ d: j * 55 + r2() * 30, bend: (r2() - 0.5) * 0.9, sz: 0.75 + r2() * 0.55, chip: j % 3 === 1 })));
}
// electric crackle at the rim once it is powerful, wild while it charges
type Glow = (x: number, y: number, r: number, col: [number, number, number], a: number) => void;
export function drawCrackle(ctx: CanvasRenderingContext2D, glowDot: Glow, t: number, bx: number, by: number, bw: number, bh: number, power: number, ch: number, up: number) {
  ctx.save();
  const n = Math.floor((power > 0.45 ? (power - 0.45) * 5 : 0) * up + ch * 5);
  const slot = Math.floor(t / 110), ph = (t % 110) / 110;
  for (let q = 0; q < n; q++) {
    const h = (x: number) => { const v = Math.sin(slot * 7.13 + q * 13.7 + x * 3.1) * 43758.5453; return v - Math.floor(v); };
    const a = h(1) * Math.PI * 2, len = bw * (0.16 + h(2) * 0.16);
    let x = bx + Math.cos(a) * bw * 0.47, y = by + Math.sin(a) * bh * 0.47;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 1; k <= 4; k++) { const j = (h(3 + k) - 0.5) * 1.1; x += Math.cos(a + j) * len / 4; y += Math.sin(a + j) * len / 4; ctx.lineTo(x, y); }
    const al = (1 - ph) * 0.9;
    ctx.lineCap = 'round'; ctx.lineWidth = 2; ctx.strokeStyle = `rgba(19,168,160,${(al * 0.7).toFixed(3)})`; ctx.stroke();
    ctx.lineWidth = 0.8; ctx.strokeStyle = `rgba(255,255,255,${al.toFixed(3)})`; ctx.stroke();
    glowDot(x, y, bw * 0.07, [40, 214, 160], al);
  }
  ctx.restore();
}
