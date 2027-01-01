// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Task 20 (spec: 2026-08-28-labour-v2-release-1) — the तपासणी queue lied about
 * itself in two ways, and this file pins both.
 *
 * DEFECT 1 — the card showed nothing to approve. `GetLabourDataHandler` sent
 * an all-null `LabourPointsDto` for every review row, so the card rendered a
 * coloured circle, a name and a relative date and nothing else. An owner who
 * cannot see WHAT he is approving taps सगळं मंजूर on a backlog and approves it
 * unseen — worse than having no approval step, because the system then records
 * that he checked. The four facts he judges by are headcount, work, plot and
 * money; each is either shown or explicitly marked unknown with an em-dash.
 * NEVER a `0` or `₹0` — that is a claim, not a blank.
 *
 * DEFECT 2 — the badge and the list counted different things. The server
 * counted every unapproved log; the sheet then dropped anything older than 14
 * days before rendering. The tile said 60, the sheet showed 12, the badge could
 * never reach zero, and work older than a fortnight was unreachable from every
 * screen in the app. Both now render the SAME set, and the sheet may not claim
 * "तपासायला काही उरलं नाही" while unapproved work exists.
 *
 * The sync/undo machinery is mocked exactly as in `reviewApprove.test.ts` —
 * this file never approves anything, it only reads what the screen states.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, cleanup, within } from '@testing-library/react';

vi.mock('../../../application/usecases/sync/VerifyLogCommand', () => ({
    VerifyLogCommand: { enqueue: vi.fn() },
}));
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn() },
}));

import ReviewSheet from '../components/ReviewSheet';
import { startReviewBulk } from '../components/__tests__/openReviewNote';
import { EMPTY_LABOUR_DATA } from '../labourMock';
import type { LabourData, ReviewItem } from '../labourMock';
import { oversightTranslations } from '../../../i18n/oversightTranslations';
import { toMarathiDigits } from '../marathiDate';

const ENTIRE_FARM = oversightTranslations.mr.entireFarmLabel;

const toLocalIsoDate = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const daysAgoIso = (days: number): string =>
    toLocalIsoDate(new Date(Date.now() - days * 86_400_000));

function item(over: Partial<ReviewItem> & { id: string }): ReviewItem {
    return {
        who: 'धनाजी',
        initial: 'ध',
        tone: 'or',
        detail: daysAgoIso(0),
        status: 'Confirmed',
        points: {},
        ...over,
    };
}

/** `pending` mirrors the server contract: it is the size of `review`, always. */
function dataWith(review: ReviewItem[]): LabourData {
    return {
        ...EMPTY_LABOUR_DATA,
        dashboard: { ...EMPTY_LABOUR_DATA.dashboard, pending: review.length },
        review,
    };
}

// R18: the owner's seat (the host reads the seat's see-money answer); a seat without it is pinned in `ReviewNote.roleWords.test.tsx`.
const mount = (review: ReviewItem[]) =>
    render(React.createElement(ReviewSheet, {
        open: true, data: dataWith(review), onClose: vi.fn(), onToast: vi.fn(), maySeeMoney: true,
    }));

afterEach(cleanup);

describe('DEFECT 1 — the approval card carries what the owner judges by', () => {
    it('shows headcount, work, plot and money for a real मुकादम entry', () => {
        mount([item({
            id: 'm1',
            plot: 'ऊस-१',
            plotScope: 'Plot',
            points: { count: 8, task: 'ऊस तोडणी', amount: 2400 },
        })]);

        const card = within(screen.getByTestId('review-card-m1'));
        expect(card.getByTestId('review-fact-count-m1')).toHaveTextContent('८');
        expect(card.getByTestId('review-fact-task-m1')).toHaveTextContent('ऊस तोडणी');
        expect(card.getByTestId('review-fact-plot-m1')).toHaveTextContent('ऊस-१');
        // R18 W6.3b: the stated cost, in his digits
        expect(card.getByTestId('review-fact-amount-m1')).toHaveTextContent('सांगितलेला खर्च ₹२,४००');
    });

    // R18 W6.3 (approved titles page, part C): the opened note lists only the parts it carries; the ones it does not are named together in
    // ONE line, "सांगितलं नाही: …" - absence is still stated, never a blank and never a zero.
    it('names every fact the record does not carry in the one "सांगितलं नाही" line — never a zero', () => {
        mount([item({ id: 'blank', points: {} })]);

        const card = within(screen.getByTestId('review-card-blank'));
        const notSaid = card.getByTestId('review-not-said-blank');
        expect(notSaid).toHaveTextContent('सांगितलं नाही: मजूर, काम, प्लॉट, खर्च');
        for (const slot of ['count', 'task', 'plot', 'amount']) expect(card.queryByTestId(`review-fact-${slot}-blank`)).toBeNull();
        // "0 मजूर" / "₹0" would assert nobody came and nothing is owed.
        expect(notSaid.textContent).not.toMatch(/0|०/);
    });

    it('every fact is accounted for — said, or named as not said; never silently dropped', () => {
        mount([item({ id: 'blank2', points: { count: 4 } })]);

        const card = within(screen.getByTestId('review-card-blank2'));
        expect(card.getByTestId('review-fact-count-blank2')).toHaveTextContent('४');
        expect(card.getByTestId('review-not-said-blank2')).toHaveTextContent('सांगितलं नाही: काम, प्लॉट, खर्च');
    });

    it('a farm-wide log says संपूर्ण शेत instead of an em-dash — that scope is a stated fact', () => {
        mount([item({ id: 'fw', plot: null, plotScope: 'Farm', points: { count: 3 } })]);

        expect(screen.getByTestId('review-fact-plot-fw')).toHaveTextContent(ENTIRE_FARM);
    });

    it('a genuinely stated ₹0 is still shown as ₹0 — only ABSENCE becomes an em-dash', () => {
        mount([item({ id: 'zero', points: { count: 2, amount: 0 } })]);

        const cell = screen.getByTestId('review-fact-amount-zero');
        expect(cell).toHaveTextContent('₹०'); // R18 W6.3b: in his digits; a stated zero is still a stated zero
        expect(cell).not.toHaveTextContent('—');
    });
});

describe('DEFECT 2 — the badge and the list are the same set, and nothing is hidden', () => {
    it('renders work older than a fortnight instead of dropping it off every screen', () => {
        mount([
            item({ id: 'recent', detail: daysAgoIso(1) }),
            item({ id: 'old', detail: daysAgoIso(30) }),
            item({ id: 'ancient', detail: daysAgoIso(400) }),
        ]);

        // R18 W6.2: one row per note in the list.
        expect(screen.getByTestId('review-row-recent')).toBeInTheDocument();
        expect(screen.getByTestId('review-row-old')).toBeInTheDocument();
        expect(screen.getByTestId('review-row-ancient')).toBeInTheDocument();
    });

    it('the sheet header states the same count the तपासा badge does', () => {
        const review = [
            item({ id: 'a', detail: daysAgoIso(0) }),
            item({ id: 'b', detail: daysAgoIso(20) }),
            item({ id: 'c', detail: daysAgoIso(90) }),
        ];
        const data = dataWith(review);

        render(React.createElement(ReviewSheet, {
            open: true, data, onClose: vi.fn(), onToast: vi.fn(),
        }));

        // lane L4b fix round 1 (L-6) — the count in Devanagari digits in Marathi mode (the founder's D-1 "२").
        // R18 W6.2: said under the title band, in the approved words.
        expect(screen.getByText(`${toMarathiDigits(data.dashboard.pending)} नोंदी मंजूर करायच्या`)).toBeInTheDocument();
    });

    it('never claims the list is empty while unapproved work exists', () => {
        mount([item({ id: 'old-only', detail: daysAgoIso(45) })]);

        expect(screen.queryByTestId('review-list-empty')).toBeNull();
        expect(screen.queryByText('मंजुरीसाठी नोंदी बाकी नाहीत')).toBeNull();
    });

    it('lane L4b (D-40 §6) — a list read empty says "मंजुरीसाठी नोंदी बाकी नाहीत", never an all-clear', () => {
        mount([]);

        expect(screen.getByTestId('review-list-empty')).toHaveTextContent('मंजुरीसाठी नोंदी बाकी नाहीत');
        expect(screen.queryByText(/सगळं झालं|तपासायला काही उरलं नाही/)).toBeNull();
    });

    it('lane L4b (D-40 §4) — every eligible card of the WHOLE queue may be selected for a bulk मंजूर, none silently narrowed', () => {
        const eligible = { version: 1, plot: 'प्लॉट A', plotScope: 'Plot' as const, points: { task: 'फवारणी' } };
        mount([
            item({ id: 'x1', detail: daysAgoIso(2), ...eligible }),
            item({ id: 'x2', detail: daysAgoIso(60), ...eligible }),
        ]);

        startReviewBulk(); // R18 W6.2: the ticking sits behind "अनेक एकदम मंजूर करा"
        expect(screen.getByTestId('review-select-x1')).toBeInTheDocument();
        expect(screen.getByTestId('review-select-x2')).toBeInTheDocument();
        expect(screen.queryByTestId('review-approve-all')).toBeNull();
    });
});
