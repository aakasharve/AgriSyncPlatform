// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Tasks W7.1 + W7.2; the approved titles page, part B, 31 Dec 2026) - आढावा, प्लॉटनिहाय काम:
 * the plot with the newest work of the day comes first; a crop group sits where its newest plot falls; the plots with nothing
 * told keep the farm's calm order; संपूर्ण शेत stays last. The order is set when the section is drawn: a record saved while
 * he looks shows in its card at once, and the card moves only the next time the section is drawn (so nothing jumps under his
 * thumb). With more than 15 plots (D-173): अडचण first, then the newest work, then nothing told.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../i18n/translations');
    const ctx = () => ({ language: 'mr' as const, setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { buildPlotDayCard } from '../overview/plotDayModel';
import { PlotDayCards } from '../overview/PlotDayCards';
import { NEWEST_WORK_FIRST_ON_BIG_FARMS } from '../overview/dayCardOrder';
import { plotRefsInScope, selectAll, toViewScope } from '../overview/reflectSelection';
import type { CropProfile, DailyLog } from '../../../types';
import { formatFarmerTime } from '../../../shared/utils/displayTime';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { TODAY, TODAY_KEY, crop, log, plot } from './reflectFixtures';

const at = (hhmm: string) => `${TODAY_KEY}T${hhmm}:00.000Z`;
const work = (id: string, cropId: string, plotId: string, hhmm?: string): DailyLog =>
    log({ id, cropId, plotIds: [plotId], cropActivities: [{ id: `a-${id}`, title: 'काम' }], ...(hhmm && { meta: { createdAtISO: at(hhmm), createdByOperatorId: 'op' } }) } as Parameters<typeof log>[0]);
const stop = (id: string, cropId: string, plotId: string): DailyLog =>
    log({ id, cropId, plotIds: [plotId], disturbance: { scope: 'FULL_DAY', group: 'WEATHER', reason: 'पाऊस', blockedSegments: [] } } as Parameters<typeof log>[0]);

const mk = (id: string, name: string, n: number) =>
    crop(id, name, 'Grapes', 'bg-green-500', Array.from({ length: n }, (_, i) => plot(`${id}${i + 1}`, `${name} ${i + 1}`)));

const cardsOf = (crops: readonly CropProfile[], history: readonly DailyLog[]) => {
    const scope = toViewScope(crops, selectAll(crops));
    return plotRefsInScope(crops, scope).map(r => buildPlotDayCard(r, history, scope, TODAY_KEY, TODAY, undefined, 'mr'));
};
const FARM_CARD = { chips: [], status: 'empty' as const, recordings: 0, money: { amount: null, hidden: false, partial: [] } };
const drawnCards = () => [...document.querySelectorAll('[data-testid^="plot-card-"]')].map(el => el.getAttribute('data-testid')!.replace('plot-card-', ''));

/** 5 plots, full cards: grapes g1..g3, pomegranate p1..p2. */
const SMALL = [mk('g', 'द्राक्ष', 3), mk('p', 'डाळिंब', 2)];

afterEach(cleanup);

describe('the plot with the newest work comes first', () => {
    it('newest work on top, then the plots with nothing told in the farm\'s order; संपूर्ण शेत last; "शेवटचं" only where a record has its time', () => {
        const history = [work('w1', 'g', 'g2', '08:00'), work('w2', 'p', 'p1', '10:00')];
        render(<PlotDayCards cards={cardsOf(SMALL, history)} farm={FARM_CARD} isToday onOpen={vi.fn()} onOpenFarm={vi.fn()} dayKey={TODAY_KEY} />);
        expect(drawnCards()).toEqual(['p:p1', 'g:g2', 'g:g1', 'g:g3', 'p:p2', 'farm']);
        expect(screen.getByTestId('plot-last-p:p1')).toHaveTextContent(`शेवटचं: ${digitsFor(formatFarmerTime(at('10:00')), 'mr')}`);
        expect(screen.getByTestId('plot-last-p:p1').textContent).not.toMatch(/[0-9]/); // Marathi digits only
        // no record, no line (never a made-up time)
        expect(screen.queryByTestId('plot-last-g:g1')).toBeNull();
        expect(screen.queryByTestId('plot-last-farm')).toBeNull();
    });

    it('a plot told with no time on record still counts as told, after the timed ones, and shows no "शेवटचं"', () => {
        const history = [work('w1', 'g', 'g3'), work('w2', 'p', 'p2', '06:15')];
        render(<PlotDayCards cards={cardsOf(SMALL, history)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        expect(drawnCards()).toEqual(['p:p2', 'g:g3', 'g:g1', 'g:g2', 'p:p1']);
        expect(screen.queryByTestId('plot-last-g:g3')).toBeNull();
    });

    it('a crop group sits where its newest plot falls; inside it, the plots with work newest first, then the rest in number order', () => {
        const farm = [mk('g', 'द्राक्ष', 4), mk('p', 'डाळिंब', 2)]; // grapes: 4 small cards in one group; pomegranate: 2 full cards
        const history = [work('w1', 'p', 'p2', '09:00'), work('w2', 'g', 'g3', '10:00'), work('w3', 'g', 'g1', '07:00')];
        render(<PlotDayCards cards={cardsOf(farm, history)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        expect(screen.getByTestId('plot-small-cards-g')).toBeInTheDocument();
        expect(drawnCards()).toEqual(['g:g3', 'g:g1', 'g:g2', 'g:g4', 'p:p2', 'p:p1']);
    });

    it('more than 15 plots (D-173): अडचण first, then the newest work, then nothing told; the switch is on', () => {
        expect(NEWEST_WORK_FIRST_ON_BIG_FARMS).toBe(true);
        const farm = [mk('g', 'द्राक्ष', 10), mk('u', 'ऊस', 6), mk('o', 'कांदा', 2)]; // 18 plots: folded crop groups
        const history = [work('w1', 'u', 'u2', '10:00'), stop('s1', 'g', 'g5')];
        render(<PlotDayCards cards={cardsOf(farm, history)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        const groups = [...document.querySelectorAll('[data-testid^="plot-group-"]')]
            .map(el => el.getAttribute('data-testid')!)
            .filter(id => /^plot-group-[a-z]$/.test(id));
        expect(groups).toEqual(['plot-group-g', 'plot-group-u', 'plot-group-o']);
        // the stopped plot opens its crop and comes first in it
        expect(drawnCards()[0]).toBe('g:g5');
    });
});

describe('the order is set when the section is drawn (nothing jumps under his thumb)', () => {
    const before = [work('w1', 'g', 'g2', '08:00'), work('w2', 'p', 'p1', '10:00')];
    const after = [...before, work('w3', 'g', 'g3', '11:00')];

    it('a record saved after drawing shows in its card at once, and the card does not move', () => {
        const view = render(<PlotDayCards cards={cardsOf(SMALL, before)} farm={FARM_CARD} isToday onOpen={vi.fn()} onOpenFarm={vi.fn()} dayKey={TODAY_KEY} />);
        expect(drawnCards()).toEqual(['p:p1', 'g:g2', 'g:g1', 'g:g3', 'p:p2', 'farm']);
        expect(screen.queryByTestId('plot-last-g:g3')).toBeNull();
        view.rerender(<PlotDayCards cards={cardsOf(SMALL, after)} farm={FARM_CARD} isToday onOpen={vi.fn()} onOpenFarm={vi.fn()} dayKey={TODAY_KEY} />);
        expect(screen.getByTestId('plot-last-g:g3')).toBeInTheDocument(); // the new record is in its card now
        expect(drawnCards()).toEqual(['p:p1', 'g:g2', 'g:g1', 'g:g3', 'p:p2', 'farm']); // and nothing moved
    });

    it('the next drawing (opening आढावा again) puts it on top', () => {
        const view = render(<PlotDayCards cards={cardsOf(SMALL, before)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        view.rerender(<PlotDayCards cards={cardsOf(SMALL, after)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        view.unmount();
        render(<PlotDayCards cards={cardsOf(SMALL, after)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        expect(drawnCards()).toEqual(['g:g3', 'p:p1', 'g:g2', 'g:g1', 'p:p2']);
    });

    it('choosing another day draws the section again, in that day\'s order', () => {
        const view = render(<PlotDayCards cards={cardsOf(SMALL, before)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        view.rerender(<PlotDayCards cards={cardsOf(SMALL, after)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        expect(drawnCards()[0]).toBe('p:p1');
        view.rerender(<PlotDayCards cards={cardsOf(SMALL, after)} isToday={false} onOpen={vi.fn()} dayKey="2026-10-24" />);
        expect(drawnCards()).toEqual(['g:g3', 'p:p1', 'g:g2', 'g:g1', 'p:p2']);
    });

    it('a plot added after drawing follows the cards that were there', () => {
        const bigger = [mk('g', 'द्राक्ष', 3), crop('p', 'डाळिंब', 'Grapes', 'bg-green-500', [plot('p1', 'डाळिंब 1'), plot('p2', 'डाळिंब 2'), plot('p3', 'डाळिंब 3')])];
        const view = render(<PlotDayCards cards={cardsOf(SMALL, before)} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        view.rerender(<PlotDayCards cards={cardsOf(bigger, [...before, work('w4', 'p', 'p3', '12:00')])} isToday onOpen={vi.fn()} dayKey={TODAY_KEY} />);
        expect(drawnCards()).toEqual(['p:p1', 'g:g2', 'g:g1', 'g:g3', 'p:p2', 'p:p3']);
    });
});
