using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Auth;

/// <summary>
/// spec R-11 (d) — see <see cref="IAiStreamEntitlementCheck"/>. Reuses the reviewed farm-scope
/// technique (<see cref="ICallerFarmTenantScope.EstablishForCallerAsync"/>) and the one entitlement
/// translation (<see cref="EntitlementGate"/>); it sets no GUC of its own.
/// </summary>
internal sealed class AiStreamEntitlementCheck(
    ShramSafalDbContext db,
    ICallerFarmTenantScope callerScope,
    IEntitlementPolicy policy,
    IOpenAiNoticeGate noticeGate,
    ILogger<AiStreamEntitlementCheck>? logger = null) : IAiStreamEntitlementCheck
{
    /// <summary>R17 review item 8: a voice route for a person with no privacy notice on record.</summary>
    internal static readonly Error NoNoticeRefusal = Error.Forbidden(
        "ShramSafal.Forbidden",
        "Nothing was sent to any AI service: this account has not accepted the privacy notice. Accept it on the phone and try again.");

    public Task<Error?> CheckAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
        CheckCoreAsync(farmId, userId, requireNotice: false, appVersion: null, ct);

    public Task<Error?> CheckVoiceAsync(Guid farmId, Guid userId, string? appVersion, CancellationToken ct = default) =>
        CheckCoreAsync(farmId, userId, requireNotice: true, appVersion, ct);

    private async Task<Error?> CheckCoreAsync(Guid farmId, Guid userId, bool requireNotice, string? appVersion, CancellationToken ct)
    {
        if (farmId == Guid.Empty || userId == Guid.Empty)
        {
            return Error.Validation("ShramSafal.InvalidCommand", "farm_id is required.");
        }

        // A route inside the request transaction (or a non-relational test provider) needs no
        // transaction of its own; the skip-listed live-caption route does, because the farm scope
        // is transaction-local.
        var ownTransaction = db.Database.IsRelational() && db.Database.CurrentTransaction is null
            ? await db.Database.BeginTransactionAsync(ct)
            : null;
        try
        {
            var scope = await callerScope.EstablishForCallerAsync(farmId, userId, ct);
            if (!scope.IsSuccess)
            {
                return scope.Error;
            }

            var refusal = await EntitlementGate.CheckErrorAsync(
                policy, new UserId(userId), new FarmId(farmId), PaidFeature.AiParse, ct);
            if (refusal is not null || !requireNotice)
            {
                return refusal;
            }

            // Inside the farm scope just established, which also set agrisync.user_id: the ledger's self-only policy shows
            // him his own acceptance rows (the same read the orchestrator's OpenAI check makes inside /ai/voice-parse).
            if (await noticeGate.AllowsAnyAiAsync(userId, ct))
            {
                return null;
            }

            // R18 S3.1 (P11): a Play 1.0.17 phone cannot show the notice to a person already signed in; it is served as before.
            if (LegacyApp.IsLegacy(appVersion))
            {
                logger?.LogInformation("[ai-consent] legacy app {Version}: no notice on record, served as before", LegacyApp.LogLabel(appVersion));
                return null;
            }

            return NoNoticeRefusal;
        }
        finally
        {
            if (ownTransaction is not null)
            {
                // Read-only question: nothing to keep. Rolling back also drops the farm GUCs, so
                // the rest of the request runs exactly as before (admin-elevated, global config only).
                await ownTransaction.RollbackAsync(CancellationToken.None);
                await ownTransaction.DisposeAsync();
            }
        }
    }
}
