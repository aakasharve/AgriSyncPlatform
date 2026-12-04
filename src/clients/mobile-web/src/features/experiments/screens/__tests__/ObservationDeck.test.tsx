// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P7) - the observation deck: record -> Sathi reads -> at most ONE follow-up -> review (he chooses the
// outcome) -> "असं नोंदवा". Every outcome word saves; a photo-only observation saves one attachment linked to it; offline it is saved raw, unreviewed,
// with the pending line, and waits for Sathi.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
const capture = vi.hoisted(() => vi.fn());
vi.mock('../../../../application/use-cases/CaptureAttachment', () => ({ captureAttachment: capture }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { FisReadingType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { EXP, FARM, HASH, reading } from '../../data/__tests__/fisFixtures';
import { ObservationDeck, type ObservationDeckProps } from '../ObservationDeck';
import { freshDb, queued, seed } from './p7Harness';

const stampOf = { promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' };
const withFollow: FisReadingType = { ...reading, followUp: { question: 'नेहमीच्या भागाचं वजन किती?', why: 'C1', hint: '', chips: ['माहीत नाही'], criterionId: 'C1' } };

const typeWords = (text: string) => {
    fireEvent.click(screen.getAllByRole('button', { name: 'लिहून सांगा' }).at(-1)!);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' }));
};

const deck = async (api: ObservationDeckProps['api']) => {
    const e = await seed();
    const onDone = vi.fn();
    render(<ObservationDeck experiment={e} today="2026-11-30" onDone={onDone} onClose={vi.fn()} api={api} />);
    return { onDone };
};

afterEach(cleanup);
beforeEach(async () => { capture.mockReset(); await freshDb(); });

describe('ObservationDeck', () => {
    it('one follow-up only', async () => {
        const fisObservation = vi.fn().mockResolvedValue({ reading: withFollow, source: 'sathi', ...stampOf });
        await deck({ fisObservation });
        typeWords('प्रयोगाच्या भागात ३१२ ग्रॅम');
        await screen.findByTestId('obs-follow');
        typeWords('२९८ ग्रॅम');
        await screen.findByTestId('obs-review');
        expect(fisObservation).toHaveBeenCalledTimes(2);
        expect(fisObservation.mock.calls[1][0].followUpAnswer).toMatchObject({ text: '२९८ ग्रॅम', mode: 'typed' });
        expect(screen.getAllByTestId('obs-follow')).toHaveLength(1);
    });

    it.each([['same', 'फरक नाही'], ['down', 'कमी झालं'], ['maybe', 'अजून सांगता येत नाही']])('"%s" (%s) saves', async (key, word) => {
        await deck({ fisObservation: vi.fn().mockResolvedValue({ reading, source: 'sathi', ...stampOf }) });
        typeWords('आज ३१२ ग्रॅम');
        await screen.findByTestId('obs-review');
        expect(screen.getByTestId(`obs-outcome-${key}`)).toHaveTextContent(word);
        fireEvent.click(screen.getByTestId(`obs-outcome-${key}`));
        await act(async () => { fireEvent.click(screen.getByTestId('obs-save')); });
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentObservationAdd)).toHaveLength(1));
        const added = (await queued(SyncMutationName.ExperimentObservationAdd))[0].payload as Record<string, unknown>;
        expect(added).toMatchObject({ experimentId: EXP, outcome: key, said: 'आज ३१२ ग्रॅम', saidMode: 'typed', reviewed: true, readingPromptHash: HASH });
        expect(await screen.findByTestId('obs-saved')).toHaveTextContent('निरीक्षण नोंदलं');
    });

    it('photo-only saves one attachment', async () => {
        capture.mockResolvedValue({ id: 'att-1' });
        const fisObservation = vi.fn();
        await deck({ fisObservation });
        await act(async () => { fireEvent.click(screen.getByTestId('obs-photo-only')); });
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentObservationAdd)).toHaveLength(1));
        const added = (await queued(SyncMutationName.ExperimentObservationAdd))[0].payload as Record<string, unknown>;
        expect(added).toMatchObject({ saidMode: 'photoOnly', reviewed: false });
        expect(capture).toHaveBeenCalledTimes(1);
        expect(capture.mock.calls[0][0]).toMatchObject({ farmId: FARM, linkedEntityType: 'ExperimentObservation', linkedEntityId: added.observationId });
        expect(fisObservation).not.toHaveBeenCalled();
    });

    it('offline: saved raw and unreviewed with the pending line, waiting for Sathi', async () => {
        await deck({ fisObservation: vi.fn().mockRejectedValue(new Error('offline')) });
        typeWords('आज ३१२ ग्रॅम');
        expect(await screen.findByTestId('obs-saved')).toHaveTextContent('साथी नंतर समजून घेईल');
        const added = (await queued(SyncMutationName.ExperimentObservationAdd))[0].payload as Record<string, unknown>;
        expect(added).toMatchObject({ reviewed: false, reading: null, said: 'आज ३१२ ग्रॅम' });
        expect(await getDatabase().fisPendingAi.where('status').equals('waiting').count()).toBe(1);
    });
});
