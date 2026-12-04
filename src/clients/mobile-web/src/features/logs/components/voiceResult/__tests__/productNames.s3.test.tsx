// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3) - the product is named by what HE said
 * (`rawProductName`) first; the library's name stands under it, only when it says something else and only in the
 * screen's own language.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../../i18n/LanguageContext', () => {
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => k });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { appreciationText } from '../../../../../domain/dfes/appreciation';
import type { DailyLog } from '../../../../../types';
import { libraryLabelOf, productBoxesOf, productName } from '../productModel';
import { ProductBoxCard } from '../ProductRows';
import { partEntriesOf } from '../resultModel';

const log = (inputs: unknown[]): DailyLog => ({
    id: 'l', date: '2026-10-26', context: { selection: [] }, cropActivities: [], irrigation: [], labour: [], machinery: [], inputs,
} as unknown as DailyLog);
const spray = (over: Record<string, unknown>) => ({ id: 'in-1', method: 'Spray', type: 'pesticide', mix: [], ...over });
const itemOf = (over: Record<string, unknown>) => productBoxesOf(log([spray(over)]))[0].items[0];

afterEach(() => { cleanup(); lang.value = 'mr'; });

describe('his word first, the library name under it', () => {
    it('Marathi mode: his word is the name; the library\'s Marathi spelling stands under it when it differs', () => {
        const item = itemOf({ productName: 'Confidor', rawProductName: 'कॉन्फीडर' });

        expect(productName(item, 'mr')).toBe('कॉन्फीडर');
        expect(libraryLabelOf(item, 'mr')).toBe('कॉन्फिडॉर');
    });

    it('nothing is added when the library says the same word, or has no name in this language', () => {
        expect(libraryLabelOf(itemOf({ productName: 'Confidor', rawProductName: 'कॉन्फिडॉर' }), 'mr')).toBe('');
        expect(libraryLabelOf(itemOf({ productName: 'Solomon', rawProductName: 'सिलोमन' }), 'mr')).toBe(''); // English letters never in Marathi mode
        expect(libraryLabelOf(itemOf({ productName: '0:52:34', rawProductName: '00:52:34' }), 'mr')).toBe(''); // the same grade
    });

    it('a label the library does not hold is never called its name', () => {
        expect(libraryLabelOf(itemOf({ productName: 'खत', rawProductName: 'ड्रिप खत' }), 'mr')).toBe('');
    });

    it('English mode: his word when he said it in English letters, else the library label; never Marathi letters', () => {
        const said = itemOf({ productName: 'Confidor', rawProductName: 'Confi dawa' });
        expect(productName(said, 'en')).toBe('Confi dawa');
        expect(libraryLabelOf(said, 'en')).toBe('Confidor');

        const marathi = itemOf({ productName: 'Confidor', rawProductName: 'कॉन्फीडर' });
        expect(productName(marathi, 'en')).toBe('Confidor');
        expect(libraryLabelOf(marathi, 'en')).toBe('');
    });

    it('the understood line names the product by his word, not by an English label that Marathi mode would drop', () => {
        const [entry] = partEntriesOf(log([spray({ productName: 'Solomon', rawProductName: 'सिलोमन' })]), 'mr');

        expect(entry.value).toBe('सिलोमन');
    });

    it('a mix keeps his word for each product', () => {
        const [entry] = partEntriesOf(log([spray({ mix: [{ id: 'm1', productName: 'Solomon', rawProductName: 'सिलोमन' }, { id: 'm2', productName: 'Bavistin', rawProductName: 'बाविस्तीन' }] })]), 'mr');

        expect(entry.value).toBe('सिलोमन, बाविस्तीन');
    });

    it('the product row shows both, his word large and the library name small', () => {
        render(<ProductBoxCard box={productBoxesOf(log([spray({ productName: 'Confidor', rawProductName: 'कॉन्फीडर' })]))[0]} />);

        const row = screen.getByTestId('vr-product-row');
        expect(row.textContent?.indexOf('कॉन्फीडर')).toBeLessThan(row.textContent?.indexOf('कॉन्फिडॉर') ?? -1);
        expect(screen.getByTestId('vr-prow-library')).toHaveTextContent('लायब्ररीतलं नाव: कॉन्फिडॉर');
        expect(row.textContent).not.toMatch(/[A-Za-z]/);
    });

    it('the line of praise names the product as he said it', () => {
        const text = appreciationText({ cropActivities: [], irrigation: [], labour: [], machinery: [], inputs: [spray({ productName: 'Solomon', rawProductName: 'सिलोमन' })] } as never, 'mr');

        expect(JSON.stringify(text)).toContain('सिलोमन');
        expect(JSON.stringify(text)).not.toContain('Solomon');
    });
});
