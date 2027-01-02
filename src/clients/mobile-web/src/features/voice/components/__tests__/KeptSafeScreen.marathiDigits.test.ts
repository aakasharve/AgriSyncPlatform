/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3: Marathi mode = Marathi digits on the kept-safe screen and the home waiting line)
 */
import { describe, expect, it } from 'vitest';
import { keptSafeWords } from '../KeptSafeScreen';

describe('kept-safe words in Marathi use Marathi digits', () => {
    it('the home waiting line', () => {
        const w = keptSafeWords('mr');
        expect(w.waiting(1)).toBe('१ नोंद इंटरनेटची वाट पाहत आहे');
        expect(w.waiting(3)).toBe('३ नोंदी इंटरनेटची वाट पाहत आहेत');
    });

    it('the recording length', () => {
        expect(keptSafeWords('mr').length('00:12')).toBe('००:१२ चा आवाज');
    });

    it('English keeps 0-9', () => {
        expect(keptSafeWords('en').waiting(1)).toBe('1 note is waiting for the internet');
    });
});
