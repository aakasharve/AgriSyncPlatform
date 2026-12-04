// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-approved-spec-2026-11-23 + its approved drawing (the spoken-plan job card: each row ऐकलं, सांगा or बदला) -
 * after he speaks, कुठे / कधी / कोणाला each say whether the words held it. A row is "ऐकलं" only for what the words really held.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CropProfile, FarmerProfile } from '../../../types';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { PlanForm, type PlanFormProps } from '../components/PlanForm';
import type { PlanSpeech, PlanSpeechResult } from '../data/planVoice';

vi.mock('../components/PlanMic', () => ({
    PlanMic: ({ onAudio }: { onAudio: (a: { blob: Blob; base64: string; mimeType: string }) => void }) => (
        <button type="button" data-testid="plan-mic" onClick={() => onAudio({ blob: new Blob(['x']), base64: 'eA==', mimeType: 'audio/webm' })}>mic</button>
    ),
}));

const FARM = '55555555-5555-4555-8555-555555555551';
const ME = '22222222-2222-4222-8222-222222222222';
const TODAY = new Date(2026, 10, 8);
const PLOT_ID = '44444444-4444-4444-8444-444444444443';
const CROPS = [{ id: 'grape', name: 'द्राक्ष', iconName: 'Grape', color: 'emerald', plots: [{ id: PLOT_ID, name: 'सोनाका' }] }] as unknown as CropProfile[];
const PROFILE = { operators: [], activeOperatorId: '' } as unknown as FarmerProfile;

const heard = (speech: Partial<PlanSpeech>): PlanSpeechResult => {
    const words = speech.words ?? 'उद्या युरिया टाकायचा';
    return { ok: true, speech: { transcript: words || 'युरिया टाकणे', title: 'युरिया टाकणे', dueHint: 'उद्या', ...speech, words } };
};

const setup = (over: Partial<PlanFormProps> = {}) => render(
    <PlanForm farmId={FARM} userId={ME} language="mr" crops={CROPS} farmerProfile={PROFILE} mayAssign assignees={[]} today={TODAY} onSaved={vi.fn()} {...over} />,
);
const speak = async () => {
    fireEvent.click(screen.getByTestId('plan-mic'));
    await waitFor(() => expect(screen.getByTestId('plan-row-when')).toHaveAttribute('data-mark'));
};
const mark = (row: 'where' | 'when' | 'who') => screen.getByTestId(`plan-mark-${row}`).textContent;
const rowOf = (row: 'where' | 'when' | 'who') => screen.getByTestId(`plan-row-${row}`);

beforeEach(async () => {
    await resetDatabase();
    await Promise.all([getDatabase().mutationQueue.clear(), getDatabase().appMeta.clear()]);
});
afterEach(cleanup);

describe('the spoken plan card marks each row', () => {
    it('nothing is marked before he speaks, or when the words could not be understood', async () => {
        const understand = vi.fn(async (): Promise<PlanSpeechResult> => ({ ok: false, reason: 'failed' }));
        setup({ understand });
        expect(screen.queryByTestId('plan-mark-when')).toBeNull();
        fireEvent.click(screen.getByTestId('plan-mic'));
        await waitFor(() => expect(screen.getByTestId('plan-voice-failed')).toBeInTheDocument());
        for (const row of ['where', 'when', 'who']) expect(screen.queryByTestId(`plan-mark-${row}`)).toBeNull();
    });

    it('the day he said is "ऐकलं"; the place and the person he must still say are "सांगा" on an amber row', async () => {
        setup({ understand: vi.fn(async () => heard({})) });
        await speak();
        expect(mark('when')).toBe('ऐकलं');
        expect(rowOf('when')).toHaveAttribute('data-mark', 'heard');
        expect(mark('where')).toBe('सांगा');
        expect(mark('who')).toBe('सांगा');
        expect(rowOf('where').className).toContain('border-[#FBBF24]');
        expect(rowOf('when').className).not.toContain('border-[#FBBF24]');
    });

    it('what he fills by hand reads "बदला", never "ऐकलं"; another day reads "बदला" and his own day reads "ऐकलं" again', async () => {
        setup({ understand: vi.fn(async () => heard({})) });
        await speak();
        fireEvent.click(screen.getByTestId('flow-crop-grape'));
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        expect(mark('where')).toBe('बदला');
        expect(mark('who')).toBe('बदला');
        fireEvent.click(screen.getByTestId('plan-when-today'));
        expect(mark('when')).toBe('बदला');
        fireEvent.click(screen.getByTestId('plan-when-tomorrow'));
        expect(mark('when')).toBe('ऐकलं');
    });

    it('a day the parse gave but his words do not hold is filled, and not called heard', async () => {
        setup({ understand: vi.fn(async () => heard({ words: 'युरिया टाकायचा' })) });
        await speak();
        expect(screen.getByTestId('plan-when-tomorrow')).toHaveAttribute('aria-pressed', 'true');
        expect(mark('when')).toBe('बदला');
    });

    it('with no words heard at all, nothing is quoted as said and nothing is "ऐकलं"', async () => {
        setup({ understand: vi.fn(async () => heard({ words: '' })) });
        await speak();
        expect(screen.queryByTestId('plan-heard')).toBeNull();
        expect(mark('when')).toBe('बदला');
        expect(screen.queryByText('ऐकलं')).toBeNull();
    });

    it('"next week" is never marked as the "this week" the form can hold', async () => {
        setup({ understand: vi.fn(async () => heard({ words: 'पुढच्या आठवड्यात छाटणी', dueHint: 'पुढच्या आठवड्यात' })) });
        await speak();
        expect(mark('when')).toBe('बदला');
    });

    it('no day said: the day asks "सांगा"', async () => {
        setup({ understand: vi.fn(async () => heard({ words: 'युरिया टाकायचा', dueHint: null })) });
        await speak();
        expect(mark('when')).toBe('सांगा');
        fireEvent.click(screen.getByTestId('plan-when-anytime'));
        expect(mark('when')).toBe('बदला');
    });

    it('a second recording that names no day takes "ऐकलं" away from the day the first one filled', async () => {
        const understand = vi.fn()
            .mockResolvedValueOnce(heard({}))
            .mockResolvedValueOnce(heard({ words: 'फवारणी करायची', title: 'फवारणी', dueHint: null }));
        setup({ understand });
        await speak();
        expect(mark('when')).toBe('ऐकलं');
        fireEvent.click(screen.getByTestId('plan-mic'));
        await waitFor(() => expect(screen.getByTestId('plan-heard')).toHaveTextContent('फवारणी करायची'));
        expect(mark('when')).toBe('बदला');
    });

    it('English mode: English words on the marks', async () => {
        setup({ language: 'en', understand: vi.fn(async () => heard({ words: 'urea tomorrow', dueHint: 'tomorrow' })) });
        await speak();
        expect(mark('when')).toBe('Heard');
        expect(mark('where')).toBe('Say it');
        fireEvent.click(screen.getByTestId('plan-assign-self'));
        expect(mark('who')).toBe('Change');
        expect(within(rowOf('who')).queryByText(/[ऀ-ॿ]/)).toBeNull();
    });
});
