// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b, founder 20 Nov "No, build it now"; register F305) - Setup, "पिकं आणि
 * प्लॉट": the owner makes, names, edits and removes a group of plots. Driven through the REAL save (`savePlotGroup`) over a fake-indexeddb
 * phone database; only the server's HTTP answer and the sync kick are faked. Online only and honest: nothing is shown saved that the server
 * did not accept.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import type { PlotDto } from '../../../infrastructure/api/dtos';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import type { CropProfile, Plot } from '../../../domain/types/farm.types';
import { CropGroups } from '../components/CropGroups';

vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(() => Promise.resolve()) } }));

const FARM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T0 = '2026-11-20T06:00:00.0000000Z';
const idOf = (n: number) => `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, '0')}`;
const [P1, P2, P3] = [idOf(1), idOf(2), idOf(3)];

type Spec = [id: string, name: string, groupName?: string];
const cropOf = (specs: Spec[]): CropProfile => ({
    id: 'grape', name: 'Grapes', iconName: 'Grape', color: 'bg-green-500',
    plots: specs.map(([id, name, groupName]) => ({ id, name, baseline: {}, schedule: {}, ...(groupName ? { groupName } : {}) }) as unknown as Plot),
}) as unknown as CropProfile;

async function hold(specs: Spec[]) {
    for (const [id, name, groupName] of specs) {
        const payload: PlotDto = { id, farmId: FARM, name, areaInAcres: 1, createdAtUtc: T0, modifiedAtUtc: T0, ...(groupName ? { groupName } : {}) };
        await getDatabase().plots.put({ id, farmId: FARM, payload, updatedAt: T0 });
    }
}

/** The server: accepts the label and answers the plot as it now is. */
let tick = 0;
const serve = () => vi.spyOn(agriSyncClient.http, 'put').mockImplementation((async (url: string, body: { groupName: string | null }) => {
    const plotId = url.split('/plots/')[1].split('/')[0];
    const held = (await getDatabase().plots.get(plotId))!.payload as PlotDto;
    tick += 1;
    return { status: 200, data: { ...held, groupName: body.groupName, modifiedAtUtc: `2026-11-20T07:00:${String(tick).padStart(2, '0')}.0000000Z` } };
}) as never);
const sent = (put: ReturnType<typeof serve>) => put.mock.calls.map(c => [String(c[0]).split('/plots/')[1].split('/')[0], (c[1] as { groupName: string | null }).groupName]);

const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });

async function mount(specs: Spec[], over: { canEdit?: boolean; language?: 'mr' | 'en' } = {}) {
    await hold(specs);
    return render(<CropGroups crop={cropOf(specs)} canEdit={over.canEdit ?? true} language={over.language ?? 'mr'} />);
}
const make = (name: string, plotIds: string[]) => {
    fireEvent.click(screen.getByTestId('group-make-grape'));
    fireEvent.change(screen.getByTestId('group-name-grape'), { target: { value: name } });
    for (const id of plotIds) fireEvent.click(screen.getByTestId(`group-plot-${id}`));
};
const save = () => fireEvent.click(screen.getByTestId('group-save-grape'));
const message = () => screen.getByTestId('group-message-grape');
const row = (name: string) => screen.getByTestId(`group-row-${name}`);

const THREE: Spec[] = [[P1, 'G1'], [P2, 'G2'], [P3, 'G3']];

beforeEach(async () => { await getDatabase().plots.clear(); setOnline(true); vi.mocked(backgroundSyncWorker.triggerNow).mockClear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); setOnline(true); });

describe('make and name a group', () => {
    it('name + ticked plots -> one save per plot; the group is listed from the server\'s answer and other screens are asked to refresh', async () => {
        const put = serve();
        await mount(THREE);
        expect(screen.getByTestId('group-make-grape')).toHaveTextContent('नवीन गट बनवा');
        make('  वरचा भाग ', [P1, P2]);
        save();
        await waitFor(() => expect(message()).toHaveTextContent('गट जतन झाला.'));
        expect(sent(put)).toEqual([[P1, 'वरचा भाग'], [P2, 'वरचा भाग']]);
        await waitFor(() => expect(row('वरचा भाग')).toHaveTextContent('G1, G2'));
        expect(row('वरचा भाग')).toHaveTextContent('२ प्लॉट');
        expect(screen.queryByTestId('group-editor-grape')).toBeNull();
        expect(backgroundSyncWorker.triggerNow).toHaveBeenCalled();
    });

    it('the save button waits for a name and at least one plot; the box takes 30 letters', async () => {
        await mount(THREE);
        fireEvent.click(screen.getByTestId('group-make-grape'));
        expect(screen.getByTestId('group-save-grape')).toBeDisabled();
        fireEvent.change(screen.getByTestId('group-name-grape'), { target: { value: 'वरचा' } });
        expect(screen.getByTestId('group-save-grape')).toBeDisabled();
        fireEvent.click(screen.getByTestId(`group-plot-${P1}`));
        expect(screen.getByTestId('group-save-grape')).toBeEnabled();
        fireEvent.change(screen.getByTestId('group-name-grape'), { target: { value: '   ' } });
        expect(screen.getByTestId('group-save-grape')).toBeDisabled();
        expect(screen.getByTestId('group-name-grape')).toHaveAttribute('maxlength', '30');
    });

    it('says what a tick will move, and that a name already there takes the plots in', async () => {
        await mount([[P1, 'G1', 'खालचा'], [P2, 'G2'], [P3, 'G3']]);
        make('वरचा', [P1]);
        expect(screen.getByTestId(`group-moves-${P1}`)).toHaveTextContent('G1 आत्ता "खालचा" गटात आहे. जतन केल्यावर या गटात येईल.');
        fireEvent.change(screen.getByTestId('group-name-grape'), { target: { value: 'खालचा' } });
        expect(screen.queryByTestId(`group-moves-${P1}`)).toBeNull();
        expect(screen.getByTestId('group-joins-grape')).toHaveTextContent('"खालचा" गट आधीच आहे. निवडलेले प्लॉट त्यात येतील.');
    });
});

describe('never shown saved when it was not', () => {
    it('no net: nothing is sent, the reason is said, the box stays open and no group is listed', async () => {
        const put = serve();
        await mount(THREE);
        setOnline(false);
        make('वरचा', [P1]);
        expect(screen.getByTestId('group-editor-grape')).toHaveTextContent('गट जतन करायला नेट लागतं.');
        save();
        await waitFor(() => expect(message()).toHaveTextContent('नेट नाही, म्हणून जतन झालं नाही.'));
        expect(message()).toHaveAttribute('data-tone', 'bad');
        expect(put).not.toHaveBeenCalled();
        expect(screen.getByTestId('group-editor-grape')).toBeInTheDocument();
        expect(screen.queryByTestId('group-row-वरचा')).toBeNull();
    });

    it('half saved: says how many, lists only what the server accepted, and a second try sends only the rest', async () => {
        const put = serve();
        const accept = put.getMockImplementation()!;
        put.mockImplementationOnce(accept).mockImplementationOnce((async () => { throw { response: { status: 500 } }; }) as never);
        await mount(THREE);
        make('वरचा', [P1, P2]);
        save();
        await waitFor(() => expect(message()).toHaveTextContent('२ पैकी १ प्लॉटचा बदल जतन झाला; बाकीचा झाला नाही.'));
        expect(message()).toHaveTextContent('जतन झालं नाही. पुन्हा प्रयत्न करा.');
        await waitFor(() => expect(row('वरचा')).toHaveTextContent('१ प्लॉट'));
        put.mockClear();
        save();
        await waitFor(() => expect(message()).toHaveTextContent('गट जतन झाला.'));
        expect(sent(put)).toEqual([[P2, 'वरचा']]);
    });
});

describe('edit and remove', () => {
    const TWO_IN: Spec[] = [[P1, 'G1', 'वरचा'], [P2, 'G2', 'वरचा'], [P3, 'G3']];

    it('"बदला" opens the group with its plots ticked; a new name and an unticked plot are saved', async () => {
        const put = serve();
        await mount(TWO_IN);
        fireEvent.click(screen.getByTestId('group-edit-वरचा'));
        expect(screen.getByTestId('group-name-grape')).toHaveValue('वरचा');
        expect(screen.getByTestId(`group-plot-${P1}`)).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId(`group-plot-${P3}`)).toHaveAttribute('aria-pressed', 'false');
        fireEvent.change(screen.getByTestId('group-name-grape'), { target: { value: 'विहीर' } });
        fireEvent.click(screen.getByTestId(`group-plot-${P2}`));
        save();
        await waitFor(() => expect(message()).toHaveTextContent('गट जतन झाला.'));
        expect(sent(put)).toEqual([[P1, 'विहीर'], [P2, null]]);
        await waitFor(() => expect(row('विहीर')).toHaveTextContent('G1'));
        expect(screen.queryByTestId('group-row-वरचा')).toBeNull();
    });

    it('"गट काढा" asks first; "नको" sends nothing; yes clears the label from every plot of the group', async () => {
        const put = serve();
        await mount(TWO_IN);
        fireEvent.click(screen.getByTestId('group-edit-वरचा'));
        fireEvent.click(screen.getByTestId('group-remove-grape'));
        expect(screen.getByTestId('group-editor-grape')).toHaveTextContent('गट काढायचा? प्लॉट आणि नोंदी तशाच राहतील.');
        fireEvent.click(screen.getByTestId('group-remove-no-grape'));
        expect(put).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('group-remove-grape'));
        fireEvent.click(screen.getByTestId('group-remove-yes-grape'));
        await waitFor(() => expect(message()).toHaveTextContent('गट काढला.'));
        expect(sent(put)).toEqual([[P1, null], [P2, null]]);
        await waitFor(() => expect(screen.queryByTestId('group-row-वरचा')).toBeNull());
    });
});

describe('who sees what', () => {
    it('without the setup permission the groups are read only: no make, no change', async () => {
        await mount([[P1, 'G1', 'वरचा'], [P2, 'G2']], { canEdit: false });
        expect(row('वरचा')).toHaveTextContent('G1');
        expect(screen.queryByTestId('group-edit-वरचा')).toBeNull();
        expect(screen.queryByTestId('group-make-grape')).toBeNull();
    });

    it('without the permission and without groups there is nothing to draw', async () => {
        const view = await mount(THREE, { canEdit: false });
        expect(view.container).toBeEmptyDOMElement();
    });

    it('a crop with one plot keeps a small line saying when groups work (no dead button)', async () => {
        await mount([[P1, 'G1']]);
        expect(screen.getByTestId('group-need-two-grape')).toHaveTextContent('दोन किंवा जास्त प्लॉट झाले की गट बनवता येतात.');
        expect(screen.queryByTestId('group-make-grape')).toBeNull();
    });

    it('English mode: English only, from the block to the editor', async () => {
        await mount([[P1, 'G1', 'Upper'], [P2, 'G2'], [P3, 'G3']], { language: 'en' });
        fireEvent.click(screen.getByTestId('group-edit-Upper'));
        fireEvent.click(screen.getByTestId(`group-plot-${P2}`));
        const block = screen.getByTestId('groups-grape');
        expect(block.textContent).not.toMatch(/[ऀ-ॿ]/);
        expect(within(block).getByTestId('group-save-grape')).toHaveTextContent('Save group');
    });
});
