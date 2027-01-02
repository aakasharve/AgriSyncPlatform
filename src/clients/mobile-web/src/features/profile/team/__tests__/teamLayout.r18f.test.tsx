// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 phone test: "माझी टीम page still has misaligned UI elements and overlapping elements") - the
 * team page at a 360 px phone. Class contracts only (jsdom draws no layout); every word on it stays as it was.
 *   - the page's cards share one shape (radius, border, padding): the farm code card, each person's card, the named-workers card;
 *   - on a person's card the "can do" line sits with the role and plot lines, before the rows that open a choice;
 *   - "बदला" is a full-width button like the rows above it;
 *   - प्रयोग: the line under the switch starts where the switch's words start; the "not known" box is drawn like the other rows;
 *   - a date field never spills out of its box (Android's date control at 360 px);
 *   - in the team's plot choice the number grid has 4 columns (5 gave 49 px boxes at 360 px; a 3-digit number did not fit). Other
 *     pages keep their 5.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LabourPermission } from '../../data/labourPermissionsClient';

vi.mock('../../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));

import { TeamPersonCard } from '../TeamPersonCard';
import { FarmCodeCard } from '../FarmCodeCard';
import { ExperimentStartRow } from '../ExperimentStartRow';
import { AuthoritySwitches } from '../AuthoritySwitches';
import { PlotScopePicker } from '../PlotScopePicker';
import { TEAM_CARD_SHAPE } from '../teamModel';
import { PlotSelector } from '../../../context/components/PlotSelector';

const row = (over: Partial<LabourPermission> = {}): LabourPermission => ({
    userId: 'shankar', role: 'Mukadam', status: 'Active', canManageLabourRecords: false, hasExplicitGrant: false,
    source: 'NotGranted', isGrantEditable: true, labourGrantExpiresAtUtc: null, permissions: [],
    authorities: [], plotScope: 'AllPlots', ...over,
});
const classesOf = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/);
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

afterEach(cleanup);

describe('माझी टीम at 360 px: one shape for every card', () => {
    it('the farm code card, a person\'s card and the named-workers card share the radius, border and padding', () => {
        const shape = TEAM_CARD_SHAPE.split(/\s+/);
        expect(shape).toEqual(expect.arrayContaining(['rounded-3xl', 'border-2', 'p-3.5']));
        render(<><FarmCodeCard code="K7M2QP" /><ul><TeamPersonCard row={row()} name="शंकर" isYou={false} rights={{ canDecide: false, canChangeRole: false }} busy={false}
            onChangePreset={vi.fn()} onSuspend={vi.fn()} onRestore={vi.fn()} onRemove={vi.fn()} /></ul></>);
        for (const id of ['farm-code-card', 'team-person-shankar']) {
            expect(classesOf(screen.getByTestId(id))).toEqual(expect.arrayContaining(shape));
            expect(classesOf(screen.getByTestId(id))).not.toContain('p-6');
        }
        // the named-workers card (it reads the farm's workers from the server): the same shape in its source
        const workers = readFileSync(resolve(process.cwd(), 'src/features/profile/components/FarmWorkersCard.tsx'), 'utf-8');
        expect(workers).toMatch(/data-testid="farm-workers-card" className=\{`\$\{TEAM_CARD_SHAPE\}/);
        expect(workers).not.toMatch(/farm-workers-card"[^>]*\bp-6\b/);
    });
});

describe('माझी टीम at 360 px: a person\'s card', () => {
    const draw = () => render(
        <ul>
            <TeamPersonCard row={row({ userId: 'ramu', role: 'Worker' })} name="रामू" isYou={false} rights={{ canDecide: true, canChangeRole: true }} busy={false}
                plotAccess={{ value: { plotScope: 'AllPlots' }, farmPlots: [], onSave: vi.fn() }}
                workKindsAccess={{ value: null, onSave: vi.fn() }}
                experimentStart={{ always: false, value: false, onChange: vi.fn() }}
                onChangePreset={vi.fn()} onSuspend={vi.fn()} onRestore={vi.fn()} onRemove={vi.fn()} />
        </ul>,
    );

    it('the "can do" line sits right with the role and plot lines, before the kinds and experiment rows', () => {
        draw();
        const role = screen.getByTestId('team-person-role');
        const plots = screen.getByTestId('plot-scope-ramu');
        const can = screen.getByTestId('team-person-can');
        expect(before(role, plots)).toBe(true);
        expect(before(plots, can)).toBe(true);
        expect(before(can, screen.getByTestId('work-kinds-ramu'))).toBe(true);
        expect(before(can, screen.getByTestId('experiment-start-ramu'))).toBe(true);
    });

    it('"बदला" is a full-width button like the rows above it (not a short pill under them)', () => {
        draw();
        const change = screen.getByTestId('team-change-ramu');
        expect(change).toHaveTextContent('बदला');
        expect(classesOf(change)).toEqual(expect.arrayContaining(['flex', 'w-full', 'justify-center']));
    });
});

describe('माझी टीम at 360 px: प्रयोग, the date field and the plot grid', () => {
    it('the line under the प्रयोग switch starts where the switch\'s words start (px-3)', () => {
        render(<ExperimentStartRow memberId="ramu" access={{ always: false, value: true, onChange: vi.fn() }} busy={false} role="Worker" name="रामू" />);
        const sub = screen.getByTestId('experiment-start-sub-ramu');
        expect(classesOf(sub)).toContain('px-3');
        expect(classesOf(sub)).not.toContain('px-1');
    });

    it('the "not known" box is drawn like the other rows: its title row as tall, its words wrap beside the mark', () => {
        render(<ExperimentStartRow memberId="ramu" access={{ always: false, value: null, onChange: vi.fn() }} busy={false} role="Worker" name="रामू" />);
        const box = screen.getByTestId('experiment-start-ramu');
        expect(classesOf(box)).toEqual(expect.arrayContaining(['rounded-2xl', 'bg-white', 'px-3', 'ring-1', 'ring-stone-300']));
        const title = screen.getByTestId('experiment-start-title-ramu');
        expect(classesOf(title)).toEqual(expect.arrayContaining(['flex', 'min-h-[48px]', 'items-center', 'gap-2']));
        expect(classesOf(title.querySelector('[data-part="label"]'))).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
        // inside the box the line under the title is not indented a second time
        expect(classesOf(screen.getByTestId('experiment-start-sub-ramu'))).not.toContain('px-3');
    });

    it('a date field never spills out of its box', () => {
        render(<AuthoritySwitches memberId="ramu" access={{ authorities: [], saving: false, onChange: vi.fn() }} />);
        fireEvent.click(screen.getByTestId('authority-TakeAttendance-ramu'));
        const date = screen.getByTestId('authority-TakeAttendance-date-ramu');
        expect(classesOf(date)).toEqual(expect.arrayContaining(['block', 'w-full', 'min-w-0', 'max-w-full']));
    });

    it('the team\'s plot choice draws 4 columns; the selector elsewhere keeps 5', () => {
        const plots = Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, name: `G${i + 101}` }));
        render(<PlotScopePicker memberId="ramu" value={{ plotScope: 'ChosenPlots', plotIds: [] }} busy={false}
            farmPlots={plots.map(p => ({ ...p, crop: { id: 'grape', name: 'द्राक्ष', iconName: 'Grape' } }))} onSave={vi.fn()} />);
        fireEvent.click(screen.getByTestId('plot-scope-row-ramu'));
        const grid = document.querySelector('[data-testid^="plot-scope-grid-"]');
        expect(grid).not.toBeNull();
        expect(classesOf(grid)).toContain('grid-cols-4');
        expect(classesOf(grid)).not.toContain('grid-cols-5');
        cleanup();
        render(<PlotSelector plots={plots} chosen={[]} onChange={vi.fn()} testIds={{ plot: id => `x-${id}`, grid: 'x-grid' }} />);
        expect(classesOf(screen.getByTestId('x-grid'))).toEqual(expect.arrayContaining(['grid-cols-5', 'max-[339px]:grid-cols-4']));
    });
});
