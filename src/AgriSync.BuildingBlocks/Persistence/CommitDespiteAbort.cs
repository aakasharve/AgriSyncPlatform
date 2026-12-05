// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; CTO ruling 5 Dec, R007)
namespace AgriSync.BuildingBlocks.Persistence;

/// <summary>
/// Scoped to one request. Required by work that runs after the request's change is made and must not be able to undo it: once
/// required, <see cref="TenantTransactionMiddleware"/> commits the request's transactions even though its caller has gone away. A
/// failure still rolls back, as always.
/// </summary>
public sealed class CommitDespiteAbort
{
    public bool IsRequired { get; private set; }

    public void Require() => IsRequired = true;
}
