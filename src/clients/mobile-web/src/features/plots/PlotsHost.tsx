/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - the ONE place the plot doors land (`plotDoors.ts`), mounted
 * once in the app router so a button anywhere can open them:
 *   - "तुमच्या शेतातला खरा प्लॉट जोडा" -> the add-plot cards (`PlotCardsDeck`), and the plot they make is committed (`commitMadePlot`);
 *   - "नमुना पहा" -> the sample plots (`SampleTour`); "बोलायला सुरुवात करा" there opens the recorder on the WHOLE FARM;
 *   - the stop sheet's "हद्द आखा" -> the setup page (it holds the walk, the save and the permission rule; `ProfilePage` takes the plot left for it);
 *   - the stop sheet itself (`BoundaryStopSheet`), over whatever screen the spoken record was on.
 */
import React, { useCallback, useEffect, useState } from 'react';
import type { AppRouterContext } from '../../core/navigation/routeContext';
import { startFirstRecord, type FirstRecordStartCtx } from '../../core/navigation/firstRecordStart';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { useOptionalFarmContext } from '../../core/session/FarmContext';
import { SessionStore } from '../../infrastructure/storage/SessionStore';
import { useCropPlotState } from '../profile/hooks/useCropPlotState';
import { useFarmSetup } from '../profile/farmSetup/useFarmSetup';
import { BoundaryStopSheet } from './BoundaryStopSheet';
import { PlotCardsDeck, type MadePlot } from './PlotCardsDeck';
import { SampleTour } from './SampleTour';
import { commitMadePlot, realCommitDeps } from './commitMadePlot';
import { openAddPlot, PLOTS_DOOR_EVENT, settleDoor, takeWaitingDoor, type PlotsDoor } from './plotDoors';
import { plotCardsLanguage } from './plotCardsWords';

export type PlotsHostCtx = FirstRecordStartCtx & Pick<AppRouterContext, 'crops' | 'farmerProfile' | 'handleUpdateCrops'>;

type View = 'add' | 'sample';

/**
 * The screens, mounted ONLY while one is open: they read the open farm, its setup and the crop list's save, none of which the always-mounted
 * host needs (and a router that mounts this on every screen must not depend on them just to listen for a tap).
 */
const PlotsScreens: React.FC<{ ctx: PlotsHostCtx; view: View; onClose: () => void }> = ({ ctx, view, onClose }) => {
    const farm = useOptionalFarmContext();
    const farmId = farm?.currentFarmId ?? SessionStore.getCurrentFarmId() ?? null;
    const language = plotCardsLanguage(useOptionalLanguage()?.language);
    const farmSetup = useFarmSetup(farmId);
    const cropPlot = useCropPlotState({ crops: ctx.crops, onUpdateCrops: ctx.handleUpdateCrops });
    const { setCurrentRoute } = ctx;

    const onCreate = (made: MadePlot) => {
        void commitMadePlot(made, realCommitDeps({
            crops: ctx.crops, farmId, onUpdateCrops: ctx.handleUpdateCrops, saveBoundary: cropPlot.handleSaveMap,
        }));
    };
    const speakOnWholeFarm = () => { onClose(); startFirstRecord(ctx, { cropCount: 0, wholeFarmOffered: true }); };
    const openSetup = () => { onClose(); setCurrentRoute('profile'); };

    return view === 'add' ? (
        <PlotCardsDeck crops={ctx.crops} profile={ctx.farmerProfile} farmId={farmId} farmSetup={farmSetup}
            onCreate={onCreate} onCancel={onClose} onSpeak={speakOnWholeFarm} onSetup={openSetup} />
    ) : (
        <SampleTour farmId={farmId} language={language} onClose={onClose} onSpeak={speakOnWholeFarm}
            onAddReal={() => { onClose(); openAddPlot(); }} />
    );
};

export const PlotsHost: React.FC<{ ctx: PlotsHostCtx }> = ({ ctx }) => {
    const [view, setView] = useState<View | null>(null);
    const { setCurrentRoute } = ctx;

    const answer = useCallback((door: PlotsDoor) => {
        settleDoor();
        if (door.kind === 'addPlot') setView('add');
        else if (door.kind === 'sample') setView('sample');
        else setCurrentRoute('profile'); // the setup page takes the plot left by `requestDrawBoundary`
    }, [setCurrentRoute]);

    useEffect(() => {
        const waiting = takeWaitingDoor(); // a door tapped before this host existed
        if (waiting) answer(waiting);
        const onDoor = (event: Event) => answer((event as CustomEvent<PlotsDoor>).detail);
        window.addEventListener(PLOTS_DOOR_EVENT, onDoor);
        return () => window.removeEventListener(PLOTS_DOOR_EVENT, onDoor);
    }, [answer]);

    return (
        <>
            {view && <PlotsScreens ctx={ctx} view={view} onClose={() => setView(null)} />}
            <BoundaryStopSheet />
        </>
    );
};

export default PlotsHost;
