/* Shram Safal – what the cinematic scene (cinematicEngine.ts) uses only while it WAITS: its measures, the light going
 * round the parts and the approved screen 4's own paint.
 *
 * `waiting` (founder 4 Dec 2026, test-build repair 04: the final design's screen 4, 28 Nov, "brain screen should remain unless
 * and until the auto bucketing part is being done") is this SAME scene while the real answer is still on its way: the brain
 * alone, then the ring and the parts round it, the brain breathing above them with its synapses twinkling and a quiet light
 * going round the parts. There is no score, count, lit part, lock or celebration, and no timer ends it (P4): it runs until the
 * caller destroys it. The core is drawn as the approved screen 4 draws it (result-v12-final, `.bz-core`): the word "समजलं" with
 * its count still empty - no number until the real answer.
 *
 * Register S8 (4 Dec 2026): waiting is drawn at the approved screen 4's own sizes (`WAIT_SHAPE`, `WAIT_BRAIN`), with no card of its own
 * (the screen's panel shows through), and the brain stays the pale one: colour comes only when a part has been understood. Its rows,
 * discs, ring, core and names are the drawing's own paint (`drawnRows`, `drawnDisc`, `drawnCore`), at rest flat and square. Once
 * risen the parts stand still; what moves while the app works is the brain, the motes and the light stepping round (`chaseAt`),
 * and it all stops the moment the caller takes the scene down (repair requirement 04: real processing, no added waiting).
 */
import { clamp, ease, mix } from './timeline';
import { BUILD, LW, SCX, rgba, type Shape } from './cinematicScene';

// Register S8 - the approved screen 4 as drawn 360 wide (result-v12-final, `.bz-*`): a 482 px view with the ring's centre at 244; a
// 60 px ring on a 12 px band; the parts on a 130 x 160 ellipse, 50 px discs, 11.5 px names; a 98 px core with a 16 px "समजलं".
export const WAIT_SHAPE: Shape = { LH: 589, SY: 6, RX: 2.2, RY: 2.71, ORB: 0.423, RING_W: 0.203, GAP: 0.12, CORE: 0.83, LABEL: 14.06, WORD: 0.327, WORD_Y: -0.2 };
// ... and its brain: 118 px wide while alone, then 64 px wide, 101 px above the ring's centre (aloneW logical; the others world).
export const WAIT_BRAIN = { aloneW: 144, hoverW: 1.08, hoverUp: 1.72 };
export const WAIT_BUILT_MS = 4600;                      // waiting: by here the whole scene stands (also the reduced-motion still)
export const WAIT_CHASE_FROM_MS = BUILD + 1000;         // waiting: the quiet light starts once the parts have risen
export const WAIT_CHASE_STEP_MS = 230;           // waiting: the light moves on to the next part every 0.23 s, as screen 4 does
/**
 * Founder 7 Dec 2026 ("the brain animation does not show anything to me"): the answer now comes back in about 2 to 4 s, and the scene
 * above took 1.75 s before the ring even began and 4.6 s to stand - so on his phone he met only the faint brain and then the answer.
 * While waiting, the BUILD (the brain alone, the ring drawing, the parts rising, the core) therefore runs this many times faster, and the
 * rest (the breathing, the twinkling, the light stepping round) keeps its own pace. No waiting is added: it is the same scene sooner.
 */
export const WAIT_BUILD_SPEED = 2.4;
/** The scene's own clock while waiting, from the real ms since it set off: the build runs fast, then it is real time. */
export function waitClock(realMs: number): number {
  const realBuilt = WAIT_BUILT_MS / WAIT_BUILD_SPEED;
  return realMs < realBuilt ? realMs * WAIT_BUILD_SPEED : WAIT_BUILT_MS + (realMs - realBuilt);
}
const WAIT_CHASE_FADE_MS = 350;                  // ... and takes the drawing's 0.35 s to come and to go (`.bo`'s transition)
const WAIT_LIGHT: [number, number, number] = [245, 196, 81];   // the chase's own warm light (the drawing's #F5C451): never a "told" colour
/** How strongly the light is on part `i` of `n`, `since` ms after it set off: one part's turn per step, soft in and out. */
export function chaseAt(since: number, i: number, n: number): number {
  const own = since - i * WAIT_CHASE_STEP_MS;
  if (own < 0) return 0;
  const into = own % (n * WAIT_CHASE_STEP_MS), soft = (ms: number) => ease.outCubic(clamp(ms / WAIT_CHASE_FADE_MS));
  return into < WAIT_CHASE_STEP_MS ? soft(into) : soft(WAIT_CHASE_STEP_MS) * (1 - soft(into - WAIT_CHASE_STEP_MS));
}

// ---------------------------------------------------------------- waiting: the approved screen 4's own paint (result-v12-final, `.bz-*`)
/** Logical units in one px of the drawing (360 wide). */
export const DRAWN = LW / 360;
/** `.bz-rows`: flat rows across the foot of the view, a 150 px band. `height`: the scene box. */
export function drawnRows(g: CanvasRenderingContext2D, height: number) {
  const top = height - 150 * DRAWN;
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, a: number) => {
    g.strokeStyle = rgba([30, 140, 80], a); g.lineWidth = w * DRAWN; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  };
  for (let i = 0; i < 9; i++) { const y = 20 + i * i * 1.6 + i * 6; if (y <= 150) line(0, top + y * DRAWN, LW, top + y * DRAWN, 0.6 + i * 0.15, 0.04 + i * 0.012); }
  for (let i = -6; i <= 6; i++) line(SCX + i * 14 * DRAWN, top, SCX + i * 70 * DRAWN, height, 1, 0.08);
}
/** `.bo` / `.bo.chase`: a white disc, a thin pale rim and a soft shadow; the light going round is an amber halo. `S`: canvas px per logical unit. */
export function drawnDisc(g: CanvasRenderingContext2D, x: number, y: number, r: number, chase: number, S: number) {
  const u = r / 25;                                  // one drawn px on this disc (the drawing's is 50 px across)
  if (chase > 0) { g.fillStyle = rgba(WAIT_LIGHT, 0.32 * chase); g.beginPath(); g.arc(x, y, r + 6 * u, 0, Math.PI * 2); g.fill(); }
  g.save(); g.shadowColor = rgba([23, 50, 31], 0.08 * (1 - chase)); g.shadowBlur = 10 * u * S; g.shadowOffsetY = 4 * u * S;
  g.fillStyle = '#FFFFFF'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.restore();
  g.lineWidth = 2 * u; g.strokeStyle = rgba([230, 236, 231].map((v, i) => Math.round(mix(v, WAIT_LIGHT[i], chase))) as [number, number, number], 1);
  g.beginPath(); g.arc(x, y, r - u, 0, Math.PI * 2); g.stroke();
}
/** `.bz-core`: white running to a pale green, a soft shadow under it and a 2 px pale rim inside. */
export function drawnCore(g: CanvasRenderingContext2D, x: number, y: number, r: number, S: number) {
  const u = r / 49, lx = x - 9.8 * u, ly = y - 14.7 * u;       // the drawing's core is 98 px; its light sits at 40% 35%
  const fill = g.createRadialGradient(lx, ly, 0, lx, ly, 86.7 * u);
  fill.addColorStop(0, '#FFFFFF'); fill.addColorStop(1, '#EEF8F1');
  g.save(); g.shadowColor = 'rgba(20,82,37,.14)'; g.shadowBlur = 14 * u * S; g.shadowOffsetY = 6 * u * S;
  g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.restore();
  g.lineWidth = 2 * u; g.strokeStyle = '#E0EEE4'; g.beginPath(); g.arc(x, y, r - u, 0, Math.PI * 2); g.stroke();
}
