/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane RF2 + its fix pass) — the time chips of a place's day and the
 * one recording they open, shared by the plot-day view (screen 1) and the "आजचा आढावा" screen (screen 2), never forked:
 *
 *   - ONE row of time chips ("दुपारी 1:15 · रात्री 8:02 …"), morning first, a green dot when confirmed;
 *   - a tap opens that recording RIGHT THERE: its work in the result screen's rows (each part's icon and colour), and
 *     one small line — who · पक्कं status · ऐका (only where `listenModel` allows it) · बदला (the speak-the-change screen);
 *   - no source-words panel and no quoted words: what was understood, never "“…”" (fix pass D4).
 * Nothing is summed across recordings (P4); a value is shown as recorded.
 * spec: plr-d10-s4p-5dec (D-205, A6): the time of a record over several plots says so, and so does it when opened.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { DailyLog } from '../../../types';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { openPlaceWords } from '../../logs/components/openPlace/openPlaceWords';
import { removedStillShownWords } from '../../sync/conflict/decisionWords';
import { AddedRow, BlockerRow, LegacyNote, TypedTag, WhoChip } from '../../logs/components/voiceResult/DayParts';
import { ProductBoxCard } from '../../logs/components/voiceResult/ProductRows';
import { withoutQuotes } from '../../logs/components/voiceResult/partNames';
import { showsProducts } from '../../logs/components/voiceResult/productModel';
import type { DayRecording } from './dayRecordings';
import { ListenControl, LogPhotos, StatusChip, useReflectCopy } from './RecordingParts';
import { NoteWaitBand, useNoteWait } from '../../approval/NoteWaitBand';
import type { DayListen } from './useDayListen';
import { AudienceLockChip } from '../../recordAudience/AudienceRow';
import { CheckProductsButton } from './CheckProducts';
import { getSessionUserId } from '../../../infrastructure/storage/AuthTokenStore';
import { ApprovalTrailChip } from '../../approval/ApprovalTrailChip';
import { sharedCountsOf } from '../shared/plotRecordContext';
import { SharedLine, SharedTag } from '../shared/SharedRecordParts';

const NO_IDS: ReadonlySet<string> = new Set();

/** A test id from a log id (ids can carry characters a test id should not). */
export const recId = (rec: DayRecording): string => rec.view.id;

/** Fix pass 1 (L5) — someone other than the signed-in person made it (unknown either way: told as his own). */
const madeBySomeoneElse = (log: DailyLog): boolean => {
    const maker = log.meta?.createdByOperatorId;
    const self = getSessionUserId();
    return !!maker && !!self && maker !== self;
};

/** The plots one log names, as named on the farm (or "not decided yet", D-204); '' for a log that names no plot. */
export const plotOf = (log: DailyLog, language: string | undefined): string => (isOpenPlaceLog(log) ? openPlaceWords(language).undecided
    : (log.context?.selection ?? []).flatMap(s => s.selectedPlotNames ?? []).filter(Boolean).join(', '));

/**
 * One recording, opened under its time chip: one small line (who · status · ऐका · बदला), then its work as rows. R14 B4: who only when
 * `showWho` (two or more people recorded that day, `namesWorthShowing`).
 */
export const RecordingInline: React.FC<{
    rec: DayRecording; listen: DayListen; testId: string; showWho: boolean; onEdit?: (log: DailyLog) => void;
    /**
     * R16 P5: "आजचा आढावा" draws the work lines, who / status / ▶ itself (the saved screen's lines, on the note's card); this is then ONLY what the
     * old opened card also held - बदला, the audience mark, the approval chip, औषधं तपासा, the photos, the notes about the record - moved, not dropped.
     */
    extrasOnly?: boolean;
}> = ({ rec, listen, testId, showWho, onEdit, extrasOnly = false }) => {
    const language = useOptionalLanguage()?.language;
    const copy = useReflectCopy();
    const { view } = rec;
    const entries = withoutQuotes(view.entries);
    const blockers = withoutQuotes(view.blockers);
    const boxed = (e: typeof entries[number]) => e.verified && showsProducts(e.products, language);
    const others = entries.filter(e => !boxed(e));
    const boxes = entries.flatMap(e => (boxed(e) && e.products ? [e.products] : []));
    const nothing = others.length === 0 && boxes.length === 0 && blockers.length === 0;
    // R18 F5 - his checked note says who approved it; an unchecked one carries the band at the foot instead of a grey chip.
    const wait = useNoteWait();
    const own = view.who.you;
    return (
        <div data-testid={testId} data-confirmed={view.confirmed ? 'yes' : 'no'} className={extrasOnly ? 'empty:hidden' : 'rounded-2xl border border-dashed border-stone-300 bg-white p-3'}>
            <div className="flex flex-wrap items-center gap-1.5 empty:hidden" data-testid={`${testId}-line`}>
                {!extrasOnly && showWho && <WhoChip who={view.who} testId={`${testId}-who`} />}
                {!extrasOnly && view.typed && <TypedTag testId={`${testId}-typed`} />}
                {!extrasOnly && <StatusChip confirmed={view.confirmed} testId={`${testId}-state`} checked={wait.checkedWords(own, rec.voiceLog.verification?.verifiedByOperatorId)} />}
                {/* D-204 — said about another place and not answered yet: "बदला" → "प्लॉट बदला" places it. */}
                {rec.logs.some(isOpenPlaceLog) && (
                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[12.5px] font-extrabold text-amber-900" data-testid={`${testId}-undecided`}>
                        {openPlaceWords(language).undecided}
                    </span>
                )}
                {/* lane PRV — a record the holder narrowed shows it in his list (only the holder is told). */}
                <AudienceLockChip audience={rec.voiceLog.audience} madeBySomeoneElse={madeBySomeoneElse(rec.voiceLog)} testId={`${testId}-audience`} />
                {!extrasOnly && !view.typed && <ListenControl rec={rec} listen={listen} testId={`${testId}-play`} />}
                {onEdit && rec.logs.map(l => (
                    <button key={l.id} type="button" onClick={() => { listen.stop(); onEdit(l); }} data-testid={`${testId}-edit-${l.id}`}
                        className="ml-auto inline-flex min-h-[40px] items-center gap-1 rounded-full border border-stone-300 bg-white px-3 text-[14px] font-extrabold text-stone-700">
                        <Pencil size={15} aria-hidden="true" /> {copy.edit}{rec.logs.length > 1 && plotOf(l, language) ? ` · ${plotOf(l, language)}` : ''}
                    </button>
                ))}
            </div>
            {/* D-149 part 5 (register S10, PROPOSED) - who approved it, or who raised a शंका; nothing when no other person decided. */}
            {rec.approval && <ApprovalTrailChip trail={rec.approval} testId={`${testId}-approval`} />}
            {/* lane IT5 (Task 2b) - "औषधं तपासा (N)": only for a person who holds the confirm-records authority; opens the review sheet on this record. */}
            <CheckProductsButton logs={rec.logs} testId={testId} />
            {view.legacyPartial && <LegacyNote testId={`${testId}-legacy`} />}
            {/* register G60 (F5) - a change he removed could not be taken back off this record: it says so, and why no confirm goes. */}
            {rec.logs.some(l => l.discardedEditStillShown) && (
                <p className="m-0 mt-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[13.5px] font-bold text-amber-900" data-testid={`${testId}-removed-edit`}>
                    {removedStillShownWords(language)}
                </p>
            )}
            {sharedCountsOf(rec.logs).map(plots => <div key={plots} className="mt-2"><SharedLine plots={plots} testId={`${testId}-shared`} /></div>)}
            {!extrasOnly && (
                <div className="mt-2 space-y-1.5" data-testid={`${testId}-parts`}>
                    {nothing && <p className="m-0 text-[14px] font-semibold text-stone-600" data-testid={`${testId}-nothing`}>{copy.nothingUnderstood}</p>}
                    {others.map(e => <AddedRow key={`${e.logId}:${e.id}`} entry={e} />)}
                    {boxes.map(b => <ProductBoxCard key={b.id} box={b} />)}
                    {blockers.map(b => <BlockerRow key={b.id} entry={b} />)}
                </div>
            )}
            {rec.logs.map(l => <LogPhotos key={l.id} logId={l.id} />)}
            {!extrasOnly && !view.confirmed && <NoteWaitBand viewer={wait.viewerOf(own)} testId={`${testId}-wait`} className="mt-2" />}
        </div>
    );
};

/** ONE row of time chips for a place's day; a tap opens that recording in place (a second tap closes it). */
export const RecordingTimes: React.FC<{
    recordings: readonly DayRecording[];
    listen: DayListen;
    /** Keeps test ids apart when one recording shows in two places (it named two plots). */
    idPrefix?: string;
    openKey?: string | null;
    /** Logs just told through the ONE mic: their chip is marked. */
    fresh?: ReadonlySet<string>;
    onEdit?: (log: DailyLog) => void;
    showKey?: boolean;
    /** R14 B4: the opened recording names its speaker only when two or more people recorded that day (the parent decides). */
    showWho: boolean;
}> = ({ recordings, listen, idPrefix = '', openKey = null, fresh = NO_IDS, onEdit, showKey = true, showWho }) => {
    const copy = useReflectCopy();
    const [open, setOpen] = useState<string | null>(openKey);
    const openRef = useRef<HTMLDivElement | null>(null);
    // A note's link lands on its recording, in sight.
    useEffect(() => { if (openKey) openRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [openKey]);
    const opened = recordings.find(r => r.key === open);
    return (
        <div>
            <div className="flex flex-wrap gap-2" data-testid={`rf-times-${idPrefix}`}>
                {recordings.map(r => {
                    const on = r.key === open;
                    const isNew = r.logs.some(l => fresh.has(l.id));
                    return (
                        <button key={r.key} type="button" aria-expanded={on} data-testid={`rf-time-${idPrefix}${recId(r)}`} data-confirmed={r.view.confirmed ? 'yes' : 'no'}
                            onClick={() => { listen.stop(); setOpen(on ? null : r.key); }}
                            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 px-3 text-[14.5px] font-extrabold ${on ? 'border-emerald-700 bg-emerald-700 text-white' : isNew ? 'border-emerald-600 bg-emerald-50 text-stone-900' : 'border-stone-200 bg-white text-stone-900'}`}>
                            <span className={`h-2 w-2 rounded-full ${on ? 'bg-white' : r.view.confirmed ? 'bg-emerald-500' : 'bg-stone-400'}`} aria-hidden="true" />
                            {r.view.timeLabel || (r.view.typed ? <TypedTag /> : '—')}
                            {sharedCountsOf(r.logs).map(plots => <SharedTag key={plots} plots={plots} />)}
                        </button>
                    );
                })}
            </div>
            {showKey && <p className="m-0 mt-1.5 text-[12.5px] font-semibold text-stone-600">{copy.timesKey}</p>}
            {opened && <div ref={openRef} className="mt-2"><RecordingInline rec={opened} listen={listen} testId={`rf-rec-${idPrefix}${recId(opened)}`} showWho={showWho} onEdit={onEdit} /></div>}
        </div>
    );
};
