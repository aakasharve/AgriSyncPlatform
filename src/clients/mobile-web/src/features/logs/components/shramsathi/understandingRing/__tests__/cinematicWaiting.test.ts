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
import { WAIT_FILL_FIRST_PASS, WAIT_FINISH_MS, waitArriveAt, waitFill, waitFlowEnd, waitPower, waitRound, waitSendAt } from '../cinematicWaiting';

const written: { text: string; x: number; y: number; font: string; ink: string }[] = [];
/** Whole-box paints (`fillRect` from the corner, the box's full width and height). */
const boxPaints: number[] = [];
/** Pictures painted on a canvas: which drawing (its markup) and how wide, in the scene's own px. */
const painted: { art: string; w: number }[] = [];
const baked = new WeakMap<object, string>();
/** Lines stroked and shapes filled (the paint in hand at that moment), dashed settings, straight segments and gradient colours. */
const stroked: { ink: string; cap: string }[] = [];
const filled: string[] = [];
/** The amber halo of the light going round: how strong, and where. */
const halos: { alpha: number; x: number; y: number }[] = [];
let round = { x: 0, y: 0 };
const dashed: number[][] = [];
const segments: { x0: number; y0: number; x1: number; y1: number }[] = [];
const stops: string[] = [];
let pen = { x: 0, y: 0 };
const gradient = { addColorStop: (_at: number, colour: string) => { stops.push(colour); } };
type Ink = { font: string; fillStyle: unknown; strokeStyle: unknown; lineCap: string };

/** jsdom never loads a picture: this one says at once that it did, and remembers its drawing. */
class Picture {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    art = '';
    set src(value: string) { this.art = decodeURIComponent(value); queueMicrotask(() => this.onload?.()); }
}

/** A canvas that draws nothing and remembers what was written and painted on it. */
const paper = (owner: object): unknown => new Proxy({
    font: '', fillStyle: '', strokeStyle: '', lineCap: 'butt',
    fillText(this: unknown, text: string, x: number, y: number) {
        const ink = this as Ink;
        written.push({ text: String(text), x, y, font: String(ink.font), ink: String(ink.fillStyle) });
    },
    stroke(this: unknown) { const ink = this as Ink; stroked.push({ ink: String(ink.strokeStyle), cap: ink.lineCap }); },
    arc: (x: number, y: number) => { round = { x, y }; },
    fill(this: unknown) {
        const ink = String((this as Ink).fillStyle);
        filled.push(ink);
        const amber = /^rgba\(245,196,81,([\d.]+)\)$/.exec(ink);
        if (amber && Number(amber[1]) > 0) halos.push({ alpha: Number(amber[1]), ...round });
    },
    setLineDash: (pattern: number[]) => { if (pattern.length) dashed.push(pattern); },
    moveTo: (x: number, y: number) => { pen = { x, y }; },
    lineTo: (x: number, y: number) => { segments.push({ x0: pen.x, y0: pen.y, x1: x, y1: y }); pen = { x, y }; },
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

const forget = () => { written.length = 0; stroked.length = 0; filled.length = 0; halos.length = 0; dashed.length = 0; segments.length = 0; stops.length = 0; };

beforeEach(() => {
    forget(); boxPaints.length = 0; painted.length = 0;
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

    // register S8 + founder 7 Dec 2026: the brain is pale until the first dots reach it, and from then on it fills with colour
    it('the brain is the pale one until the first dots reach it, and takes colour from then on', async () => {
        const { scene } = await mount(true, EIGHT);
        painted.length = 0; scene.seek(waitArriveAt(0, 0, 8) - 100);
        expect(paleBrain().length).toBeGreaterThan(0);
        expect(fullColour()).toHaveLength(0);
        painted.length = 0; scene.seek(waitArriveAt(0, 0, 8) + 400);
        expect(fullColour().length).toBeGreaterThan(0);
        scene.destroy();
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
        painted.length = 0; written.length = 0; scene.seek(4100);   // risen, before the first dots reach it (then it grows as it fills)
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

    // register S8, second round: the parts, ring, core, ground and names as the approved screen 4 paints them
    const frameAt = async (waiting: boolean, at: number, data: CineData = EIGHT) => {
        const { scene } = await mount(waiting, data);
        forget(); scene.seek(at);
        scene.destroy();
    };
    const inks = () => stroked.map(s => s.ink);

    it('no dashed line runs from a part to the ring', async () => {
        await frameAt(true, 5000);
        expect(dashed).toEqual([]);
    });

    it('control: the result scene does dash a line from each part', async () => {
        await frameAt(false, 5000);
        expect(dashed.length).toBeGreaterThanOrEqual(8);
    });

    it('white part discs with the thin pale rim, one flat ring band with round ends, and the drawing\'s core colours', async () => {
        await frameAt(true, 5000);
        expect(filled.filter(f => f === '#FFFFFF').length).toBeGreaterThanOrEqual(8);
        expect(inks().filter(i => i === 'rgba(230,236,231,1.000)').length).toBeGreaterThanOrEqual(6);
        const track = stroked.filter(s => s.ink === 'rgba(220,227,221,1.000)');
        expect(track).toHaveLength(8);
        expect(track.every(s => s.cap === 'round')).toBe(true);
        expect(inks().some(i => i.startsWith('rgba(206,214,208'))).toBe(false);
        expect(inks()).toContain('#E0EEE4');
        expect(stops).toContain('#EEF8F1');
    });

    it('control: the result scene keeps its own ring, discs and core', async () => {
        await frameAt(false, 5000);
        expect(inks()).toContain('rgba(206,214,208,1.000)');
        expect(inks().some(i => i.startsWith('rgba(220,227,221') || i.startsWith('rgba(230,236,231'))).toBe(false);
        expect(inks()).not.toContain('#E0EEE4');
        expect(stops).not.toContain('#EEF8F1');
    });

    /** The light set off 2500 ms in; `turn` counts its 230 ms steps from there. Looked at just before the next step. */
    const endOfTurn = (turn: number) => 2500 + turn * 230 + 229;
    /** Which of the eight parts the strongest halo is on (0 at the top, then clockwise), read from where it is painted. */
    const litPart = () => {
        const top = [...halos].sort((a, b) => b.alpha - a.alpha)[0];
        return (Math.round(Math.atan2((top.y - 298) / 2.71, (top.x - 220) / 2.2) / (Math.PI / 4)) + 10) % 8;
    };

    it('the light going round is an amber halo and rim on one part at a time', async () => {
        await frameAt(true, endOfTurn(8));
        expect(halos.filter(h => h.alpha > 0.28)).toHaveLength(1);
        expect(halos.filter(h => h.alpha <= 0.28).every(h => h.alpha < 0.05)).toBe(true);
        expect(inks().filter(i => /^rgba\(24[2-5],19[6-9],8\d,1\.000\)$/.test(i))).toHaveLength(1);
    });

    it('it steps to the next part every 230 ms, as screen 4 does', async () => {
        const { scene } = await mount(true, EIGHT);
        const seen = Array.from({ length: 10 }, (_, k) => { forget(); scene.seek(endOfTurn(8 + k)); return litPart(); });
        scene.destroy();
        expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1]);
    });

    /** Where every part name and the core's word are written, frame by frame. */
    const places = async (waiting: boolean) => {
        const { scene } = await mount(waiting, EIGHT);
        const frames = [5000, 6100, 7350, 9000].map(at => {
            forget(); scene.seek(at);
            return written.filter(w => w.text.startsWith('भाग') || w.text === 'समजलं').map(w => `${w.text} ${w.x.toFixed(2)} ${w.y.toFixed(2)}`).sort();
        });
        scene.destroy();
        return frames;
    };

    it('once risen the parts and the core stand still', async () => {
        const [first, ...later] = await places(true);
        expect(first).toHaveLength(9);
        later.forEach(frame => expect(frame).toEqual(first));
    });

    it('control: the result scene\'s parts still float', async () => {
        const [first, ...later] = await places(false);
        expect(later.some(frame => frame.join() !== first.join())).toBe(true);
    });

    it('where motion is switched off, the still picture puts the light on no part', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
        const { scene } = await mount(true, EIGHT);
        forget(); scene.play();
        await scene.ready;
        await Promise.resolve();
        scene.destroy();
        expect(words()).toContain('समजलं');             // the still was drawn
        expect(halos).toEqual([]);
        expect(filled.filter(f => f === '#FFFFFF').length).toBeGreaterThanOrEqual(8);
    });

    it('it is only ever motion while he waits: taken down, it asks for no further frame', async () => {
        const frames = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 7);
        const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
        const { scene } = await mount(true, EIGHT);
        scene.play();
        await scene.ready;
        await Promise.resolve();
        expect(frames).toHaveBeenCalled();
        const asked = frames.mock.calls.length;
        scene.destroy();
        expect(cancelled).toHaveBeenLastCalledWith(7);
        (frames.mock.calls[asked - 1][0] as FrameRequestCallback)(99_999);   // a frame already on its way draws nothing more
        expect(frames).toHaveBeenCalledTimes(asked);
    });

    it('the ground is the drawing\'s flat rows: eight lines straight across the foot of the view', async () => {
        await frameAt(true, 5000);
        const across = segments.filter(s => s.x0 === 0 && s.x1 === 440 && s.y0 === s.y1).map(s => (s.y0 * 360) / 440);
        const drawn = [352, 359.6, 370.4, 384.4, 401.6, 422, 445.6, 472.4];
        expect(across).toHaveLength(drawn.length);
        across.forEach((y, i) => expect(y).toBeCloseTo(drawn[i], 0));
    });

    it('control: the result scene\'s rows still recede in depth, not across the box', async () => {
        await frameAt(false, 5000);
        expect(segments.filter(s => s.x0 === 0 && s.x1 === 440 && s.y0 === s.y1)).toHaveLength(0);
    });

    it('part names are bold dark green, set where the drawing sets them', async () => {
        await frameAt(true, 9000);
        const names = written.filter(w => w.text.startsWith('भाग'));
        expect(names).toHaveLength(8);
        expect(names.every(n => n.font.startsWith('700 ') && n.ink === 'rgba(42,68,52,1.000)')).toBe(true);
        const core = written.find(w => w.text === 'समजलं') as { y: number };
        const from = (text: string) => (((written.find(w => w.text === text) as { y: number }).y - core.y) * 360) / 440;
        expect(Math.abs(from('भागअ') + 205)).toBeLessThan(6);       // the part at the top
        expect(Math.abs(from('भागउ') - 206)).toBeLessThan(6);       // the part at the foot
    });

    it('control: the result scene\'s names stay lighter', async () => {
        await frameAt(false, 9000);
        const names = written.filter(w => w.text.startsWith('भाग'));
        expect(names.length).toBeGreaterThan(0);
        expect(names.every(n => n.font.startsWith('600 '))).toBe(true);
    });

    // founder 7 Dec 2026: dots go from each part into the brain; the first pass always plays; while it waits longer the brain keeps
    // filling; full only with the real answer.
    it('each part sends in turn, at the result scene\'s own pace', () => {
        expect(Array.from({ length: 8 }, (_, k) => waitSendAt(k, 0, 8))).toEqual([3400, 3960, 4520, 5080, 5640, 6200, 6760, 7320]);
        expect(waitSendAt(0, 1, 8)).toBe(7880);                              // the turn simply carries on
        expect(waitRound(3399, 0, 8)).toBe(-1);
        expect(waitRound(7880, 0, 8)).toBe(1);
    });

    it('the fill only rises, is nearly full after the first pass, and never reaches full without the answer', () => {
        let last = -1;
        for (let t = 0; t <= 120_000; t += 100) { const p = waitPower(t, 8); expect(p).toBeGreaterThanOrEqual(last); last = p; }
        expect(waitPower(3000, 8)).toBe(0);
        expect(waitPower(waitFlowEnd(8), 8)).toBeCloseTo(WAIT_FILL_FIRST_PASS, 2);
        expect(waitPower(10 * 60_000, 8)).toBeLessThan(0.98);
        expect(waitFill(20_000 + WAIT_FINISH_MS, 8, 20_000)).toBeCloseTo(1, 6);
    });

    /** Dots in flight are small discs in the part's own colour (the parts here are green). */
    const dots = () => filled.filter(f => f === 'rgba(30,158,90,1.000)').length;

    it('no dot is in the air before the first part is called; then they fly', async () => {
        const { scene } = await mount(true, EIGHT);
        forget(); scene.seek(3300);
        expect(dots()).toBe(0);
        forget(); scene.seek(waitSendAt(0, 0, 8) + 500);
        expect(dots()).toBeGreaterThan(0);
        forget(); scene.seek(waitSendAt(3, 2, 8) + 500);                     // a long wait: they are still coming
        expect(dots()).toBeGreaterThan(0);
        scene.destroy();
    });

    /** Plays the scene with a hand on its frames; `answered` is what the app says. */
    const playing = async () => {
        const queue: FrameRequestCallback[] = [];
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { queue.push(cb); return queue.length; });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
        vi.spyOn(performance, 'now').mockReturnValue(10_000);
        const state = { answered: false };
        const signal = { begin: vi.fn(), answered: () => state.answered, full: vi.fn(), end: vi.fn() };
        const haptics = vi.fn();
        const host = document.createElement('div');
        document.body.appendChild(host);
        const scene = mountCinematicRing(host, EIGHT, { waiting: true, autoplay: true, haptics, sound: false, waitSignal: signal });
        await scene.ready;
        await Promise.resolve();
        const at = (ms: number) => queue[queue.length - 1](10_000 + ms);
        return { scene, signal, state, haptics, at };
    };

    it('an answer that comes early waits for the first pass to end, then the brain fills and says so once', async () => {
        const { scene, signal, state, at } = await playing();
        expect(signal.begin).toHaveBeenCalledWith(waitFlowEnd(8));
        at(2000); state.answered = true; at(2100);                           // the answer is here after about 2 s
        at(waitFlowEnd(8) - 200);
        expect(signal.full).not.toHaveBeenCalled();
        at(waitFlowEnd(8) + WAIT_FINISH_MS + 50); at(waitFlowEnd(8) + WAIT_FINISH_MS + 100);
        expect(signal.full).toHaveBeenCalledTimes(1);
        scene.destroy();
        expect(signal.end).toHaveBeenCalledTimes(1);
    });

    it('with no answer it never says full; with a late answer it fills straight away', async () => {
        const { scene, signal, state, at } = await playing();
        at(30_000);
        expect(signal.full).not.toHaveBeenCalled();
        state.answered = true; at(30_100); at(30_100 + WAIT_FINISH_MS + 20);
        expect(signal.full).toHaveBeenCalledTimes(1);
        scene.destroy();
    });

    it('a soft buzz as each part\'s dots arrive, and the closing one when it is full', async () => {
        const { scene, haptics, state, at } = await playing();
        for (let k = 0; k < 8; k++) at(waitArriveAt(k, 0, 8) + 10);
        expect(haptics.mock.calls.map(c => c[0])).toEqual(Array(8).fill('land'));
        state.answered = true; at(waitFlowEnd(8)); at(waitFlowEnd(8) + WAIT_FINISH_MS + 20);
        expect(haptics.mock.calls.at(-1)?.[0]).toBe('lock');
        scene.destroy();
    });

    it('where motion is switched off the app is never made to wait for the still picture', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
        const signal = { begin: vi.fn(), answered: () => false, full: vi.fn(), end: vi.fn() };
        const host = document.createElement('div');
        document.body.appendChild(host);
        const scene = mountCinematicRing(host, EIGHT, { waiting: true, autoplay: true, haptics: false, sound: false, waitSignal: signal });
        await scene.ready;
        await Promise.resolve();
        expect(signal.begin).not.toHaveBeenCalled();
        scene.destroy();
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
