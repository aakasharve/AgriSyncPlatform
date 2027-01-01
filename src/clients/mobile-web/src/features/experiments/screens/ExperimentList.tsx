// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-211c; prototype v3-app.js SCR.list) - the list of the experiments made, which the
// Home card opens STRAIGHT to once any exists (even one). Each row: "प्रयोग NN", the title, "<crop> · <plot>", the status (सुरू आहे / पूर्ण झाला /
// थांबवला), the next observation ("पुढचं निरीक्षण: दिवस N · <date>" or "आज निरीक्षण") and "उघडा". Foot: "+ नवीन प्रयोग", greyed for a seat the
// server says may not start one (D-208); a tap then says so ("मालकांनी "प्रयोग" चालू केल्यावर ..."), and nothing opens.
// A draft that waits for his yes adds "तपासा आणि सुरू करा" (its review card). A spoken idea not yet an experiment has its own row: his words once heard,
// else "साथी नंतर समजून घेईल". The crop's name is said in the language he reads (register S2); his plot's name is shown as he typed it.
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { cropNameIn } from '../../../shared/names/namesIn';
import { BigButton, Chip, GlassCard, PageBar, SANS, Tap } from '../../../shared/components/ui/placeUi';
import type { LocalExperiment, WaitingIdea } from '../data/experimentsLocal';
import { pageWords, type PageWords } from './pageWords';

export interface ExperimentListProps {
    experiments: readonly LocalExperiment[];
    today: string;
    mayStart: boolean;
    onOpen: (experimentId: string) => void;
    onNew: () => void;
    onBack: () => void;
    ideas?: readonly WaitingIdea[];
    onOpenIdea?: (ideaId: string) => void;
    onReview?: (experimentId: string) => void;
    /**
     * spec: r18-build-plan-2026-12-31 (F1) - who reads the page. Only the owner tier starts a प्रयोग ("+ नवीन प्रयोग" is drawn for it alone);
     * any other seat sees "मालकाने सुरू केलेला प्रयोग" on each one, the purple "निरीक्षण नोंदवा" on a running one only with the observation
     * right, and one line that says which. Absent = the page as before (an older caller).
     */
    seat?: { ownerTier: boolean; mayRecord: boolean };
    onObserve?: (experimentId: string) => void;
}

export const experimentTitle = (e: LocalExperiment): string => e.version?.title ?? e.ideaText;

export function nextDueLine(e: LocalExperiment, today: string, W: PageWords): string | null {
    if (e.status !== 'running' || !e.nextDue) return null;
    return e.nextDue.date === today ? W.list.dueToday : W.list.nextDue(e.nextDue.day, W.date(e.nextDue.date));
}

const STATUS_TONE = { running: 'green', done: 'blue', stopped: 'stone', idea: 'amber' } as const;

export const ExperimentList: React.FC<ExperimentListProps> = ({ experiments, today, mayStart, onOpen, onNew, onBack, ideas = [], onOpenIdea, onReview, seat, onObserve }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language);
    const [blocked, setBlocked] = useState(false);
    const notOwner = seat !== undefined && !seat.ownerTier;
    return (
        <div data-testid="experiment-list" className="px-4 pb-8" style={{ fontFamily: SANS }}>
            <PageBar title={W.list.title} onBack={onBack} backLabel={language === 'en' ? 'Back' : 'मागे'} />
            <div className="space-y-3">
                {experiments.map(e => {
                    const place = [cropNameIn(e.cropName, language), e.plotName].filter(Boolean).join(' · ');
                    const due = nextDueLine(e, today, W);
                    return (
                        <GlassCard key={e.id} testId={`experiment-row-${e.id}`}>
                            {notOwner && (
                                <p data-words="page" data-testid={`experiment-by-owner-${e.id}`}
                                    className="-mx-1 -mt-1 mb-2 rounded-xl bg-[#5B21B6] px-3 py-1.5 text-[12.5px] font-extrabold text-white">{W.list.byOwner}</p>
                            )}
                            <div className="flex items-center justify-between gap-2">
                                <span data-words="page" className="text-[13px] font-extrabold text-stone-600">{W.list.no(e.displayNo)}</span>
                                <span data-words="page"><Chip tone={STATUS_TONE[e.status]}>{W.list.status[e.status]}</Chip></span>
                            </div>
                            <h3 className="m-0 mt-1.5 text-[18px] font-extrabold leading-snug text-stone-900">{experimentTitle(e)}</h3>
                            {place && <p className="m-0 mt-0.5 text-[13.5px] font-semibold text-stone-600">{place}</p>}
                            {due && <p data-words="page" data-testid={`experiment-due-${e.id}`} className="m-0 mt-1 text-[13.5px] font-bold text-emerald-800">{due}</p>}
                            {e.pending && <p data-words="page" className="m-0 mt-1 text-[12.5px] font-semibold text-stone-500">{W.list.pending}</p>}
                            <div className="mt-2.5 space-y-2">
                                {notOwner && seat.mayRecord && e.status === 'running' && onObserve && (
                                    <Tap onClick={() => onObserve(e.id)} data-testid={`experiment-observe-${e.id}`} rippleColor="rgba(255,255,255,0.35)"
                                        className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-[#7C3AED] px-5 text-[17px] font-extrabold text-white">
                                        <span data-words="page">{W.list.observe}</span>
                                    </Tap>
                                )}
                                {e.draftReady && onReview && (
                                    <BigButton onClick={() => onReview(e.id)} testId={`experiment-review-${e.id}`}>
                                        <span data-words="page">{W.list.review}</span>
                                    </BigButton>
                                )}
                                <BigButton onClick={() => onOpen(e.id)} tone={e.status === 'running' ? 'green' : 'white'} testId={`experiment-open-${e.id}`}>
                                    <span data-words="page">{W.list.open}</span>
                                </BigButton>
                            </div>
                        </GlassCard>
                    );
                })}
                {ideas.map(i => {
                    const place = [cropNameIn(i.cropName, language), i.plotName].filter(Boolean).join(' · ');
                    return (
                        <GlassCard key={i.id} testId={`idea-row-${i.id}`}>
                            <h3 data-testid={`idea-title-${i.id}`} data-words={i.words ? undefined : 'page'} className="m-0 text-[18px] font-extrabold leading-snug text-stone-900">
                                {i.words ?? W.page.sathiPending}
                            </h3>
                            {place && <p className="m-0 mt-0.5 text-[13.5px] font-semibold text-stone-600">{place}</p>}
                            <div className="mt-2.5">
                                <BigButton onClick={() => onOpenIdea?.(i.id)} tone="white" testId={`idea-open-${i.id}`}>
                                    <span data-words="page">{W.list.open}</span>
                                </BigButton>
                            </div>
                        </GlassCard>
                    );
                })}
                {notOwner && (
                    <p data-testid="experiment-seat-line" data-words="page"
                        className="m-0 rounded-2xl bg-violet-50 px-3 py-2.5 text-[14px] font-bold leading-snug text-violet-900 ring-1 ring-violet-200">
                        {seat.mayRecord ? W.list.seatMayRecord : W.list.seatMayNotRecord}
                    </p>
                )}
                {!notOwner && <Tap onClick={() => { if (mayStart) onNew(); else setBlocked(true); }} data-testid="experiment-new" aria-disabled={!mayStart}
                    rippleColor="rgba(16,185,129,0.2)"
                    className={`flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full border-2 px-5 text-[17px] font-extrabold ${
                        mayStart ? 'border-emerald-600 bg-white text-emerald-800' : 'border-stone-200 bg-stone-100 text-stone-400'}`}>
                    <span data-words="page">{W.list.newOne}</span>
                </Tap>}
                {!notOwner && blocked && !mayStart && (
                    <p data-testid="experiment-may-not-start" data-words="page" className="m-0 px-1 text-center text-[14px] font-bold leading-snug text-stone-700">{W.list.mayNotStart}</p>
                )}
            </div>
        </div>
    );
};

export default ExperimentList;
