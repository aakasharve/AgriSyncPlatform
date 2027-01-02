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

import { approvalTrailOf, stepLineOf } from '../approvalTrail';
import { approvalWords } from '../approvalWords';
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

    // R18 (the worker's phone showed "मंजूर केलं: अज्ञात"): a name the phone does not hold is never "अज्ञात" and never an id.
    it('a शंका on any of them is said, with his reason; a name the phone does not hold is left out, never अज्ञात, never an id', () => {
        const trail = approvalTrailOf([
            log('a', 'ramesh', LogVerificationStatus.VERIFIED, 'sunil'),
            log('b', 'ramesh', LogVerificationStatus.DISPUTED, '6f1d0b2a-0000-4000-8000-000000000009', 'मजूर ४ होते'),
        ], deps);
        expect(trail?.steps).toEqual([expect.objectContaining({ kind: 'doubt', reason: 'मजूर ४ होते' })]);
        expect(trail?.steps[0].byName).toBeUndefined();
        expect(JSON.stringify(trail)).not.toContain('अज्ञात');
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

/**
 * R18 (3-phone test; founder 31 Dec: "on worker's phone shows approved by unknown - it must show the owner's name or मालकाने मंजूर केलं").
 * A worker's phone is sent no other person's name, but it holds the farm's owner (the pulled farm row's `ownerUserId`).
 */
describe('who approved it, when this phone does not hold his name', () => {
    const OWNER_ID = '7a7a7a7a-0000-4000-8000-00000000000a';
    const workerDeps: WhoDeps = { youIds: new Set(['ganesh']), nameOf: () => undefined, ownName: 'गणेश', unknownLabel: 'अज्ञात', farmOwnerId: OWNER_ID };
    const approvedBy = (by: string) => approvalTrailOf([log('a', 'ganesh', LogVerificationStatus.VERIFIED, by)], workerDeps)!;

    it('the farm owner approved it: "मालकाने मंजूर केलं" (the id matched whatever its letter case)', async () => {
        const trail = approvedBy(OWNER_ID.toUpperCase());
        expect(trail.steps[0]).toMatchObject({ kind: 'approved', byOwner: true });
        render(<ApprovalTrailChip trail={trail} testId="t" />);
        const button = screen.getByRole('button', { name: 'मालकाने मंजूर केलं' });
        await userEvent.setup().click(button);
        expect(screen.getByTestId('t').textContent).not.toContain('अज्ञात');
        expect(screen.getByTestId('t-detail')).toHaveTextContent('नोंद केली: गणेश');
    });

    it('someone else whose name it does not hold: "मंजूर केलं", no name', async () => {
        const trail = approvedBy('6f1d0b2a-0000-4000-8000-000000000009');
        expect(trail.steps[0].byOwner).toBeUndefined();
        render(<ApprovalTrailChip trail={trail} testId="t" />);
        const button = screen.getByRole('button', { name: 'मंजूर केलं' });
        await userEvent.setup().click(button);
        expect(screen.getByTestId('t').textContent).not.toContain('अज्ञात');
    });

    it('a name it does hold keeps the chip as it was: "मंजूर केलं: <name>", the owner too', () => {
        const named: WhoDeps = { ...workerDeps, nameOf: id => (id === OWNER_ID ? 'सुनील' : undefined) };
        const trail = approvalTrailOf([log('a', 'ganesh', LogVerificationStatus.VERIFIED, OWNER_ID)], named)!;
        render(<ApprovalTrailChip trail={trail} testId="t" />);
        expect(screen.getByRole('button', { name: 'मंजूर केलं: सुनील' })).toBeInTheDocument();
    });

    it('the same three lines in English; a doubt and an unknown recorder never read "Unknown" either', () => {
        const en = approvalWords('en');
        expect(stepLineOf({ kind: 'approved', byOwner: true }, en)).toBe('Approved by the owner');
        expect(stepLineOf({ kind: 'approved' }, en)).toBe('Approved');
        expect(stepLineOf({ kind: 'approved', byName: 'Sunil' }, en)).toBe('Approved by: Sunil');
        const mr = approvalWords('mr');
        expect(stepLineOf({ kind: 'doubt', byOwner: true }, mr)).toBe('मालकाने शंका नोंदवली');
        expect(stepLineOf({ kind: 'doubt' }, mr)).toBe('शंका नोंदवली');
        const nobody = approvalTrailOf([log('a', 'x-unknown', LogVerificationStatus.VERIFIED, OWNER_ID)], workerDeps)!;
        expect(nobody.recordedByName).toBeUndefined();
    });
});
