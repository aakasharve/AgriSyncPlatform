// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Register S10 (4 Dec) - the गाव, तालुका and जिल्हा boxes of "माझी ओळख" have a real label: a <label for> tied to the box's id, so a
 * screen reader, a browser's form tools and a tap on the word all find the box. The three boxes never share an id.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PlaceBox, type PlaceKind } from '../PlaceBox';
import { identityWords } from '../identityWords';

afterEach(cleanup);

const three = (language: 'mr' | 'en') => {
    const words = identityWords(language);
    const boxes: ReadonlyArray<readonly [PlaceKind, string]> = [['village', words.village], ['taluka', words.taluka], ['district', words.district]];
    render(<>{boxes.map(([kind, label]) => (
        <PlaceBox key={kind} kind={kind} testId={`id-${kind}`} label={label} required value={null} language={language} words={words}
            data={null} dataState="idle" onNeedData={vi.fn()} onPick={vi.fn()} />
    ))}</>);
    return boxes;
};

describe.each(['mr', 'en'] as const)('the place boxes are named (%s)', language => {
    it('each box has its own <label for>, and the label says which box it is', async () => {
        const boxes = three(language);
        const ids = new Set<string>();
        for (const [kind, label] of boxes) {
            const input = screen.getByTestId(`id-${kind}-input`) as HTMLInputElement;
            expect(input.id, kind).not.toBe('');
            ids.add(input.id);
            const tied = document.querySelector<HTMLLabelElement>(`label[for="${input.id}"]`);
            expect(tied, kind).not.toBeNull();
            expect(tied).toHaveTextContent(label);
            expect(screen.getByRole('textbox', { name: label })).toBe(input);
            expect(input).toHaveAttribute('aria-required', 'true');
            // A tap on the word puts the cursor in its own box.
            await userEvent.setup().click(tied as HTMLLabelElement);
            expect(input).toHaveFocus();
        }
        expect(ids.size).toBe(3);
    });
});
