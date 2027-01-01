// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-150, D-211a) and plr-d10-schedule-mechanism-pilot-2026-11-22 (founder,
// 7 Dec 2026) - the experiments section on the Home: apart from the daily work, after the money, under "रोजच्या कामाच्या पुढे". A violet
// band with one motivating line, then "शेतीतील प्रयोग" with its pill ("आज निरीक्षण" a plan point is due today · "N चालू" · "नवीन" nothing
// running), three steps, and one button: "+ नवीन प्रयोग" for someone who may start while none runs, else "प्रयोग बघा". Its text stays
// smaller than the two doors' titles.
//
// `ExperimentHomeDoor` is what the Home draws: it reads the open farm's experiments as this phone knows them (`getLocalExperiments`), again after
// every pull and when the net comes back. `experimentCardSlot` is the one place the switch VITE_FIS_EXPERIMENTS and the open farm decide whether
// the section is drawn at all.
import React, { useEffect, useState } from 'react';
import { ChevronRight, Sprout } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { Chip, SANS, Tap } from '../../../shared/components/ui/placeUi';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getLocalExperiments, localToday, type LocalExperiment } from '../data/experimentsLocal';
import { readMaySee, readMayStart } from '../data/mayStart';
import { requestExperimentsOpen } from '../experimentsNav';
import { pageWords } from '../screens/pageWords';

export interface ExperimentHomeCardProps {
    running: number;
    dueToday: boolean;
    /** This seat may start an experiment (the server's answer, else owner tiers). */
    mayStart?: boolean;
    onOpen: () => void;
    /** Straight to a new experiment. */
    onNew?: () => void;
}

const STEP_NUMBERS = { mr: ['१', '२', '३'], en: ['1', '2', '3'] } as const;

export const ExperimentHomeCard: React.FC<ExperimentHomeCardProps> = ({ running, dueToday, mayStart = false, onOpen, onNew }) => {
    const language = useOptionalLanguage()?.language;
    const words = pageWords(language);
    const W = words.card;
    const numbers = STEP_NUMBERS[language === 'en' ? 'en' : 'mr'];
    const pill = running > 0 ? (dueToday ? W.dueToday : W.running(running)) : W.fresh;
    const offerNew = mayStart && running === 0 && Boolean(onNew);
    return (
        <div className="overflow-hidden rounded-[20px] border border-violet-200 bg-white shadow-[0_1px_3px_rgba(76,29,149,0.10)]" style={{ fontFamily: SANS }}>
            <Tap onClick={onOpen} data-testid="home-experiments" rippleColor="rgba(109,40,217,0.18)" className="block w-full bg-white text-left">
                <span className="flex items-center gap-3 bg-violet-800 px-3 py-3 text-white">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/20"><Sprout size={22} strokeWidth={2.2} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-semibold leading-snug text-violet-100">{W.lineLead}</span>
                        <span className="block text-[16px] font-extrabold leading-snug text-white">{W.lineMain}</span>
                    </span>
                </span>
                <span className="flex items-center gap-2 px-3 pt-3">
                    <span className="min-w-0 flex-1">
                        <span className="block text-[16px] font-extrabold leading-tight text-stone-900" data-testid="home-experiments-title">{W.title}</span>
                        <span className="mt-0.5 block text-[12px] font-semibold leading-snug text-stone-600" data-testid="home-experiments-sub">{W.sub}</span>
                    </span>
                    <span data-testid="home-experiments-pill" data-due={dueToday && running > 0 ? 'yes' : 'no'}>
                        <Chip tone={dueToday && running > 0 ? 'amber' : 'green'}>{pill}</Chip>
                    </span>
                    <ChevronRight size={20} className="shrink-0 text-stone-400" aria-hidden="true" />
                </span>
                <span className="grid grid-cols-3 gap-1 px-3 pb-1 pt-2.5">
                    {W.steps.map((step, i) => (
                        <span key={step} className="flex flex-col items-center gap-1 text-center text-[11.5px] font-bold leading-snug text-stone-700">
                            <span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-full bg-violet-200 text-[12px] font-extrabold text-violet-900">{numbers[i]}</span>
                            {step}
                        </span>
                    ))}
                </span>
            </Tap>
            <div className="px-3 pb-3 pt-2">
                <Tap onClick={offerNew ? onNew : onOpen} data-testid="home-experiments-cta" rippleColor="rgba(255,255,255,0.3)"
                    className="block min-h-[44px] w-full rounded-[14px] bg-violet-600 px-3 py-2 text-center text-[14px] font-extrabold text-white">
                    {offerNew ? words.list.newOne : W.see}
                </Tap>
            </div>
        </div>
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
    farmRole?: string | null;
}

/**
 * spec: r18-build-plan-2026-12-31 (W4.1, D-242) - a कामगार sees शेतीतील प्रयोग only while प्रयोग is switched on for him in माझी टीम (the same
 * switch that lets him start one, `readMayStart`), as the server reads them (`FarmReadScope.SeesExperiments`). Until the phone knows, nothing.
 */
export const hidesExperimentsFor = (farmRole: string | null | undefined, mayStart: boolean, maySee: boolean | null = null): boolean =>
    // spec: r18-build-plan-2026-12-31 (F1) - the server now says प्रयोग बघणे itself (any seat); an older server's phone keeps the old rule.
    maySee !== null ? !maySee : farmRole === 'Worker' && !mayStart;

export const ExperimentHomeDoor: React.FC<ExperimentHomeDoorProps> = ({ farmId, onOpen, farmRole = null }) => {
    const language = useOptionalLanguage()?.language;
    const [state, setState] = useState<{ running: number; dueToday: boolean; mayStart: boolean; maySee: boolean | null }>({ running: 0, dueToday: false, mayStart: false, maySee: null });
    useEffect(() => {
        let alive = true;
        const read = () => {
            const today = localToday();
            Promise.all([getLocalExperiments(getDatabase(), { today }), readMayStart(farmId, farmRole), readMaySee(farmId)])
                .then(([all, mayStart, maySee]) => { if (alive) setState({ ...experimentCardState(all.filter(e => e.farmId === farmId), today), mayStart, maySee }); })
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
    }, [farmId, farmRole]);
    const onNew = () => { requestExperimentsOpen({ deck: 'new' }); onOpen(); };
    if (hidesExperimentsFor(farmRole, state.mayStart, state.maySee)) return null;
    return (
        <section data-testid="home-experiments-section" style={{ fontFamily: SANS }}>
            <div className="mb-3 mt-3 flex items-center gap-2.5 text-[13px] font-extrabold text-stone-500">
                <span aria-hidden="true" className="h-[1.5px] flex-1 bg-stone-300" />
                {pageWords(language).card.beyond}
                <span aria-hidden="true" className="h-[1.5px] flex-1 bg-stone-300" />
            </div>
            <ExperimentHomeCard running={state.running} dueToday={state.dueToday} mayStart={state.mayStart} onOpen={onOpen} onNew={onNew} />
        </section>
    );
};

/** The Home's section, or undefined: drawn only with the switch on and a farm open. */
export function experimentCardSlot(enabled: boolean, farmId: string | null | undefined, onOpen: () => void, farmRole?: string | null): ExperimentHomeDoorProps | undefined {
    return enabled && farmId ? { farmId, onOpen, farmRole: farmRole ?? null } : undefined;
}

export default ExperimentHomeCard;
