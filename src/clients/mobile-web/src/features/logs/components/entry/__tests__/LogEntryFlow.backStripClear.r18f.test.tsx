// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 phone test, note on N-G/H: "at logging page while choosing the plots the back navigation is
 * overlapped") - the one back strip मागे sits fixed on the screen's foot. On the plot page the green "वर सरका" bar is drawn in the voice
 * layer's bottom slot, the same foot: the strip covered most of it. Now:
 *   - while the strip shows, the bar's room ends with the strip's own height, so the bar stands above it; with no strip it does not;
 *   - the plot page's strip is on the screen's edge inside the full-screen layer (there are no tabs under it);
 *   - a crowded plot step has one room for the strip, not that room and an old extra spacer;
 *   - on the mic page the strip is drawn outside the page's sliding element (a fixed strip inside a moving element moves with it).
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CropProfile } from '../../../../../types';
import type { LogScope } from '../../../../../domain/types/log.types';

const flags = vi.hoisted(() => ({ voiceFlowV2: true as boolean | undefined }));
vi.mock('../../../../../app/featureFlags', async (importOriginal) => {
    const real = await importOriginal<typeof import('../../../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: new Proxy(real.FEATURE_FLAGS, { get: (t, k) => (k === 'voiceFlowV2' ? flags.voiceFlowV2 : Reflect.get(t, k)) }) };
});

import { LogEntryFlow, type LogEntryFlowProps } from '../LogEntryFlow';
import { MicPageBar } from '../MicPage';
import { VoiceLayer } from '../../voiceFlowV2/VoiceLayer';
import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';

const crop = (id: string, name: string, plots: string[]) =>
    ({ id, name, iconName: 'Grape', color: 'emerald', plots: plots.map((n, i) => ({ id: `${id}-${i + 1}`, name: n })) }) as unknown as CropProfile;
const TWO_PLOTS = [crop('grape', 'द्राक्ष', ['सोनाका', 'थॉम्पसन'])];
const SIX_PLOTS = [crop('grape', 'द्राक्ष', ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'])];
const EMPTY: LogScope = { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };

const Harness: React.FC<Partial<LogEntryFlowProps>> = ({ crops = TWO_PLOTS, ...over }) => {
    const [scope, setScope] = useState<LogScope>(EMPTY);
    return (
        <LogEntryFlow
            crops={crops} logScope={scope} setLogScope={setScope} onChooseVoice={vi.fn()}
            labourIntent={false} onBackToLabour={vi.fn()} onClearLabourIntent={vi.fn()}
            recordingSegment={null} onCancelSegment={vi.fn()} fullScreen
            renderRecorder={hooks => <button type="button" data-testid="fake-recorder" onClick={() => hooks.onRecordingChange(true)}>rec</button>}
            {...over}
        />
    );
};
const toPlotStep = () => {
    fireEvent.click(screen.getByTestId('home-tell'));
    fireEvent.click(screen.getByTestId('flow-crop-grape'));
};

afterEach(() => { cleanup(); __resetBackStackForTests(); flags.voiceFlowV2 = true; });

describe('the plot page: the green bar stands above the back strip', () => {
    it('while मागे shows on the plot page, the bar\'s room ends with the strip\'s height', () => {
        render(<Harness />);
        toPlotStep();
        fireEvent.click(screen.getByTestId('flow-plot-grape-1'));
        expect(screen.getByTestId('flow-back')).toHaveTextContent('मागे');
        const room = screen.getByTestId('flow-mic-bar-room');
        expect(screen.getByTestId('voice-layer-bottom')).toContainElement(room);
        expect(room).toHaveAttribute('data-clears-back', 'yes');
        expect(room.getAttribute('style') ?? '').toContain('68px');
    });

    it('the plot page\'s strip is on the screen\'s edge: the full-screen layer has no tabs under it', () => {
        render(<><nav data-testid="bottom-nav" data-hidden="no" /><Harness /></>);
        toPlotStep();
        fireEvent.click(screen.getByTestId('flow-plot-grape-1'));
        const strip = screen.getByTestId('flow-back').closest('[data-testid="back-strip"]');
        expect(strip).toHaveAttribute('data-place', 'edge');
    });

    it('in a layer with no back strip the bar keeps its own room only', () => {
        render(<VoiceLayer step="plot"><MicPageBar placeOf={() => 'द्राक्ष'} onOpen={vi.fn()} /></VoiceLayer>);
        const room = screen.getByTestId('flow-mic-bar-room');
        expect(room).toHaveAttribute('data-clears-back', 'no');
        expect(room.getAttribute('style') ?? '').not.toContain('68px');
    });

    it('a crowded plot step has one room for the strip (the old extra spacer is gone)', () => {
        const { container } = render(<Harness crops={SIX_PLOTS} />);
        toPlotStep();
        fireEvent.click(screen.getByTestId('flow-plot-grape-1'));
        expect(screen.getByTestId('flow-back-room')).toBeInTheDocument();
        expect(container.ownerDocument.querySelectorAll('[data-testid="voice-layer-body"] .h-24')).toHaveLength(0);
    });
});

describe('the mic page: the strip is not inside the sliding page', () => {
    it('मागे is drawn outside the page element that slides up', () => {
        render(<Harness />);
        toPlotStep();
        fireEvent.click(screen.getByTestId('flow-plot-grape-1'));
        fireEvent.click(screen.getByTestId('flow-mic-bar'));
        const page = screen.getByTestId('flow-mic-page');
        const back = screen.getByTestId('flow-change-plot');
        expect(page.className).toContain('vfMicUp');
        expect(page).not.toContainElement(back);
        // every element around the strip, up to the layer, moves nothing
        for (let n = back.closest('[data-testid="back-strip"]')?.parentElement; n && n.getAttribute('data-testid') !== 'voice-layer'; n = n.parentElement) {
            expect(n.className ?? '', n.getAttribute('data-testid') ?? n.tagName).not.toMatch(/animation:|transform|translate-/);
        }
    });
});
