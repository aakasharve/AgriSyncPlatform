/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.5, D-240 = B; R18 phone test T11) - the calm kept-safe screen, mounted ONCE by the router over
 * every screen, so every mic path shows it: the log tab's recorder and the one mic (`SpeakHost`) alike. It was drawn by the log tab
 * alone (`renderLogView`, which draws nothing off the log tab), so a recording from any other door never showed it.
 * Never over the waiting screen (its animation always plays out). "मुख्य पानावर जा" retires the note, ends the one mic if it is open
 * (his words are kept on the phone; nothing is lost), and opens the work home.
 */
import React from 'react';
import type { AppRouterContext } from './routeContext';
import { KeptSafeLayer } from '../../features/voice/components/KeptSafeScreen';
import { retireKeptInput } from '../../features/voice/keptInput';
import { landSpeak, speakState } from '../speak/speakStore';

/** "मुख्य पानावर जा": the note goes, the one mic (if open) ends, the work home opens. */
export function keptSafeHome(ctx: AppRouterContext): void {
    retireKeptInput();
    if (speakState().request) landSpeak({ kind: 'cancelled' });
    ctx.requestLogHome?.();
    ctx.setCurrentRoute('main');
    ctx.setMainView('log');
}

export const KeptSafeHost: React.FC<{ ctx: AppRouterContext }> = ({ ctx }) => (
    <KeptSafeLayer crops={ctx.crops} hidden={ctx.status === 'processing'} onHome={() => keptSafeHome(ctx)} />
);

export default KeptSafeHost;
