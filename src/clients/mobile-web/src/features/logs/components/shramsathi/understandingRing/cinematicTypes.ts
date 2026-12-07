/* Public shapes of the cinematic renderer: its data, options and handle. Types only. cinematicEngine.ts re-exports
 * every name, so importers keep importing them from there. */
import type { IconName } from './icons';
import type { MessageFn, Numerals } from './messages';
import type { NodeState, Tone } from './categories';

export interface CineNode { id: string; label: string; state: NodeState; tone?: Tone; hint?: string; icon?: IconName | string }
export interface CineData { nodes: CineNode[]; score: number; total: number }
export type HapticKind = 'land' | 'lock';
export interface CineOptions {
  numerals?: Numerals;
  ringMode?: 'gauge' | 'mapped';
  quality?: 'high' | 'lite' | 'auto';
  sound?: boolean;
  haptics?: boolean | ((kind: HapticKind) => void);
  autoplay?: boolean;
  ignoreReducedMotion?: boolean;
  /** device pixel ratio for the canvas (default: min(devicePixelRatio, 2)); the recorder passes its own */
  dpr?: number;
  message?: MessageFn;
  onMissedTap?: (node: CineNode) => void;
  /** The answer is not here yet: the scene builds and then waits (see cinematicWaiting.ts). The score and node states are not used. */
  waiting?: boolean;
  /** The word in the middle of the ring; default "समजलं". */
  coreWord?: string;
  /** Waiting only: how the scene and the app talk while it animates (`shared/utils/brainWait`). Absent: it simply runs. */
  waitSignal?: WaitSignal;
}
/** `begin`: animating, with the time its first pass takes. `answered`: the real answer is here. `full`: closed and filled. `end`: taken down. */
export interface WaitSignal { begin(flowEndMs: number): void; answered(): boolean; full(): void; end(): void }
export interface CineHandle { ready: Promise<void>; play(): void; seek(ms: number): void; readonly duration: number; setSound(on: boolean): void; destroy(): void }
