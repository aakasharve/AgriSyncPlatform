// spec: farmer-experiments-fis-2026-11-30 (D-208) - may this seat start an experiment on this farm: what the server last told this
// phone (`appMeta['fis.mayStart.<farmId>']`), else the owner tiers. Read by the experiments place and by the Home's section.
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { fisMayRecordKey, fisMaySeeKey, fisMayStartKey } from '../../sync/pull/reconcilers/experimentsReconciler';

const OWNER_TIERS = new Set(['PrimaryOwner', 'SecondaryOwner']);

export async function readMayStart(farmId: string, farmRole: string | null | undefined): Promise<boolean> {
    try {
        const entry = await getDatabase().appMeta.get(fisMayStartKey(farmId));
        if (entry && typeof entry.value === 'boolean') return entry.value;
    } catch {
        // falls to the role below
    }
    return OWNER_TIERS.has(farmRole ?? '');
}

async function readFlag(key: string): Promise<boolean | null> {
    try {
        const entry = await getDatabase().appMeta.get(key);
        return entry && typeof entry.value === 'boolean' ? entry.value : null;
    } catch {
        return null;
    }
}

/** spec: r18-build-plan-2026-12-31 (F1) - may this seat see the farm's प्रयोग at all (प्रयोग बघणे); null = the server has not said (an older server). */
export async function readMaySee(farmId: string): Promise<boolean | null> {
    return readFlag(fisMaySeeKey(farmId));
}

/** spec: r18-build-plan-2026-12-31 (F1) - the record rule exactly as the server said it; null = an older server (it never said). */
export async function readMayRecordSaid(farmId: string): Promise<boolean | null> {
    return readFlag(fisMayRecordKey(farmId));
}
