// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (F5, founder: "Make something different bigger Symbolic representation that it is pending for
 * confirmation from the owner") - the ONE mark of a note nobody has checked: a full-width amber band at the card's foot, a 40 px amber
 * circle with an hourglass (inline SVG), "अजून पक्कं केलेलं नाही" and a second line by who is looking. A checked note keeps its green chip;
 * on the speaker's phone it says who approved it ("मालकाने मंजूर केलं" / "मंजूर केलं"), never "अज्ञात".
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { checkedWordsFor, noteWaitViewerOf, type NoteWaitViewer } from '../noteWait';
import { NoteWaitBand } from '../NoteWaitBand';
import ActivityFeedCard from '../../logs/components/ActivityFeedCard';
import { FarmContext } from '../../../core/session/FarmContext';

afterEach(cleanup);

describe('F5 - who is looking decides the second line', () => {
    it.each<[string, { own: boolean; ownerTier: boolean; mayApprove: boolean }, NoteWaitViewer, string]>([
        ['the speaker himself (a worker or mukadam)', { own: true, ownerTier: false, mayApprove: false }, 'speaker', 'मालकाच्या मंजुरीची वाट'],
        ['a mukadam who may approve, on his own note', { own: true, ownerTier: false, mayApprove: true }, 'speaker', 'मालकाच्या मंजुरीची वाट'],
        ['the owner, on a worker\'s note', { own: false, ownerTier: true, mayApprove: true }, 'approver', 'तुमच्या मंजुरीची वाट'],
        ['a seat holding नोंदी पक्क्या करणे, on another\'s note', { own: false, ownerTier: false, mayApprove: true }, 'approver', 'तुमच्या मंजुरीची वाट'],
        ['the owner, on his own note', { own: true, ownerTier: true, mayApprove: true }, 'ownerOwn', 'तुम्ही पक्कं करायचं बाकी'],
        ['anyone else', { own: false, ownerTier: false, mayApprove: false }, 'other', 'मंजुरीची वाट'],
    ])('%s', (_who, facts, viewer, second) => {
        expect(noteWaitViewerOf(facts)).toBe(viewer);
        render(<NoteWaitBand viewer={viewer} testId="band" />);
        const band = screen.getByTestId('band');
        expect(screen.getByTestId('band-title')).toHaveTextContent(/^अजून पक्कं केलेलं नाही$/);
        expect(screen.getByTestId('band-second')).toHaveTextContent(new RegExp(`^${second}$`));
        expect(band.textContent).not.toContain('अज्ञात');
        expect(band.textContent).not.toMatch(/[A-Za-z]/);
    });
});

describe('F5 - the band itself', () => {
    it('full width, amber-50 on amber-300, rounded; a 40 px amber circle holding an inline SVG hourglass; its text wraps, never overflows', () => {
        render(<NoteWaitBand viewer="approver" testId="band" />);
        const band = screen.getByTestId('band');
        expect(band.className).toMatch(/\bw-full\b/);
        expect(band.className).toMatch(/\bbg-amber-50\b/);
        expect(band.className).toMatch(/\bborder-amber-300\b/);
        expect(band.className).toMatch(/\brounded/);
        const circle = screen.getByTestId('band-hourglass');
        expect(circle.className).toMatch(/\bh-10\b/);
        expect(circle.className).toMatch(/\bw-10\b/);
        expect(circle.className).toMatch(/\brounded-full\b/);
        expect(circle.className).toMatch(/amber/);
        expect(circle.querySelector('svg')).not.toBeNull();
        // 360 px: the words may wrap, never clip
        const words = screen.getByTestId('band-words');
        expect(words.className).toMatch(/\bmin-w-0\b/);
        expect(words.className).toMatch(/overflow-wrap:anywhere/);
        expect(band.innerHTML).not.toMatch(/truncate|whitespace-nowrap|line-clamp/);
    });

    it('English mode reads English only', () => {
        render(<NoteWaitBand viewer="speaker" testId="band" language="en" />);
        expect(screen.getByTestId('band')).toHaveTextContent("Not confirmed yet");
        expect(screen.getByTestId('band')).toHaveTextContent("Waiting for the owner's approval");
    });
});

describe('F5 - a checked note\'s green chip on the speaker\'s phone', () => {
    it('"मालकाने मंजूर केलं" when the farm\'s owner approved it, else "मंजूर केलं"; never a name it does not hold, never "अज्ञात"', () => {
        expect(checkedWordsFor('speaker', 'OWNER-1', 'owner-1', 'mr')).toBe('मालकाने मंजूर केलं');
        expect(checkedWordsFor('speaker', 'mukadam-2', 'owner-1', 'mr')).toBe('मंजूर केलं');
        expect(checkedWordsFor('speaker', undefined, 'owner-1', 'mr')).toBe('मंजूर केलं');
        expect(checkedWordsFor('speaker', 'owner-1', null, 'mr')).toBe('मंजूर केलं');
    });

    it('every other viewer keeps today\'s chip (null = "पक्कं केलं" as today)', () => {
        for (const viewer of ['approver', 'ownerOwn', 'other'] as const) expect(checkedWordsFor(viewer, 'owner-1', 'owner-1', 'mr')).toBeNull();
    });
});

/** A seat on the farm, as `/me/context` gives it (only what the band reads). */
const seat = (role: string, authorities: string[] = []) => ({
    currentFarmId: 'farm-1',
    currentFarm: { farmId: 'farm-1', role, authorities: authorities.map(name => ({ name })) },
}) as unknown as React.ContextType<typeof FarmContext>;

const feedCard = (over: Partial<React.ComponentProps<typeof ActivityFeedCard>> = {}) => (
    <ActivityFeedCard workDone="फवारणी" plotName="सोनाका" cropName="द्राक्ष" cropColor="bg-purple-500" loggedBy="रमेश" timeLabel=""
        statusTone="pending" onClick={() => undefined} {...over} />
);

describe('F5 - one mark per card, the seat decides the line (a real card: आजचा आढावा)', () => {
    it('a waiting note: the band at the card\'s foot and NO chip on top; never "अज्ञात"', () => {
        render(feedCard());
        const card = screen.getByTestId('log-list-item');
        expect(screen.getAllByTestId('card-wait')).toHaveLength(1);
        expect(screen.queryByTestId('card-status')).toBeNull();
        expect(card.lastElementChild?.contains(screen.getByTestId('card-wait'))).toBe(true); // at the foot
        expect(card.textContent).not.toContain('पक्कं नाही');
        expect(card.textContent).not.toContain('अज्ञात');
    });

    it.each<[string, string, string[], boolean, string]>([
        ['the owner, on a worker\'s note', 'PrimaryOwner', [], false, 'तुमच्या मंजुरीची वाट'],
        ['a co-owner, on a worker\'s note', 'SecondaryOwner', [], false, 'तुमच्या मंजुरीची वाट'],
        ['a मुकादम holding नोंदी पक्क्या करणे, on a worker\'s note', 'Mukadam', ['ConfirmRecords'], false, 'तुमच्या मंजुरीची वाट'],
        ['a मुकादम without it, on a worker\'s note', 'Mukadam', [], false, 'मंजुरीची वाट'],
        ['a worker, on his own note', 'Worker', [], true, 'मालकाच्या मंजुरीची वाट'],
        ['a मुकादम, on his own note', 'Mukadam', ['ConfirmRecords'], true, 'मालकाच्या मंजुरीची वाट'],
        ['the owner, on his own note', 'PrimaryOwner', [], true, 'तुम्ही पक्कं करायचं बाकी'],
    ])('%s', (_who, role, authorities, byYou, second) => {
        render(<FarmContext.Provider value={seat(role, authorities)}>{feedCard({ byYou })}</FarmContext.Provider>);
        expect(screen.getByTestId('card-wait-second')).toHaveTextContent(new RegExp(`^${second}$`));
        expect(screen.getAllByTestId('card-wait')).toHaveLength(1);
    });

    it('no farm known yet: fail closed - nobody is told the note waits for HIM', () => {
        render(feedCard());
        expect(screen.getByTestId('card-wait-second')).toHaveTextContent(/^मंजुरीची वाट$/);
    });

    it('a checked note: the green chip only, no band; on the speaker\'s phone it says it was approved, never by a name it does not hold', () => {
        render(<FarmContext.Provider value={seat('Worker')}>{feedCard({ statusTone: 'approved', checkedByOther: true, byYou: true, verifiedBy: 'mukadam-2' })}</FarmContext.Provider>);
        expect(screen.getByTestId('card-status')).toHaveTextContent(/^मंजूर केलं$/);
        expect(screen.queryByTestId('card-wait')).toBeNull();
        expect(screen.getByTestId('log-list-item').textContent).not.toContain('अज्ञात');
    });

    it('the owner\'s phone keeps today\'s chip on a checked note', () => {
        render(<FarmContext.Provider value={seat('PrimaryOwner')}>{feedCard({ statusTone: 'approved', checkedByOther: true, verifiedBy: 'owner-1' })}</FarmContext.Provider>);
        expect(screen.getByTestId('card-status')).toHaveTextContent(/^तपासलं$/);
        expect(screen.queryByTestId('card-wait')).toBeNull();
    });
});
