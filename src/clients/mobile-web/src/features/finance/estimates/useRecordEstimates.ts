/**
 * S5 stage 1 (D-206) - everything a screen needs to show the rate-list estimates of some records and confirm one, read the same way on the
 * result screen and the money home:
 *   - the farm's machines (its set, `useFarmSetup`) and its rates as the seat may read them (`useMachineRates`: the server's one rule; a seat
 *     that does not read work rates gets none, and nothing is drawn);
 *   - each plot's recorded area (`usePlotAreas`) and the phone's money entries (the same-day guard; `useMoneyCache`, never a refreshing read
 *     per draw);
 *   - the confirmed lines of the records and where each stands in the queue (`useConfirmStates`), read again after every sync;
 *   - whether this seat confirms, by the SERVER's rule (lane S `SeesRateMarks`, review B004 / minor 3): the review-money right AND it reads
 *     work rates AND its day wages are not ruled out (a chosen-plots seat cannot confirm at all). Not known yet (no permissions from the
 *     server, rates not read) = `undefined`: no button and no "who confirms" sentence (fail closed; the server re-checks every confirm).
 * Nothing here writes anything.
 */
import { useCallback, useMemo, useRef } from 'react';
import type { ActivityExpenseEvent, DailyLog } from '../../../domain/types/log.types';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { mayChangeRecordedMoney } from '../../../core/session/farmPermissions';
import { plotsOnlyOnFarm, useStoredAccessScopes } from '../../../core/session/storedFarmScope';
import { useFarmSetup } from '../../profile/farmSetup/useFarmSetup';
import { useLastSyncAt } from '../../logs/components/voiceResult/useRecordingTrust';
import { financeSelectors } from '../financeSelectors';
import { useMoneyCache } from '../useMoneyCache';
import { readFarmRates } from '../farmRates/farmRatesStore';
import { estimateMachinesOf, type EstimateMachine } from '../machineRates/machineEstimate';
import { useMachineRates } from '../machineRates/useMachineRates';
import { confirmedLinesOf, recordEstimates, type RecordEstimate, type RecordEstimateInput } from './recordEstimate';
import { useConfirmStates, type ConfirmState } from './confirmState';
import { usePlotAreas } from './usePlotAreas';

/** A confirmed line of one of the records that is not known to be on the server yet. */
export interface UnsentConfirm { key: string; logId: string; dateKey: string; line: ActivityExpenseEvent; state: Exclude<ConfirmState, { state: 'sent' }> }

export interface RecordEstimatesView {
    /** `false` = this seat reads no work rates: draw nothing. */
    readsRates: boolean | undefined;
    estimates: RecordEstimate[];
    unsent: UnsentConfirm[];
    /** This seat may confirm by the server's rule; `false` = it may not (say who does); `undefined` = not known yet (say nothing). */
    mayConfirm: boolean | undefined;
    /**
     * The estimate of one line worked out again NOW (the tap's re-check): from the record as STORED on this phone (`stored`; review minor
     * 1 - never the screen's possibly stale copy) and the rates on this phone now.
     */
    recompute: (logId: string, forLineId: string, stored?: DailyLog | null) => Promise<RecordEstimate | null>;
}

export function useRecordEstimates(farmId: string | null, logs: readonly DailyLog[]): RecordEstimatesView {
    const farmSetup = useFarmSetup(farmId);
    const received = !!farmSetup?.received;
    const rates = useMachineRates(received ? farmId : null);
    const reads = received && rates.readsRates !== false;
    const plotAreas = usePlotAreas(reads);
    const moneyVersion = useMoneyCache(reads);
    const lastSync = useLastSyncAt();
    const farm = useOptionalFarmContext()?.farms?.find(f => f.farmId === farmId) ?? null;
    const plotsOnly = plotsOnlyOnFarm(useStoredAccessScopes(), farmId, farm);

    const machines = useMemo<EstimateMachine[]>(() => estimateMachinesOf(farmSetup), [farmSetup]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const money = useMemo(() => (reads ? financeSelectors.peekEffectiveMoneyEvents() : []), [reads, moneyVersion]);
    const input = useMemo<RecordEstimateInput>(() => ({ logs, machines, rates: rates.rows, plotAreas, money, farmId }),
        [logs, machines, rates.rows, plotAreas, money, farmId]);
    const estimates = useMemo(() => (reads ? recordEstimates(input) : []), [reads, input]);

    const confirmed = useMemo(() => logs.flatMap(log => confirmedLinesOf(log).map(line => ({ log, line }))), [logs]);
    const states = useConfirmStates(logs.map(l => l.id), confirmed.map(c => c.line.id), lastSync);
    const unsent = useMemo(() => confirmed.flatMap(({ log, line }) => {
        const state = states.get(line.id);
        return state && state.state !== 'sent'
            ? [{ key: `${log.id}:${line.id}`, logId: log.id, dateKey: (log.date ?? '').slice(0, 10), line, state }]
            : [];
    }), [confirmed, states]);

    const latest = useRef(input);
    latest.current = input;
    const recompute = useCallback(async (logId: string, forLineId: string, stored?: DailyLog | null): Promise<RecordEstimate | null> => {
        const now = latest.current;
        const log = stored ?? now.logs.find(l => l.id === logId);
        if (!log || !now.farmId) return null;
        const rows = await readFarmRates(now.farmId).catch(() => now.rates);
        return recordEstimates({ ...now, logs: [log], rates: rows }).find(e => e.forLineId === forLineId) ?? null;
    }, []);

    // The right as the server decides it (review B004 / minor 3); unknown permissions or rates = not known (fail closed).
    const reviewsMoney = farm && Array.isArray(farm.permissions) ? mayChangeRecordedMoney(farm) : undefined;
    const mayConfirm = reviewsMoney === undefined || rates.readsRates === undefined ? undefined
        : reviewsMoney && rates.readsRates && !plotsOnly;
    return { readsRates: received ? rates.readsRates : undefined, estimates, unsent, mayConfirm, recompute };
}
