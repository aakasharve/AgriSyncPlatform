// @vitest-environment jsdom
// spec: r18-build-plan-2026-12-31 (founder fault F1; sketch "R18 Fix Sketches" part 2) - only the owner tier starts a प्रयोग: "+ नवीन प्रयोग" is
// drawn for the owner alone. A मुकादम's or कामगार's प्रयोग page shows the owner's experiment as "मालकाने सुरू केलेला प्रयोग"; the purple
// "निरीक्षण नोंदवा" only with the observation right, and one line that says which it is.
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import type { LocalExperiment } from '../../data/experimentsLocal';
import { ExperimentList } from '../ExperimentList';

const running: LocalExperiment = {
    id: 'e1', displayNo: 1, farmId: 'f', plotId: 'p', cropCycleId: null, cropName: 'Grapes', plotName: 'थॉम्पसन १', status: 'running', ideaText: 'नवीन औषधाचा डोस',
    ideaMode: 'typed', startKind: 'now', startDate: '2026-12-12', remindersOn: false, version: null, versionNo: 0, answers: [], answersReadable: true,
    observations: [], logLinks: [], close: null, createdByUserId: 'owner', createdAtUtc: '2026-12-12T06:00:00.000Z', pending: false, sathiPending: false,
    draftReady: false, nextDue: null,
};
const show = (seat: { ownerTier: boolean; mayRecord: boolean }, onObserve = vi.fn()) => {
    render(<ExperimentList experiments={[running]} today="2027-01-02" mayStart={seat.ownerTier} onOpen={vi.fn()} onNew={vi.fn()} onBack={vi.fn()}
        seat={seat} onObserve={onObserve} />);
    return onObserve;
};

afterEach(cleanup);

describe('F1 - the प्रयोग page by seat', () => {
    it('the owner starts one: "+ नवीन प्रयोग" is there, and no "started by the owner" words', () => {
        show({ ownerTier: true, mayRecord: true });
        expect(screen.getByTestId('experiment-new')).toHaveTextContent('+ नवीन प्रयोग');
        expect(screen.queryByTestId('experiment-by-owner-e1')).toBeNull();
        expect(screen.queryByTestId('experiment-seat-line')).toBeNull();
    });

    it('a मुकादम with the observation right: the owner\'s experiment, the purple button, and the line', () => {
        const onObserve = show({ ownerTier: false, mayRecord: true });
        expect(screen.queryByTestId('experiment-new')).toBeNull();
        const row = screen.getByTestId('experiment-row-e1');
        expect(within(row).getByTestId('experiment-by-owner-e1')).toHaveTextContent('मालकाने सुरू केलेला प्रयोग');
        fireEvent.click(within(row).getByTestId('experiment-observe-e1'));
        expect(onObserve).toHaveBeenCalledWith('e1');
        expect(within(row).getByTestId('experiment-observe-e1')).toHaveTextContent('निरीक्षण नोंदवा');
        expect(screen.getByTestId('experiment-seat-line')).toHaveTextContent('नवीन प्रयोग मालक सुरू करतात. तुम्ही चालू प्रयोगावर निरीक्षण नोंदवू शकता.');
    });

    it('a कामगार without it: no button, and the line says the owner has not given it', () => {
        show({ ownerTier: false, mayRecord: false });
        expect(screen.queryByTestId('experiment-new')).toBeNull();
        expect(screen.getByTestId('experiment-by-owner-e1')).toHaveTextContent('मालकाने सुरू केलेला प्रयोग');
        expect(screen.queryByTestId('experiment-observe-e1')).toBeNull();
        expect(screen.getByTestId('experiment-seat-line')).toHaveTextContent('निरीक्षण नोंदवण्याची परवानगी मालकाने दिलेली नाही.');
    });
});
