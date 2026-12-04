// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (4 Dec 2026): the waiting core is the approved screen 4's
 * (result-v12-final, `.bz-core`): the word "समजलं" with its count empty. No number, dash or total is written until the real answer.
 * Register S8: the waiting scene is the approved screen 4's size, has no card of its own, and its brain is the pale one.
 */
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainWaiting } from '../BrainWaiting';
import { mountCinematicRing, type CineData } from '../cinematicEngine';

const written: { text: string; x: number; font: string }[] = [];
/** Whole-box paints (`fillRect` from the corner, the box's full width and height). */
const boxPaints: number[] = [];
/** Pictures painted on a canvas: which drawing (its markup) and how wide, in the scene's own px. */
const painted: { art: string; w: number }[] = [];
const baked = new WeakMap<object, string>();
const gradient = { addColorStop: () => undefined };

/** jsdom never loads a picture: this one says at once that it did, and remembers its drawing. */
class Picture {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    art = '';
    set src(value: string) { this.art = decodeURIComponent(value); queueMicrotask(() => this.onload?.()); }
}

/** A canvas that draws nothing and remembers what was written and painted on it. */
const paper = (owner: object): unknown => new Proxy({
    font: '',
    fillText(this: unknown, text: string, x: number) { written.push({ text: String(text), x, font: String((this as { font: string }).font) }); },
    fillRect: (x: number, y: number, w: number, h: number) => { if (x === 0 && y === 0 && w === 440 && h > 500) boxPaints.push(h); },
    drawImage: (image: object, _x: number, _y: number, w?: number) => {
        if (image instanceof Picture) { baked.set(owner, image.art); return; }
        const art = baked.get(image);
        if (art) painted.push({ art, w: w ?? 0 });
    },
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
const EIGHT: CineData = { nodes: Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, label: `भाग${'अआइईउऊएऐ'[i]}`, state: 'neutral' as const })), score: 0, total: 8 };

/** jsdom has no paths or matrices either. */
class FakePath { addPath() {} moveTo() {} lineTo() {} closePath() {} arc() {} ellipse() {} rect() {} bezierCurveTo() {} quadraticCurveTo() {} }

beforeEach(() => {
    written.length = 0; boxPaints.length = 0; painted.length = 0;
    vi.stubGlobal('Path2D', FakePath);
    vi.stubGlobal('DOMMatrix', class {});
    vi.stubGlobal('Image', Picture);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((function (this: HTMLCanvasElement) { return paper(this); }) as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const mount = async (waiting: boolean, data: CineData = DATA) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const scene = mountCinematicRing(host, data, { waiting, autoplay: false, haptics: false, sound: false });
    await scene.ready;
    return { host, scene };
};
const draw = async (waiting: boolean) => {
    const { host, scene } = await mount(waiting);
    for (const at of [500, 2000, 5000, 9000]) scene.seek(at);
    scene.destroy();
    return host;
};
const words = () => written.map(w => w.text);

/** What the score drum writes: a dash, digits, or "/ total". */
const COUNT = /^[\s/–0-9०-९]+$|[0-9०-९]\s*\/|\/\s*[0-9०-९]|भाग/;
const fullColour = () => painted.filter(p => p.art.includes('ssbL'));
const paleBrain = () => painted.filter(p => p.art.includes('#F1F7F3') && !p.art.includes('ssbL'));

describe('the cinematic brain while it waits', () => {
    it('writes the part names and "समजलं" in the core, and no number at all', async () => {
        await draw(true);
        expect(words().join(' ')).toContain('मजूर');
        expect(words()).toContain('समजलं');
        expect(words().filter(w => COUNT.test(w))).toEqual([]);
    });

    it('control: the result scene writes its count under the word', async () => {
        await draw(false);
        expect(words()).toContain('समजलं');
        expect(words().filter(w => COUNT.test(w)).length).toBeGreaterThan(0);
    });

    // register S8 — the approved screen 4 (result-v12-final): the brain is pale until something is understood
    it('the brain is the pale one: its full-colour drawing is never painted while waiting', async () => {
        await draw(true);
        expect(paleBrain().length).toBeGreaterThan(0);
        expect(fullColour()).toHaveLength(0);
    });

    it('control: the result scene does paint the full-colour brain', async () => {
        await draw(false);
        expect(fullColour().length).toBeGreaterThan(0);
    });

    it('the drawing\'s sizes at 360 wide: a 482 view, the brain 118 alone then 64, "समजलं" at 16, the parts on a 130 ellipse', async () => {
        const { host, scene } = await mount(true, EIGHT);
        const canvas = host.querySelector('canvas') as HTMLCanvasElement;
        expect(canvas.height / canvas.width).toBeCloseTo(482 / 360, 2);
        const at360 = (logical: number) => (logical * 360) / 440;
        painted.length = 0; scene.seek(500);
        expect(Math.abs(at360(paleBrain()[0].w) - 118)).toBeLessThan(2.5);
        painted.length = 0; written.length = 0; scene.seek(9000);
        expect(Math.abs(at360(paleBrain()[0].w) - 64)).toBeLessThan(2);
        const core = written.find(w => w.text === 'समजलं') as { font: string };
        expect(Math.abs(at360(parseFloat(core.font.split(' ')[1])) - 16)).toBeLessThan(0.4);
        const xs = written.filter(w => w.text.startsWith('भाग')).map(w => w.x);
        expect(xs).toHaveLength(8);
        expect(Math.abs(at360(Math.max(...xs) - Math.min(...xs)) - 260)).toBeLessThan(8);
        scene.destroy();
    });

    it('no card of its own: nothing paints the whole box, and the card styling is switched off (and cleared on the way out)', async () => {
        const { host, scene } = await mount(true);
        scene.seek(5000);
        expect(host.classList.contains('ssc-waiting')).toBe(true);
        expect(boxPaints).toHaveLength(0);
        scene.destroy();
        expect(host.className).toBe('');
        const result = await mount(false);
        result.scene.seek(5000);
        expect(result.host.classList.contains('ssc-waiting')).toBe(false);
        expect(boxPaints.length).toBeGreaterThan(0);
        result.scene.destroy();
    });

    it('a phone that cannot give the canvas keeps the pale brain as a still picture', () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => { throw new Error('no canvas'); }) as never);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const view = render(createElement(BrainWaiting, { nodes: [] }));
        const still = view.container.querySelector('[data-brain="still"]') as HTMLElement;
        expect(still.innerHTML).toContain('#F1F7F3');
        expect(still.innerHTML).not.toContain('ssbL');
        expect(view.getByTestId('brain-waiting').className).toBe('');
    });
});
