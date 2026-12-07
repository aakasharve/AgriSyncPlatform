/* The fixed measures of the cinematic scene and its pure helpers: colours, the 3D projection, arcs and strokes.
 * Nothing here holds state; the scene that uses them is cinematicEngine.ts. */
import type { Tone } from './categories';
import { mix } from './timeline';

// ---------------------------------------------------------------- scene constants (logical px; canvas scales to the container)
export const LW = 440;                                   // scene box width; its height is the shape's (the frosted card sits below it in the DOM)
export const SCX = 220, SCY = 292;                       // screen centre of the ring
export const RING = 1;
/** The scene's proportions. World units, except LH (box height), SY (the ring's centre moved down) and LABEL (name size) in logical px; GAP is the angle between two ring pieces. */
export interface Shape { LH: number; SY: number; RX: number; RY: number; ORB: number; RING_W: number; GAP: number; CORE: number; LABEL: number; WORD: number; WORD_Y: number }
export const RESULT_SHAPE: Shape = { LH: 600, SY: 0, RX: 1.95, RY: 2.5, ORB: 0.36, RING_W: 0.17, GAP: 0.09, CORE: 0.76, LABEL: 13, WORD: 0.27, WORD_Y: -0.24 };
export const GROUND_Y = 3.35;
export const BUILD = 1500;                              // the brain is alone on the panel until here, then the world builds round it
export const FEED_MS = 720;                             // one packet's flight from a part into the brain
export const BURST_Y = -1.6;                            // world height of the hovering brain: the celebration bursts from here
export const TONE_RGB: Record<Tone, [number, number, number]> = { g: [30, 158, 90], b: [45, 127, 249], o: [240, 138, 36] };
export const EMBER: [number, number, number] = [229, 72, 77];
export const rgba = (c: [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;
export function segRGB(s: number, n: number): [number, number, number] {
  const k = s / Math.max(1, n - 1), c0 = [23, 163, 74], c1 = [19, 168, 160], c2 = [30, 86, 230];   // the app's ramp
  const [a, b, kk] = k < 0.5 ? [c0, c1, k * 2] : [c1, c2, (k - 0.5) * 2];
  return [0, 1, 2].map((i) => Math.round(mix(a[i], b[i], kk))) as [number, number, number];
}
export function noise(t: number, seed: number) { return Math.sin(t * 0.0017 + seed) * 0.6 + Math.sin(t * 0.0041 + seed * 2.3) * 0.4; }

export interface Cam { pitch: number; yaw: number; dist: number; f: number; px: number; py: number; sx: number; sy: number }
export interface P2 { x: number; y: number; k: number; z: number }
export interface BrainPose { x: number; y: number; w: number; lift: number; home: number; homeY: number; homeW: number; cx: number; cy: number; cr: number }
export function project(x: number, y: number, z: number, c: Cam): P2 {
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
  const y2 = y * cp + z1 * sp, z2 = -y * sp + z1 * cp;
  const zc = Math.max(0.5, z2 + c.dist), k = c.f / zc;
  return { x: SCX + c.sx + (x1 + c.px) * k, y: SCY + c.sy + (y2 + c.py) * k, k, z: zc };
}

// time integrals of the eased ramps, so phases driven by a changing rate stay continuous
export function rampArea(tt: number, a: number, d: number) {          // ∫ outCubic(prog(τ, a, d)) dτ up to tt
  if (tt <= a) return 0;
  if (tt >= a + d) return d * 0.75 + (tt - a - d);
  const x = (tt - a) / d; return d * (x + (Math.pow(1 - x, 4) - 1) / 4);
}

// ---- drawing helpers (all in logical px; ctx is pre-scaled)
export function polyArc(c: Cam, r: number, a0: number, a1: number, steps = 18) {
  const pts: P2[] = [];
  for (let i = 0; i <= steps; i++) { const a = a0 + (a1 - a0) * (i / steps); pts.push(project(Math.cos(a) * r, Math.sin(a) * r, 0, c)); }
  return pts;
}
export function strokePts(g: CanvasRenderingContext2D, pts: P2[], width: number, style: string | CanvasGradient) {
  g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.lineWidth = width; g.strokeStyle = style; g.stroke();
}
