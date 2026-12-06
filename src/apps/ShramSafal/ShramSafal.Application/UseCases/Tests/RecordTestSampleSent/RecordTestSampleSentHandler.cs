using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.UseCases.Tests.RecordTestSampleSent;

/// <summary>
/// spec: plr-d10 (test app register G21; founder D-20) - handler for <see cref="RecordTestSampleSentCommand"/>.
/// The same permission as "sample taken": the lab-records authority of the caller's seat on THIS test's farm (the
/// primary account holder always; no lab-operator role is needed), and, for a chosen-plots seat, only his plots.
/// Emits an audit row with action <c>test.sample_sent</c>.
/// </summary>
public sealed class RecordTestSampleSentHandler(
    ITestInstanceRepository testInstanceRepository,
    ITestProtocolRepository testProtocolRepository,
    IShramSafalRepository repository,
    IClock clock)
{
    public async Task<Result<TestInstanceDto>> HandleAsync(
        RecordTestSampleSentCommand command,
        CancellationToken ct = default)
    {
        if (command is null ||
            command.TestInstanceId == Guid.Empty ||
            command.CallerUserId.IsEmpty)
        {
            return Result.Failure<TestInstanceDto>(ShramSafalErrors.InvalidCommand);
        }

        var instance = await testInstanceRepository.GetByIdAsync(command.TestInstanceId, ct);
        if (instance is null)
        {
            return Result.Failure<TestInstanceDto>(ShramSafalErrors.TestInstanceNotFound);
        }

        if (!await FarmAuthorityGate.HoldsAsync(
                repository, instance.FarmId.Value, command.CallerUserId.Value, FarmAuthority.LabRecords,
                clock.UtcNow, ct))
        {
            return Result.Failure<TestInstanceDto>(ShramSafalErrors.TestRoleNotAllowed);
        }

        if (await PlotScopeGate.RefuseAsync(
                repository, instance.FarmId.Value, instance.PlotId, command.CallerUserId.Value, clock.UtcNow, ct) is { } outsidePlots)
        {
            return Result.Failure<TestInstanceDto>(outsidePlots);
        }

        try
        {
            instance.MarkSampleSent(command.CallerUserId, clock.UtcNow);
        }
        catch (InvalidOperationException)
        {
            return Result.Failure<TestInstanceDto>(ShramSafalErrors.TestInvalidState);
        }

        await testInstanceRepository.SaveChangesAsync(ct);

        var audit = AuditEventFactory.Create(
            entityType: "TestInstance",
            entityId: instance.Id,
            action: "test.sample_sent",
            actorUserId: command.CallerUserId.Value,
            actorRole: command.CallerRole.ToString().ToLowerInvariant(),
            payload: new
            {
                testInstanceId = instance.Id,
                cropCycleId = instance.CropCycleId,
                plotId = instance.PlotId,
                stageName = instance.StageName,
                sentAtUtc = instance.SentAtUtc
            },
            farmId: instance.FarmId.Value,
            clientCommandId: null,
            appVersion: command.ClientAppVersion,
            deviceId: command.AuditDeviceId,
            ipHash: command.AuditIpHash,
            sourceAiJobId: null);

        await repository.AddAuditEventAsync(audit, ct);
        await repository.SaveChangesAsync(ct);

        var protocol = await testProtocolRepository.GetByIdAsync(instance.TestProtocolId, ct);
        return Result.Success(TestInstanceDto.FromDomain(instance, protocol?.Name));
    }
}
