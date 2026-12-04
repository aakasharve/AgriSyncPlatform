// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the story deck: full-height snap cards with the right progress rail, the approved
// schedule-day card language (v3-app.js `deck`, v3-act.js `render`). A card is "live" once at least half of it is on screen (its numbered steps
// slide in then); `goTo` scrolls to a card smoothly, instantly under reduced motion. Colours come from the app's tokens (fisDeck.css).
import React, { useEffect, useRef, useState } from 'react';
import { SANS } from '../../../shared/components/ui/placeUi';
import { prefersReducedMotion } from './confetti';
import './fisDeck.css';

/** How a card stands in the deck: the asking card wears the amber ring, a reveal the green one, think/final/endc are centred. */
export type DeckCardKind = 'plain' | 'hero' | 'ask' | 'done' | 'reveal' | 'think' | 'final' | 'endc';

export interface DeckCard {
    /** Stable id; also the `goTo` target and the section's `data-card`. */
    id: string;
    kind?: DeckCardKind;
    node: React.ReactNode;
}

export interface StoryDeckProps {
    cards: readonly DeckCard[];
    /** 0..100: how far the farmer is; the rail shimmers green at 100. */
    progress: number;
    /** Scroll to this card id whenever it changes. */
    goTo?: string | null;
    testId?: string;
}

const LIVE_RATIO = 0.5;

export const StoryDeck: React.FC<StoryDeckProps> = ({ cards, progress, goTo, testId = 'fis-deck' }) => {
    const storyRef = useRef<HTMLDivElement | null>(null);
    const seen = useRef<Set<string>>(new Set());
    const [live, setLive] = useState<ReadonlySet<string>>(() => new Set());
    const pct = Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0));
    const ids = cards.map(c => c.id).join('|');

    // A card animates in once; after its first paint it is no longer new.
    useEffect(() => { for (const c of cards) seen.current.add(c.id); });

    useEffect(() => {
        const root = storyRef.current;
        if (!root) return undefined;
        const sections = Array.from(root.querySelectorAll<HTMLElement>('section[data-card]'));
        if (typeof IntersectionObserver === 'undefined') {
            // No observer (an old WebView): every card counts as on screen, so nothing stays hidden.
            setLive(new Set(sections.map(s => s.dataset.card ?? '')));
            return undefined;
        }
        const io = new IntersectionObserver(entries => {
            const add = entries.filter(e => e.isIntersecting && e.intersectionRatio >= LIVE_RATIO).map(e => (e.target as HTMLElement).dataset.card ?? '');
            if (add.length) setLive(prev => (add.every(a => prev.has(a)) ? prev : new Set([...prev, ...add])));
        }, { root, threshold: [LIVE_RATIO, 0.8] });
        sections.forEach(s => io.observe(s));
        return () => io.disconnect();
    }, [ids]);

    useEffect(() => {
        if (!goTo) return;
        const root = storyRef.current;
        const target = root?.querySelector<HTMLElement>(`section[data-card="${CSS.escape ? CSS.escape(goTo) : goTo}"]`);
        if (!root || !target) return;
        const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
        const run = () => { if (typeof root.scrollTo === 'function') root.scrollTo({ top: target.offsetTop, behavior }); };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else run();
    }, [goTo, ids]);

    return (
        <div className="fis-deckwrap" data-testid={testId} style={{ fontFamily: SANS }}>
            <div className="fis-story" ref={storyRef} data-testid={`${testId}-story`}>
                {cards.map(c => {
                    const kind = c.kind ?? 'plain';
                    const cls = ['fis-vp', `fis-${kind}`, seen.current.has(c.id) ? '' : 'fis-enter', live.has(c.id) ? 'live' : ''].filter(Boolean).join(' ');
                    return (
                        <section key={c.id} className={cls} data-card={c.id}>
                            <div className="fis-cardx">{c.node}</div>
                        </section>
                    );
                })}
                <div className="fis-tail" />
            </div>
            <div className={`fis-rail${pct >= 100 ? ' full' : ''}`} data-testid="fis-rail" aria-hidden="true">
                <b data-testid="fis-rail-fill" style={{ height: `${pct}%` }} />
            </div>
        </div>
    );
};

export default StoryDeck;
