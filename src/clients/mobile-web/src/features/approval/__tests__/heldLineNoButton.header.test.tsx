// @vitest-environment jsdom
/**
 * spec: plr-d10 (I28, lane L4b fix round 2; re-review 2 N-2, orchestrator ruling) — the strip's trial line
 * "मंजुरीसाठी सदस्यता सुरू असावी लागते" never leads to billing, even for the primary account holder, until the billing /
 * trial lane gives it a real action: that page is English-only and its "Renew" only pops an alert (doctrine P5).
 * Since 7 Dec 2026 (one place for warnings) the calm home line it sits on opens लक्ष द्या, where the sentence has no
 * button.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { t as translate, type Language } from '../../../i18n/translations';
import type { SyncQueueStatus } from '../../sync/hooks/useSyncQueueStatus';

const queue: SyncQueueStatus = {
    pendingCount: 0, failedCount: 0, stuckMutations: [], syncedCount: 0, pendingUploads: 0, failedUploads: 0,
    pendingAiJobs: 0, isOnline: true, lastSyncAt: null, hasLoaded: true,
};

vi.mock('../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr' as Language, setLanguage: () => { }, t: (key: string) => translate(key, 'mr') }),
    useOptionalLanguage: () => ({ language: 'mr' as Language, setLanguage: () => { }, t: (key: string) => translate(key, 'mr') }),
}));
vi.mock('../../../shared/components/ui/PageToggle', () => ({ default: () => <div data-testid="page-toggle" /> }));
vi.mock('../../sync', () => ({
    useSyncQueueStatus: () => queue,
    useUnqueueableLogCount: () => 0,
    SyncStatusDrawer: () => null,
}));
vi.mock('../unsentRecords', async (orig) => ({
    ...(await orig<typeof import('../unsentRecords')>()),
    useUnsentRecordCount: () => 0,
    useHeldApprovalCount: () => 1,
}));

import AppHeader from '../../context/components/AppHeader';
import { publishApprovalQueue, resetApprovalQueueForTests } from '../approvalQueue';
import { EMPTY_LABOUR_DATA } from '../../labour/labourMock';

afterEach(() => { cleanup(); resetApprovalQueueForTests(); localStorage.clear(); });

describe('the trial line on the header strip', () => {
    it('leads only to लक्ष द्या for the primary account holder too, never to a screen that cannot act yet', async () => {
        publishApprovalQueue('farm-1', { ...EMPTY_LABOUR_DATA, review: [], canConfirm: true });
        const onNavigate = vi.fn();
        await act(async () => {
            render(
                <AppHeader
                    currentRoute="main"
                    currentView="log"
                    onNavigate={onNavigate}
                    onViewChange={vi.fn()}
                    farmContext={{
                        farms: [{ farmId: 'farm-1', name: 'Arve Farm', role: 'PrimaryOwner', farmCode: 'ABC123', subscription: null }],
                        currentFarmId: 'farm-1',
                        onSwitchFarm: vi.fn(),
                        onCreateFarm: vi.fn(),
                        onJoinViaQr: vi.fn(),
                    } as never}
                    oversightData={{
                        logs: [], operatorNameById: {}, plotCount: 0, yesterdayNotClosed: false, approvalHolderName: null,
                        waiting: { rows: [], total: 0, state: 'quiet' },
                    }}
                />,
            );
        });
        expect(screen.getByTestId('strip-rest')).toHaveTextContent('मंजुरीसाठी सदस्यता सुरू असावी लागते');
        expect(onNavigate).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('strip-line'));
        expect(onNavigate.mock.calls).toEqual([['attention']]);
    });
});
