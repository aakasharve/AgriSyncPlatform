// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R15, founder PC test 16 Dec 2026 09:16 IST, job 1c22ea63)
 *
 * His words: "Tractor-चे भाडं ₹1000 गेले, चहापाण्याला ₹500 गेले". The screen showed खर्च "₹१००० +१" with BOTH sentences under it,
 * and the tractor again under यंत्र. His rule (16 Dec): the machine's money goes WITH the machine, खर्च becomes इतर खर्च and shows
 * the rest (चहापाणी ₹500), and no "+१": everything a part holds is written out in one line he can read.
 * Nothing is added up or changed (P4): each amount is shown once, as he said it, only under the part it paid for.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { LogFactory } from '../../../../../core/domain/LogFactory';
import type { Clock } from '../../../../../core/domain/services/Clock';
import { normalizeParsedLog } from '../../../../../infrastructure/ai/BackendAiClient.helpers';
import type { CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../../../types';
import { buildDayView, type WhoDeps } from '../../voiceResult/resultModel';
import { partNameIn } from '../../voiceResult/partNames';
import job from '../../voiceResult/__tests__/fixtures/job_1c22ea63.json';
import SavedPartsGrid from '../SavedPartsGrid';

const AT = '2026-12-16T03:46:43.000Z';
const clock: Clock = { now: () => new Date(AT), nowISO: () => AT, nowEpoch: () => Date.parse(AT) };
const profile = { activeOperatorId: 'owner', trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false }, operators: [] } as unknown as FarmerProfile;
const crops = [{
    id: 'crop-g', name: 'Grapes', iconName: 'grapes', color: 'purple', supportedTasks: [], workflow: [],
    plots: [{ id: 'plot-a', name: 'G1', baseline: { unit: 'Acre' } }],
}] as unknown as CropProfile[];
const scope: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-g'], mode: 'single', applyPolicy: 'broadcast' };
const deps: WhoDeps = { youIds: new Set(['owner']), nameOf: () => undefined, ownName: 'पुरुषोत्तम', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true };

const dayOfJob = () => {
    const logs = LogFactory.createFromVoiceResult(normalizeParsedLog(job.result), scope, crops, profile, undefined, undefined, clock);
    return buildDayView(logs, logs, deps);
};
const valueText = (part: string): string => screen.getByTestId(`vr2-part-value-${part}`).textContent ?? '';

afterEach(cleanup);

describe('R15 16 Dec: machine money with the machine, इतर खर्च for the rest, no "+N"', () => {
    it('यंत्र reads "ट्रॅक्टर · भाडे खर्च ₹१०००": the rent he said is shown with the tractor', () => {
        render(<SavedPartsGrid day={dayOfJob()} look="rows" />);
        expect(valueText('machinery')).toBe('ट्रॅक्टर · भाडे खर्च ₹१०००');
    });

    it('खर्च is now इतर खर्च and holds only चहापाणी ₹५००, never the tractor money', () => {
        render(<SavedPartsGrid day={dayOfJob()} look="rows" />);
        expect(partNameIn('expense', 'mr')).toBe('इतर खर्च');
        expect(screen.getByTestId('vr2-part-expense').textContent).toContain('इतर खर्च');
        expect(valueText('expense')).toBe('चहापाणी · ₹५००');
        expect(screen.getByTestId('vr2-part-said-expense').textContent).not.toContain('Tractor');
    });

    it('each amount is shown once across the parts (nothing counted twice, nothing summed)', () => {
        render(<SavedPartsGrid day={dayOfJob()} look="rows" />);
        const values = [...screen.getByTestId('vr2-parts').querySelectorAll('[data-testid^="vr2-part-value-"]')].map(v => v.textContent ?? '').join(' | ');
        expect(values.match(/₹१०००/g)).toHaveLength(1);
        expect(values.match(/₹५००/g)).toHaveLength(1);
        expect(values).not.toContain('१५००');
    });

    it('no "+१" anywhere: पीक काम writes both jobs in one line, comma between them', () => {
        render(<SavedPartsGrid day={dayOfJob()} look="rows" />);
        expect(valueText('crop')).toBe('माती लावणे, सऱ्या सोडणे');
        expect(screen.getByTestId('vr2-parts').textContent).not.toMatch(/\+[०-९0-9]/);
    });

    it('अडथळा says the motor once, even when the day holds it twice', () => {
        const day = dayOfJob();
        const one = { id: 'b1', logId: 'l', value: 'Motor खराब झाल्यामुळे पाणी देता आलं नाही', verified: true };
        render(<SavedPartsGrid day={{ ...day, blockersNow: [one, { ...one, id: 'b2' }] }} look="rows" />);
        expect(valueText('blockers')).toBe('Motor खराब झाल्यामुळे पाणी देता आलं नाही');
        expect(screen.getByTestId('vr2-part-blockers').textContent).not.toMatch(/\+[०-९0-9]/);
    });

    it('his stored note itself holds the motor stoppage once (every screen that lists a record\'s stoppages)', () => {
        expect(dayOfJob().blockersNow.map(b => b.value).filter(v => v?.includes('Motor'))).toEqual(['Motor खराब झाल्यामुळे पाणी देता आलं नाही']);
    });

    it('a machine\'s own rent and fuel fields are shown with the machine too, not under इतर खर्च', () => {
        const log = {
            id: 'L1', date: '2026-12-16', dayOutcome: 'WORK_RECORDED', fullTranscript: 'ट्रॅक्टर आणला भाडं 800 डिझेल 300',
            context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['p1'], selectedPlotNames: ['G1'] }] },
            cropActivities: [], irrigation: [], labour: [], inputs: [], activityExpenses: [],
            machinery: [{ id: 'm1', type: 'tractor', rentalCost: 800, fuelCost: 300, sourceText: 'ट्रॅक्टर आणला', provenanceVerified: true }],
            meta: { createdAtISO: AT, createdByOperatorId: 'owner' },
        } as unknown as DailyLog;
        const day = buildDayView([log], [log], deps);
        expect(day.byPart.expense).toHaveLength(0);
        render(<SavedPartsGrid day={day} look="rows" />);
        expect(valueText('machinery')).toBe('ट्रॅक्टर · भाडे खर्च ₹८०० · इंधन खर्च ₹३००');
        expect(screen.queryByTestId('vr2-part-expense')).toBeNull();
    });

    it('money with OTHER words than the machine line stays under इतर खर्च', () => {
        const log = {
            id: 'L2', date: '2026-12-16', dayOutcome: 'WORK_RECORDED', fullTranscript: 'ट्रॅक्टर आणला. चहापाण्याला 500 गेले',
            context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['p1'], selectedPlotNames: ['G1'] }] },
            cropActivities: [], irrigation: [], labour: [], inputs: [],
            activityExpenses: [{ id: 'e1', reason: 'चहापाणी', totalAmount: 500, sourceText: 'चहापाण्याला 500 गेले', provenanceVerified: true }],
            machinery: [{ id: 'm1', type: 'tractor', sourceText: 'ट्रॅक्टर आणला', provenanceVerified: true }],
            meta: { createdAtISO: AT, createdByOperatorId: 'owner' },
        } as unknown as DailyLog;
        render(<SavedPartsGrid day={buildDayView([log], [log], deps)} look="rows" />);
        expect(valueText('machinery')).toBe('ट्रॅक्टर');
        expect(valueText('expense')).toBe('चहापाणी · ₹५००');
    });
});
