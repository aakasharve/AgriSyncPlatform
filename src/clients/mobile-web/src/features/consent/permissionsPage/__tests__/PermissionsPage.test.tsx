// @vitest-environment jsdom
// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A; R1 item 02)
//
// The founder's V6c-A, pinned, with his 7 Dec change: one plain text; the three optional switches OFF when the page opens
// and the words SAY so; after the green button one more step offers to turn them on, with a "not now" of the same size
// that still starts the app; no percentage anywhere; a grey button that only scrolls until the end has been on screen;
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

/** Reads to the end and taps the green button. */
async function readAndGo(): Promise<void> {
    sizeScrollBox(1400);
    await userEvent.click(screen.getByTestId('permissions-page-go'));
}

/** The step's own box (the three cards), sized like the page's and scrolled to `scrollTop`. */
function sizeStepBox(scrollTop = 1400): HTMLElement {
    const el = screen.getByTestId('permissions-turn-on-scroll');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: scrollTop });
    fireEvent.scroll(el);
    return el;
}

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

describe('7 Dec: one step offers to turn them on before the app starts', () => {
    it('the green button opens the step and records nothing yet', async () => {
        const props = renderPage();
        await readAndGo();
        expect(screen.getByTestId('permissions-turn-on')).toBeInTheDocument();
        expect(screen.getByRole('dialog')).toHaveAccessibleName(permissionsPageWords('mr').turnOn.title);
        expect(props.onAccept).not.toHaveBeenCalled();
    });

    it('"turn all three on" goes on with all three on', async () => {
        const props = renderPage();
        await readAndGo();
        sizeStepBox();
        await userEvent.click(screen.getByTestId('permissions-turn-on-all'));
        expect(props.onAccept).toHaveBeenCalledTimes(1);
        expect(props.onAccept).toHaveBeenCalledWith(ALL_ON);
    });

    it('"turn all three on" waits until the third card has been on screen; the refusal works from the start', async () => {
        const props = renderPage();
        await readAndGo();
        const box = sizeStepBox(0);
        box.scrollBy = vi.fn();
        const all = screen.getByTestId('permissions-turn-on-all');
        expect(all).toHaveAttribute('data-ready', 'no');
        expect(all).toHaveTextContent(permissionsPageWords('mr').readFirst); // grey, it only scrolls on, and says so
        await userEvent.click(all);
        expect(props.onAccept).not.toHaveBeenCalled();
        expect(box.scrollBy).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('permissions-turn-on-skip')).toBeEnabled();
        box.scrollTop = 1400;
        fireEvent.scroll(box);
        expect(all).toHaveAttribute('data-ready', 'yes');
        expect(all).toHaveTextContent(permissionsPageWords('mr').turnOn.all);
    });

    it('beside the buttons: going on records the main consent; the three choices are separate', async () => {
        renderPage();
        await readAndGo();
        expect(screen.getByTestId('permissions-turn-on-records')).toHaveTextContent('पुढे नेणारं कोणतंही बटण दाबलं की वापराच्या अटी मान्य होतात आणि मागच्या पानावरची मुख्य संमती नोंदवली जाते. वरच्या तीन गोष्टी वेगळ्या आहेत: तुम्ही चालू कराल त्याच चालू होतात.');
        expect(permissionsPageWords('en').turnOn.records).toBe('Whichever button takes you on accepts the Terms of Use and records your main consent from the previous page. The three choices above are separate: only what you turn on is turned on.');
        expect(permissionsPageWords('mr').acceptanceMeaning).toContain('पुढची पायरी आली तर ती पूर्ण केल्यावर');
        expect(permissionsPageWords('en').acceptanceMeaning).toContain('finishing the step after it if one is shown');
    });

    it('under the title: what he turned on before is still on', async () => {
        renderPage();
        await readAndGo();
        expect(screen.getByTestId('permissions-turn-on-note')).toHaveTextContent('आधी चालू केलेलं असेल तर ते इथे बंद दिसलं तरी चालूच आहे.');
        expect(permissionsPageWords('en').turnOn.note).toContain('Anything you turned on before is still on, even if it shows off here.');
    });

    it('the plain refusal still starts the app, with all three off', async () => {
        const props = renderPage();
        await readAndGo();
        const skip = screen.getByTestId('permissions-turn-on-skip');
        expect(skip).toHaveTextContent('नको, पुढे चला');
        expect(skip.textContent).not.toContain('आत्ता');
        await userEvent.click(skip);
        expect(props.onAccept).toHaveBeenCalledTimes(1);
        expect(props.onAccept).toHaveBeenCalledWith(ALL_OFF);
        expect(props.onDecline).not.toHaveBeenCalled();
    });

    it('the refusal is as big as "turn on": never a hidden link', async () => {
        renderPage();
        await readAndGo();
        for (const id of ['permissions-turn-on-all', 'permissions-turn-on-skip']) {
            const cls = screen.getByTestId(id).className;
            expect(cls).toContain('w-full');
            expect(cls).toContain('min-h-[56px]');
            expect(cls).toContain('text-[17px]');
        }
    });

    it('one can be picked alone on the step; the second button then says it keeps his pick', async () => {
        const props = renderPage();
        await readAndGo();
        await userEvent.click(screen.getByTestId('permissions-switch-improvement'));
        const skip = screen.getByTestId('permissions-turn-on-skip');
        expect(skip).toHaveTextContent(permissionsPageWords('mr').turnOn.keepPicked);
        await userEvent.click(skip);
        expect(props.onAccept).toHaveBeenCalledWith({ ...ALL_OFF, improvement: true });
    });

    it('all three already turned on by him on the page: no step, straight on', async () => {
        const props = renderPage();
        for (const id of IDS) await userEvent.click(screen.getByTestId(`permissions-switch-${id}`));
        await readAndGo();
        expect(screen.queryByTestId('permissions-turn-on')).toBeNull();
        expect(props.onAccept).toHaveBeenCalledWith(ALL_ON);
    });

    it('"back" on the step returns to the page, still read, and declines nothing', async () => {
        const props = renderPage();
        await readAndGo();
        await userEvent.click(screen.getByTestId('permissions-turn-on-back'));
        expect(screen.queryByTestId('permissions-turn-on')).toBeNull();
        expect(screen.getByTestId('permissions-page-go')).toHaveAttribute('data-ready', 'yes');
        expect(props.onDecline).not.toHaveBeenCalled();
        expect(props.onAccept).not.toHaveBeenCalled();
    });

    it('while the acceptance is being written both buttons are held', async () => {
        const props = { language: 'mr' as const, onLanguage: vi.fn(), recording: false, onAccept: vi.fn(), onDecline: vi.fn() };
        const view = render(<PermissionsPage {...props} />);
        await readAndGo();
        view.rerender(<PermissionsPage {...props} recording />);
        expect(screen.getByTestId('permissions-turn-on-all')).toBeDisabled();
        expect(screen.getByTestId('permissions-turn-on-skip')).toBeDisabled();
        expect(screen.getByTestId('permissions-turn-on')).toHaveTextContent(permissionsPageWords('mr').saving);
    });

    it.each(['mr', 'en'] as const)('every line of the step in %s is in the hashed text', async (language) => {
        renderPage({ language });
        await readAndGo();
        const canonical = canonicalPermissionsPageText(language);
        const nodes = Array.from(screen.getByTestId('permissions-turn-on').querySelectorAll('h2, p, span, button'))
            .filter((el) => el.children.length === 0)
            .map((el) => (el.textContent ?? '').trim())
            .filter(Boolean);
        expect(nodes.length).toBeGreaterThan(8);
        for (const text of nodes) expect(canonical).toContain(text);
        expect(canonical).toContain(permissionsPageWords(language).turnOn.keepPicked);
    });

    it('one language at a time, and a plain "no"', () => {
        const mr = permissionsPageWords('mr').turnOn;
        const en = permissionsPageWords('en').turnOn;
        for (const line of Object.values(mr)) expect(line).not.toMatch(/[A-Za-z]/);
        for (const line of Object.values(en)) expect(line).not.toMatch(/[ऀ-ॿ]/);
        expect(en.notNow).toBe('No, continue');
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

    it('neither the page nor the step ever triggers the OS prompt', async () => {
        const props = renderPage();
        await readAndGo();
        sizeStepBox();
        await userEvent.click(screen.getByTestId('permissions-turn-on-all'));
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

    it('at the end it turns into "मी वाचलं, पुढे चला"; scrolling back up keeps it', async () => {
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
        expect(screen.getByTestId('permissions-turn-on')).toBeInTheDocument();
    });

    it('while the acceptance is being written the button is held (no second tap)', async () => {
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
            expect(PAGE_NOTICE_VERSION).toBe('notice-2026-12-07.4');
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
        await userEvent.click(screen.getByRole('button', { name: /परवानग्या आणि गोपनीयता/ }));
        expect(screen.getByTestId('permissions-page-text')).toBeInTheDocument();
    });
});
