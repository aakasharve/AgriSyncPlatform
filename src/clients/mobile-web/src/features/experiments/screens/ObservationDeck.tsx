// spec: farmer-experiments-fis-2026-11-30 (Task P7; prototype v3-app.js ovCards 'obs') - one observation, as snap cards on the deck kit:
//   record (DeckMic: voice or typing; or "फक्त फोटो") -> Sathi reads it -> at most ONE follow-up -> review (measurements tagged "मोजलेलं", what was seen
//   "अंदाज · मोजलेलं नाही", the outcome tiles HE chooses, a photo) -> "असं नोंदवा" -> `addObservation(..., reviewed: true)` with Sathi's stamp.
// Offline, or when Sathi cannot read it now: the observation is saved raw (`recordObservationForSathi`: unreviewed, no reading), the card says
// "साथी नंतर समजून घेईल", and the waiting work reads it later (it then waits on the experiment page for his review). Never blocks.
// A photo uses `captureAttachment` linked to the observation (`ExperimentObservation`, its id minted here first).
// A voice that cannot be heard now is kept, never asked again, and the saved card says so (register S2): the observation itself, or its follow-up
// answer (the observation then waits with it, since no later change can add a follow-up).
// R14 B11 (round 2 card 3 = A): his words show first (`ObservationWords`). Words not heard: the saved card says so and offers "परत सांगा" and
// "लिहा" - the kept row is set aside (done, never deleted) and the deck starts again at the record card with a NEW observation id ("लिहा" with
// the typing box open). A kept follow-up answer keeps its own line. B11b (ruling 2): heard words keep their recording on this phone while voice
// keeping is on (`keepObservationClip`, under the deck's observation id), and the ▶ under the words plays it.
import React, { useRef, useState } from 'react';
import { Camera, Check } from 'lucide-react';
import type { AudioData } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, GlassCard, PageBar, SANS, Tap } from '../../../shared/components/ui/placeUi';
import type { FisObservationRequestType, FisObservationResponseType } from '../../../../../../../sync-contract/schemas/fis-api.zod';
import type { FisReadingType, OutcomeType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { TranscribeStreamConsumer } from '../../../infrastructure/ai/TranscribeStreamConsumer';
import { captureAttachment } from '../../../application/use-cases/CaptureAttachment';
import { FIS_WORDS } from '../fisWords';
import { addObservation, mintFisId, recordObservationForSathi, setAsideKeptObservation } from '../data/experimentCommands';
import { keepObservationClip } from '../data/observationClips';
import type { LocalExperiment } from '../data/experimentsLocal';
import type { VoiceClipCacheRecord } from '../../../infrastructure/storage/DexieDatabase';
import { dayIndex, dueToday, nextDue, outcomeChoices } from '../model/experimentModel';
import { StoryDeck, type DeckCard } from '../deck/StoryDeck';
import { DeckMic } from '../deck/DeckMic';
import { Stamp, Tag, ThinkCard, Tiles } from '../deck/DeckBits';
import { ObservationWords } from './ObservationWords';
import { pageWords } from './pageWords';

export interface ObservationDeckProps {
    experiment: LocalExperiment;
    today: string;
    onDone: () => void;
    onClose: () => void;
    api?: { fisObservation(request: FisObservationRequestType): Promise<FisObservationResponseType> };
    /** The heard words of a clip, or null when nothing was heard / no network. */
    transcribe?: (audio: AudioData, farmId: string) => Promise<string | null>;
    /** R14 B11: opened by "लिहा" - the record card starts with the typing box open. */
    typingFirst?: boolean;
}

/** The words of one clip through the app's transcription stream (mr-IN, code-mix), or null. */
export async function transcribeClip(audio: AudioData, farmId: string): Promise<string | null> {
    // with no network nothing is tried: the caller keeps the clip at once
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    try {
        let text: string | null = null;
        const at = audio.recordedAtUtc ?? new Date().toISOString();
        for await (const ev of new TranscribeStreamConsumer().consume(audio.blob, 'mr-IN', 'codemix', at, new AbortController().signal, farmId)) {
            if (ev.type === 'transcript_final') text = ev.text;
            if (ev.type === 'error') return null;
        }
        return text && text.trim().length > 0 ? text.trim() : null;
    } catch {
        return null;
    }
}

type Stage = 'rec' | 'think' | 'follow' | 'rev' | 'saved';
type Said = { text: string; mode: 'voice' | 'typed' };
type FollowSaid = { question: string; answer: string; mode: 'voice' | 'typed' | 'chip' };
type Stamp3 = { promptVersion: string | null; promptHash: string | null; model: string | null };

export const ObservationDeck: React.FC<ObservationDeckProps> = ({ experiment: e, today, onDone, onClose, api = agriSyncClient, transcribe = transcribeClip, typingFirst = false }) => {
    const language = useOptionalLanguage()?.language;
    const lang = language === 'en' ? 'en' : 'mr';
    const W = pageWords(language);
    const F = FIS_WORDS[lang];
    // R14 B11: a new id when the deck starts again ("परत सांगा" / "लिहा"), so one id never names two observations
    const [observationId, setObservationId] = useState(mintFisId);
    const currentId = useRef(observationId);
    currentId.current = observationId;
    const [typeFirst, setTypeFirst] = useState(typingFirst);
    /** B11b: his heard recording, kept on this phone (voice keeping on). */
    const [clip, setClip] = useState<VoiceClipCacheRecord | null>(null);
    const [stage, setStage] = useState<Stage>('rec');
    const [said, setSaid] = useState<Said | null>(null);
    const [follow, setFollow] = useState<FollowSaid | null>(null);
    /** Something he said is kept only as voice; `followKept` when it is the follow-up answer. */
    const [voiceKept, setVoiceKept] = useState(false);
    const [followKept, setFollowKept] = useState(false);
    /** A clip is being heard: no second answer meanwhile. */
    const [hearing, setHearing] = useState(false);
    const followTurn = useRef(0);
    const [reading, setReading] = useState<FisReadingType | null>(null);
    const [stamp, setStamp] = useState<Stamp3 | null>(null);
    const [outcome, setOutcome] = useState<OutcomeType | null>(null);
    const [photo, setPhoto] = useState(false);
    const [pendingLine, setPendingLine] = useState(false);
    const saving = useRef(false);

    const due = dueToday(e, today) ?? null;
    const day = e.startDate ? Math.max(0, dayIndex(e.startDate, today)) : 0;
    const after = nextDue(e, today);
    const plan = e.version;

    const saveRaw = async (s: Said, followUp: FollowSaid | null) => {
        await recordObservationForSathi(getDatabase(), {
            observationId, experimentId: e.id, farmId: e.farmId, planItemId: due?.planItemId ?? null, dayNumber: day, recordedAtUtc: new Date().toISOString(),
            said: s.text, saidMode: s.mode, outcome: null, followUp, audio: null, language: lang,
        });
        setPendingLine(true);
        setStage('saved');
    };

    const ask = async (s: Said, followUp: FollowSaid | null) => {
        setStage('think');
        try {
            if (!plan) throw new Error('no plan yet');
            const res = await api.fisObservation({
                farmId: e.farmId, experimentId: e.id, observationId, said: s.text, saidMode: s.mode,
                dueItem: due ? plan.plan.find(p => p.id === due.planItemId) ?? null : null, criteria: plan.criteria, designKind: plan.design.kind,
                followUpAnswer: followUp ? { question: followUp.question, text: followUp.answer, mode: followUp.mode } : null, language: lang,
            });
            if (res.source !== 'sathi' || !res.reading) throw new Error('pending');
            setReading(res.reading);
            setStamp({ promptVersion: res.promptVersion, promptHash: res.promptHash, model: res.model });
            // at most ONE follow-up: a second one is never asked
            if (res.reading.followUp && !followUp) { setStage('follow'); return; }
            setStage('rev');
        } catch {
            await saveRaw(s, followUp);
        }
    };

    const heard = async (audio: AudioData): Promise<string | null> => transcribe(audio, e.farmId);

    const onSaidText = (text: string) => { const s = { text, mode: 'typed' as const }; setSaid(s); void ask(s, null); };
    const onSaidAudio = async (audio: AudioData) => {
        setHearing(true);
        const text = await heard(audio);
        setHearing(false);
        if (text === null) {
            // not heard now: keep the clip for the waiting work (never lost, never blocks)
            await recordObservationForSathi(getDatabase(), {
                observationId, experimentId: e.id, farmId: e.farmId, planItemId: due?.planItemId ?? null, dayNumber: day, recordedAtUtc: audio.recordedAtUtc ?? new Date().toISOString(),
                said: null, saidMode: 'voice', outcome: null, followUp: null, audio: audio.blob, language: lang,
            });
            setVoiceKept(true);
            setPendingLine(true);
            setStage('saved');
            return;
        }
        const s = { text, mode: 'voice' as const };
        setSaid(s);
        // B11b: heard - his recording is kept with this observation while voice keeping is on (never blocks, never deleted)
        const forId = observationId;
        void keepObservationClip(getDatabase(), { observationId: forId, farmId: e.farmId, audio })
            .then(row => { if (row && currentId.current === forId) setClip(row); });
        void ask(s, null);
    };

    const answerFollow = (answer: string, mode: FollowSaid['mode']) => {
        if (!said || !reading?.followUp) return;
        followTurn.current += 1;
        const f: FollowSaid = { question: reading.followUp.question, answer, mode };
        setFollow(f);
        void ask(said, f);
    };

    const onFollowAudio = async (audio: AudioData) => {
        if (!said || !reading?.followUp) return;
        const question = reading.followUp.question;
        const turn = ++followTurn.current;
        setHearing(true);
        const text = await heard(audio);
        setHearing(false);
        // he answered with a ready answer or by typing while this clip was being heard: that stands
        if (followTurn.current !== turn) return;
        if (text !== null) { answerFollow(text, 'voice'); return; }
        // not heard: his voice answer is kept with the observation, and the question is not asked again
        await recordObservationForSathi(getDatabase(), {
            observationId, experimentId: e.id, farmId: e.farmId, planItemId: due?.planItemId ?? null, dayNumber: day, recordedAtUtc: new Date().toISOString(),
            said: said.text, saidMode: said.mode, outcome: null, followUp: { question, answer: '', mode: 'voice' }, audio: null, followAudio: audio.blob, language: lang,
        });
        setVoiceKept(true);
        setFollowKept(true);
        setPendingLine(true);
        setStage('saved');
    };

    const takePhoto = async () => {
        try {
            await captureAttachment({ source: 'camera', farmId: e.farmId, linkedEntityType: 'ExperimentObservation', linkedEntityId: observationId });
            setPhoto(true);
        } catch {
            // no photo taken: nothing changes
        }
    };

    const photoOnly = async () => {
        if (saving.current) return;
        saving.current = true;
        try {
            await captureAttachment({ source: 'camera', farmId: e.farmId, linkedEntityType: 'ExperimentObservation', linkedEntityId: observationId });
        } catch {
            saving.current = false;
            return;
        }
        await addObservation({
            observationId, experimentId: e.id, planItemId: due?.planItemId ?? null, dayNumber: day, recordedAtUtc: new Date().toISOString(),
            said: '', saidMode: 'photoOnly', outcome: null, followUp: null, reading: null, reviewed: false, stamp: null,
        });
        setPhoto(true);
        setStage('saved');
    };

    const save = async () => {
        if (saving.current || !said || !reading || !outcome) return;
        saving.current = true;
        await addObservation({
            observationId, experimentId: e.id, planItemId: due?.planItemId ?? null, dayNumber: day, recordedAtUtc: new Date().toISOString(),
            said: said.text, saidMode: said.mode, outcome,
            followUp: follow,
            reading: { ...reading, followUp: null }, reviewed: true, stamp,
        });
        setStage('saved');
    };

    /** R14 B11: his words were not heard - the kept row is set aside (done, never deleted) and the deck starts again as a new observation. */
    const startAgain = async (typing: boolean) => {
        if (saving.current) return;
        saving.current = true;
        try {
            await setAsideKeptObservation(getDatabase(), e.id, observationId);
        } finally {
            saving.current = false;
        }
        followTurn.current += 1;
        setObservationId(mintFisId());
        setTypeFirst(typing);
        setSaid(null); setFollow(null); setVoiceKept(false); setFollowKept(false); setHearing(false);
        setReading(null); setStamp(null); setOutcome(null); setPhoto(false); setPendingLine(false); setClip(null);
        setStage('rec');
    };

    const cards: DeckCard[] = [{
        id: 'o1', kind: stage === 'rec' ? 'ask' : 'done',
        node: (
            <GlassCard testId="obs-record" className="w-full">
                <span className="text-[13px] font-extrabold text-stone-600">{W.page.day(day)}</span>
                <h2 className="m-0 mt-1 text-[24px] font-black leading-tight text-stone-900">{due ? due.what : W.obs.whatSeen}</h2>
                {due && plan?.plan.find(p => p.id === due.planItemId)?.how && (
                    <p className="m-0 mt-1 text-[14px] font-semibold text-stone-600"><b>{W.obs.sayLike}</b> {plan.plan.find(p => p.id === due.planItemId)!.how}</p>
                )}
                <div className="mt-3">
                    {stage === 'rec' ? (
                        <div className="space-y-3">
                            <DeckMic key={observationId} id="obs-said" label={W.obs.speak} sub={W.obs.speakSub} disabled={hearing} typingFirst={typeFirst}
                                onText={onSaidText} onAudio={a => { void onSaidAudio(a); }} />
                            <BigButton onClick={() => { void photoOnly(); }} tone="white" disabled={hearing} testId="obs-photo-only"><Camera size={18} aria-hidden="true" />{W.obs.photoOnly}</BigButton>
                        </div>
                    ) : said ? <ObservationWords said={said.text} spoken={said.mode === 'voice'} clip={clip} label={W.obs.yourWords} testId="obs-words" />
                        : voiceKept && !followKept ? <ObservationWords said={null} label={W.obs.yourWords} testId="obs-words" /> : null}
                </div>
            </GlassCard>
        ),
    }];
    if (stage === 'think') cards.push({ id: 'o2', kind: 'think', node: <ThinkCard steps={W.obs.thinkSteps} done={1} /> });
    if (reading?.followUp && (stage === 'follow' || follow || followKept)) {
        cards.push({
            id: 'of', kind: stage === 'follow' ? 'ask' : 'done',
            node: (
                <GlassCard testId="obs-follow" className="w-full">
                    <span className="text-[13px] font-extrabold text-stone-600">{W.obs.followTitle}</span>
                    <h2 className="m-0 mt-1 text-[22px] font-black leading-tight text-stone-900">{reading.followUp.question}</h2>
                    <div className="mt-3">
                        {stage === 'follow'
                            ? <DeckMic id="obs-follow" label={W.obs.followSpeak} chips={reading.followUp.chips} disabled={hearing}
                                onText={t => answerFollow(t, 'typed')} onChip={c => answerFollow(c, 'chip')}
                                onAudio={a => { void onFollowAudio(a); }} />
                            : followKept ? <Stamp label={W.obs.yourAnswer} text={W.kept.voice} /> : follow ? <Stamp label={W.obs.yourAnswer} text={follow.answer} /> : null}
                    </div>
                </GlassCard>
            ),
        });
    }
    if ((stage === 'rev' || (stage === 'saved' && !pendingLine && !!reading)) && reading) {
        cards.push({
            id: 'or', kind: stage === 'rev' ? 'reveal' : 'done',
            node: (
                <GlassCard testId="obs-review" className="w-full space-y-3">
                    <span className="text-[13px] font-extrabold text-stone-600">{W.obs.willRecord}</span>
                    {reading.measurements.length > 0 && (
                        <div className="space-y-1.5">
                            {reading.measurements.map(m => (
                                <div key={`${m.label}-${m.value}`} className="flex items-baseline justify-between gap-2 rounded-2xl bg-stone-100 px-3 py-2">
                                    <small className="text-[13px] font-bold text-stone-600">{m.label}</small><b className="text-[18px] font-black text-stone-900">{m.value}</b>
                                </div>
                            ))}
                            <Tag kind="measured" />
                        </div>
                    )}
                    {reading.seen && (
                        <div><small className="mr-2 text-[13px] font-bold text-stone-600">{W.obs.seen}</small><Tag kind="seen" /><p className="m-0 mt-1 text-[15px] font-bold text-stone-900">{reading.seen}</p></div>
                    )}
                    <p className="m-0 text-[13.5px] font-extrabold text-stone-700">{W.obs.pickOutcome}</p>
                    <Tiles options={outcomeChoices(day).map(k => ({ key: k, label: F.outcomes[k] }))} selected={outcome} cols={3} small
                        onPick={k => setOutcome(k as OutcomeType)} testId="obs-outcome" disabled={stage !== 'rev'} />
                    {photo ? <span className="text-[13px] font-bold text-emerald-700">{W.obs.photoAdded}</span>
                        : stage === 'rev' && (
                            <Tap onClick={() => { void takePhoto(); }} data-testid="obs-add-photo" className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-stone-300 bg-white px-3 text-[14px] font-bold text-stone-700">
                                <Camera size={16} aria-hidden="true" />{W.obs.addPhoto}
                            </Tap>
                        )}
                    {reading.sathiLine && <p className="m-0 text-[14px] font-semibold text-stone-700">{reading.sathiLine} <Tag kind="sathi" /></p>}
                    {stage === 'rev' && <BigButton onClick={() => { void save(); }} disabled={!outcome} testId="obs-save"><Check size={20} aria-hidden="true" />{W.obs.save}</BigButton>}
                </GlassCard>
            ),
        });
    }
    if (stage === 'saved') {
        cards.push({
            id: 'oe', kind: 'endc',
            node: (
                <GlassCard testId="obs-saved" className="w-full space-y-2 text-center">
                    <h2 className="m-0 text-[24px] font-black text-stone-900">{W.obs.saved}</h2>
                    <p className="m-0 text-[14px] font-semibold text-stone-600">{W.obs.savedWhy}</p>
                    {voiceKept && !followKept && (
                        <div className="text-left">
                            <ObservationWords said={null} testId="obs-not-heard"
                                onSayAgain={() => { void startAgain(false); }} onWrite={() => { void startAgain(true); }} />
                        </div>
                    )}
                    {followKept && <p data-testid="obs-voice-kept" className="m-0 text-[14px] font-bold text-amber-800">{W.kept.voice}</p>}
                    {pendingLine && <p className="m-0 text-[14px] font-bold text-amber-800">{W.page.sathiPending}</p>}
                    {after && after.planItemId !== due?.planItemId && <p className="m-0 text-[14px] font-semibold text-stone-700">{W.obs.next(after.day, after.what)}</p>}
                    <BigButton onClick={onDone} testId="obs-back">{W.obs.back}</BigButton>
                </GlassCard>
            ),
        });
    }
    const asking = cards.findIndex(c => c.kind === 'ask' || c.kind === 'reveal' || c.kind === 'endc');
    const progress = stage === 'saved' ? 100 : Math.round(((asking + 1 || cards.length) / Math.max(cards.length, 1)) * 100);
    const backLabel = language === 'en' ? 'Back' : 'मागे';
    return (
        <div data-testid="observation-deck" className="relative flex h-[100dvh] flex-col overflow-hidden bg-stone-50" style={{ fontFamily: SANS }}>
            <div className="shrink-0 px-4"><PageBar title={W.obs.title} onBack={onClose} backLabel={backLabel} /></div>
            <StoryDeck cards={cards} progress={progress} goTo={cards[cards.length - 1]?.id ?? null} testId="obs-deck" />
        </div>
    );
};

export default ObservationDeck;
