// <BrainWaiting> – Sathi's brain while the farmer's words are being understood (founder 4 Dec 2026, test-build repair 04).
//
// It is the cinematic scene of the understanding ring (brain.ts + cinematicEngine.ts) before the answer is here: no new
// animation and no copy of one. It takes NO score and shows none - it is not the day-score meter (D-122: one score, on the
// result screen only). It runs until it is taken down; nothing in it ends the wait or claims a part was understood (P4).
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { mountCinematicRing } from './cinematicEngine';
import { BRAIN_EMPTY } from './brain';
import type { RingNodeData } from './categories';
import './cinematic.css';

export interface BrainWaitingProps {
  /** The parts round the brain; their states are not read (nothing is told yet). */
  nodes: RingNodeData[];
  /** The word in the middle of the ring (default "समजलं"). */
  coreWord?: string;
  className?: string;
}

export function BrainWaiting({ nodes, coreWord, className }: BrainWaitingProps): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  // Remount only when what the farmer would SEE changes (a language switch).
  const seen = useMemo(() => nodes.map((n) => `${n.id}:${n.label}`).join('|'), [nodes]);
  const latest = useRef(nodes);
  latest.current = nodes;

  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    try {
      const scene = mountCinematicRing(el, { nodes: latest.current, score: 0, total: latest.current.length },
        { waiting: true, coreWord, haptics: false, sound: false });
      return () => scene.destroy();
    } catch (error) {
      // The screen that waits for the real answer must never fail over a drawing: a phone that cannot give the canvas keeps
      // the brain as a still picture (the same brain.ts art).
      console.warn('[BrainWaiting] the scene could not be drawn; showing the still brain.', error);
      el.classList.remove('ssc', 'ssc-waiting');
      // the pale brain: nothing is understood yet (register S8)
      el.innerHTML = `<div data-brain="still" style="width:33%;margin:48px auto">${BRAIN_EMPTY}</div>`;
      return () => { el.innerHTML = ''; };
    }
  }, [seen, coreWord]);

  return <div ref={host} className={className} data-testid="brain-waiting" />;
}

export default BrainWaiting;
