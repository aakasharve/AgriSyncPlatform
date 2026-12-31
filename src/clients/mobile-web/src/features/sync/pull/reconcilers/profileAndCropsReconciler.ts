/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sub-plan 04 Task 7 — extracted from SyncPullReconciler.ts.
 *
 * Pre-transaction phase of the sync pull. Builds:
 *   - the merged crops set (with mojibake-normalized names + plot data),
 *   - the reconciled farmer profile (operators + demo defaults),
 *   - the plot lookup table consumed by the logs reconciler.
 *
 * Persists profile + crops via their Dexie repositories (the storage
 * substrate after T-SP04-DEXIE-CUTOVER-SYNC-BRIDGE 2026-05-01). The big
 * cross-table transaction in SyncPullReconciler.ts handles the rest.
 */

import { systemClock } from '../../../../core/domain/services/Clock';
import { DexieCropsRepository } from '../../../../infrastructure/storage/DexieCropsRepository';
import { DexieProfileRepository } from '../../../../infrastructure/storage/DexieProfileRepository';
import { normalizeMojibakeText } from '../../../../shared/utils/textEncoding';
import {
    type FarmerProfile,
    type FarmOperator,
    VerificationStatus,
} from '../../../../types';
import type {
    SyncPullResponse,
    SyncOperatorDto,
} from '../../../../infrastructure/api/AgriSyncClient';
import { capabilitiesForRole, mapOperatorRole } from '../helpers/operatorRole';
import {
    normalizeCropTypeKey,
    readCropTypeReferences,
} from '../helpers/cropIdentity';
import { applyScheduleChoices, ensureCrop, upsertPlot } from '../helpers/plotSchedule';
import { readPlotChoices } from '../../../scheduler/schedulePage/scheduleSubscriptions';
import {
    enrichPurveshDemoCrops,
    fillMissingProfileDetails,
} from '../helpers/purveshDemoEnrichment';

export interface PlotLookupEntry {
    cropId: string;
    cropName: string;
    plotName: string;
}

export interface ProfileAndCropsResult {
    plotLookup: Map<string, PlotLookupEntry>;
    receivedAtUtc: string;
}

type ReferencePayload = SyncPullResponse & {
    cropTypes?: unknown[];
    operators?: SyncOperatorDto[];
};

/** Same crop by name — trimmed, case- and space-insensitive, and safe for Marathi names. */
const sameCropName = (a: string, b: string): boolean => {
    const norm = (s: string) => normalizeMojibakeText(s).trim().toLowerCase().replace(/\s+/g, ' ');
    return norm(a) === norm(b);
};

export async function reconcileProfileAndCrops(
    payload: SyncPullResponse,
): Promise<ProfileAndCropsResult> {
    const referencePayload = payload as ReferencePayload;
    const cropTypes = referencePayload.cropTypes ?? [];
    const operators = referencePayload.operators ?? [];
    const cropTypeDefaults = readCropTypeReferences(cropTypes);

    const cropsRepo = new DexieCropsRepository();
    const profileRepo = new DexieProfileRepository();

    const existingCrops = await cropsRepo.getAll();
    const cropsById = new Map(existingCrops.map(crop => [crop.id, crop]));

    // spec: plr-d10 lane L8b-2 (founder D-32; Review Focus 2) - the schedule each plot has CHOSEN (the server's row, or this
    // phone's own not yet answered). The crop-type default below is only for a plot with no choice: a download, and a full
    // re-pull (`since=0`) above all, never puts the default over a choice.
    const choices = await readPlotChoices();

    const plotsById = new Map(payload.plots.map(plot => [plot.id, plot]));
    for (const cycle of payload.cropCycles) {
        // spec: plr-d10-redesign-real-integration (I9). A crop made on this phone has its
        // own id (`c_<uuid>`), not the `crop_<name>` id this download derives from a name —
        // so a plot made on the phone, coming back from the server, used to land in a SECOND
        // crop of the same name and show twice. The crop that already holds the plot wins
        // when it is the same crop by name; otherwise (the plot changed crop) the name does.
        const holder = [...cropsById.values()].find(c =>
            c.plots.some(p => p.id === cycle.plotId) && sameCropName(c.name, cycle.cropName));
        const crop = holder ?? ensureCrop(cropsById, cycle.cropName);
        // The crop-type default is the crop's own schedule for the plots that have chosen nothing; a plot's choice is applied
        // to the plot below (and, when every plot of the crop follows the same one, to the crop's field again).
        const resolvedTemplateId = cropTypeDefaults.get(normalizeCropTypeKey(cycle.cropName))
            ?? crop.activeScheduleId
            ?? null;
        if (resolvedTemplateId) {
            crop.activeScheduleId = resolvedTemplateId;
        }
        // B007 - what the DOWNLOAD wrote as the crop's own schedule is recorded, so the one-time upload can tell it from a choice.
        const downloadedDefault = cropTypeDefaults.get(normalizeCropTypeKey(cycle.cropName));
        if (downloadedDefault) {
            (crop as unknown as Record<string, unknown>).downloadedDefaultScheduleId = downloadedDefault;
        }

        const plotDto = plotsById.get(cycle.plotId);
        if (!plotDto) {
            continue;
        }

        upsertPlot(crop, plotDto, cycle, choices.get(plotDto.id)?.templateId ?? resolvedTemplateId);
    }

    // The choices are written onto the plots they belong to (day 0 and schedule), for every reader of the crop list.
    applyScheduleChoices([...cropsById.values()], choices);

    const receivedAtUtc = systemClock.nowISO();
    const profileFromRepo = await profileRepo.get();
    const existingProfile: FarmerProfile | null =
        profileFromRepo && Object.keys(profileFromRepo).length > 0
            ? profileFromRepo
            : null;
    const reconciledProfile = buildProfileFromSync(
        operators,
        payload.farms[0]?.ownerUserId,
        existingProfile,
        receivedAtUtc);
    // Derive the demo owner id from the STABLE reconciled profile, not the delta
    // `payload.farms` — on an incremental /sync/pull `farms` only carries changed
    // farms and is often empty, which would pass undefined and wrongly disable the
    // demo enrichment for the real demo user. The reconciled profile carries
    // operators (incl. the primary owner) merged from the last full sync via Dexie.
    const demoOwnerUserId =
        reconciledProfile?.operators?.find(op => op.role === 'PRIMARY_OWNER')?.id
        ?? reconciledProfile?.activeOperatorId
        ?? payload.farms[0]?.ownerUserId;
    const mergedCrops = enrichPurveshDemoCrops([...cropsById.values()], demoOwnerUserId);
    await cropsRepo.save(mergedCrops);
    if (reconciledProfile) {
        await profileRepo.save(reconciledProfile);
    }

    const plotLookup = new Map<string, PlotLookupEntry>();
    for (const crop of mergedCrops) {
        for (const plot of crop.plots) {
            plotLookup.set(plot.id, {
                cropId: crop.id,
                cropName: crop.name,
                plotName: plot.name,
            });
        }
    }

    return { plotLookup, receivedAtUtc };
}

function buildProfileFromSync(
    operators: SyncOperatorDto[],
    ownerUserId: string | undefined,
    existingProfile: FarmerProfile | null,
    receivedAtUtc: string
): FarmerProfile | null {
    if (operators.length === 0 && !existingProfile) {
        return null;
    }
    if (operators.length === 0) {
        // Nothing named by this pull: the stored list stands as it is.
        return existingProfile;
    }

    const mappedOperators: FarmOperator[] = operators.map(operator => {
        const normalizedRole = mapOperatorRole(operator.role);
        const role = ownerUserId && operator.userId === ownerUserId
            ? 'PRIMARY_OWNER'
            : normalizedRole;
        const displayName = normalizeMojibakeText(operator.displayName?.trim() || operator.userId);

        return {
            id: operator.userId,
            name: displayName,
            role,
            capabilities: capabilitiesForRole(role),
            isVerifier: role === 'PRIMARY_OWNER' || role === 'SECONDARY_OWNER',
            isActive: true,
            // 7-day Labour cache (founder 2026-10-12): when this person was downloaded.
            downloadedAtUtc: receivedAtUtc,
        };
    });

    // spec: r18-build-plan-2026-12-31 (Task W1.1, T9) - a pull names only the people ITS rows name
    // (`PullSyncChangesHandler`), so the list is merged by id: a person this pull names replaces the stored one;
    // a stored person it does not name is kept, with his stored `downloadedAtUtc`, so the 7-day labour cache still
    // ages him out. A second pull without Shankar no longer turns his records into "अज्ञात". A worker's phone is
    // still trimmed to himself afterwards (`accessScopeReconciler.keepOnlySelfInProfile`).
    const operatorsById = new Map<string, FarmOperator>();
    (existingProfile?.operators ?? []).forEach(operator => {
        if (operator && typeof operator.id === 'string') {
            operatorsById.set(operator.id, operator);
        }
    });
    mappedOperators.forEach(operator => {
        operatorsById.set(operator.id, operator);
    });

    const finalOperators = [...operatorsById.values()].sort((left, right) => {
        const leftRank = left.role === 'PRIMARY_OWNER' ? 0 : left.role === 'SECONDARY_OWNER' ? 1 : left.role === 'MUKADAM' ? 2 : 3;
        const rightRank = right.role === 'PRIMARY_OWNER' ? 0 : right.role === 'SECONDARY_OWNER' ? 1 : right.role === 'MUKADAM' ? 2 : 3;
        if (leftRank !== rightRank) {
            return leftRank - rightRank;
        }

        return left.name.localeCompare(right.name);
    });

    if (finalOperators.length === 0) {
        return existingProfile;
    }

    const ownerOperator = finalOperators.find(operator => operator.role === 'PRIMARY_OWNER') ?? finalOperators[0];
    const demoDefaults = fillMissingProfileDetails(existingProfile, ownerOperator, receivedAtUtc);
    const existingActiveOperatorId = existingProfile?.activeOperatorId;
    const activeOperatorId = existingActiveOperatorId && finalOperators.some(operator => operator.id === existingActiveOperatorId)
        ? existingActiveOperatorId
        : ownerOperator.id;

    return {
        name: ownerOperator.name,
        village: existingProfile?.village || demoDefaults?.village || '',
        phone: existingProfile?.phone || demoDefaults?.phone || '',
        language: existingProfile?.language || demoDefaults?.language || 'mr',
        verificationStatus: existingProfile?.verificationStatus || demoDefaults?.verificationStatus || VerificationStatus.Unverified,
        landHoldings: existingProfile?.landHoldings || demoDefaults?.landHoldings,
        operators: finalOperators,
        activeOperatorId,
        people: existingProfile?.people || demoDefaults?.people,
        trust: existingProfile?.trust || demoDefaults?.trust,
        location: existingProfile?.location || demoDefaults?.location || {
            lat: 0,
            lon: 0,
            source: 'unknown',
            updatedAt: receivedAtUtc,
        },
        waterResources: existingProfile?.waterResources?.length ? existingProfile.waterResources : demoDefaults?.waterResources || [],
        motors: existingProfile?.motors?.length ? existingProfile.motors : demoDefaults?.motors || [],
        electricityTiming: existingProfile?.electricityTiming || demoDefaults?.electricityTiming,
        machineries: existingProfile?.machineries?.length ? existingProfile.machineries : demoDefaults?.machineries,
        infrastructure: existingProfile?.infrastructure || demoDefaults?.infrastructure || {
            waterManagement: 'Decentralized',
            filtrationType: 'Screen',
        },
    };
}
