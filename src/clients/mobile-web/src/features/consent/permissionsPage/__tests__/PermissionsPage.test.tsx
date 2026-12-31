// @vitest-environment jsdom
// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A; R1 item 02)
//
// The founder's V6c-A, pinned, with his 7 Dec change: one plain text; the three optional switches OFF when the page opens
// and the words SAY so; 10 Dec (pilot lane B1): they are shown ONCE, and the end of the page has one footer with two
// buttons of the same size - "turn all three on and continue" and "I have read this, continue" - there is no second step;
// no percentage anywhere; a grey button that only scrolls until the end has been on screen;
// "नको" sends nothing; one language at a time; and the hash covers exactly what is drawn.

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PermissionsPage from '../PermissionsPage';
import { permissionsPageWords } from '../permissionsPageWords';
import { canonicalPermissionsPageText } from '../permissionsPageNotice';
import { AI_SERVICE_EN, AI_SERVICE_MR, PAGE_NOTICE_VERSION } from '../../gate/consentNotice';

// FIS R1 (D-207): the page must never ask the phone for the notification permission; the plugin is watched here.
const notify = vi.hoisted(() => ({ requestPermissions: vi.fn(), checkPermissions: vi.fn() }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: notify }));

vi.mock('../../../legal/LegalDocumentView', () => ({
    default: ({ doc }: { doc: string }) => <div data-testid={`legal-${doc}`}>doc</div>,
}));

afterEach(cleanup);

/** Gives the scroll box a real-looking size: content 2000 px tall in a 600 px window. */
function sizeScrollBox(scrollTop = 0): HTMLElement {
    const el = screen.getByTestId('permissions-page-scroll');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: scrollTop });
    fireEvent.scroll(el);
    return el;
}

function renderPage(over: Partial<React.ComponentProps<typeof PermissionsPage>> = {}) {
    const props = {
        language: 'mr' as const,
        onLanguage: vi.fn(),
        recording: false,
        onAccept: vi.fn(),
        onDecline: vi.fn(),
        ...over,
    };
    render(<PermissionsPage {...props} />);
    return props;
}

const IDS = ['voicePlayback', 'improvement', 'reminders'] as const;
const ALL_ON = { voicePlayback: true, improvement: true, reminders: true };
const ALL_OFF = { voicePlayback: false, improvement: false, reminders: false };

describe('7 Dec: switches OFF by default, and the words say so', () => {
    it('all three switches are OFF when the page opens', () => {
        renderPage();
        for (const id of IDS) expect(screen.getByTestId(`permissions-switch-${id}`)).toHaveAttribute('aria-checked', 'false');
        for (const id of IDS) expect(canonicalPermissionsPageText('mr')).toContain(`switch:${id}:default-off`);
        expect(canonicalPermissionsPageText('mr')).not.toContain('default-on');
    });

    it('says they are off and that he can go on with all of them off', () => {
        renderPage();
        const mr = permissionsPageWords('mr');
        expect(screen.getByTestId('permissions-page-switches-off')).toHaveTextContent(mr.switchesOff);
        expect(mr.switchesOff).toBe('खालची तिन्ही बटणं आत्ता बंद आहेत. हवं तेच चालू करा. सगळी बंद ठेवूनही पुढे जाता येतं.');
        expect(permissionsPageWords('en').switchesOff).toBe('All three switches below are off. Turn on only what you want. You can continue with all of them off.');
    });

    it('shows no percentage anywhere (founder: no % sign)', () => {
        renderPage();
        sizeScrollBox(700);
        expect(screen.getByTestId('permissions-page').textContent).not.toMatch(/%/);
        expect(canonicalPermissionsPageText('mr')).not.toMatch(/%/);
    });
});

describe('10 Dec: the switches are shown once; the end of the page has one footer with two buttons', () => {
    it('there is no second step: the page never draws the step that showed the switches again', async () => {
        const props = renderPage();
        sizeScrollBox(1400);
        expect(screen.queryByTestId('permissions-turn-on')).toBeNull();
        // the three switches exist exactly once, on the page
        for (const id of IDS) expect(screen.getAllByTestId(`permissions-switch-${id}`)).toHaveLength(1);
        await userEvent.click(screen.getByTestId('permissions-page-go'));
        expect(screen.queryByTestId('permissions-turn-on')).toBeNull();
        for (const id of IDS) expect(screen.getAllByTestId(`permissions-switch-${id}`)).toHaveLength(1);
        // the one tap is the whole answer
        expect(props.onAccept).toHaveBeenCalledTimes(1);
    });

    it('before the end: ONE grey button and "नको"; the two real buttons and the record line are not there yet', () => {
        renderPage();
        sizeScrollBox(0);
        expect(screen.getByTestId('permissions-page-go')).toHaveAttribute('data-ready', 'no');
        expect(screen.queryByTestId('permissions-page-all')).toBeNull();
        expect(screen.queryByTestId('permissions-page-records')).toBeNull();
        expect(screen.getByTestId('permissions-page-no')).toBeInTheDocument();
    });

    it('at the end: the record line, "turn all three on and continue", "मी वाचलं, पुढे चला", and "नको"', () => {
        renderPage();
        sizeScrollBox(1400);
        const mr = permissionsPageWords('mr');
        expect(screen.getByTestId('permissions-page-records')).toHaveTextContent('कोणतंही हिरवं बटण दाबलं की वापराच्या अटी आणि मुख्य संमती नोंदवली जाते.');
        expect(screen.getByTestId('permissions-page-all')).toHaveTextContent(mr.turnOn.all);
        expect(screen.getByTestId('permissions-page-all')).toHaveTextContent('तिन्ही चालू करा आणि पुढे चला');
        expect(screen.getByTestId('permissions-page-go')).toHaveTextContent('मी वाचलं, पुढे चला');
        expect(screen.getByTestId('permissions-page-no')).toHaveTextContent('नको');
    });

    it('"turn all three on and continue" accepts with all three on, in one tap', async () => {
        const props = renderPage();
        sizeScrollBox(1400);
        await userEvent.click(screen.getByTestId('permissions-page-all'));
        expect(props.onAccept).toHaveBeenCalledTimes(1);
        expect(props.onAccept).toHaveBeenCalledWith(ALL_ON);
        expect(props.onDecline).not.toHaveBeenCalled();
    });

    it('"मी वाचलं, पुढे चला" accepts with every switch OFF (nothing turns on without a tap that says so)', async () => {
        const props = renderPage();
        sizeScrollBox(1400);
        await userEvent.click(screen.getByTestId('permissions-page-go'));
        expect(props.onAccept).toHaveBeenCalledTimes(1);
        expect(props.onAccept).toHaveBeenCalledWith(ALL_OFF);
        expect(props.onDecline).not.toHaveBeenCalled();
    });

    it('one switch turned on by him on the page is kept by "मी वाचलं, पुढे चला"', async () => {
        const props = renderPage();
        await userEvent.click(screen.getByTestId('permissions-switch-improvement'));
        sizeScrollBox(1400);
        await userEvent.click(screen.getByTestId('permissions-page-go'));
        expect(props.onAccept).toHaveBeenCalledWith({ ...ALL_OFF, improvement: true });
    });

    it('the two buttons are the same size: never a hidden link', () => {
        renderPage();
        sizeScrollBox(1400);
        for (const id of ['permissions-page-all', 'permissions-page-go']) {
            const cls = screen.getByTestId(id).className;
            expect(cls).toContain('w-full');
            expect(cls).toContain('min-h-[56px]');
            expect(cls).toContain('text-[17px]');
        }
    });

    it('scrolling back up keeps both buttons (the end has been on screen)', () => {
        renderPage();
        const box = sizeScrollBox(1400);
        box.scrollTop = 100;
        fireEvent.scroll(box);
        expect(screen.getByTestId('permissions-page-all')).toBeInTheDocument();
        expect(screen.getByTestId('permissions-page-go')).toHaveAttribute('data-ready', 'yes');
    });

    it('while the acceptance is being written BOTH buttons are held and a tap does nothing', async () => {
        const props = { language: 'mr' as const, onLanguage: vi.fn(), recording: false, onAccept: vi.fn(), onDecline: vi.fn() };
        const view = render(<PermissionsPage {...props} />);
        sizeScrollBox(1400);
        view.rerender(<PermissionsPage {...props} recording />);
        expect(screen.getByTestId('permissions-page-all')).toBeDisabled();
        expect(screen.getByTestId('permissions-page-go')).toBeDisabled();
        expect(screen.getByTestId('permissions-page-go')).toHaveTextContent(permissionsPageWords('mr').saving);
        await userEvent.click(screen.getByTestId('permissions-page-all'));
        await userEvent.click(screen.getByTestId('permissions-page-go'));
        expect(props.onAccept).not.toHaveBeenCalled();
    });

    it('the consent sentence no longer assumes a man, and the acceptance line names both buttons', () => {
        const mr = permissionsPageWords('mr');
        expect(mr.statement).toContain('माझी संमती आहे.');
        expect(mr.statement).not.toContain('देतो');
        expect(mr.acceptanceMeaning).toContain('“तिन्ही चालू करा आणि पुढे चला”');
        expect(mr.acceptanceMeaning).not.toContain('पुढची पायरी');
        expect(permissionsPageWords('en').acceptanceMeaning).not.toContain('the step after it');
    });

    it.each(['mr', 'en'] as const)('every line of the footer in %s is in the hashed text, and no line of the old step is', (language) => {
        renderPage({ language });
        sizeScrollBox(1400);
        const canonical = canonicalPermissionsPageText(language);
        const w = permissionsPageWords(language);
        for (const id of ['records', 'all', 'go', 'no']) {
            const text = (screen.getByTestId(`permissions-page-${id}`).textContent ?? '').trim();
            expect(text).not.toBe('');
            expect(canonical).toContain(text);
        }
        // The step is not drawn, so its lines are not asserted to the server either.
        for (const gone of [w.turnOn.title, w.turnOn.note, w.turnOn.keepPicked, w.turnOn.records]) expect(canonical).not.toContain(gone);
    });

    it('one language at a time in the footer lines', () => {
        const mr = permissionsPageWords('mr');
        const en = permissionsPageWords('en');
        for (const line of [mr.footRecords, mr.turnOn.all, mr.go, mr.no]) expect(line).not.toMatch(/[A-Za-z]/);
        for (const line of [en.footRecords, en.turnOn.all, en.go, en.no]) expect(line).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('FIS R1 (D-207): the third switch, reminders on observation days', () => {
    it('page shows three switches', () => {
        renderPage();
        const ids = permissionsPageWords('mr').switches.map((s) => s.id);
        expect(ids).toEqual([...IDS]);
        expect(permissionsPageWords('mr').switches[2].title).toBe('निरीक्षणाच्या दिवशी फोनवर आठवण');
        expect(permissionsPageWords('en').switches[2].title).toBe('A reminder on the phone on observation days');
    });

    it('one language at a time, no emoji and no AI wording on the reminder switch', () => {
        for (const language of ['mr', 'en'] as const) {
            const s = permissionsPageWords(language).switches[2];
            const text = `${s.title} ${s.body}`;
            expect(text).not.toMatch(/\bAI\b|एआय/);
            expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
            if (language === 'mr') expect(text).not.toMatch(/[A-Za-z]/);
        }
    });

    it('neither the page nor its buttons ever trigger the OS prompt', async () => {
        const props = renderPage();
        sizeScrollBox(1400);
        await userEvent.click(screen.getByTestId('permissions-page-all'));
        expect(props.onAccept).toHaveBeenCalledWith(ALL_ON);
        expect(notify.requestPermissions).not.toHaveBeenCalled();
        expect(notify.checkPermissions).not.toHaveBeenCalled();
    });
});

describe('V6c-A: the button is grey until the end has been on screen', () => {
    it('grey "शेवटपर्यंत वाचा" at the top: a tap scrolls on and accepts nothing', async () => {
        const props = renderPage();
        const box = sizeScrollBox(0);
        box.scrollBy = vi.fn();
        const go = screen.getByTestId('permissions-page-go');
        expect(go).toHaveAttribute('data-ready', 'no');
        expect(go).toHaveTextContent('शेवटपर्यंत वाचा');
        await userEvent.click(go);
        expect(props.onAccept).not.toHaveBeenCalled();
        expect(box.scrollBy).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('permissions-page-bar')).toHaveAttribute('data-reached', 'no');
    });

    it('at the end the grey button gives way to "मी वाचलं, पुढे चला" (and the other); scrolling back up keeps it', async () => {
        const props = renderPage();
        const box = sizeScrollBox(0);
        box.scrollTop = 1400; // max = 2000 - 600
        fireEvent.scroll(box);
        const go = screen.getByTestId('permissions-page-go');
        expect(go).toHaveAttribute('data-ready', 'yes');
        expect(go).toHaveTextContent('मी वाचलं, पुढे चला');
        expect(screen.getByTestId('permissions-page-bar')).toHaveAttribute('data-reached', 'yes');

        box.scrollTop = 200;
        fireEvent.scroll(box);
        expect(go).toHaveAttribute('data-ready', 'yes');

        expect(props.onAccept).not.toHaveBeenCalled(); // reaching the end records nothing
        await userEvent.click(go);
        expect(props.onAccept).toHaveBeenCalledTimes(1);
    });

    it('while the acceptance is being written the grey button is held (no second tap)', async () => {
        const props = renderPage({ recording: true });
        sizeScrollBox(1400);
        const go = screen.getByTestId('permissions-page-go');
        expect(go).toBeDisabled();
        expect(go).toHaveTextContent(permissionsPageWords('mr').saving);
        await userEvent.click(go);
        expect(props.onAccept).not.toHaveBeenCalled();
    });

    it('"नको" declines and accepts nothing, at any point', async () => {
        const props = renderPage();
        sizeScrollBox(0);
        await userEvent.click(screen.getByTestId('permissions-page-no'));
        expect(props.onDecline).toHaveBeenCalledTimes(1);
        expect(props.onAccept).not.toHaveBeenCalled();
        expect(screen.getByText(permissionsPageWords('mr').noLine)).toBeInTheDocument();
    });
});

describe('one language at a time, and the hash covers exactly what is drawn', () => {
    it('Marathi mode: the language switch asks for English; the page is drawn in Marathi', async () => {
        const props = renderPage();
        expect(screen.getByRole('heading', { name: 'परवानग्या आणि गोपनीयता' })).toBeInTheDocument();
        await userEvent.click(screen.getByTestId('permissions-page-lang-en'));
        expect(props.onLanguage).toHaveBeenCalledWith('en');
    });

    it('English mode: the page\'s own lines are English', () => {
        renderPage({ language: 'en' });
        expect(screen.getByRole('heading', { name: 'Permissions and privacy' })).toBeInTheDocument();
        const en = permissionsPageWords('en');
        for (const line of [en.readAll, en.switchesOff, en.earlierChoiceStays, en.statement, en.age, en.noLine, en.notNow, ...en.whoSees]) {
            expect(line).not.toMatch(/[ऀ-ॿ]/);
        }
        expect(screen.getByTestId('permissions-page-go')).toHaveTextContent('Read to the end');
    });

    it.each(['mr', 'en'] as const)('every text line drawn in %s is in the hashed text', (language) => {
        renderPage({ language });
        const canonical = canonicalPermissionsPageText(language);
        const body = screen.getByTestId('permissions-page-text');
        const nodes = Array.from(body.querySelectorAll('h2, p, span, button'))
            .filter((el) => el.children.length === 0)
            .map((el) => (el.textContent ?? '').trim())
            .filter(Boolean);
        expect(nodes.length).toBeGreaterThan(15);
        for (const text of nodes) expect(canonical).toContain(text);
        for (const id of ['go', 'no'] as const) {
            expect(canonical).toContain((screen.getByTestId(`permissions-page-${id}`).textContent ?? '').trim());
        }
    });

    it.each([['mr', AI_SERVICE_MR], ['en', AI_SERVICE_EN]] as const)(
        '7 Dec — [%s] the page names every company that handles his information, and hashes it under the new version',
        (language, sentence) => {
            renderPage({ language });
            expect(screen.getByTestId('permissions-page-companies').textContent).toBe(sentence);
            const canonical = canonicalPermissionsPageText(language);
            expect(canonical).toContain(sentence);
            expect(canonical).toContain(`notice-version:${PAGE_NOTICE_VERSION}`);
            expect(PAGE_NOTICE_VERSION).toBe('notice-2026-12-10.1');
            expect(canonical).not.toContain('notice-2026-11-30.1');
            for (const company of ['Sarvam AI', 'OpenAI', 'Google Gemini', 'MSG91', 'Tomorrow.io']) expect(canonical).toContain(company);
            // one company per line on the screen, not one run-on paragraph
            expect(screen.getByTestId('permissions-page-companies').className).toContain('whitespace-pre-line');
        });

    it('the Terms and the Privacy Policy open in place and come back to the page', async () => {
        renderPage();
        await userEvent.click(screen.getByTestId('permissions-page-terms'));
        expect(screen.getByTestId('legal-terms')).toBeInTheDocument();
        expect(screen.queryByTestId('permissions-page-text')).toBeNull();
        await userEvent.click(screen.getByTestId('permissions-page-doc-back')); // r18 W10.1: the one back strip at the bottom
        expect(screen.getByTestId('permissions-page-text')).toBeInTheDocument();
    });
});
