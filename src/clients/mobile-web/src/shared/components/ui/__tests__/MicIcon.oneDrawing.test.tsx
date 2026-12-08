// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026: "keep mic icon identical across all screens, which is there on
 * the log screen") — ONE mic drawing. The sweep reads the source: a screen that brings in another mic, or draws its own, fails here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Mic } from '../MicIcon';

afterEach(cleanup);

const SRC = resolve(__dirname, '../../../..');
const sources = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
});
const offenders = (bad: (text: string) => boolean): string[] => sources(SRC)
    .filter(path => !path.endsWith('MicIcon.tsx') && bad(readFileSync(path, 'utf8')))
    .map(path => relative(SRC, path).split('\\').join('/'));

describe('the one mic', () => {
    it('is the log screen\'s drawing: the capsule, the cup and the stem', () => {
        const { container } = render(<Mic />);
        const svg = container.querySelector('svg')!;
        expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
        expect(svg.getAttribute('stroke')).toBe('currentColor');
        expect(svg.getAttribute('stroke-width')).toBe('2');
        expect(svg.getAttribute('aria-hidden')).toBe('true');
        const rect = svg.querySelector('rect')!;
        expect(['x', 'y', 'width', 'height', 'rx'].map(a => rect.getAttribute(a))).toEqual(['9', '3', '6', '11', '3']);
        expect(svg.querySelector('path')!.getAttribute('d')).toBe('M5 11a7 7 0 0 0 14 0M12 18v3');
    });

    it('takes a size, a class and a weight, as the places that use it ask', () => {
        const { container } = render(<Mic size={42} className="text-white" strokeWidth={2.4} />);
        const svg = container.querySelector('svg')!;
        expect([svg.getAttribute('width'), svg.getAttribute('height'), svg.getAttribute('class'), svg.getAttribute('stroke-width')])
            .toEqual(['42', '42', 'text-white', '2.4']);
    });

    it('no screen brings in another mic', () => {
        const lucideMic = /import\s+(?:type\s+)?\{[^}]*(?<![\w])(?:Mic|Mic2|MicVocal)(?![\w])[^}]*\}\s+from\s+'lucide-react'/;
        expect(offenders(text => lucideMic.test(text))).toEqual([]);
    });

    it('no screen draws a mic of its own', () => {
        const ownDrawing = /width="6" height="11"|M12 1a3 3 0 0 0-3 3|M12 2a3 3 0 0 0-3 3|M19 10v2a7 7 0 0 1-14 0v-2/;
        expect(offenders(text => ownDrawing.test(text))).toEqual([]);
    });
});
