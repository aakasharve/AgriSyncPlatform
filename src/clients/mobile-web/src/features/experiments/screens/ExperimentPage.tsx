// spec: farmer-experiments-fis-2026-11-30 (Task P7; prototype v3-app.js SCR.exp) - one experiment, on the app's own pieces (PageBar, SectionHead,
// GlassCard, CollapsibleBlock, BigButton):
//   - the header: status, the readiness stage (a name, never a score), the day;
//   - "आजचं निरीक्षण सांगा" while it runs; the missed notice (a missed plan day stays missed and is never filled in or counted);
//   - "तपासा आणि सुरू करा" while a draft waits for his yes (it opens the creation deck's review card);
//   - "तपासायची नोंद" (`WorkLogReview`) for what waits for his review;
//   - the journey: what was recorded, each with who recorded it ("X यांनी नोंदवलं"); an unreviewed work-log item and one he set aside are not in it;
//   - folded: readiness + what it needs next, the plan, objectives and criteria, the science; "संशोधन आराखडा (तांत्रिक)" (the English sheet, register S2);
//     "प्रयोग पूर्ण करा / थांबवा"; the privacy line.
// What he answered by voice that is not written down yet is said so (register S2): an idea's answers (with the way back to its questions), a
// conclusion or a new objective - which he may finish choosing, or say again.
// The finish deck opens over the page. Every count here comes from `readinessOf` (reviewed observations only, P1).
// R14 B11 (round 2 card 3 = A): each journey row shows HIS WORDS first (`ObservationWords`, the same as the observation deck), with the ▶ of
// his kept recording under spoken words (B11b). Words not heard: the approved line with "परत सांगा" / "लिहा" while the experiment runs; both
// set the kept row aside (done, never deleted) and open the observation deck ("लिहा" with the typing box open).
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Lock } from 'lucide-react';
import { Mic, MIC_ORB_IDLE } from '../../../shared/components/ui/MicIcon';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, Chip, GlassCard, PageBar, SANS, SectionHead, Tap } from '../../../shared/components/ui/placeUi';
import CollapsibleBlock from '../../../shared/components/ui/CollapsibleBlock';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { FIS_WORDS } from '../fisWords';
import { setAsideKept, setAsideKeptObservation } from '../data/experimentCommands';
import { clipsForObservations } from '../data/observationClips';
import type { LocalExperiment, LocalObservation } from '../data/experimentsLocal';
import type { VoiceClipCacheRecord } from '../../../infrastructure/storage/DexieDatabase';
import { dayIndex, dueToday, missed, nextDue, readinessOf } from '../model/experimentModel';
import { protocolSourceOfExperiment } from '../model/protocolDoc';
import { Tag } from '../deck/DeckBits';
import { FinishDeck } from './FinishDeck';
import { ObjectiveDeck } from './ObjectiveDeck';
import { ObservationWords } from './ObservationWords';
import { ProtocolSheet } from './ProtocolSheet';
import { protocolWords } from './protocolWords';
import { WorkLogReview } from './WorkLogReview';
import { pageWords } from './pageWords';
import { experimentTitle } from './ExperimentList';

export interface ExperimentPageProps {
    experiment: LocalExperiment;
    today: string;
    farmRole: string | null;
    onBack: () => void;
    /** Opens the observation deck; R14 B11: `typingFirst` when he chose "लिहा". */
    onObserve: (how?: { typingFirst: boolean }) => void;
    onChanged: () => void;
    /** A person's name on this farm, or null when this phone does not know it. */
    nameOf?: (userId: string | null) => string | null;
    meUserId?: string | null;
    /** Opens the review card of the draft that waits for his yes. */
    onReview?: () => void;
    /** spec: r18-build-plan-2026-12-31 (F1) - false = the server says this seat may not add an observation: no observation button. */
    mayRecord?: boolean;
}

const OWNER_TIERS = new Set(['PrimaryOwner', 'SecondaryOwner']);
const STATUS_TONE = { running: 'green', done: 'blue', stopped: 'stone', idea: 'amber' } as const;

/** One thing kept as voice: what it is, and the one way on. */
const KeptNote: React.FC<{ testId: string; text: string; action?: { label: string; testId: string; onClick: () => void } }> = ({ testId, text, action }) => (
    <div data-testid={testId} className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5">
        <p className="m-0 text-[13.5px] font-bold leading-snug text-amber-900">{text}</p>
        {action && <BigButton tone="white" onClick={action.onClick} testId={action.testId}>{action.label}</BigButton>}
    </div>
);

/** In the journey: everything recorded, except what he set aside and a work-log item he has not kept yet. */
export const inJourney = (o: LocalObservation): boolean =>
    o.latestReview?.decision !== 'notThis' && !(o.source === 'work_log' && !o.reviewed);

export const ExperimentPage: React.FC<ExperimentPageProps> = ({ experiment: e, today, farmRole, onBack, onObserve, onChanged, nameOf, meUserId = null, onReview, mayRecord = true }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language);
    const F = FIS_WORDS[language === 'en' ? 'en' : 'mr'];
    const [finishing, setFinishing] = useState(false);
    const [objective, setObjective] = useState(false);
    const [sheet, setSheet] = useState(false);
    const keptClose = e.status === 'running' ? e.keptClose ?? null : null;
    const keptObjective = e.status === 'running' ? e.keptObjective ?? null : null;
    /** Sets a kept clip aside and opens the deck, to say it again. */
    const sayAgain = (rowId: number, open: () => void) => { void setAsideKept(getDatabase(), rowId).then(() => { onChanged(); open(); }); };
    /** R14 B11: words not heard - the kept row is set aside and the observation deck opens, to say it again or write it. */
    const observeAgain = (o: LocalObservation, typingFirst: boolean) => {
        void setAsideKeptObservation(getDatabase(), e.id, o.id).then(() => { onChanged(); if (typingFirst) onObserve({ typingFirst }); else onObserve(); });
    };
    const journey = e.observations.filter(inJourney);
    // B11b: the kept recordings (this phone) of the spoken observations in the journey
    const spoken = journey.filter(o => o.saidMode === 'voice' && o.said.length > 0);
    const spokenNow = useRef(spoken);
    spokenNow.current = spoken;
    const spokenKey = spoken.map(o => o.id).join(',');
    const [clips, setClips] = useState<ReadonlyMap<string, VoiceClipCacheRecord>>(() => new Map());
    useEffect(() => {
        let cancelled = false;
        clipsForObservations(getDatabase(), spokenNow.current)
            .then(found => { if (!cancelled) setClips(found); })
            .catch(() => { if (!cancelled) setClips(new Map()); });
        return () => { cancelled = true; };
    }, [spokenKey]);
    const stage = readinessOf(e);
    const day = e.startDate ? Math.max(0, dayIndex(e.startDate, today)) : null;
    const due = dueToday(e, today) ?? nextDue(e, today);
    const gone = missed(e, today);
    const planWhat = (id: string | null) => (id ? e.version?.plan.find(p => p.id === id)?.what ?? null : null);
    const whoLine = (o: LocalObservation) =>
        o.byUserId === null || o.byUserId === meUserId ? W.page.byYou : (nameOf?.(o.byUserId) ? W.page.byName(nameOf(o.byUserId)!) : W.page.byOther);
    const backLabel = language === 'en' ? 'Back' : 'मागे';

    // closing a deck re-reads too: a voice it kept must show on the page
    if (finishing) {
        const left = () => { setFinishing(false); onChanged(); };
        return <FinishDeck experiment={e} onClose={left} onDone={left} />;
    }

    if (objective) {
        const left = () => { setObjective(false); onChanged(); };
        return <ObjectiveDeck experiment={e} today={today} onClose={left} onDone={left} />;
    }

    return (
        <div data-testid="experiment-page" className="space-y-3 px-4 pb-10" style={{ fontFamily: SANS }}>
            <PageBar title={W.list.no(e.displayNo)} onBack={onBack} backLabel={backLabel} />

            <GlassCard testId="experiment-head">
                <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={STATUS_TONE[e.status]}>{W.list.status[e.status]}</Chip>
                    <span data-testid="experiment-readiness"><Chip tone="violet">{F.readiness[stage]}</Chip></span>
                    {day !== null && <span className="ml-auto text-[13px] font-extrabold text-stone-600">{W.page.day(day)}</span>}
                </div>
                <h2 className="m-0 mt-2 text-[21px] font-black leading-snug text-stone-900">{experimentTitle(e)}</h2>
                {e.version && e.version.objectives.length > 0 && (
                    <p className="m-0 mt-1 text-[13.5px] font-semibold text-stone-600">{e.version.objectives.map(o => o.text).join(' · ')}</p>
                )}
                {e.sathiPending && <p className="m-0 mt-1 text-[13px] font-semibold text-stone-500">{W.page.sathiPending}</p>}
            </GlassCard>

            {e.draftReady && onReview && <BigButton onClick={onReview} testId="experiment-review-draft">{W.list.review}</BigButton>}

            {e.status === 'idea' && !e.draftReady && (e.waitingAnswers?.length ?? 0) > 0 && (
                <KeptNote testId="experiment-kept-answers" text={W.kept.answers}
                    action={onReview ? { label: W.kept.openQuestions, testId: 'experiment-open-questions', onClick: onReview } : undefined} />
            )}
            {keptClose && (
                <KeptNote testId="experiment-kept-close" text={keptClose.outcome ? W.kept.closeWaits : W.kept.closeChoose}
                    action={keptClose.outcome ? { label: W.kept.sayAgain, testId: 'experiment-kept-close-redo', onClick: () => sayAgain(keptClose.rowId, () => setFinishing(true)) } : undefined} />
            )}
            {keptObjective && (
                <KeptNote testId="experiment-kept-objective" text={keptObjective.placement ? W.kept.objectiveWaits : W.kept.objectiveChoose}
                    action={keptObjective.placement
                        ? { label: W.kept.sayAgain, testId: 'experiment-kept-objective-redo', onClick: () => sayAgain(keptObjective.rowId, () => setObjective(true)) }
                        : { label: W.list.open, testId: 'experiment-kept-objective-open', onClick: () => setObjective(true) }} />
            )}

            {e.status === 'running' && mayRecord && (
                <Tap onClick={() => onObserve()} data-testid="experiment-observe" rippleColor="rgba(255,255,255,0.35)"
                    className="flex min-h-[88px] w-full items-center gap-3 rounded-[20px] bg-emerald-700 px-4 py-4 text-left text-white shadow-[0_8px_20px_rgba(4,120,87,0.28)]">
                    <span className={`grid h-[48px] w-[48px] shrink-0 place-items-center rounded-full ring-2 ring-white/70 ${MIC_ORB_IDLE}`}><Mic size={26} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                        <span className="block text-[20px] font-extrabold leading-tight">{W.page.observeNow}</span>
                        <span className="mt-0.5 block text-[13px] font-semibold text-emerald-50">
                            {due ? `${W.page.day(due.day)}${due.date === today ? ` · ${W.page.today}` : ''} · ${due.what}` : W.page.observeAny}
                        </span>
                    </span>
                </Tap>
            )}

            {gone.length > 0 && (
                <p data-testid="experiment-missed-notice" className="m-0 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13.5px] font-bold leading-snug text-amber-900">
                    {W.page.missedNotice(gone)}
                </p>
            )}

            <WorkLogReview experiment={e} mayReview={OWNER_TIERS.has(farmRole ?? '')} nameOf={nameOf} meUserId={meUserId} onChanged={onChanged} />

            <GlassCard testId="experiment-journey">
                <SectionHead title={W.page.journey} />
                <div className="mt-2 space-y-3">
                    {journey.map(o => (
                        <div key={o.id} data-testid={`journey-${o.id}`} className="border-l-2 border-emerald-300 pl-3">
                            <p className="m-0 text-[15px] font-extrabold text-stone-900">{W.page.day(o.dayNumber)}{planWhat(o.planItemId) ? ` — ${planWhat(o.planItemId)}` : ''}</p>
                            {o.said ? (
                                <div className="mt-1"><ObservationWords said={o.said} spoken={o.saidMode === 'voice'} clip={clips.get(o.id) ?? null} testId={`journey-words-${o.id}`} /></div>
                            ) : o.voiceKept ? (
                                <div className="mt-1">
                                    <ObservationWords said={null} testId={`journey-words-${o.id}`}
                                        onSayAgain={e.status === 'running' ? () => observeAgain(o, false) : undefined}
                                        onWrite={e.status === 'running' ? () => observeAgain(o, true) : undefined} />
                                </div>
                            ) : null}
                            {o.reviewed && o.reading && o.reading.measurements.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1.5">
                                    {o.reading.measurements.map(m => <span key={`${m.label}-${m.value}`} className="rounded-lg bg-stone-100 px-2 py-0.5 text-[12.5px] font-bold text-stone-800">{m.label} · {m.value}</span>)}
                                </div>
                            )}
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                                {o.outcome && <Tag kind="said">{F.outcomes[o.outcome]}</Tag>}
                                <span className="text-[12.5px] font-bold text-stone-500">{whoLine(o)}</span>
                            </div>
                            {o.voiceKept && o.said && <p data-testid={`journey-voice-kept-${o.id}`} className="m-0 mt-0.5 text-[12.5px] font-bold text-amber-800">{W.kept.voice}</p>}
                            {o.waitingForSathi && <p className="m-0 mt-0.5 text-[12.5px] font-semibold text-stone-500">{W.page.sathiPending}</p>}
                        </div>
                    ))}
                    {gone.map(p => (
                        <div key={p.planItemId} data-testid={`experiment-missed-${p.planItemId}`} className="border-l-2 border-dashed border-stone-300 pl-3">
                            <p className="m-0 text-[15px] font-extrabold text-stone-500">{W.page.day(p.day)} — {p.what}</p>
                            <p className="m-0 text-[13px] font-semibold text-stone-500">{W.page.missedRow}</p>
                        </div>
                    ))}
                </div>
            </GlassCard>

            <CollapsibleBlock id={`fis-ready-${e.id}`} title={W.page.readiness(F.readiness[stage])} defaultOpen={false}>
                <ol className="m-0 list-none space-y-1 p-0">
                    {F.readiness.map((r, i) => (
                        <li key={r} className={`text-[14px] font-bold ${i < stage ? 'text-emerald-700' : i === stage ? 'text-stone-900' : 'text-stone-400'}`}>{r}</li>
                    ))}
                </ol>
                <p className="m-0 mt-2 text-[13px] font-semibold text-stone-600">{W.page.nextStep(F.nextNeed[stage])}</p>
            </CollapsibleBlock>

            {e.version && (
                <div data-testid="experiment-plan">
                    <CollapsibleBlock id={`fis-plan-${e.id}`} title={W.page.plan} defaultOpen={false}>
                        <ul className="m-0 list-none space-y-2 p-0">
                            {e.version.plan.map(p => (
                                <li key={p.id} className="text-[14px] font-semibold text-stone-800">
                                    <b>{p.day !== null ? W.page.day(p.day) : p.when}</b> · {p.what}{p.how ? ` · ${p.how}` : ''}
                                </li>
                            ))}
                        </ul>
                    </CollapsibleBlock>
                </div>
            )}

            {e.version && (
                <CollapsibleBlock id={`fis-objs-${e.id}`} title={W.page.objectives} defaultOpen={false}>
                    {e.version.objectives.map(o => (
                        <p key={o.id} className="m-0 text-[14px] font-bold text-stone-900"><small className="block text-[12px] text-stone-500">{W.page.fromStart}</small>{o.text}</p>
                    ))}
                    <ul className="m-0 mt-2 list-none space-y-1 p-0">
                        {e.version.criteria.map(c => <li key={c.id} className="text-[13.5px] font-semibold text-stone-700"><b>{c.id}</b> {c.text}</li>)}
                    </ul>
                    {e.status === 'running' && (
                        <div className="mt-3"><BigButton onClick={() => setObjective(true)} tone="white" testId="experiment-new-objective">{W.objective.open}</BigButton></div>
                    )}
                </CollapsibleBlock>
            )}

            {e.version && (e.version.science || e.version.watch) && (
                <CollapsibleBlock id={`fis-sci-${e.id}`} title={W.page.science} defaultOpen={false}>
                    {e.version.science && <p className="m-0 text-[13.5px] font-semibold text-stone-700">{e.version.science}</p>}
                    {e.version.watch && <p className="m-0 mt-1 text-[13.5px] font-semibold text-stone-700"><b>{W.page.watch}</b> {e.version.watch}</p>}
                    <p className="m-0 mt-2 text-[12.5px] font-semibold text-stone-500">{W.page.scienceNote}</p>
                </CollapsibleBlock>
            )}

            <BigButton onClick={() => setSheet(true)} tone="white" testId="experiment-protocol">
                <BookOpen size={18} aria-hidden="true" />{protocolWords(language).pageButton}
            </BigButton>

            {e.status === 'running' && !keptClose?.outcome && (
                <BigButton onClick={() => setFinishing(true)} tone="white" testId="experiment-finish">{W.page.finish}</BigButton>
            )}

            <p className="m-0 flex items-start gap-1.5 px-1 text-[12.5px] font-semibold leading-snug text-stone-500">
                <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />{W.page.privacy}
            </p>

            {sheet && (
                <ProtocolSheet source={protocolSourceOfExperiment(e, today, nameOf?.(e.createdByUserId ?? (e.createdHere ? meUserId : null)) ?? null)}
                    db={getDatabase()} farmId={e.farmId} language={language === 'en' ? 'en' : 'mr'} onClose={() => setSheet(false)} />
            )}
        </div>
    );
};

export default ExperimentPage;
