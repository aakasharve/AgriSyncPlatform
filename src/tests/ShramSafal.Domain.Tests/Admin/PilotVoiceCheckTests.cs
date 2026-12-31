// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

/// <summary>
/// One voice check and the handler that adds it: team test recordings only (a farmer's recording is refused with its own code until
/// the legal check approves the consent notice), the models and versions as typed (never a fixed list), every detail right counted
/// once per check, a kind of miss exactly when a detail is wrong, and a correction as a new row that keeps the old one. Made-up
/// GUIDs, labels and words only.
/// </summary>
public sealed class PilotVoiceCheckTests
{
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 14);
    private static readonly Guid Staff = Guid.Parse("7e180000-0000-4000-8000-00000000a5a1");

    internal static PilotVoiceCheckDraft Draft(
        PilotVoiceDetail plot = PilotVoiceDetail.Right,
        PilotVoiceDetail workers = PilotVoiceDetail.Right,
        PilotVoiceDetail amount = PilotVoiceDetail.NotSaid,
        PilotVoiceDetail money = PilotVoiceDetail.Right,
        PilotVoiceMiss? miss = null,
        PilotVoiceRecordingFrom from = PilotVoiceRecordingFrom.TeamTest,
        DateOnly? on = null) =>
        new(on ?? Today, from, "Example: team test 4, two workers weeding", "Example: speech model", "Example: version 4",
            "Example: sorting model", "Example: 2026-12", "Example: prompt 7", "Example: two workers weeded plot 2, 300 each.",
            "Example: two workers, weeding, plot 2, 300 each.", plot, workers, amount, money, miss, 4.5m, 0.012m);

    [Fact]
    public void Every_detail_right_counts_once()
    {
        PilotVoiceCheck Check(PilotVoiceDetail plot, PilotVoiceDetail workers, PilotVoiceDetail amount, PilotVoiceDetail money,
            PilotVoiceMiss? miss = null) =>
            PilotVoiceCheck.Record(Guid.NewGuid(), Draft(plot, workers, amount, money, miss), Now, Staff, null);

        var allRight = Check(PilotVoiceDetail.Right, PilotVoiceDetail.Right, PilotVoiceDetail.Right, PilotVoiceDetail.Right);
        allRight.EveryDetailRight.Should().BeTrue("four details right is one check with every detail right, not four");

        var notSaid = Check(PilotVoiceDetail.Right, PilotVoiceDetail.NotSaid, PilotVoiceDetail.NotSaid, PilotVoiceDetail.Right);
        notSaid.EveryDetailRight.Should().BeTrue("a detail the recording did not say is neither right nor wrong");

        var oneWrong = Check(PilotVoiceDetail.Right, PilotVoiceDetail.Right, PilotVoiceDetail.Wrong, PilotVoiceDetail.Right,
            PilotVoiceMiss.HeardWrong);
        oneWrong.EveryDetailRight.Should().BeFalse("one wrong detail and the check is not every detail right");

        var threeWrong = Check(PilotVoiceDetail.Wrong, PilotVoiceDetail.Wrong, PilotVoiceDetail.Wrong, PilotVoiceDetail.Right,
            PilotVoiceMiss.UnderstoodWrong);
        threeWrong.EveryDetailRight.Should().BeFalse();

        PilotVoiceCheck.Refusal(Draft(PilotVoiceDetail.NotSaid, PilotVoiceDetail.NotSaid, PilotVoiceDetail.NotSaid, PilotVoiceDetail.NotSaid), Now)
            .Should().Be(PilotVoiceCheck.NoDetailSaid, "a check where nothing was said proves nothing either way");

        // Tile 8 counts checks, not details: 2 of 4 checks right, whatever the number of details in each.
        var current = PilotVoiceCheck.Current([allRight, notSaid, oneWrong, threeWrong], Now.AddSeconds(1));
        current.Count(c => c.EveryDetailRight).Should().Be(2);
        current.Should().HaveCount(4);
    }

    [Fact]
    public void A_kind_of_miss_is_given_exactly_when_a_detail_is_wrong()
    {
        PilotVoiceCheck.Refusal(Draft(amount: PilotVoiceDetail.Wrong), Now).Should().Be(PilotVoiceCheck.MissKindRequired);
        PilotVoiceCheck.Refusal(Draft(miss: PilotVoiceMiss.Added), Now).Should().Be(PilotVoiceCheck.MissKindWithoutMiss);
        PilotVoiceCheck.Refusal(Draft(amount: PilotVoiceDetail.Wrong, miss: PilotVoiceMiss.Added), Now).Should().BeNull();
        PilotVoiceCheckWords.Miss.Words.Should().Equal("heard_wrong", "understood_wrong", "added", "missing");
        PilotVoiceCheckWords.Detail.Words.Should().Equal("right", "wrong", "not_said");
    }

    [Fact]
    public async Task A_farmers_recording_is_refused_until_the_consent_notice_is_approved()
    {
        PilotVoiceCheck.Refusal(Draft(from: PilotVoiceRecordingFrom.Farmer), Now).Should().Be(PilotVoiceCheck.FarmerRecordingWaitsForConsent);

        var store = new MemoryStore();
        var refused = await Handler(store).HandleAsync(Command() with { RecordingFrom = "farmer" });
        refused.IsSuccess.Should().BeFalse();
        refused.Error.Code.Should().Be(PilotVoiceCheck.FarmerRecordingWaitsForConsent);
        refused.Error.Kind.Should().Be(ErrorKind.Validation);
        refused.Error.Description.Should().Contain("legal check of the consent notice");
        store.Rows.Should().BeEmpty("nothing is written");
        store.Reads.Should().Be(0, "nothing is read either");

        (await Handler(store).HandleAsync(Command() with { RecordingFrom = null })).Error.Code.Should().Be(AddPilotVoiceCheckHandler.WordUnknown);
        (await Handler(store).HandleAsync(Command() with { RecordingFrom = "Team_Test" })).Error.Code.Should().Be(AddPilotVoiceCheckHandler.WordUnknown);
    }

    [Fact]
    public async Task Models_and_versions_are_kept_as_typed_and_the_rules_are_checked()
    {
        var store = new MemoryStore();
        var added = await Handler(store).HandleAsync(Command() with
        {
            SpeechModel = "  Example: a speech model never listed anywhere  ",
            PromptVersion = "server-config",
        });
        added.IsSuccess.Should().BeTrue(added.IsSuccess ? string.Empty : added.Error.Code);
        added.Value!.SpeechModel.Should().Be("Example: a speech model never listed anywhere", "free words, trimmed, never a fixed list");
        added.Value.PromptVersion.Should().Be("server-config");
        added.Value.RecordingFrom.Should().Be("team_test");
        added.Value.EveryDetailRight.Should().BeTrue();
        added.Value.EnteredByUserId.Should().Be(Staff);

        foreach (var (command, code) in new (AddPilotVoiceCheckCommand, string)[]
                 {
                     (Command() with { CheckedOn = null }, PilotVoiceCheck.DateRequired),
                     (Command() with { CheckedOn = Today.AddDays(1) }, PilotVoiceCheck.DateInFuture),
                     (Command() with { RecordingLabel = " " }, PilotVoiceCheck.LabelRequired),
                     (Command() with { UnderstandingModelVersion = null }, PilotVoiceCheck.VersionsRequired),
                     (Command() with { PromptVersion = "" }, PilotVoiceCheck.VersionsRequired),
                     (Command() with { WhatTheAppGot = null }, PilotVoiceCheck.WordsRequired),
                     (Command() with { RecordingLabel = new string('a', 101) }, PilotVoiceCheck.TooLong),
                     (Command() with { WhatWasSaid = new string('a', 1001) }, PilotVoiceCheck.TooLong),
                     (Command() with { Plot = "maybe" }, AddPilotVoiceCheckHandler.WordUnknown),
                     (Command() with { Plot = "wrong" }, PilotVoiceCheck.MissKindRequired),
                     (Command() with { Plot = "wrong", KindOfMiss = "slow" }, AddPilotVoiceCheckHandler.WordUnknown),
                     (Command() with { WaitSeconds = -1 }, PilotVoiceCheck.WaitOutOfRange),
                     (Command() with { WaitSeconds = 3601 }, PilotVoiceCheck.WaitOutOfRange),
                     (Command() with { CostUnits = -0.01m }, PilotVoiceCheck.CostOutOfRange),
                 })
        {
            var r = await Handler(store).HandleAsync(command);
            r.IsSuccess.Should().BeFalse(code);
            r.Error.Code.Should().Be(code);
        }

        store.Rows.Should().HaveCount(1, "only the first check was added");
    }

    [Fact]
    public async Task Correction_replaces_keeps_old()
    {
        var store = new MemoryStore();
        var first = await Handler(store).HandleAsync(Command());
        first.IsSuccess.Should().BeTrue();

        var correction = await Handler(store, Now.AddMinutes(5)).HandleAsync(Command() with
        {
            Plot = "wrong",
            KindOfMiss = "understood_wrong",
            ReplacesCheckId = first.Value!.CheckId,
        });
        correction.IsSuccess.Should().BeTrue(correction.IsSuccess ? string.Empty : correction.Error.Code);
        correction.Value!.ReplacesCheckId.Should().Be(first.Value.CheckId);

        (await Handler(store).HandleAsync(Command() with { ReplacesCheckId = first.Value.CheckId }))
            .Error.Code.Should().Be(AddPilotVoiceCheckHandler.CheckAlreadyCorrected, "one correction per row: the history never forks");
        (await Handler(store).HandleAsync(Command() with { ReplacesCheckId = Guid.Parse("7e180000-0000-4000-8000-00000000ffff") }))
            .Error.Code.Should().Be(AddPilotVoiceCheckHandler.CheckNotFound);

        store.Rows.Should().HaveCount(2, "a correction is a new row");
        store.Rows.Single(r => r.Id == first.Value.CheckId).Plot.Should().Be(PilotVoiceDetail.Right, "the old row stays as it was");

        var current = PilotVoiceCheck.Current(store.Rows, Now.AddMinutes(10));
        current.Should().ContainSingle().Which.Id.Should().Be(correction.Value.CheckId, "the corrected row is no longer counted");
        current.Single().EveryDetailRight.Should().BeFalse();
        PilotVoiceCheck.Current(store.Rows, Now.AddMinutes(1)).Should().ContainSingle()
            .Which.Id.Should().Be(first.Value.CheckId, "before the correction was entered, the first row counted");
    }

    internal static AddPilotVoiceCheckCommand Command() => new(
        Staff, Today, "team_test", "Example: team test 4, two workers weeding", "Example: speech model", "Example: version 4",
        "Example: sorting model", "Example: 2026-12", "Example: prompt 7", "Example: two workers weeded plot 2, 300 each.",
        "Example: two workers, weeding, plot 2, 300 each.", "right", "right", "not_said", "right", null, 4.5m, 0.012m, null);

    private static AddPilotVoiceCheckHandler Handler(MemoryStore store, DateTime? now = null) => new(store, new Clock(now ?? Now));

    private sealed class Clock(DateTime now) : IClock
    {
        public DateTime UtcNow => now;
    }

    private sealed class MemoryStore : IPilotVoiceCheckStore
    {
        public List<PilotVoiceCheck> Rows { get; } = [];
        public int Reads { get; private set; }

        public Task<PilotVoiceCheck?> FindAsync(Guid checkId, CancellationToken ct)
        {
            Reads++;
            return Task.FromResult(Rows.FirstOrDefault(r => r.Id == checkId));
        }

        public Task<bool> IsReplacedAsync(Guid checkId, CancellationToken ct)
        {
            Reads++;
            return Task.FromResult(Rows.Any(r => r.ReplacesCheckId == checkId));
        }

        public Task<bool> TryAddAsync(PilotVoiceCheck check, CancellationToken ct)
        {
            if (check.ReplacesCheckId is { } r && Rows.Any(x => x.ReplacesCheckId == r)) return Task.FromResult(false);
            Rows.Add(check);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotVoiceCheck>> ListAsync(CancellationToken ct)
        {
            Reads++;
            return Task.FromResult<IReadOnlyList<PilotVoiceCheck>>(Rows.ToList());
        }
    }
}
