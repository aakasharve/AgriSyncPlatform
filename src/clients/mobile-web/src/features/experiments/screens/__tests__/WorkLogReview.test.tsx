// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P7; D-209b, P1) - a work-log observation is shown for review, tagged "कामाच्या नोंदीतून" with who and
// when and its clauses word for word; it counts toward readiness only after "हो, या प्रयोगाचं आहे" and an outcome he chose; "हे या प्रयोगाचं नाही"
// takes it out of readiness and the journey.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../shared/hooks/useUiPref', () => ({ useUiPref: (_k: string, d: unknown) => [d, vi.fn()] as const }));

import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { MUK, PageHarness, WLOG, freshDb, queued, seed, workLogObservation } from './p7Harness';

afterEach(cleanup);
beforeEach(freshDb);

describe('WorkLogReview', () => {
    it('work-log observation shows "कामाच्या नोंदीतून", is not counted until "हो", then counted', async () => {
        const e = await seed({ observations: [workLogObservation()] });
        render(<PageHarness start={e} today="2026-11-30" nameOf={id => (id === MUK ? 'शंकर' : null)} />);
        const item = screen.getByTestId(`review-item-${WLOG}`);
        expect(item).toHaveTextContent('कामाच्या नोंदीतून');
        expect(item).toHaveTextContent('शंकर');
        expect(item).toHaveTextContent('ओळ १ ते ४ ला आंबवलेलं सोयाबीन दिलं; ओळ ५ ते ८ ला नाही');
        expect(screen.getByTestId('experiment-readiness')).toHaveTextContent('शोधक निरीक्षण');
        expect(screen.getByTestId('experiment-journey')).not.toHaveTextContent('ओळ १ ते ४');

        fireEvent.click(screen.getByTestId(`review-keep-${WLOG}`));
        fireEvent.click(screen.getByTestId(`review-outcome-${WLOG}-up`));
        await waitFor(() => expect(screen.getByTestId('experiment-readiness')).toHaveTextContent('तुलनात्मक अभ्यास'));
        const review = (await queued(SyncMutationName.ExperimentObservationReview))[0].payload as Record<string, unknown>;
        expect(review).toMatchObject({ observationId: WLOG, decision: 'keep', outcome: 'up' });
        expect(screen.queryByTestId(`review-item-${WLOG}`)).toBeNull();
    });

    it('"हे या प्रयोगाचं नाही" hides it from readiness and journey', async () => {
        const e = await seed({ observations: [workLogObservation()] });
        render(<PageHarness start={e} today="2026-11-30" />);
        fireEvent.click(screen.getByTestId(`review-not-${WLOG}`));
        await waitFor(() => expect(screen.getByTestId('experiment-readiness')).toHaveTextContent('कल्पना नोंदली'));
        expect(screen.queryByTestId(`review-item-${WLOG}`)).toBeNull();
        expect(screen.getByTestId('experiment-journey')).not.toHaveTextContent('ओळ १ ते ४');
        const review = (await queued(SyncMutationName.ExperimentObservationReview))[0].payload as Record<string, unknown>;
        expect(review).toMatchObject({ observationId: WLOG, decision: 'notThis', outcome: null });
    });
});
