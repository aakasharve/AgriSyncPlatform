/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * SavedScreenBack — the way out of the post-save surface.
 *
 * WHY (founder, 2026-08-14, verbatim: "there is no going back screen after this
 * screen"): once a log was saved, `renderLogView` swapped the whole log view for
 * the `saved-to-ledger` card. That card is tall — character, understanding,
 * what-you-did, question, streak, task-close — and its only exits were three
 * text buttons at the very bottom. A farmer who did not want to read to the
 * bottom had no way out, and Android's hardware back button left the app
 * entirely, because this SPA never puts anything on the browser history stack.
 *
 * WHAT "back" MEANS HERE: the log-entry view. That is where he came from, and it
 * is the app's home. It is safe: the log is already committed to `history` (it
 * is rendered in the activity feed the moment we return), and `handleReset` —
 * which is `handleResetVoice` — only clears DRAFT state (draft log, provenance,
 * recording segment, live caption, error) and sets `status` back to `idle`. It
 * deletes nothing and re-triggers no parse. So back cannot orphan the saved log.
 *
 * It is therefore the same destination as the bottom "आणखी नोंद करा" button —
 * deliberately. Those two controls carry different INTENTS (leave / keep going)
 * and sit where each intent looks for a control; that they land on the same
 * screen is a property of the app having one home, not duplication to remove.
 *
 * TWO AFFORDANCES, because Android users reach for both:
 *   1. the one back strip at the bottom (r18 W10.1, the approved back page), so
 *      it stays reachable however far down the card the farmer has scrolled;
 *   2. the hardware back button, via one history sentinel pushed on mount.
 *
 * The sentinel push is guarded on `history.state` so React StrictMode's
 * development mount→unmount→mount cannot stack two entries, and the cleanup
 * deliberately does NOT call `history.back()` (under StrictMode that queued pop
 * lands on the remounted listener and fires a phantom "back" the farmer never
 * asked for). The residual cost is that leaving via one of the BOTTOM buttons
 * leaves one inert history entry, so exiting the app then takes one extra back
 * press. That is the safe direction to be wrong in.
 *
 * Nothing here animates, so there is nothing for prefers-reduced-motion to
 * suppress; the only transition is a colour change on press.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../../../i18n/LanguageContext';
import { BackStrip } from '../../../../shared/components/ui/BackStrip';
import { useVoiceLayerBottom } from '../voiceFlowV2/VoiceLayer';

/** Marks the one history entry this screen owns. */
const BACK_TRAP = 'agrisyncSavedBackTrap';

export interface SavedScreenBackProps {
    /** Leave the post-save surface. Wired to `handleReset` in mainView. */
    onBack: () => void;
    /**
     * spec: voice-flow-v2-2026-11-23 (amendment M5) — a step back INSIDE the surface (the detail page → the saved screen), asked
     * first. Returns true when it took the step: the surface stays, and so does this bar's history entry (re-pushed after a
     * hardware / browser back), so the next back still lands here. Absent = exactly the bar as it was.
     */
    onStepBack?: () => boolean;
    /** `chip` (voice flow v2, F2): just the button, for the full-screen layer's top row. Default `bar`: the sticky strip, as it was. */
    variant?: 'bar' | 'chip';
}

function hasBackTrap(): boolean {
    const state = window.history.state as Record<string, unknown> | null;
    return Boolean(state && state[BACK_TRAP]);
}

export function SavedScreenBack({ onBack, onStepBack, variant = 'bar' }: SavedScreenBackProps): React.ReactElement {
    const { t } = useLanguage();
    const layerBottom = useVoiceLayerBottom();

    // `handleReset` is a fresh function object on every AppRouter render, so it
    // must NOT be an effect dependency — the effect would re-run (and re-push)
    // on every render. The ref keeps the listener pointed at the latest one.
    const onBackRef = React.useRef(onBack);
    onBackRef.current = onBack;
    const onStepRef = React.useRef(onStepBack);
    onStepRef.current = onStepBack;

    React.useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        if (!hasBackTrap()) {
            window.history.pushState({ [BACK_TRAP]: true }, '');
        }
        const onPop = () => {
            // A step inside the surface consumed this back: put our entry back so the next back is ours again.
            if (onStepRef.current?.()) {
                if (!hasBackTrap()) window.history.pushState({ [BACK_TRAP]: true }, '');
                return;
            }
            onBackRef.current();
        };
        window.addEventListener('popstate', onPop);
        return () => { window.removeEventListener('popstate', onPop); };
    }, []);

    const handleClick = () => {
        // A step inside the surface (M5): the surface stays, so its history entry is kept (no pop).
        if (onStepBack?.()) return;
        // Leave first, so the control can never feel dead while we wait for the
        // asynchronous pop. Unmounting removes the listener, so the pop below
        // cannot fire onBack a second time — it only reclaims our own entry.
        onBack();
        if (typeof window !== 'undefined' && hasBackTrap()) {
            window.history.back();
        }
    };

    // spec: r18-build-plan-2026-12-31 (W10.1) - the one back strip at the bottom, never a back at the top. In the voice layer (chip)
    // it is drawn in the layer's bottom slot, on the screen's edge; on the page (bar) it rides on the tabs, its room at the end
    // of the app's scroll area. The history entry above is kept: the browser's back still does what the strip does.
    if (variant === 'chip') {
        const strip = <BackStrip onBack={handleClick} aboveTabs={false} testId="saved-back" label={t('common.back')} />;
        if (layerBottom === undefined) return strip;
        return layerBottom ? createPortal(strip, layerBottom) : <></>;
    }
    return <BackStrip onBack={handleClick} testId="saved-back" label={t('common.back')} room="frame" />;
}

export default SavedScreenBack;
