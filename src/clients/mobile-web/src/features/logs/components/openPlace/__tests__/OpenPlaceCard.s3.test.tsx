// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3, D-204) - "which crop was this?": his own words,
 * the one crop → plot selector on his farm's real plots (the reading only marked), optional; "नक्की कुठलं ते सांगा" only
 * where a picker is there to answer it. Marathi mode is Marathi only.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => t(k, lang.value) });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { isOpenPlaceLog } from '../../../../../domain/logs/openPlace';
import { CANE, CROPS, G3, SOIL, mixedNote, save } from '../../../../../domain/logs/__tests__/openPlaceFixtures';
import { OpenPlaceCard } from '../OpenPlaceCard';

const open = () => save().find(isOpenPlaceLog)!;

afterEach(() => { cleanup(); lang.value = 'mr'; });

describe('the card of a record whose plot is not decided', () => {
    it('asks which crop, with his own words, and says the plot is not decided - in Marathi only', () => {
        const log = open();
        render(<OpenPlaceCard log={log} crops={CROPS} language="mr" onAnswer={vi.fn()} />);

        expect(screen.getByTestId('open-place-title')).toHaveTextContent('हे कोणत्या पिकाचं काम?');
        expect(screen.getByTestId('open-place-undecided')).toHaveTextContent('प्लॉट ठरलेला नाही');
        expect(screen.getAllByTestId('open-place-quote')[0]).toHaveTextContent(SOIL);
        expect(screen.getByTestId('open-place-choose')).toHaveTextContent('नक्की कुठलं ते सांगा');
        const card = screen.getByTestId(`open-place-${log.id}`);
        expect(card.textContent).not.toMatch(/[A-Za-z]/);
        expect(card.textContent).not.toContain('द्राक्ष 1');
    });

    it('he picks on his farm\'s real plots, in the one crop → plot steps', async () => {
        const log = open();
        const onAnswer = vi.fn(async () => undefined);
        render(<OpenPlaceCard log={log} crops={CROPS} language="mr" onAnswer={onAnswer} />);

        fireEvent.click(screen.getByTestId('open-place-choose'));
        fireEvent.click(screen.getByTestId('flow-crop-crop-s')); // a crop with one plot has it chosen by his tap (CTX-1)
        await act(async () => { fireEvent.click(screen.getByTestId('place-picker-choose')); });

        expect(onAnswer).toHaveBeenCalledTimes(1);
        expect(onAnswer).toHaveBeenCalledWith(log, expect.objectContaining({ selectedPlotIds: [CANE] }));
    });

    it('the reading is only marked on its plot, never chosen for him', () => {
        const log = save(mixedNote({
            cropActivities: [{ id: 'a', title: 'छाटणी', sourceText: 'तीन नंबरला छाटणी', placeSaid: 'तीन नंबरला', placeKind: 'otherPlace', targetPlotName: 'द्राक्ष 3' }],
            irrigation: [], inputs: [], labour: [],
        })).find(isOpenPlaceLog)!;
        render(<OpenPlaceCard log={log} crops={CROPS} language="mr" onAnswer={vi.fn()} />);

        fireEvent.click(screen.getByTestId('open-place-choose'));
        fireEvent.click(screen.getByTestId('flow-crop-crop-g'));

        expect(screen.getByTestId(`flow-plot-mark-${G3}`)).toHaveTextContent('साथीचा अंदाज');
        expect(screen.getByTestId(`flow-plot-${G3}`)).toHaveAttribute('aria-pressed', 'false');
    });

    it('closing the picker answers nothing: it is optional', () => {
        const onAnswer = vi.fn(async () => undefined);
        render(<OpenPlaceCard log={open()} crops={CROPS} language="mr" onAnswer={onAnswer} />);

        fireEvent.click(screen.getByTestId('open-place-choose'));
        fireEvent.click(screen.getByTestId('place-picker-back'));

        expect(screen.queryByTestId('place-picker')).toBeNull();
        expect(onAnswer).not.toHaveBeenCalled();
    });

    it('where he cannot answer, it states that the plot is not decided and asks nothing', () => {
        const log = open();
        render(<OpenPlaceCard log={log} crops={CROPS} language="mr" />);

        expect(screen.getByTestId('open-place-title')).toHaveTextContent('प्लॉट ठरलेला नाही');
        expect(screen.queryByTestId('open-place-choose')).toBeNull();
        expect(screen.getByTestId(`open-place-${log.id}`).textContent).not.toContain('नक्की कुठलं ते सांगा');
    });

    it('a failed save is said out loud and he can press again', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        render(<OpenPlaceCard log={open()} crops={CROPS} language="mr" onAnswer={vi.fn(async () => { throw new Error('disk full'); })} />);

        fireEvent.click(screen.getByTestId('open-place-choose'));
        fireEvent.click(screen.getByTestId('flow-crop-crop-s'));
        await act(async () => { fireEvent.click(screen.getByTestId('place-picker-choose')); });

        expect(screen.getByTestId('open-place-failed')).toHaveTextContent('बदल झाला नाही. पुन्हा करून बघा.');
        expect(screen.getByTestId('open-place-choose')).toBeEnabled();
        error.mockRestore();
    });

    it('English mode: the English words; his quoted words stay as he said them', () => {
        lang.value = 'en';
        render(<OpenPlaceCard log={open()} crops={CROPS} language="en" onAnswer={vi.fn()} />);

        expect(screen.getByTestId('open-place-title')).toHaveTextContent('Which crop was this?');
        expect(screen.getByTestId('open-place-choose')).toHaveTextContent('Tell us which one');
        expect(screen.getAllByTestId('open-place-quote')[0]).toHaveTextContent(SOIL);
    });
});
