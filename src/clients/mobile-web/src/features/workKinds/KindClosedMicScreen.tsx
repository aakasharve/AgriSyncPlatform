/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W5.3, D-243; approved R18 picture 8, last screen) - a मुकादम opens the हजेरी door but the owner has not
 * let him record मजूर. The mic does not open, so no voice is sent and nothing is spent on a note that would only be refused: a plain line
 * says he may not record मजूर and to ask the owner, what he can still record, the mic drawn closed, and one way back. The server still checks
 * every note after it is said (a closed kind can be said in the same breath as an open one).
 *
 * `KindClosedGate` is what the log tab draws around THE recorder on the हजेरी door: with the kind open it draws the recorder exactly as
 * today; closed, the recorder is never mounted (no microphone, no upload, no live words).
 */
import React from 'react';
import { Lock } from 'lucide-react';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { BackStrip } from '../../shared/components/ui/BackStrip';
import { allowedWorkKinds, type WorkKind } from '../../core/session/workKinds';
import { useStoredAccessScopesRead } from '../../core/session/storedFarmScope';
import { useOptionalFarmContext } from '../../core/session/FarmContext';
import { limitWords, splitKinds } from './workKindWords';

const SANS = "'Noto Sans Devanagari', sans-serif";
const SERIF = "'Noto Serif Devanagari', serif";

export interface KindClosedMicScreenProps {
    /** What he may still record on this farm (`null` = not known: that line is left out). */
    allowed: ReadonlySet<WorkKind> | null;
    /** The chosen place, in the screen's language ("द्राक्ष प्लॉट १"); absent = not drawn. */
    placeOf?: (language: string | undefined) => string | null | undefined;
    onBack: () => void;
}

export const KindClosedMicScreen: React.FC<KindClosedMicScreenProps> = ({ allowed, placeOf, onBack }) => {
    const language = useOptionalLanguage()?.language;
    const w = limitWords(language);
    const open = allowed ? splitKinds(allowed).open : [];
    const place = placeOf?.(language) ?? null;
    return (
        <div data-testid="kind-closed-mic" className="flex flex-col gap-2" style={{ fontFamily: SANS }}>
            <div role="status" className="rounded-[18px] border-2 border-red-300 bg-red-50 px-3 py-[11px] text-red-900">
                <p className="m-0 flex items-start gap-2 text-[16px] font-extrabold leading-snug" data-testid="kind-closed-line">
                    <Lock size={18} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{w.labourClosed}</span>
                </p>
                <p className="m-0 mt-1.5 text-[14.5px] font-bold leading-snug text-stone-700">{w.tellOwner}</p>
                {open.length > 0 && <p className="m-0 mt-1.5 text-[14.5px] font-bold leading-snug text-emerald-800" data-testid="kind-closed-may">{w.youMay(open)}</p>}
            </div>
            <section data-testid="kind-closed-card" aria-disabled="true"
                className="flex flex-col items-center rounded-[24px] border-2 border-stone-200 bg-stone-50 px-3 pb-3 pt-2.5 text-center">
                <h3 className="m-0 text-[21px] font-bold leading-snug text-stone-500" style={{ fontFamily: SERIF }}>{w.attendanceTitle}</h3>
                {place && <p className="m-0 text-[12.5px] font-bold text-stone-500" data-testid="kind-closed-place">{place}</p>}
                <span aria-hidden="true" className="relative my-1 grid h-[164px] w-[164px] place-items-center rounded-full border-[12px] border-stone-200">
                    <span className="grid h-[88px] w-[88px] place-items-center rounded-full bg-stone-300 text-white"><Lock size={36} /></span>
                </span>
                <p className="m-0 text-[18px] font-bold leading-snug text-stone-600" style={{ fontFamily: SERIF }}>{w.micOff}</p>
                <p className="m-0 text-[12.5px] text-stone-500">{w.needsOwner}</p>
            </section>
            <BackStrip onBack={onBack} label={w.goBack} language={language} testId="kind-closed-back" />
        </div>
    );
};

/**
 * THE recorder on a door whose kind may be closed to him: drawn only while the kind is open on the open farm. Until the phone has read its
 * stored answer nothing is drawn (one quick local read), so the recorder never mounts for a moment on a door that turns out closed. A phone
 * with no stored answer (an older server, never pulled) draws the recorder as today: the server still decides.
 */
export const KindClosedGate: React.FC<{
    kind: WorkKind;
    placeOf?: KindClosedMicScreenProps['placeOf'];
    onBack: () => void;
    children: React.ReactNode;
}> = ({ kind, placeOf, onBack, children }) => {
    const farm = useOptionalFarmContext();
    const { stored, read } = useStoredAccessScopesRead();
    if (!read) return null;
    const allowed = allowedWorkKinds(stored, farm?.currentFarm?.farmId ?? farm?.currentFarmId ?? null);
    if (allowed === null || allowed.has(kind)) return <>{children}</>;
    return <KindClosedMicScreen allowed={allowed} placeOf={placeOf} onBack={onBack} />;
};

export default KindClosedMicScreen;
