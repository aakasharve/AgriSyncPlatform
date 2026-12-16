// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L4, P3 approved as drawn, founder 16 Dec)
 *
 * The plot's water question shows the five kinds of source (विहीर, बोअरवेल, कालवा, शेततळं, टँकर) as tick boxes when the farm has none saved, and a
 * small "+ नवीन स्रोत" with the same five when it has some. Each ticked kind becomes a real farm source (the farm-setup source save, no motor) queued
 * right before the plot's water, and the plot links to it by gravity (motorId null). "पाणी कसं देता?" stays one answer.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { DexieFarmSetupRepository } from '../../../../infrastructure/storage/DexieFarmSetupRepository';
import { farmSetupFromDto } from '../../../../infrastructure/storage/farmSetupRow';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { validatePayload } from '../../../../infrastructure/sync/PayloadValidator';
import { FARM_A, PLOT_A, SOURCE_A, fullFarmDto } from '../../../../infrastructure/storage/__tests__/farmSetupFixtures';
import { setPlotWater } from '../farmSetupCommands';
import { getLocalFarmSetup } from '../farmSetupLocal';
import { PlotWaterQuestion, type PlotWaterAnswer } from '../PlotWaterQuestion';
import type { FarmSetupWaterSource } from '../../../../domain/types/farmSetup.types';

const queue = async () => (await getDatabase().mutationQueue.toArray()).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
const byId = (id: string) => screen.getByTestId(id);
let answer: PlotWaterAnswer = { method: null, links: [] };

function Harness({ sources, language = 'mr' }: { sources: readonly FarmSetupWaterSource[]; language?: string }) {
    const [value, setValue] = useState<PlotWaterAnswer>({ method: null, links: [] });
    answer = value;
    return <PlotWaterQuestion sources={sources} value={value} onChange={setValue} language={language} />;
}

describe('PlotWaterQuestion: tick the kinds of source (P3)', () => {
    afterEach(cleanup);

    it('a farm with no source shows the five kinds as tick boxes, none ticked, and the one method answer under them', () => {
        render(<Harness sources={[]} />);
        expect(byId('plot-water-question')).toHaveTextContent('या प्लॉटला पाणी कुठून येतं?');
        expect(byId('plot-water-question')).toHaveTextContent('एक किंवा जास्त निवडा');
        const names: Record<string, string> = { well: 'विहीर', borewell: 'बोअरवेल', canal: 'कालवा', farm_pond: 'शेततळं', tanker: 'टँकर' };
        for (const [kind, name] of Object.entries(names)) {
            expect(byId(`plot-water-kind-${kind}`)).toHaveTextContent(name);
            expect(byId(`plot-water-kind-${kind}`)).toHaveAttribute('aria-pressed', 'false');
        }
        expect(screen.queryByTestId('plot-water-no-source')).toBeNull();
        expect(byId('plot-water-question')).toHaveTextContent('पाणी कसं देता?');
    });

    it('ticking kinds adds a source each to the answer, linked without a motor; unticking takes it back', () => {
        render(<Harness sources={[]} />);
        fireEvent.click(byId('plot-water-kind-well'));
        fireEvent.click(byId('plot-water-kind-canal'));
        expect(byId('plot-water-kind-well')).toHaveAttribute('aria-pressed', 'true');
        expect(answer.newSources?.map(s => [s.sourceType, s.name])).toEqual([['well', 'विहीर'], ['canal', 'कालवा']]);
        expect(answer.links).toEqual(answer.newSources!.map(s => ({ waterSourceId: s.waterSourceId, motorId: null })));
        fireEvent.click(byId('plot-water-kind-well'));
        expect(answer.newSources?.map(s => s.sourceType)).toEqual(['canal']);
        expect(answer.links).toHaveLength(1);
    });

    it('"पाण्याची सोय नाही" clears the ticks (the server refuses none with links) and switches them off', () => {
        render(<Harness sources={[]} />);
        fireEvent.click(byId('plot-water-kind-well'));
        fireEvent.click(byId('plot-water-method-none'));
        expect(answer.links).toEqual([]);
        expect(answer.newSources ?? []).toEqual([]);
        expect(byId('plot-water-kind-well')).toBeDisabled();
    });

    it('a farm with sources keeps its list and offers a small "+ नवीन स्रोत" with the same five kinds', async () => {
        await resetDatabase();
        await new DexieFarmSetupRepository(getDatabase()).replaceFarms([farmSetupFromDto(fullFarmDto(), 'now')!.set]);
        const source = (await getLocalFarmSetup(getDatabase(), FARM_A)).waterSources.map(s => s.item);
        render(<Harness sources={source} />);
        expect(screen.queryByTestId('plot-water-kind-well')).toBeNull();
        expect(byId(`plot-water-link-${SOURCE_A}-${source[0].motors[0].id}`)).toBeInTheDocument();
        fireEvent.click(byId('plot-water-new-source'));
        expect(byId('plot-water-new-source')).toHaveTextContent('नवीन स्रोत');
        fireEvent.click(byId('plot-water-kind-tanker'));
        expect(answer.newSources?.map(s => s.name)).toEqual(['टँकर']);
    });

    it('a second kind of the same name on a farm that already has it gets a number, never a clash', () => {
        const existing = [{ id: SOURCE_A, name: 'विहीर', sourceType: 'well', isAvailable: true, notes: null, motors: [] }] as unknown as FarmSetupWaterSource[];
        render(<Harness sources={existing} />);
        fireEvent.click(byId('plot-water-new-source'));
        fireEvent.click(byId('plot-water-kind-well'));
        expect(answer.newSources?.map(s => s.name)).toEqual(['विहीर २']);
    });

    it('English twin names the kinds in English', () => {
        render(<Harness sources={[]} language="en" />);
        expect(byId('plot-water-kind-farm_pond')).toHaveTextContent('Farm pond');
        fireEvent.click(byId('plot-water-kind-borewell'));
        expect(answer.newSources?.[0].name).toBe('Borewell');
    });
});

describe('setPlotWater with ticked new sources (P3)', () => {
    beforeEach(async () => {
        await resetDatabase();
        const db = getDatabase();
        await Promise.all([db.mutationQueue.clear(), db.farmWaterSources.clear(), db.plotWater.clear()]);
        await new DexieFarmSetupRepository(db).replaceFarms([farmSetupFromDto(fullFarmDto(), 'now')!.set]);
    });

    it('queues each new source (no motor) BEFORE the plot\'s water, and the plot links to it with no motor', async () => {
        const well = 'd9aa0000-0000-4000-8000-0000000000e1';
        const canal = 'd9aa0000-0000-4000-8000-0000000000e2';
        await setPlotWater({
            farmId: FARM_A, plotId: PLOT_A, method: 'drip',
            links: [{ waterSourceId: well, motorId: null }, { waterSourceId: canal, motorId: null }],
            newSources: [{ waterSourceId: well, name: 'विहीर', sourceType: 'well' }, { waterSourceId: canal, name: 'कालवा', sourceType: 'canal' }],
        });
        const rows = await queue();
        expect(rows.map(r => r.mutationType)).toEqual([
            SyncMutationName.FarmsetupWaterSourceSave, SyncMutationName.FarmsetupWaterSourceSave, SyncMutationName.FarmsetupPlotWaterSet,
        ]);
        expect(rows[0].payload).toEqual({ farmId: FARM_A, waterSourceId: well, baseRevision: 0, name: 'विहीर', sourceType: 'well', isAvailable: true, motors: [] });
        expect(rows[2].payload).toEqual({ farmId: FARM_A, plotId: PLOT_A, baseRevision: 1, method: 'drip', links: [{ waterSourceId: well }, { waterSourceId: canal }] });
        for (const r of rows) expect(validatePayload(r.mutationType, r.payload).ok).toBe(true);
    });
});
