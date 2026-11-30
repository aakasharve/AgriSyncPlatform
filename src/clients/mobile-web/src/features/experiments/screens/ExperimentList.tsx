// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-211c; prototype v3-app.js SCR.list) - the list of the experiments made, which the
// Home card opens STRAIGHT to once any exists (even one). Each row: "प्रयोग NN", the title, "<crop> · <plot>", the status (सुरू आहे / पूर्ण झाला /
// थांबवला), the next observation ("पुढचं निरीक्षण: दिवस N · <date>" or "आज निरीक्षण") and "उघडा". Foot: "+ नवीन प्रयोग", greyed for a seat the
// server says may not start one (D-208); a tap then says so ("मालकांनी "प्रयोग" चालू केल्यावर ..."), and nothing opens.
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, Chip, GlassCard, PageBar, SANS, Tap } from '../../../shared/components/ui/placeUi';
import type { LocalExperiment } from '../data/experimentsLocal';
import { pageWords, type PageWords } from './pageWords';

export interface ExperimentListProps {
    experiments: readonly LocalExperiment[];
    today: string;
    mayStart: boolean;
    onOpen: (experimentId: string) => void;
    onNew: () => void;
    onBack: () => void;
}

export const experimentTitle = (e: LocalExperiment): string => e.version?.title ?? e.ideaText;

export function nextDueLine(e: LocalExperiment, today: string, W: PageWords): string | null {
    if (e.status !== 'running' || !e.nextDue) return null;
    return e.nextDue.date === today ? W.list.dueToday : W.list.nextDue(e.nextDue.day, W.date(e.nextDue.date));
}

const STATUS_TONE = { running: 'green', done: 'blue', stopped: 'stone', idea: 'amber' } as const;

export const ExperimentList: React.FC<ExperimentListProps> = ({ experiments, today, mayStart, onOpen, onNew, onBack }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language);
    const [blocked, setBlocked] = useState(false);
    return (
        <div data-testid="experiment-list" className="px-4 pb-8" style={{ fontFamily: SANS }}>
            <PageBar title={W.list.title} onBack={onBack} backLabel={language === 'en' ? 'Back' : 'मागे'} />
            <div className="space-y-3">
                {experiments.map(e => {
                    const place = [e.cropName, e.plotName].filter(Boolean).join(' · ');
                    const due = nextDueLine(e, today, W);
                    return (
                        <GlassCard key={e.id} testId={`experiment-row-${e.id}`}>
                            <div className="flex items-center justify-between gap-2">
                                <span data-words="page" className="text-[13px] font-extrabold text-stone-600">{W.list.no(e.displayNo)}</span>
                                <span data-words="page"><Chip tone={STATUS_TONE[e.status]}>{W.list.status[e.status]}</Chip></span>
                            </div>
                            <h3 className="m-0 mt-1.5 text-[18px] font-extrabold leading-snug text-stone-900">{experimentTitle(e)}</h3>
                            {place && <p className="m-0 mt-0.5 text-[13.5px] font-semibold text-stone-600">{place}</p>}
                            {due && <p data-words="page" data-testid={`experiment-due-${e.id}`} className="m-0 mt-1 text-[13.5px] font-bold text-emerald-800">{due}</p>}
                            {e.pending && <p data-words="page" className="m-0 mt-1 text-[12.5px] font-semibold text-stone-500">{W.list.pending}</p>}
                            <div className="mt-2.5">
                                <BigButton onClick={() => onOpen(e.id)} tone={e.status === 'running' ? 'green' : 'white'} testId={`experiment-open-${e.id}`}>
                                    <span data-words="page">{W.list.open}</span>
                                </BigButton>
                            </div>
                        </GlassCard>
                    );
                })}
                <Tap onClick={() => { if (mayStart) onNew(); else setBlocked(true); }} data-testid="experiment-new" aria-disabled={!mayStart}
                    rippleColor="rgba(16,185,129,0.2)"
                    className={`flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full border-2 px-5 text-[17px] font-extrabold ${
                        mayStart ? 'border-emerald-600 bg-white text-emerald-800' : 'border-stone-200 bg-stone-100 text-stone-400'}`}>
                    <span data-words="page">{W.list.newOne}</span>
                </Tap>
                {blocked && !mayStart && (
                    <p data-testid="experiment-may-not-start" data-words="page" className="m-0 px-1 text-center text-[14px] font-bold leading-snug text-stone-700">{W.list.mayNotStart}</p>
                )}
            </div>
        </div>
    );
};

export default ExperimentList;
