/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13; inventory LP-24, V-5) — today's activity feed with
 * its recordings, ported from the approved preview (postVoiceResult/ClipGlance.tsx, ReflectActivityPreview).
 *
 * In the feed on आढावा: ▶ on a card ONLY when that log's clip is on this phone (never a guessed clip), plus a
 * snippet of his words. Pressing a card opens everything understood from that one recording (his marked
 * words, the player, part by part) instead of jumping straight into the edit form; "बदला" there still opens
 * the edit form, so nothing is lost. A card with no real log behind it opens as it always did.
 *
 * One recording that named several plots became one log per plot, and only the log carrying his words holds
 * the clip link: every plot's card of that recording plays that same clip and opens that same recording.
 *
 * R18 (3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it"): the glance reads
 * the one see-money rule itself (`useMoneySeat`), so a seat without it sees no amount of any recording, his own included.
 */
import React, { useMemo, useState } from 'react';
import { NoteWaitBand, useNoteWait } from '../../../approval/NoteWaitBand';
import { Pencil } from 'lucide-react';
import { BackStrip } from '../../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../../shared/components/ui/TitleBand';
import type { VoiceClipCacheRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { clipScanFloor } from '../../../../infrastructure/voice/clipLogLink';
import type { DailyLog } from '../../../../types';
import { PHONE_COLUMN } from '../phoneColumn';
import { FEED_STR, TodayActivitySheet, type FeedEntry } from '../TodayActivityFeed';
import ClipPlayer, { mmss } from './ClipPlayer';
import { AddedRow, BlockerRow, WhoChip } from './DayParts';
import { Words } from './HisWords';
import { blockersOf, groupByRecording, isConfirmed, markTranscript, partEntriesOf, primaryOf, type BlockerEntry } from './resultModel';
import { useResultStr } from './resultStrings';
import { clipSeconds, useClipPlayback, useLogClips, type AudioFactory } from './useClipPlayback';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import { useMoneySeat } from '../../../finance/questions/useMoneySeat';

const SANS = "'Noto Sans Devanagari', sans-serif";

// PROPOSED (Marathi) — the preview's line for a recording nothing was understood from.
const NOTHING = 'या बोलण्यातून अजून काही समजलं नाही';

interface GlanceProps {
    entry: FeedEntry;
    /** Every log the recording behind this card became (the card's own log among them). */
    recording?: readonly DailyLog[];
    clip?: VoiceClipCacheRecord;
    playing: boolean;
    progress: number;
    lengthSec: number | null;
    onToggle: () => void;
    onEdit: () => void;
    onClose: () => void;
}

/** Full-screen: one recording, its words, its player, and everything understood from it. */
export const ClipGlanceSheet: React.FC<GlanceProps> = ({ entry, recording, clip, playing, progress, lengthSec, onToggle, onEdit, onClose }) => {
    const RS = useResultStr();
    const language = useOptionalLanguage()?.language;
    const logs = recording && recording.length > 0 ? recording : entry.log ? [entry.log] : [];
    const said = primaryOf(logs)?.fullTranscript?.trim() ?? '';
    // Lane IT-D2 (founder D-123b): this sheet writes its numbers and times in Devanagari digits in Marathi mode.
    // R18 - a seat that may not see money: every amount left out (`hiddenMoney`), fail closed (no farm yet = hidden).
    const hideMoney = !useMoneySeat().maySee;
    const entries = logs.flatMap(l => partEntriesOf(l, language, true, undefined, hideMoney));
    const blockers: BlockerEntry[] = logs.flatMap(l => blockersOf(l, language));
    const words = said ? markTranscript(said, entries) : [];
    const confirmed = logs.length > 0 && logs.every(isConfirmed);
    const wait = useNoteWait();
    return (
        <div className="fixed inset-0 z-[60] flex justify-center bg-stone-900/30">
            <div className={`flex h-full flex-col bg-stone-50 ${PHONE_COLUMN}`} role="dialog" aria-modal="true" aria-label={FEED_STR.title} data-testid="clip-glance" style={{ fontFamily: SANS }}>
                {/* spec: r18-build-plan-2026-12-31 (W10.1) - the time is the band's name; who spoke it and its state go under it. */}
                <div className="shrink-0">
                    <TitleBand title={digitsFor(entry.timeLabel, language)} testId="clip-glance-title"
                        sub={(
                            <span className="inline-flex flex-wrap items-center justify-center gap-2">
                                {/* Who spoke it, the result screen's way: a real name, the phone holder's own name too (lane IT5; never "तुम्ही"). */}
                                <WhoChip who={{ name: entry.loggedBy, you: !!entry.byYou }} testId="clip-glance-who" />
                                {/* R18 F5 - checked: the green chip; unchecked: the amber band at the foot of the note (below). */}
                                {confirmed && (
                                    <span className="text-emerald-700" data-testid="clip-glance-state">
                                        ✔ {wait.checkedWords(!!entry.byYou, primaryOf(logs)?.verification?.verifiedByOperatorId) ?? RS.confirmedBadge}
                                    </span>
                                )}
                            </span>
                        )} />
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-24 pt-3">
                    {words.length > 0 && <Words runs={words} testId="clip-glance-words" />}
                    {clip && <ClipPlayer clipKey={clip.id} durationSec={lengthSec} playing={playing} progress={progress} big onToggle={onToggle} testId="clip-glance-play" nativeDigits={language !== 'en'} />}
                    <div data-testid="clip-glance-understood">
                        <div className="mb-1.5 text-[13px] font-extrabold text-emerald-800">{RS.addedTitle}</div>
                        {entries.length === 0 && blockers.length === 0 && <p className="m-0 text-[14px] font-semibold text-stone-600" data-testid="clip-glance-nothing">{NOTHING}</p>}
                        <div className="space-y-1.5">
                            {entries.map(e => <AddedRow key={e.id} entry={e} />)}
                            {blockers.map(b => <BlockerRow key={b.id} entry={b} />)}
                        </div>
                    </div>
                    {!confirmed && logs.length > 0 && <NoteWaitBand viewer={wait.viewerOf(!!entry.byYou)} testId="clip-glance-wait" />}
                    <button type="button" onClick={onEdit} data-testid="clip-glance-edit"
                        className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-stone-300 bg-white text-base font-extrabold text-stone-700">
                        <Pencil size={18} aria-hidden="true" /> {RS.edit}
                    </button>
                </div>
                <BackStrip onBack={onClose} aboveTabs={false} testId="clip-glance-back" label={RS.back} language={language} />
            </div>
        </div>
    );
};

/** The feed's sheet with the recordings wired in: ▶ where this phone holds the clip, a glance on press. */
export const TodayActivityClipsSheet: React.FC<{ entries: readonly FeedEntry[]; dateLabel: string; onClose: () => void; createAudio?: AudioFactory }> = ({
    entries, dateLabel, onClose, createAudio,
}) => {
    // Each card's log → the recording it belongs to (all its logs) and the log that holds the clip link.
    const { recordingOf, clipLogOf, logs } = useMemo(() => {
        const real = entries.flatMap(e => (e.log ? [e.log] : []));
        const byLog = new Map<string, DailyLog[]>();
        for (const group of groupByRecording(real)) for (const l of group) byLog.set(l.id, group);
        return {
            logs: real,
            recordingOf: (logId: string) => byLog.get(logId),
            clipLogOf: (logId: string) => primaryOf(byLog.get(logId) ?? [])?.id ?? logId,
        };
    }, [entries]);
    const floor = useMemo(() => clipScanFloor(logs), [logs]);
    const { clips } = useLogClips(logs.map(l => l.id), floor);
    const playback = useClipPlayback(createAudio);
    const language = useOptionalLanguage()?.language;
    const [glanceId, setGlanceId] = useState<string | null>(null);

    // Playback is keyed by the log that holds the clip, so every plot's card of one recording shows it playing.
    const clipFor = (logId: string) => clips.get(clipLogOf(logId));
    const lengthOf = (logId: string) => clipSeconds(clipLogOf(logId), clipFor(logId), playback.lengths);
    const isPlaying = (logId: string) => playback.playingId === clipLogOf(logId);
    const toggle = (logId: string) => { const clip = clipFor(logId); if (clip) void playback.toggle(clipLogOf(logId), clip); };

    const wired: FeedEntry[] = entries.map(e => {
        const clip = e.logId ? clipFor(e.logId) : undefined;
        const len = e.logId ? lengthOf(e.logId) : null;
        const playing = !!e.logId && isPlaying(e.logId);
        return {
            ...e,
            audio: clip && e.logId
                ? { durationLabel: len == null ? '' : digitsFor(playing ? `${mmss(playback.progress * len)} / ${mmss(len)}` : mmss(len), language), playing, onToggle: () => toggle(e.logId as string) }
                : e.audio,
            onOpen: e.log ? () => { playback.stop(); setGlanceId(e.id); } : e.onOpen,
        };
    });
    const open = glanceId ? entries.find(e => e.id === glanceId) : undefined;

    return (
        <>
            <TodayActivitySheet entries={wired} dateLabel={dateLabel} onClose={() => { playback.stop(); onClose(); }} />
            {open && (
                <ClipGlanceSheet entry={open} recording={open.logId ? recordingOf(open.logId) : undefined}
                    clip={open.logId ? clipFor(open.logId) : undefined}
                    playing={!!open.logId && isPlaying(open.logId)} progress={playback.progress}
                    lengthSec={open.logId ? lengthOf(open.logId) : null} onToggle={() => open.logId && toggle(open.logId)}
                    onEdit={() => { playback.stop(); setGlanceId(null); open.onOpen(); }}
                    onClose={() => { playback.stop(); setGlanceId(null); }} />
            )}
        </>
    );
};

export default TodayActivityClipsSheet;
