// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-211b, D-211c) - the host of the route 'experiments'. What opens:
//   - one or more experiments of the open farm on this phone -> the LIST, straight away (even with one); the wizard is never drawn for them;
//   - none -> the CTX-1 crop -> plot wizard (`ExperimentPlaceStep`) -> the creation deck;
//   - "+ नवीन प्रयोग" on the list -> the wizard -> the creation deck;
//   - a one-shot request (`experimentsNav.ts`): experimentId + deck 'observation' (a reminder tap) -> that experiment's observation deck; an
//     experimentId alone -> its page; deck 'new' -> the wizard. An unknown or unreadable id -> the list (or the wizard when there is none).
// A seat the server says may not start (`appMeta['fis.mayStart.<farmId>']` = false, D-208) never gets the wizard: the list's greyed button says why,
// and with no experiment at all the place shows that line instead. Before the first pull answers, the owner tiers may start (the server decides).
// spec: r18-build-plan-2026-12-31 (F1): a server that says the record rule (`fis.mayRecord.<farmId>`) - only the owner tier starts one; any other
// seat's list has no "+ नवीन प्रयोग", says "मालकाने सुरू केलेला प्रयोग", and has the purple "निरीक्षण नोंदवा" only with the observation right
// (then straight to the observation deck); with no experiment at all, the place says the seat's line. An older server's phone keeps the rule above.
// A kept spoken idea that is not an experiment yet counts for the list (its own row). From the list or the page, that idea, or a draft that waits for
// his yes, opens the SAME creation deck again by its key - no wizard, and no second experiment.
// The decks are handed in, so this file never imports another lane's screens; `simpleRoutes.tsx` wires the real ones.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { CropProfile } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { PageBar, SANS } from '../../../shared/components/ui/placeUi';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getLocalExperiments, getWaitingIdeas, localToday, type LocalExperiment, type WaitingIdea } from '../data/experimentsLocal';
import { FIS_WAITING_WORK_EVENT } from '../data/fisPendingWorker';
import { EXPERIMENTS_OPEN_EVENT, takeExperimentsRequest, type ExperimentsRequest } from '../experimentsNav';
import { ExperimentList } from './ExperimentList';
import { ExperimentPlaceStep } from './ExperimentPlaceStep';
import { pageWords } from './pageWords';
import { readMayRecordSaid, readMayStart } from '../data/mayStart';

/** Lane P-b's creation deck (Task P6) takes these. */
export interface CreationDeckSlotProps {
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    onDone: (experimentId: string) => void;
    onOpenExisting: (experimentId: string) => void;
    /** One step back, to the crop and plot pick he came from (prototype v3: the creation deck sits on top of the place pick). */
    onBack: () => void;
    /** Opens this unfinished deck again instead of the plot's latest. */
    resumeId?: string;
    /** The name of the one using the phone, for the technical sheet; null when unknown. */
    authorName?: string | null;
}

export interface ObservationDeckSlotProps {
    experiment: LocalExperiment;
    today: string;
    onDone: () => void;
    onClose: () => void;
    /** R14 B11: opened by "लिहा" - the record card starts with the typing box open. */
    typingFirst?: boolean;
}

export interface ExperimentPageSlotProps {
    experiment: LocalExperiment;
    today: string;
    farmRole: string | null;
    onBack: () => void;
    onObserve: (how?: { typingFirst: boolean }) => void;
    onChanged: () => void;
    nameOf?: (userId: string | null) => string | null;
    meUserId?: string | null;
    onReview?: () => void;
    /** spec: r18-build-plan-2026-12-31 (F1) - false = no observation button for this seat. */
    mayRecord?: boolean;
}

export interface ExperimentsPlaceProps {
    farmId: string | null;
    crops: CropProfile[];
    farmRole?: string | null;
    onBack: () => void;
    /** A person's name on this farm (who recorded what), or null when unknown. */
    nameOf?: (userId: string | null) => string | null;
    meUserId?: string | null;
    CreationDeck?: React.ComponentType<CreationDeckSlotProps>;
    ObservationDeck?: React.ComponentType<ObservationDeckSlotProps>;
    ExperimentPage?: React.ComponentType<ExperimentPageSlotProps>;
}

type View =
    | { k: 'loading' }
    | { k: 'list' }
    | { k: 'pick' }
    | { k: 'blocked' }
    | { k: 'create'; plotId: string; cropCycleId: string | null; resume?: { id: string; from: 'list' | 'page' } }
    | { k: 'page'; id: string }
    | { k: 'observe'; id: string; typingFirst?: boolean };

/** Where the place opens, from the request and what this phone holds. */
export function openingView(request: ExperimentsRequest | null, list: readonly LocalExperiment[], mayStart: boolean, waitingIdeas = 0): View {
    const known = request?.experimentId ? list.find(e => e.id === request.experimentId) : undefined;
    if (known) return request?.deck === 'observation' && known.status === 'running' ? { k: 'observe', id: known.id } : { k: 'page', id: known.id };
    if (request?.deck === 'new' && mayStart) return { k: 'pick' };
    if (list.length + waitingIdeas > 0) return { k: 'list' };
    return mayStart ? { k: 'pick' } : { k: 'blocked' };
}

export const ExperimentsPlace: React.FC<ExperimentsPlaceProps> = ({ farmId, crops, farmRole = null, onBack, nameOf, meUserId = null, CreationDeck, ObservationDeck, ExperimentPage }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language);
    const [list, setList] = useState<LocalExperiment[]>([]);
    const [ideas, setIdeas] = useState<WaitingIdea[]>([]);
    const [mayStart, setMayStart] = useState(false);
    // null = an older server (no record rule said): the page as before
    const [mayRecord, setMayRecord] = useState<boolean | null>(null);
    const [view, setView] = useState<View>({ k: 'loading' });
    const [today] = useState(localToday);
    const alive = useRef(true);

    const load = useCallback(async (): Promise<{ list: LocalExperiment[]; ideas: WaitingIdea[]; mayStart: boolean; mayRecord: boolean | null }> => {
        if (!farmId) return { list: [], ideas: [], mayStart: false, mayRecord: null };
        const [all, may, record] = await Promise.all([
            getLocalExperiments(getDatabase(), { today }).catch(() => [] as LocalExperiment[]),
            readMayStart(farmId, farmRole),
            readMayRecordSaid(farmId),
        ]);
        const mine = all.filter(e => e.farmId === farmId);
        const waiting = await getWaitingIdeas(getDatabase(), farmId, mine).catch(() => [] as WaitingIdea[]);
        if (alive.current) { setList(mine); setIdeas(waiting); setMayStart(may); setMayRecord(record); }
        return { list: mine, ideas: waiting, mayStart: may, mayRecord: record };
    }, [farmId, farmRole, today]);

    const openFromRequest = useCallback(async () => {
        const request = takeExperimentsRequest();
        const got = await load();
        const opening = openingView(request, got.list, got.mayStart, got.ideas.length);
        // a reminder tap on a seat the server says may not add an observation opens the experiment's page instead
        if (alive.current) setView(opening.k === 'observe' && got.mayRecord === false ? { k: 'page', id: opening.id } : opening);
    }, [load]);

    useEffect(() => {
        alive.current = true;
        void openFromRequest();
        const onRequest = () => { void openFromRequest(); };
        const onPull = () => { void load(); };
        window.addEventListener(EXPERIMENTS_OPEN_EVENT, onRequest);
        window.addEventListener('agrisync:sync-reconciled', onPull);
        window.addEventListener(FIS_WAITING_WORK_EVENT, onPull);
        return () => {
            alive.current = false;
            window.removeEventListener(EXPERIMENTS_OPEN_EVENT, onRequest);
            window.removeEventListener('agrisync:sync-reconciled', onPull);
            window.removeEventListener(FIS_WAITING_WORK_EVENT, onPull);
        };
    }, [openFromRequest, load]);

    const backLabel = language === 'en' ? 'Back' : 'मागे';
    const toList = () => {
        void load().then(got => {
            if (!alive.current) return;
            if (got.list.length + got.ideas.length > 0) setView({ k: 'list' });
            else onBack();
        });
    };
    const openPage = (id: string) => { void load().then(() => { if (alive.current) setView({ k: 'page', id }); }); };
    const find = (id: string) => list.find(e => e.id === id) ?? null;
    const reopen = (of: { id: string; plotId: string; cropCycleId: string | null } | null | undefined, from: 'list' | 'page') => {
        if (of) setView({ k: 'create', plotId: of.plotId, cropCycleId: of.cropCycleId, resume: { id: of.id, from } });
    };
    /** Back from the creation deck: to where it was opened from; a new one goes back to the crop and plot pick. */
    const leaveDeck = (resume: { id: string; from: 'list' | 'page' } | undefined) => {
        if (resume?.from === 'page') openPage(resume.id);
        else if (resume) toList();
        else void load().then(() => { if (alive.current) setView({ k: 'pick' }); });
    };

    if (!farmId || view.k === 'loading') return <div data-testid="experiments-place" data-view="loading" style={{ fontFamily: SANS }} />;

    const seat = mayRecord === null ? undefined : { ownerTier: mayStart, mayRecord };
    let body: React.ReactNode = null;
    switch (view.k) {
        case 'list':
            body = <ExperimentList experiments={list} today={today} mayStart={mayStart} onOpen={id => setView({ k: 'page', id })}
                onNew={() => setView({ k: 'pick' })} onBack={onBack} ideas={ideas}
                onOpenIdea={id => reopen(ideas.find(i => i.id === id), 'list')} onReview={id => reopen(find(id), 'list')}
                seat={seat} onObserve={id => setView({ k: 'observe', id })} />;
            break;
        case 'pick':
            body = <ExperimentPlaceStep crops={crops} onPick={(plotId, cropCycleId) => setView({ k: 'create', plotId, cropCycleId })}
                onClose={() => (list.length + ideas.length > 0 ? setView({ k: 'list' }) : onBack())} />;
            break;
        case 'blocked':
            body = (
                <div className="px-4 pb-8">
                    <PageBar title={W.place.title} onBack={onBack} backLabel={backLabel} />
                    <p data-testid="experiment-may-not-start" data-words="page" className="m-0 px-1 pt-4 text-center text-[16px] font-bold leading-snug text-stone-700">
                        {seat && !seat.ownerTier ? (seat.mayRecord ? W.list.seatMayRecord : W.list.seatMayNotRecord) : W.list.mayNotStart}
                    </p>
                </div>
            );
            break;
        case 'create':
            body = CreationDeck
                ? <CreationDeck key={view.resume?.id ?? view.plotId} farmId={farmId} plotId={view.plotId} cropCycleId={view.cropCycleId} resumeId={view.resume?.id}
                    onDone={openPage} onOpenExisting={openPage} onBack={() => leaveDeck(view.resume)} authorName={nameOf?.(meUserId) ?? null} />
                : <div className="px-4"><PageBar title={W.place.title} onBack={() => setView({ k: 'pick' })} backLabel={backLabel} /></div>;
            break;
        case 'page': {
            const e = find(view.id);
            if (!e) { body = null; break; }
            body = ExperimentPage
                ? <ExperimentPage experiment={e} today={today} farmRole={farmRole} mayRecord={mayRecord !== false} onBack={toList} onObserve={how => setView({ k: 'observe', id: e.id, typingFirst: how?.typingFirst === true })} onChanged={() => { void load(); }} nameOf={nameOf} meUserId={meUserId} onReview={() => reopen(e, 'page')} />
                : null;
            break;
        }
        case 'observe': {
            const e = find(view.id);
            if (!e) { body = null; break; }
            body = ObservationDeck
                ? <ObservationDeck experiment={e} today={today} typingFirst={view.typingFirst === true} onDone={() => openPage(e.id)} onClose={() => setView({ k: 'page', id: e.id })} />
                : null;
            break;
        }
    }
    return <div data-testid="experiments-place" data-view={view.k} style={{ fontFamily: SANS }}>{body}</div>;
};

export default ExperimentsPlace;
