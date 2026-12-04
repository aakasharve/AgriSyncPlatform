/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3, D-204) - one mixed grape + sugarcane note, as
 * the server's reading hands it to the phone (`PlaceSaidClassifier`: `placeSaid` / `placeKind` / `targetPlotName` on the
 * rows, nothing moved), said while द्राक्ष 1 is the chosen plot. Built into records by the REAL voice factory.
 */
import { LogFactory } from '../../../core/domain/LogFactory';
import type { Clock } from '../../../core/domain/services/Clock';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../types';

export const G1 = '0f5e2000-0000-4000-8000-000000000101';
export const G2 = '0f5e2000-0000-4000-8000-000000000102';
export const G3 = '0f5e2000-0000-4000-8000-000000000103';
export const CANE = '0f5e2000-0000-4000-8000-000000000201';

const plot = (id: string, name: string) => ({ id, name, baseline: { unit: 'Acre' }, schedule: {} });

export const CROPS = [
    { id: 'crop-g', name: 'Grapes', iconName: 'Grapes', color: 'purple', supportedTasks: [], workflow: [], plots: [plot(G1, 'द्राक्ष 1'), plot(G2, 'द्राक्ष 2'), plot(G3, 'द्राक्ष 3')] },
    { id: 'crop-s', name: 'Sugarcane', iconName: 'Sugarcane', color: 'green', supportedTasks: [], workflow: [], plots: [plot(CANE, 'ऊस प्लॉट')] },
] as unknown as CropProfile[];

export const PROFILE = { activeOperatorId: 'owner', trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false }, operators: [] } as unknown as FarmerProfile;

export const ON_G1: LogScope = { selectedPlotIds: [G1], selectedCropIds: ['crop-g'], mode: 'single', applyPolicy: 'broadcast' };
export const ON_CANE: LogScope = { selectedPlotIds: [CANE], selectedCropIds: ['crop-s'], mode: 'single', applyPolicy: 'broadcast' };

export const SENTENCE = 'द्राक्षात आज सिलोमन मारलं, नेहमीप्रमाणे पाणी दिलं आणि उसाला पण माती लावली, चार जण होते, बाराशे रुपये';
export const SOIL = 'उसाला पण माती लावली';

export const mixedNote = (over: Record<string, unknown> = {}): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED', fullTranscript: SENTENCE, missingSegments: [],
    cropActivities: [{ id: 'act-soil', title: 'माती लावणे', sourceText: SOIL, provenanceVerified: true, placeSaid: 'उसाला', placeKind: 'otherPlace', targetPlotName: 'ऊस प्लॉट' }],
    irrigation: [{ id: 'w-1', sourceText: 'नेहमीप्रमाणे पाणी दिलं', provenanceVerified: true }],
    inputs: [{ id: 'in-1', method: 'Spray', type: 'pesticide', mix: [], productName: 'Solomon', rawProductName: 'सिलोमन', sourceText: 'सिलोमन मारलं', provenanceVerified: true, placeSaid: 'द्राक्षात', placeKind: 'chosen' }],
    // No place words of its own: the parser tied it to the soil work, so it goes where that work goes.
    labour: [{ id: 'lab-1', type: 'HIRED', count: 4, totalCost: 1200, linkedActivityId: 'act-soil', sourceText: 'चार जण होते, बाराशे रुपये', provenanceVerified: true }],
    machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    ...over,
} as unknown as AgriLogResponse);

const AT = '2026-10-26T05:00:00.000Z';
const clock: Clock = { now: () => new Date(AT), nowISO: () => AT, nowEpoch: () => Date.parse(AT) };

export const save = (response: AgriLogResponse = mixedNote(), scope: LogScope = ON_G1): DailyLog[] =>
    LogFactory.createFromVoiceResult(response, scope, CROPS, PROFILE, undefined, undefined, clock);

export const plotsOf = (log: DailyLog): string[] => log.context.selection.flatMap(s => s.selectedPlotIds);
