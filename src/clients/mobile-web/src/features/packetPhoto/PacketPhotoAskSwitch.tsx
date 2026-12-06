/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 test app register G15 (founder 19 Nov; words register P26, PROPOSED) - the farm's switch "प्रत्येक वेळी पाकिटाचा फोटो विचारा",
 * drawn for the farm's PRIMARY account holder only (the server refuses anyone else, so nobody else is shown it, P5). The pattern of
 * `OwnBillApprovalSwitch` - offline first, one waiting change is replaced rather than doubled, "अजून सर्व्हरवर गेलं नाही" while it waits - but
 * WITHOUT its live watch of the outbox (finding G44): the state is read once, after his own tap, and every few seconds ONLY while a change of
 * his is still waiting for the server's copy (`packetPhotoAskState.ts` has the rules). A refused change leaves the switch on the server's
 * value and says why, with "ठीक आहे" to close it. The photo is never compulsory, and the line under the switch says so.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SwitchRow } from '../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { WaitingLine } from '../profile/farmSetup/FarmSetupLines';
import { farmSetupWords } from '../profile/farmSetup/farmSetupWords';
import { packetPhotoWords } from './packetPhotoWords';
import {
    closePacketPhotoRefusal, readPacketPhotoAsk, samePacketPhotoState, setPacketPhotoAsk, shownValue,
    type PacketPhotoAskState,
} from './packetPhotoAskState';

/** How often a waiting change looks for the server's copy. Only while one waits. */
export const PACKET_PHOTO_POLL_MS = 3000;

interface Props {
    farmId: string;
    /** The server says this person is the farm's primary account holder. Anyone else: nothing is drawn. */
    isPrimaryOwner: boolean;
    /** For tests: the wait between looks while a change waits. */
    pollMs?: number;
}

export const PacketPhotoAskSwitch: React.FC<Props> = ({ farmId, isPrimaryOwner, pollMs = PACKET_PHOTO_POLL_MS }) => {
    const language = useOptionalLanguage()?.language;
    const words = packetPhotoWords(language);
    const [state, setState] = useState<PacketPhotoAskState | null>(null);
    const [busy, setBusy] = useState(false);
    /** His last tap could not even be queued on this phone: the switch stayed as it was, and he is told (never silently nothing). */
    const [notQueued, setNotQueued] = useState(false);
    const latest = useRef<PacketPhotoAskState | null>(null);
    const alive = useRef(true);

    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

    /** One plain read; the screen is touched only when what it would draw has changed. */
    const reload = useCallback(async () => {
        try {
            const next = await readPacketPhotoAsk(farmId);
            if (!alive.current) return;
            if (!next.held?.sending) setBusy(false); // "आधीचा बदल जात आहे" goes once that change is no longer on its way
            if (samePacketPhotoState(latest.current, next)) return;
            latest.current = next;
            setState(next);
        } catch (error) {
            console.error('[packetPhoto] the farm\'s switch could not be read on this phone', { farmId, error });
        }
    }, [farmId]);

    useEffect(() => {
        if (!isPrimaryOwner) return;
        void reload();
    }, [isPrimaryOwner, reload]);

    // Only while a change of his waits for the server's copy: look again every few seconds. Nothing waits = no timer at all.
    const waitingForServer = state?.held != null;
    useEffect(() => {
        if (!isPrimaryOwner || !waitingForServer) return;
        const timer = setInterval(() => { void reload(); }, pollMs);
        return () => clearInterval(timer);
    }, [isPrimaryOwner, waitingForServer, pollMs, reload]);

    if (!isPrimaryOwner || !state) return null;
    const on = shownValue(state);

    const toggle = async (next: boolean) => {
        setNotQueued(false);
        const outcome = await setPacketPhotoAsk(farmId, next).catch((error: unknown) => {
            console.error('[packetPhoto] the change could not be queued', { farmId, error });
            return 'failed' as const;
        });
        if (!alive.current) return;
        setBusy(outcome === 'busy');
        setNotQueued(outcome === 'failed');
        await reload();
    };

    // Forbidden: the server's own words. The phone giving up after its retries: "not saved, try again" (it is not the server's refusal).
    const refusalLine = state.refused
        ? (state.refused.kind === 'forbidden' ? words.refusedForbidden
            : state.refused.kind === 'gaveUp' ? words.notSaved
                : farmSetupWords(language).refused.other)
        : null;

    return (
        <div className="space-y-1.5" data-testid="packet-photo-ask">
            <SwitchRow on={on} onChange={v => { void toggle(v); }} label={words.label} testId="packet-photo-switch" />
            <p className="m-0 px-1 text-[13px] font-semibold leading-snug text-stone-600" data-testid="packet-photo-line">{words.neverCompulsory}</p>
            {state.held?.waiting && <WaitingLine language={language} />}
            {busy && <p className="m-0 px-1 text-[13px] font-extrabold text-amber-800" role="status">{farmSetupWords(language).busy}</p>}
            {notQueued && <p className="m-0 px-1 text-[13px] font-extrabold text-rose-800" role="status" data-testid="packet-photo-not-saved">{words.notSaved}</p>}
            {refusalLine && state.refused && (
                <div data-testid="packet-photo-refused" className="rounded-2xl bg-rose-50 p-2.5 ring-1 ring-rose-200">
                    <p className="m-0 text-[13.5px] font-extrabold leading-snug text-rose-900">{refusalLine}</p>
                    <button type="button" data-testid="packet-photo-understood"
                        onClick={() => { void closePacketPhotoRefusal(state.refused!.rowId).then(reload); }}
                        className="mt-2 min-h-[44px] w-full rounded-full bg-white px-3 text-[14px] font-extrabold text-stone-800 ring-1 ring-stone-300">
                        {farmSetupWords(language).understood}
                    </button>
                </div>
            )}
        </div>
    );
};

export default PacketPhotoAskSwitch;
