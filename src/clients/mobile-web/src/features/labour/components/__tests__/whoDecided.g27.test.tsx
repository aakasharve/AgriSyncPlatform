// @vitest-environment jsdom
/**
 * register G27 / G65 (B3) - who decided on a record, on its तपासणी card, and the Marathi names the server now holds. The real wire
 * mapping and the real sheet over fake-indexeddb; only the sync worker, the verify write and the voice player are stood in for.
 * `byRecorder` is the recorder's own act and must never read as another person's approval.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { lng } = vi.hoisted(() => ({ lng: { v: 'mr' as 'mr' | 'en' } }));
vi.mock('../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../i18n/translations');
    const ctx = () => ({ language: lng.v, setLanguage: () => undefined, t: (k: string) => t(k, lng.v) });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../application/usecases/sync/VerifyLogCommand', () => ({
    VerifyLogCommand: { enqueue: vi.fn(), enqueueOwnerConfirmation: vi.fn() },
}));
vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined), start: vi.fn(), stop: vi.fn() },
}));
vi.mock('../../../logs/components/originalVoice/OriginalVoiceButton', () => ({ default: () => null }));
const { mockLabourState } = vi.hoisted(() => ({ mockLabourState: { value: null as unknown } }));
vi.mock('../../useLabourState', () => ({ useLabourState: () => mockLabourState.value }));
vi.mock('../../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null }));

import ReviewSheet from '../ReviewSheet';
import { openReviewNote } from './openReviewNote';
import LabourFeature from '../LabourFeature';
import MukadamDetail from '../MukadamDetail';
import PersonDetail from '../PersonDetail';
import { EMPTY_LABOUR_DATA } from '../../labourMock';
import { plainInitialOf, plainNameIn } from '../../labourNames';
import type { LabourData, LabourPerson, ReviewDecision, ReviewItem } from '../../labour.types';
import { mapReview, type LabourReviewItemDto } from '../../data/labourClient';
import { toOfflineReadout } from '../../data/labourReadout';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';

const RAMESH = 'a1a1a1a1-0000-4000-8000-000000000001';
const SURESH = 'b2b2b2b2-0000-4000-8000-000000000002';
const OWN = 'नोंद करणाऱ्याने स्वतः पक्की केली — ही दुसऱ्याची मंजुरी नाही';
const SET_ASIDE = 'त्यानंतर ही नोंद पुन्हा तपासणीत आली';

const bySuresh = (over: Partial<ReviewDecision> = {}): ReviewDecision => ({
    status: 'Confirmed', byUserId: SURESH, byRecorder: false, atUtc: '2026-12-05T06:00:00Z', byName: 'Suresh', byNameMr: 'सुरेश', ...over,
});
const byRamesh = (over: Partial<ReviewDecision> = {}): ReviewDecision => ({
    status: 'Confirmed', byUserId: RAMESH, byRecorder: true, atUtc: '2026-12-05T06:00:00Z', byName: 'Ramesh', byNameMr: 'रमेश', ...over,
});
const card = (id: string, over: Partial<ReviewItem> = {}): ReviewItem => ({
    id, who: 'Ramesh', whoMr: 'रमेश', initial: 'R', tone: 'or', detail: '2026-12-05', status: 'Confirmed', version: 1,
    plot: 'प्लॉट १', plotScope: 'Plot', points: { count: 6, task: 'फवारणी' }, ...over,
});

function sheet(language: 'mr' | 'en', review: ReviewItem[]) {
    lng.v = language;
    const data: LabourData = { ...EMPTY_LABOUR_DATA, review, canConfirm: true };
    return render(<ReviewSheet open data={data} onClose={vi.fn()} onToast={vi.fn()} language={language} />);
}
// R18 W6.2: the list draws one row per note; each read opens that note first, as he would.
const decisionsOf = (id: string) => { openReviewNote(id); return screen.getByTestId(`review-decisions-${id}`); };
const line = (id: string, i = 0) => { openReviewNote(id); return screen.getByTestId(`review-decision-${id}-${i}`); };

beforeEach(async () => { await resetDatabase(); await getDatabase().open(); });
afterEach(() => cleanup());

describe('B3 - the wire', () => {
    const wire = (over: Partial<LabourReviewItemDto>): LabourReviewItemDto => ({
        id: 'log-1', who: 'Ramesh', initial: 'R', tone: 'or', detail: '2026-12-05', status: 'Confirmed',
        points: { count: null, shift: null, task: null, amount: null, names: [] }, plot: null, plotScope: 'Plot', ...over,
    });
    const act = { status: 'Confirmed', byUserId: SURESH, byRecorder: false, atUtc: '2026-12-05T06:00:00Z' };

    it('keeps the Marathi name and each act as stated, with nothing filled in for what is null', () => {
        const item = mapReview(wire({ whoMr: 'रमेश', decisions: [{ ...act, byName: null, byNameMr: null, logVersion: null, reviewBasis: null }] }));

        expect(item.whoMr).toBe('रमेश');
        expect(item.decisions).toStrictEqual([act]);
    });

    it('an older server states neither', () => {
        const item = mapReview(wire({}));
        expect(Object.keys(item)).not.toContain('whoMr');
        expect(Object.keys(item)).not.toContain('decisions');
    });

    it.each([
        ['no byRecorder answer', { ...act, byRecorder: null }],
        ['an unknown kind of act', { ...act, status: 'Seen' }],
        ['no readable time', { ...act, atUtc: 'x' }],
    ])('one unreadable act (%s) shows none, so an earlier one never reads as the latest', (_name, bad) => {
        expect(mapReview(wire({ decisions: [act, bad] })).decisions).toBeUndefined();
    });
});

describe('B3 - the तपासणी card says who decided', () => {
    it('Marathi: another person\'s standing पक्कं, by the Marathi name he saved; the card\'s person too', () => {
        sheet('mr', [card('one', { decisions: [bySuresh()] })]);

        expect(line('one')).toHaveTextContent('पक्कं केलं: सुरेश');
        expect(line('one')).toHaveAttribute('data-stands', 'true');
        expect(line('one')).not.toHaveTextContent(SET_ASIDE);
        expect(screen.getByTestId('review-card-one')).toHaveTextContent('रमेश');
        expect(screen.getByTestId('review-card-one').textContent).not.toMatch(/Ramesh|Suresh/);
    });

    it('the recorder\'s own act never reads as another person\'s approval', () => {
        sheet('mr', [card('own', { decisions: [byRamesh()] }), card('ownVerified', { status: 'Draft', decisions: [byRamesh({ status: 'Verified' })] })]);

        for (const id of ['own', 'ownVerified']) {
            expect(line(id)).toHaveTextContent(OWN);
            expect(decisionsOf(id).textContent).not.toMatch(/मंजूर केलं|पक्कं केलं:|रमेश/);
            expect(line(id).className).not.toContain('emerald');
        }
    });

    it('English: the same two, in English', () => {
        sheet('en', [card('one', { decisions: [bySuresh()] }), card('own', { decisions: [byRamesh()] })]);

        expect(line('one')).toHaveTextContent('Confirmed by: Suresh');
        expect(screen.getByTestId('review-card-one')).toHaveTextContent('Ramesh');
        expect(line('own')).toHaveTextContent('Confirmed by the person who recorded it — this is not another person’s approval');
        expect(decisionsOf('own').textContent).not.toMatch(/Approved by|Confirmed by:/);
    });

    it('an earlier मंजूर or शंका on a record that is waiting again is greyed and says so', () => {
        sheet('mr', [card('again', { status: 'Draft', version: 2, decisions: [bySuresh({ status: 'Verified', logVersion: 1 }), bySuresh({ status: 'Disputed', atUtc: '2026-12-05T07:00:00Z' })] })]);

        expect(line('again', 0)).toHaveTextContent('मंजूर केलं: सुरेश');
        expect(line('again', 1)).toHaveTextContent('शंका नोंदवली: सुरेश');
        for (const i of [0, 1]) {
            expect(line('again', i)).toHaveTextContent(SET_ASIDE);
            expect(line('again', i)).toHaveAttribute('data-stands', 'false');
            expect(line('again', i).className).not.toMatch(/emerald|amber/);
        }
    });

    it('only the latest act can stand, and not one that covered an older version', () => {
        sheet('mr', [
            card('two', { decisions: [byRamesh(), bySuresh({ atUtc: '2026-12-05T07:00:00Z' })] }),
            card('old', { version: 3, decisions: [bySuresh({ logVersion: 2 })] }),
        ]);

        expect(line('two', 0)).toHaveAttribute('data-stands', 'false');
        expect(line('two', 1)).toHaveAttribute('data-stands', 'true');
        expect(line('old')).toHaveAttribute('data-stands', 'false');
    });

    it('a person the server may not name to this reader is "another person", never a guess; no acts, no list', () => {
        sheet('mr', [card('unnamed', { decisions: [bySuresh({ byName: undefined, byNameMr: undefined })] }), card('none')]);

        expect(line('unnamed')).toHaveTextContent('पक्कं केलं: दुसरी व्यक्ती');
        openReviewNote('none');
        expect(screen.queryByTestId('review-decisions-none')).toBeNull();
    });
});

describe('B3 - Marathi names of people', () => {
    const person = (id: string, over: Partial<LabourPerson>): LabourPerson => ({
        id, name: 'Ramesh', initial: 'R', tone: 'or', role: 'worker', verified: true, balance: { recorded: null, paid: null, advance: null }, ...over,
    });
    const data: LabourData = {
        ...EMPTY_LABOUR_DATA,
        people: {
            boss: person('boss', { name: 'Suresh', nameMr: 'सुरेश', initial: 'S', role: 'submukadam', appointedById: 'head', memberIds: ['w'] }),
            head: person('head', { name: 'Anil', nameMr: 'अनिल', initial: 'A', role: 'mukadam' }),
            w: person('w', { nameMr: 'रमेश' }),
            plain: person('plain', { name: 'Ganesh', initial: 'G' }),
        },
    };
    const mukadam = () => render(<MukadamDetail data={data} personId="boss" onOpenPerson={vi.fn()} onOpenMukadam={vi.fn()} onAdvance={vi.fn()} onSettle={vi.fn()} />);
    const worker = (id: string) => render(<PersonDetail data={data} personId={id} onAdvance={vi.fn()} onSettle={vi.fn()} onToast={vi.fn()} />);

    it('Marathi mode shows the saved Marathi name: header, who appointed him, his people, a person\'s page', () => {
        lng.v = 'mr';
        const first = mukadam();
        expect(first.container).toHaveTextContent('सुरेश');
        expect(first.container).toHaveTextContent('अनिलनी नेमला');
        expect(first.container).toHaveTextContent('रमेश');
        expect(first.container.textContent).not.toMatch(/Suresh|Anil|Ramesh/);
        cleanup();
        expect(worker('w').container.textContent).toContain('रमेश');
    });

    it('English mode, and a person with no Marathi name, show the name as entered', () => {
        lng.v = 'en';
        const first = mukadam();
        expect(first.container).toHaveTextContent('Suresh');
        expect(first.container).toHaveTextContent('Ramesh');
        expect(first.container.textContent).not.toMatch(/सुरेश|रमेश/);
        cleanup();
        lng.v = 'mr';
        expect(worker('plain').container).toHaveTextContent('Ganesh');
    });

    it('the offline copy keeps the Marathi name', () => {
        expect(toOfflineReadout(data).people.w).toMatchObject({ name: 'Ramesh', nameMr: 'रमेश' });
        expect(Object.keys(toOfflineReadout(data).people.plain)).not.toContain('nameMr');
    });
});

describe('B3 - a bare register name, for display (fix round 2)', () => {
    it('a blank or stand-in name reads as the unknown word with "?"; a real name stays as written', () => {
        expect(plainNameIn('', 'mr')).toBe('अज्ञात');
        expect(plainNameIn('  ', 'en')).toBe('Unknown');
        expect(plainNameIn('Worker', 'mr')).toBe('अज्ञात');
        expect(plainNameIn('Worker 1a2b3c4d', 'en')).toBe('Unknown');
        expect(plainNameIn(undefined, 'mr')).toBe('अज्ञात');
        expect(plainNameIn('Worker Singh', 'mr')).toBe('Worker Singh');
        expect(plainNameIn(' रमेश ', 'mr')).toBe('रमेश');
        expect([plainInitialOf(''), plainInitialOf('Worker 1a2b3c4d'), plainInitialOf('रमेश')]).toEqual(['?', '?', 'र']);
    });
});

describe('B3 - a person the server could not name (fix round 1)', () => {
    const person = (id: string, over: Partial<LabourPerson>): LabourPerson => ({
        id, name: 'Ramesh', initial: 'R', tone: 'or', role: 'worker', verified: true, balance: { recorded: null, paid: null, advance: null }, ...over,
    });
    /** The server after this change sends no name and "?"; the one before sent a stand-in. Both read the same. */
    const data: LabourData = {
        ...EMPTY_LABOUR_DATA,
        people: {
            head: person('head', { name: '', initial: '?', role: 'mukadam', memberIds: ['blank', 'old', 'older', 'named'] }),
            blank: person('blank', { name: '', initial: '?' }),
            old: person('old', { name: 'Worker', initial: 'W' }),
            older: person('older', { name: 'Worker 1a2b3c4d', initial: 'W' }),
            named: person('named', { name: 'Worker Singh', initial: 'W' }),
            sub: person('sub', { name: 'Suresh', initial: 'S', role: 'submukadam', appointedById: 'head' }),
            orphan: person('orphan', { name: 'Anil', initial: 'A', role: 'submukadam', appointedById: 'nobody-here' }),
            boss: person('boss', { name: 'Anil', initial: 'A', role: 'submukadam' }),
        },
    };
    const mukadam = (id: string) => render(<MukadamDetail data={data} personId={id} onOpenPerson={vi.fn()} onOpenMukadam={vi.fn()} onAdvance={vi.fn()} onSettle={vi.fn()} />);
    const worker = (id: string) => render(<PersonDetail data={data} personId={id} onAdvance={vi.fn()} onSettle={vi.fn()} onToast={vi.fn()} />);

    it('Marathi: the header, every row of his people and the avatar say अज्ञात and "?", never a blank; a real name stays', () => {
        lng.v = 'mr';
        const { container } = mukadam('head');

        expect(container.querySelector('div[class*="19px"]')).toHaveTextContent('अज्ञात');
        const rows = [...container.querySelectorAll('button')];
        expect(rows).toHaveLength(4);
        for (const row of rows.slice(0, 3)) { expect(row.textContent).toContain('अज्ञात'); expect(row.textContent?.startsWith('?')).toBe(true); }
        expect(rows[3]).toHaveTextContent('Worker Singh');
        expect(container.textContent).not.toMatch(/Worker 1a2b3c4d|undefined/);
    });

    it('English: Unknown', () => {
        lng.v = 'en';
        const { container } = mukadam('head');

        expect(container.querySelector('div[class*="19px"]')).toHaveTextContent('Unknown');
        expect(container.textContent?.match(/Unknown/g)).toHaveLength(4);
        expect(container.textContent).not.toMatch(/अज्ञात|undefined/);
    });

    it('who appointed him: an unnamed or unknown appointer reads as an unknown person with the one word of this screen, never "undefined" or a blank', () => {
        lng.v = 'mr';
        expect(mukadam('sub').container).toHaveTextContent('अज्ञातनी नेमला');
        cleanup();
        expect(mukadam('orphan').container).toHaveTextContent('अज्ञातनी नेमला');
        cleanup();
        expect(mukadam('boss').container.textContent).not.toMatch(/undefined|अज्ञात|व्यक्ती/);
    });

    it('who appointed him, in English: Unknown, the same word as the other lines', () => {
        lng.v = 'en';
        const sub = mukadam('sub').container.textContent ?? '';
        expect(sub).toContain('Unknownनी नेमला');
        expect(sub).not.toMatch(/अज्ञात|व्यक्ती|undefined/);
        cleanup();
        expect(mukadam('orphan').container.textContent).toContain('Unknownनी नेमला');
    });

    it("a person's own page carries the same word", () => {
        lng.v = 'mr';
        expect(worker('blank').container.querySelector('div[class*="19px"]')).toHaveTextContent('अज्ञात');
        cleanup();
        expect(worker('old').container.querySelector('div[class*="19px"]')).toHaveTextContent('अज्ञात');
    });

    it('the title of the screen says it too (LabourFeature: a "" name is not caught by ??)', () => {
        lng.v = 'mr';
        mockLabourState.value = { data: { ...data, topLevelIds: ['blank'] }, loading: false, error: false, refresh: vi.fn(), timeWindow: 'alltime', setTimeWindow: vi.fn() };
        render(<LabourFeature onExit={vi.fn()} />);

        fireEvent.click(screen.getByText('अज्ञात'));

        expect(screen.getAllByText('अज्ञात').length).toBeGreaterThanOrEqual(2);
    });
});
