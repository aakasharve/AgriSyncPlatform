// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

/// <summary>
/// One row of the team's monthly costs and the handler that adds it: whole rupees, never below zero, one of three kinds, a note of
/// 500 characters at most; a correction is a new row naming the one it replaces, which stays. Made-up GUIDs and words only.
/// </summary>
public sealed class PilotMonthlyCostTests
{
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Staff = Guid.Parse("7e130000-0000-4000-8000-00000000a5a1");

    private static PilotMonthlyCostDraft Draft(long? rupees = 4200, string? note = "Example: phone data packs.", DateOnly? month = null) =>
        new(month ?? new DateOnly(2026, 12, 14), PilotCostKind.Technology, rupees, false, note);

    [Fact]
    public void A_cost_is_whole_rupees_never_below_zero_with_a_short_note()
    {
        PilotMonthlyCost.Refusal(Draft()).Should().BeNull();
        PilotMonthlyCost.Refusal(Draft(rupees: 0)).Should().BeNull("a month with nothing spent on a kind is a real entry");
        PilotMonthlyCost.Refusal(Draft(rupees: -1)).Should().Be(PilotMonthlyCost.RupeesNegative);
        PilotMonthlyCost.Refusal(Draft(rupees: null)).Should().Be(PilotMonthlyCost.RupeesRequired);
        PilotMonthlyCost.Refusal(Draft() with { Month = null }).Should().Be(PilotMonthlyCost.MonthRequired);
        PilotMonthlyCost.Refusal(Draft() with { Kind = (PilotCostKind)9 }).Should().Be(PilotMonthlyCost.KindUnknown);
        PilotMonthlyCost.Refusal(Draft(note: new string('a', 500))).Should().BeNull();
        PilotMonthlyCost.Refusal(Draft(note: new string('a', 501))).Should().Be(PilotMonthlyCost.NoteTooLong);
    }

    [Fact]
    public void The_month_is_kept_as_its_first_day_and_a_blank_note_is_none()
    {
        var cost = PilotMonthlyCost.Record(Guid.NewGuid(), Draft(note: "   "), Now, Staff, null);

        cost.Month.Should().Be(new DateOnly(2026, 12, 1));
        cost.Note.Should().BeNull();
        cost.EnteredByUserId.Should().Be(Staff);
        cost.EnteredAtUtc.Should().Be(Now);

        var id = Guid.NewGuid();
        var self = () => PilotMonthlyCost.Record(id, Draft(), Now, Staff, id);
        self.Should().Throw<ArgumentException>("a cost cannot replace itself");
        var refused = () => PilotMonthlyCost.Record(Guid.NewGuid(), Draft(rupees: -5), Now, Staff, null);
        refused.Should().Throw<InvalidOperationException>().WithMessage($"*{PilotMonthlyCost.RupeesNegative}*");
    }

    [Fact]
    public void The_three_kinds_are_the_stored_words()
    {
        PilotMonthlyCostWords.Kind.Words.Should().Equal("technology", "team_time", "visits_and_travel");
        PilotMonthlyCostWords.Kind.TryParse("rent", out _).Should().BeFalse();
    }

    [Fact]
    public async Task A_correction_is_a_new_row_and_the_old_one_stays()
    {
        var store = new MemoryStore();
        var handler = new AddPilotMonthlyCostHandler(store, new Clock());

        var first = await handler.HandleAsync(Command(3000));
        first.IsSuccess.Should().BeTrue();
        var correction = await handler.HandleAsync(Command(6000, replaces: first.Value!.CostId));
        correction.IsSuccess.Should().BeTrue();
        correction.Value!.ReplacesCostId.Should().Be(first.Value.CostId);

        store.Rows.Should().HaveCount(2, "nothing is changed or removed");
        PilotMonthlyCost.Current(store.Rows, Now.AddSeconds(1)).Should().ContainSingle().Which.Rupees.Should().Be(6000);

        var again = await handler.HandleAsync(Command(7000, replaces: first.Value.CostId));
        again.Error.Code.Should().Be(AddPilotMonthlyCostHandler.CostAlreadyCorrected, "correct the newer row instead");
        var missing = await handler.HandleAsync(Command(7000, replaces: Guid.NewGuid()));
        missing.Error.Code.Should().Be(AddPilotMonthlyCostHandler.CostNotFound);
        missing.Error.Kind.Should().Be(ErrorKind.NotFound);
        var word = await handler.HandleAsync(Command(7000) with { Kind = "Technology " });
        word.Error.Code.Should().Be(AddPilotMonthlyCostHandler.WordUnknown, "only the stored words");
        store.Rows.Should().HaveCount(2);
    }

    private static AddPilotMonthlyCostCommand Command(long rupees, Guid? replaces = null) =>
        new(Staff, new DateOnly(2026, 12, 1), "technology", rupees, false, null, replaces);

    private sealed class Clock : IClock
    {
        public DateTime UtcNow => Now;
    }

    private sealed class MemoryStore : IPilotMonthlyCostStore
    {
        public List<PilotMonthlyCost> Rows { get; } = [];

        public Task<PilotMonthlyCost?> FindAsync(Guid costId, CancellationToken ct) => Task.FromResult(Rows.SingleOrDefault(r => r.Id == costId));

        public Task<bool> IsReplacedAsync(Guid costId, CancellationToken ct) => Task.FromResult(Rows.Any(r => r.ReplacesCostId == costId));

        public Task<bool> TryAddAsync(PilotMonthlyCost cost, CancellationToken ct)
        {
            Rows.Add(cost);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotMonthlyCost>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<PilotMonthlyCost>>(Rows);
    }
}
