/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Work Summary Service
 * 
 * Transforms raw DailyLog data into structured DayWorkSummary for Reflect page.
 * Core principle: Show what happened and why it cost ₹X.
 */

import {
    DailyLog,
    DayWorkSummary,
    LabourSummary,
    IrrigationSummary,
    MachinerySummary,
    InputsSummary,
    InputItem,
    NotesSummary,
    LedgerDefaults,
    FarmOperator
} from '../../types';
import { sumLabourHeadcount } from '../../domain/logs/labourHeadcount';
import { namesNoMachine, saidMachineWord } from '../../shared/names/machineWord';

const calculateMachineryCost = (fuelCost: number, rentalCost: number): number => fuelCost + rentalCost;
const calculateTotalDayCost = (labourCost: number, inputsCost: number, machineryCost: number): number =>
    labourCost + inputsCost + machineryCost;

const FAILURE_TEXT_PATTERNS = [
    /did\s*not/i,
    /didn['’]?t/i,
    /unable/i,
    /failed/i,
    /\bnahi\b/i,
    /नाही/u
];

const isFailedIrrigationEvent = (event: DailyLog['irrigation'][number], transcriptText?: string): boolean => {
    const issueType = event.issue?.issueType;
    const hasBlockingIssue = issueType === 'MACHINERY'
        || issueType === 'ELECTRICITY'
        || issueType === 'WATER_SOURCE'
        || issueType === 'OTHER';
    const hasZeroDuration = typeof event.durationHours === 'number' && event.durationHours <= 0;
    const combinedText = [
        event.notes,
        event.sourceText,
        event.systemInterpretation,
        event.issue?.reason,
        event.issue?.note,
        transcriptText
    ].filter(Boolean).join(' ');
    const hasFailureText = FAILURE_TEXT_PATTERNS.some(pattern => pattern.test(combinedText));

    return hasFailureText || (hasBlockingIssue && hasZeroDuration);
};

const countSuccessfulIrrigationEvents = (
    events: DailyLog['irrigation'] = [],
    transcriptText?: string
): number => events.filter(event => !isFailedIrrigationEvent(event, transcriptText)).length;

/**
 * Generate comprehensive work summary from daily log
 * This is the bridge between raw data and UI display
 */
export const generateDayWorkSummary = (
    log: DailyLog,
    settings: LedgerDefaults,
    operators?: FarmOperator[]
): DayWorkSummary => {

    try {
        const labourSummary = generateLabourSummary(log);
        const irrigationSummary = generateIrrigationSummary(log);
        const machinerySummary = generateMachinerySummary(log);
        const inputsSummary = generateInputsSummary(log);
        const notesSummary = generateNotesSummary(log);

        // NEW: Activities Summary (Extract unique titles from workTypes)
        const activityTitles = new Set<string>();
        if (log.cropActivities) {
            log.cropActivities.forEach(a => {
                // If it has specific workTypes, use them
                if (a.workTypes && a.workTypes.length > 0) {
                    a.workTypes.forEach(t => activityTitles.add(t));
                }
                // Fallback to title if no workTypes (legacy support)
                else if (a.title && !a.title.startsWith('Log of')) {
                    // Filter out generic placeholders
                    if (a.title !== 'Farm Labour' && a.title !== 'Spraying' && a.title !== 'Irrigation') {
                        activityTitles.add(a.title);
                    }
                }
            });
        }

        const totalCost = calculateTotalDayCost(
            labourSummary.totalCost,
            inputsSummary.totalCost,
            machinerySummary.totalCost
        );

        return {
            date: log.date,
            totalCost,
            activities: {
                titles: Array.from(activityTitles),
                count: log.cropActivities?.length || 0
            },
            labour: labourSummary,
            irrigation: irrigationSummary,
            machinery: machinerySummary,
            inputs: inputsSummary,
            notes: notesSummary.exists ? notesSummary : undefined,
            weather: log.weatherSnapshot,
            // Attribution
            loggedBy: operators?.find(op => op.id === log.meta?.createdByOperatorId)?.name,
            loggedAt: log.meta?.createdAtISO,
            verifiedBy: operators?.find(op => op.id === log.verification?.verifiedByOperatorId)?.name,
            verificationStatus: log.verification?.status
        };
    } catch (error) {
        console.error('Error generating work summary:', error);
        // Return safe empty summary
        return {
            date: log.date,
            totalCost: 0,
            labour: {
                maleCount: 0,
                femaleCount: 0,
                headcount: 0,
                totalCost: 0,
                isEmpty: true,
                events: []
            },
            irrigation: {
                method: 'None',
                durationHours: 0,
                source: '',
                cost: 0,
                occurred: false,
                isEmpty: true,
                events: []
            },
            machinery: {
                machineType: '',
                purpose: '',
                fuelCost: 0,
                rentalCost: 0,
                totalCost: 0,
                isEmpty: true,
                events: []
            },
            inputs: {
                items: [],
                totalCost: 0,
                isEmpty: true
            }
        };
    }
};

/**
 * Extract and aggregate labour data: counts and the money the farmer STATED.
 * No per-person rate and no count × rate (WP-1 A8; see `LabourSummary`).
 */
const generateLabourSummary = (log: DailyLog): LabourSummary => {

    if (!log.labour || log.labour.length === 0) {
        return {
            maleCount: 0,
            femaleCount: 0,
            // Task 29 (spec: 2026-08-28-labour-v2-release-1) — this 0 is
            // CORRECT and stays. No labour events at all is a real zero: the
            // day was logged and no hired labour was part of it. Only the
            // "labour happened but nobody said how many" case is unknown, and
            // that is decided inside sumLabourHeadcount below, not here.
            headcount: 0,
            totalCost: 0,
            isEmpty: true,
            events: []
        };
    }

    // Aggregate across all labour events
    let totalMale = 0;
    let totalFemale = 0;
    let totalCost = 0;

    log.labour.forEach(event => {
        totalMale += event.maleCount || 0;
        totalFemale += event.femaleCount || 0;
        totalCost += event.totalCost || 0;
    });

    return {
        maleCount: totalMale,
        femaleCount: totalFemale,
        // Decision 3a (2026-07-19): the REAL headcount — `count` when a bare
        // total was stated ("चार माणसांनी काम केलं"), not just maleCount +
        // femaleCount (which is 0 for a count-only entry — the "0 people,
        // real cost" bug).
        //
        // Task 29 (spec: 2026-08-28-labour-v2-release-1) — now `number |
        // undefined`. `undefined` = labour events exist but NONE stated a
        // headcount; it must reach the screens as unknown (em-dash), never be
        // coerced back to 0 here, which is the defect one layer out.
        headcount: sumLabourHeadcount(log.labour),
        totalCost,
        isEmpty: false,
        events: log.labour
    };
};

/**
 * Extract irrigation data
 * IMPORTANT: Show even if it was "planned/default" irrigation
 */
const generateIrrigationSummary = (log: DailyLog): IrrigationSummary => {

    if (!log.irrigation || log.irrigation.length === 0) {
        return {
            method: 'None',
            durationHours: 0,
            source: '',
            cost: 0,
            occurred: false,
            isEmpty: true,
            events: []
        };
    }

    const successfulEvents = log.irrigation.filter(event => !isFailedIrrigationEvent(event, log.fullTranscript));
    const primaryEvent = successfulEvents[0] || log.irrigation[0];
    let totalDuration = 0;

    successfulEvents.forEach(event => {
        totalDuration += event.durationHours || 0;
    });

    const successfulCount = countSuccessfulIrrigationEvents(log.irrigation, log.fullTranscript);

    return {
        // lane F1 (doctrine P4): a method he never stated reads "—", never a guessed 'Drip'.
        // The parser's free-text method already overflowed this union; the cast is unchanged.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        method: (primaryEvent.method || '—') as any,
        durationHours: totalDuration,
        source: primaryEvent.source || 'Unknown',
        cost: 0, // Usually free (electricity cost tracked separately)
        occurred: successfulCount > 0,
        isEmpty: false,
        events: log.irrigation
    };
};

/**
 * Extract machinery data and calculate costs
 */
const generateMachinerySummary = (log: DailyLog): MachinerySummary => {

    if (!log.machinery || log.machinery.length === 0) {
        return {
            machineType: '',
            purpose: '',
            fuelCost: 0,
            rentalCost: 0,
            totalCost: 0,
            isEmpty: true,
            events: []
        };
    }

    // Aggregate machinery costs
    let totalFuel = 0;
    let totalRental = 0;
    const types: string[] = [];

    log.machinery.forEach(event => {
        totalFuel += event.fuelCost || 0;
        totalRental += event.rentalCost || 0;
        // Audit 29 Nov, lane L4a (round 3, review M5): a row whose type names no machine reads with the machine's own word when the
        // one shared rule gives one (this screen is English); a row with NO word is listed exactly as before (P11: two machines of
        // unknown type still read "2 machines").
        const word = namesNoMachine(event.type) ? saidMachineWord(event, 'en') : '';
        if (word) types.push(word);
        else if (event.type) types.push(event.type);
    });

    const machineType = types.length > 1
        ? `${types.length} machines`
        : (types[0] || 'Unknown');

    // Null-safe task access
    const purpose = (log.cropActivities && log.cropActivities.length > 0) ? log.cropActivities[0].title : 'General use';

    return {
        machineType,
        purpose,
        fuelCost: totalFuel,
        rentalCost: totalRental,
        totalCost: calculateMachineryCost(totalFuel, totalRental),
        isEmpty: false,
        events: log.machinery
    };
};

/**
 * Extract inputs and format as bill-like items
 * Human-readable, not chemical jargon
 */
const generateInputsSummary = (log: DailyLog): InputsSummary => {

    if (!log.inputs || log.inputs.length === 0) {
        return {
            items: [],
            totalCost: 0,
            isEmpty: true
        };
    }

    const items: InputItem[] = [];
    let totalCost = 0;

    log.inputs.forEach(inputEvent => {
        // Handle new mix-based format
        if (inputEvent.mix && inputEvent.mix.length > 0) {
            inputEvent.mix.forEach(mixItem => {
                items.push({
                    name: mixItem.productName,
                    quantity: mixItem.dose ?? 0,
                    // lane F1: a unit he never stated stays blank — never the old rebuild's 'unit'.
                    unit: mixItem.unit ?? '',
                    applicationMethod: inputEvent.method || 'Unknown',
                    individualCost: inputEvent.cost ? (inputEvent.cost / inputEvent.mix.length) : 0,
                    inputType: inputEvent.type || 'unknown'
                });
            });
            totalCost += inputEvent.cost || 0;
        }
        // Fallback to legacy format
        else if (inputEvent.productName) {
            items.push({
                name: inputEvent.productName,
                quantity: inputEvent.quantity || 0,
                unit: inputEvent.unit || '',
                applicationMethod: inputEvent.method || 'Unknown',
                individualCost: inputEvent.cost || 0,
                inputType: inputEvent.type || 'unknown'
            });
            totalCost += inputEvent.cost || 0;
        }
    });

    return {
        items,
        totalCost,
        isEmpty: items.length === 0
    };
};

/**
 * Extract notes/remarks if present
 */
const generateNotesSummary = (log: DailyLog): NotesSummary => {

    // Collect notes from various sources
    const notes: string[] = [];

    // Task notes (null-safe)
    if (log.cropActivities && log.cropActivities.length > 0) {
        log.cropActivities.forEach(activity => {
            if (activity.notes) notes.push(activity.notes);
        });
    }

    // Disturbance notes
    if (log.disturbance?.note) {
        notes.push(`Disturbance: ${log.disturbance.note}`);
    }

    // General observations
    if (log.irrigation && log.irrigation.length > 0) {
        log.irrigation.forEach(irr => {
            if (irr.notes) notes.push(irr.notes);
        });
    }

    const content = notes.join(' | ');

    return {
        content,
        exists: content.length > 0
    };
};
