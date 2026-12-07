// spec: farmer-experiments-fis-2026-11-30 (D-208) - may this seat start an experiment on this farm: what the server last told this
// phone (`appMeta['fis.mayStart.<farmId>']`), else the owner tiers. Read by the experiments place and by the Home's section.
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { fisMayStartKey } from '../../sync/pull/reconcilers/experimentsReconciler';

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
