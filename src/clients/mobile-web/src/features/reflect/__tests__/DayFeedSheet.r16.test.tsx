// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P5, picture r16-review) - "आजचा आढावा" by crop and plot:
 *   - the ONE picture at the top: a row per crop (its photo, its name once, a chip per plot with the plot's own name), the plots told that
 *     day flagged in the crop's colour, the others plain; "संपूर्ण शेत" flagged when whole-farm work was told; a flagged chip scrolls to its notes;
 *   - notes grouped under a band per crop · plot (and संपूर्ण शेत), each note once;
 *   - a note: time, length, ▶ that plays here, then ONE line per understood part (the saved screen's lines: machine money with the machine,
 *     every item in one line, no "+N"); the words folded under "पूर्ण बोलणं वाचा";
 *   - two clear buttons ("प्रत्येक नोंद", "कामाच्या प्रकारानुसार") with a hint line; by type every line carries its crop · plot tag and time;
 *   - the whole-farm panel sits at the top of the sheet; a note named by the observations list is scrolled to and highlighted.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: lang.value }),
}));
vi.mock('../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null, useFarmContext: () => ({ currentFarmId: null }) }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn(), emitNextActionCreated: vi.fn() }));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));

import type { DailyLog } from '../../../types';
import { resetPlaybackSwitchForTests } from '../../logs/components/voiceResult/playbackSwitch';
import { PARTS, namesWorthShowing, type WhoDeps } from '../../logs/components/voiceResult/resultModel';
import { anyLog, dayRecordings, type DayRecording } from '../day/dayRecordings';
import { DayFeedSheet } from '../day/DaySheets';
import type { ListenKind } from '../day/listenModel';
import type { DayListen } from '../day/useDayListen';
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';
import { reflectCopy } from '../reflectCopy';
import { CROPS, TODAY_KEY, crop, farmLog, log, plot } from './reflectFixtures';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const DEVANAGARI = /[ऀ-ॿ]/;
const at = (hhmm: string) => `${TODAY_KEY}T${hhmm}:00.000Z`;
const meta = (hhmm: string) => ({ createdAtISO: at(hhmm), createdByOperatorId: ME, farmId: 'farm-1' });
const deps = (): WhoDeps => ({ youIds: new Set([ME]), nameOf: () => undefined, ownName: lang.value === 'en' ? 'Prakash' : 'प्रकाश', unknownLabel: reflectCopy(lang.value).unknownPerson, language: lang.value });
const recsOf = (logs: DailyLog[], crops = CROPS): DayRecording[] => dayRecordings(logs, TODAY_KEY, anyLog, deps(), crops);

const listenWith = (kind: ListenKind, lengthOf: DayListen['lengthOf'] = () => null): DayListen => ({
    kindOf: rec => (rec.view.typed ? 'none' : kind),
    clipOf: rec => (kind === 'clip' ? { id: `clip-${rec.voiceLog.id}` } as never : undefined),
    playing: () => false, progress: 0, lengthOf, toggle: vi.fn(), stop: vi.fn(), farmOf: () => 'farm-1',
});

// Two crops as the farm names its plots ("द्राक्ष G1" - the crop word is not repeated on the chip), grapes with a third plot nobody told about.
const GRAPE = crop('grape', 'द्राक्ष', 'Grapes', 'bg-purple-500', [plot('g1', 'द्राक्ष G1'), plot('g2', 'द्राक्ष G2'), plot('g3', 'द्राक्ष G3')]);
const CANE = crop('cane', 'ऊस', 'Sugarcane', 'bg-emerald-500', [plot('c1', 'ऊस S1')]);
const FARM = [GRAPE, CANE];

const said = (id: string, hhmm: string, over: Partial<DailyLog> & { cropId?: string; plotIds?: string[] } = {}): DailyLog =>
    ({ ...log({ id, fullTranscript: `${id} सांगितलं`, meta: meta(hhmm), ...over } as never) });

const sheet = (notes: DayRecording[], over: Partial<React.ComponentProps<typeof DayFeedSheet>> = {}) => (
    <DayFeedSheet notes={notes} crops={FARM} isToday dayLabel="रविवार" listen={listenWith('none')} showWho={namesWorthShowing(notes.map(n => n.view.who))} onClose={vi.fn()} {...over} />
);

const scrolled = vi.fn();
beforeEach(() => { lang.value = 'mr'; scrolled.mockReset(); Element.prototype.scrollIntoView = function (this: Element) { scrolled(this); }; });
afterEach(() => { cleanup(); resetPlaybackSwitchForTests(); });

describe('the picture at the top', () => {
    const notes = () => recsOf([
        said('a', '03:00', { plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }] }),
        said('b', '04:00', { plotIds: ['g2'], irrigation: [{ id: 'w2', durationHours: 1 }] }),
        said('c', '05:00', { cropId: 'cane', plotIds: ['c1'], irrigation: [{ id: 'w3', durationHours: 1 }] }),
        { ...farmLog({ id: 'f', irrigation: [{ id: 'w4', durationHours: 1 }], fullTranscript: 'सगळ्या शेताला', meta: meta('06:00') } as never) },
    ], FARM);

    it('one row per crop: its name once, a chip per plot with the plot name only; told plots are filled in the crop colour, the rest plain', () => {
        render(sheet(notes()));
        const grape = screen.getByTestId('rf-picture-crop-grape');
        expect(within(grape).getAllByText('द्राक्ष')).toHaveLength(1); // the crop once, never repeated on a chip
        expect(['g1', 'g2', 'g3'].map(id => screen.getByTestId(`rf-picture-plot-${id}`).textContent)).toEqual(['G1', 'G2', 'G3']);
        expect(screen.getByTestId('rf-picture-plot-g1')).toHaveAttribute('data-flagged', 'yes');
        expect(screen.getByTestId('rf-picture-plot-g1').className).toContain('bg-purple-500');
        expect(screen.getByTestId('rf-picture-plot-g3')).toHaveAttribute('data-flagged', 'no');
        expect(screen.getByTestId('rf-picture-plot-g3').className).not.toContain('bg-purple-500');
        expect(screen.getByTestId('rf-picture-plot-c1').className).toContain('bg-emerald-500');
        expect(screen.getByTestId('rf-picture-farm-tile')).toHaveAttribute('data-flagged', 'yes');
    });

    it('the whole-farm tile is plain when no whole-farm work was told', () => {
        render(sheet(recsOf([said('a', '03:00', { plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }] })], FARM)));
        expect(screen.getByTestId('rf-picture-farm-tile')).toHaveAttribute('data-flagged', 'no');
    });

    it('a flagged chip scrolls to that plot\'s notes; a plain chip is not a button', () => {
        render(sheet(notes()));
        fireEvent.click(screen.getByTestId('rf-picture-plot-g2'));
        const target = scrolled.mock.calls.at(-1)?.[0] as HTMLElement;
        expect(within(target).getByTestId('rf-note-b')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('rf-picture-farm-tile'));
        expect(within(scrolled.mock.calls.at(-1)?.[0] as HTMLElement).getByTestId('rf-note-f')).toBeInTheDocument();
        expect(screen.getByTestId('rf-picture-plot-g3').tagName).not.toBe('BUTTON');
    });
});

describe('notes under a band per crop · plot', () => {
    it('each note once, under the band of its place, in the crop\'s colour; a recording over two plots is one card under one band', () => {
        const notes = recsOf([
            said('one', '03:00', { plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }] }),
            said('both', '04:00', { plotIds: ['g1', 'g2'], irrigation: [{ id: 'w2', durationHours: 1 }] }),
            said('cane', '05:00', { cropId: 'cane', plotIds: ['c1'], irrigation: [{ id: 'w3', durationHours: 1 }] }),
            { ...farmLog({ id: 'farm', irrigation: [{ id: 'w4', durationHours: 1 }], fullTranscript: 'सगळ्या शेताला', meta: meta('06:00') } as never) },
        ], FARM);
        render(sheet(notes));
        const bands = screen.getAllByTestId('rf-group-band').map(b => b.textContent);
        expect(bands).toEqual(['द्राक्ष · G1१ नोंद', 'द्राक्ष · G1, G2१ नोंद', 'ऊस · S1१ नोंद', 'संपूर्ण शेत१ नोंद']);
        expect(screen.getAllByRole('article').map(a => a.getAttribute('data-testid'))).toEqual(['rf-note-one', 'rf-note-both', 'rf-note-cane', 'rf-note-farm']);
        expect(screen.getAllByTestId('rf-group-band')[2].className).toContain('bg-emerald-500');
    });
});

describe('a note', () => {
    const recs = () => recsOf([said('n', '03:00', {
        plotIds: ['g1'],
        fullTranscript: 'आज मजुरांनी माती लावली. ट्रॅक्टर भाड्याने आणला. चहापाणी पाचशे.',
        cropActivities: [{ id: 'c1', title: 'माती लावणे' }, { id: 'c2', title: 'सऱ्या सोडणे' }],
        labour: [{ id: 'l1', type: 'HIRED', count: 10 }],
        machinery: [{ id: 'm1', type: 'tractor', sourceText: 'ट्रॅक्टर भाडं 1000' }],
        activityExpenses: [{ id: 'x1', reason: 'ट्रॅक्टर भाडं', totalAmount: 1000, sourceText: 'ट्रॅक्टर भाडं 1000' }, { id: 'x2', reason: 'चहापाणी', totalAmount: 500, sourceText: 'चहापाणी 500' }],
    } as never)], FARM);

    it('time, length, ▶ that plays here, then one line per understood part; the machine\'s money is on the machine, the rest is इतर खर्च', () => {
        const notes = recs();
        const listen = listenWith('clip', () => 21);
        render(sheet(notes, { listen }));
        expect(screen.getByTestId('rf-note-n-time')).toHaveTextContent(toDevanagariDigits(notes[0].view.timeLabel));
        expect(screen.getByTestId('rf-note-n-length')).toHaveTextContent('०:२१');
        fireEvent.click(screen.getByTestId('rf-note-n-play'));
        expect(listen.toggle).toHaveBeenCalledWith(notes[0]);
        // every item in ONE line, no "+N"
        expect(screen.getByTestId('rf-note-n-line-crop')).toHaveTextContent('माती लावणे, सऱ्या सोडणे');
        expect(screen.getByTestId('rf-note-n-line-crop').textContent).not.toMatch(/\+\s*[0-9०-९]/);
        expect(screen.getByTestId('rf-note-n-line-machinery')).toHaveTextContent('ट्रॅक्टर · भाडे खर्च ₹1000'); // as the saved screen writes it
        expect(screen.getByTestId('rf-note-n-line-expense').textContent).toContain('चहापाणी');
        expect(screen.getByTestId('rf-note-n-line-expense').textContent).not.toContain('1000'); // that one is already on the machine
        // the part lines are the saved screen's, in the result screen's order
        const order = Array.from(screen.getByTestId('rf-note-n').querySelectorAll('[data-testid^="rf-note-n-line-"]')).map(e => e.getAttribute('data-testid')?.replace('rf-note-n-line-', ''));
        expect(order).toEqual(PARTS.map(p => p.key).filter(k => order.includes(k)));
    });

    it('the words said are folded under "पूर्ण बोलणं वाचा", not repeated on the card', () => {
        render(sheet(recs()));
        expect(screen.queryByTestId('rf-note-n-words')).toBeNull();
        expect(screen.getByTestId('rf-note-n').textContent).not.toContain('आज मजुरांनी माती लावली');
        const fold = screen.getByTestId('rf-note-n-words-toggle');
        expect(fold).toHaveTextContent('पूर्ण बोलणं वाचा');
        expect(fold).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(fold);
        expect(screen.getByTestId('rf-note-n-words')).toHaveTextContent('आज मजुरांनी माती लावली');
        fireEvent.click(fold);
        expect(screen.queryByTestId('rf-note-n-words')).toBeNull();
    });

    it('keeps what the old card had under it: बदला, and a typed note says so', () => {
        const onEdit = vi.fn();
        render(sheet(recs(), { onEdit }));
        fireEvent.click(screen.getByTestId('rf-feed-rec-n-edit-n'));
        expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'n' }));
    });

    it('a note with no understood part says so, never an empty card', () => {
        render(sheet(recsOf([said('e', '03:00', { plotIds: ['g1'] })], FARM)));
        expect(screen.getByTestId('rf-note-e')).toHaveTextContent(reflectCopy('mr').nothingUnderstood);
    });
});

describe('the two buttons and the hint', () => {
    const notes = () => recsOf([
        said('a', '03:00', { plotIds: ['g1'], labour: [{ id: 'l', type: 'HIRED', count: 5 }] } as never),
        said('b', '05:00', { cropId: 'cane', plotIds: ['c1'], labour: [{ id: 'l2', type: 'HIRED', count: 10 }], irrigation: [{ id: 'w', durationHours: 2 }] } as never),
    ], FARM);

    it('"प्रत्येक नोंद" and "कामाच्या प्रकारानुसार", each with an icon, and one line saying what is shown', () => {
        render(sheet(notes()));
        const talk = screen.getByTestId('rf-feed-by-talk');
        const kind = screen.getByTestId('rf-feed-by-kind');
        expect(talk).toHaveTextContent('प्रत्येक नोंद');
        expect(kind).toHaveTextContent('कामाच्या प्रकारानुसार');
        expect(talk.querySelector('svg')).not.toBeNull();
        expect(kind.querySelector('svg')).not.toBeNull();
        expect(talk).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('rf-feed-hint')).toHaveTextContent('प्रत्येक वेळी बोललेलं वेगळं, पीक आणि प्लॉटनुसार');
        fireEvent.click(kind);
        expect(screen.getByTestId('rf-feed-hint')).toHaveTextContent('सगळ्या नोंदींमधलं एकाच प्रकारचं काम एकत्र');
    });

    it('by type: the parts in the result screen\'s order, and every line carries its crop · plot tag and its time', () => {
        const rs = notes();
        render(sheet(rs));
        fireEvent.click(screen.getByTestId('rf-feed-by-kind'));
        expect(screen.queryByTestId('rf-picture')).not.toBeNull(); // the picture stays: it is the day, not the view
        const kinds = screen.getByTestId('rf-feed-kinds');
        expect(Array.from(kinds.querySelectorAll('section[data-testid^="rf-kind-"]')).map(s => s.getAttribute('data-testid'))).toEqual(['rf-kind-labour', 'rf-kind-irrigation']);
        const labour = within(screen.getByTestId('rf-kind-labour')).getAllByTestId('rf-kind-line');
        expect(labour).toHaveLength(2);
        const tags = labour.map(l => within(l).getByTestId('rf-kind-tag').textContent);
        expect(tags).toEqual(['ऊस · S1', 'द्राक्ष · G1']); // newest first, as the day's lines have always read
        expect(within(labour[0]).getByTestId('rf-kind-tag').className).toContain('bg-emerald-500');
        expect(labour[0]).toHaveTextContent('10 जण');
        expect(within(labour[0]).getByTestId('rf-kind-time')).toHaveTextContent(rs[1].view.timeLabel);
        fireEvent.click(screen.getByTestId('rf-feed-by-talk'));
        expect(screen.queryByTestId('rf-feed-kinds')).toBeNull();
    });
});

describe('the sheet itself', () => {
    it('the whole-farm panel is the first thing in the sheet, above the picture', () => {
        render(sheet(recsOf([said('a', '03:00', { plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }] })], FARM), { farmWide: <div data-testid="the-panel">संपूर्ण शेत · आजची १ काम</div> }));
        const body = screen.getByTestId('rf-feed-body');
        const kids = Array.from(body.children).map(c => c.getAttribute('data-testid') ?? c.querySelector('[data-testid]')?.getAttribute('data-testid'));
        expect(kids.indexOf('the-panel')).toBeGreaterThan(-1);
        expect(kids.indexOf('the-panel')).toBeLessThan(kids.indexOf('rf-picture'));
    });

    it('opened on a note (from निरीक्षणं व नोंदी): that card is scrolled to and highlighted, the others are not', () => {
        const notes = recsOf([
            said('a', '03:00', { plotIds: ['g1'], irrigation: [{ id: 'w', durationHours: 1 }] }),
            said('b', '04:00', { plotIds: ['g2'], irrigation: [{ id: 'w2', durationHours: 1 }] }),
        ], FARM);
        render(sheet(notes, { focusKey: notes[1].key }));
        expect(screen.getByTestId('rf-note-b')).toHaveAttribute('data-focused', 'yes');
        expect(screen.getByTestId('rf-note-a')).toHaveAttribute('data-focused', 'no');
        expect(scrolled).toHaveBeenCalledWith(screen.getByTestId('rf-note-b'));
    });

    it('an empty day keeps its words and shows no picture', () => {
        render(sheet([], { isToday: false }));
        expect(screen.getByTestId('rf-feed-empty')).toHaveTextContent(reflectCopy('mr').feedEmpty(false));
        expect(screen.queryByTestId('rf-picture')).toBeNull();
        expect(screen.queryByTestId('rf-feed-switch')).toBeNull();
    });

    it('English mode shows English only (the part names, the buttons, the hint, the band)', () => {
        lang.value = 'en';
        const notes = recsOf([
            said('a', '03:00', { plotIds: ['g1'], fullTranscript: 'Gave water for two hours', irrigation: [{ id: 'w', durationHours: 2 }] }),
            { ...farmLog({ id: 'f', fullTranscript: 'Five workers came', labour: [{ id: 'l', type: 'HIRED', count: 5 }], meta: meta('05:00') } as never) },
        ], [{ ...GRAPE, name: 'Grapes' }, CANE]);
        render(sheet(notes, { dayLabel: 'Sunday', crops: [{ ...GRAPE, name: 'Grapes' }, CANE] }));
        const feed = screen.getByTestId('rf-feed');
        expect(screen.getByTestId('rf-feed-by-talk')).toHaveTextContent('Each recording');
        expect(screen.getByTestId('rf-feed-by-kind')).toHaveTextContent('By type of work');
        expect(screen.getByTestId('rf-note-a-words-toggle')).toHaveTextContent('Read everything you said');
        fireEvent.click(screen.getByTestId('rf-feed-by-kind'));
        expect(screen.getByTestId('rf-feed-kinds')).toBeInTheDocument();
        // the plots keep the names the farm gave them (Devanagari); everything else is English
        const text = (feed.textContent ?? '').replace(/द्राक्ष|ऊस|सोनाका/g, '');
        expect(text).not.toMatch(DEVANAGARI);
    });
});
