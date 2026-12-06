using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;

namespace ShramSafal.Application.UseCases.Tests.RecordTestSampleSent;

/// <summary>
/// spec: plr-d10 (test app register G21; founder D-20) - record that the sample of a collected
/// <see cref="ShramSafal.Domain.Tests.TestInstance"/> was sent. No date is taken from the caller: the time kept is
/// when it is recorded.
/// </summary>
public sealed record RecordTestSampleSentCommand(
    Guid TestInstanceId,
    UserId CallerUserId,
    AppRole CallerRole,
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown");
