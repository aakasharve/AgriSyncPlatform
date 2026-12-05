// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half) + plr-d10-schedule-approved-spec-2026-11-23 and its approved
 * drawing ("A spoken plan becomes a job card that separates what was heard from what is missing") - the place, the person and how
 * many on the REAL plan form and the real task commands: a plot or a person is chosen only when exactly one fits; otherwise his
 * words stand beside the question and he chooses; a headcount appears only when it was sent; what is queued is what the card shows.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CropProfile, FarmerProfile } from '../../../types';
import type { PlannedWorkAssigneeDto } from '../../../infrastructure/api/plannedWorkDtos';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { setOfflineVoiceQueueGate } from '../../../infrastructure/ai/offlineVoiceQueue';
import { PlanForm, type PlanFormProps } from '../components/PlanForm';
import { PlanWorkPage } from '../components/PlanWorkPage';
import type { PlanSpeech, PlanSpeechResult } from '../data/planVoice';

vi.mock('../components/PlanMic', () => ({
    PlanMic: ({ onAudio }: { onAudio: (a: { blob: Blob; base64: string; mimeType: string }) => void }) => (
        <button type="button" data-testid="plan-mic" onClick={() => onAudio({ blob: new Blob(['x']), base64: 'eA==', mimeType: 'audio/webm' })}>mic</button>
    ),
}));

const FARM = '55555555-5555-4555-8555-555555555551';
const ME = '22222222-2222-4222-8222-222222222222';
const SHANKAR = '11111111-1111-4111-8111-111111111112';
const RAMESH_J = '11111111-1111-4111-8111-111111111113';
const RAMESH_B = '11111111-1111-4111-8111-111111111114';
const TODAY = new Date(2026, 11, 5);
const G1 = '44444444-4444-4444-8444-444444444441';
const G2 = '44444444-4444-4444-8444-444444444442';
const GP1 = '44444444-4444-4444-8444-444444444443';
const CP1 = '44444444-4444-4444-8444-444444444444';
const crop = (id: string, name: string, iconName: string, plots: Array<[string, string]>) =>
    ({ id, name, iconName, color: 'emerald', plots: plots.map(([pid, pname]) => ({ id: pid, name: pname })) }) as unknown as CropProfile;
const CROPS = [crop('grape', 'द्राक्ष', 'Grape', [[G1, 'G1'], [G2, 'G2'], [GP1, 'प्लॉट 1']]), crop('cane', 'ऊस', 'Sugarcane', [[CP1, 'प्लॉट 1']])];
const PROFILE = { operators: [], activeOperatorId: '', motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile;
const person = (userId: string, displayName: string, role: string): PlannedWorkAssigneeDto => ({ userId, displayName, role, plotScope: 'AllPlots', plotIds: [] });
const TEAM = [person(SHANKAR, 'शंकर पाटील', 'Mukadam'), person(RAMESH_J, 'रमेश जाधव', 'Worker'), person(RAMESH_B, 'रमेश भोसले', 'Worker')];

const speech = (over: Partial<PlanSpeech> = {}): PlanSpeechResult => {
    const words = over.words ?? 'उद्या G2 मध्ये ठिबकची लाइन दुरुस्त करायची';
    return { ok: true, speech: { transcript: words || 'ठिबकची लाइन दुरुस्ती', title: 'ठिबकची लाइन दुरुस्ती', dueHint: 'उद्या', ...over, words } };
};
const heard = (values: NonNullable<PlanSpeech['heard']>, over: Partial<PlanSpeech> = {}) => speech({ heard: values, ...over });
const says = (...answers: PlanSpeechResult[]) => {
    const fn = vi.fn<NonNullable<PlanFormProps['understand']>>();
    answers.forEach(a => fn.mockResolvedValueOnce(a));
    return fn;
};

const setup = (over: Partial<PlanFormProps> = {}) => render(
    <PlanForm farmId={FARM} userId={ME} language="mr" crops={CROPS} farmerProfile={PROFILE} mayAssign assignees={TEAM} today={TODAY} onSaved={vi.fn()} {...over} />,
);
let spokenTimes = 0;
const speak = async (understand: ReturnType<typeof says>) => {
    spokenTimes = understand.mock.calls.length + 1;
    fireEvent.click(screen.getByTestId('plan-mic'));
    await waitFor(() => expect(understand).toHaveBeenCalledTimes(spokenTimes));
    await waitFor(() => expect(screen.queryByTestId('plan-voice-working')).toBeNull());
};
const row = (name: 'where' | 'when' | 'who' | 'count') => screen.getByTestId(`plan-row-${name}`);
const mark = (name: 'where' | 'when' | 'who' | 'count') => screen.queryByTestId(`plan-mark-${name}`)?.textContent ?? null;
const pressed = (testId: string) => screen.queryByTestId(testId)?.getAttribute('aria-pressed') ?? null;
const submit = () => screen.getByTestId('plan-submit') as HTMLButtonElement;
const count = () => screen.getByTestId('plan-headcount') as HTMLInputElement;
const sent = async () => {
    await waitFor(async () => expect(await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.PlannedworkCreate).count()).toBe(1));
    return (await getDatabase().mutationQueue.toArray()).find(r => r.mutationType === SyncMutationName.PlannedworkCreate)!.payload as Record<string, unknown>;
};
const save = async () => { expect(submit()).toBeEnabled(); fireEvent.click(submit()); return sent(); };

beforeEach(async () => {
    await resetDatabase();
    await Promise.all([getDatabase().mutationQueue.clear(), getDatabase().appMeta.clear(), getDatabase().plannedWork.clear()]);
    SessionStore.setCurrentFarmId(FARM);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); setOfflineVoiceQueueGate(() => true); });

describe('where: the place words', () => {
    it('one plot fits: it is chosen, the row is "ऐकलं", his words stand beside it, and that plot is what is saved', async () => {
        const understand = says(heard({ placeWords: 'G2 मध्ये' }));
        setup({ understand });
        await speak(understand);
        expect(pressed(`flow-plot-${G2}`)).toBe('true');
        expect(pressed(`flow-plot-${G1}`)).toBe('false');
        expect(mark('where')).toBe('ऐकलं');
        expect(screen.getByTestId('plan-said-where').textContent).toBe('तुम्ही म्हणालात: “G2 मध्ये”');
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        expect(await save()).toMatchObject({ scope: 'Plot', plotIds: [G2] });
    });

    it('two plots carry the name: none is chosen, his words are shown, he chooses, and the row then reads "बदला"', async () => {
        const understand = says(heard({ placeWords: 'प्लॉट १' }));
        setup({ understand });
        await speak(understand);
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        expect(mark('where')).toBe('सांगा');
        expect(screen.getByTestId('plan-said-where').textContent).toBe('तुम्ही म्हणालात: “प्लॉट १” · कोणता प्लॉट ते निवडा');
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        expect(submit()).toBeDisabled();
        fireEvent.click(screen.getByTestId('flow-crop-cane'));
        expect(mark('where')).toBe('बदला');
        expect(screen.getByTestId('plan-said-where').textContent).toBe('तुम्ही म्हणालात: “प्लॉट १”');
        expect(await save()).toMatchObject({ plotIds: [CP1] });
    });

    it('words that name no plot ("विहिरीजवळ") are shown as heard; nothing is chosen', async () => {
        const understand = says(heard({ placeWords: 'विहिरीजवळ' }));
        setup({ understand });
        await speak(understand);
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        expect(within(row('where')).getByTestId('plan-said-where')).toHaveTextContent('विहिरीजवळ');
        expect(submit()).toBeDisabled();
    });

    it('no place heard: the drawing\'s "जागा सांगितली नाही" on a "सांगा" row; it goes once he chooses', async () => {
        const understand = says(speech());
        setup({ understand });
        await speak(understand);
        expect(screen.getByTestId('plan-where-not-said').textContent).toBe('जागा सांगितली नाही');
        expect(screen.queryByTestId('plan-said-where')).toBeNull();
        expect(mark('where')).toBe('सांगा');
        fireEvent.click(screen.getByTestId('flow-crop-cane'));
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
    });

    it('never called "not said": a place the server took off, a recording with no words, or one with no planned item to read', async () => {
        const noItem = 'G2 मध्ये काहीतरी करायचं';
        const understand = says(speech({ placeNotKept: true }), speech({ words: '' }), speech({ words: noItem, title: noItem, dueHint: null }));
        setup({ understand });
        await speak(understand);
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
        expect(mark('where')).toBe('सांगा');
        await speak(understand);
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
        await speak(understand);
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
    });

    it('a later recording whose words fit no one plot does not keep the plot an earlier one chose; his own tap is kept', async () => {
        const understand = says(heard({ placeWords: 'G2' }), heard({ placeWords: 'विहिरीजवळ' }), heard({ placeWords: 'विहिरीजवळ' }));
        setup({ understand });
        await speak(understand);
        await speak(understand);
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        expect(mark('where')).toBe('सांगा');
        fireEvent.click(screen.getByTestId('flow-crop-grape'));
        fireEvent.click(screen.getByTestId(`flow-plot-${G1}`));
        await speak(understand);
        expect(pressed(`flow-plot-${G1}`)).toBe('true');
        expect(mark('where')).toBe('बदला');
    });

    it('a recording in which nothing was heard takes the earlier words off the screen; what was filled stays', async () => {
        const understand = says(heard({ placeWords: 'विहिरीजवळ', assigneeWords: 'सुरेश' }), { ok: false, reason: 'nothingHeard' });
        setup({ understand });
        await speak(understand);
        await speak(understand);
        expect(screen.queryByTestId('plan-said-where')).toBeNull();
        expect(screen.queryByTestId('plan-said-who')).toBeNull();
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
    });
});

describe('who: the person words', () => {
    it('one person fits ("मुकादमाला"): he is chosen, "ऐकलं", and saved', async () => {
        const understand = says(heard({ placeWords: 'G2', assigneeWords: 'मुकादमाला' }));
        setup({ understand });
        await speak(understand);
        expect(pressed(`plan-assign-${SHANKAR}`)).toBe('true');
        expect(mark('who')).toBe('ऐकलं');
        expect(screen.getByTestId('plan-said-who').textContent).toBe('तुम्ही म्हणालात: “मुकादमाला”');
        expect(await save()).toMatchObject({ assigneeUserId: SHANKAR });
    });

    it('two people of that name: nobody is chosen, the words are shown, and his tap reads "बदला"', async () => {
        const understand = says(heard({ assigneeWords: 'रमेश' }));
        setup({ understand });
        await speak(understand);
        for (const id of [SHANKAR, RAMESH_J, RAMESH_B]) expect(pressed(`plan-assign-${id}`)).toBe('false');
        expect(mark('who')).toBe('सांगा');
        expect(screen.getByTestId('plan-said-who').textContent).toBe('तुम्ही म्हणालात: “रमेश” · कोणाला ते निवडा');
        fireEvent.click(screen.getByTestId(`plan-assign-${RAMESH_B}`));
        expect(mark('who')).toBe('बदला');
    });

    it('a seat that may not hand work to others is offered nobody, and the words are still shown', async () => {
        const understand = says(heard({ assigneeWords: 'मुकादमाला' }));
        setup({ understand, mayAssign: false });
        await speak(understand);
        expect(screen.queryByTestId(`plan-assign-${SHANKAR}`)).toBeNull();
        expect(pressed('plan-assign-self')).toBe('false');
        expect(screen.getByTestId('plan-said-who')).toHaveTextContent('मुकादमाला');
    });

    it('a later recording whose words fit nobody does not keep the person an earlier one chose', async () => {
        const understand = says(heard({ assigneeWords: 'मुकादमाला' }), heard({ assigneeWords: 'सुरेश' }));
        setup({ understand });
        await speak(understand);
        await speak(understand);
        expect(pressed(`plan-assign-${SHANKAR}`)).toBe('false');
        expect(mark('who')).toBe('सांगा');
    });
});

describe('how many: only the number that was sent', () => {
    it('"किती माणसं" appears with the number in Marathi digits and "ऐकलं", and is saved with the person', async () => {
        const understand = says(heard({ placeWords: 'G2', assigneeWords: 'रमेश जाधवला', headcount: 4 }));
        setup({ understand });
        await speak(understand);
        expect(within(row('count')).getByText('किती माणसं')).toBeInTheDocument();
        expect(count().value).toBe('४');
        expect(mark('count')).toBe('ऐकलं');
        expect(await save()).toMatchObject({ assigneeUserId: RAMESH_J, expectedHeadcount: 4 });
    });

    it('he may change it ("बदला"), typed in either script, or empty it; the changed number is what is saved', async () => {
        const understand = says(heard({ placeWords: 'G2', assigneeWords: 'मी', headcount: 4 }));
        setup({ understand });
        await speak(understand);
        fireEvent.change(count(), { target: { value: '' } });
        expect(mark('count')).toBeNull();
        fireEvent.change(count(), { target: { value: '६' } });
        expect(mark('count')).toBe('बदला');
        expect(await save()).toMatchObject({ assigneeUserId: ME, expectedHeadcount: 6 });
    });

    it('with a मुकादम there is ONE headcount box, and his "टीम" box is still there', async () => {
        const understand = says(heard({ assigneeWords: 'मुकादमाला', headcount: 2 }));
        setup({ understand });
        await speak(understand);
        expect(screen.getAllByTestId('plan-headcount')).toHaveLength(1);
        expect(screen.getByTestId('plan-crew')).toBeInTheDocument();
    });

    it('with "फक्त आठवण" the number cannot be kept: it says so, sends none, and the save is not refused', async () => {
        const understand = says(heard({ placeWords: 'G2', headcount: 3 }));
        setup({ understand });
        await speak(understand);
        fireEvent.click(screen.getByTestId('plan-assign-none'));
        expect(screen.getByTestId('plan-count-not-kept').textContent).toBe('फक्त आठवणीसोबत माणसांची संख्या जतन होत नाही.');
        const payload = await save();
        expect(payload).not.toHaveProperty('expectedHeadcount');
        expect(payload).not.toHaveProperty('assigneeUserId');
    });

    it('names are never counted: two names and no number sent means no headcount row and no headcount saved', async () => {
        const understand = says(heard({ placeWords: 'G2', assigneeWords: 'रमेश आणि सुरेश' }));
        setup({ understand });
        await speak(understand);
        expect(screen.queryByTestId('plan-row-count')).toBeNull();
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        expect(await save()).not.toHaveProperty('expectedHeadcount');
    });

    it('a later recording that names none of them takes back what the earlier one filled: nothing unheard rides along', async () => {
        const understand = says(heard({ placeWords: 'G2', assigneeWords: 'मी', headcount: 4 }), speech());
        setup({ understand });
        await speak(understand);
        await speak(understand);
        expect(screen.queryByTestId('plan-row-count')).toBeNull();
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        expect(pressed('plan-assign-self')).toBe('false');
        expect(screen.getByTestId('plan-where-not-said')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('flow-crop-cane'));
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        expect(await save()).not.toHaveProperty('expectedHeadcount');
    });

    it('what he typed or tapped himself stays through a later recording; a saved work starts clean', async () => {
        const understand = says(heard({ headcount: 5 }), speech());
        setup({ understand });
        await speak(understand);
        fireEvent.change(count(), { target: { value: '७' } });
        fireEvent.click(screen.getByTestId('flow-crop-cane'));
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        await speak(understand);
        expect(count().value).toBe('७');
        expect(mark('count')).toBe('बदला');
        expect(pressed('plan-assign-self')).toBe('true');
        expect(await save()).toMatchObject({ plotIds: [CP1], assigneeUserId: ME, expectedHeadcount: 7 });
        await waitFor(() => expect(screen.queryByTestId('plan-row-count')).toBeNull());
        expect(screen.queryByTestId('plan-where-not-said')).toBeNull();
    });
});

describe('English mode', () => {
    it('English words on the new lines, and no Marathi of the app\'s own', async () => {
        const understand = says(heard({ placeWords: 'near the well', headcount: 3 }, { words: 'repair the line near the well', title: 'Repair the line', dueHint: null }));
        setup({ language: 'en', understand, assignees: [] });
        await speak(understand);
        expect(screen.getByTestId('plan-said-where').textContent).toBe('You said: “near the well” · Choose which plot');
        expect(within(row('count')).getByText('How many people')).toBeInTheDocument();
        expect(count().value).toBe('3');
        fireEvent.click(screen.getByTestId('plan-assign-none'));
        expect(screen.getByTestId('plan-count-not-kept').textContent).toBe('The number of people is not saved with a reminder only.');
        expect(row('count').textContent).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('from the server\'s answer to the saved plan card, on the real page and the real parse', () => {
    it('place, person and headcount reach the farmer: chosen on the form, queued, and on the card', async () => {
        vi.spyOn(agriSyncClient.http, 'get').mockRejectedValue(new Error('no net in this test'));
        vi.spyOn(agriSyncClient.http, 'post').mockImplementation(async (url: string) => {
            if (url !== '/shramsafal/ai/voice-parse') throw new Error('no net in this test');
            const parsedLog = {
                cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], missingSegments: [],
                fullTranscript: 'उद्या G2 मध्ये ठिबकची लाइन दुरुस्त करायची, मुकादमाला सांगा, दोन माणसं लागतील',
                plannedTasks: [{ title: 'ठिबकची लाइन दुरुस्ती', dueHint: 'उद्या', category: 'maintenance', sourceText: 's', systemInterpretation: 'i', placeWords: 'G2 मध्ये', assigneeWords: 'मुकादमाला', headcount: 2 }],
            };
            return { data: { parsedLog, confidence: 0.9, fieldConfidences: {}, suggestedAction: 'AutoSave', modelUsed: 'm', promptVersion: 'legacy-2026-12-05', providerUsed: 'Gemini', fallbackUsed: false, latencyMs: 5, validationOutcome: 'Passed', sourceAiJobId: 'job-1' } };
        });
        render(<PlanWorkPage farmId={FARM} userId={ME} language="mr" crops={CROPS} farmerProfile={PROFILE} mayPlan mayAssign today={TODAY}
            onBack={vi.fn()} onOpenConflicts={vi.fn()} loadAssigneeList={async () => ({ assignees: TEAM, source: 'server', receivedAtUtc: null })} />);
        await screen.findByTestId(`plan-assign-${SHANKAR}`);
        fireEvent.click(screen.getByTestId('plan-mic'));
        await waitFor(() => expect(screen.getByTestId('plan-row-count')).toBeInTheDocument(), { timeout: 5000 });
        expect(pressed(`flow-plot-${G2}`)).toBe('true');
        expect(pressed(`plan-assign-${SHANKAR}`)).toBe('true');
        expect(count().value).toBe('२');
        const payload = await save();
        expect(payload).toMatchObject({ title: 'ठिबकची लाइन दुरुस्ती', plotIds: [G2], assigneeUserId: SHANKAR, expectedHeadcount: 2, plannedDate: '2026-12-06' });
        const card = await screen.findByTestId(`plan-${payload.plannedWorkId as string}`);
        expect(within(card).getByTestId('plan-card-where')).toHaveTextContent('G2');
        expect(within(card).getByTestId('plan-card-who')).toHaveTextContent('शंकर पाटील');
        expect(within(card).getByTestId('plan-card-crew')).toHaveTextContent('२ जण');
    });
});
