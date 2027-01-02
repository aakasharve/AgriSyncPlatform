// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F3, founder: तपासणी must show what was understood, the way the speaker saw it) - the opened note keeps
 * its top (who spoke, the player, "<name>ने काय सांगितलं" and his words); under it "खाली सरका: यातून काय समजलं ↓" and then the SAME
 * "यातून काय समजलं" section the speaker saw on his saved screen: one row per part understood, his own words under each, then ONE line
 * "सांगितलं नाही: …". The money row only on a seat that may see money, as he said it, never a total the app added. The page scrolls;
 * मंजूर करा and शंका stay at its foot, above the back strip.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

vi.mock('../../../../application/usecases/sync/VerifyLogCommand', () => ({
    VerifyLogCommand: { enqueue: vi.fn(async () => 'id'), enqueueOwnerConfirmation: vi.fn(async () => 'id') },
}));
vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined), start: vi.fn(), stop: vi.fn() },
}));
vi.mock('../../../logs/components/originalVoice/OriginalVoiceButton', () => ({ default: () => null }));

import ReviewSheet from '../ReviewSheet';
import { EMPTY_LABOUR_DATA } from '../../labourMock';
import type { LabourData, ReviewItem } from '../../labourMock';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { clearAuthSession, setAuthSession } from '../../../../infrastructure/storage/AuthTokenStore';
import { LogVerificationStatus, type DailyLog } from '../../../../types';

const OWNER = 'a1a1a1a1-0000-4000-8000-000000000001';
const SUNIL = 'b2b2b2b2-0000-4000-8000-000000000002';
const LOG = 'd4d4d4d4-0000-4000-8000-000000000004';
const FARM = 'f0f0f0f0-0000-4000-8000-0000000000f1';
const DATE = '2026-11-09';
const SAID = 'आज पाच मजूर होते, छाटणी केली, प्रत्येकी चारशे रुपये दिले';

/** Sunil's note as this phone holds it: five people, pruning, ₹400 each (he said each, never a total). */
const localLog = (): DailyLog => ({
    id: LOG, date: DATE, dayOutcome: 'WORK_RECORDED', fullTranscript: SAID,
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [{ id: 'ca-1', title: 'छाटणी', workTypes: ['Pruning'], sourceText: 'छाटणी केली', provenanceVerified: true }],
    labour: [{ id: 'lb-1', type: 'HIRED', count: 5, wagePerPerson: 400, sourceText: 'आज पाच मजूर होते', provenanceVerified: true }],
    irrigation: [], machinery: [], inputs: [],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdAtISO: '2026-11-09T10:00:00.000Z', createdByOperatorId: SUNIL, farmId: FARM },
}) as unknown as DailyLog;

const card = (over: Partial<ReviewItem> = {}): ReviewItem => ({
    id: LOG, who: 'सुनील', initial: 'स', tone: 'or', detail: DATE, status: 'Draft', version: 1,
    plot: 'प्लॉट १', plotScope: 'Plot', points: { count: 5, task: 'छाटणी' }, spokenText: SAID, ...over,
});
const dataOf = (review: ReviewItem[]): LabourData => ({ ...EMPTY_LABOUR_DATA, review, canConfirm: true });

const sheet = (maySeeMoney: boolean, history: DailyLog[] = [localLog()]) =>
    render(<ReviewSheet open data={dataOf([card()])} onClose={vi.fn()} onToast={vi.fn()} farmId={FARM} history={history} ownName="प्रकाश" maySeeMoney={maySeeMoney} />);

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: OWNER, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); window.localStorage.clear(); });

describe('F3 - the opened note shows what was understood, the way he saw it', () => {
    it('keeps the top, then the way down, then "यातून काय समजलं": one row per part with HIS words under it, and one "सांगितलं नाही" line', () => {
        sheet(true);
        expect(screen.getByTestId(`review-note-said-${LOG}`)).toHaveTextContent('सुनीलने काय सांगितलं');
        expect(screen.getByTestId(`review-scroll-hint-${LOG}`)).toHaveTextContent(/^खाली सरका: यातून काय समजलं ↓$/);
        const section = screen.getByTestId(`review-understood-${LOG}`);
        expect(within(section).getByTestId(`review-understood-title-${LOG}`)).toHaveTextContent(/^यातून काय समजलं$/);
        expect(within(section).getByTestId(`review-understood-sub-${LOG}`)).toHaveTextContent(/^सुनीलने जे सांगितलं तेच\. त्याचे शब्द प्रत्येक भागाखाली\.$/);
        // the saved screen's own rows: मजूर "५ मजूर", his words "आज पाच मजूर होते" under it
        const labour = within(section).getByTestId('vr2-part-labour');
        expect(within(labour).getByTestId('vr2-part-value-labour')).toHaveTextContent('५');
        expect(within(labour).getByTestId('vr2-part-said-labour')).toHaveTextContent('आज पाच मजूर होते');
        expect(within(section).getByTestId('vr2-part-said-crop')).toHaveTextContent('छाटणी केली');
        // the parts he did not mention, together in one line; nothing asked of the owner here (no red "tell" buttons)
        const notSaid = within(section).getByTestId(`review-understood-not-said-${LOG}`);
        expect(notSaid.textContent).toMatch(/^सांगितलं नाही: /);
        expect(notSaid).toHaveTextContent('पाणी');
        expect(within(section).queryByTestId('vr2-parts-untold')).toBeNull();
        // the old short rows are not drawn twice
        expect(screen.queryByTestId(`review-fact-count-${LOG}`)).toBeNull();
        expect(screen.queryByTestId(`review-not-said-${LOG}`)).toBeNull();
    });

    it('a seat that may see money: the money row as he said it (₹४०० प्रत्येकी), never a total the app worked out', () => {
        sheet(true);
        const section = screen.getByTestId(`review-understood-${LOG}`);
        const money = within(section).getByTestId('vr2-part-expense');
        expect(money).toHaveTextContent('४००');
        expect(money).toHaveTextContent('प्रत्येकी');
        expect(section.textContent).not.toMatch(/२,?०००|2,?000/); // 5 x 400 is never shown
    });

    it('a seat that may NOT see money: no money row, no ₹ anywhere, and the money part is not named as "not said" either', () => {
        sheet(false);
        const section = screen.getByTestId(`review-understood-${LOG}`);
        expect(within(section).queryByTestId('vr2-part-expense')).toBeNull();
        expect(section.textContent).not.toContain('₹');
        expect(section.textContent).not.toContain('४००');
        expect(within(section).getByTestId(`review-understood-not-said-${LOG}`)).not.toHaveTextContent('खर्च');
        expect(within(section).getByTestId('vr2-part-labour')).toHaveTextContent('५');
    });

    it('मंजूर करा and शंका stay at the foot of the sheet, outside the part that scrolls, above the back strip', () => {
        sheet(true);
        const body = screen.getByTestId('review-sheet-body');
        const actions = screen.getByTestId(`review-note-actions-${LOG}`);
        const approve = screen.getByTestId(`review-approve-${LOG}`);
        const query = screen.getByTestId(`review-query-${LOG}`);
        expect(body.className).toMatch(/\boverflow-y-auto\b/);
        expect(body.className).toMatch(/\bmin-h-0\b/);
        expect(body.contains(approve)).toBe(false);
        expect(actions.contains(approve) && actions.contains(query)).toBe(true);
        expect(actions.className).toMatch(/\bshrink-0\b/);
        // in the sheet's own order: the scrolling body, then the buttons, then the back strip's room
        const back = screen.getByTestId('review-sheet-back');
        expect(body.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(actions.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(body.contains(screen.getByTestId(`review-understood-${LOG}`))).toBe(true);
    });

    it('a copy here that understood nothing: today\'s short rows stay (never fewer facts than the list gave)', () => {
        sheet(true, [{ ...localLog(), labour: [], cropActivities: [] } as DailyLog]);
        expect(screen.queryByTestId(`review-understood-${LOG}`)).toBeNull();
        expect(screen.getByTestId(`review-fact-count-${LOG}`)).toHaveTextContent('५');
    });

    it('no copy of the note on this phone yet: today\'s short rows stay (never an empty section)', () => {
        sheet(true, []);
        expect(screen.queryByTestId(`review-understood-${LOG}`)).toBeNull();
        expect(screen.queryByTestId(`review-scroll-hint-${LOG}`)).toBeNull();
        expect(screen.getByTestId(`review-fact-count-${LOG}`)).toHaveTextContent('५');
        expect(screen.getByTestId(`review-note-actions-${LOG}`)).toBeInTheDocument();
    });
});
