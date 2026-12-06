// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (D13) — a parse the server suggested be checked first lands on the existing "तपासा आणि जतन करा"
 * screen (`CheckSaveHost`, case `doubtful`): his words, what was understood, ONE line saying why it waits, and the existing
 * "जतन करा" that saves it (never a dead end). The "kept" line shows only when it really is kept in आवाज नोंदी. Both
 * languages, each alone.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => t(k, lang.value) });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => ({
    ...(await orig<typeof import('../../../../../core/domain/services/DateKeyService')>()),
    getDateKey: () => '2026-12-06',
}));

import type { AgriLogResponse, DailyLog, FarmerProfile, LogScope } from '../../../../../types';
import type { AppRouterContext } from '../../../../../core/navigation/routeContext';
import { CheckSaveHost } from '../../../../../core/navigation/checkSaveView';
import { bindDraftDecline, bindDraftHeld } from '../../../../voice/draftFacts';

const PROFILE = { activeOperatorId: 'me', operators: [{ id: 'me', name: 'मी', role: 'PRIMARY_OWNER' }], trust: {} } as unknown as FarmerProfile;
const WHOLE_FARM: LogScope = { selectedCropIds: ['FARM_GLOBAL'], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
const REC = { recordedAtUtc: '2026-12-06T05:00:00.000Z', clipId: 'clip-9' };
const parse = (): AgriLogResponse => ({
    summary: '', fullTranscript: 'आज बागेत फवारणी केली',
    cropActivities: [{ id: 'a', title: 'फवारणी' }], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
} as unknown as AgriLogResponse);

const make = (held: boolean) => {
    const draft = bindDraftDecline(parse(), 'doubtful', REC);
    if (held) bindDraftHeld(draft, { jobId: 7, onceKey: 'pending-ai-job:7:T' });
    const ctx = {
        draftLog: draft, logScope: WHOLE_FARM, crops: [], farmerProfile: PROFILE, history: [] as DailyLog[], activeFarmId: 'farm-1',
        setDraftLog: vi.fn(), setMode: vi.fn(), setLogScope: vi.fn(),
        saveCheckedDraft: vi.fn(async () => [{ id: 'LOG-1' } as DailyLog]),
    } as unknown as AppRouterContext;
    render(<CheckSaveHost ctx={ctx} />);
    return { ctx, draft };
};

afterEach(() => { cleanup(); lang.value = 'mr'; });

describe('D13 — held for his check: "तपासा आणि जतन करा", one line why, "जतन करा" saves', () => {
    it('Marathi: the existing title and save button, the why line, his words and what was understood', () => {
        const { ctx } = make(true);
        expect(screen.getByTestId('check-save')).toHaveAttribute('data-kind', 'doubtful');
        expect(screen.getByTestId('check-title')).toHaveTextContent('तपासा आणि जतन करा');
        expect(screen.getByTestId('check-doubtful')).toHaveTextContent('जतन करण्याआधी एकदा तपासा.');
        expect(screen.getByTestId('check-said')).toHaveTextContent('आज बागेत फवारणी केली');
        expect(screen.getByTestId('check-understood')).toHaveTextContent('फवारणी');
        expect(screen.getByTestId('check-save-button')).toHaveTextContent('जतन करा');
        expect(screen.getByTestId('check-save-button')).toBeEnabled();
        expect(screen.getByTestId('check-kept')).toHaveTextContent('जे बोललात ते फोनमध्ये ठेवलं आहे — काही हरवत नाही.');
        expect(ctx.saveCheckedDraft).not.toHaveBeenCalled();
        expect(screen.getByTestId('check-save').textContent).not.toMatch(/[A-Za-z]/);
    });

    it('"जतन करा" saves this parse through the voice save, on the place shown, and leaves the screen', async () => {
        const { ctx, draft } = make(true);
        fireEvent.click(screen.getByTestId('check-save-button'));
        await waitFor(() => expect(ctx.saveCheckedDraft).toHaveBeenCalledTimes(1));
        expect(vi.mocked(ctx.saveCheckedDraft!).mock.calls[0][0]).toBe(draft);
        expect(vi.mocked(ctx.saveCheckedDraft!).mock.calls[0][2]).toMatchObject({ scope: WHOLE_FARM, recording: REC });
        await waitFor(() => expect(ctx.setDraftLog).toHaveBeenCalledWith(null));
    });

    it('not kept in आवाज नोंदी (the phone could not write it): no "kept" line, it can still be saved', () => {
        make(false);
        expect(screen.queryByTestId('check-kept')).toBeNull();
        expect(screen.getByTestId('check-save-button')).toBeEnabled();
    });

    it('English mode: English only', () => {
        lang.value = 'en';
        make(true);
        expect(screen.getByTestId('check-title')).toHaveTextContent('Check and save');
        expect(screen.getByTestId('check-doubtful')).toHaveTextContent('Check it once before saving.');
        expect(screen.getByTestId('check-save-button')).toHaveTextContent('Save');
    });
});
