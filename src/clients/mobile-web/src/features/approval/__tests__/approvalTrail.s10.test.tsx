// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Register S10 d (founder D-149 part 5; PROPOSED) - under a recording: who approved it, or who raised a शंका. Only from what the phone
 * holds. An owner's own record, marked at creation, is never called approved; a record nobody else decided on shows nothing.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: 'mr' }), useLanguage: () => ({ language: 'mr', t: (k: string) => k }) }));

import { approvalTrailOf } from '../approvalTrail';
import { ApprovalTrailChip } from '../ApprovalTrailChip';
import { anyLog, dayRecordings } from '../../reflect/day/dayRecordings';
import type { WhoDeps } from '../../logs/components/voiceResult/resultModel';
import { LogVerificationStatus, type DailyLog } from '../../../domain/types/log.types';

afterEach(cleanup);

const NAMES: Record<string, string> = { ramesh: 'रमेश', sunil: 'सुनील' };
const deps: WhoDeps = { youIds: new Set(['sunil']), nameOf: id => NAMES[id], ownName: 'सुनील पाटील', unknownLabel: 'अज्ञात' };

const log = (id: string, maker: string, status?: LogVerificationStatus, by?: string, notes?: string): DailyLog => ({
    id, date: '2026-12-04',
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: [], selectedPlotNames: [] }] },
    meta: { createdByOperatorId: maker, createdAtISO: '2026-12-04T04:30:00.000Z' },
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    ...(status ? { verification: { required: true, status, verifiedByOperatorId: by, verifiedAtISO: '2026-12-04T06:00:00.000Z', notes } } : {}),
} as unknown as DailyLog);

describe('who approved a record', () => {
    it('another person\'s मंजूर is said with his name', () => {
        const trail = approvalTrailOf([log('a', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil')], deps);
        expect(trail).toMatchObject({ recordedByName: 'रमेश', steps: [{ kind: 'approved', byName: 'सुनील', atISO: '2026-12-04T06:00:00.000Z' }] });
    });

    it('nothing is said for an owner\'s own record, for a record not yet approved, or when who approved is not held', () => {
        expect(approvalTrailOf([log('a', 'sunil', LogVerificationStatus.VERIFIED, 'sunil')], deps)).toBeNull();
        expect(approvalTrailOf([log('a', 'ramesh', LogVerificationStatus.CONFIRMED, 'sunil')], deps)).toBeNull();
        expect(approvalTrailOf([log('a', 'ramesh', LogVerificationStatus.DRAFT)], deps)).toBeNull();
        expect(approvalTrailOf([log('a', 'ramesh', LogVerificationStatus.VERIFIED)], deps)).toBeNull();
        expect(approvalTrailOf([log('a', 'ramesh')], deps)).toBeNull();
        expect(approvalTrailOf([], deps)).toBeNull();
    });

    it('a recording that became two records is called approved only when both are; one person is named once', () => {
        const yes = log('a', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil');
        expect(approvalTrailOf([yes, log('b', 'ramesh', LogVerificationStatus.CONFIRMED, 'ramesh')], deps)).toBeNull();
        expect(approvalTrailOf([yes, log('b', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil')], deps)?.steps).toHaveLength(1);
    });

    it('a शंका on any of them is said, with his reason; a name the phone does not hold reads अज्ञात, never an id', () => {
        const trail = approvalTrailOf([
            log('a', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil'),
            log('b', 'ramesh', LogVerificationStatus.DISPUTED, '6f1d0b2a-0000-4000-8000-000000000009', 'मजूर ४ होते'),
        ], deps);
        expect(trail?.steps).toEqual([expect.objectContaining({ kind: 'doubt', byName: 'अज्ञात', reason: 'मजूर ४ होते' })]);
    });

    it('आढावा\'s day recording carries it', () => {
        const [rec] = dayRecordings([log('a', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil')], '2026-12-04', anyLog, deps, []);
        expect(rec.approval?.steps[0]).toMatchObject({ kind: 'approved', byName: 'सुनील' });
    });

    it('the button names the approver; a tap shows who recorded it and who approved it, in Marathi only', async () => {
        const trail = approvalTrailOf([log('a', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil')], deps);
        render(<ApprovalTrailChip trail={trail!} testId="t" />);
        const button = screen.getByRole('button', { name: 'मंजूर केलं: सुनील' });
        expect(screen.queryByTestId('t-detail')).toBeNull();
        await userEvent.setup().click(button);
        const detail = screen.getByTestId('t-detail');
        expect(detail).toHaveTextContent('नोंद केली: रमेश');
        expect(detail).toHaveTextContent('मंजूर केलं: सुनील');
        expect(detail.textContent).not.toMatch(/[A-Za-z]/);
        expect(button).toHaveAttribute('aria-expanded', 'true');
    });
});
