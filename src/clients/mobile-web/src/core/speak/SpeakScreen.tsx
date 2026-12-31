/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane MIC-1) — the frame of the ONE mic: full screen, over the
 * screen he started on (which stays where it was, scroll and all). Inside: why he is speaking (one band), where (when
 * known), and THE log recorder — or, once he has spoken, THE waiting screen. Presentational; `SpeakHost` fills it.
 */
import React from 'react';
import { BackStrip } from '../../shared/components/ui/BackStrip';
import { TitleBand } from '../../shared/components/ui/TitleBand';
import { Mic, MIC_ORB_IDLE } from '../../shared/components/ui/MicIcon';
import { PHONE_COLUMN } from '../../features/logs/components/phoneColumn';
import { refuseTapWhileMicOpen } from '../../shared/utils/recordingPathBusy';
import type { SpeakBand } from './speakWords';

const SANS = "'Noto Sans Devanagari', sans-serif";

export interface SpeakScreenProps {
    purpose: string;
    band: SpeakBand;
    backLabel: string;
    /** Where his words go (known place); absent while he still picks it. */
    placeLabel?: string;
    /** He has spoken: the waiting screen stands alone. */
    processing: boolean;
    processingNode: React.ReactNode;
    /** The waiting screen paints its own panel edge to edge (voice flow v2, the approved screen 4): no padding round it. */
    processingFlush?: boolean;
    /** No back while the mic listens (the recorder's own cancel is the way out), nor while he picks (the picker's own back). */
    showBack: boolean;
    onBack: () => void;
    /** The band above the recorder (`false` when the picker draws it in its own place). */
    showBand: boolean;
    children: React.ReactNode;
}

export const SpeakBandView: React.FC<{ band: SpeakBand }> = ({ band }) => (
    <div className="mb-3 flex items-start gap-3 rounded-3xl border-2 border-emerald-200 bg-emerald-50 p-3.5" data-testid="speak-band" style={{ fontFamily: SANS }}>
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-white ${MIC_ORB_IDLE}`}><Mic size={22} aria-hidden="true" /></span>
        <span className="min-w-0">
            <span className="block text-[18px] font-extrabold leading-snug text-emerald-950" data-testid="speak-band-title">{band.title}</span>
            {band.hint && <span className="mt-0.5 block text-[15px] font-bold leading-snug text-stone-800" data-testid="speak-band-hint">{band.hint}</span>}
        </span>
    </div>
);

export const SpeakScreen: React.FC<SpeakScreenProps> = (p) => (
    // Voice repair round 2 (4 Dec): while the mic is open no tap outside the recorder does anything (back included).
    <div className="fixed inset-0 z-[80] flex justify-center bg-stone-900/30" onClickCapture={refuseTapWhileMicOpen}>
        <div className={`flex h-full flex-col bg-stone-50 ${PHONE_COLUMN}`} role="dialog" aria-modal="true" aria-label={p.band.title}
            data-testid="speak-screen" data-purpose={p.purpose} data-processing={p.processing ? 'yes' : 'no'} style={{ fontFamily: SANS }}>
            {/* r18 W10.1 (approved titles page A3.9): the plot is this band's name; the back is the one strip at the bottom. */}
            {!p.processing && p.placeLabel && <div className="shrink-0"><TitleBand title={p.placeLabel} testId="speak-place" /></div>}
            <div className={`min-h-0 flex-1 overflow-y-auto ${p.processing && p.processingFlush ? 'overflow-x-hidden' : 'px-3 pb-24 pt-3'}`} data-testid="speak-body">
                {p.processing ? p.processingNode : (
                    <>
                        {p.showBand && <SpeakBandView band={p.band} />}
                        {p.children}
                    </>
                )}
            </div>
            {!p.processing && p.showBack && <BackStrip onBack={p.onBack} aboveTabs={false} testId="speak-back" label={p.backLabel} />}
        </div>
    </div>
);

export default SpeakScreen;
