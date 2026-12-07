/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov (item 1) - the sorter returned "Sulfur" / "सल्फर" and the library, which prints the ingredient as "Sulphur" /
 * "सल्फर (गंधक)", knew neither. Both halves of an "X (Y)" ingredient name and the other spelling are names of that ingredient now, under
 * the SAME ingredient rule as before (several holders = ambiguous: he is asked which, nothing is picked for him).
 */
import { describe, expect, it } from 'vitest';
import { getProduct, ingredientNamesOf, matchProduct } from '../inputCatalog';

const SULPHUR_PRODUCTS = ['p-sulphur-55-16-sc', 'p-sulphur-80-wdg', 'p-sulphur-80-wp'];
const SULPHUR_MIXTURE = 'p-tebuconazole-10-sulphur-65-wg';

describe('the names an ingredient is known by', () => {
    it('both halves of "X (Y)", and the other spelling of sulphur', () => {
        expect(ingredientNamesOf('सल्फर (गंधक)')).toEqual(['सल्फर (गंधक)', 'सल्फर', 'गंधक']);
        expect(ingredientNamesOf('Sulphur')).toEqual(['sulphur', 'sulfur']);
        expect(ingredientNamesOf('Homobrassinolide (HBR)')).toEqual(['homobrassinolide (hbr)', 'homobrassinolide', 'hbr']);
        expect(ingredientNamesOf('Mancozeb')).toEqual(['mancozeb']);
        expect(ingredientNamesOf(null)).toEqual([]);
    });

    it('a bracket that only qualifies the name is not a name of the ingredient', () => {
        expect(ingredientNamesOf('जिब्रेलिक ॲसिड (टेक्निकल)')).toEqual(['जिब्रेलिक ॲसिड (टेक्निकल)', 'जिब्रेलिक ॲसिड']);
        expect(matchProduct('टेक्निकल').state).toBe('notFound');
        expect(matchProduct('technical').state).toBe('notFound');
    });
});

describe('matchProduct - the sulphur names', () => {
    const printed = matchProduct('Sulphur');

    it('"Sulphur" itself is unchanged: ambiguous; the three sulphur products and the one mixture from the guide first, then those from the register', () => {
        expect(printed.state).toBe('ambiguous');
        expect(printed.productId).toBeNull();
        expect(printed.candidateIds.slice(0, 4)).toEqual([...SULPHUR_PRODUCTS, SULPHUR_MIXTURE]);
        for (const id of printed.candidateIds) expect(getProduct(id)?.activeIngredients.some(a => a.en === 'Sulphur'), id).toBe(true);
    });

    it.each(['Sulfur', 'sulfur', 'सल्फर', 'गंधक', 'सल्फर (गंधक)'])('"%s" answers exactly as "Sulphur" does, with the 3 sulphur products among its candidates', (name) => {
        const m = matchProduct(name);
        expect(m.state).toBe('ambiguous');
        expect(m.productId).toBeNull();
        expect(m.candidateIds).toEqual(printed.candidateIds);
        expect(m.candidateIds.slice(0, 3)).toEqual(SULPHUR_PRODUCTS);
    });

    it('a brand still finds its one product, and a near spelling is still not found (exact match only)', () => {
        expect(matchProduct('Sulfex')).toEqual({ state: 'found', productId: 'p-sulphur-80-wp', candidateIds: ['p-sulphur-80-wp'] });
        expect(matchProduct('Sulfer').state).toBe('notFound');
        expect(matchProduct('सल्फ').state).toBe('notFound');
    });
});
