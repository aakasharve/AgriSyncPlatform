/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B10 (founder round 2, card 2; the 25 Oct picture; merge-gate round 2 ruling 4) - "आजचा आढावा", ONE card per voice
 * note, in time order. A recording that named two plots is ONE card (its places named together), never one per plot.
 *
 * The closed card: the time, the length only when this phone knows it, the ONE status wording, the title (`noteTitleOf`), the
 * place (and "N प्लॉट एकत्र" for one record over several plots), the speaker only when two or more people recorded that day,
 * his words in up to three lines (the rule line in their place when they are withheld; "लिहिलेलं" on a typed note; no words for a
 * form entry), and the groups it has with how many lines each. A ▶ beside his words plays the note right there, only where the
 * clip is on this phone and playback is allowed (`listenModel`); never a dead ▶.
 * A tap opens the existing `RecordingInline` under the card (what was understood, who · पक्कं · ऐका · बदला, औषधं तपासा, photos,
 * the approval chip). One card is open at a time.
 * Fix pass D4 ("no quoted words") is reversed for THIS screen only: the founder's round-2 card 2 asks for his words on the card.
 * Nothing is added up across cards (P4).
 */
import React, { useState } from 'react';
import { ChevronDown, MapPin, Pause, Play } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { ruleWithheldCopy } from '../../../i18n/ruleWithheldTranslations';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import type { DailyLog } from '../../../types';
import { mmss } from '../../logs/components/voiceResult/ClipPlayer';
import { TimePill, TypedTag, WhoChip } from '../../logs/components/voiceResult/DayParts';
import { PartIcon } from '../../logs/components/voiceResult/HisWords';
import { cropNameIn } from '../../logs/components/voiceResult/partNames';
import { usePlaybackSwitch } from '../../logs/components/voiceResult/playbackSwitch';
import { partMeta } from '../../logs/components/voiceResult/resultModel';
import { useResultStr } from '../../logs/components/voiceResult/resultStrings';
import { sharedCountsOf } from '../shared/plotRecordContext';
import { SharedTag } from '../shared/SharedRecordParts';
import type { DayRecording } from './dayRecordings';
import { groupCountsOf, noteTitleOf } from './dayNoteModel';
import { StatusChip, useReflectCopy } from './RecordingParts';
import { RecordingInline, plotOf, recId } from './RecordingTimes';
import type { DayListen } from './useDayListen';

const FARM_GLOBAL = 'FARM_GLOBAL';

/** Where the note was about: its plots as named on the farm; a crop with no plot by the crop's name; else the whole farm. */
const placeOf = (rec: DayRecording, language: string | undefined, wholeFarm: string): string => {
    const plots = [...new Set(rec.logs.map(l => plotOf(l, language)).filter(Boolean))];
    if (plots.length > 0) return plots.join(', ');
    const crops = [...new Set(rec.logs
        .flatMap(l => l.context?.selection ?? [])
        .filter(s => s.cropId && s.cropId !== FARM_GLOBAL)
        .map(s => cropNameIn(s.cropName, language) || s.cropName)
        .filter(Boolean))];
    return crops.length > 0 ? crops.join(', ') : wholeFarm;
};

/** ▶ on the closed card: only for a clip on this phone that may be played; nothing otherwise (the opened card says why). */
const NotePlay: React.FC<{ rec: DayRecording; listen: DayListen; testId: string }> = ({ rec, listen, testId }) => {
    const RS = useResultStr();
    const playbackAllowed = usePlaybackSwitch();
    if (rec.view.wordsWithheld || rec.view.typed || playbackAllowed === false) return null;
    if (listen.kindOf(rec) !== 'clip' || !listen.clipOf(rec)) return null;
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
    const groups = groupCountsOf(view, language);
    const words = view.byForm || view.wordsWithheld ? '' : view.transcript;
    return (
        <article data-testid={id} data-open={open ? 'yes' : 'no'} data-confirmed={view.confirmed ? 'yes' : 'no'}
            className="relative overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            <span className={`absolute inset-y-0 left-0 w-1.5 ${rec.cropColor}`} aria-hidden="true" />
            <div className="flex items-center gap-3 py-3 pl-4 pr-2">
                <NotePlay rec={rec} listen={listen} testId={`${id}-play`} />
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
                            <span className="inline-flex min-w-0 items-center gap-1 text-[13.5px] font-bold text-stone-700" data-testid={`${id}-place`}>
                                <MapPin size={14} className="shrink-0 text-emerald-700" aria-hidden="true" />{placeOf(rec, language, copy.wholeFarm)}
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
                                        <PartIcon part={g.part} size={14} />{`${g.label} ${digitsFor(g.count, language)}`}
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
