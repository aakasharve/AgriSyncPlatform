// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-211b, rule CTX-1) - WHERE a new experiment is: the app's own crop -> plot wizard,
// UNCHANGED. `CropSelector mode="log" layout="stepper"` is called exactly as `PlacePickerSheet.tsx` calls it (its own selection, the stepper's
// `step`/`onStepChange`, `STEPPER_LABELS`), with only two FIS parts in its slots: the `lead` line ("कोणत्या पिकात प्रयोग?" / "कोणता प्लॉट?") in the
// same SANS and tokens, and the `footer` button "हा प्लॉट निवडा", enabled only when exactly ONE plot is chosen (one experiment on one plot); with
// more, the line "एकाच प्लॉटवर एक प्रयोग". No change to CropSelector, CropPlotStepper, PlacePickerSheet or SathiAskBand.
import React, { useState } from 'react';
import type { CropProfile, LogScope } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { STEPPER_LABELS } from '../../logs/components/entry/entryWords';
import { plotsByCrop } from '../../logs/components/entry/LogEntryFlow';
import CropSelector from '../../context/components/CropSelector';
import FlowBackButton from '../../context/components/FlowBackButton';
import type { StepperStep } from '../../context/components/CropPlotStepper';
import { BigButton, SANS } from '../../../shared/components/ui/placeUi';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { pageWords } from './pageWords';

const EMPTY: LogScope = { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };

export interface ExperimentPlaceStepProps {
    crops: CropProfile[];
    onPick: (plotId: string, cropCycleId: string | null) => void;
    onClose: () => void;
}

/** The plot's crop cycle on this phone: the one of the chosen crop's name, else its only/first one, else none. */
export async function cropCycleFor(plotId: string, cropName: string | null): Promise<string | null> {
    try {
        const cycles = await getDatabase().cropCycles.where('plotId').equals(plotId).toArray();
        const named = cycles.find(c => {
            const name = (c.payload as { cropName?: unknown } | undefined)?.cropName;
            return typeof name === 'string' && cropName !== null && name.trim() === cropName.trim();
        });
        return (named ?? cycles[0])?.id ?? null;
    } catch {
        return null;
    }
}

export const ExperimentPlaceStep: React.FC<ExperimentPlaceStepProps> = ({ crops, onPick, onClose }) => {
    const W = pageWords(useOptionalLanguage()?.language).place;
    const [scope, setScope] = useState<LogScope>(EMPTY);
    const [step, setStep] = useState<StepperStep>('crop');
    const [busy, setBusy] = useState(false);
    const back = () => { if (step === 'plot') { setScope(EMPTY); setStep('crop'); } else onClose(); };
    useBackDismiss(true, back);
    const one = scope.selectedPlotIds.length === 1;
    const choose = async () => {
        if (!one || busy) return;
        setBusy(true);
        const plotId = scope.selectedPlotIds[0];
        const crop = crops.find(c => c.plots.some(p => p.id === plotId)) ?? null;
        onPick(plotId, await cropCycleFor(plotId, crop?.name ?? null));
    };
    return (
        <div data-testid="fis-place" style={{ fontFamily: SANS }}>
            {step === 'crop' && (
                <div className="flex items-center gap-2 px-3 pt-2">
                    <FlowBackButton onClick={onClose} testId="fis-place-back" />
                </div>
            )}
            <CropSelector
                mode="log" layout="stepper" crops={crops}
                selectedCrops={scope.selectedCropIds}
                selectedPlots={plotsByCrop(crops, scope)}
                onSelectionChange={(newCrops, newPlots) => {
                    const plots = Object.values(newPlots).flat();
                    setScope({ selectedCropIds: newCrops, selectedPlotIds: plots, mode: plots.length > 1 ? 'multi' : 'single', applyPolicy: 'broadcast' });
                }}
                stepper={{
                    step,
                    onStepChange: setStep,
                    lead: ctx => (
                        <p data-testid="fis-place-lead" data-words="page" className="m-0 px-1 pb-2 text-[20px] font-extrabold leading-snug text-stone-900" style={{ fontFamily: SANS }}>
                            {ctx.step === 'crop' ? W.leadCrop : W.leadPlot}
                        </p>
                    ),
                    labels: STEPPER_LABELS,
                    footer: () => (
                        <div className="space-y-2">
                            {scope.selectedPlotIds.length > 1 && (
                                <p data-testid="fis-place-one-plot" data-words="page" className="m-0 text-center text-[14px] font-bold text-amber-800">{W.onePlot}</p>
                            )}
                            <BigButton onClick={() => { void choose(); }} disabled={!one || busy} testId="fis-place-choose">{W.choose}</BigButton>
                        </div>
                    ),
                }}
            />
        </div>
    );
};

export default ExperimentPlaceStep;
