// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test, test 4 T8 and N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the
 * owner allowed it", his OWN notes included).
 *
 * A worker's phone (a seat with no see-money right) and his OWN voice note that holds a labour wage (₹400 each) and a machine's rent (₹1000)
 * and its diesel (₹700, tied to the machine). Since R15 a machine's money sits in the machine line, so the old mask (खर्च only, and never his
 * own recording) let it through. Here, through the real readers:
 *   - आढावा: the whole page (the plot card's chips and "आजचा आढावा"'s note card) shows no ₹ and no amount, in either script;
 *   - the saved result screen's view model (`buildDayView` with the seat's money answer) holds none;
 *   - the plot day chips hold none;
 *   - the owner's phone, the same record: every amount is there, as said.
 * His spoken words are not touched here (a founder choice waits on them); the card folds them.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null, useFarmContext: () => ({ currentFarmId: 'farm-1' }) }));
vi.mock('../../../shared/hooks/useUiPref', async () => {
    const { useState } = await import('react');
    return { useUiPref: <T,>(_key: string, fallback: T) => { const [v, set] = useState<T>(fallback); return [v, set, true] as const; } };
});
vi.mock('../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn(), emitNextActionCreated: vi.fn() }));
vi.mock('../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: [], gaps: [], complete: true }) }));
vi.mock('../../logs/components/voiceResult/useClipPlayback', async importOriginal => ({
    ...(await importOriginal<typeof import('../../logs/components/voiceResult/useClipPlayback')>()),
    useLogClips: () => ({ clips: new Map(), ready: true }),
    useClipPlayback: () => ({ playingId: null, progress: 0, lengths: new Map(), heard: new Set(), toggle: vi.fn(), stop: vi.fn() }),
}));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));
vi.mock('../../../infrastructure/sync/PayloadValidator', () => ({ validatePayload: () => ({ ok: true }) }));

import ReflectPage from '../ReflectPage';
import type { DailyLog } from '../../../types';
import { buildDayView, type WhoDeps } from '../../logs/components/voiceResult/resultModel';
import { dayChipsOf } from '../overview/plotDayModel';
import { workDoneOf } from '../../../core/navigation/activityFeedEntries';
import { CROPS, log } from './reflectFixtures';

const OWNER = 'owner-1';
const WORKER = 'worker-1';

/** His own note: two people at ₹400 each, the tractor's rent ₹1000 and its diesel ₹700 (a line he tied to the machine). No amount in his words. */
const HIS_NOTE: DailyLog = log({
    id: 'mine', plotIds: ['g1'],
    meta: { createdAtISO: '2026-10-25T04:00:00.000Z', createdByOperatorId: WORKER, farmId: 'farm-1' },
    fullTranscript: 'दोन मजूर आले, ट्रॅक्टर लावला',
    labour: [{ id: 'lab', type: 'HIRED', count: 2, wagePerPerson: 400, sourceText: 'दोन मजूर आले' }],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'rented', hoursUsed: 2, rentalCost: 1000, sourceText: 'ट्रॅक्टर लावला' }],
    activityExpenses: [{ id: 'e1', reason: 'डिझेल', category: 'Fuel', totalAmount: 700, items: [], machineLineId: 'm1' }],
} as unknown as Partial<DailyLog> & { id: string });

const AMOUNTS = ['400', '४००', '1000', '1,000', '१०००', '१,०००', '700', '७००'];
const expectNoMoney = (text: string | null | undefined) => {
    expect(text ?? '').not.toContain('₹');
    for (const amount of AMOUNTS) expect(text ?? '').not.toContain(amount);
};

const renderAs = (who: 'worker' | 'owner') => render(
    <ReflectPage history={[HIS_NOTE]} crops={CROPS} tasks={[]} onUpdateTask={vi.fn()} onOpenLog={vi.fn()}
        sessionUserId={who === 'worker' ? WORKER : OWNER} farmRole={who === 'worker' ? 'Worker' : 'PrimaryOwner'}
        maySeeMoney={who === 'owner'}
        operators={[{ id: OWNER, name: 'मालक' }, { id: WORKER, name: 'गणेश' }] as React.ComponentProps<typeof ReflectPage>['operators']} />,
);

const deps = (hideMoney: boolean): WhoDeps => ({
    youIds: new Set([WORKER]), nameOf: () => undefined, ownName: 'गणेश', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true, hideMoney,
});

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 25, 10, 0, 0));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('a worker\'s phone, his OWN note: no money anywhere', () => {
    it('आढावा: the plot card and the आजचा आढावा note card show no ₹ and no amount; the work is still there', () => {
        renderAs('worker');
        expectNoMoney(screen.getByTestId('plot-card-grape:g1').textContent);
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        const lines = screen.getByTestId('rf-note-mine-lines');
        expectNoMoney(lines.textContent);
        expect(screen.getByTestId('rf-note-mine-line-machinery')).toHaveTextContent('ट्रॅक्टर');
        expect(screen.getByTestId('rf-note-mine-line-labour').textContent).toMatch(/(2|२) जण/);
        expectNoMoney(document.body.textContent);
    });

    it('the saved result screen\'s view model holds no amount for him', () => {
        const day = buildDayView([HIS_NOTE], [HIS_NOTE], deps(true));
        const shown = [...day.current, ...day.earlier].flatMap(r => r.entries).map(e => `${e.value ?? ''} ${e.quote ?? ''}`).join(' | ');
        expectNoMoney(shown);
        expect(shown).toContain('ट्रॅक्टर');
        expectNoMoney(Object.values(day.byPart).flat().map(e => `${e.value ?? ''} ${e.quote ?? ''}`).join(' | '));
    });

    it('the plot day chips hold no amount for him', () => {
        const chips = dayChipsOf([HIS_NOTE], 'mr', true);
        expectNoMoney(chips.map(c => c.text).join(' | '));
        expect(chips.find(c => c.kind === 'machinery')?.text).toContain('ट्रॅक्टर');
    });

    it('the feed card\'s headline (no caller today) shows no amount unless the seat may see money: fail closed', () => {
        const machineOnly = { ...HIS_NOTE, labour: [] } as DailyLog;
        expectNoMoney(workDoneOf(machineOnly, 'mr'));
        expect(workDoneOf(machineOnly, 'mr')).toContain('ट्रॅक्टर');
        expect(workDoneOf(machineOnly, 'mr', undefined, true)).toContain('₹1000');
    });
});

describe('the owner\'s phone, the same note: every amount as said', () => {
    it('आढावा\'s note card shows the wage and the machine\'s money', () => {
        renderAs('owner');
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        expect(screen.getByTestId('rf-note-mine-line-machinery')).toHaveTextContent('₹');
        expect(screen.getByTestId('rf-note-mine-lines').textContent).toMatch(/1000|१०००/);
        expect(screen.getByTestId('rf-note-mine-lines').textContent).toMatch(/400|४००/);
    });

    it('the view model and the chips keep them', () => {
        const day = buildDayView([HIS_NOTE], [HIS_NOTE], deps(false));
        const shown = day.current.flatMap(r => r.entries).map(e => e.value ?? '').join(' | ');
        expect(shown).toContain('₹१०००');
        expect(shown).toContain('₹४००');
        expect(dayChipsOf([HIS_NOTE], 'mr').find(c => c.kind === 'machinery')?.text).toContain('₹');
    });
});
