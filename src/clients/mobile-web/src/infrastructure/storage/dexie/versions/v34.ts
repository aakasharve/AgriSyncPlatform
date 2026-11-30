// spec: farmer-experiments-fis-2026-11-30 (Task P1) - Dexie schema v34: the stores of शेतीतील प्रयोग with प्रयोग साथी (FIS).
//
// Adds NINE stores:
//   - SEVEN server-cache stores (P10), replaced WHOLE on a pull that carries `experiments` (asked with `experiments=1`): `experiments`,
//     `experimentVersions`, `experimentAnswers`, `experimentObservations`, `experimentReadings`, `experimentReviews`, `experimentLogLinks`.
//     A change made on this phone and not yet answered is NOT a row here - it stays in `mutationQueue`, and `getLocalExperiments` lays it over these rows.
//   - TWO phone-owned stores: `fisPendingAi` (an idea, draft or observation waiting for Sathi; holds its `readingId` once minted, so a restart reuses
//     it) and `fisDrafts` (a creation deck in progress: idea, match decision, questions, answers, and the `versionId` minted once for confirm).
// No `.upgrade()` callback: nothing existing is touched.
//
// Every v33 store is RE-LISTED VERBATIM (the whole `.stores({...})` list of v33.ts) - a partial store list on a new version causes silent data loss on
// devices that have never seen the omitted stores (the Dexie audit pattern; see v24's header). `pendingInterpretations` is DELIBERATELY absent for the
// same reason as in v24 to v33.
//
// One-way for APK users (an older build opening a v34 database throws), so this bump ships WITH the feature that needs it and nothing else rides along
// (v24.ts rule).
//
// @module infrastructure/storage/dexie/versions/v34

import type Dexie from 'dexie';

export function applyV34(db: Dexie): void {
    db.version(34)
        .stores({
            logs: 'id, date, verificationStatus, createdByOperatorId, isDeleted, [date+isDeleted], [createdByOperatorId+isDeleted]',
            outbox: '++id, idempotencyKey, status, action, [status+createdAt]',
            mutationQueue: '++id, &[deviceId+clientRequestId], status, mutationType, createdAt, [status+createdAt]',
            attachments: 'id, farmId, linkedEntityId, linkedEntityType, localPath, status, [linkedEntityId+linkedEntityType], [farmId+status]',
            uploadQueue: '++autoId, attachmentId, status, retryCount, lastAttemptAt, nextAttemptAt, [status+nextAttemptAt]',
            pendingAiJobs: '++id, operationType, status, createdAt, [status+createdAt]',
            voiceClips: 'id, farmId, plotId, cropCycleId, recordedAtUtc, status, retentionPolicy, expiresAtUtc, wrappedDekId, consentTokenKid, s3RetainedKey, [farmId+recordedAtUtc]',
            aiCorrectionEvents: 'id, extractionId, timestamp, correctionType, bucketId, fieldPath',
            auditEvents: 'id, resourceId, action, timestamp, [resourceId+timestamp]',
            syncCursors: 'tableName',
            appMeta: 'key',
            referenceData: 'key, versionHash, updatedAt',
            dayLedgers: 'id, farmId, dateKey, [farmId+dateKey]',
            plannedTasks: 'id, cropCycleId, plannedDate, [cropCycleId+plannedDate]',
            farms: 'id, ownerAccountId, [ownerAccountId+id], syncStatus, serverUpdatedAt, modifiedAtUtc',
            plots: 'id, farmId, ownerAccountId, [ownerAccountId+farmId], syncStatus, serverUpdatedAt, modifiedAtUtc',
            farmBoundaries: 'id, farmId, ownerAccountId, [ownerAccountId+farmId], syncStatus, serverUpdatedAt',
            plotAreas: 'id, plotId, farmId, ownerAccountId, [ownerAccountId+farmId], syncStatus, serverUpdatedAt',
            cropCycles: 'id, farmId, plotId, modifiedAtUtc',
            costEntries: 'id, farmId, modifiedAtUtc',
            financeCorrections: 'id, costEntryId, modifiedAtUtc',
            attentionCards: 'cardId, farmId, rank, computedAtUtc',
            testProtocols: 'id, cropType, kind',
            testInstances: 'id, cropCycleId, farmId, plannedDueDate, status, modifiedAtUtc',
            testRecommendations: 'id, testInstanceId',
            complianceSignals: 'id, farmId, plotId, severity, lastSeenAtUtc, [farmId+isOpen]',
            jobCards: 'id, farmId, assignedWorkerUserId, status, modifiedAtUtc, [farmId+status]',
            workerProfiles: 'workerUserId, scopedFarmId',
            crops: 'id, updatedAtMs',
            farmerProfile: 'id, updatedAtMs',
            uiPrefs: 'key',
            analyticsOutbox: '++id, createdAtUtc, attempts',
            // Labour V2 R1 Task 3.5c — server-acknowledged attendance marks,
            // carried down by /sync/pull. Grain matches ux_attendance_marks_
            // farm_operator_day. Queue rows in `mutationQueue` are the UNSYNCED
            // half; getLocalAttendanceMarks merges the two with `source` so no
            // reader can render intent as saved (P10).
            attendanceMarks: 'id, farmId, workDate, [farmId+workDate]',
            // spec: lane IT1c Task 4 - the offline copy of the server's published input library (one row, id 'current').
            // A global reference copy: it holds no farm data and is the same for every person on the device.
            inputLibrary: 'id',
            // spec: lane L8b-2 - the plot's chosen schedule (server rows + this phone's unanswered choices).
            scheduleSubscriptions: 'id, farmId, plotId, cropCycleId, state',
            // spec: lane L8c-1 - the farm's tasks and reminders (server rows only; this phone's unanswered changes are in the queue).
            // spec: schedule mechanism slice 5 - v32 adds the `ownItemId` index: the plans made from an own work (one open occurrence at a time) are found by it.
            plannedWork: 'id, farmId, status, assigneeUserId, modifiedAtUtc, ownItemId',
            // spec: lane SCH-ID-P - the pictures of schedule makers (a person's photo, a schedule's picture, an institution's logo), keyed by the
            // server's picture id; the Blob is the image, `sha256` the hash the server named for it.
            schedulePictures: 'pictureId, kind, fetchedAt',
            // spec: schedule mechanism slice 3 - a plot-season's OWN schedule while it is built: the works as the server holds them (keyed by the server's id, a
            // UUIDv5 of crop season + task key) and every save / removal of them. Server rows only; this phone's unanswered changes are in the queue.
            ownScheduleItems: 'id, farmId, plotId, cropCycleId, [cropCycleId+taskKey], state',
            ownScheduleItemRevisions: 'id, itemId, farmId, cropCycleId, atUtc',
            // spec: schedule mechanism slice 8 - the day-card detail of a schedule version (server cache, disposable).
            scheduleDayCards: 'templateId, fetchedAtUtc',
            // spec: repair D-9 - the farm's setup as the server holds it (server cache; this phone's unanswered changes are in the queue).
            farmWaterSources: 'id, farmId',
            farmMachines: 'id, farmId',
            farmPowerTimes: 'farmId',
            plotWater: 'plotId, farmId',
            // spec: farmer-experiments-fis-2026-11-30 - the experiments as the server holds them (server cache, replaced whole on a pull carrying `experiments`).
            experiments: 'id, farmId, plotId, status',
            experimentVersions: 'id, experimentId, [experimentId+versionNo]',
            experimentAnswers: 'id, experimentId',
            experimentObservations: 'id, experimentId, [experimentId+dayNumber], source',
            experimentReadings: 'observationId, experimentId',
            experimentReviews: 'id, observationId, experimentId',
            experimentLogLinks: 'id, experimentId, dailyLogId',
            // Phone-owned: work waiting for Sathi (idea | draft | observation; holds readingId once minted) and the creation deck in progress.
            fisPendingAi: '++id, kind, experimentId, status, createdAt',
            fisDrafts: 'experimentId, updatedAt',
        });
}
