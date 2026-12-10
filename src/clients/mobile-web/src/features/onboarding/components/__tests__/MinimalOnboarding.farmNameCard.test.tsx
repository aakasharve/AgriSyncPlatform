// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - repair R3 lane S2, the founder's pick V6a-B (27 Nov; R1 plan §05-§06),
 * shortened 10 Dec (pilot lane B1, the approved startup drawing). "माझं शेत सुरू करायचं" opens ONE card:
 *   - "तुमच्या शेताचं नाव काय आहे?", one field, one button "शेत तयार करा" (the same server call as before);
 *   - once the server answered "created", the first run goes STRAIGHT on: there is no second congratulation card here any
 *     more (the gold "अभिनंदन!", the farm's board and the first question are one "farm ready" screen,
 *     pages/onboarding/__tests__/FirstRecordCard.farmReady.test.tsx);
 *   - the id of the farm just made is noted for that screen, so only a farm made in THIS first run is congratulated;
 *   - never "मालक" on the card; a failed save keeps the card with the honest reason and no hand-over;
 *   - a farm the server says it had made BEFORE (`wasAlreadyBootstrapped`) goes straight on and is not noted as new.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
    calls: [] as unknown[][],
    impl: (..._a: unknown[]): Promise<unknown> => Promise.resolve({}),
    english: false,
}));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useOptionalLanguage: () => (h.english ? { language: 'en', setLanguage: () => undefined, t: (k: string) => k } : undefined),
}));
vi.mock('../../qr/inviteApi', () => ({
    bootstrapFirstFarm: (...a: unknown[]) => { h.calls.push(a); return h.impl(...a); },
    isInviteApiError: (v: unknown) => typeof v === 'object' && v !== null && 'error' in v && 'status' in v,
}));
vi.mock('../../../../pages/onboarding/DawnScene', () => ({ default: () => null }));

import MinimalOnboarding from '../MinimalOnboarding';
import { clearFarmJustCreated, peekFarmJustCreated } from '../../firstRun/justCreated';

const CREATED = { farmId: 'f-new', farmName: 'आर्वे शेती', farmCode: 'ABC123', ownerAccountId: 'o', subscription: null, wasAlreadyBootstrapped: false };

beforeEach(() => {
    clearFarmJustCreated();
    h.calls = [];
    h.impl = () => Promise.resolve(CREATED);
    h.english = false;
});
afterEach(cleanup);

function openCard(extra: Partial<React.ComponentProps<typeof MinimalOnboarding>> = {}) {
    const props = { isOpen: true, onComplete: vi.fn(), onJoinViaQr: vi.fn(), onBack: vi.fn(), ...extra };
    render(<MinimalOnboarding {...props} />);
    fireEvent.click(screen.getByTestId('door-own-farm'));
    return props;
}
const nameField = () => screen.getByRole('textbox');
const latinWords = (el: HTMLElement) => (el.textContent ?? '').match(/[A-Za-z]{3,}/g);

describe('V6a-B card 1: the farm name', () => {
    it('asks ONE question with ONE field and ONE button, and claims nothing about owning', () => {
        openCard();
        const card = screen.getByTestId('first-farm-create');
        expect(screen.getByTestId('farm-name-question')).toHaveTextContent('तुमच्या शेताचं नाव काय आहे?');
        expect(screen.getAllByRole('textbox')).toHaveLength(1);
        expect(nameField()).toHaveAttribute('placeholder', 'उदा. रामू पाटील शेत');
        expect(nameField()).toHaveAttribute('maxLength', '120');
        // The field is named by the question (a screen reader hears what to type).
        expect(screen.getByRole('textbox', { name: 'तुमच्या शेताचं नाव काय आहे?' })).toBeInTheDocument();
        expect(screen.queryByLabelText('तुमचे नाव')).toBeNull();
        expect(card.textContent).not.toMatch(/मालक/);
        expect(latinWords(card)).toBeNull();
        const submit = screen.getByTestId('first-farm-create-submit');
        expect(submit).toHaveTextContent('शेत तयार करा');
        expect(submit).toBeDisabled();
        fireEvent.change(nameField(), { target: { value: '   ' } });
        expect(submit).toBeDisabled();
        fireEvent.change(nameField(), { target: { value: 'आर्वे शेती' } });
        expect(submit).toBeEnabled();
    });

    it('saves through the same server call, with the farm name only', async () => {
        const p = openCard();
        fireEvent.change(nameField(), { target: { value: '  आर्वे शेती ' } });
        fireEvent.click(screen.getByTestId('first-farm-create-submit'));
        await waitFor(() => expect(p.onComplete).toHaveBeenCalledTimes(1));
        expect(h.calls).toEqual([['आर्वे शेती']]);
    });

    it('while the server has not answered: "सुरू होत आहे…", no second tap, and nothing handed on yet', async () => {
        let answer: (v: unknown) => void = () => undefined;
        h.impl = () => new Promise(resolve => { answer = resolve; });
        const p = openCard();
        fireEvent.change(nameField(), { target: { value: 'आर्वे शेती' } });
        fireEvent.click(screen.getByTestId('first-farm-create-submit'));
        const submit = screen.getByTestId('first-farm-create-submit');
        expect(submit).toHaveTextContent('सुरू होत आहे…');
        expect(submit).toBeDisabled();
        fireEvent.click(submit);
        expect(h.calls).toHaveLength(1);
        expect(screen.queryByText('अभिनंदन!')).toBeNull();
        expect(p.onComplete).not.toHaveBeenCalled();
        expect(peekFarmJustCreated()).toBeNull();
        await act(async () => { answer(CREATED); });
        expect(p.onComplete).toHaveBeenCalledTimes(1);
    });
});

describe('after the server said "created": straight on, no second card here (10 Dec)', () => {
    it('hands the SERVER\'s farm on at once and notes its id for the farm-ready screen', async () => {
        h.impl = () => Promise.resolve({ ...CREATED, farmName: 'आर्वे शेती (सर्व्हर)' });
        const p = openCard();
        fireEvent.change(nameField(), { target: { value: 'आर्वे शेती' } });
        fireEvent.click(screen.getByTestId('first-farm-create-submit'));
        await waitFor(() => expect(p.onComplete).toHaveBeenCalledTimes(1));
        expect(p.onComplete).toHaveBeenCalledWith(expect.objectContaining({ farmId: 'f-new', farmName: 'आर्वे शेती (सर्व्हर)' }));
        expect(peekFarmJustCreated()).toBe('f-new');
        for (const id of ['farm-ready', 'farm-ready-heading', 'farm-ready-start', 'farm-nameboard']) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.queryByText('अभिनंदन!')).toBeNull();
    });

    it('a failed save: the card stays with the honest reason and what he typed - nothing handed on, nothing noted', async () => {
        h.impl = () => Promise.reject(new TypeError('Failed to fetch'));
        const p = openCard();
        fireEvent.change(nameField(), { target: { value: 'आर्वे शेती' } });
        fireEvent.click(screen.getByTestId('first-farm-create-submit'));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('शेत तयार करता आलं नाही. इंटरनेट तपासून पुन्हा प्रयत्न करा.');
        expect(screen.queryByText('अभिनंदन!')).toBeNull();
        expect(nameField()).toHaveValue('आर्वे शेती');
        expect(screen.getByTestId('first-farm-create-submit')).toHaveTextContent('शेत तयार करा');
        expect(p.onComplete).not.toHaveBeenCalled();
        expect(peekFarmJustCreated()).toBeNull();
        // Typing again clears the reason.
        fireEvent.change(nameField(), { target: { value: 'आर्वे शेती २' } });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a farm the server had ALREADY made goes straight on and is not noted as new (never congratulated)', async () => {
        h.impl = () => Promise.resolve({ ...CREATED, wasAlreadyBootstrapped: true });
        const p = openCard();
        fireEvent.change(nameField(), { target: { value: 'आर्वे शेती' } });
        fireEvent.click(screen.getByTestId('first-farm-create-submit'));
        await waitFor(() => expect(p.onComplete).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('अभिनंदन!')).toBeNull();
        expect(peekFarmJustCreated()).toBeNull();
    });

    it('the card\'s "मागे" goes back to the two doors', () => {
        openCard();
        fireEvent.click(screen.getByRole('button', { name: 'मागे' }));
        expect(screen.getByTestId('first-farm-doors')).toBeInTheDocument();
    });

    it('in English (chosen on स्वागत) the card is English only', async () => {
        h.english = true;
        h.impl = () => Promise.resolve({ ...CREATED, farmName: 'Arve farm' });
        const p = openCard();
        expect(screen.getByTestId('farm-name-question')).toHaveTextContent("What is your farm's name?");
        expect(screen.getByTestId('first-farm-create-submit')).toHaveTextContent('Create the farm');
        expect(screen.getByTestId('first-farm-create').textContent).not.toMatch(/[ऀ-ॿ]/);
        fireEvent.change(nameField(), { target: { value: 'Arve farm' } });
        fireEvent.click(screen.getByTestId('first-farm-create-submit'));
        await waitFor(() => expect(p.onComplete).toHaveBeenCalledTimes(1));
    });
});
