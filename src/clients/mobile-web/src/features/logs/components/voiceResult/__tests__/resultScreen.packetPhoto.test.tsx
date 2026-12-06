// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 test app register G15 (founder 19 Nov; words P26) - "ask for the product packet photo every time", on the result screen.
 * The packet-photo capture already existed here (a product the library does not know offers "पॅकेटचा फोटो काढा"; a known one offers "फोटो");
 * what the farm's switch adds is the ASK: while the pull says the farm's switch is on, every product that can be answered about and has no
 * photo yet says so on its row, and its card - which keeps its ONE camera button, no second one - says "फोटो सक्तीचा नाही. फोटो नसला तरी नोंद जतन होते."
 *
 * What must hold (the REAL container over a real Dexie, the real stored scopes; only the camera, the roles and the audio are stood in for):
 *   - switch OFF / absent / on for ANOTHER farm: the screen is exactly what it was (no ask line, no never-compulsory line);
 *   - switch ON: both a known and an unknown product are asked; one with a photo kept is not asked again;
 *   - the card's existing camera button takes the photo through the existing attachment flow and records the same `photo` answer;
 *   - a known product's card has the same buttons with the switch ON as with it OFF (ONE camera button, not two);
 *   - it is only ever an offer: "पक्कं आहे" and "बदला" stay available and nothing waits for a photo.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { farmCtx, capture } = vi.hoisted(() => ({
    farmCtx: { current: null as null | { currentFarm: unknown } },
    capture: vi.fn(),
}));
vi.mock('../../../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined), start: vi.fn(), stop: vi.fn() },
}));
vi.mock('../../../../../app/providers/DataSourceProvider', () => ({
    useDataSource: () => ({ dataSource: { logs: {} }, auditPort: { append: vi.fn(async () => undefined) } }),
}));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => {
    const actual = await orig<typeof import('../../../../../core/domain/services/DateKeyService')>();
    return { ...actual, getDateKey: (t?: Date | string) => (t === undefined ? '2026-10-26' : actual.getDateKey(t)) };
});
vi.mock('../../../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => farmCtx.current }));
vi.mock('../../../../../application/use-cases/CaptureAttachment', () => ({ captureAttachment: (...a: unknown[]) => capture(...a) }));

import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { ACCESS_SCOPES_META_KEY } from '../../../../../infrastructure/storage/accessScopeStore';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { LogVerificationStatus, type DailyLog, type FarmerProfile } from '../../../../../types';
import type { FarmAccessScopeDto } from '../../../../../infrastructure/api/accessScopeDtos';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../VoiceResultContainer';
import { forgetPlayedReveals } from '../RingStage';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const FARM = 'f0f0f0f0-0000-4000-8000-0000000000f1';
const OTHER_FARM = 'f0f0f0f0-0000-4000-8000-0000000000f2';
const ATT = '9a9a9a9a-0000-4000-8000-0000000000a1';
const DATE = '2026-10-26';

const SPRAY = {
    id: 'ev-spray', method: 'Spray', sourceText: 'कॉन्फिडॉर आणि प्रेम गोल्ड फवारलं',
    mix: [
        { id: 'm-conf', productName: 'कॉन्फिडॉर', dose: 1, unit: 'ml' },
        { id: 'm-prem', productName: 'वाघोबा रसायन' },
    ],
};
const productLog = (over: Record<string, unknown> = {}): DailyLog => ({
    id: NOW, date: DATE, dayOutcome: 'WORK_RECORDED', fullTranscript: 'कॉन्फिडॉर आणि प्रेम गोल्ड फवारलं',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [SPRAY], machinery: [],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdAtISO: '2026-10-26T10:00:00.000Z', createdByOperatorId: ME, farmId: FARM },
    ...over,
}) as unknown as DailyLog;

const props = (over: Partial<VoiceResultContainerProps> = {}): VoiceResultContainerProps => {
    const history = over.history ?? [productLog()];
    return {
        result: { logIds: [history[0].id], clipId: 'clip-now', key: 'clip-now|T', unclear: [] },
        history,
        farmerProfile: { name: 'सुनील', activeOperatorId: ME, operators: [] } as unknown as FarmerProfile,
        operatorNameById: new Map(),
        farmId: FARM,
        farmRole: 'PrimaryOwner',
        placeLabel: 'द्राक्ष · प्लॉट १',
        syncQueuedById: new Map([[history[0].id, true]]),
        onEdit: vi.fn(),
        onBack: vi.fn(),
        onAddAnother: vi.fn(),
        ...over,
    };
};
const scope = (over: Partial<FarmAccessScopeDto> = {}): FarmAccessScopeDto => ({
    farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: true, seeAttendance: true, seeTests: true, seeCompliance: true,
    seeFarmOverview: true, ...over,
});
const putScopes = (scopes: FarmAccessScopeDto[]) =>
    getDatabase().appMeta.put({ key: ACCESS_SCOPES_META_KEY, value: { receivedAtUtc: '2026-12-06T04:00:00.000Z', scopes }, updatedAt: 'T' });
const assertRows = async () => (await getDatabase().mutationQueue.toArray()).filter(r => r.mutationType === SyncMutationName.AssertInputIdentity);
const openSpray = () => fireEvent.click(screen.getByTestId('vr-line-row-inputs:ev-spray'));
const tapRow = (id: string) => fireEvent.click(screen.getByTestId(`vr-prow-${id}`));
const mount = (p: VoiceResultContainerProps) => render(<VoiceResultContainer {...p} />);

beforeEach(async () => {
    vi.clearAllMocks();
    capture.mockReset();
    farmCtx.current = null;
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:clip'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); clearAuthSession(); vi.restoreAllMocks(); });

describe('G15 - the switch is OFF: the screen is what it was', () => {
    it.each([
        ['no scopes stored at all', null],
        ['the field absent (the server writes it only when on)', [scope()]],
        ['the field null', [scope({ askPacketPhoto: null })]],
        ['ON for another farm only', [scope({ farmId: OTHER_FARM, askPacketPhoto: true })]],
    ])('%s: no ask line on a row, no ask block on a card', async (_n, scopes) => {
        if (scopes) await putScopes(scopes);
        mount(props());
        openSpray();
        await act(async () => { await new Promise(r => setTimeout(r, 60)); });
        expect(screen.queryByTestId('vr-prow-ask-photo')).toBeNull();
        tapRow('m-conf');
        expect(screen.queryByTestId('vr-card-photo-never')).toBeNull();
        expect(document.body.textContent).not.toContain('फोटो सक्तीचा नाही');
    });
});

describe('G15 - the switch is ON: the packet photo is asked for, and only asked', () => {
    beforeEach(async () => { await putScopes([scope({ askPacketPhoto: true })]); });

    it('a known product and an unknown one are both asked on their rows', async () => {
        mount(props());
        openSpray();
        await waitFor(() => expect(within(screen.getByTestId('vr-prow-m-conf')).getByTestId('vr-prow-ask-photo')).toHaveTextContent('पॅकेटचा फोटो काढा'));
        expect(within(screen.getByTestId('vr-prow-m-prem')).getByTestId('vr-prow-ask-photo')).toHaveTextContent('पॅकेटचा फोटो काढा');
    });

    it('a KNOWN product\'s card keeps its ONE camera button (its own "फोटो") and says, beside it, that the photo is never compulsory', async () => {
        mount(props());
        openSpray();
        await waitFor(() => expect(screen.getAllByTestId('vr-prow-ask-photo').length).toBeGreaterThan(0));
        tapRow('m-conf');
        const sheet = screen.getByTestId('vr-product-sheet');
        // exactly one camera button: the card's own, not a second full-width one that does the same thing
        expect(within(sheet).getAllByTestId('vr-answer-photo')).toHaveLength(1);
        expect(within(sheet).queryByTestId('vr-card-photo')).toBeNull();
        expect(within(sheet).queryByTestId('vr-card-ask-photo')).toBeNull();
        const line = within(sheet).getByTestId('vr-card-photo-never');
        expect(line).toHaveTextContent('फोटो सक्तीचा नाही. फोटो नसला तरी नोंद जतन होते.');
        // ... and it sits right under the row of the card's हो / नाही / फोटो buttons
        expect(screen.getByTestId('vr-answer-photo').parentElement?.nextElementSibling).toBe(line);
        expect(screen.getByTestId('vr-answer-yes')).toBeInTheDocument();
        expect(screen.getByTestId('vr-answer-no')).toBeInTheDocument();
    });

    it('the known product\'s card has exactly the same buttons with the switch ON as with it OFF', async () => {
        const cardButtons = () => within(screen.getByTestId('vr-product-sheet')).getAllByRole('button').map(b => b.getAttribute('data-testid'));
        mount(props());
        openSpray();
        await waitFor(() => expect(screen.getAllByTestId('vr-prow-ask-photo').length).toBeGreaterThan(0));
        tapRow('m-conf');
        const on = cardButtons();
        cleanup();

        await getDatabase().appMeta.delete(ACCESS_SCOPES_META_KEY); // the switch is OFF again
        mount(props());
        openSpray();
        await act(async () => { await new Promise(r => setTimeout(r, 60)); });
        expect(screen.queryByTestId('vr-prow-ask-photo')).toBeNull();
        tapRow('m-conf');
        expect(on).toEqual(cardButtons());
        expect(on).toContain('vr-answer-photo');
        expect(on.filter(id => id === 'vr-answer-photo' || id === 'vr-card-photo')).toHaveLength(1);
    });

    it('an UNKNOWN product keeps its one camera button and gains the never-compulsory line', async () => {
        mount(props());
        openSpray();
        await waitFor(() => expect(screen.getAllByTestId('vr-prow-ask-photo').length).toBeGreaterThan(0));
        tapRow('m-prem');
        expect(screen.getAllByTestId('vr-card-photo')).toHaveLength(1);
        expect(screen.queryByTestId('vr-answer-photo')).toBeNull();
        expect(screen.getByTestId('vr-card-photo-never')).toHaveTextContent('फोटो सक्तीचा नाही. फोटो नसला तरी नोंद जतन होते.');
    });

    it('the card\'s own camera button takes the photo through the existing attachment flow and records the same photo answer', async () => {
        capture.mockResolvedValue({ id: ATT, status: 'pending' });
        mount(props());
        openSpray();
        await waitFor(() => expect(screen.getAllByTestId('vr-prow-ask-photo').length).toBeGreaterThan(0));
        tapRow('m-conf');
        await act(async () => { fireEvent.click(screen.getByTestId('vr-answer-photo')); });
        await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
        expect(capture).toHaveBeenCalledWith({ source: 'camera', farmId: FARM, linkedEntityId: NOW, linkedEntityType: 'DailyLog' });
        await waitFor(async () => expect(await assertRows()).toHaveLength(1));
        expect((await assertRows())[0].payload).toMatchObject({ dailyLogId: NOW, inputEventId: 'ev-spray', mixIndex: 0, verdict: 'photo', attachmentId: ATT });
    });

    it('a product with a photo kept is not asked again', async () => {
        const withPhoto = productLog({ inputIdentities: [{ assertionId: 'as-1', inputEventId: 'ev-spray', mixIndex: 1, verdict: 'photo', attachmentId: ATT, catalogVersion: 'inputs-2', assertedByUserId: ME, assertedAtUtc: '2026-10-26T10:05:00.000Z', isCheck: false }] });
        mount(props({ history: [withPhoto] }));
        openSpray();
        await waitFor(() => expect(within(screen.getByTestId('vr-prow-m-conf')).getByTestId('vr-prow-ask-photo')).toBeInTheDocument());
        expect(within(screen.getByTestId('vr-prow-m-prem')).queryByTestId('vr-prow-ask-photo')).toBeNull();
        tapRow('m-prem');
        expect(screen.queryByTestId('vr-card-photo-never')).toBeNull();
        expect(screen.queryByTestId('vr-card-photo')).toBeNull();
    });

    it('nothing waits for a photo: the record can be confirmed and changed with none taken', async () => {
        mount(props());
        openSpray();
        await waitFor(() => expect(screen.getAllByTestId('vr-prow-ask-photo').length).toBeGreaterThan(0));
        expect(screen.getByTestId('vr-confirm')).toBeEnabled();
        expect(screen.getByTestId('vr-edit')).toBeEnabled();
        tapRow('m-conf');
        fireEvent.click(screen.getByTestId('vr-card-close')); // skipping it
        expect(screen.queryByTestId('vr-product-sheet')).toBeNull();
        expect(capture).not.toHaveBeenCalled();
        expect(await assertRows()).toHaveLength(0);
        expect(screen.getByTestId('vr-confirm')).toBeEnabled();
    });

    it('a photo that could not be taken says so and the card stays; closing it still works', async () => {
        capture.mockRejectedValue(new Error('camera refused'));
        mount(props());
        openSpray();
        await waitFor(() => expect(screen.getAllByTestId('vr-prow-ask-photo').length).toBeGreaterThan(0));
        tapRow('m-conf');
        await act(async () => { fireEvent.click(screen.getByTestId('vr-answer-photo')); });
        await waitFor(() => expect(screen.getByTestId('vr-card-failed')).toHaveTextContent('फोटो ठेवता आला नाही — पुन्हा दाबा'));
        expect(await assertRows()).toHaveLength(0);
        fireEvent.click(screen.getByTestId('vr-card-close'));
        expect(screen.queryByTestId('vr-product-sheet')).toBeNull();
    });
});
