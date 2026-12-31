/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.3, founder D-240 = B; approved R18 pictures, groups 2 and 3) — on home, directly under the tabs:
 *   - saved (green): the note he said at <time> on <place> was understood and saved by itself; "बघा आणि पक्कं करा" opens that day in
 *     आढावा; × or "बघा" closes it. A part he may not record was left out and is named (today's rule);
 *   - refused (amber, no ×): NOT saved, why, his voice is kept in आवाज नोंदी, and one way on. Kinds closed → "आवाज नोंदी उघडा". No
 *     boundary → "हद्द आखा" (only a seat that may edit the farm setup; any other is told "मालकाला सांगा" and gets "आवाज नोंदी उघडा"),
 *     plus the quiet "संपूर्ण शेतावर जतन करा" through the existing stop sheet with that note. It stands while the note still waits.
 */
import React from 'react';
import { AlertTriangle, Check, ChevronRight, MapPin, X } from 'lucide-react';
import type { CropProfile, DailyLog, AgriLogResponse } from '../../../types';
import type { LogProvenance } from '../../../domain/ai/LogProvenance';
import type { CheckedSave } from '../../../app/hooks/useVoiceAutoSave';
import { Tap } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { AUTHORITY, holdsAuthority } from '../../../core/session/farmAuthorities';
import { formatFarmerLogTime } from '../../../core/navigation/helpers';
import { placeLabelOf } from '../../../core/navigation/placeLabel';
import { formatDisplayTime } from '../../../shared/utils/displayTime';
import { resultStr } from '../../logs/components/voiceResult/resultStrings';
import { kindName, workKindWords } from '../../workKinds/workKindWords';
import { announceBoundaryStop } from '../../plots/boundaryStop';
import { requestDrawBoundary } from '../../plots/plotDoors';
import { useWaitingVoiceNotes } from './useWaitingVoiceNotes';
import { autoSaveNoticeWords } from './autoSaveNoticeWords';
import { dismissAutoSaveNotice, saveNoteOnWholeFarm, useAutoSaveNotices, type AutoSaveNotice } from './autoSaveNotices';

const SANS = "'Noto Sans Devanagari', sans-serif";
const JUST_NOW_MS = 10 * 60 * 1000;

/** "सकाळी 10:15" (Marathi) or "10:15 AM" (English); '' when the moment cannot be said (never a made-up time). */
export const spokenTime = (iso: string, language: string | null | undefined): string =>
    (language === 'en' ? formatDisplayTime(iso) : formatFarmerLogTime(iso));

/** "आत्ताच" only while it is true; later, the time it was told. */
export const toldWhen = (iso: string, language: string | null | undefined, nowMs: number): string => {
    const at = Date.parse(iso);
    if (Number.isFinite(at) && nowMs - at < JUST_NOW_MS) return autoSaveNoticeWords(language).justNow;
    return spokenTime(iso, language);
};

export interface AutoSaveNoticeCardProps {
    notice: AutoSaveNotice;
    crops: CropProfile[];
    language: string | null | undefined;
    /** May this seat draw a boundary (edit the farm setup)? */
    mayDrawBoundary: boolean;
    onLook: (notice: AutoSaveNotice) => void;
    onClose: (notice: AutoSaveNotice) => void;
    onOpenNotes: () => void;
    onDraw: (notice: AutoSaveNotice) => void;
    onWholeFarm: (notice: AutoSaveNotice) => void;
    nowMs?: number;
}

const Head: React.FC<{ ok: boolean; title: string; sub: string; onClose?: () => void; closeLabel: string; testId: string }> = ({ ok, title, sub, onClose, closeLabel, testId }) => (
    <div className="flex items-start gap-2.5">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-white ${ok ? 'bg-emerald-600' : 'bg-amber-500'}`} aria-hidden="true">
            {ok ? <Check size={24} strokeWidth={3} /> : <AlertTriangle size={22} strokeWidth={2.5} />}
        </span>
        <span className="min-w-0 flex-1">
            <b className="block text-[16px] font-extrabold leading-[1.3] text-stone-900">{title}</b>
            {sub && <small className="mt-px block text-[12.5px] font-bold text-stone-600">{sub}</small>}
        </span>
        {onClose && (
            <button type="button" onClick={onClose} aria-label={closeLabel} data-testid={`${testId}-close`} className="-m-1 grid h-11 w-11 shrink-0 place-items-center text-stone-500">
                <X size={18} strokeWidth={2.5} aria-hidden="true" />
            </button>
        )}
    </div>
);

const KeptLine: React.FC<{ text: string }> = ({ text }) => (
    <p className="m-0 mt-2 flex items-start gap-1.5 text-[14.5px] font-bold leading-normal text-emerald-800">
        <Check size={16} strokeWidth={3} className="mt-[3px] shrink-0" aria-hidden="true" /><span>{text}</span>
    </p>
);

const GreenButton: React.FC<{ onClick: () => void; testId: string; children: React.ReactNode }> = ({ onClick, testId, children }) => (
    <Tap onClick={onClick} data-testid={testId}
        className="mt-2.5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 px-[18px] text-center text-[16px] font-extrabold leading-tight text-white">
        {children}
    </Tap>
);

export const AutoSaveNoticeCard: React.FC<AutoSaveNoticeCardProps> = ({ notice, crops, language, mayDrawBoundary, onLook, onClose, onOpenNotes, onDraw, onWholeFarm, nowMs = Date.now() }) => {
    const w = autoSaveNoticeWords(language);
    const time = spokenTime(notice.spokenAtUtc, language);
    const place = placeLabelOf(notice.scope, crops, language, resultStr(language).wholeFarm) ?? '';
    const testId = `auto-save-notice-${notice.kind}`;

    if (notice.kind === 'saved') {
        const leftOut = notice.kindsNotSaved ?? [];
        return (
            <section className="mt-2.5 rounded-[20px] border-2 border-emerald-300 bg-emerald-50 p-3" data-testid={testId} data-job={notice.jobId} style={{ fontFamily: SANS }}>
                <Head ok title={w.savedTitle} sub={`${toldWhen(notice.noticedAtUtc, language, nowMs)} · ${w.netBack}`} onClose={() => onClose(notice)} closeLabel={w.close} testId={testId} />
                <p className="m-0 mt-2 text-[14.5px] font-semibold leading-normal text-stone-800">{w.savedBody(time, place)}</p>
                {leftOut.length > 0 && (
                    <p className="m-0 mt-2 rounded-[14px] border border-amber-300 bg-white px-2.5 py-2 text-[14.5px] font-bold leading-normal text-amber-900" data-testid={`${testId}-left-out`}>
                        {workKindWords(language).notAllowedLine(leftOut)}
                    </p>
                )}
                <Tap onClick={() => onLook(notice)} data-testid={`${testId}-look`}
                    className="mt-2.5 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full border-2 border-emerald-600 bg-white px-4 text-[15px] font-extrabold text-emerald-800">
                    {w.look}<ChevronRight size={18} aria-hidden="true" />
                </Tap>
            </section>
        );
    }

    const kinds = (notice.kinds ?? []).map(k => kindName(k, language)).join(', ');
    const plot = notice.plots?.[0];
    const boundary = notice.reason === 'boundary' && !!plot;
    const reason = notice.reason === 'kindsClosed' ? w.kindsReason(kinds)
        : boundary ? `${w.boundaryReason(notice.plots!.map(p => p.plotName).join(', '))}${mayDrawBoundary ? '' : ` ${w.askOwner}`}`
            : w.farmClosedReason;
    return (
        <section className="mt-2.5 rounded-[20px] border-2 border-amber-300 bg-amber-50 p-3" data-testid={testId} data-reason={notice.reason} data-job={notice.jobId} style={{ fontFamily: SANS }}>
            <Head ok={false} title={w.refusedTitle} sub={w.spokenAt(time, place)} closeLabel={w.close} testId={testId} />
            <p className="m-0 mt-2 rounded-[14px] border border-amber-300 bg-white px-2.5 py-2 text-[14.5px] font-bold leading-normal text-amber-900" data-testid={`${testId}-reason`}>{reason}</p>
            <KeptLine text={w.kept} />
            {notice.reason === 'kindsClosed' && <p className="m-0 mt-2 text-[14.5px] font-semibold leading-normal text-stone-800">{w.afterOwner}</p>}
            {boundary && mayDrawBoundary ? (
                <GreenButton onClick={() => onDraw(notice)} testId={`${testId}-draw`}><MapPin size={18} aria-hidden="true" />{w.draw}</GreenButton>
            ) : (
                <GreenButton onClick={onOpenNotes} testId={`${testId}-open-notes`}>{w.openNotes}<ChevronRight size={18} aria-hidden="true" /></GreenButton>
            )}
            {boundary && (
                <button type="button" onClick={() => onWholeFarm(notice)} data-testid={`${testId}-whole-farm`}
                    className="mt-2.5 block min-h-[44px] w-full text-center text-[14px] font-extrabold text-emerald-800 underline underline-offset-[3px]">
                    {w.wholeFarm}
                </button>
            )}
        </section>
    );
};

export interface AutoSaveNoticesProps {
    farmId: string | null;
    crops: CropProfile[];
    /** "बघा आणि पक्कं करा": open that day in आढावा on that record. */
    onLook: (request: { logId: string; date: string; plotId?: string }) => void;
    onOpenNotes: () => void;
    /** The checked save (absent: the whole-farm way out is not offered — P5). */
    save?: (draft: AgriLogResponse, provenance: LogProvenance | undefined, how: CheckedSave) => Promise<DailyLog[] | null>;
}

/** Home's notices for the open farm: a refused one only while its note still waits in आवाज नोंदी. */
export const AutoSaveNotices: React.FC<AutoSaveNoticesProps> = ({ farmId, crops, onLook, onOpenNotes, save }) => {
    const language = useOptionalLanguage()?.language;
    const notices = useAutoSaveNotices(farmId);
    const { notes } = useWaitingVoiceNotes();
    const seat = useOptionalFarmContext()?.currentFarm ?? null;
    const mayDrawBoundary = holdsAuthority(seat, AUTHORITY.editFarmSetup);
    const waiting = new Set(notes.filter(n => n.state === 'understood').map(n => n.jobId));
    const shown = notices.filter(n => n.kind === 'saved' || waiting.has(n.jobId));
    if (shown.length === 0) return null;
    return (
        <div data-testid="auto-save-notices">
            {shown.map(notice => (
                <AutoSaveNoticeCard key={notice.id} notice={notice} crops={crops} language={language} mayDrawBoundary={mayDrawBoundary}
                    onLook={n => {
                        const logId = n.logIds?.[0];
                        if (logId && n.dateKey) onLook({ logId, date: n.dateKey, ...(n.scope.selectedPlotIds[0] && { plotId: n.scope.selectedPlotIds[0] }) });
                        void dismissAutoSaveNotice(n.id);
                    }}
                    onClose={n => { void dismissAutoSaveNotice(n.id); }}
                    onOpenNotes={onOpenNotes}
                    onDraw={n => { const p = n.plots?.[0]; if (p) requestDrawBoundary(p.cropId, p.plotId); }}
                    onWholeFarm={n => {
                        if (!save || !n.plots?.length) { onOpenNotes(); return; }
                        announceBoundaryStop({ plots: n.plots, saveOnWholeFarm: () => saveNoteOnWholeFarm(n.jobId, crops, save) });
                    }}
                />
            ))}
        </div>
    );
};

export default AutoSaveNoticeCard;
