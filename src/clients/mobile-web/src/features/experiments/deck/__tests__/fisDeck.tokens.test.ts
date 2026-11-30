// spec: farmer-experiments-fis-2026-11-30 (Task P4) - D-211a: the card motion is layered on the app's own tokens. fisDeck.css may hold no
// colour of its own (no hex, rgb or hsl) and no font-family; every radius is a --radius-* token (or a circle's 50%).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '..', 'fisDeck.css'), 'utf8');
const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('fisDeck.css', () => {
    it('fisDeck.css has no hex colour and no font-family', () => {
        expect(noComments).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(noComments).not.toMatch(/\b(rgba?|hsla?)\(/);
        expect(noComments).not.toMatch(/font-family/);
        expect(noComments).not.toMatch(/\bfont\s*:/);
    });

    it('every radius is a --radius-* token or a circle', () => {
        const radii = [...noComments.matchAll(/border-radius\s*:\s*([^;}]+)/g)].map(m => m[1].trim());
        expect(radii.length).toBeGreaterThan(0);
        for (const r of radii) expect(r).toMatch(/^(var\(--radius-[a-z]+\)|50%)$/);
    });

    it('holds the approved keyframes, all prefixed fis-, and the reduced-motion block', () => {
        for (const k of ['stepin', 'askin', 'glowy', 'pop', 'burst', 'conf', 'stampin', 'pnew', 'ring', 'wv', 'shinev', 'sheen', 'bob', 'hpin']) {
            expect(noComments).toContain(`@keyframes fis-${k}`);
        }
        expect([...noComments.matchAll(/@keyframes\s+([\w-]+)/g)].every(m => m[1].startsWith('fis-'))).toBe(true);
        expect(noComments).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*animation:\s*none\s*!important/);
    });
});
