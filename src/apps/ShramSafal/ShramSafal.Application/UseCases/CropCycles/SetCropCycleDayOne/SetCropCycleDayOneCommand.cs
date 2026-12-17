namespace ShramSafal.Application.UseCases.CropCycles.SetCropCycleDayOne;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, founder picture r16-prep) - "लागवड झाली? दिवस १ निवडा": the crop's day 1,
/// told after the plot was added during land preparation (sync <c>cropcycle.day_one.set</c>).
/// </summary>
public sealed record SetCropCycleDayOneCommand(
    Guid FarmId,
    Guid PlotId,
    Guid CropCycleId,
    DateOnly DayOneOn,
    Guid ActorUserId,
    string? ClientCommandId = null,
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown");
