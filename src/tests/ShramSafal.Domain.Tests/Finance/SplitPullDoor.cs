// spec: D-39 / D-205 - the split tests' farm behind the REAL pull handler and the real record doors
using System.Reflection;
using AgriSync.BuildingBlocks.Persistence;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Compliance.EvaluateCompliance;
using ShramSafal.Application.UseCases.Planning.GetAttentionBoard;
using ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// The production <see cref="PullSyncChangesHandler"/> over a <see cref="SplitDoorWorld"/>: every filter it applies between the store and
/// the phone is the real one. Reads the split tests do not seed answer empty (<see cref="QuietPort{T}"/>), as an empty farm would.
/// </summary>
internal static class SplitPullDoor
{
    public static async Task<SyncPullResponseDto> Pull(SplitDoorWorld w, Guid reader, DateTime? since = null)
    {
        w.Clock.Tick();
        var repo = Quiet.Over<IShramSafalRepository>(w.Repo);
        var signals = Quiet.Of<IComplianceSignalRepository>();
        var tests = Quiet.Of<ITestInstanceRepository>();
        var ownWork = Quiet.Of<IOwnScheduleStore>();
        var templates = new GetScheduleTemplatesHandler(repo);
        var tenant = new TenantContext();
        tenant.SetUserScoped(reader);
        var handler = new PullSyncChangesHandler(
            repo,
            w.Clock,
            templates,
            new ScheduleRequirement(repo, Quiet.Of<ISubscriptionReader>(), templates, w.Clock, ownWork, Options.Create(new PilotOptions())),
            new GetAttentionBoardHandler(repo, tests, signals, w.Clock, NullLogger<GetAttentionBoardHandler>.Instance),
            tests,
            Quiet.Of<ITestProtocolRepository>(),
            Quiet.Of<ITestRecommendationRepository>(),
            signals,
            new EvaluateComplianceHandler(repo, signals, tests, w.Clock, NullLogger<EvaluateComplianceHandler>.Instance),
            tenant,
            Quiet.Of<IPictureStore>(),
            new ScheduleMechanismSwitch(repo),
            NullLogger<PullSyncChangesHandler>.Instance,
            ownWork,
            Quiet.Of<IOwnerVoiceStore>(),
            Quiet.Of<IFarmSetupStore>(),
            Quiet.Of<IFarmMateSeatReader>(),
            Quiet.Of<IExperimentStore>());

        var result = await handler.HandleAsync(new PullSyncChangesQuery(since ?? DateTime.UnixEpoch, reader));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        (result.Value!.DegradedComponents ?? []).Should().BeEmpty("a degraded part freezes the cursor and would hide what is asked here");
        return result.Value!;
    }

    /// <summary>The cursor as every phone build sends it back: whole seconds.</summary>
    public static DateTime AsThePhoneKeepsIt(DateTime cursorUtc) =>
        new(cursorUtc.Ticks - (cursorUtc.Ticks % TimeSpan.TicksPerSecond), DateTimeKind.Utc);
}

internal static class Quiet
{
    /// <summary>A port that holds nothing.</summary>
    public static T Of<T>() where T : class => DispatchProxy.Create<T, QuietPort<T>>();

    /// <summary>A port that answers from <paramref name="target"/> where it can, and holds nothing where it cannot.</summary>
    public static T Over<T>(T target) where T : class
    {
        var port = DispatchProxy.Create<T, QuietPort<T>>();
        ((QuietPort<T>)(object)port).Target = target;
        return port;
    }
}

/// <summary>Answers a call from <see cref="Target"/>; a member the target does not stub (or no target at all) answers empty.</summary>
public class QuietPort<T> : DispatchProxy
    where T : class
{
    public T? Target { get; set; }

    protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
    {
        var type = targetMethod!.ReturnType;
        if (Target is not null)
        {
            try
            {
                var answer = targetMethod.Invoke(Target, args);
                if (answer is not Task { IsFaulted: true } faulted || faulted.Exception!.InnerException is not NotSupportedException)
                {
                    return answer;
                }
            }
            catch (TargetInvocationException ex) when (ex.InnerException is NotSupportedException)
            {
                return Nothing(type);
            }
        }

        return Nothing(type);
    }

    private static object? Nothing(Type type)
    {
        if (type == typeof(void))
        {
            return null;
        }

        if (type == typeof(Task))
        {
            return Task.CompletedTask;
        }

        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Task<>))
        {
            var inner = type.GetGenericArguments()[0];
            return typeof(Task).GetMethod(nameof(Task.FromResult))!.MakeGenericMethod(inner).Invoke(null, [Empty(inner)]);
        }

        return Empty(type);
    }

    private static object? Empty(Type type)
    {
        if (type.IsArray)
        {
            return Array.CreateInstance(type.GetElementType()!, 0);
        }

        if (type.IsGenericType)
        {
            var shape = type.GetGenericTypeDefinition();
            var of = type.GetGenericArguments();
            if (shape == typeof(List<>) || shape == typeof(IList<>) || shape == typeof(IReadOnlyList<>) || shape == typeof(IEnumerable<>)
                || shape == typeof(ICollection<>) || shape == typeof(IReadOnlyCollection<>))
            {
                return Activator.CreateInstance(typeof(List<>).MakeGenericType(of));
            }

            if (shape == typeof(Dictionary<,>) || shape == typeof(IDictionary<,>) || shape == typeof(IReadOnlyDictionary<,>))
            {
                return Activator.CreateInstance(typeof(Dictionary<,>).MakeGenericType(of));
            }

            if (shape == typeof(HashSet<>) || shape == typeof(ISet<>) || shape == typeof(IReadOnlySet<>))
            {
                return Activator.CreateInstance(typeof(HashSet<>).MakeGenericType(of));
            }
        }

        return type.IsValueType ? Activator.CreateInstance(type) : null;
    }
}
