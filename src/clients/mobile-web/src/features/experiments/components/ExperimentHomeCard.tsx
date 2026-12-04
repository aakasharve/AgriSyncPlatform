// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-150, D-211a) - the experiments card on the Home: a smaller WHITE third card under the
// two big doors (never louder than them), built from the app's own pieces (Tap, IconDot, Chip, ChevronRight like WorkHome's rows). It reads
// "शेतीतील प्रयोग" / "नवीन काय करून पाहत आहात?" and its pill is "आज निरीक्षण" (a plan point is due today) · "N चालू" · "नवीन" (nothing running).
//
// `ExperimentHomeDoor` is what the Home draws: it reads the open farm's experiments as this phone knows them (`getLocalExperiments`), again after
// every pull and when the net comes back, and draws `ExperimentHomeCard`. `experimentCardSlot` is the one place the switch VITE_FIS_EXPERIMENTS
// and the open farm decide whether the card is drawn at all.
import React, { useEffect, useState } from 'react';
import { ChevronRight, Sprout } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { Chip, IconDot, SANS, Tap } from '../../../shared/components/ui/placeUi';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getLocalExperiments, localToday, type LocalExperiment } from '../data/experimentsLocal';
import { pageWords } from '../screens/pageWords';

export interface ExperimentHomeCardProps {
    running: number;
    dueToday: boolean;
    onOpen: () => void;
}

export const ExperimentHomeCard: React.FC<ExperimentHomeCardProps> = ({ running, dueToday, onOpen }) => {
    const W = pageWords(useOptionalLanguage()?.language).card;
    const pill = running > 0 ? (dueToday ? W.dueToday : W.running(running)) : W.fresh;
    return (
        <Tap onClick={onOpen} data-testid="home-experiments" rippleColor="rgba(16,185,129,0.2)" style={{ fontFamily: SANS }}
            className="flex min-h-[72px] w-full items-center gap-3 rounded-[20px] border border-stone-200/80 bg-white px-3.5 py-3 text-left shadow-[0_1px_2px_rgba(28,25,23,0.05)]">
            <IconDot tone="green"><Sprout size={24} strokeWidth={2.2} aria-hidden="true" /></IconDot>
            <span className="min-w-0 flex-1">
                <span className="block text-[18px] font-extrabold leading-tight text-stone-900" data-testid="home-experiments-title">{W.title}</span>
                <span className="mt-0.5 block text-[13px] font-semibold leading-snug text-stone-600" data-testid="home-experiments-sub">{W.sub}</span>
            </span>
            <span data-testid="home-experiments-pill" data-due={dueToday && running > 0 ? 'yes' : 'no'}>
                <Chip tone={dueToday && running > 0 ? 'amber' : 'green'}>{pill}</Chip>
            </span>
            <ChevronRight size={22} className="shrink-0 text-stone-400" aria-hidden="true" />
        </Tap>
    );
};

/** Running count and whether a running one has a plan point due today. */
export function experimentCardState(experiments: readonly LocalExperiment[], today: string): { running: number; dueToday: boolean } {
    const running = experiments.filter(e => e.status === 'running');
    return { running: running.length, dueToday: running.some(e => e.nextDue?.date === today) };
}

export interface ExperimentHomeDoorProps {
    farmId: string;
    onOpen: () => void;
}

export const ExperimentHomeDoor: React.FC<ExperimentHomeDoorProps> = ({ farmId, onOpen }) => {
    const [state, setState] = useState<{ running: number; dueToday: boolean }>({ running: 0, dueToday: false });
    useEffect(() => {
        let alive = true;
        const read = () => {
            const today = localToday();
            getLocalExperiments(getDatabase(), { today })
                .then(all => { if (alive) setState(experimentCardState(all.filter(e => e.farmId === farmId), today)); })
                .catch(() => undefined);
        };
        read();
        window.addEventListener('agrisync:sync-reconciled', read);
        window.addEventListener('online', read);
        return () => {
            alive = false;
            window.removeEventListener('agrisync:sync-reconciled', read);
            window.removeEventListener('online', read);
        };
    }, [farmId]);
    return <ExperimentHomeCard running={state.running} dueToday={state.dueToday} onOpen={onOpen} />;
};

/** The Home's card, or undefined: drawn only with the switch on and a farm open. */
export function experimentCardSlot(enabled: boolean, farmId: string | null | undefined, onOpen: () => void): ExperimentHomeDoorProps | undefined {
    return enabled && farmId ? { farmId, onOpen } : undefined;
}

export default ExperimentHomeCard;
