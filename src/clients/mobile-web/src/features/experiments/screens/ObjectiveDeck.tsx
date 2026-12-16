// spec: farmer-experiments-fis-2026-11-30 (Task P7 Step 6, cut line; prototype v3-app.js ovCards 'obj') - a new objective, in his own words:
//   "याच प्रयोगात" -> `addObjective(placement 'same')`: a NEW dated version with its own fresh versionId ("दिवस N ला जोडलं"); version 1 and every
//   earlier version stay as they were. "वेगळा प्रयोग" -> `addObjective(placement 'new')`: kept as a note; this experiment is not changed.
// Pressing "हो, जोडा" twice queues one change.
// A spoken objective that cannot be heard now is kept at once and not asked again (register S2): he only chooses where it goes; it is sent once his
// words are written down. Opened again, the deck starts from the kept voice.
import React, { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { AudioData } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, GlassCard, PageBar, SANS, Tap } from '../../../shared/components/ui/placeUi';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { addObjective, decideKeptObjective, keepObjectiveVoice, setAsideKept } from '../data/experimentCommands';
import type { LocalExperiment } from '../data/experimentsLocal';
import { dayIndex, nextObjectiveId } from '../model/experimentModel';
import { StoryDeck, type DeckCard } from '../deck/StoryDeck';
import { DeckMic } from '../deck/DeckMic';
import { Stamp, Tiles } from '../deck/DeckBits';
import { transcribeClip } from './ObservationDeck';
import { pageWords } from './pageWords';

export interface ObjectiveDeckProps {
    experiment: LocalExperiment;
    today: string;
    onDone: () => void;
    onClose: () => void;
    transcribe?: (audio: AudioData, farmId: string) => Promise<string | null>;
}

export const ObjectiveDeck: React.FC<ObjectiveDeckProps> = ({ experiment: e, today, onDone, onClose, transcribe = transcribeClip }) => {
    const language = useOptionalLanguage()?.language;
    const all = pageWords(language);
    const W = all.objective;
    // a spoken objective kept with no choice yet: it is not asked again
    const [held] = useState(() => (e.keptObjective && e.keptObjective.placement === null ? e.keptObjective : null));
    const [words, setWords] = useState<string | null>(null);
    const [kept, setKept] = useState<number | null>(held?.rowId ?? null);
    const [hearing, setHearing] = useState(false);
    const [choice, setChoice] = useState<'same' | 'new' | null>(null);
    const [saved, setSaved] = useState(false);
    const saving = useRef(false);
    const day = held?.dayNumber ?? (e.startDate ? Math.max(0, dayIndex(e.startDate, today)) : 0);
    const told = words !== null || kept !== null;

    const onVoice = async (audio: AudioData) => {
        setHearing(true);
        const text = await transcribe(audio, e.farmId);
        if (text) setWords(text);
        else {
            setKept(await keepObjectiveVoice(getDatabase(), {
                experimentId: e.id, farmId: e.farmId, dayNumber: day, audio: audio.blob, recordedAtUtc: audio.recordedAtUtc ?? new Date().toISOString(),
                language: language === 'en' ? 'en' : 'mr',
            }));
        }
        setHearing(false);
    };

    const sayAgain = async () => {
        if (kept === null || saving.current) return;
        await setAsideKept(getDatabase(), kept);
        setKept(null);
        setChoice(null);
    };

    const save = async () => {
        if (saving.current || !told || !choice) return;
        saving.current = true;
        if (words) {
            await addObjective({
                experimentId: e.id, baseVersionNo: e.versionNo, objective: { id: nextObjectiveId(e), text: words.slice(0, 200) }, criterion: null,
                placement: choice, saidText: words,
            });
        } else await decideKeptObjective(getDatabase(), kept!, choice);
        setSaved(true);
    };

    const cards: DeckCard[] = [{
        id: 'j1', kind: told ? 'done' : 'ask',
        node: (
            <GlassCard testId="objective-words" className="w-full space-y-3">
                <span className="text-[13px] font-extrabold text-stone-600">{W.title}</span>
                <h2 className="m-0 text-[22px] font-black leading-tight text-stone-900">{W.question}</h2>
                <p className="m-0 text-[14px] font-semibold text-stone-600">{W.sayLike}</p>
                {words ? <Stamp label={W.yourWords} text={words} />
                    : kept !== null ? (
                        <>
                            <Stamp label={W.yourWords} text={all.kept.voice} testId="objective-voice-kept" />
                            <p className="m-0 text-[14px] font-bold text-amber-800">{all.page.sathiPending}</p>
                            {!saved && (
                                <Tap onClick={() => { void sayAgain(); }} data-testid="objective-say-again" className="min-h-[44px] self-start text-[14px] font-extrabold text-stone-500 underline underline-offset-[3px]">{all.kept.sayAgain}</Tap>
                            )}
                        </>
                    ) : <DeckMic id="objective-said" label={W.speak} disabled={hearing} onText={setWords} onAudio={a => { void onVoice(a); }} />}
            </GlassCard>
        ),
    }];
    if (told) {
        cards.push({
            id: 'j2', kind: saved ? 'done' : 'reveal',
            node: (
                <GlassCard testId="objective-choose" className="w-full space-y-3">
                    <Tiles options={[{ key: 'same', label: W.same }, { key: 'new', label: W.fresh }]} selected={choice}
                        onPick={k => setChoice(k as 'same' | 'new')} testId="objective-choice" disabled={saved} />
                    {choice && <p data-testid="objective-note" className="m-0 text-[13.5px] font-semibold text-stone-700">{choice === 'same' ? W.sameNote(day) : W.newNote}</p>}
                    {!saved && <BigButton onClick={() => { void save(); }} disabled={!choice} testId="objective-save"><Check size={20} aria-hidden="true" />{W.save}</BigButton>}
                </GlassCard>
            ),
        });
    }
    if (saved) {
        cards.push({
            id: 'je', kind: 'endc',
            node: (
                <GlassCard testId="objective-saved" className="w-full space-y-2 text-center">
                    <h2 className="m-0 text-[24px] font-black text-stone-900">{words ? W.saved : all.kept.title}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{words ? W.savedWhy(day) : all.kept.objectiveSaved}</p>
                    <BigButton onClick={onDone} testId="objective-back">{W.back}</BigButton>
                </GlassCard>
            ),
        });
    }
    return (
        <div data-testid="objective-deck" className="relative flex h-[100dvh] flex-col overflow-hidden bg-stone-50" style={{ fontFamily: SANS }}>
            <div className="shrink-0 px-4"><PageBar title={W.title} onBack={onClose} backLabel={language === 'en' ? 'Back' : 'मागे'} /></div>
            <StoryDeck cards={cards} progress={saved ? 100 : Math.round((cards.length / 3) * 100)} goTo={cards[cards.length - 1]?.id ?? null} testId="objective-story" />
        </div>
    );
};

export default ObjectiveDeck;
