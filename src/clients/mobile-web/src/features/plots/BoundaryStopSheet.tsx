/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; the approved drawing's "stopped voice log") - the sheet over
 * a spoken record whose plot has no measured boundary. By the time it shows, his recording and his parse are already kept on the phone
 * (`boundaryStop.ts`), so nothing here can lose them: "मागे" only closes it (the note waits in आवाज नोंदी, and "जतन करा" on the check screen stops
 * again). Two ways on: (a) "हद्द आखा" - the boundary walk of that plot; (b) "आत्ता शेतात नाही · संपूर्ण शेतावर बोला" - the same words saved under
 * the whole farm, in one tap, and never closed unless the record was really written.
 */
import React, { useState } from 'react';
import { MapPin } from 'lucide-react';
import { Tap } from '../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { clearBoundaryStop, useBoundaryStop } from './boundaryStop';
import { requestDrawBoundary } from './plotDoors';
import { plotCardsWords } from './plotCardsWords';

export const BoundaryStopSheet: React.FC = () => {
    const stop = useBoundaryStop();
    const w = plotCardsWords(useOptionalLanguage()?.language);
    const [savingFor, setSavingFor] = useState<number | null>(null);
    const [failedFor, setFailedFor] = useState<number | null>(null);
    if (!stop) return null;

    const saving = savingFor === stop.id;
    const failed = failedFor === stop.id;
    const first = stop.plots[0];

    const drawBoundary = () => {
        clearBoundaryStop();
        requestDrawBoundary(first.cropId, first.plotId);
    };
    const saveOnWholeFarm = async () => {
        if (saving) return;
        setFailedFor(null);
        setSavingFor(stop.id);
        let written = false;
        try { written = await stop.saveOnWholeFarm(); } catch { written = false; }
        setSavingFor(null);
        // A record that was written closes the stop; one that wrote nothing keeps both ways on, with the reason said.
        if (written) clearBoundaryStop(); else setFailedFor(stop.id);
    };

    return (
        <div className="fixed inset-0 z-[70] flex items-end bg-slate-900/50" data-testid="boundary-stop" role="dialog" aria-modal="true">
            <div className="w-full space-y-3 rounded-t-3xl bg-white p-5 shadow-2xl" style={{ paddingBottom: 'max(1.25rem, var(--safe-area-inset-bottom, env(safe-area-inset-bottom)))' }}>
                <h2 className="m-0 text-[20px] font-extrabold leading-snug text-stone-900">{w.stop.title(stop.plots.map(p => p.plotName).join(', '))}</h2>
                <p className="m-0 text-[15px] font-semibold leading-snug text-stone-600">{w.stop.sub}</p>
                {failed && <p className="m-0 text-[14px] font-extrabold text-rose-700" data-testid="boundary-stop-error" role="alert">{w.stop.notSaved}</p>}
                <Tap onClick={drawBoundary} disabled={saving} data-testid="boundary-stop-draw"
                    className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-emerald-700 text-[17px] font-extrabold text-white disabled:opacity-50">
                    <MapPin size={18} aria-hidden="true" />{w.stop.draw}
                </Tap>
                <Tap onClick={() => { void saveOnWholeFarm(); }} disabled={saving} data-testid="boundary-stop-farm"
                    className="min-h-[56px] w-full rounded-full bg-white px-4 text-[16px] font-extrabold text-stone-800 ring-1 ring-stone-300 disabled:opacity-60">
                    {saving ? w.stop.saving : w.stop.wholeFarm}
                </Tap>
                <Tap onClick={clearBoundaryStop} disabled={saving} data-testid="boundary-stop-back"
                    className="min-h-[48px] w-full rounded-full text-[16px] font-extrabold text-emerald-800">
                    {w.stop.back}
                </Tap>
            </div>
        </div>
    );
};

export default BoundaryStopSheet;
