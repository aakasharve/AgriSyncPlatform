/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B10 (founder round 2, card 2; the 25 Oct picture; merge-gate round 2 ruling 4) - "आजचा आढावा", ONE card per voice note, in time order.
 * A recording that named two plots is ONE card (its places named together), never one per plot.
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P5, picture r16-review, founder 16 Dec 2026: "the words were repeated") - the card is
 * now what the picture shows: the time, the length only when this phone knows it, ▶ that plays the clip right here (this sheet is THE place voice notes
 * play; `NotePlay`, never a dead ▶), the ONE status wording, then ONE line per part that was understood, written exactly as the saved screen writes it
 * (`partLineOf`: a machine's money with the machine, इतर खर्च the rest, every item in one line, no "+N"), the stoppage in red. The word-for-word
 * transcript is folded under "पूर्ण बोलणं वाचा" (it is no longer repeated on the card). Where the card sits (crop · plot) is the band above it
 * (`DayFeedSheet`), so the card no longer repeats its place. Under the lines, only what the old opened card also held and is still real: बदला, the audience
 * mark, the approval chip, औषधं तपासा, photos, the notes about the record (`RecordingInline` `extrasOnly`) - moved, not dropped.
 * Nothing is added up across cards (P4).
 */
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Pause, Play } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { ruleWithheldCopy } from '../../../i18n/ruleWithheldTranslations';
import type { DailyLog } from '../../../types';
import OriginalVoiceButton from '../../logs/components/originalVoice/OriginalVoiceButton';
import { mmss } from '../../logs/components/voiceResult/ClipPlayer';
import { TimePill, TypedTag, WhoChip } from '../../logs/components/voiceResult/DayParts';
import { usePlaybackSwitch } from '../../logs/components/voiceResult/playbackSwitch';
import { partNameIn } from '../../logs/components/voiceResult/partNames';
import { blockersLineOf, partLineOf } from '../../logs/components/voiceResult/partLines';
import { PARTS } from '../../logs/components/voiceResult/resultModel';
import { useResultStr } from '../../logs/components/voiceResult/resultStrings';
import { sharedCountsOf } from '../shared/plotRecordContext';
import { SharedTag } from '../shared/SharedRecordParts';
import type { DayRecording } from './dayRecordings';
import { StatusChip, useReflectCopy } from './RecordingParts';
import { RecordingInline, recId } from './RecordingTimes';
import type { DayListen } from './useDayListen';

/**
 * ▶ on the card, wherever he can listen (B10 review ruling 2): the clip on this phone (the page's one player), or, when only the server may play it, the
 * round `OriginalVoiceButton` (it asks the server and says honestly why not). None for a typed note, a form entry or withheld words.
 */
const NotePlay: React.FC<{ rec: DayRecording; listen: DayListen; testId: string }> = ({ rec, listen, testId }) => {
    const RS = useResultStr();
    const playbackAllowed = usePlaybackSwitch();
    const { view } = rec;
    if (view.wordsWithheld || view.typed || view.byForm) return null;
    const kind = listen.kindOf(rec);
    if (kind === 'server') {
        const farmId = listen.farmOf(rec);
        return farmId ? <OriginalVoiceButton compact dailyLogId={rec.voiceLog.id} farmId={farmId} /> : null;
    }
    if (kind !== 'clip' || playbackAllowed === false || !listen.clipOf(rec)) return null;
    const playing = listen.playing(rec);
    return (
        <button type="button" onClick={() => listen.toggle(rec)} aria-label={playing ? RS.stop : RS.play} data-testid={testId} data-playing={playing ? 'yes' : 'no'}
            className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-emerald-800 text-white shadow-[0_6px_14px_rgba(6,78,59,0.35)] active:scale-95">
            {playing ? <Pause size={24} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" className="ml-1" aria-hidden="true" />}
        </button>
    );
};

export const DayNoteCard: React.FC<{
    rec: DayRecording;
    listen: DayListen;
    /** R14 B4: the speaker only when two or more people recorded that day (the parent decides). */
    showWho: boolean;
    /** R16 P6: the note the observations list sent him to - scrolled to and ringed. */
    focused?: boolean;
    onEdit?: (log: DailyLog) => void;
}> = ({ rec, listen, showWho, focused = false, onEdit }) => {
    const language = useOptionalLanguage()?.language;
    const copy = useReflectCopy();
    const { view } = rec;
    const id = `rf-note-${recId(rec)}`;
    const length = listen.lengthOf(rec);
    const words = view.byForm || view.wordsWithheld ? '' : view.transcript;
    const [wordsOpen, setWordsOpen] = useState(false);
    const ref = useRef<HTMLElement | null>(null);
    useEffect(() => { if (focused) ref.current?.scrollIntoView?.({ block: 'center' }); }, [focused]);
    const lines = PARTS.flatMap(p => {
        const entries = view.entries.filter(e => e.part === p.key);
        const text = entries.length > 0 ? partLineOf(entries, p.key, language) : '';
        return text ? [{ part: p.key, tint: p.tint, text }] : [];
    });
    const stoppage = blockersLineOf(view.blockers);
    return (
        <article ref={ref} data-testid={id} data-focused={focused ? 'yes' : 'no'} data-confirmed={view.confirmed ? 'yes' : 'no'}
            className={`relative overflow-hidden rounded-2xl border bg-white shadow-sm ${focused ? 'border-amber-500 ring-2 ring-amber-400' : 'border-stone-200'}`}>
            <span className={`absolute inset-y-0 left-0 w-1.5 ${rec.cropColor}`} aria-hidden="true" />
            <div className="space-y-2 py-3 pl-4 pr-3">
                {/* wraps only for the server ▶'s answer line ("not on the server yet" …), which falls under the row */}
                <div className="flex flex-wrap items-center gap-2.5">
                    <NotePlay rec={rec} listen={listen} testId={`${id}-play`} />
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        {view.timeLabel && <span className="inline-flex" data-testid={`${id}-time`}><TimePill label={view.timeLabel} strong /></span>}
                        {length != null && <span className="text-[12.5px] font-extrabold tabular-nums text-stone-700" data-testid={`${id}-length`}>{mmss(length)}</span>}
                        <StatusChip confirmed={view.confirmed} testId={`${id}-state`} />
                        {view.typed && <TypedTag testId={`${id}-typed`} />}
                        {showWho && <WhoChip who={view.who} testId={`${id}-who`} />}
                        {sharedCountsOf(rec.logs).map(plots => <SharedTag key={plots} plots={plots} testId={`${id}-shared`} />)}
                    </span>
                </div>
                <div className="space-y-1.5" data-testid={`${id}-lines`}>
                    {lines.map(l => (
                        <div key={l.part} data-testid={`${id}-line-${l.part}`} className="flex items-start gap-2">
                            <span className="mt-0.5 inline-flex shrink-0 rounded-md px-1.5 py-0.5 text-[12px] font-extrabold text-stone-800" style={{ background: l.tint }}>{partNameIn(l.part, language)}</span>
                            <span className="min-w-0 flex-1 text-[15px] font-bold leading-snug text-stone-900 [overflow-wrap:anywhere]">{l.text}</span>
                        </div>
                    ))}
                    {stoppage && (
                        <div data-testid={`${id}-line-blockers`} className="flex items-start gap-2">
                            <span className="mt-0.5 inline-flex shrink-0 rounded-md bg-rose-100 px-1.5 py-0.5 text-[12px] font-extrabold text-rose-800">{copy.stoppage}</span>
                            <span className="min-w-0 flex-1 text-[15px] font-bold leading-snug text-rose-800 [overflow-wrap:anywhere]">{stoppage}</span>
                        </div>
                    )}
                    {lines.length === 0 && !stoppage && <p className="m-0 text-[14px] font-semibold text-stone-600" data-testid={`${id}-nothing`}>{copy.nothingUnderstood}</p>}
                </div>
                {view.wordsWithheld
                    ? <p className="m-0 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-[13.5px] font-bold leading-snug text-stone-700" data-testid={`${id}-withheld`}>{ruleWithheldCopy(language).recordWords}</p>
                    : words && (
                        <div>
                            <button type="button" onClick={() => setWordsOpen(o => !o)} aria-expanded={wordsOpen} data-testid={`${id}-words-toggle`}
                                className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-stone-300 bg-white px-3 text-[13.5px] font-extrabold text-stone-700 active:scale-95">
                                {copy.readWords}
                                <ChevronDown size={16} className={`transition-transform ${wordsOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                            </button>
                            {wordsOpen && <p className="m-0 mt-1.5 text-[14.5px] leading-snug text-stone-800" data-testid={`${id}-words`}>{words}</p>}
                        </div>
                    )}
                <RecordingInline rec={rec} listen={listen} testId={`rf-feed-rec-${recId(rec)}`} showWho={showWho} onEdit={onEdit} extrasOnly />
            </div>
        </article>
    );
};

/** A run of notes as cards, in the order given (time order). */
export const DayNoteCards: React.FC<{
    notes: readonly DayRecording[];
    listen: DayListen;
    showWho: boolean;
    focusKey?: string | null;
    onEdit?: (log: DailyLog) => void;
}> = ({ notes, listen, showWho, focusKey = null, onEdit }) => (
    <div className="space-y-2.5">
        {notes.map(rec => <DayNoteCard key={rec.key} rec={rec} listen={listen} showWho={showWho} focused={focusKey === rec.key} onEdit={onEdit} />)}
    </div>
);
