/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * FirstRecordCard — repair R1-g Part 1, task 1a (founder Q5 = Option A, 27 Nov; CTO rulings 1-2).
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22.
 *
 * After "चला, सुरुवात करूया" a new farm owner goes straight into his own REAL farm, to ONE card that asks for his first
 * genuine record: "आज शेतात काय काय केलं?" / "जसं आठवतंय, तसं सांगा. बाकी आम्ही करू." / "बोलायला सुरुवात करा" /
 * "नंतर सांगेन" (his words, `firstRecordWords.ts`). No sample farm, no practice note, no forced setup.
 *
 * Presentational: the router decides who sees it (an owner or co-owner seat, once, on the first run only) and what each
 * button does ("बोलायला सुरुवात करा" opens the farm's own voice entry, "नंतर सांगेन" goes Home). It wears the first run's
 * own look (`FirstRunShell`: the dawn backdrop, the serif heading, the green pill) and its one "← मागे" (FR-8) back to the
 * role welcome.
 *
 * 10 Dec (pilot lane B1, the shorter startup) - this is also the "FARM READY" screen. The congratulation that used to sit on
 * the farm-name card's second card now sits here with the farm's board ("अभिनंदन!", only for a farm made in this first run),
 * and two doors stand under the green button: "नमुना पहा" (the sample tour; drawn DISABLED with "लवकरच" in a build without the
 * tour, `farmReadyDoors.ts`) and "तुमच्या शेतातला खरा प्लॉट जोडा" (the add-plot cards). Both go through `features/plots/plotDoors.ts`
 * (lane B2's real doors); the router answers the card at once so the screens that open them (`PlotsHost`) are mounted.
 */
import React from 'react';
import { Mic, MIC_ORB_IDLE } from '../../shared/components/ui/MicIcon';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { Tap } from '../../shared/components/ui/placeUi';
import { FirstRunGlass, FirstRunHeading, FirstRunShell, GreenButton, Rise } from '../../features/onboarding/firstRun/FirstRunShell';
import { firstRunCopy } from '../../features/onboarding/firstRun/firstRunCopy';
import { firstRecordWords } from '../../features/onboarding/firstRun/firstRecordWords';
import { SAMPLE_TOUR_READY } from '../../features/onboarding/firstRun/farmReadyDoors';
import { openAddPlot, startSampleTour } from '../../features/plots/plotDoors';
import FarmNameBoard from '../../features/context/components/FarmNameBoard';

export interface FirstRecordCardProps {
    /** "बोलायला सुरुवात करा": the farm's own voice entry. */
    onStart: () => void;
    /** "नंतर सांगेन": Home. */
    onLater: () => void;
    /** Back to the role welcome. */
    onBack?: () => void;
    /** The farm's name: draws its board above the question (the farm-ready look). Not drawn without it. */
    farmName?: string;
    /** "अभिनंदन!" above the board: only for a farm made in this first run. */
    congratulate?: boolean;
    /** Draws the two doors (the primary owner's screen). */
    doors?: boolean;
    /** The real-plot door was used: the router answers the card for good and lands on Home, where the add-plot cards open. */
    onAddPlot?: () => void;
    /** The sample door was used: the router answers the card for good and lands on Home, where the sample plots open. */
    onSample?: () => void;
}

const FirstRecordCard: React.FC<FirstRecordCardProps> = ({ onStart, onLater, onBack, farmName, congratulate = false, doors = false, onAddPlot, onSample }) => {
    const language = useOptionalLanguage()?.language ?? 'mr';
    const all = firstRecordWords(language);
    const words = all.card;
    const door = all.doors;
    const hello = firstRunCopy(language).hello.heading;
    return (
        <FirstRunShell testId="first-record-card" onBack={onBack} backLabel={firstRunCopy(language).back}>
            <div className="flex flex-1 flex-col justify-center py-4">
                <Rise d={0.1}>
                    <FirstRunGlass className="flex flex-col items-center gap-3 px-5 py-6 text-center" testId="first-record-card-body">
                        {congratulate && farmName ? (
                            <FirstRunHeading gold testId="farm-ready-heading">{hello}</FirstRunHeading>
                        ) : null}
                        {farmName ? (
                            <div className="flex" data-testid="farm-ready-board">
                                <FarmNameBoard farmName={farmName} onOpenFarmSwitcher={() => undefined} showSubtitle={false} canSwitch={false} />
                            </div>
                        ) : (
                            <span aria-hidden="true" className={`grid h-16 w-16 place-items-center rounded-full text-white ${MIC_ORB_IDLE}`}>
                                <Mic size={30} strokeWidth={2.4} />
                            </span>
                        )}
                        <FirstRunHeading testId="first-record-title">{words.title}</FirstRunHeading>
                        <p className="m-0 text-[17px] font-bold leading-snug text-stone-700 [overflow-wrap:anywhere]" data-testid="first-record-line">
                            {words.line}
                        </p>
                    </FirstRunGlass>
                </Rise>
            </div>
            <Rise d={0.3} className="flex flex-col gap-3">
                <GreenButton onClick={onStart} testId="first-record-start">{words.start}</GreenButton>
                {doors ? (
                    <div className="grid grid-cols-2 gap-3" data-testid="first-record-doors">
                        {/* P5: the sample tour is not in this build until lane B2 lands - drawn, held back, and said so. */}
                        <button type="button" data-testid="first-record-door-sample" disabled={!SAMPLE_TOUR_READY}
                            onClick={() => { startSampleTour(); onSample?.(); }}
                            className="min-h-[72px] rounded-2xl border border-stone-300 bg-white/90 px-3 py-2 text-center shadow-sm disabled:opacity-60">
                            <span className="block text-[15px] font-extrabold leading-tight text-stone-800">{door.sampleTitle}</span>
                            <span className="mt-0.5 block text-[12.5px] font-bold text-stone-500" data-testid="first-record-door-sample-line">
                                {SAMPLE_TOUR_READY ? door.sampleLine : door.sampleSoon}
                            </span>
                        </button>
                        <button type="button" data-testid="first-record-door-plot"
                            onClick={() => { openAddPlot(); onAddPlot?.(); }}
                            className="min-h-[72px] rounded-2xl border border-emerald-300 bg-white/90 px-3 py-2 text-center shadow-sm">
                            <span className="block text-[15px] font-extrabold leading-tight text-emerald-900">{door.plotTitle}</span>
                        </button>
                    </div>
                ) : null}
                <Tap onClick={onLater} data-testid="first-record-later"
                    className="min-h-[52px] w-full rounded-full border border-stone-300 bg-white/90 px-4 text-[16px] font-extrabold text-stone-700 shadow-sm">
                    {words.later}
                </Tap>
            </Rise>
        </FirstRunShell>
    );
};

export default FirstRecordCard;
