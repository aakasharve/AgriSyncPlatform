// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half) - on the REAL plan form and selector: the plot speech put there
 * stays speech's whatever he taps beside it, so a later recording takes back only that one; "संपूर्ण शेत" said plainly chooses the
 * selector's own whole-farm card, and never for a seat the selector does not offer it to (F03).
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CropProfile, FarmerProfile } from '../../../types';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { PlanForm, type PlanFormProps } from '../components/PlanForm';
import type { PlanSpeech, PlanSpeechResult } from '../data/planVoice';

const seat = vi.hoisted(() => ({ stored: null as unknown, ctx: null as unknown }));
vi.mock('../../../core/session/storedFarmScope', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../core/session/storedFarmScope')>()),
    useStoredAccessScopes: () => seat.stored,
}));
vi.mock('../../../core/session/FarmContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => seat.ctx,
}));
vi.mock('../components/PlanMic', () => ({
    PlanMic: ({ onAudio }: { onAudio: (a: { blob: Blob; base64: string; mimeType: string }) => void }) => (
        <button type="button" data-testid="plan-mic" onClick={() => onAudio({ blob: new Blob(['x']), base64: 'eA==', mimeType: 'audio/webm' })}>mic</button>
    ),
}));

const FARM = '55555555-5555-4555-8555-555555555551';
const ME = '22222222-2222-4222-8222-222222222222';
const G1 = '44444444-4444-4444-8444-444444444441';
const G2 = '44444444-4444-4444-8444-444444444442';
const G3 = '44444444-4444-4444-8444-444444444443';
const CROPS = [{ id: 'grape', name: 'द्राक्ष', iconName: 'Grape', color: 'emerald', plots: [{ id: G1, name: 'G1' }, { id: G2, name: 'G2' }, { id: G3, name: 'G3' }] }] as unknown as CropProfile[];
const PROFILE = { operators: [], activeOperatorId: '' } as unknown as FarmerProfile;

const speech = (placeWords?: string): PlanSpeechResult => {
    const base: PlanSpeech = { transcript: 'उद्या पाणी द्यायचं', words: 'उद्या पाणी द्यायचं', title: 'पाणी देणे', dueHint: 'उद्या' };
    return { ok: true, speech: placeWords ? { ...base, heard: { placeWords } } : base };
};
/** The form with a mic that answers with each recording in turn. */
const form = (...recordings: PlanSpeechResult[]) => {
    const understand = vi.fn<NonNullable<PlanFormProps['understand']>>();
    recordings.forEach(r => understand.mockResolvedValueOnce(r));
    render(<PlanForm farmId={FARM} userId={ME} language="mr" crops={CROPS} farmerProfile={PROFILE} mayAssign={false} assignees={[]} today={new Date(2026, 11, 5)} onSaved={vi.fn()} understand={understand} />);
    let times = 0;
    return async () => {
        times += 1;
        fireEvent.click(screen.getByTestId('plan-mic'));
        await waitFor(() => expect(understand).toHaveBeenCalledTimes(times));
        await waitFor(() => expect(screen.queryByTestId('plan-voice-working')).toBeNull());
    };
};
const tap = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const pressed = (plot: string) => screen.queryByTestId(`flow-plot-${plot}`)?.getAttribute('aria-pressed') ?? null;
const chosen = () => [G1, G2, G3].filter(id => pressed(id) === 'true');
const mark = () => screen.queryByTestId('plan-mark-where')?.textContent ?? null;
const save = async () => {
    tap('plan-assign-self');
    expect(screen.getByTestId('plan-submit')).toBeEnabled();
    tap('plan-submit');
    await waitFor(async () => expect(await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.PlannedworkCreate).count()).toBe(1));
    return (await getDatabase().mutationQueue.toArray()).find(r => r.mutationType === SyncMutationName.PlannedworkCreate)!.payload as Record<string, unknown>;
};

beforeEach(async () => {
    seat.stored = null; seat.ctx = null;
    await resetDatabase();
    await Promise.all([getDatabase().mutationQueue.clear(), getDatabase().appMeta.clear(), getDatabase().plannedWork.clear()]);
    SessionStore.setCurrentFarmId(FARM);
});
afterEach(cleanup);

describe('the place on the form, plot by plot', () => {
    it('tapping one more plot does not make the spoken one his: a later recording naming no place takes only the spoken one', async () => {
        const speak = form(speech('G2'), speech());
        await speak();
        tap(`flow-plot-${G1}`);
        expect(chosen()).toEqual([G1, G2]);
        expect(mark()).toBe('बदला');
        await speak();
        expect(chosen()).toEqual([G1]);
        expect(await save()).toMatchObject({ scope: 'Plot', plotIds: [G1] });
    });

    it('words that fit no plot take back only the spoken one too', async () => {
        const speak = form(speech('G2'), speech('विहिरीजवळ'));
        await speak();
        tap(`flow-plot-${G3}`);
        await speak();
        expect(chosen()).toEqual([G3]);
    });

    it('the spoken plot he takes off and puts back is his own', async () => {
        const speak = form(speech('G2'), speech());
        await speak();
        tap(`flow-plot-${G1}`);
        tap(`flow-plot-${G2}`);
        tap(`flow-plot-${G2}`);
        await speak();
        expect(chosen()).toEqual([G1, G2]);
    });

    it('a plot he tapped himself and then names stays through a later recording', async () => {
        const speak = form(speech('G1'), speech());
        tap('flow-crop-grape');
        tap(`flow-plot-${G1}`);
        await speak();
        expect(mark()).toBe('ऐकलं');
        await speak();
        expect(chosen()).toEqual([G1]);
    });

    it('he adds G1 beside the spoken G2 and then names G1: the spoken G2 goes, his G1 stays, also afterwards', async () => {
        const speak = form(speech('G2'), speech('G1'), speech());
        await speak();
        tap(`flow-plot-${G1}`);
        await speak();
        expect(chosen()).toEqual([G1]);
        expect(mark()).toBe('ऐकलं');
        await speak();
        expect(chosen()).toEqual([G1]);
    });
});

describe('"संपूर्ण शेत" said plainly', () => {
    it('chooses the whole farm, asks for no plot, and saves the whole farm', async () => {
        const speak = form(speech('संपूर्ण शेतात'));
        await speak();
        expect(mark()).toBe('ऐकलं');
        expect(screen.getByTestId('plan-said-where').textContent).toBe('तुम्ही म्हणालात: “संपूर्ण शेतात”');
        expect(screen.queryByTestId('plan-where-hint')).toBeNull();
        expect(screen.getByTestId('flow-step-plot')).toBeInTheDocument();
        const payload = await save();
        expect(payload).toMatchObject({ scope: 'Farm' });
        expect(payload).not.toHaveProperty('plotIds');
    });

    it('goes again with a later recording naming no place; the one he tapped himself stays', async () => {
        const speak = form(speech('सगळ्या शेतात'), speech(), speech());
        await speak();
        await speak();
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        tap('flow-crop-whole-farm');
        await speak();
        expect(screen.getByTestId('flow-step-plot')).toBeInTheDocument();
        expect(await save()).toMatchObject({ scope: 'Farm' });
    });

    it('a seat of chosen plots only is offered no whole farm, and speech gives it none: his words and the question', async () => {
        seat.stored = { receivedAtUtc: '2026-12-05T00:00:00Z', scopes: [{ farmId: FARM, plotScope: 'ChosenPlots' }] };
        seat.ctx = { currentFarmId: FARM, currentFarm: { farmId: FARM, plotScope: 'ChosenPlots' } };
        const speak = form(speech('संपूर्ण शेतात'));
        expect(screen.queryByTestId('flow-crop-whole-farm')).toBeNull();
        await speak();
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        expect(mark()).toBe('सांगा');
        expect(screen.getByTestId('plan-said-where').textContent).toBe('तुम्ही म्हणालात: “संपूर्ण शेतात” · कोणता प्लॉट ते निवडा');
    });
});
