// Experiment (प्रयोग) shapes of the sync pull. Re-exported from `dtos.ts`, which every importer keeps using.

/** spec: farmer-experiments-fis-2026-11-30 (Task S5 interface) - one experiment as the pull sends it. Answers and the closing words are null when this reader may not read them. */
export interface ExperimentSyncDto {
    id: string;
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    status: string;
    ideaText: string;
    ideaMode: string;
    startKind: string;
    startDate: string | null;
    remindersOn: boolean;
    createdByUserId: string | null;
    createdAtUtc: string;
    close: { kind: string; outcome: string | null; byUserId: string | null; atUtc: string; conclusion: string | null } | null;
    versions: Array<{
        id: string; versionNo: number; protocol: unknown; changeNote: string | null; byUserId: string | null; atUtc: string;
        promptVersion: string | null; promptHash: string | null; model: string | null;
    }>;
    answers: Array<{ id: string; question?: unknown; answer: unknown; questionSource?: string | null; byUserId?: string | null; answeredAtUtc: string }> | null;
    observations: Array<{
        id: string; source: string; dailyLogId: string | null; planItemId?: string | null; dayNumber?: number; byUserId: string | null;
        recordedAtUtc: string; said: string; saidMode: string; outcome: string | null; reading: unknown | null; reviewedAtRecord: boolean;
        latestReview: { decision: string; outcome: string | null; byUserId: string | null; atUtc: string } | null;
    }>;
    logLinks: Array<{ id: string; dailyLogId: string; observationId?: string | null }>;
}

export interface ExperimentStartDto {
    farmId: string;
    mayStart: boolean;
    /** spec: r18-build-plan-2026-12-31 (F1) - निरीक्षण नोंदवणे on this farm. Absent = an older server. */
    mayRecord?: boolean | null;
    /** spec: r18-build-plan-2026-12-31 (F1) - प्रयोग बघणे on this farm. Absent = an older server. */
    maySee?: boolean | null;
}
