// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-150, D-211a) - the white third card on the Home: "शेतीतील प्रयोग" with its pill
// (आज निरीक्षण · N चालू · नवीन), drawn from the phone's own experiments of the open farm.
import 'fake-indexeddb/auto';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import { ExperimentHomeCard, ExperimentHomeDoor, experimentCardState } from '../ExperimentHomeCard';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import { FARM, serverExperiment } from '../../data/__tests__/fisFixtures';
import type { LocalExperiment } from '../../data/experimentsLocal';

afterEach(cleanup);
beforeEach(async () => {
    h.language = 'mr';
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.experiments.clear(), db.experimentVersions.clear(), db.mutationQueue.clear(), db.appMeta.clear()]);
});

describe('ExperimentHomeCard', () => {
    it('reads its title and line, and "नवीन" with nothing running', () => {
        const onOpen = vi.fn();
        render(<ExperimentHomeCard running={0} dueToday={false} onOpen={onOpen} />);
        expect(screen.getByTestId('home-experiments-title')).toHaveTextContent('शेतीतील प्रयोग');
        expect(screen.getByTestId('home-experiments-sub')).toHaveTextContent('नवीन काय करून पाहत आहात?');
        expect(screen.getByTestId('home-experiments-pill')).toHaveTextContent('नवीन');
        fireEvent.click(screen.getByTestId('home-experiments'));
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('pill shows "आज निरीक्षण" when due today', () => {
        render(<ExperimentHomeCard running={2} dueToday onOpen={() => {}} />);
        expect(screen.getByTestId('home-experiments-pill')).toHaveTextContent('आज निरीक्षण');
    });

    it('pill shows "N चालू" when some run and none is due', () => {
        render(<ExperimentHomeCard running={2} dueToday={false} onOpen={() => {}} />);
        expect(screen.getByTestId('home-experiments-pill')).toHaveTextContent('२ चालू');
    });

    it('is white, not a solid door', () => {
        render(<ExperimentHomeCard running={0} dueToday={false} onOpen={() => {}} />);
        expect(screen.getByTestId('home-experiments').className).toContain('bg-white');
        expect(screen.getByTestId('home-experiments').className).not.toMatch(/bg-emerald-700|bg-\[#1448E6\]/);
    });

    it('English mode shows English only', () => {
        h.language = 'en';
        render(<ExperimentHomeCard running={1} dueToday={false} onOpen={() => {}} />);
        const text = screen.getByTestId('home-experiments').textContent ?? '';
        expect(text).toContain('Farm experiments');
        expect(text).not.toMatch(/[ऀ-ॿ]/);
    });

    it('carries the motivating line and the three steps', () => {
        render(<ExperimentHomeCard running={0} dueToday={false} onOpen={() => {}} />);
        const card = screen.getByTestId('home-experiments');
        expect(card).toHaveTextContent('नियोजनबद्ध शेतकरी तर व्हाच —');
        expect(card).toHaveTextContent('प्रयोगसिद्ध शेतकरीही व्हा.');
        expect(card).toHaveTextContent('कल्पना सांगा');
        expect(card).toHaveTextContent('निरीक्षण नोंदवा');
        expect(card).toHaveTextContent('निकाल बघा');
    });

    it('wears the brighter violets the founder approved (7 Dec 2026): band violet-800, button violet-600', () => {
        render(<ExperimentHomeCard running={0} dueToday={false} onOpen={() => {}} />);
        expect(screen.getByTestId('home-experiments').firstElementChild?.className).toContain('bg-violet-800');
        expect(screen.getByTestId('home-experiments-cta').className).toContain('bg-violet-600');
    });

    it('offers "+ नवीन प्रयोग" only to someone who may start one while none runs', () => {
        const onOpen = vi.fn();
        const onNew = vi.fn();
        render(<ExperimentHomeCard running={0} dueToday={false} mayStart onOpen={onOpen} onNew={onNew} />);
        expect(screen.getByTestId('home-experiments-cta')).toHaveTextContent('+ नवीन प्रयोग');
        fireEvent.click(screen.getByTestId('home-experiments-cta'));
        expect(onNew).toHaveBeenCalledTimes(1);
        expect(onOpen).not.toHaveBeenCalled();
    });

    it.each([['may not start', 0, false], ['one is running', 1, true]] as const)('says "प्रयोग बघा" when %s', (_why, running, mayStart) => {
        const onOpen = vi.fn();
        const onNew = vi.fn();
        render(<ExperimentHomeCard running={running} dueToday={false} mayStart={mayStart} onOpen={onOpen} onNew={onNew} />);
        expect(screen.getByTestId('home-experiments-cta')).toHaveTextContent('प्रयोग बघा');
        fireEvent.click(screen.getByTestId('home-experiments-cta'));
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onNew).not.toHaveBeenCalled();
    });

    it('counts running and due-today from the experiments', () => {
        const e = (status: string, due: string | null) => ({ status, nextDue: due ? { date: due } : null }) as unknown as LocalExperiment;
        expect(experimentCardState([e('running', '2026-11-30'), e('running', null), e('done', null)], '2026-11-30')).toEqual({ running: 2, dueToday: true });
        expect(experimentCardState([e('running', '2026-12-07')], '2026-11-30')).toEqual({ running: 1, dueToday: false });
    });

    it('the door reads the open farm\'s experiments from the phone', async () => {
        const db = getDatabase();
        await reconcileExperiments(db, { experiments: [serverExperiment()] } as unknown as SyncPullResponse);
        render(<ExperimentHomeDoor farmId={FARM} onOpen={() => {}} />);
        await waitFor(() => expect(screen.getByTestId('home-experiments-pill')).toHaveTextContent(/१ चालू|आज निरीक्षण/));
    });
});
