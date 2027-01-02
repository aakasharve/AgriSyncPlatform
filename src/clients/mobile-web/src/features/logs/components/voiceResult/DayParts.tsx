/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13; inventory LP-14, LP-15, LP-21) — the plot's WHOLE DAY.
 *
 * Founder PLR-D1 rounds 2-3: "current = glanceable, older = clickable". What this recording ADDED is
 * highlighted ("यातून काय समजलं"); one row per part for the day, open when this recording touched it, with
 * every entry tied to the time (and speaker) of the recording it came from; the day's earlier recordings are
 * listed NEWEST FIRST, each playable when its clip is on this phone, each "पक्कं केलं" or "पक्कं नाही", and
 * one filled in by hand says so ("लिहिलेलं", the preview's tag) instead of looking like a recording whose
 * sound is missing.
 *
 * No FARM QUANTITY is summed or worked out here (P4): every hour, rupee and headcount is shown as he said it
 * ("3 पुरुष · 2 महिला", never "5 जण"), so nothing needs the "आपोआप मोजलं" label. The only numbers the screen
 * counts itself are its own rows (how many times he spoke today), as the approved preview shows them.
 * An item the server could not find in his words carries the approved "हे मी नक्की ऐकलं नाही — बरोबर आहे का?"
 * flag and is never a row's headline.
 * The preview's change-window label ("बदल करता येतो", LP-15) is left out on purpose: there is no 24-hour
 * change window behind it yet, and a label for a rule the app does not keep would be a P5 control.
 * Lane L6b: a spray / fertiliser entry of the day reads as the design's product box (`ProductBoxCard`), and the
 * typed marks follow his language ("लिहिलेलं" / "Typed").
 * spec: plr-d10-s4p-5dec (D-205, A6): a page that shows one plot may pass `noteOf`, a mark beside a value that is not
 * that plot's own (a record over several plots). The result screen passes none and is unchanged.
 */
import { AddedFromMark } from './AddedFromMark';
import React, { useState } from 'react';
import { NoteWaitBand, useNoteWait } from '../../../approval/NoteWaitBand';
import { ChevronDown, HelpCircle, Keyboard, User } from 'lucide-react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import type { VoiceClipCacheRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { CategoryIcon } from '../shramsathi/understandingRing';
import ClipPlayer from './ClipPlayer';
import MoneyWordsWithheldCard from '../originalVoice/MoneyWordsWithheldCard';
import { PartIcon, Words } from './HisWords';
import { ProductBoxCard } from './ProductRows';
import { showsProducts } from './productModel';
import { resultCopy } from './resultCopy';
import { markTranscript, partMeta, type BlockerEntry, type PartEntry, type PartKey, type RecordingView, type Who } from './resultModel';
import { useResultStr } from './resultStrings';
import { partNameIn } from './partNames';

const SANS = "'Noto Sans Devanagari', sans-serif";
const SERIF = "'Noto Serif Devanagari', serif";

export const TimePill: React.FC<{ label: string; strong?: boolean }> = ({ label, strong }) => (
    label ? <span className={`inline-block shrink-0 rounded-full border px-2 py-0.5 text-[12px] font-extrabold ${strong ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-stone-300 bg-stone-100 text-stone-700'}`}>{label}</span> : null
);

/** WHO spoke a recording: always a real name (lane IT4 Task 0b) - the holder's own name too, an unknown name as the unknown label. */
export const WhoChip: React.FC<{ who: Who; testId?: string }> = ({ who, testId }) => (
    <span data-testid={testId} data-you={who.you ? 'yes' : 'no'}
        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-extrabold ${who.you ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-blue-300 bg-blue-50 text-blue-900'}`}>
        <User size={12} aria-hidden="true" />{who.name}
    </span>
);

/** "लिहिलेलं": an entry with no recording behind it (filled in by hand, or typed to Sathi). */
export const TypedTag: React.FC<{ testId?: string }> = ({ testId }) => (
    <span data-testid={testId} className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400 bg-amber-50 px-2 py-0.5 text-[12px] font-extrabold text-amber-900">
        <Keyboard size={12} aria-hidden="true" />{resultCopy(useOptionalLanguage()?.language).typedTag}
    </span>
);

/** Lane F1 (review N9): a record the server holds only as task lines — some of its details are not available. */
export const LegacyNote: React.FC<{ testId?: string }> = ({ testId = 'vr-legacy-note' }) => (
    <div data-testid={testId} className="mt-1 text-[12.5px] font-semibold text-stone-600" style={{ fontFamily: SANS }}>
        {resultCopy(useOptionalLanguage()?.language).legacyPartial}
    </div>
);

/** Lane L6b (design `TypedLog.tsx` TypedNote): stands where the player would be — there is no recording to play. */
export const TypedNote: React.FC<{ testId?: string }> = ({ testId = 'vr-typed-note' }) => (
    <div data-testid={testId} className="flex items-center gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3" style={{ fontFamily: SANS }}>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-amber-500 text-white"><Keyboard size={24} aria-hidden="true" /></span>
        <span className="text-[14px] font-bold leading-snug text-amber-950">{resultCopy(useOptionalLanguage()?.language).typedNote}</span>
    </div>
);

/** The approved "not sure I heard this" flag, for an item the server could not find in his words. */
export const UnsureFlag: React.FC<{ testId?: string }> = ({ testId }) => {
    const RS = useResultStr();
    return (
    <div data-testid={testId} className="mb-1 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1">
        <HelpCircle size={14} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
        <span className="text-[12.5px] font-bold leading-snug text-amber-800" style={{ fontFamily: SANS }}>{RS.unsure}</span>
    </div>
    );
};

/** One thing this recording added. An unverified one is flagged and set in plain weight, never as a fact. */
export const AddedRow: React.FC<{ entry: PartEntry }> = ({ entry }) => {
    const m = partMeta(entry.part);
    const language = useOptionalLanguage()?.language;
    return (
        <div data-testid={`vr-added-${entry.id}`} data-part={entry.part} data-verified={entry.verified ? 'yes' : 'no'}
            className={`flex items-start gap-2.5 rounded-xl border-l-4 p-2.5 ${entry.verified ? 'border-emerald-600 bg-emerald-50' : 'border-amber-400 bg-white'}`}>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: m.tint }}><PartIcon part={entry.part} size={24} /></span>
            <div className="min-w-0 flex-1">
                <div className="text-[12px] font-extrabold text-stone-600">{partNameIn(entry.part, language)}</div>
                {!entry.verified && <UnsureFlag testId={`vr-unsure-${entry.id}`} />}
                {entry.value && (
                    <div className={`leading-tight text-stone-900 ${entry.verified ? 'text-[20px] font-extrabold' : 'text-[16px] font-semibold'}`} style={{ fontFamily: SANS }}>{entry.value}</div>
                )}
                {entry.quote && entry.quote !== entry.value && (
                    <div className="mt-0.5 text-[13px] text-stone-700"><mark className="rounded px-1 text-inherit" style={{ background: m.tint }}>“{entry.quote}”</mark></div>
                )}
            </div>
        </div>
    );
};

/** A stoppage this recording reported ("अडथळे / अडचणी", the ring's own word for it). */
export const BlockerRow: React.FC<{ entry: BlockerEntry }> = ({ entry }) => {
    const RS = useResultStr();
    return (
    <div data-testid={`vr-blocker-${entry.id}`} className="flex items-start gap-2.5 rounded-xl border-l-4 border-orange-500 bg-orange-50 p-2.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-100"><CategoryIcon name="blockers" size={24} /></span>
        <div className="min-w-0 flex-1">
            <div className="text-[12px] font-extrabold text-stone-600">{RS.blockers}</div>
            {!entry.verified && <UnsureFlag testId={`vr-blocker-unsure-${entry.id}`} />}
            {entry.value && <div className="text-[18px] font-extrabold leading-tight text-stone-900" style={{ fontFamily: SANS }}>{entry.value}</div>}
            {entry.quote && entry.quote !== entry.value && <div className="mt-0.5 text-[13px] text-stone-700">“{entry.quote}”</div>}
        </div>
    </div>
    );
};

/**
 * Every entry of one part of the day, each tied to the time (and speaker) of the recording it came from. Shared by `DayRow`
 * (आढावा, Reflect) and the result screen's one-line-per-part list (lane IT4 `DaySummaryLines`).
 */
export const DayEntries: React.FC<{
    part: PartKey; entries: readonly PartEntry[]; byLog: ReadonlyMap<string, RecordingView>; showWho: boolean; nowIds: ReadonlySet<string>;
    noteOf?: (logId: string) => React.ReactNode;
}> = ({ part, entries, byLog, showWho, nowIds, noteOf }) => {
    const language = useOptionalLanguage()?.language;
    const m = partMeta(part);
    return (
        <>
            {entries.map(e => {
                const rec = byLog.get(e.logId);
                const isNew = nowIds.has(e.logId);
                return (
                    <div key={e.id} data-testid={`vr-day-entry-${e.id}`} className={`rounded-xl border-l-4 px-2.5 py-1.5 ${isNew ? 'border-emerald-600 bg-emerald-50' : 'border-stone-300 bg-white'}`}>
                        <div className="flex flex-wrap items-center gap-1.5">
                            {rec && <TimePill label={rec.timeLabel} strong={isNew} />}
                            {rec && showWho && <WhoChip who={rec.who} />}
                            {rec?.typed && <TypedTag />}
                            <AddedFromMark rec={rec} testId={`vr-day-added-${e.id}`} />
                            {noteOf?.(e.logId)}
                        </div>
                        {rec?.legacyPartial && <LegacyNote testId={`vr-day-legacy-${e.id}`} />}
                        {!e.verified && <UnsureFlag testId={`vr-day-unsure-${e.id}`} />}
                        {e.verified && showsProducts(e.products, language) ? <div className="mt-1"><ProductBoxCard box={e.products} /></div> : (
                            <>
                                {e.value && <div className={`leading-tight text-stone-900 ${e.verified ? 'text-[18px] font-extrabold' : 'text-[15px] font-semibold'}`}>{e.value}</div>}
                                {e.quote && e.quote !== e.value && <div className="mt-0.5 text-[12.5px] text-stone-700"><mark className="rounded px-1 text-inherit" style={{ background: m.tint }}>{e.quote}</mark></div>}
                            </>
                        )}
                    </div>
                );
            })}
        </>
    );
};

/**
 * One glanceable line per part for the whole day; open when this recording touched it, else one tap away. Lane RF2:
 * `defaultOpen` — आढावा's plot-day view opens every part, so each value shows beside the time it was told.
 */
export const DayRow: React.FC<{ part: PartKey; entries: readonly PartEntry[]; byLog: ReadonlyMap<string, RecordingView>; touched: boolean; showWho: boolean; nowIds: ReadonlySet<string>; defaultOpen?: boolean; noteOf?: (logId: string) => React.ReactNode }> = ({
    part, entries, byLog, touched, showWho, nowIds, defaultOpen = false, noteOf,
}) => {
    const RS = useResultStr();
    const [open, setOpen] = useState(touched || defaultOpen);
    const language = useOptionalLanguage()?.language;
    const m = partMeta(part);
    // The headline is the latest thing the server could VERIFY; an unsure item is never the headline.
    const last = entries.find(e => e.verified);
    return (
        <section data-testid={`vr-day-${part}`} data-open={open ? 'yes' : 'no'} data-touched={touched ? 'yes' : 'no'}
            className={`rounded-2xl border bg-white ${touched ? 'border-emerald-400' : 'border-stone-200'}`}>
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} data-testid={`vr-day-row-${part}`} className="flex w-full items-center gap-2.5 p-2.5 text-left">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{ background: m.tint }}><PartIcon part={part} size={22} /></span>
                <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-extrabold text-stone-600">{partNameIn(part, language)}</span>
                    <span className="block truncate text-[16px] font-extrabold text-stone-900" data-testid={`vr-day-head-${part}`}>
                        {last ? (last.value ?? last.quote ?? '') : <span className="text-[13px] font-bold text-amber-800">{RS.unsure}</span>}
                    </span>
                    {last && noteOf && <span className="flex empty:hidden">{noteOf(last.logId)}</span>}
                </span>
                {touched && <span className="rounded-full bg-emerald-700 px-1.5 py-0.5 text-[12px] font-extrabold text-white">{RS.newTag}</span>}
                <ChevronDown size={18} className={`shrink-0 text-stone-500 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <div className="space-y-1.5 border-t border-stone-100 p-2.5" data-testid={`vr-day-history-${part}`}>
                    <DayEntries part={part} entries={entries} byLog={byLog} showWho={showWho} nowIds={nowIds} noteOf={noteOf} />
                </div>
            )}
        </section>
    );
};

/**
 * One of the day's earlier recordings: time, who, confirmed or not, his words, and ▶ when its clip is on this phone. R14 B4: who only when
 * `showWho` (two or more people recorded that day, `namesWorthShowing`).
 */
export const EarlierRecording: React.FC<{
    rec: RecordingView; clip?: VoiceClipCacheRecord; playing: boolean; progress: number; lengthSec: number | null; onToggle: () => void; showWho: boolean;
}> = ({ rec, clip, playing, progress, lengthSec, onToggle, showWho }) => {
    const RS = useResultStr();
    const language = useOptionalLanguage()?.language;
    // R18 F5 - a checked recording keeps its green chip (on the speaker's phone: who approved it); an unchecked one carries the ONE
    // amber band under its row (shown even while the recording is folded), never the small grey "पक्कं नाही".
    const wait = useNoteWait();
    return (
    <details data-testid={`vr-earlier-${rec.id}`} className="rounded-2xl border border-stone-200 bg-white p-2.5">
        <summary className="cursor-pointer list-none">
            <span className="flex items-center gap-2">
                <TimePill label={rec.timeLabel} />
                {showWho && <WhoChip who={rec.who} testId={`vr-earlier-who-${rec.id}`} />}
                {rec.typed && <TypedTag testId={`vr-earlier-typed-${rec.id}`} />}
                <span className="min-w-0 flex-1 truncate text-sm text-stone-700" style={{ fontFamily: SERIF }}>{rec.transcript}</span>
                {rec.confirmed && (
                    <span className="shrink-0 text-[12px] font-extrabold text-emerald-700" data-testid={`vr-earlier-state-${rec.id}`}>
                        ✔ {wait.checkedWords(rec.who.you, rec.log.verification?.verifiedByOperatorId) ?? RS.confirmedBadge}
                    </span>
                )}
            </span>
            {!rec.confirmed && <NoteWaitBand viewer={wait.viewerOf(rec.who.you)} testId={`vr-earlier-wait-${rec.id}`} className="mt-2" />}
        </summary>
        <div className="mt-2">
            {rec.wordsWithheld
                ? <MoneyWordsWithheldCard testId={`vr-earlier-withheld-${rec.id}`} />
                : rec.transcript && <Words runs={markTranscript(rec.transcript, rec.entries)} size="text-[16px]" testId={`vr-earlier-words-${rec.id}`} />}
            {(rec.entries.length > 0 || rec.blockers.length > 0) && (
                <div className="mb-2 space-y-1.5">
                    {rec.entries.map(e => <AddedRow key={e.id} entry={e} />)}
                    {rec.blockers.map(b => <BlockerRow key={b.id} entry={b} />)}
                </div>
            )}
            {rec.typed
                ? <TypedNote testId={`vr-earlier-typed-note-${rec.id}`} />
                : clip && <ClipPlayer clipKey={clip.id} durationSec={lengthSec} playing={playing} progress={progress} onToggle={onToggle} testId={`vr-earlier-play-${rec.id}`} nativeDigits={language !== 'en'} />}
        </div>
    </details>
    );
};
