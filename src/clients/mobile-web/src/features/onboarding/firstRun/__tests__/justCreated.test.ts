// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec). The note "this farm was made in THIS first run":
 * only that farm is congratulated on the farm-ready screen. It holds a farm id and nothing else, lasts for the app session,
 * and a blocked store never breaks the first run (the screen then simply does not congratulate).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFarmJustCreated, noteFarmJustCreated, peekFarmJustCreated } from '../justCreated';

beforeEach(() => { window.sessionStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); window.sessionStorage.clear(); });

describe('justCreated', () => {
    it('is empty until a farm is made', () => {
        expect(peekFarmJustCreated()).toBeNull();
    });

    it('notes the id of the farm just made, reads it back without consuming it, and clears it', () => {
        noteFarmJustCreated('farm-77');
        expect(peekFarmJustCreated()).toBe('farm-77');
        expect(peekFarmJustCreated()).toBe('farm-77');
        clearFarmJustCreated();
        expect(peekFarmJustCreated()).toBeNull();
    });

    it('keeps only the latest farm id, and stores nothing but the id (no name, no number)', () => {
        noteFarmJustCreated('farm-1');
        noteFarmJustCreated('farm-2');
        expect(peekFarmJustCreated()).toBe('farm-2');
        const stored = Object.keys(window.sessionStorage).map(k => window.sessionStorage.getItem(k));
        expect(stored).toEqual(['farm-2']);
    });

    it('a blocked store never throws: nothing is noted, nothing is read, nothing is cleared', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
        expect(() => noteFarmJustCreated('farm-1')).not.toThrow();
        expect(peekFarmJustCreated()).toBeNull();
        expect(() => clearFarmJustCreated()).not.toThrow();
    });
});
