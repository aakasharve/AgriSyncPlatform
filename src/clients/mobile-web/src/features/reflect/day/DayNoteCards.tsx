/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B10 (founder round 2, card 2; the 25 Oct picture; merge-gate round 2 ruling 4) - "आजचा आढावा", ONE card per voice
 * note, in time order. A recording that named two plots is ONE card (its places named together), never one per plot.
 *
 * The closed card: the time, the length only when this phone knows it, the ONE status wording, the title (`noteTitleOf`), the
 * place as crop · plot (`notePlacesOf`; and "N प्लॉट एकत्र" for one record over several plots), the speaker only when two or more
 * people recorded that day, his words in up to three lines (the rule line in their place when they are withheld; "लिहिलेलं" on a
 * typed note; no words for a form entry), and the groups it has (`groupCountsOf`: line counts, and मजूर with only the one count
 * he said). B10b: a ▶ beside his words wherever he can listen - the clip on this phone, or the server's original voice
 * (`listenModel`); never a dead ▶.
 * A tap opens the existing `RecordingInline` under the card (what was understood, who · पक्कं · ऐका · बदला, औषधं तपासा, photos,
 * the approval chip). One card is open at a time.
 * Fix pass D4 ("no quoted words") is reversed for THIS screen only: the founder's round-2 card 2 asks for his words on the card.
 * Nothing is added up across cards (P4).
 */
import React, { useState } from 'react';
import { ChevronDown, MapPin, Pause, Play } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { ruleWithheldCopy } from '../../../i18n/ruleWithheldTranslations';
import type { DailyLog } from '../../../types';
import OriginalVoiceButton from '../../logs/components/originalVoice/OriginalVoiceButton';
import { mmss } from '../../logs/components/voiceResult/ClipPlayer';
import { TimePill, TypedTag, WhoChip } from '../../logs/components/voiceResult/DayParts';
import { PartIcon } from '../../logs/components/voiceResult/HisWords';
import { usePlaybackSwitch } from '../../logs/components/voiceResult/playbackSwitch';
import { partMeta } from '../../logs/components/voiceResult/resultModel';
import { useResultStr } from '../../logs/components/voiceResult/resultStrings';
import { sharedCountsOf } from '../shared/plotRecordContext';
import { SharedTag } from '../shared/SharedRecordParts';
import type { DayRecording } from './dayRecordings';
import { groupChipText, groupCountsOf, noteTitleOf, notePlacesOf } from './dayNoteModel';
import { StatusChip, useReflectCopy } from './RecordingParts';
import { RecordingInline, recId } from './RecordingTimes';
import type { DayListen } from './useDayListen';

/**
 * ▶ on the closed card, wherever he can listen (B10 review ruling 2): the clip on this phone (the page's one player), or, when
 * only the server may play it, the round `OriginalVoiceButton` (it asks the server and says honestly why not). None for a typed
 * note, a form entry or withheld words. Once the card is open, its own "मूळ आवाज ऐका" stands under it, so the round server ▶
 * gives way (one player per note, never two).
 */
const NotePlay: React.FC<{ rec: DayRecording; listen: DayListen; open: boolean; testId: string }> = ({ rec, listen, open, testId }) => {
    const RS = useResultStr();
    const playbackAllowed = usePlaybackSwitch();
    const { view } = rec;
    if (view.wordsWithheld || view.typed || view.byForm) return null;
    const kind = listen.kindOf(rec);
    if (kind === 'server') {
        const farmId = listen.farmOf(rec);
        return farmId && !open ? <OriginalVoiceButton compact dailyLogId={rec.voiceLog.id} farmId={farmId} /> : null;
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
    open: boolean;
    onToggle: () => void;
    onEdit?: (log: DailyLog) => void;
}> = ({ rec, listen, showWho, open, onToggle, onEdit }) => {
    const language = useOptionalLanguage()?.language;
    const copy = useReflectCopy();
    const { view } = rec;
    const id = `rf-note-${recId(rec)}`;
    const length = listen.lengthOf(rec);
    const groups = groupCountsOf(view, language, rec.logs);
    const words = view.byForm || view.wordsWithheld ? '' : view.transcript;
    return (
        <article data-testid={id} data-open={open ? 'yes' : 'no'} data-confirmed={view.confirmed ? 'yes' : 'no'}
            className="relative overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            <span className={`absolute inset-y-0 left-0 w-1.5 ${rec.cropColor}`} aria-hidden="true" />
            {/* wraps only for the server ▶'s answer line ("not on the server yet" …), which falls under the row */}
            <div className="flex flex-wrap items-center gap-3 py-3 pl-4 pr-2">
                <NotePlay rec={rec} listen={listen} open={open} testId={`${id}-play`} />
                <button type="button" onClick={onToggle} aria-expanded={open} data-testid={`${id}-open`} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                            {view.timeLabel && <span className="inline-flex" data-testid={`${id}-time`}><TimePill label={view.timeLabel} /></span>}
                            {length != null && <span className="text-[12.5px] font-extrabold tabular-nums text-stone-700" data-testid={`${id}-length`}>{mmss(length)}</span>}
                            <StatusChip confirmed={view.confirmed} testId={`${id}-state`} />
                            {view.typed && <TypedTag testId={`${id}-typed`} />}
                        </span>
                        <span className="mt-1 block text-[17px] font-extrabold leading-snug text-stone-900" data-testid={`${id}-title`}>{noteTitleOf(rec, language)}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="inline-flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-testid={`${id}-place`}>
                                {notePlacesOf(rec, language, copy.wholeFarm).map((place, i) => (
                                    <span key={place} className="inline-flex min-w-0 items-center gap-1 text-[13.5px] font-bold text-stone-700" data-testid={`${id}-place-${i}`}>
                                        <MapPin size={14} className="shrink-0 text-emerald-700" aria-hidden="true" />{place}
                                    </span>
                                ))}
                            </span>
                            {sharedCountsOf(rec.logs).map(plots => <SharedTag key={plots} plots={plots} testId={`${id}-shared`} />)}
                            {showWho && <WhoChip who={view.who} testId={`${id}-who`} />}
                        </span>
                        {view.wordsWithheld
                            ? <span className="mt-1.5 block rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-[13.5px] font-bold leading-snug text-stone-700" data-testid={`${id}-withheld`}>{ruleWithheldCopy(language).recordWords}</span>
                            : words && <span className="mt-1.5 block line-clamp-3 text-[14.5px] leading-snug text-stone-800" data-testid={`${id}-words`}>{words}</span>}
                        {groups.length > 0 && (
                            <span className="mt-2 flex flex-wrap gap-1.5" data-testid={`${id}-groups`}>
                                {groups.map(g => (
                                    <span key={g.part} data-testid={`${id}-group-${g.part}`} style={{ background: partMeta(g.part).tint }}
                                        className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[12.5px] font-extrabold text-stone-800">
                                        <PartIcon part={g.part} size={14} />{groupChipText(g, language)}
                                    </span>
                                ))}
                            </span>
                        )}
                    </span>
                    <ChevronDown size={20} className={`shrink-0 text-stone-500 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
            </div>
            {open && (
                <div className="px-3 pb-3">
                    <RecordingInline rec={rec} listen={listen} testId={`rf-feed-rec-${recId(rec)}`} showWho={showWho} onEdit={onEdit} />
                </div>
            )}
        </article>
    );
};

/** The day's notes as cards, in time order; one open at a time (a second tap closes it). */
export const DayNoteCards: React.FC<{
    notes: readonly DayRecording[];
    listen: DayListen;
    showWho: boolean;
    onEdit?: (log: DailyLog) => void;
}> = ({ notes, listen, showWho, onEdit }) => {
    const [open, setOpen] = useState<string | null>(null);
    return (
        <div className="space-y-2.5" data-testid="rf-notes">
            {notes.map(rec => (
                <DayNoteCard key={rec.key} rec={rec} listen={listen} showWho={showWho} open={open === rec.key}
                    onToggle={() => setOpen(o => (o === rec.key ? null : rec.key))} onEdit={onEdit} />
            ))}
        </div>
    );
};
