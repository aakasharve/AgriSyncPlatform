// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — what was added later looks different from
 * what he told by himself: a purple mark that says from what, and a dashed border — on the talk on screen, on its row in the day's
 * talks, and when that talk is opened. A talk he told by himself carries none of it. The time is already beside it, so the mark does
 * not say it twice.
 */
import React from 'react';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => t(k, lang.value) });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { DailyLog } from '../../../../../types';
import type { AddedFrom } from '../../../../../domain/logs/addedFrom';
import { buildDayView, type WhoDeps } from '../../voiceResult/resultModel';
import { DayEntries } from '../../voiceResult/DayParts';
import SavedScreen, { type SavedScreenProps } from '../SavedScreen';

const ME = 'op-me';
const DATE = '2026-10-26';
const logOf = (id: string, at: string, addedFrom?: AddedFrom): DailyLog => ({
    id, date: DATE, dayOutcome: 'WORK_RECORDED', ...(addedFrom && { addedFrom }),
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [{ id: `act-${id}`, title: 'छाटणी', status: 'completed' }], irrigation: [], labour: [], machinery: [], inputs: [],
    fullTranscript: 'छाटणी केली',
    meta: { createdAtISO: at, createdByOperatorId: ME, farmId: 'farm-1', provenance: { source: 'ai' } },
}) as unknown as DailyLog;

const deps: WhoDeps = { youIds: new Set([ME]), nameOf: () => undefined, ownName: 'सुनील', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true };
const FIRST = logOf('L-FIRST', '2026-10-26T04:00:00.000Z');
const props = (now: DailyLog, all: DailyLog[]): SavedScreenProps => ({
    day: buildDayView([now], all, deps),
    recordingKey: `clip|${now.id}`, placeLabel: 'द्राक्ष · प्लॉट १', farmId: 'farm-1', nodes: [], unclear: [],
    clips: new Map(), playingId: null, progress: 0, lengthOf: () => null, onTogglePlay: vi.fn(),
    sync: 'onPhone', syncQueuedOf: () => true, confirmed: false,
    onEdit: vi.fn(), onAddAnother: vi.fn(), onTellMore: vi.fn(), autoCloseOff: 'test', onOpenDetail: vi.fn(), onAutoClose: vi.fn(),
});

beforeEach(async () => {
    lang.value = 'mr';
    __resetBackStackForTests();
    await resetDatabase();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('added later is marked by its source', () => {
    it('the talk on screen, its row and its opened page say it; the first telling says nothing', () => {
        const added = logOf('L-NOW', '2026-10-26T08:00:00.000Z', { kind: 'part', part: 'labour' });
        render(<SavedScreen {...props(added, [FIRST, added])} />);

        expect(screen.getByTestId('vr2-added').textContent).toBe('+ मजूर विचारल्यावर जोडलं · आवाजाने');
        expect(screen.getByTestId('vr2-talk').className).toContain('border-dashed');

        expect(screen.getByTestId('vr2-talk-added-L-NOW').textContent).toBe('+ मजूर विचारल्यावर जोडलं · आवाजाने');
        expect(screen.getByTestId('vr2-talk-row-L-NOW').className).toContain('border-dashed');
        expect(screen.queryByTestId('vr2-talk-added-L-FIRST')).toBeNull();
        expect(screen.getByTestId('vr2-talk-row-L-FIRST').className).not.toContain('border-dashed');

        fireEvent.click(screen.getByTestId('vr2-talk-row-L-NOW'));
        expect(screen.getByTestId('vr2-tv-added').textContent).toBe('+ मजूर विचारल्यावर जोडलं · आवाजाने');
    });

    it('a talk he told by himself carries no mark at all', () => {
        render(<SavedScreen {...props(FIRST, [FIRST])} />);
        expect(screen.queryByTestId('vr2-added')).toBeNull();
        expect(screen.getByTestId('vr2-talk').className).not.toContain('border-dashed');
    });

    it('a question and "tell more" say their own words, in English too', () => {
        lang.value = 'en';
        const asked = logOf('L-Q', '2026-10-26T08:00:00.000Z', { kind: 'question' });
        const more = logOf('L-M', '2026-10-26T09:00:00.000Z', { kind: 'more' });
        render(<SavedScreen {...props(more, [asked, more])} />);
        expect(screen.getByTestId('vr2-added').textContent).toBe('+ Added by telling more · by voice');
        expect(screen.getByTestId('vr2-talk-added-L-Q').textContent).toBe('+ Added after a question · by voice');
    });

    it('in the day view each value that came from an addition says so beside its time', () => {
        const added = logOf('L-NOW', '2026-10-26T08:00:00.000Z', { kind: 'question' });
        const view = buildDayView([added], [FIRST, added], deps);
        const recs = [...view.current, ...view.earlier];
        const byLog = new Map(recs.flatMap(r => r.logIds.map(id => [id, r] as const)));
        render(<DayEntries part="crop" entries={recs.flatMap(r => r.entries)} byLog={byLog} showWho={false} nowIds={new Set()} />);
        expect(screen.getByTestId('vr-day-added-act-L-NOW').textContent).toContain('प्रश्नावरून जोडलं');
        expect(screen.queryByTestId('vr-day-added-act-L-FIRST')).toBeNull();
    });
});
