namespace ShramSafal.Application.UseCases.Finance.CorrectCostEntry;

public sealed record CorrectCostEntryCommand(
    Guid CostEntryId,
    decimal CorrectedAmount,
    string CurrencyCode,
    string Reason,
    Guid CorrectedByUserId,
    Guid? FinanceCorrectionId = null,
    string? ActorRole = null,
    string? ClientCommandId = null,
    // DATA_PRINCIPLE_SPINE sub-phase 04.3b — forensic provenance fields
    // sourced from the AuditContextMiddleware (HttpContext.AuditClaims())
    // and the X-App-Version header at the endpoint. Default sentinels
    // keep direct-construction unit tests green.
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown",
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (D-18 / G2) — "the same purchase": the OTHER money entry this one
    // repeats. Only with it is CorrectedAmount 0 accepted (and nothing but 0): this entry stops counting, that one counts on.
    Guid? DuplicateOfCostEntryId = null);
