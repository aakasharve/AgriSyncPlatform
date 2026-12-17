namespace ShramSafal.Application.UseCases.CropCycles.CreateCropCycle;

public sealed record CreateCropCycleCommand(
    Guid FarmId,
    Guid PlotId,
    string CropName,
    string Stage,
    DateOnly StartDate,
    DateOnly? EndDate,
    Guid ActorUserId,
    Guid? CropCycleId = null,
    // Stage A0 / A3 — ActorRole removed. The server resolves the actor's role on the
    // target farm at write time (GetUserRoleForFarmAsync), so a role travelling on the
    // command is at best redundant and at worst a value a future reader would trust.
    string? ClientCommandId = null,
    // DATA_PRINCIPLE_SPINE sub-phase 04.3b — forensic provenance fields
    // sourced from the endpoint's HttpContext.AuditClaims() + X-App-Version
    // header. Defaults match the worker / unknown path so direct-construction
    // unit tests stay green.
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown",
    // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - land preparation before day 1. When set, StartDate is the
    // preparation day (the season's first day) and DayOneOn, if told, the crop's day 1. Absent = an ordinary season, as before.
    DateOnly? PreparationStartedOn = null,
    DateOnly? DayOneOn = null);
