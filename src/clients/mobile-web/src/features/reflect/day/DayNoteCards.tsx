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
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { sharedCountsOf } from '../shared/plotRecordContext';
import { SharedTag } from '../shared/SharedRecordParts';
import type { DayRecording } from './dayRecordings';
import { StatusChip, useReflectCopy } from './RecordingParts';
import { NoteWaitBand, useNoteWait } from '../../approval/NoteWaitBand';
import { RecordingInline, recId } from './RecordingTimes';
import type { DayListen } from './useDayListen';

const WAVE_BARS = 14;

/** A small whole number from a note's id: the same id always gives the same number (the bars are a picture, never measured loudness). */
const seedOf = (id: string): number => {
    let h = 7;
    for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) % 9973;
    return h;
};

/** The bars' heights, in percent, for one note: a fixed picture per id (the approved pill's own curve). */
export const waveHeights = (id: string): number[] => {
    const seed = seedOf(id);
    return Array.from({ length: WAVE_BARS }, (_, i) => {
        const phrase = 0.55 + 0.45 * Math.sin(i * 0.23 + seed * 0.01);
        const syll = 0.5 + 0.5 * Math.abs(Math.sin(i * 0.9 + seed * 0.37) * Math.cos(i * 0.31 + seed * 0.11));
        const h = Math.min(1, 0.2 + 0.8 * phrase * syll);
        return Math.round(25 + h * 75);
    });
};

/**
 * R17 (sound wave C, founder 17 Dec): ONE pill in the card's top line - ▶ (or pause), short bars and the length. While it plays the pill is green and
 * reads elapsed / total (०:१२ / ०:३०). The whole pill is the button (48 px to touch). The length is shown only when this phone knows it, else —.
 */
const ClipPill: React.FC<{
    id: string; seedId: string; playing: boolean; progress: number; length: number | null; language?: string; onToggle: () => void;
    /** A server note (drawn through `OriginalVoiceButton`): its own button id, its own words and "still asking" state. */
    playTestId?: string; label?: string; busy?: boolean;
}> = ({ id, seedId, playing, progress, length, language, onToggle, playTestId, label, busy = false }) => {
    const RS = useResultStr();
    const heights = useMemo(() => waveHeights(seedId), [seedId]);
    const lit = playing ? Math.round(progress * WAVE_BARS) : WAVE_BARS;
    const clock = (sec: number) => digitsFor(mmss(sec), language);
    const lengthText = length == null ? null : playing ? `${clock(progress * length)} / ${clock(length)}` : clock(length);
    return (
        <span data-testid={`${id}-pill`} data-playing={playing ? 'yes' : 'no'}
            className={`relative inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-full border-[1.5px] pl-1.5 pr-3.5 text-[13px] font-extrabold tabular-nums ${playing ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
            {/* the whole pill is the button: it lies over the pictures, so any tap on the pill plays or stops */}
            <button type="button" onClick={onToggle} aria-label={label ?? (playing ? RS.stop : RS.play)} aria-busy={busy || undefined} disabled={busy}
                data-testid={playTestId ?? `${id}-play`} data-playing={playing ? 'yes' : 'no'}
                className="absolute inset-0 z-10 rounded-full active:bg-emerald-900/20 disabled:cursor-wait" />
            <span aria-hidden="true" className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${playing ? 'bg-white text-emerald-700' : 'bg-emerald-800 text-white'}`}>
                {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
            </span>
            <span data-testid={`${id}-bars`} aria-hidden="true" className="flex h-[22px] items-center gap-[2px]">
                {heights.map((h, i) => (
                    <i key={i} className={`block w-[3px] rounded-[3px] ${playing ? 'bg-white' : 'bg-emerald-600'}`} style={{ height: `${h}%`, opacity: playing && i >= lit ? 0.45 : 1 }} />
                ))}
            </span>
            {lengthText != null
                ? <span data-testid={`${id}-length`}>{lengthText}</span>
                : <span data-testid={`${id}-length-unknown`}>—</span>}
        </span>
    );
};

/**
 * What he can play on the card, wherever he can listen (B10 review ruling 2): the clip on this phone (the page's one player, drawn as the pill),
 * or, when only the server may play it, the SAME pill drawn through `OriginalVoiceButton` (R17: it asks the server and says honestly why not; its
 * clock is the player's own). None for a typed note, a form entry or withheld words.
 */
const NotePlay: React.FC<{ rec: DayRecording; listen: DayListen; testId: string; language?: string }> = ({ rec, listen, testId, language }) => {
    const playbackAllowed = usePlaybackSwitch();
    const { view } = rec;
    if (view.wordsWithheld || view.typed || view.byForm) return null;
    const kind = listen.kindOf(rec);
    if (kind === 'server') {
        const farmId = listen.farmOf(rec);
        if (!farmId) return null;
        const known = listen.lengthOf(rec);
        return (
            <OriginalVoiceButton compact dailyLogId={rec.voiceLog.id} farmId={farmId}
                renderCompact={p => (
                    <ClipPill id={testId.replace(/-play$/, '')} seedId={rec.voiceLog.id} playing={p.playing} progress={p.progress}
                        length={known ?? (p.duration != null ? Math.round(p.duration) : null)} language={language} onToggle={p.onTap}
                        playTestId={p.testId} label={p.label} busy={p.loading} />
                )} />
        );
    }
    if (kind !== 'clip' || playbackAllowed === false || !listen.clipOf(rec)) return null;
    const playing = listen.playing(rec);
    return <ClipPill id={testId.replace(/-play$/, '')} seedId={rec.voiceLog.id} playing={playing} progress={listen.progress} length={listen.lengthOf(rec)} language={language} onToggle={() => listen.toggle(rec)} />;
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
    // the length stands as plain text only where there is no pill; the pill (a clip on this phone, or a note the server plays) carries it otherwise
    const kind = listen.kindOf(rec);
    const pilled = !view.typed && !view.byForm && !view.wordsWithheld && ((kind === 'clip' && !!listen.clipOf(rec)) || (kind === 'server' && !!listen.farmOf(rec)));
    const plainLength = pilled ? null : listen.lengthOf(rec);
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
    // R18 F5 - his checked note says who approved it; an unchecked one carries the band at the card's foot (no grey chip on top).
    const wait = useNoteWait();
    return (
        <article ref={ref} data-testid={id} data-focused={focused ? 'yes' : 'no'} data-confirmed={view.confirmed ? 'yes' : 'no'}
            className={`relative overflow-hidden rounded-2xl border bg-white shadow-sm ${focused ? 'border-amber-500 ring-2 ring-amber-400' : 'border-stone-200'}`}>
            <span className={`absolute inset-y-0 left-0 w-1.5 ${rec.cropColor}`} aria-hidden="true" />
            <div className="space-y-2 py-3 pl-4 pr-3">
                {/* wraps only for the server ▶'s answer line ("not on the server yet" …), which falls under the row */}
                <div className="flex flex-wrap items-center gap-2" data-testid={`${id}-top`}>
                    <NotePlay rec={rec} listen={listen} testId={`${id}-play`} language={language} />
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        {view.timeLabel && <span className="inline-flex" data-testid={`${id}-time`}><TimePill label={digitsFor(view.timeLabel, language)} strong /></span>}
                        {plainLength != null && <span className="text-[12.5px] font-extrabold tabular-nums text-stone-700" data-testid={`${id}-length`}>{digitsFor(mmss(plainLength), language)}</span>}
                        <StatusChip confirmed={view.confirmed} testId={`${id}-state`} checked={wait.checkedWords(view.who.you, rec.voiceLog.verification?.verifiedByOperatorId)} />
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
                {!view.confirmed && <NoteWaitBand viewer={wait.viewerOf(view.who.you)} testId={`${id}-wait`} />}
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
