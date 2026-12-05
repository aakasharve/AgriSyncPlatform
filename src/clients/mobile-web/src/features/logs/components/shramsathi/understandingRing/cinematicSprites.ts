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
