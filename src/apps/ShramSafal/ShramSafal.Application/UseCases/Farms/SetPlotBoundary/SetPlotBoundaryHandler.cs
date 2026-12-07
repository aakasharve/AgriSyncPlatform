// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1; doctrine P3, P4)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Application.UseCases.Farms.SetPlotBoundary;

/// <summary>
/// Saves a plot's measured edge: the server measures the area and centre itself, archives the plot's active row and writes
/// the next version. The plot's declared area changes ONLY when the person asked for it, and that change has its own audit
/// row with the old and new figure. The audit rows carry no positions.
///
/// <para>
/// Order of refusals: <see cref="ShramSafalErrors.InvalidCommand"/> (an empty id or an unknown source), the ring's own fault
/// (a <c>PlotBoundary*</c> error), <see cref="ShramSafalErrors.FarmNotFound"/>, <see cref="ShramSafalErrors.Forbidden"/>
/// (no edit-farm-setup authority on THIS farm - what adding a plot asks), <see cref="ShramSafalErrors.PlotNotFound"/>
/// (no such plot, or it is on another farm - the two answer alike).
/// </para>
/// </summary>
public sealed class SetPlotBoundaryHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock)
    : IHandler<SetPlotBoundaryCommand, PlotBoundaryDto>
{
    public async Task<Result<PlotBoundaryDto>> HandleAsync(SetPlotBoundaryCommand command, CancellationToken ct = default)
    {
        if (command.FarmId == Guid.Empty
            || command.PlotId == Guid.Empty
            || command.ActorUserId == Guid.Empty
            || !PlotBoundarySourceNames.TryParse(command.Source, out var source))
        {
            return Result.Failure<PlotBoundaryDto>(ShramSafalErrors.InvalidCommand);
        }

        var fault = PlotBoundaryGeometry.Measure(command.Boundary, out var measurement);
        if (measurement is null)
        {
            return Result.Failure<PlotBoundaryDto>(fault switch
            {
                PlotBoundaryFault.PointCount => ShramSafalErrors.PlotBoundaryPoints,
                PlotBoundaryFault.Position => ShramSafalErrors.PlotBoundaryPosition,
                PlotBoundaryFault.SelfCrossing => ShramSafalErrors.PlotBoundaryCrosses,
                _ => ShramSafalErrors.PlotBoundaryArea
            });
        }

        var farm = await repository.GetFarmByIdAsync(command.FarmId, ct);
        if (farm is null)
        {
            return Result.Failure<PlotBoundaryDto>(ShramSafalErrors.FarmNotFound);
        }

        // The same gate add-plot uses (edit farm setup, from THIS farm's seat; a label grants nothing). The role is read for
        // the audit rows only.
        var actorRole = await repository.GetUserRoleForFarmAsync(command.FarmId, command.ActorUserId, ct);
        if (actorRole is null
            || !await FarmAuthorityGate.HoldsAsync(
                repository, command.FarmId, command.ActorUserId, FarmAuthority.EditFarmSetup, clock.UtcNow, ct))
        {
            return Result.Failure<PlotBoundaryDto>(ShramSafalErrors.Forbidden);
        }

        if (farm.OwnerAccountId.IsEmpty)
        {
            return Result.Failure<PlotBoundaryDto>(ShramSafalErrors.InvalidCommand);
        }

        var plot = await repository.GetPlotByIdAsync(command.PlotId, ct);
        if (plot is null || (Guid)plot.FarmId != command.FarmId)
        {
            return Result.Failure<PlotBoundaryDto>(ShramSafalErrors.PlotNotFound);
        }

        var nowUtc = clock.UtcNow;
        var previous = await repository.GetActivePlotBoundaryAsync(plot.Id, ct);
        previous?.Archive(nowUtc);

        var boundary = PlotBoundary.Create(
            idGenerator.New(),
            farm.Id,
            farm.OwnerAccountId,
            plot.Id,
            measurement,
            source,
            (previous?.Version ?? 0) + 1,
            new UserId(command.ActorUserId),
            nowUtc);
        await repository.AddPlotBoundaryAsync(boundary, ct);

        await AuditAsync(
            "BoundaryUpdated",
            new
            {
                plotId = plot.Id,
                farmId = command.FarmId,
                boundaryId = boundary.Id,
                boundary.Version,
                source = command.Source,
                corners = measurement.Ring.Count,
                boundary.AreaAcres,
                previousBoundaryId = previous?.Id,
                previousAreaAcres = previous?.AreaAcres
            });

        if (command.UseAsPlotArea)
        {
            var oldArea = plot.AreaInAcres;
            if (plot.SetMeasuredArea(Math.Round(boundary.AreaAcres, 2, MidpointRounding.AwayFromZero), nowUtc))
            {
                await AuditAsync(
                    "AreaSetFromBoundary",
                    new
                    {
                        plotId = plot.Id,
                        farmId = command.FarmId,
                        plotName = plot.Name,
                        oldAreaInAcres = oldArea,
                        newAreaInAcres = plot.AreaInAcres,
                        boundaryId = boundary.Id
                    });
            }
        }

        await repository.SaveChangesAsync(ct);

        return Result.Success(PlotBoundaryDto.From(boundary));

        Task AuditAsync(string action, object payload) => repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "Plot",
                entityId: plot.Id,
                action: action,
                actorUserId: command.ActorUserId,
                actorRole: actorRole.Value.ToString(),
                payload: payload,
                farmId: command.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);
    }
}
