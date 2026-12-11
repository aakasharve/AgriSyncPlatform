using ShramSafal.Api.Endpoints;

namespace ShramSafal.Api;

public static class ModuleEndpoints
{
    public static IEndpointRouteBuilder MapShramSafalApi(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints
            .MapGroup("/shramsafal")
            .WithTags("ShramSafal")
            .RequireAuthorization();

        group.MapGet("/health", () => Results.Ok(new
        {
            module = "ShramSafal",
            status = "ok"
        }))
        .WithName("GetShramSafalModuleHealth")
        .AllowAnonymous();

        group.MapFarmEndpoints();
        group.MapMembershipEndpoints();
        // spec: plr-d10 lane MU-2 — the personal invitation (owner: make / list / withdraw / one-tap approve; invitee: mine,
        // find by code, accept, decline).
        group.MapPersonalInvitationEndpoints();
        group.MapLogsEndpoints();
        group.MapFinanceEndpoints();
        // Task 1.3 (spec: 2026-07-13-labour-attendance-approval-design) —
        // GET /shramsafal/farms/{farmId}/labour read-model.
        group.MapLabourEndpoints();
        // spec: plr-d10 lane WID (founder D-54) — the narrow worker-identity routes (card, link, phone, merge, erasure).
        group.MapWorkerIdentityEndpoints();
        group.MapAiEndpoints();
        group.MapAiStreamingEndpoints();
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 2.3 — SSE endpoint
        // that streams partial + final Sarvam transcripts. Lives next to
        // MapAiStreamingEndpoints (parse-voice-stream) so it inherits the
        // same /shramsafal/ai/* prefix + auth + rate-limit posture.
        group.MapAiTranscribeStreamEndpoints();
        // spec: farmer-experiments-fis-2026-11-30 (Task A3) - प्रयोग साथी: /fis/questions (with the match), /fis/draft, /fis/observation.
        group.MapFisEndpoints();
        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (voice live words, 28 Nov 2026) - the words shown while he speaks (display only).
        group.MapAiLiveWordsEndpoints();
        // Voice Diary ship (voice-diary-e2e-2026-05-17 §B.13) — three
        // routes under /shramsafal/voice-diary/* for persist + read.
        group.MapVoiceDiaryEndpoints();
        group.MapAttachmentEndpoints();
        // spec: plr-d10 lane SCH-ID-S (founder D-146) - the picture of who made a schedule.
        group.MapPictureEndpoints();
        group.MapPlanningEndpoints();
        group.MapPlannedActivityEndpoints();
        group.MapScheduleTemplateEndpoints();
        // spec: plr-d10 schedule slice 12b - the schedule owner's voice (staff send and list, a follower fetches a clip).
        group.MapScheduleOwnerVoiceEndpoints();
        group.MapScheduleEndpoints();
        // spec: plr-d10 lane L8c-1 (founder D-24c) - the REST reads of planned work and reminders.
        group.MapPlannedWorkEndpoints();
        group.MapReportEndpoints();
        group.MapAdminEndpoints();
        // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A5) - People and access, History, the weekly trust report (founder only).
        group.MapControlRoomEndpoints();
        // spec: trusted-control-room-2026-11-20 (pilot measurement plan v2, T3) - the team's research events (tick visits.mine).
        group.MapPilotEndpoints();
        group.MapAttentionEndpoints();
        // DFES companion (dfes-companion-2026-07-11) — read-only farmer
        // engagement projection (streak / points / rich-day unlock bar).
        group.MapDfesEndpoints();
        // DFES Phase 5 — D8 question-engine telemetry (record + cooldown feed).
        group.MapDfesQuestionEndpoints();
        group.MapReferenceDataEndpoints();
        group.MapAuditEndpoints();
        group.MapExportEndpoints();
        // spec: facts-card-input-truth-2026-11-19 (lane FACTS, slice C) - the season ledger of a farm's inputs (JSON, CSV, rebuild).
        group.MapInputUseEndpoints();
        group.MapTestEndpoints();
        group.MapComplianceEndpoints();
        group.MapJobCardEndpoints();
        group.MapWorkerProfileEndpoints();
        group.MapCorrectionsEndpoints();
        // DATA_PRINCIPLE_SPINE 05.2 — KMS-backed per-tenant DEK endpoints.
        // Mounts under /shramsafal/security/* (same convention sub-phase 05.1
        // used) rather than the plan body's bare /api/security/* so the
        // tenant-context middleware stack covers both routes.
        group.MapSecurityEndpoints();
        // DATA_PRINCIPLE_SPINE 06.2 — consent state surface.
        // Mounts under /shramsafal/consent/* (same convention as security).
        group.MapConsentEndpoints();
        // spec: dfes-companion-2026-07-11 (wave-4.2) — first-open Terms + DPDP gate.
        // Mounts /shramsafal/consent-gate/accept. ANONYMOUS by necessity: consent has to
        // precede the account, so this one route opts out of the group's
        // RequireAuthorization. It is also on TenantTransactionMiddleware's skip list.
        group.MapConsentGateEndpoints();
        // DATA_PRINCIPLE_SPINE 08.2 / 08.3 — DPDP §11 / §12 self-serve
        // data rights (export + erasure). Mounts under /shramsafal/me/*.
        group.MapDataRightsEndpoints();
        // DATA_PRINCIPLE_SPINE 08.5 — DPDP §8(6) admin breach-report
        // endpoint (scaffolding only — see BreachEndpoints + OQ-5
        // verdict). Mounts under /shramsafal/admin/breach/*.
        group.MapBreachEndpoints();
        // DATA_PRINCIPLE_SPINE Phase 10 sub-phase 10.4 — admin PII
        // review queue. Mounts under /shramsafal/admin/pii-review/*
        // and is gated by the "pii_reviewer" policy (allow-list from
        // PiiOptions).
        group.MapPiiReviewEndpoints();
        endpoints.MapSyncEndpoints();

        return endpoints;
    }
}
