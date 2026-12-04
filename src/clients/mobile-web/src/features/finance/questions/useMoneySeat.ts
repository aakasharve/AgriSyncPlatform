/**
 * spec: plr-d10 lane G-MONEY (founder D-22, D-39) - what this seat may do with the money questions on the open farm,
 * from the same answers every money door reads. No farm, or a seat that may not see its money: nothing at all.
 * Confirming a split or "same purchase" changes recorded money (the server's review-money right).
 */
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { mayChangeRecordedMoney } from '../../../core/session/farmPermissions';
import { seeMoneyDoor, useStoredAccessScopes } from '../../../core/session/storedFarmScope';
import { mayShowFarmMoney } from '../../labour/homeAttendanceDoor';

export interface MoneySeat {
    maySee: boolean;
    mayConfirm: boolean;
    farmId: string | null;
    userId: string | null;
    ownName: string | null;
}

export function useMoneySeat(): MoneySeat {
    const context = useOptionalFarmContext();
    const stored = useStoredAccessScopes();
    const farmId = context?.currentFarmId ?? null;
    const farm = context?.currentFarm ?? null;
    const maySee = !!farmId && !!farm && mayShowFarmMoney(farm.role, seeMoneyDoor(stored, farmId, farm));
    return {
        maySee,
        mayConfirm: maySee && mayChangeRecordedMoney(farm),
        farmId,
        userId: context?.meContext?.me?.userId ?? null,
        ownName: context?.meContext?.me?.displayName ?? null,
    };
}
