// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B10 (founder round 2, card 2; the 25 Oct picture; merge-gate round 2 rulings 3 and 4) - "आजचा आढावा", ONE card per
 * voice note. Each card: the time, the length only when it is known, the ONE status wording, a title of up to two understood jobs
 * (then "+N"), the place, a name only when two or more people recorded that day, his words (or the rule line when they are
 * withheld; "लिहिलेलं" for a typed note; none for a form entry), the groups it has with how many lines each, and a ▶ beside his
 * words where this phone holds the clip. A tap opens what was understood under the card, one card at a time. A switch shows the
 * same day by the existing group names. Nothing is added up across cards (P4); one scroll body for the whole day.
 *
 * The sheet is rendered on real-shaped records (`dayRecordings`); the page-level checks render the whole आढावा page with only the
 * infrastructure edges mocked, as `ReflectPage.render.test.tsx` does.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: lang.value }),
}));
vi.mock('../../../core/session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: null }) }));
vi.mock('../../../shared/hooks/useUiPref', async () => {
    const { useState } = await import('react');
    return { useUiPref: <T,>(_key: string, fallback: T) => { const [v, set] = useState<T>(fallback); return [v, set, true] as const; } };
});
vi.mock('../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn(), emitNextActionCreated: vi.fn() }));
vi.mock('../../logs/components/FarmWideTodayPanel', () => ({ default: () => null }));
vi.mock('../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: [], gaps: [], complete: true }) }));
vi.mock('../day/useDayListen', () => ({
    useDayListen: () => ({ kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => null, toggle: () => undefined, stop: () => undefined, farmOf: () => null }),
}));
// B10b: the server's original voice, asked by the closed card's ▶ (a seam: what the server answers is set per test)
const fetchVoice = vi.hoisted(() => vi.fn());
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: fetchVoice }));
vi.mock('../../../infrastructure/sync/PayloadValidator', () => ({ validatePayload: () => ({ ok: true }) }));

import { originalVoiceCopy } from '../../logs/components/originalVoice/originalVoiceCopy';
import { LogVerificationStatus, type DailyLog } from '../../../types';
import { clearAuthSession, setAuthSession } from '../../../infrastructure/storage/AuthTokenStore';
import { ruleWithheldCopy } from '../../../i18n/ruleWithheldTranslations';
import { publishPlaybackSwitch, resetPlaybackSwitchForTests } from '../../logs/components/voiceResult/playbackSwitch';
import { PARTS, PART_LABEL_EN, namesWorthShowing, type WhoDeps } from '../../logs/components/voiceResult/resultModel';
import ReflectPage from '../ReflectPage';
import { ProductCheckAuthority } from '../day/CheckProducts';
import { anyLog, dayRecordings, type DayRecording } from '../day/dayRecordings';
import { DayFeedSheet } from '../day/DaySheets';
import type { ListenKind } from '../day/listenModel';
import type { DayListen } from '../day/useDayListen';
import { reflectCopy } from '../reflectCopy';
import { sharedTagText } from '../shared/sharedRecordWords';
import { CROPS, TODAY_KEY, log } from './reflectFixtures';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const SUNIL = 'b2b2b2b2-0000-4000-8000-000000000002';
const DEVANAGARI = /[ऀ-ॿ]/;

const at = (hhmm: string) => `${TODAY_KEY}T${hhmm}:00.000Z`;
const said = (id: string, hhmm: string, by: string, extra: Partial<DailyLog> = {}): DailyLog =>
    log({ id, meta: { createdAtISO: at(hhmm), createdByOperatorId: by, farmId: 'farm-1' }, ...extra });

const depsFor = (): WhoDeps => ({
    youIds: new Set([ME]),
    nameOf: id => (id === SUNIL ? (lang.value === 'en' ? 'Sunil' : 'सुनील') : undefined),
    ownName: lang.value === 'en' ? 'Prakash' : 'प्रकाश',
    unknownLabel: reflectCopy(lang.value).unknownPerson,
    language: lang.value,
});
const recsOf = (logs: DailyLog[]): DayRecording[] => dayRecordings(logs, TODAY_KEY, anyLog, depsFor(), CROPS);

/** A listen with no player behind it: `kind` decides what there is to hear. */
const listenWith = (kind: ListenKind, lengthOf: DayListen['lengthOf'] = () => null): DayListen => ({
    kindOf: rec => (rec.view.typed ? 'none' : kind),
    clipOf: rec => (kind === 'clip' ? { id: `clip-${rec.voiceLog.id}` } as never : undefined),
    playing: () => false,
    progress: 0,
    lengthOf,
    toggle: vi.fn(),
    stop: vi.fn(),
    farmOf: () => 'farm-1',
});

const sheet = (notes: DayRecording[], over: Partial<React.ComponentProps<typeof DayFeedSheet>> = {}) => (
    <DayFeedSheet notes={notes} isToday dayLabel="रविवार" listen={listenWith('none')} showWho={namesWorthShowing(notes.map(n => n.view.who))} onClose={vi.fn()} {...over} />
);
/** The cards on screen, in order. */
const cardIds = () => within(screen.getByTestId('rf-notes')).getAllByRole('article').map(a => a.getAttribute('data-testid'));
/** Every speaker chip inside one part of the screen. */
const chipsIn = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-you]')).map(c => c.textContent);

const labourOf = (id: string, count: number, wage?: number) => ({ labour: [{ id: `l-${id}`, type: 'HIRED', count, ...(wage ? { totalCost: wage } : {}) }] } as Partial<DailyLog>);

beforeEach(() => { lang.value = 'mr'; });
afterEach(() => { cleanup(); resetPlaybackSwitchForTests(); clearAuthSession(); vi.useRealTimers(); fetchVoice.mockReset(); });

/** A log whose place is named as the phone stores it: the crop's stored name and the plots as named on the farm. */
const placed = (id: string, hhmm: string, cropId: string, cropName: string, plots: Array<[string, string]>, extra: Partial<DailyLog> = {}): DailyLog => ({
    ...said(id, hhmm, ME, { fullTranscript: `${id} सांगितलं`, irrigation: [{ id: `w-${id}`, durationHours: 1 }], ...extra }),
    context: { selection: [{ cropId, cropName, selectedPlotIds: plots.map(p => p[0]), selectedPlotNames: plots.map(p => p[1]) }] },
} as DailyLog);

describe('R14 B10 - आजचा आढावा: one card per voice note', () => {
    describe('on the whole आढावा page', () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(new Date(2026, 9, 25, 10, 0, 0));
        });
        const renderPage = (history: DailyLog[]) => render(
            <ReflectPage history={history} crops={CROPS} tasks={[]} onUpdateTask={vi.fn()} onAddTask={vi.fn()} navigate={vi.fn()} onOpenLog={vi.fn()} onSpeak={vi.fn()}
                sessionUserId={ME} ownName="प्रकाश" farmRole="PrimaryOwner" operators={[{ id: SUNIL, name: 'सुनील' }] as React.ComponentProps<typeof ReflectPage>['operators']} />,
        );

        it('one card per voice note: a recording over two plots gives one card', () => {
            // ONE record over सोनाका and थॉम्पसन (D-205) ...
            const twoPlots = log({ id: 'two-plots', plotIds: ['g1', 'g2'], fullTranscript: 'दोन्ही प्लॉटला पाणी दिलं', irrigation: [{ id: 'w', durationHours: 2 }],
                meta: { createdAtISO: at('03:00'), createdByOperatorId: ME } } as Partial<DailyLog> & { id: string });
            // ... and ONE recording that became two logs (सोनाका, and ऊस १ of another crop): the same clock reading and speaker
            const splitG1 = log({ id: 'split-g1', plotIds: ['g1'], fullTranscript: 'सोनाकाला छाटणी, उसाला पाणी', cropActivities: [{ id: 'c', title: 'छाटणी' }],
                meta: { createdAtISO: at('05:00'), createdByOperatorId: ME } });
            const splitC1 = log({ id: 'split-c1', cropId: 'cane', plotIds: ['c1'], irrigation: [{ id: 'w2', durationHours: 1 }],
                meta: { createdAtISO: at('05:00'), createdByOperatorId: ME } });
            // a record of a crop no longer on the farm was on no block of the old screen: nothing new is shown
            const stray = log({ id: 'stray', cropId: 'gone', plotIds: ['x9'], cropActivities: [{ id: 's', title: 'छाटणी' }],
                meta: { createdAtISO: at('06:00'), createdByOperatorId: ME } });
            renderPage([twoPlots, splitG1, splitC1, stray]);
            fireEvent.click(screen.getByTestId('activity-feed-button'));
            expect(screen.queryAllByTestId(/^rf-feed-block-/)).toHaveLength(0);
            expect(cardIds()).toEqual(['rf-note-two-plots', 'rf-note-split-g1']);
            expect(screen.getByTestId('rf-note-two-plots-place')).toHaveTextContent('g1, g2');
            expect(screen.getByTestId('rf-note-two-plots-shared')).toHaveTextContent(sharedTagText(2, 'mr'));
            // the split recording names both of its places (one per crop, B10b), and its card shows the work of both logs
            expect(screen.getByTestId('rf-note-split-g1-place-0')).toHaveTextContent('g1');
            expect(screen.getByTestId('rf-note-split-g1-place-1')).toHaveTextContent('c1');
            expect(Array.from(screen.getByTestId('rf-note-split-g1-groups').children).map(c => c.getAttribute('data-testid')))
                .toEqual(['rf-note-split-g1-group-crop', 'rf-note-split-g1-group-irrigation']);
        });

        it('names follow the page\'s one rule: one speaker all day shows none, a second speaker brings them', () => {
            renderPage([said('g1-me', '03:40', ME, { fullTranscript: 'छाटणी केली' }), said('g1-me-2', '06:00', ME, { fullTranscript: 'पाणी दिलं' })]);
            fireEvent.click(screen.getByTestId('activity-feed-button'));
            fireEvent.click(screen.getByTestId('rf-note-g1-me-open'));
            expect(screen.getByTestId('rf-feed-rec-g1-me-state')).toBeInTheDocument();
            expect(chipsIn(screen.getByTestId('rf-feed'))).toEqual([]);
            cleanup();
            renderPage([said('g1-me', '03:40', ME, { fullTranscript: 'छाटणी केली' }), said('g1-sunil', '05:00', SUNIL, { fullTranscript: 'पाणी दिलं' })]);
            fireEvent.click(screen.getByTestId('activity-feed-button'));
            expect(screen.getByTestId('rf-note-g1-me-who')).toHaveTextContent('प्रकाश');
            expect(screen.getByTestId('rf-note-g1-sunil-who')).toHaveTextContent('सुनील');
        });
    });

    describe('the sheet', () => {
        it('a card shows time, length when known and none when not, headline, his words and group chips only for groups it has', () => {
            const a = said('a', '03:00', ME, {
                fullTranscript: 'आज दहा जण कामाला आले. त्यांनी छाटणी चालू केली.',
                cropActivities: [{ id: 'c1', title: 'छाटणी', notes: 'चालू' }], ...labourOf('a', 10),
            } as Partial<DailyLog>);
            const b = said('b', '05:00', ME, { fullTranscript: 'पाणी दिलं', irrigation: [{ id: 'w', durationHours: 2 }] });
            // three jobs understood: two titles, then the "+N" convention
            const c = said('c', '07:00', ME, {
                fullTranscript: 'छाटणी, फवारणी आणि खुरपणी केली',
                cropActivities: [{ id: 'k1', title: 'छाटणी' }, { id: 'k2', title: 'फवारणी' }, { id: 'k3', title: 'खुरपणी' }],
            });
            const notes = recsOf([a, b, c]);
            const known: Record<string, number | null> = { a: 5, b: null, c: null };
            render(sheet(notes, { listen: listenWith('clip', rec => known[rec.voiceLog.id] ?? null) }));
            expect(cardIds()).toEqual(['rf-note-a', 'rf-note-b', 'rf-note-c']);

            expect(screen.getByTestId('rf-note-a-time')).toHaveTextContent(notes[0].view.timeLabel);
            expect(screen.getByTestId('rf-note-a-length')).toHaveTextContent('0:05');
            expect(screen.queryByTestId('rf-note-b-length')).toBeNull(); // never a made-up length
            expect(screen.getByTestId('rf-note-a-state')).toHaveTextContent(reflectCopy('mr').notConfirmed);
            expect(screen.getByTestId('rf-note-a-title').textContent).toBe(notes[0].headline);
            expect(screen.getByTestId('rf-note-c-title').textContent).toBe('छाटणी · फवारणी +१');
            expect(screen.getByTestId('rf-note-a-words')).toHaveTextContent('आज दहा जण कामाला आले. त्यांनी छाटणी चालू केली.');
            expect(screen.getByTestId('rf-note-b-words')).toHaveTextContent('पाणी दिलं');

            const groups = (id: string) => within(screen.getByTestId(`rf-note-${id}-groups`)).getAllByTestId(/-group-/).map(g => g.textContent);
            expect(groups('a')).toEqual(['पीक काम १', 'मजूर १०']); // B10b: one labour row with a said count shows that count
            expect(groups('b')).toEqual(['पाणी १']);
            expect(groups('c')).toEqual(['पीक काम ३']);
            // ▶ beside his words (ruling 4), on every note whose clip this phone holds
            expect(within(screen.getByTestId('rf-note-a')).getByTestId('rf-note-a-play')).toBeInTheDocument();
        });

        it('a ▶ beside his words plays that note right there without opening it; none where this phone cannot play it', () => {
            const notes = recsOf([
                said('v', '03:00', ME, { fullTranscript: 'पाणी दिलं', irrigation: [{ id: 'w', durationHours: 2 }] }),
                said('t', '04:00', ME, { typedEntry: true, fullTranscript: 'दोन जण आले', ...labourOf('t', 2) } as Partial<DailyLog>),
            ]);
            const listen = listenWith('clip');
            render(sheet(notes, { listen }));
            fireEvent.click(screen.getByTestId('rf-note-v-play'));
            expect(listen.toggle).toHaveBeenCalledWith(notes[0]);
            expect(screen.getByTestId('rf-note-v-open')).toHaveAttribute('aria-expanded', 'false');
            expect(screen.queryByTestId('rf-note-t-play')).toBeNull(); // a typed note has nothing to hear
            cleanup();
            // he may not hear it at all (no clip here, and the server would not play it to him): no ▶ of either kind
            render(sheet(notes, { listen: listenWith('none') }));
            expect(screen.queryByTestId('rf-note-v-play')).toBeNull();
            expect(screen.queryAllByTestId(/^ov-mini-play-/)).toHaveLength(0);
            cleanup();
            // the playback switch is off: no ▶
            publishPlaybackSwitch(false);
            render(sheet(notes, { listen: listenWith('clip') }));
            expect(screen.queryByTestId('rf-note-v-play')).toBeNull();
        });

        it('B10b: the closed card offers ▶ wherever he can listen - the server\'s original voice when the clip is not on this phone', async () => {
            const notes = recsOf([
                said('v', '03:00', SUNIL, { fullTranscript: 'पाणी दिलं', irrigation: [{ id: 'w', durationHours: 2 }] }),
                said('t', '04:00', SUNIL, { typedEntry: true, fullTranscript: 'दोन जण आले', ...labourOf('t', 2) } as Partial<DailyLog>),
                said('f', '05:00', SUNIL, { irrigation: [{ id: 'wf', durationHours: 1 }], meta: { createdAtISO: at('05:00'), createdByOperatorId: SUNIL, farmId: 'farm-1', provenance: { source: 'manual' } } } as Partial<DailyLog>),
                said('m', '06:00', SUNIL, { fullTranscript: 'डिझेल 800 दिले', wordsWithheldForMoney: true, ...labourOf('m', 3) } as Partial<DailyLog>),
            ]);
            render(sheet(notes, { listen: listenWith('server') }));
            // only the spoken note he may hear has one; a typed note, a form entry and withheld words have none
            expect(screen.queryAllByTestId(/^ov-mini-play-/).map(b => b.getAttribute('data-testid'))).toEqual(['ov-mini-play-v']);
            expect(within(screen.getByTestId('rf-note-v')).getByTestId('ov-mini-play-v')).toBeInTheDocument();
            expect(screen.queryByTestId('rf-note-v-play')).toBeNull(); // not the on-phone clip's ▶

            // a tap asks the server and does not open the card; what it answered is said on the card
            fetchVoice.mockResolvedValue({ kind: 'pending' });
            await act(async () => { fireEvent.click(screen.getByTestId('ov-mini-play-v')); });
            expect(fetchVoice).toHaveBeenCalledWith('v', 'farm-1');
            expect(screen.getByTestId('rf-note-v-open')).toHaveAttribute('aria-expanded', 'false');
            expect(within(screen.getByTestId('rf-note-v')).getByTestId('ov-mini-pending-v')).toHaveTextContent(originalVoiceCopy('mr').pending);
            expect(screen.getByTestId('ov-mini-play-v')).toBeInTheDocument(); // it stays for a retry
            fetchVoice.mockResolvedValue({ kind: 'unavailable' });
            await act(async () => { fireEvent.click(screen.getByTestId('ov-mini-play-v')); });
            expect(within(screen.getByTestId('rf-note-v')).getByTestId('ov-mini-unavailable-v')).toHaveTextContent(originalVoiceCopy('mr').unavailable);
            expect(screen.queryByTestId('ov-mini-play-v')).toBeNull(); // nothing he may play: never a dead ▶
            cleanup();

            // opened, the card has the full "मूळ आवाज ऐका" under it and no second player beside his words
            render(sheet(notes, { listen: listenWith('server') }));
            fireEvent.click(screen.getByTestId('rf-note-v-open'));
            expect(screen.queryByTestId('ov-mini-play-v')).toBeNull();
            expect(within(screen.getByTestId('rf-note-v')).getByTestId('ov-play-v')).toBeInTheDocument();
        });

        it('B10b: the place reads crop · plot in his language; a whole-farm note reads संपूर्ण शेत; a crop with no plot reads its name', () => {
            const notes = recsOf([
                placed('one', '03:00', 'grape', 'Grapes', [['g1', 'सोनाका']]),
                placed('two', '04:00', 'grape', 'Grapes', [['g1', 'सोनाका'], ['g2', 'थॉम्पसन']]),
                placed('farm', '05:00', 'FARM_GLOBAL', 'FARM_GLOBAL', []),
                placed('crop', '06:00', 'cane', 'Sugarcane', []),
            ]);
            render(sheet(notes));
            expect(screen.getByTestId('rf-note-one-place').textContent).toBe('द्राक्ष · सोनाका');
            expect(screen.getByTestId('rf-note-two-place').textContent).toBe('द्राक्ष · सोनाका, थॉम्पसन');
            expect(screen.getByTestId('rf-note-farm-place').textContent).toBe(reflectCopy('mr').wholeFarm);
            expect(screen.getByTestId('rf-note-crop-place').textContent).toBe('ऊस');
            cleanup();

            // one recording over two crops: each crop with its own plots, never run together
            const g = placed('split-g', '07:00', 'grape', 'Grapes', [['g1', 'सोनाका']], { fullTranscript: 'सोनाकाला आणि उसाला पाणी' });
            const c = { ...placed('split-c', '07:00', 'cane', 'Sugarcane', [['c1', 'ऊस १']]), fullTranscript: undefined } as DailyLog;
            render(sheet(recsOf([g, c])));
            expect(screen.getByTestId('rf-note-split-g-place-0').textContent).toBe('द्राक्ष · सोनाका');
            expect(screen.getByTestId('rf-note-split-g-place-1').textContent).toBe('ऊस · ऊस १');
            cleanup();

            // English mode: the crop's English name (the plot keeps the name he gave it)
            lang.value = 'en';
            render(sheet(recsOf([placed('one', '03:00', 'grape', 'Grapes', [['g1', 'Sonaka']]), placed('farm', '05:00', 'FARM_GLOBAL', 'FARM_GLOBAL', [])]), { dayLabel: 'Sunday' }));
            expect(screen.getByTestId('rf-note-one-place').textContent).toBe('Grapes · Sonaka');
            expect(screen.getByTestId('rf-note-farm-place').textContent).toBe(reflectCopy('en').wholeFarm);
        });

        it('B10b (P4): मजूर shows a number only for ONE labour row with a count he said; otherwise the name alone, never a sum', () => {
            const notes = recsOf([
                said('one', '03:00', ME, { fullTranscript: 'दहा जण आले', ...labourOf('one', 10) } as Partial<DailyLog>),
                // A1's total row: one row, his total 15, with its parts on it
                said('total', '04:00', ME, { fullTranscript: '15 जण होते. 5 जण खुरपणीला, 10 जण फवारणीला.',
                    labour: [{ id: 'l-total', type: 'HIRED', count: 15, parts: [{ count: 5, activity: 'खुरपणी' }, { count: 10, activity: 'फवारणी' }] }] } as unknown as Partial<DailyLog>),
                said('rows', '05:00', ME, { fullTranscript: 'पाच जण आले, मग दहा जण आले',
                    labour: [{ id: 'l1', type: 'HIRED', count: 5 }, { id: 'l2', type: 'HIRED', count: 10 }] } as Partial<DailyLog>),
                said('split', '06:00', ME, { fullTranscript: 'तीन पुरुष दोन बायका', labour: [{ id: 'l3', type: 'HIRED', maleCount: 3, femaleCount: 2 }] } as Partial<DailyLog>),
                said('water', '07:00', ME, { fullTranscript: 'दोन वेळा पाणी दिलं', irrigation: [{ id: 'w1', durationHours: 1 }, { id: 'w2', durationHours: 2 }] }),
            ]);
            render(sheet(notes));
            const chip = (id: string, part: string) => screen.getByTestId(`rf-note-${id}-group-${part}`).textContent;
            expect(chip('one', 'labour')).toBe('मजूर १०');
            expect(chip('total', 'labour')).toBe('मजूर १५');
            expect(chip('rows', 'labour')).toBe('मजूर'); // two rows: no number, and never 15
            expect(chip('split', 'labour')).toBe('मजूर'); // no count he said for the row: 3 + 2 is never made
            expect(chip('water', 'irrigation')).toBe('पाणी २'); // other groups keep their line counts
            const text = screen.getByTestId('rf-note-rows').textContent ?? '';
            expect(text).not.toContain('१५');
            expect(screen.getByTestId('rf-note-split').textContent).not.toContain('५');
        });

        it('names show only when two or more people recorded that day', () => {
            const alone = recsOf([said('a', '03:00', ME, { fullTranscript: 'छाटणी केली' }), said('b', '05:00', ME, { fullTranscript: 'पाणी दिलं' })]);
            render(sheet(alone));
            expect(screen.queryAllByTestId(/^rf-note-.*-who$/)).toHaveLength(0);
            expect(screen.getByTestId('rf-feed')).not.toHaveTextContent('प्रकाश');
            cleanup();
            const two = recsOf([said('a', '03:00', ME, { fullTranscript: 'छाटणी केली' }), said('s', '05:00', SUNIL, { fullTranscript: 'पाणी दिलं' })]);
            render(sheet(two));
            expect(screen.getByTestId('rf-note-a-who')).toHaveTextContent('प्रकाश');
            expect(screen.getByTestId('rf-note-s-who')).toHaveTextContent('सुनील');
        });

        it('a record whose words are withheld shows the rule line, not words', () => {
            const withheld = said('w', '03:00', SUNIL, { fullTranscript: 'डिझेल 800 रुपये दिले', wordsWithheldForMoney: true, ...labourOf('w', 4) } as Partial<DailyLog>);
            render(sheet(recsOf([withheld]), { listen: listenWith('clip') }));
            expect(screen.getByTestId('rf-note-w-withheld')).toHaveTextContent(ruleWithheldCopy('mr').recordWords);
            expect(screen.queryByTestId('rf-note-w-words')).toBeNull();
            expect(screen.getByTestId('rf-feed')).not.toHaveTextContent('डिझेल 800');
            expect(screen.queryByTestId('rf-note-w-play')).toBeNull(); // its voice is withheld too
        });

        it('a typed note shows लिहिलेलं and its words; a form entry shows no words', () => {
            const typedNote = said('t', '03:00', ME, { typedEntry: true, fullTranscript: 'आणखी दोन जण आले', ...labourOf('t', 2) } as Partial<DailyLog>);
            const form = said('f', '05:00', ME, {
                fullTranscript: 'हाताने भरलेलं', irrigation: [{ id: 'w', durationHours: 1 }],
                meta: { createdAtISO: at('05:00'), createdByOperatorId: ME, provenance: { source: 'manual' } },
            } as Partial<DailyLog>);
            render(sheet(recsOf([typedNote, form])));
            expect(screen.getByTestId('rf-note-t-typed')).toBeInTheDocument();
            expect(screen.getByTestId('rf-note-t-words')).toHaveTextContent('आणखी दोन जण आले');
            expect(screen.queryByTestId('rf-note-f-words')).toBeNull();
        });

        it('tap opens what was understood, with औषधं तपासा on a product day', () => {
            setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
            const spray = said('g1-sunil', '04:00', SUNIL, {
                fullTranscript: 'कॉन्फिडॉर आणि प्रेम गोल्ड फवारलं',
                inputs: [{ id: 'ev-spray', method: 'Spray', mix: [{ id: 'm-conf', productName: 'कॉन्फिडॉर', dose: 1, unit: 'ml' }, { id: 'm-prem', productName: 'प्रेम गोल्ड' }] }],
                verification: { status: LogVerificationStatus.DRAFT, required: true },
            } as Partial<DailyLog>);
            const water = said('w', '06:00', ME, { fullTranscript: 'पाणी दिलं', irrigation: [{ id: 'iw', durationHours: 2 }] });
            const notes = recsOf([spray, water]);
            const onEdit = vi.fn();
            render(<ProductCheckAuthority.Provider value>{sheet(notes, { onEdit, listen: listenWith('server') })}</ProductCheckAuthority.Provider>);
            expect(screen.queryByTestId('rf-feed-rec-g1-sunil')).toBeNull();

            fireEvent.click(screen.getByTestId('rf-note-g1-sunil-open'));
            expect(screen.getByTestId('rf-note-g1-sunil-open')).toHaveAttribute('aria-expanded', 'true');
            const card = screen.getByTestId('rf-note-g1-sunil');
            // under its own card: what was understood, who · status · ऐका · बदला, and the product check
            expect(within(card).getByTestId('rf-feed-rec-g1-sunil-parts')).toHaveTextContent('कॉन्फिडॉर');
            expect(within(card).getByTestId('rf-feed-rec-g1-sunil-who')).toHaveTextContent('सुनील');
            expect(within(card).getByTestId('rf-feed-rec-g1-sunil-state')).toHaveTextContent(reflectCopy('mr').notConfirmed);
            expect(within(card).getByTestId('rf-feed-rec-g1-sunil-play-listen')).toHaveAttribute('data-listen', 'server');
            expect(within(card).getByTestId('rf-feed-rec-g1-sunil-check')).toHaveTextContent('औषधं तपासा (२)');
            fireEvent.click(within(card).getByTestId('rf-feed-rec-g1-sunil-edit-g1-sunil'));
            expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1-sunil' }));

            // one card open at a time; a second tap closes it
            fireEvent.click(screen.getByTestId('rf-note-w-open'));
            expect(screen.queryByTestId('rf-feed-rec-g1-sunil')).toBeNull();
            expect(within(screen.getByTestId('rf-note-w')).getByTestId('rf-feed-rec-w-parts')).toBeInTheDocument();
            fireEvent.click(screen.getByTestId('rf-note-w-open'));
            expect(screen.queryByTestId('rf-feed-rec-w')).toBeNull();
        });

        it('प्रकारानुसार shows the same day by the existing group names only, and switching back shows the cards', () => {
            const notes = recsOf([
                said('a', '03:00', ME, { fullTranscript: 'पाच जण आले', ...labourOf('a', 5) } as Partial<DailyLog>),
                said('s', '05:00', SUNIL, { fullTranscript: 'दहा जण आले, पाणी दिलं', ...labourOf('s', 10), irrigation: [{ id: 'w', durationHours: 2 }] } as Partial<DailyLog>),
            ]);
            render(sheet(notes));
            const copy = reflectCopy('mr');
            expect(screen.getByTestId('rf-feed-by-talk')).toHaveTextContent(copy.byTalk);
            expect(screen.getByTestId('rf-feed-by-talk')).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByTestId('rf-feed-by-kind')).toHaveTextContent(copy.byKind);
            expect(copy.byTalk).toBe('बोलण्यानुसार');
            expect(copy.byKind).toBe('प्रकारानुसार');

            fireEvent.click(screen.getByTestId('rf-feed-by-kind'));
            expect(screen.getByTestId('rf-feed-by-kind')).toHaveAttribute('aria-pressed', 'true');
            expect(screen.queryByTestId('rf-notes')).toBeNull();
            const kinds = screen.getByTestId('rf-feed-kinds');
            const rows = Array.from(kinds.querySelectorAll('section[data-testid^="vr-day-"]')).map(s => s.getAttribute('data-testid'));
            expect(rows).toEqual(['vr-day-labour', 'vr-day-irrigation']); // the PARTS order, only the groups the day has
            const names = Array.from(kinds.querySelectorAll('[data-testid^="vr-day-row-"]')).map(r => r.textContent ?? '');
            const known = PARTS.map(p => p.label);
            names.forEach(n => expect(known.some(label => n.startsWith(label))).toBe(true)); // the existing names, none added
            const labour = within(screen.getByTestId('vr-day-history-labour'));
            expect(labour.getByText('5 जण')).toBeInTheDocument();
            expect(labour.getByText('10 जण')).toBeInTheDocument();
            expect(chipsIn(kinds)).toEqual(expect.arrayContaining(['प्रकाश', 'सुनील']));

            fireEvent.click(screen.getByTestId('rf-feed-by-talk'));
            expect(screen.queryByTestId('rf-feed-kinds')).toBeNull();
            expect(cardIds()).toEqual(['rf-note-a', 'rf-note-s']);
        });

        it('no number is added up across cards', () => {
            const notes = recsOf([
                said('a', '03:00', ME, { fullTranscript: 'पाच जण', ...labourOf('a', 5, 500) } as Partial<DailyLog>),
                said('b', '05:00', ME, { fullTranscript: 'दहा जण', ...labourOf('b', 10, 1000) } as Partial<DailyLog>),
            ]);
            render(sheet(notes));
            const cardsText = screen.getByTestId('rf-feed').textContent ?? '';
            for (const sum of ['15', '१५', '1500', '१५००', '1,500']) expect(cardsText).not.toContain(sum);
            // B10b: each card's own one said count, never the two together
            expect(within(screen.getByTestId('rf-note-a-groups')).getByTestId('rf-note-a-group-labour').textContent).toBe('मजूर ५');
            expect(within(screen.getByTestId('rf-note-b-groups')).getByTestId('rf-note-b-group-labour').textContent).toBe('मजूर १०');
            fireEvent.click(screen.getByTestId('rf-feed-by-kind'));
            const kindsText = screen.getByTestId('rf-feed').textContent ?? '';
            for (const sum of ['15 जण', '१५', '1500', '१५००', '1,500']) expect(kindsText).not.toContain(sum);
        });

        it('30 notes: all 30 cards are inside the one scroll body and no inner element sets a fixed height with overflow', () => {
            const many = Array.from({ length: 30 }, (_, i) => said(`n${i}`, `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`, ME,
                { fullTranscript: `नोंद ${i}`, ...labourOf(`n${i}`, i + 1) } as Partial<DailyLog>));
            render(sheet(recsOf(many)));
            const body = screen.getByTestId('rf-feed-body');
            const cards = within(body).getAllByRole('article');
            expect(cards).toHaveLength(30);
            expect(cards[0]).toHaveAttribute('data-testid', 'rf-note-n0');
            expect(cards[29]).toHaveAttribute('data-testid', 'rf-note-n29');
            const scrolls = (el: Element) => /\boverflow-(y-)?(auto|scroll)\b/.test(el.getAttribute('class') ?? '')
                || ['auto', 'scroll'].includes((el as HTMLElement).style?.overflowY) || ['auto', 'scroll'].includes((el as HTMLElement).style?.overflow);
            expect(Array.from(screen.getByTestId('rf-feed').querySelectorAll('*')).filter(scrolls)).toEqual([body]);
            const fixedHeight = (el: Element) => /(^|\s)(max-)?h-(\[|\d)/.test(el.getAttribute('class') ?? '')
                || !!(el as HTMLElement).style?.height || !!(el as HTMLElement).style?.maxHeight;
            const clips = (el: Element) => /\boverflow-(?!visible)/.test(el.getAttribute('class') ?? '')
                || !!(el as HTMLElement).style?.overflow || !!(el as HTMLElement).style?.overflowY;
            expect(Array.from(body.querySelectorAll('*')).filter(el => fixedHeight(el) && clips(el))).toEqual([]);
        });

        it('an empty day keeps the existing empty words', () => {
            render(sheet([], { isToday: false }));
            expect(screen.getByTestId('rf-feed-empty')).toHaveTextContent(reflectCopy('mr').feedEmpty(false));
            expect(screen.queryByTestId('rf-feed-switch')).toBeNull();
            expect(screen.queryByTestId('rf-notes')).toBeNull();
            cleanup();
            render(sheet([]));
            expect(screen.getByTestId('rf-feed-empty')).toHaveTextContent(reflectCopy('mr').feedEmpty(true));
        });

        it('English mode shows English only', () => {
            lang.value = 'en';
            const notes = recsOf([
                said('a', '03:00', ME, { fullTranscript: 'Gave water for two hours', irrigation: [{ id: 'w', durationHours: 2 }] }),
                said('s', '05:00', SUNIL, { fullTranscript: 'Five workers came for spraying', ...labourOf('s', 5), cropActivities: [{ id: 'c', title: 'Spraying', workTypes: ['Spraying'] }] } as Partial<DailyLog>),
                said('t', '07:00', ME, { typedEntry: true, fullTranscript: 'Two more came', ...labourOf('t', 2) } as Partial<DailyLog>),
            ]);
            render(sheet(notes, { dayLabel: 'Sunday', listen: listenWith('none', () => 7) }));
            const feed = screen.getByTestId('rf-feed');
            expect(screen.getByTestId('rf-feed-by-talk')).toHaveTextContent('By recording');
            expect(screen.getByTestId('rf-feed-by-kind')).toHaveTextContent('By type');
            expect(screen.getByTestId('rf-note-a-group-irrigation')).toHaveTextContent(`${PART_LABEL_EN.irrigation} 1`);
            expect(screen.getByTestId('rf-note-s-group-labour').textContent).toBe(`${PART_LABEL_EN.labour} 5`);
            expect(screen.getByTestId('rf-note-s-who')).toHaveTextContent('Sunil');
            expect(feed.textContent).not.toMatch(DEVANAGARI);
            fireEvent.click(screen.getByTestId('rf-note-s-open'));
            expect(screen.getByTestId('rf-feed-rec-s-state')).toHaveTextContent('Not confirmed');
            expect(feed.textContent).not.toMatch(DEVANAGARI);
            fireEvent.click(screen.getByTestId('rf-feed-by-kind'));
            expect(screen.getByTestId('rf-feed-kinds')).toBeInTheDocument();
            expect(feed.textContent).not.toMatch(DEVANAGARI);
        });
    });
});
