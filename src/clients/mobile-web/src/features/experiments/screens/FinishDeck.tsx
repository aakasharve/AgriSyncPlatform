// spec: farmer-experiments-fis-2026-11-30 (Task P7; prototype v3-app.js ovCards 'end') - finishing or stopping an experiment, as snap cards:
//   kind ("पूर्ण" / "थांबवला") -> his conclusion in his own words (voice or typing) -> the outcome HE chooses + the readiness ladder + the line that a "yes"
//   proves nothing scientific -> "हो, नोंदवा" -> `closeExperiment` with ONE `closeId`, minted when the deck opens: pressing twice queues one close.
// Confetti only for a finished one (and never under reduced motion).
// A spoken conclusion that cannot be heard now is kept at once and not asked again (register S2): he only chooses the outcome; the close is sent
// once his words are written down, and until then nothing says the experiment is finished. Opened again, the deck starts from the kept voice.
import React, { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { AudioData } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, GlassCard, PageBar, SANS, Tap } from '../../../shared/components/ui/placeUi';
import type { OutcomeType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { FIS_WORDS } from '../fisWords';
import { closeExperiment, decideKeptClose, keepCloseVoice, mintFisId, setAsideKept } from '../data/experimentCommands';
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
    // a conclusion kept as voice with no outcome chosen yet: it is not asked again
    const [held] = useState(() => (e.keptClose && e.keptClose.outcome === null ? e.keptClose : null));
    const [closeId] = useState(() => held?.closeId ?? mintFisId());
    const [kind, setKind] = useState<Kind | null>(held?.kind ?? null);
    const [words, setWords] = useState<{ text: string; mode: 'voice' | 'typed' } | null>(null);
    /** The row of a spoken conclusion that could not be heard, kept on this phone. */
    const [kept, setKept] = useState<number | null>(held?.rowId ?? null);
    const [hearing, setHearing] = useState(false);
    const [outcome, setOutcome] = useState<CloseOutcome | null>(null);
    const [saved, setSaved] = useState(false);
    const saving = useRef(false);
    const host = useRef<HTMLDivElement>(null);
    const stage = readinessOf(e);
    const told = words !== null || kept !== null;

    const onVoice = async (audio: AudioData) => {
        if (!kind) return;
        setHearing(true);
        const text = await transcribe(audio, e.farmId);
        if (text) setWords({ text, mode: 'voice' });
        else {
            setKept(await keepCloseVoice(getDatabase(), {
                experimentId: e.id, farmId: e.farmId, closeId, kind, audio: audio.blob, recordedAtUtc: audio.recordedAtUtc ?? new Date().toISOString(),
                language: language === 'en' ? 'en' : 'mr',
            }));
        }
        setHearing(false);
    };

    const sayAgain = async () => {
        if (kept === null || saving.current) return;
        await setAsideKept(getDatabase(), kept);
        setKept(null);
        setOutcome(null);
    };

    const save = async () => {
        if (saving.current || !kind || !told || !outcome) return;
        saving.current = true;
        if (words) await closeExperiment({ closeId, experimentId: e.id, kind, conclusion: words.text, conclusionMode: words.mode, outcome });
        else await decideKeptClose(getDatabase(), kept!, outcome);
        setSaved(true);
        if (words && kind === 'done') confetti(host.current);
    };

    const cards: DeckCard[] = [{
        id: 'k1', kind: kind ? 'done' : 'ask',
        node: (
            <GlassCard testId="finish-kind" className="w-full space-y-3">
                <h2 className="m-0 text-[24px] font-black leading-tight text-stone-900">{W.finish.kindQ}</h2>
                <Tiles options={[{ key: 'done', label: `${W.finish.done} · ${W.finish.doneSub}` }, { key: 'stopped', label: `${W.finish.stopped} · ${W.finish.stoppedSub}` }]}
                    selected={kind} onPick={k => setKind(k as Kind)} testId="finish-kind" disabled={saved || hearing || kept !== null} />
            </GlassCard>
        ),
    }];
    if (kind) {
        cards.push({
            id: 'k2', kind: told ? 'done' : 'ask',
            node: (
                <GlassCard testId="finish-words" className="w-full space-y-3">
                    <span className="text-[13px] font-extrabold text-stone-600">{W.finish.conclusion}</span>
                    <h2 className="m-0 text-[22px] font-black leading-tight text-stone-900">{kind === 'done' ? W.finish.doneQ : W.finish.stopQ}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{kind === 'done' ? W.finish.sayDone : W.finish.sayStop}</p>
                    {words ? <Stamp label={W.finish.yourWords} text={words.text} />
                        : kept !== null ? (
                            <>
                                <Stamp label={W.finish.yourWords} text={W.kept.voice} testId="finish-voice-kept" />
                                <p className="m-0 text-[14px] font-bold text-amber-800">{W.page.sathiPending}</p>
                                {!saved && (
                                    <Tap onClick={() => { void sayAgain(); }} data-testid="finish-say-again" className="min-h-[44px] self-start text-[14px] font-extrabold text-stone-500 underline underline-offset-[3px]">{W.kept.sayAgain}</Tap>
                                )}
                            </>
                        ) : <DeckMic id="finish-said" label={W.finish.speak} disabled={hearing} onText={t => setWords({ text: t, mode: 'typed' })} onAudio={a => { void onVoice(a); }} />}
                </GlassCard>
            ),
        });
    }
    if (kind && told) {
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
                    <h2 className="m-0 text-[24px] font-black text-stone-900">{!words ? W.kept.title : kind === 'done' ? W.finish.savedDone : W.finish.savedStopped}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{words ? W.finish.savedWhy : W.kept.closeSaved}</p>
                    <BigButton onClick={onDone} testId="finish-back">{W.finish.back}</BigButton>
                </GlassCard>
            ),
        });
    }
    const progress = saved ? 100 : Math.round((cards.length / 4) * 100);
    return (
        <div data-testid="finish-deck" ref={host} className="relative flex h-[100dvh] flex-col overflow-hidden bg-stone-50" style={{ fontFamily: SANS }}>
            <div className="shrink-0 px-4"><PageBar title={W.finish.title} onBack={onClose} backLabel={language === 'en' ? 'Back' : 'मागे'} /></div>
            <StoryDeck cards={cards} progress={progress} goTo={cards[cards.length - 1]?.id ?? null} testId="finish-story" />
        </div>
    );
};

export default FinishDeck;
