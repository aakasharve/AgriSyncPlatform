using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;

namespace ShramSafal.Domain.Tests;

/// <summary>
/// A scheduled occurrence of a <see cref="TestProtocol"/> on a specific
/// crop cycle / plot / stage. See CEI §4.5.
/// <para>
/// State machine (who may do each is the caller's seat on the test's farm, checked by the application):
/// <list type="bullet">
/// <item><c>Due</c> or <c>Overdue</c> → <c>Collected</c> via <see cref="MarkCollected"/> (a late sample can still be taken).</item>
/// <item><c>Collected</c>, once: "sample sent" is recorded by <see cref="MarkSampleSent"/> (founder D-20). It is a step
///   inside <c>Collected</c>, not a status of its own: a phone that does not know the step still reads "sample taken",
///   which stays true.</item>
/// <item><c>Collected</c> → <c>Reported</c> via <see cref="RecordResult"/> (requires ≥1 attachment — CEI-I5). The
///   "sample sent" step is not required: a report that arrived without it recorded is still a report.</item>
/// <item><c>Due</c> → <c>Overdue</c> via <see cref="MarkOverdue"/> (background job, no human actor).</item>
/// <item><c>Due</c> or <c>Overdue</c> → <c>Waived</c> via <see cref="Waive"/> (reason required).</item>
/// </list>
/// </para>
/// </summary>
public sealed class TestInstance : Entity<Guid>
{
    // CEI §4.5 — backed by List<Guid> (not HashSet) so EF Core's InMemory
    // provider doesn't try to compose a HashSet<->string converter on top of
    // the native uuid[] mapping. Uniqueness is enforced by the public API
    // via a Contains-before-Add check in RecordResult.
    private readonly List<Guid> _attachmentIds = [];
    private readonly List<TestResult> _results = [];

    // lane 2b (founder D-22 / D-26; MU design §11.1): WHO may record a sample, a result or a waiver
    // is the lab-records authority of the caller's seat on THIS test's farm, resolved by the
    // application layer. The three role lists that lived here read the account's GLOBAL role and
    // refused the farm's own primary owner (D-20); a label grants nothing, so the role parameters
    // below are kept for call-site stability and are no longer read for permission.

    private TestInstance() : base(Guid.Empty) { } // EF Core

    private TestInstance(
        Guid id,
        Guid testProtocolId,
        TestProtocolKind protocolKind,
        Guid cropCycleId,
        FarmId farmId,
        Guid plotId,
        string stageName,
        DateOnly plannedDueDate,
        DateTime createdAtUtc)
        : base(id)
    {
        TestProtocolId = testProtocolId;
        ProtocolKind = protocolKind;
        CropCycleId = cropCycleId;
        FarmId = farmId;
        PlotId = plotId;
        StageName = stageName;
        PlannedDueDate = plannedDueDate;
        CreatedAtUtc = createdAtUtc;
        ModifiedAtUtc = createdAtUtc;
        Status = TestInstanceStatus.Due;
    }

    public Guid TestProtocolId { get; private set; }

    /// <summary>
    /// Snapshot of the protocol's <see cref="TestProtocol.Kind"/> taken at
    /// scheduling time. Used by <c>TestRecommendationRuleBook</c> to match
    /// rules without a separate protocol lookup.
    /// </summary>
    public TestProtocolKind ProtocolKind { get; private set; }

    public Guid CropCycleId { get; private set; }
    public FarmId FarmId { get; private set; }
    public Guid PlotId { get; private set; }
    public string StageName { get; private set; } = string.Empty;
    public DateOnly PlannedDueDate { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    /// <summary>
    /// CEI Phase 2 §4.5 — updated on every state transition
    /// (MarkCollected, RecordResult, MarkOverdue, Waive). Used as the cursor
    /// column for the sync-pull envelope.
    /// </summary>
    public DateTime ModifiedAtUtc { get; private set; }

    public TestInstanceStatus Status { get; private set; } = TestInstanceStatus.Due;

    public UserId? CollectedByUserId { get; private set; }
    public DateTime? CollectedAtUtc { get; private set; }

    /// <summary>
    /// spec: plr-d10 (test app register G21; founder D-20) - who recorded "sample sent", and when he recorded it.
    /// Empty on a test where nobody recorded the step, including every test older than the step and every test that
    /// went from "taken" straight to its report. Never filled from another step's time.
    /// </summary>
    public UserId? SentByUserId { get; private set; }
    public DateTime? SentAtUtc { get; private set; }

    public UserId? ReportedByUserId { get; private set; }
    public DateTime? ReportedAtUtc { get; private set; }
    public string? WaivedReason { get; private set; }
    public UserId? WaivedByUserId { get; private set; }
    public DateTime? WaivedAtUtc { get; private set; }

    public IReadOnlyCollection<Guid> AttachmentIds => _attachmentIds;
    public IReadOnlyCollection<TestResult> Results => _results.AsReadOnly();

    public static TestInstance Schedule(
        Guid id,
        Guid testProtocolId,
        TestProtocolKind protocolKind,
        Guid cropCycleId,
        FarmId farmId,
        Guid plotId,
        string stageName,
        DateOnly plannedDueDate,
        DateTime createdAtUtc)
    {
        if (testProtocolId == Guid.Empty)
        {
            throw new ArgumentException("TestProtocolId is required.", nameof(testProtocolId));
        }
        if (cropCycleId == Guid.Empty)
        {
            throw new ArgumentException("CropCycleId is required.", nameof(cropCycleId));
        }
        if (farmId.IsEmpty)
        {
            throw new ArgumentException("FarmId is required.", nameof(farmId));
        }
        if (plotId == Guid.Empty)
        {
            throw new ArgumentException("PlotId is required.", nameof(plotId));
        }
        if (string.IsNullOrWhiteSpace(stageName))
        {
            throw new ArgumentException("Stage name is required.", nameof(stageName));
        }

        var instance = new TestInstance(
            id,
            testProtocolId,
            protocolKind,
            cropCycleId,
            farmId,
            plotId,
            stageName.Trim(),
            plannedDueDate,
            createdAtUtc);

        instance.Raise(new TestInstanceScheduledEvent(
            Guid.NewGuid(),
            createdAtUtc,
            id,
            testProtocolId,
            cropCycleId,
            farmId,
            plotId,
            instance.StageName,
            plannedDueDate));

        return instance;
    }

    public void MarkCollected(UserId collectorUserId, AppRole callerRole, DateTime occurredAtUtc)
    {
        // spec: plr-d10 (G21; D-20) - the nightly sweep turns a late test Overdue, and the phone offers "sample
        // taken" on it. Refusing here left a late test with no way forward except being waived.
        if (Status != TestInstanceStatus.Due && Status != TestInstanceStatus.Overdue)
        {
            throw new InvalidOperationException(
                $"TestInstance {Id} must be in Due or Overdue to be collected (was {Status}).");
        }

        Status = TestInstanceStatus.Collected;
        CollectedByUserId = collectorUserId;
        CollectedAtUtc = occurredAtUtc;
        ModifiedAtUtc = occurredAtUtc;

        Raise(new TestInstanceCollectedEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id,
            collectorUserId));
    }

    /// <summary>
    /// spec: plr-d10 (G21; founder D-20) - "sample sent". Only after "sample taken" was recorded, only before the
    /// report, and only once: the first who and when are kept. The time is when it is recorded here; no earlier day
    /// is supplied or worked out.
    /// </summary>
    public void MarkSampleSent(UserId senderUserId, DateTime occurredAtUtc)
    {
        if (Status != TestInstanceStatus.Collected)
        {
            throw new InvalidOperationException(
                $"TestInstance {Id} must be Collected before its sample can be marked sent (was {Status}).");
        }

        if (SentAtUtc is not null)
        {
            throw new InvalidOperationException(
                $"TestInstance {Id} already has its sample recorded as sent.");
        }

        SentByUserId = senderUserId;
        SentAtUtc = occurredAtUtc;
        ModifiedAtUtc = occurredAtUtc;

        Raise(new TestInstanceSampleSentEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id,
            senderUserId));
    }

    public void RecordResult(
        UserId reporterUserId,
        AppRole callerRole,
        IReadOnlyCollection<TestResult> results,
        IReadOnlyCollection<Guid> attachmentIds,
        DateTime occurredAtUtc)
    {
        if (Status != TestInstanceStatus.Collected)
        {
            throw new InvalidOperationException(
                $"TestInstance {Id} must be Collected before results can be recorded (was {Status}).");
        }

        if (results is null || results.Count == 0)
        {
            throw new ArgumentException(
                "At least one test result is required.", nameof(results));
        }

        // CEI-I5: a reported test MUST carry ≥1 finalised attachment (e.g. the lab report PDF).
        if (attachmentIds is null || attachmentIds.Count == 0)
        {
            throw new InvalidOperationException(
                "CEI-I5: recording a test result requires at least one finalised attachment.");
        }

        foreach (var attId in attachmentIds)
        {
            if (attId == Guid.Empty)
            {
                throw new ArgumentException(
                    "Attachment IDs must be non-empty.", nameof(attachmentIds));
            }

            if (!_attachmentIds.Contains(attId))
            {
                _attachmentIds.Add(attId);
            }
        }

        _results.AddRange(results);

        Status = TestInstanceStatus.Reported;
        ReportedByUserId = reporterUserId;
        ReportedAtUtc = occurredAtUtc;
        ModifiedAtUtc = occurredAtUtc;

        Raise(new TestInstanceReportedEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id,
            reporterUserId,
            _results.Count,
            _attachmentIds.Count));
    }

    /// <summary>
    /// Background-job transition when <see cref="PlannedDueDate"/> has passed
    /// without collection. No human actor — role gate intentionally absent.
    /// </summary>
    public void MarkOverdue(DateTime occurredAtUtc)
    {
        if (Status != TestInstanceStatus.Due)
        {
            // Idempotent no-op for non-Due — protects against double-runs
            // of the overdue sweep job.
            return;
        }

        Status = TestInstanceStatus.Overdue;
        ModifiedAtUtc = occurredAtUtc;

        Raise(new TestInstanceOverdueEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id));
    }

    public void Waive(UserId waiverUserId, AppRole callerRole, string reason, DateTime occurredAtUtc)
    {
        if (Status != TestInstanceStatus.Due && Status != TestInstanceStatus.Overdue)
        {
            throw new InvalidOperationException(
                $"TestInstance {Id} cannot be waived from state {Status}. " +
                $"Waive is only valid from Due or Overdue.");
        }

        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ArgumentException("Waive reason is required.", nameof(reason));
        }

        Status = TestInstanceStatus.Waived;
        WaivedReason = reason.Trim();
        WaivedByUserId = waiverUserId;
        WaivedAtUtc = occurredAtUtc;
        ModifiedAtUtc = occurredAtUtc;

        Raise(new TestInstanceWaivedEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id,
            waiverUserId,
            WaivedReason));
    }
}
