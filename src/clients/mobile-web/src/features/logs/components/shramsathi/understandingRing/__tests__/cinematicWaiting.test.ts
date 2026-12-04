// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (4 Dec 2026): the waiting core is the approved screen 4's
 * (result-v12-final, `.bz-core`): the word "समजलं" with its count empty. No number, dash or total is written until the real answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountCinematicRing, type CineData } from '../cinematicEngine';

const written: string[] = [];
const gradient = { addColorStop: () => undefined };
/** A canvas that draws nothing and remembers every word written on it. */
const paper = (): unknown => new Proxy({
    fillText: (text: string) => { written.push(String(text)); },
    measureText: () => ({ width: 10 }),
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    createPattern: () => null,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
} as Record<string | symbol, unknown>, {
    get: (target, key) => (key in target ? target[key] : () => undefined),
    set: (target, key, value) => { target[key] = value; return true; },
});

const DATA: CineData = { nodes: [{ id: 'work', label: 'झालेली कामे', state: 'neutral' }, { id: 'labour', label: 'मजूर', state: 'neutral' }], score: 0, total: 2 };

/** jsdom never loads a picture: this one says at once that it could not, and the scene goes on without it. */
class NoPicture { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_value: string) { queueMicrotask(() => this.onerror?.()); } }
/** jsdom has no paths or matrices either. */
class FakePath { addPath() {} moveTo() {} lineTo() {} closePath() {} arc() {} ellipse() {} rect() {} bezierCurveTo() {} quadraticCurveTo() {} }

beforeEach(() => {
    written.length = 0;
    vi.stubGlobal('Path2D', FakePath);
    vi.stubGlobal('DOMMatrix', class {});
    vi.stubGlobal('Image', NoPicture);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => paper()) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const draw = async (waiting: boolean) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const scene = mountCinematicRing(host, DATA, { waiting, autoplay: false, haptics: false, sound: false });
    await scene.ready;
    for (const at of [500, 2000, 5000, 9000]) scene.seek(at);
    scene.destroy();
    return host;
};

/** What the score drum writes: a dash, digits, or "/ total". */
const COUNT = /^[\s/–0-9०-९]+$|[0-9०-९]\s*\/|\/\s*[0-9०-९]|भाग/;

describe('the cinematic brain while it waits', () => {
    it('writes the part names and "समजलं" in the core, and no number at all', async () => {
        await draw(true);
        expect(written.join(' ')).toContain('मजूर');
        expect(written).toContain('समजलं');
        expect(written.filter(w => COUNT.test(w))).toEqual([]);
    });

    it('control: the result scene writes its count under the word', async () => {
        await draw(false);
        expect(written).toContain('समजलं');
        expect(written.filter(w => COUNT.test(w)).length).toBeGreaterThan(0);
    });
});
