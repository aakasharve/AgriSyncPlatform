/* Shram Safal – what the cinematic scene (cinematicEngine.ts) uses only while it WAITS: its measures, the light going
 * round the parts and the approved screen 4's own paint.
 *
 * `waiting` (founder 4 Dec 2026, test-build repair 04: the final design's screen 4, 28 Nov, "brain screen should remain unless
 * and until the auto bucketing part is being done") is this SAME scene while the real answer is still on its way: the brain
 * alone, then the ring and the parts round it, and a quiet light going round the parts. There is no score, count, ticked part,
 * lock or celebration. The core is drawn as the approved screen 4 draws it (result-v12-final, `.bz-core`): the word "समजलं" with
 * its count still empty - no number until the real answer.
 *
 * Founder 7 Dec 2026 ("keep the original flow on animation intact no matter what time it takes"; specific dots go from each
 * bucket into the brain; while processing takes longer the brain keeps filling): the scene runs at its own pace and sends dots
 * from every part into the brain, which fills with colour (`waitSendAt`, `waitPower`). The first pass is always played to its
 * end (`waitFlowEnd`); after it the parts keep sending in turn and the brain creeps on without ever reaching full. Full comes only
 * with the real answer (`WAIT_FINISH_MS`). Every part sends alike: nothing here says which part was understood (P4).
 *
 * Register S8 (4 Dec 2026): waiting is drawn at the approved screen 4's own sizes (`WAIT_SHAPE`, `WAIT_BRAIN`), with no card of its own
 * (the screen's panel shows through). Its rows, discs, ring, core and names are the drawing's own paint (`drawnRows`, `drawnDisc`,
 * `drawnCore`), at rest flat and square. Once risen the parts stand still.
 */
import { clamp, ease, mix } from './timeline';
import { BUILD, FEED_MS, LW, SCX, rgba, type Shape } from './cinematicScene';
import type { HapticKind, WaitSignal } from './cinematicTypes';

// Register S8 - the approved screen 4 as drawn 360 wide (result-v12-final, `.bz-*`): a 482 px view with the ring's centre at 244; a
// 60 px ring on a 12 px band; the parts on a 130 x 160 ellipse, 50 px discs, 11.5 px names; a 98 px core with a 16 px "समजलं".
export const WAIT_SHAPE: Shape = { LH: 589, SY: 6, RX: 2.2, RY: 2.71, ORB: 0.423, RING_W: 0.203, GAP: 0.12, CORE: 0.83, LABEL: 14.06, WORD: 0.327, WORD_Y: -0.2 };
// ... and its brain: 118 px wide while alone, then 64 px wide, 101 px above the ring's centre (aloneW logical; the others world).
export const WAIT_BRAIN = { aloneW: 144, hoverW: 1.08, hoverUp: 1.72 };
export const WAIT_STILL_MS = 3400;                      // the reduced-motion still: the scene stands, no dot has left yet
export const WAIT_CHASE_FROM_MS = BUILD + 1000;         // waiting: the quiet light starts once the parts have risen
export const WAIT_CHASE_STEP_MS = 230;           // waiting: the light moves on to the next part every 0.23 s, as screen 4 does

// ---------------------------------------------------------------- waiting: the dots from each part into the brain, and the fill
/** The result scene's own pace (`CINEMATIC_PACING`): the first part lights at 3.4 s and the next ones every 0.56 s. */
export const WAIT_FEED_FROM_MS = 3400;
export const WAIT_FEED_STEP_MS = 560;
/** A part's burst of dots leaves over this long; the first of them leaves 0.12 s after the part is called. */
const WAIT_LEAVE_MS = 120;
const WAIT_BURST_MS = 640;
/** By the end of the first pass the brain is this full ... */
export const WAIT_FILL_FIRST_PASS = 0.88;
/** ... and while the answer is still not here it creeps on towards this much more, never reaching it. */
export const WAIT_FILL_CREEP = 0.09;
const WAIT_CREEP_TAU_MS = 6000;
/** The closing fill, once the answer is here. */
export const WAIT_FINISH_MS = 700;

/** When part `k` of `n` sends its dots in round `round` (0 = the first pass; the turn then carries on, one part every step). */
export const waitSendAt = (k: number, round: number, n: number): number => WAIT_FEED_FROM_MS + (round * n + k) * WAIT_FEED_STEP_MS;
/** When the first of those dots reach the brain. */
export const waitArriveAt = (k: number, round: number, n: number): number => waitSendAt(k, round, n) + WAIT_LEAVE_MS + FEED_MS;
/** The latest round in which part `k` has been called by `t`; -1 before its first. */
export const waitRound = (t: number, k: number, n: number): number => Math.max(-1, Math.floor((t - waitSendAt(k, 0, n)) / (n * WAIT_FEED_STEP_MS)));
/** When the first pass is over: the last part's last dot is in the brain. */
export const waitFlowEnd = (n: number): number => waitArriveAt(n - 1, 0, n) + WAIT_BURST_MS;
/** How full the brain is (0..1) while the answer is not here. */
export function waitPower(t: number, n: number): number {
  let first = 0;
  for (let k = 0; k < n; k++) first += ease.outCubic(clamp((t - waitArriveAt(k, 0, n)) / 520));
  const after = t - waitFlowEnd(n);
  return (first / Math.max(1, n)) * WAIT_FILL_FIRST_PASS + (after > 0 ? WAIT_FILL_CREEP * (1 - Math.exp(-after / WAIT_CREEP_TAU_MS)) : 0);
}
/** The same, with the closing fill that begins at `finishAt` (null while the answer is not here). */
export function waitFill(t: number, n: number, finishAt: number | null): number {
  if (finishAt === null || t <= finishAt) return waitPower(t, n);
  return mix(waitPower(finishAt, n), 1, ease.inOutCubic(clamp((t - finishAt) / WAIT_FINISH_MS)));
}
/** One playing waiting scene's memory: when its closing fill began and which dots have been felt. `n`: the parts. */
export function makeWaitFlow(n: number, signal: WaitSignal | undefined) {
  let finishAt: number | null = null, felt = 0, full = false;
  /** Nothing leaves a part once the closing fill has begun. */
  const goes = (sent: number): boolean => finishAt === null || sent <= finishAt;
  return {
    /** The scene starts animating: the app may wait for it. */
    start() { finishAt = null; felt = 0; full = false; signal?.begin(waitFlowEnd(n)); },
    stop() { signal?.end(); },
    /** Each playing frame: close the fill once the answer is here (never before the first pass ends) and give the buzzes. */
    tick(t: number, haptic: (kind: HapticKind) => void) {
      if (finishAt === null && signal?.answered()) finishAt = Math.max(t, waitFlowEnd(n));
      let arrived = 0;                              // one soft buzz each time another part's dots reach the brain
      for (let k = 0; k < n; k++) arrived += waitRound(t - (waitArriveAt(k, 0, n) - waitSendAt(k, 0, n)), k, n) + 1;
      if (arrived > felt && (finishAt === null || t < finishAt)) haptic('land');
      felt = arrived;
      if (!full && finishAt !== null && t >= finishAt + WAIT_FINISH_MS) { full = true; haptic('lock'); signal?.full(); }
    },
    power: (t: number): number => waitFill(t, n, finishAt),
    /** The burst of light: as the brain becomes full with the real answer. */
    burstAt: (): number => (finishAt ?? Number.POSITIVE_INFINITY) + 140,
    /** The moments dots reach the brain, near `t`: what makes it gulp, ring out and fire. */
    arrivals(t: number): { at: number; k: number; ni: number }[] {
      const near: { at: number; k: number; ni: number }[] = [];
      for (let k = 0; k < n; k++) {
        const r = waitRound(t, k, n);
        for (let q = Math.max(0, r - 1); q <= r; q++) if (goes(waitSendAt(k, q, n))) near.push({ at: waitArriveAt(k, q, n), k: k + q * 3, ni: k });
      }
      return near;
    },
    /** The parts now sending: which, since when, and whether it is its first burst. */
    sending(t: number): { k: number; sent: number; first: boolean }[] {
      const out: { k: number; sent: number; first: boolean }[] = [];
      for (let k = 0; k < n; k++) {
        const r = waitRound(t, k, n);
        if (r >= 0 && goes(waitSendAt(k, r, n))) out.push({ k, sent: waitSendAt(k, r, n), first: r === 0 });
      }
      return out;
    },
    /** A ring leaves part `k` as it sends its dots (no fill, no tick: nothing is said to be understood). */
    sendRing(g: CanvasRenderingContext2D, t: number, k: number, x: number, y: number, rad: number, tone: [number, number, number]) {
      const r = waitRound(t, k, n);
      if (r < 0 || !goes(waitSendAt(k, r, n))) return;
      const u = clamp((t - waitSendAt(k, r, n)) / 600);
      if (u <= 0 || u >= 1) return;
      g.strokeStyle = rgba(tone, (1 - u) * 0.75); g.lineWidth = 2.4 * (1 - u) + 0.5;
      g.beginPath(); g.arc(x, y, rad * (1 + u * 0.9), 0, Math.PI * 2); g.stroke();
    },
  };
}

const WAIT_CHASE_FADE_MS = 350;                 // ... and takes the drawing's 0.35 s to come and to go (`.bo`'s transition)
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
