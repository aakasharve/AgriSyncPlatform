// spec: farmer-experiments-fis-2026-11-30 (Task P6) - D-209a: one experiment per idea. When the idea is one of the plot's running experiments, the
// farmer chooses: add it there (हो, त्यातच जोडा) or start a new one (नवीन प्रयोग). Online, Sathi names one experiment and its neutral reason (tagged
// साथीने मांडलं). When nobody compared (offline, or the answerer was not shown the other experiments) every running experiment of the plot is
// listed with no Sathi line, and the heading asks instead of stating (founder, 7 Dec 2026).
import React from 'react';
import { BigButton, SANS } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { SathiFace, Tag } from '../deck/DeckBits';
import { creationWords } from './creationWords';

export interface MatchChoice {
    experimentId: string;
    title: string;
}

export const MatchCard: React.FC<{
    matches: readonly MatchChoice[];
    /** Sathi's reason; null when nobody compared the idea with the running experiments. */
    reason: string | null;
    onJoin: (experimentId: string) => void;
    onNew: () => void;
    busy?: boolean;
}> = ({ matches, reason, onJoin, onNew, busy }) => {
    const w = creationWords(useOptionalLanguage()?.language);
    return (
        <div className="flex flex-col gap-3" data-testid="match-card" style={{ fontFamily: SANS }}>
            <div className="flex items-center gap-2.5"><SathiFace big /></div>
            <h2 className="m-0 text-[27px] font-black leading-tight text-stone-900">{reason !== null ? w.matchTitle : w.matchAsk}</h2>
            {matches.map(m => (
                <div key={m.experimentId} className="flex flex-col gap-2.5 rounded-3xl border-2 border-emerald-200 bg-emerald-50 p-3.5">
                    <b className="text-[20px] font-black leading-snug text-stone-900">{m.title}</b>
                    {reason !== null && (
                        <div className="flex flex-col gap-1">
                            <span><Tag kind="sathi" /></span>
                            <p className="m-0 text-[15.5px] font-bold leading-relaxed text-stone-800">{reason}</p>
                        </div>
                    )}
                    <BigButton onClick={() => onJoin(m.experimentId)} disabled={busy} testId={`match-join-${m.experimentId}`}>{w.matchJoin}</BigButton>
                </div>
            ))}
            <BigButton tone="white" onClick={onNew} disabled={busy} testId="match-new">{w.matchNew}</BigButton>
        </div>
    );
};

export default MatchCard;
