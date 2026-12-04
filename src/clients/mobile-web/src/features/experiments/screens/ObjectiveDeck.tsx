// spec: farmer-experiments-fis-2026-11-30 (Task P7 Step 6, cut line; prototype v3-app.js ovCards 'obj') - a new objective, in his own words:
//   "याच प्रयोगात" -> `addObjective(placement 'same')`: a NEW dated version with its own fresh versionId ("दिवस N ला जोडलं"); version 1 and every
//   earlier version stay as they were. "वेगळा प्रयोग" -> `addObjective(placement 'new')`: kept as a note; this experiment is not changed.
// Pressing "हो, जोडा" twice queues one change.
import React, { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { AudioData } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, GlassCard, PageBar, SANS } from '../../../shared/components/ui/placeUi';
import { addObjective } from '../data/experimentCommands';
import type { LocalExperiment } from '../data/experimentsLocal';
import { dayIndex } from '../model/experimentModel';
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

/** The next objective id (O1, O2, ...) after the ones the current version has. */
export function nextObjectiveId(e: LocalExperiment): string {
    const used = (e.version?.objectives ?? []).map(o => Number(o.id.slice(1))).filter(n => Number.isFinite(n));
    return `O${Math.max(0, ...used) + 1}`;
}

export const ObjectiveDeck: React.FC<ObjectiveDeckProps> = ({ experiment: e, today, onDone, onClose, transcribe = transcribeClip }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language).objective;
    const [words, setWords] = useState<string | null>(null);
    const [choice, setChoice] = useState<'same' | 'new' | null>(null);
    const [saved, setSaved] = useState(false);
    const saving = useRef(false);
    const day = e.startDate ? Math.max(0, dayIndex(e.startDate, today)) : 0;

    const save = async () => {
        if (saving.current || !words || !choice) return;
        saving.current = true;
        await addObjective({
            experimentId: e.id, baseVersionNo: e.versionNo, objective: { id: nextObjectiveId(e), text: words.slice(0, 200) }, criterion: null,
            placement: choice, saidText: words,
        });
        setSaved(true);
    };

    const cards: DeckCard[] = [{
        id: 'j1', kind: words ? 'done' : 'ask',
        node: (
            <GlassCard testId="objective-words" className="w-full space-y-3">
                <span className="text-[13px] font-extrabold text-stone-600">{W.title}</span>
                <h2 className="m-0 text-[22px] font-black leading-tight text-stone-900">{W.question}</h2>
                <p className="m-0 text-[14px] font-semibold text-stone-600">{W.sayLike}</p>
                {words ? <Stamp label={W.yourWords} text={words} />
                    : <DeckMic id="objective-said" label={W.speak} onText={setWords}
                        onAudio={a => { void transcribe(a, e.farmId).then(t => { if (t) setWords(t); }); }} />}
            </GlassCard>
        ),
    }];
    if (words) {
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
                    <h2 className="m-0 text-[24px] font-black text-stone-900">{W.saved}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{W.savedWhy(day)}</p>
                    <BigButton onClick={onDone} testId="objective-back">{W.back}</BigButton>
                </GlassCard>
            ),
        });
    }
    return (
        <div data-testid="objective-deck" className="px-4" style={{ fontFamily: SANS }}>
            <PageBar title={W.title} onBack={onClose} backLabel={language === 'en' ? 'Back' : 'मागे'} />
            <StoryDeck cards={cards} progress={saved ? 100 : Math.round((cards.length / 3) * 100)} goTo={cards[cards.length - 1]?.id ?? null} testId="objective-story" />
        </div>
    );
};

export default ObjectiveDeck;
