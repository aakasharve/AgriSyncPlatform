/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov (item 1) - the owner looking at a product the library holds more than once was told "मालक पाहतील" (the owner will
 * look). He IS the owner: he reads the existing "नक्की कुठलं ते सांगा". Everyone else reads the line as before.
 */
import { describe, expect, it } from 'vitest';
import { inputWords } from '../../../../../domain/inputs/inputWords';
import type { ProductAnswerKit } from '../ProductCard';
import { ambiguousWords, statusWords } from '../ProductRows';
import { resultCopy } from '../resultCopy';

const kit = (canCheck: boolean) => ({ canCheck, nameOfUser: () => 'रमेश' }) as unknown as ProductAnswerKit;
const AMBIGUOUS = { kind: 'ambiguous', photo: false } as const;

describe('the line for a name the library holds more than once', () => {
    it('the owner (the one who checks records): "नक्की कुठलं ते सांगा", never "मालक पाहतील"', () => {
        const mr = statusWords(AMBIGUOUS, kit(true), 'mr');
        expect(mr?.text).toBe('नक्की कुठलं ते सांगा');
        expect(mr?.text).not.toContain('मालक पाहतील');
        expect(mr).toMatchObject({ tone: 'text-stone-600', icon: 'help' });
        expect(ambiguousWords(true, 'mr')).toBe(inputWords('mr').ambiguous);
        expect(ambiguousWords(true, undefined)).not.toContain('मालक पाहतील');

        const en = statusWords(AMBIGUOUS, kit(true), 'en');
        expect(en?.text).toBe('Say which one exactly');
        expect(en?.text).not.toContain('the owner will look');
    });

    it('someone who is not the owner still reads the line as before', () => {
        expect(statusWords(AMBIGUOUS, kit(false), 'mr')?.text).toBe('लायब्ररीत एकापेक्षा जास्त जुळले — मालक पाहतील');
        expect(ambiguousWords(false, 'mr')).toBe(resultCopy('mr').ambiguousLine);
    });

    it('a kept photo says so for both', () => {
        const photo = { kind: 'ambiguous', photo: true } as const;
        expect(statusWords(photo, kit(true), 'mr')?.text).toBe('फोटो ठेवला');
        expect(statusWords(photo, kit(false), 'mr')?.text).toBe('फोटो ठेवला');
    });
});
