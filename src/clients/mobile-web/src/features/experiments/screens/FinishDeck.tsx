// spec: farmer-experiments-fis-2026-11-30 (Task P7; prototype v3-app.js ovCards 'end') - finishing or stopping an experiment, as snap cards:
//   kind ("पूर्ण" / "थांबवला") -> his conclusion in his own words (voice or typing) -> the outcome HE chooses + the readiness ladder + the line that a "yes"
//   proves nothing scientific -> "हो, नोंदवा" -> `closeExperiment` with ONE `closeId`, minted when the deck opens: pressing twice queues one close.
// Confetti only for a finished one (and never under reduced motion).
import React, { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { AudioData } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, GlassCard, PageBar, SANS } from '../../../shared/components/ui/placeUi';
import type { OutcomeType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { FIS_WORDS } from '../fisWords';
import { closeExperiment, mintFisId } from '../data/experimentCommands';
import type { LocalExperiment } from '../data/experimentsLocal';
import { readinessOf } from '../model/experimentModel';
import { StoryDeck, type DeckCard } from '../deck/StoryDeck';
import { DeckMic } from '../deck/DeckMic';
import { Stamp, Tiles } from '../deck/DeckBits';
import { confetti } from '../deck/confetti';
import { transcribeClip } from './ObservationDeck';
import { pageWords } from './pageWords';

export interface FinishDeckProps {
    experiment: LocalExperiment;
    onDone: () => void;
    onClose: () => void;
    transcribe?: (audio: AudioData, farmId: string) => Promise<string | null>;
}

type Kind = 'done' | 'stopped';
type CloseOutcome = Exclude<OutcomeType, 'base'>;
const OUTCOMES: readonly CloseOutcome[] = ['up', 'same', 'down', 'odd', 'maybe'];

export const FinishDeck: React.FC<FinishDeckProps> = ({ experiment: e, onDone, onClose, transcribe = transcribeClip }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language);
    const F = FIS_WORDS[language === 'en' ? 'en' : 'mr'];
    const [closeId] = useState(mintFisId);
    const [kind, setKind] = useState<Kind | null>(null);
    const [words, setWords] = useState<{ text: string; mode: 'voice' | 'typed' } | null>(null);
    const [outcome, setOutcome] = useState<CloseOutcome | null>(null);
    const [saved, setSaved] = useState(false);
    const saving = useRef(false);
    const host = useRef<HTMLDivElement>(null);
    const stage = readinessOf(e);

    const save = async () => {
        if (saving.current || !kind || !words || !outcome) return;
        saving.current = true;
        await closeExperiment({ closeId, experimentId: e.id, kind, conclusion: words.text, conclusionMode: words.mode, outcome });
        setSaved(true);
        if (kind === 'done') confetti(host.current);
    };

    const cards: DeckCard[] = [{
        id: 'k1', kind: kind ? 'done' : 'ask',
        node: (
            <GlassCard testId="finish-kind" className="w-full space-y-3">
                <h2 className="m-0 text-[24px] font-black leading-tight text-stone-900">{W.finish.kindQ}</h2>
                <Tiles options={[{ key: 'done', label: `${W.finish.done} · ${W.finish.doneSub}` }, { key: 'stopped', label: `${W.finish.stopped} · ${W.finish.stoppedSub}` }]}
                    selected={kind} onPick={k => setKind(k as Kind)} testId="finish-kind" disabled={saved} />
            </GlassCard>
        ),
    }];
    if (kind) {
        cards.push({
            id: 'k2', kind: words ? 'done' : 'ask',
            node: (
                <GlassCard testId="finish-words" className="w-full space-y-3">
                    <span className="text-[13px] font-extrabold text-stone-600">{W.finish.conclusion}</span>
                    <h2 className="m-0 text-[22px] font-black leading-tight text-stone-900">{kind === 'done' ? W.finish.doneQ : W.finish.stopQ}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{kind === 'done' ? W.finish.sayDone : W.finish.sayStop}</p>
                    {words ? <Stamp label={W.finish.yourWords} text={words.text} />
                        : <DeckMic id="finish-said" label={W.finish.speak} onText={t => setWords({ text: t, mode: 'typed' })}
                            onAudio={a => { void transcribe(a, e.farmId).then(t => { if (t) setWords({ text: t, mode: 'voice' }); }); }} />}
                </GlassCard>
            ),
        });
    }
    if (kind && words) {
        cards.push({
            id: 'k3', kind: saved ? 'done' : 'reveal',
            node: (
                <GlassCard testId="finish-review" className="w-full space-y-3">
                    <span className="text-[13px] font-extrabold text-stone-600">{W.finish.willRecord}</span>
                    <p className="m-0 text-[13.5px] font-extrabold text-stone-700">{W.finish.pickOutcome}</p>
                    <Tiles options={OUTCOMES.map(k => ({ key: k, label: F.outcomes[k] }))} selected={outcome} cols={3} small
                        onPick={k => setOutcome(k as CloseOutcome)} testId="finish-outcome" disabled={saved} />
                    <ol className="m-0 list-none space-y-1 p-0">
                        {F.readiness.map((r, i) => (
                            <li key={r} className={`text-[14px] font-bold ${i < stage ? 'text-emerald-700' : i === stage ? 'text-stone-900' : 'text-stone-400'}`}>{r}</li>
                        ))}
                    </ol>
                    <p className="m-0 text-[13px] font-semibold text-stone-600">{W.finish.notProven}</p>
                    {!saved && <BigButton onClick={() => { void save(); }} disabled={!outcome} testId="finish-save"><Check size={20} aria-hidden="true" />{W.finish.save}</BigButton>}
                </GlassCard>
            ),
        });
    }
    if (saved && kind) {
        cards.push({
            id: 'ke', kind: 'endc',
            node: (
                <GlassCard testId="finish-saved" className="w-full space-y-2 text-center">
                    <h2 className="m-0 text-[24px] font-black text-stone-900">{kind === 'done' ? W.finish.savedDone : W.finish.savedStopped}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{W.finish.savedWhy}</p>
                    <BigButton onClick={onDone} testId="finish-back">{W.finish.back}</BigButton>
                </GlassCard>
            ),
        });
    }
    const progress = saved ? 100 : Math.round((cards.length / 4) * 100);
    return (
        <div data-testid="finish-deck" ref={host} className="px-4" style={{ fontFamily: SANS }}>
            <PageBar title={W.finish.title} onBack={onClose} backLabel={language === 'en' ? 'Back' : 'मागे'} />
            <StoryDeck cards={cards} progress={progress} goTo={cards[cards.length - 1]?.id ?? null} testId="finish-story" />
        </div>
    );
};

export default FinishDeck;
