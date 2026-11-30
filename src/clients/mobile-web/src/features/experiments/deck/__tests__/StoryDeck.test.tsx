// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the story deck (full-height snap cards, right progress rail) and its bits.
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryDeck } from '../StoryDeck';
import { Burst, Stamp, Steps, Tag, ThinkCard, Tiles } from '../DeckBits';
import { confetti, burstAt } from '../confetti';

function reducedMotion(on: boolean) {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: on && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const cards = [
    { id: 'a', node: <p>पहिलं</p> },
    { id: 'b', kind: 'ask' as const, node: <p>दुसरं</p> },
];

describe('StoryDeck', () => {
    it('rail height follows progress and gets full class at 100', () => {
        reducedMotion(false);
        const { rerender } = render(<StoryDeck cards={cards} progress={40} />);
        const fill = screen.getByTestId('fis-rail-fill');
        expect(fill).toHaveStyle({ height: '40%' });
        expect(screen.getByTestId('fis-rail')).not.toHaveClass('full');
        rerender(<StoryDeck cards={cards} progress={100} />);
        expect(screen.getByTestId('fis-rail-fill')).toHaveStyle({ height: '100%' });
        expect(screen.getByTestId('fis-rail')).toHaveClass('full');
        rerender(<StoryDeck cards={cards} progress={140} />);
        expect(screen.getByTestId('fis-rail-fill')).toHaveStyle({ height: '100%' });
    });

    it('draws one snap section per card, the asking card with its ring class', () => {
        reducedMotion(false);
        render(<StoryDeck cards={cards} progress={10} />);
        const sections = document.querySelectorAll('section.fis-vp');
        expect(sections).toHaveLength(2);
        expect(sections[1]).toHaveClass('fis-ask');
        expect(sections[0].getAttribute('data-card')).toBe('a');
    });

    it('goTo scrolls instantly under reduced motion', () => {
        reducedMotion(true);
        const scrollTo = vi.fn();
        Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });
        vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { f(0); return 0; });
        render(<StoryDeck cards={cards} progress={10} goTo="b" />);
        expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }));
        delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
    });

    it('reduced motion: no burst or confetti nodes', () => {
        reducedMotion(true);
        const host = document.createElement('div');
        document.body.appendChild(host);
        confetti(host);
        burstAt(host);
        render(<Burst show />);
        expect(host.querySelector('.fis-conf')).toBeNull();
        expect(host.querySelector('.fis-burst')).toBeNull();
        expect(document.querySelector('.fis-burst')).toBeNull();
    });

    it('with motion allowed, confetti and the burst do draw (the control)', () => {
        reducedMotion(false);
        const host = document.createElement('div');
        document.body.appendChild(host);
        confetti(host);
        burstAt(host);
        expect(host.querySelector('.fis-conf')).not.toBeNull();
        expect(host.querySelector('.fis-burst')).not.toBeNull();
        expect(host.querySelector('.fis-conf i')?.getAttribute('style')).toMatch(/var\(--/);
    });

    it('no element text contains "AI"', () => {
        reducedMotion(false);
        render(
            <StoryDeck progress={50} cards={[
                { id: 't', kind: 'think', node: <ThinkCard steps={['बोलणं लिहून घेतलं', 'प्रयोगाचा प्रकार ओळखला']} done={1} /> },
                { id: 's', node: <><Tag kind="sathi" /><Tag kind="said" /><Stamp label="तुमचं उत्तर" text="पाच वेली" /><Steps items={['एक', 'दोन']} /><Tiles options={['हो', 'नाही']} selected="हो" onPick={() => {}} /></> },
            ]} />,
        );
        expect(document.body.textContent ?? '').not.toMatch(/\bAI\b/i);
        expect(screen.getByText('श्रम साथी समजून घेत आहे')).toBeInTheDocument();
        expect(screen.getByText('साथीने मांडलं')).toBeInTheDocument();
    });

    it('Tiles marks the picked tile and reports a pick', () => {
        reducedMotion(false);
        const onPick = vi.fn();
        render(<Tiles options={['हो', 'नाही']} selected="नाही" onPick={onPick} />);
        expect(screen.getByRole('button', { name: 'नाही' })).toHaveAttribute('aria-pressed', 'true');
        screen.getByRole('button', { name: 'हो' }).click();
        expect(onPick).toHaveBeenCalledWith('हो');
    });
});
