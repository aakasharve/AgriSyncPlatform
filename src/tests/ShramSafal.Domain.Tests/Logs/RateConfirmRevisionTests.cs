// spec: plr-d10 register S5 slice 4 (founder D-206: an estimate is only shown; money counts only after a person with owner authority
// confirms it). The confirm-only classifier without a database: a revision whose ONLY change is new expense lines each carrying a
// rateConfirmed mark is confirm-only; anything else is not, and goes through the old edit gate unchanged.
using System.Text.Json;
using System.Text.Json.Nodes;
using FluentAssertions;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Finance;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class RateConfirmRevisionTests
{
    private const string RateLine = "30000000-0000-0000-0000-000000000001";

    private const string Stored = """
        {"schema":1,"fullTranscript":"ट्रॅक्टर दोन तास चालवला",
         "machinery":[{"id":"m-1","type":"tractor","ownership":"rented","hoursUsed":2,"sourceText":"ट्रॅक्टर दोन तास"}],
         "activityExpenses":[{"id":"e-1","reason":"बियाणे","totalAmount":500}]}
        """;

    private static JsonObject Mark(Action<JsonObject>? change = null)
    {
        var mark = new JsonObject
        {
            ["forBucket"] = "machinery",
            ["forLineId"] = "m-1",
            ["rateLineId"] = RateLine,
            ["rateVersion"] = 3,
            ["basis"] = "PerHour",
            ["quantity"] = 2,
            ["quantityFrom"] = "saidHours",
            ["rateAmount"] = 900,
            ["estimate"] = 1800,
        };
        change?.Invoke(mark);
        return mark;
    }

    private static JsonObject ConfirmedLine(string id = "e-rate-1", JsonObject? mark = null, decimal amount = 1800m) => new()
    {
        ["id"] = id,
        ["category"] = "Machinery",
        ["reason"] = "tractor — दरपत्रकातून",
        ["totalAmount"] = amount,
        ["provenance"] = "confirmed",
        ["rateConfirmed"] = mark ?? Mark(),
    };

    /// <summary>The stored document with <paramref name="edit"/> applied (a fresh copy every time).</summary>
    private static string Revised(Action<JsonObject> edit)
    {
        var document = (JsonObject)JsonNode.Parse(Stored)!;
        edit(document);
        return document.ToJsonString();
    }

    private static JsonArray Expenses(JsonObject document) => (JsonArray)document["activityExpenses"]!;

    [Fact]
    public void Only_new_marked_expense_lines_is_confirm_only_and_each_mark_is_introduced()
    {
        var one = RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(ConfirmedLine())));
        one.ConfirmOnly.Should().BeTrue();
        one.Introduced.Should().ContainSingle().Which.LineId.Should().Be("e-rate-1");
        one.Introduced[0].Fields.Should().NotBeNull();
        one.Introduced[0].Fields!.RateVersion.Should().Be(3);
        one.Introduced[0].Fields!.Basis.Should().Be(FarmRateBasis.PerHour);
        one.Introduced[0].Fields!.RateAmount.Should().Be(900m);

        var two = RateConfirmRevision.Read(Stored, Revised(d =>
        {
            Expenses(d).Add(ConfirmedLine("e-rate-1"));
            Expenses(d).Add(ConfirmedLine("e-rate-2", Mark(m => { m["forBucket"] = "labour"; m["forLineId"] = "crew-1"; m["basis"] = "PerDay"; m["quantityFrom"] = "oneDay"; m["quantity"] = 1; m["people"] = 8; })));
        }));
        two.ConfirmOnly.Should().BeTrue();
        two.Introduced.Should().HaveCount(2);
    }

    [Fact]
    public void A_record_with_no_expense_lines_yet_can_be_confirmed()
    {
        const string noExpenses = """{"schema":1,"machinery":[{"id":"m-1","type":"tractor","hoursUsed":2}]}""";
        var incoming = JsonNode.Parse(noExpenses)!.AsObject();
        incoming["activityExpenses"] = new JsonArray(ConfirmedLine());
        RateConfirmRevision.Read(noExpenses, incoming.ToJsonString()).ConfirmOnly.Should().BeTrue();
    }

    [Fact]
    public void A_changed_title_is_not_confirm_only()
    {
        var reading = RateConfirmRevision.Read(Stored, Revised(d =>
        {
            d["fullTranscript"] = "ट्रॅक्टर तीन तास चालवला";
            Expenses(d).Add(ConfirmedLine());
        }));
        reading.ConfirmOnly.Should().BeFalse();
        reading.IntroducesMarks.Should().BeTrue("the mark is still a new mark and is checked on its own");
    }

    [Fact]
    public void An_edited_existing_line_is_not_confirm_only()
    {
        RateConfirmRevision.Read(Stored, Revised(d =>
        {
            Expenses(d)[0]!["totalAmount"] = 600;
            Expenses(d).Add(ConfirmedLine());
        })).ConfirmOnly.Should().BeFalse();
    }

    [Fact]
    public void A_removed_line_is_not_confirm_only()
    {
        RateConfirmRevision.Read(Stored, Revised(d =>
        {
            Expenses(d).RemoveAt(0);
            Expenses(d).Add(ConfirmedLine());
        })).ConfirmOnly.Should().BeFalse();
    }

    [Fact]
    public void A_new_unmarked_line_next_to_a_marked_one_is_not_confirm_only()
    {
        RateConfirmRevision.Read(Stored, Revised(d =>
        {
            Expenses(d).Add(ConfirmedLine());
            Expenses(d).Add(new JsonObject { ["id"] = "e-2", ["reason"] = "खत", ["totalAmount"] = 300 });
        })).ConfirmOnly.Should().BeFalse();
    }

    [Fact]
    public void A_marked_line_that_changes_an_old_line_is_not_confirm_only()
    {
        // The mark put onto the stored line e-1 (its id kept): an old line changed, never a new line.
        var reading = RateConfirmRevision.Read(Stored, Revised(d => Expenses(d)[0]!["rateConfirmed"] = Mark()));
        reading.ConfirmOnly.Should().BeFalse();
        reading.Introduced.Should().ContainSingle().Which.LineId.Should().Be("e-1");
    }

    [Fact]
    public void A_change_to_his_machine_row_is_not_confirm_only()
    {
        RateConfirmRevision.Read(Stored, Revised(d =>
        {
            ((JsonArray)d["machinery"]!)[0]!["rentalCost"] = 1800; // the confirm must never write into what he said
            Expenses(d).Add(ConfirmedLine());
        })).ConfirmOnly.Should().BeFalse();
    }

    [Fact]
    public void Nothing_new_is_not_confirm_only_and_a_stored_mark_sent_back_unchanged_is_not_introduced()
    {
        RateConfirmRevision.Read(Stored, Stored).ConfirmOnly.Should().BeFalse();

        var confirmed = Revised(d => Expenses(d).Add(ConfirmedLine()));
        var later = RateConfirmRevision.Read(confirmed, confirmed);
        later.ConfirmOnly.Should().BeFalse();
        later.IntroducesMarks.Should().BeFalse("a later edit carries the stored mark back unchanged; it is not a new confirmation");
        later.RepeatOfAConfirm.Should().BeTrue("the same confirmed version again: answered as nothing moved, never parked");
        later.MayBeExempt.Should().BeTrue();
        RateConfirmRevision.Read(Stored, Stored).MayBeExempt.Should().BeFalse("a repeat of a version that holds no mark is no confirm");
        RateConfirmRevision.StaysExempt(confirmed, confirmed).Should().BeTrue();
        RateConfirmRevision.StaysExempt(Stored, Revised(d => d["fullTranscript"] = "x")).Should().BeFalse();

        var changedMark = RateConfirmRevision.Read(confirmed, Revised(d => Expenses(d).Add(ConfirmedLine(mark: Mark(m => m["estimate"] = 2000)))));
        changedMark.IntroducesMarks.Should().BeTrue("a mark that differs from the stored one is a new statement");
    }

    [Fact]
    public void Words_and_amounts_his_copy_came_without_do_not_count_as_his_change()
    {
        // A copy sent without words (fullTranscript, sourceText) and without amounts (totalAmount): their absence is not a deletion.
        var reading = RateConfirmRevision.Read(Stored, Revised(d =>
        {
            d.Remove("fullTranscript");
            ((JsonObject)((JsonArray)d["machinery"]!)[0]!).Remove("sourceText");
            ((JsonObject)Expenses(d)[0]!).Remove("totalAmount");
            Expenses(d).Add(ConfirmedLine());
        }));
        reading.ConfirmOnly.Should().BeTrue();
    }

    [Fact]
    public void The_exempt_path_stores_the_current_version_plus_the_new_lines_only()
    {
        var incoming = Revised(d =>
        {
            d.Remove("fullTranscript"); // not sent: kept as stored
            Expenses(d).Add(ConfirmedLine());
        });
        var stored = RateConfirmRevision.CurrentPlusNewLines(Stored, incoming);

        using var doc = JsonDocument.Parse(stored);
        doc.RootElement.GetProperty("fullTranscript").GetString().Should().Be("ट्रॅक्टर दोन तास चालवला");
        var lines = doc.RootElement.GetProperty("activityExpenses");
        lines.GetArrayLength().Should().Be(2);
        lines[0].GetProperty("id").GetString().Should().Be("e-1");
        lines[1].GetProperty("id").GetString().Should().Be("e-rate-1");
        lines[1].GetProperty("rateConfirmed").GetProperty("rateVersion").GetInt32().Should().Be(3);
        RateConfirmRevision.IsConfirmOnly(Stored, stored).Should().BeTrue();
        LogContentDocument.Validate(doc.RootElement).Should().BeNull();
    }

    [Theory]
    [InlineData("forBucket", "inputs")]
    [InlineData("forLineId", "")]
    [InlineData("rateLineId", "not-a-guid")]
    [InlineData("rateLineId", "00000000-0000-0000-0000-000000000000")]
    [InlineData("basis", "Hourly")]
    [InlineData("basis", "3")]
    [InlineData("quantityFrom", "guessed")]
    public void A_mark_with_a_field_out_of_its_shape_is_not_well_formed(string field, string value)
    {
        var reading = RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(ConfirmedLine(mark: Mark(m => m[field] = value)))));
        reading.Introduced.Should().ContainSingle().Which.Fields.Should().BeNull();
    }

    [Fact]
    public void A_mark_missing_a_field_with_an_unknown_field_or_numbers_out_of_bounds_is_not_well_formed()
    {
        var broken = new List<JsonObject>
        {
            Mark(m => m.Remove("rateVersion")),
            Mark(m => m.Remove("estimate")),
            Mark(m => m["rateVersion"] = 0),
            Mark(m => m["rateVersion"] = 1.5),
            Mark(m => m["rateVersion"] = "3"),
            Mark(m => m["quantity"] = 0),
            Mark(m => m["quantity"] = 100_001),
            Mark(m => m["rateAmount"] = FarmRate.MaxAmount + 1m),
            Mark(m => m["estimate"] = -1),
            Mark(m => m["people"] = 0),
            Mark(m => m["people"] = 2.5),
            Mark(m => m["reason"] = new string('x', RateConfirmRevision.MaxReasonLength + 1)),
            Mark(m => m["forLineId"] = new string('m', RateConfirmRevision.MaxLineIdLength + 1)),
            Mark(m => m["wage"] = 350),
        };

        foreach (var mark in broken)
        {
            var reading = RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(ConfirmedLine(mark: mark))));
            reading.Introduced.Should().ContainSingle().Which.Fields.Should().BeNull(mark.ToJsonString());
        }

        // The confirmed line itself must state the confirmed amount.
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(ConfirmedLine(amount: 0m))))
            .Introduced.Single().Fields.Should().BeNull();

        // Optional fields within bounds are fine.
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(ConfirmedLine(mark: Mark(m => { m["reason"] = "दर कमी केला"; m["people"] = 8; })))))
            .Introduced.Single().Fields.Should().NotBeNull();
    }

    [Fact]
    public void A_mark_on_a_machine_row_is_introduced_but_never_well_formed()
    {
        var reading = RateConfirmRevision.Read(Stored, Revised(d => ((JsonArray)d["machinery"]!)[0]!["rateConfirmed"] = Mark()));
        reading.Introduced.Should().ContainSingle().Which.Bucket.Should().Be("machinery");
        reading.Introduced[0].Fields.Should().BeNull("a mark sits on an expense line only");
    }

    [Fact]
    public void The_mark_is_money_stripped_whole_for_a_seat_without_money_and_carried_back_on_his_edit()
    {
        var confirmed = Revised(d => Expenses(d).Add(ConfirmedLine()));
        var stripped = LogContentDocument.StripMoney(confirmed);
        stripped.Should().NotContain("rateConfirmed").And.NotContain("900").And.NotContain("1800");

        var carried = LogContentDocument.CarryMoneyForward(confirmed, stripped);
        using var doc = JsonDocument.Parse(carried);
        doc.RootElement.GetProperty("activityExpenses")[1].GetProperty("rateConfirmed").GetProperty("rateAmount").GetInt32().Should().Be(900);
    }

    // ── review fix round (M1-M4, m6, m7) ──────────────────────────────────────────────────────────────────────────────

    private static readonly string Confirmed = Revised(d => Expenses(d).Add(ConfirmedLine()));

    private static string ConfirmedWith(Action<JsonObject> edit)
    {
        var document = (JsonObject)JsonNode.Parse(Confirmed)!;
        edit(document);
        return document.ToJsonString();
    }

    private static JsonObject Obj(string json) => (JsonObject)JsonNode.Parse(json)!;

    [Fact]
    public void M1_every_change_or_removal_of_a_stored_marked_line_is_a_touched_mark()
    {
        var current = Obj(Confirmed);
        RateConfirmRevision.TouchedMarkedLines(current, Obj(Confirmed)).Should().BeEmpty("sent back unchanged");

        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => Expenses(d)[1]!["totalAmount"] = 1700)))
            .Should().Equal("e-rate-1");
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => Expenses(d)[1]!["reason"] = "other words")))
            .Should().Equal("e-rate-1");
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => Expenses(d)[1]!["vendor"] = "x")))
            .Should().BeEquivalentTo(new[] { "e-rate-1" }, "a key added is a change too");
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => Expenses(d).RemoveAt(1))))
            .Should().BeEquivalentTo(new[] { "e-rate-1" }, "the line removed");
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => ((JsonObject)Expenses(d)[1]!).Remove("rateConfirmed"))))
            .Should().BeEquivalentTo(new[] { "e-rate-1" }, "the mark removed");
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => Expenses(d)[1]!["rateConfirmed"]!["estimate"] = 1801)))
            .Should().BeEquivalentTo(new[] { "e-rate-1" }, "the mark altered");

        // An unmarked line edited, and the server's own place marks on the marked line, are not a touched mark.
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d => Expenses(d)[0]!["totalAmount"] = 600))).Should().BeEmpty();
        RateConfirmRevision.TouchedMarkedLines(current, Obj(ConfirmedWith(d =>
        {
            Expenses(d)[1]!["placeKind"] = "unclear";
            Expenses(d)[1]!["placeAnchor"] = new JsonArray("40000000-0000-0000-0000-000000000001");
        }))).Should().BeEmpty();
    }

    [Fact]
    public void M2_a_mark_and_a_labour_confirms_amount_are_taken_out_for_a_reader_who_may_not_receive_them_and_carried_back()
    {
        var labourMark = Mark(m =>
        {
            m["forBucket"] = "labour"; m["forLineId"] = "50000000-0000-0000-0000-000000000001"; m["basis"] = "PerDay";
            m["quantity"] = 1; m["quantityFrom"] = "oneDay"; m["people"] = 8; m["rateAmount"] = 350; m["estimate"] = 2800;
        });
        var labourLine = ConfirmedLine("e-rate-l", labourMark, 2800m);
        labourLine["category"] = "Labour";
        var both = ConfirmedWith(d => Expenses(d).Add(labourLine));

        RateConfirmRevision.WithoutHiddenConfirmParts(both, hideMarks: false, hideLabourAmounts: false).Should().BeSameAs(both);

        var noMarks = RateConfirmRevision.WithoutHiddenConfirmParts(both, hideMarks: true, hideLabourAmounts: false);
        noMarks.Should().NotContain("rateConfirmed").And.NotContain("rateAmount");
        using (var doc = JsonDocument.Parse(noMarks))
        {
            doc.RootElement.GetProperty("activityExpenses")[2].GetProperty("totalAmount").GetInt32().Should().Be(2800);
        }

        var noLabour = RateConfirmRevision.WithoutHiddenConfirmParts(both, hideMarks: true, hideLabourAmounts: true);
        using (var doc = JsonDocument.Parse(noLabour))
        {
            var lines = doc.RootElement.GetProperty("activityExpenses");
            lines[1].GetProperty("totalAmount").GetInt32().Should().Be(1800, "a machine confirm's amount follows see money only");
            lines[2].TryGetProperty("totalAmount", out _).Should().BeFalse("a labour confirm's amount is a day wage total");
            lines[0].GetProperty("totalAmount").GetInt32().Should().Be(500);
        }

        // His edit of the copy he received: what was kept from him is put back, nothing else.
        var carried = RateConfirmRevision.CarryHiddenForward(both, noLabour, marksHidden: true, labourAmountsHidden: true);
        JsonNode.DeepEquals(JsonNode.Parse(carried), JsonNode.Parse(both)).Should().BeTrue();
        RateConfirmRevision.CarryHiddenForward(both, noLabour, marksHidden: false, labourAmountsHidden: false).Should().BeSameAs(noLabour);

        // A line he removed stays removed (it is judged as a touched mark, never silently restored).
        var removed = ConfirmedWith(d => Expenses(d).RemoveAt(1));
        var afterRemoval = RateConfirmRevision.CarryHiddenForward(Confirmed, LogContentDocument.StripMoney(removed), true, true);
        afterRemoval.Should().NotContain("e-rate-1");
    }

    [Fact]
    public void M2_the_rule_for_who_receives_a_mark_and_a_labour_confirms_amount()
    {
        static FarmReadScope Scope(bool primary = false, bool seeMoney = true, bool seeWages = true, bool ownOnly = false, bool chosen = false) =>
            new(Guid.NewGuid(), ownOnly, seeMoney, seeWages, false, false, false, false, primary, null)
            {
                PlotScope = chosen ? Domain.Farms.MembershipPlotScope.ChosenPlots : Domain.Farms.MembershipPlotScope.AllPlots,
                PlotIds = chosen ? new HashSet<Guid> { Guid.Parse("40000000-0000-0000-0000-000000000001") } : null,
            };

        ReadScopeProjection.SeesRateMarks(null).Should().BeFalse("no scope reads nothing");
        ReadScopeProjection.SeesRateMarks(Scope(primary: true, chosen: false)).Should().BeTrue();
        ReadScopeProjection.SeesRateMarks(Scope()).Should().BeTrue("see money + see wages on all plots reads Work rates");
        ReadScopeProjection.SeesRateMarks(Scope(seeWages: false)).Should().BeFalse("see money without see wages reads no Work rate");
        ReadScopeProjection.SeesRateMarks(Scope(ownOnly: true)).Should().BeFalse();
        ReadScopeProjection.SeesRateMarks(Scope(chosen: true)).Should().BeFalse("chosen plots + see wages: day wages ruled out");
        ReadScopeProjection.SeesRateMarks(Scope(chosen: true, seeWages: false)).Should().BeFalse();

        ReadScopeProjection.SeesConfirmedLabourAmounts(null).Should().BeFalse();
        ReadScopeProjection.SeesConfirmedLabourAmounts(Scope()).Should().BeTrue();
        ReadScopeProjection.SeesConfirmedLabourAmounts(Scope(seeWages: false)).Should().BeTrue("the crew-total rule: see money");
        ReadScopeProjection.SeesConfirmedLabourAmounts(Scope(seeMoney: false, seeWages: false)).Should().BeFalse();
        ReadScopeProjection.SeesConfirmedLabourAmounts(Scope(chosen: true)).Should().BeFalse("day wages ruled out (D-70)");
    }

    [Fact]
    public void M3_a_target_marked_twice_on_the_record_or_in_one_revision_is_caught()
    {
        // Two phones: a second line with another id for the same machine line, the first already stored.
        var second = ConfirmedWith(d => Expenses(d).Add(ConfirmedLine("e-rate-other-phone")));
        var reading = RateConfirmRevision.Read(Confirmed, second);
        reading.Introduced.Should().ContainSingle().Which.LineId.Should().Be("e-rate-other-phone");
        RateConfirmRevision.TargetsMarkedTwice(Obj(second), reading.Introduced).Should().BeTrue();

        // Twice in one revision.
        var twice = Revised(d => { Expenses(d).Add(ConfirmedLine("e-a")); Expenses(d).Add(ConfirmedLine("e-b")); });
        var both = RateConfirmRevision.Read(Stored, twice);
        both.Introduced.Should().HaveCount(2);
        RateConfirmRevision.TargetsMarkedTwice(Obj(twice), both.Introduced).Should().BeTrue();

        // Once: fine. A different target: fine.
        RateConfirmRevision.TargetsMarkedTwice(Obj(Confirmed), RateConfirmRevision.Read(Stored, Confirmed).Introduced).Should().BeFalse();
        var other = ConfirmedWith(d => Expenses(d).Add(ConfirmedLine("e-c", Mark(m => m["forLineId"] = "m-2"))));
        RateConfirmRevision.TargetsMarkedTwice(Obj(other), RateConfirmRevision.Read(Confirmed, other).Introduced).Should().BeFalse();
    }

    [Fact]
    public void M4_a_new_line_with_any_key_beyond_a_confirmed_lines_is_not_confirm_only()
    {
        foreach (var (key, value) in new (string, JsonNode)[]
                 {
                     ("vendor", JsonValue.Create("x")!),
                     ("description", JsonValue.Create("words")!),
                     ("sourceText", JsonValue.Create("he said")!),
                     ("placeKind", JsonValue.Create("unclear")!),
                 })
        {
            var line = ConfirmedLine();
            line[key] = value;
            RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(line))).ConfirmOnly.Should().BeFalse(key);
        }

        var notConfirmed = ConfirmedLine();
        notConfirmed["provenance"] = "manual";
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(notConfirmed))).ConfirmOnly.Should().BeFalse("provenance must be confirmed");

        var noProvenance = ConfirmedLine();
        noProvenance.Remove("provenance");
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(noProvenance))).ConfirmOnly.Should().BeFalse();

        var longReason = ConfirmedLine();
        longReason["reason"] = new string('x', RateConfirmRevision.MaxReasonLength + 1);
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(longReason))).ConfirmOnly.Should().BeFalse("the line's reason is clamped");
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(longReason.DeepClone()))).Introduced.Single().Fields.Should().BeNull();

        var longCategory = ConfirmedLine();
        longCategory["category"] = new string('c', RateConfirmRevision.MaxCategoryLength + 1);
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(longCategory))).ConfirmOnly.Should().BeFalse();

        // The server's own place marks on the stored document are allowed (and only there).
        var placed = ConfirmedLine();
        placed["placeKind"] = "unclear";
        placed["placeAnchor"] = new JsonArray("40000000-0000-0000-0000-000000000001");
        var stored = Revised(d => Expenses(d).Add(placed));
        RateConfirmRevision.StaysExempt(Stored, stored).Should().BeTrue();
        RateConfirmRevision.IsConfirmOnly(Stored, stored).Should().BeFalse("a phone's own copy may not send place keys on the exempt path");
    }

    [Theory]
    [InlineData(900, 2, null, 1800, true)]
    [InlineData(900, 2, null, 1801, true)]
    [InlineData(900, 2, null, 1801.01, false)]
    [InlineData(900, 2, null, 1798.99, false)]
    [InlineData(350, 1, 8, 2800, true)]
    [InlineData(350, 1, 8, 350, false)]
    [InlineData(1250.5, 1.2, null, 1500.6, true)]
    public void M7_the_estimate_must_be_rate_times_quantity_times_people_within_one_rupee(
        double rate, double quantity, int? people, double estimate, bool addsUp)
    {
        var mark = Mark(m =>
        {
            m["rateAmount"] = (decimal)rate;
            m["quantity"] = (decimal)quantity;
            m["estimate"] = (decimal)estimate;
            if (people is { } p)
            {
                m["people"] = p;
            }
        });
        var fields = RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(ConfirmedLine(mark: mark)))).Introduced.Single().Fields;
        fields.Should().NotBeNull();
        fields!.EstimateAddsUp.Should().Be(addsUp);
        fields.Quantity.Should().Be((decimal)quantity);
        fields.People.Should().Be(people);
        fields.Estimate.Should().Be((decimal)estimate);
    }

    [Fact]
    public void M6_the_version_in_effect_is_the_phones_rateInEffect()
    {
        static RateConfirmRevision.RateVersionView V(int version, string from, string? ends = null, bool retired = false) =>
            new(version, DateOnly.Parse(from), ends is null ? null : DateOnly.Parse(ends), retired);

        var day = DateOnly.Parse("2026-12-05");
        RateConfirmRevision.InEffectVersion([], day).Should().BeNull();
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01")], day).Should().Be(1);
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01"), V(2, "2026-12-01")], day).Should().Be(2);
        RateConfirmRevision.InEffectVersion([V(2, "2026-12-01"), V(1, "2026-11-01")], day).Should().Be(2, "ordered by version");
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01"), V(2, "2026-12-10")], day).Should().Be(1, "a version not yet in effect on the day");
        RateConfirmRevision.InEffectVersion([V(1, "2026-12-06")], day).Should().BeNull("nothing in effect yet");
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01", ends: "2026-12-04")], day).Should().BeNull("ended before the day");
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01", ends: "2026-12-05")], day).Should().Be(1, "ends on the day itself");
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01"), V(2, "2026-12-01", retired: true)], day)
            .Should().BeNull("the line is retired");
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01"), V(2, "2026-12-10", retired: true)], day)
            .Should().BeNull("the line is retired later: the phone shows no rate for it at all");
        RateConfirmRevision.InEffectVersion([V(1, "2026-11-01", retired: true), V(2, "2026-12-10")], day)
            .Should().BeNull("the version in effect on the day is a stop");
    }

    [Fact]
    public void A_labour_confirm_must_sit_on_a_day_wage_category_line()
    {
        var labourMark = Mark(m =>
        {
            m["forBucket"] = "labour"; m["forLineId"] = "50000000-0000-0000-0000-000000000001"; m["basis"] = "PerDay";
            m["quantity"] = 1; m["quantityFrom"] = "oneDay"; m["people"] = 8; m["rateAmount"] = 350; m["estimate"] = 2800;
        });
        var machineryCategory = ConfirmedLine("e-l", labourMark, 2800m); // category "Machinery"
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(machineryCategory))).Introduced.Single().Fields.Should().BeNull();

        var labourCategory = ConfirmedLine("e-l", labourMark.DeepClone().AsObject(), 2800m);
        labourCategory["category"] = "Labour";
        RateConfirmRevision.Read(Stored, Revised(d => Expenses(d).Add(labourCategory))).Introduced.Single().Fields.Should().NotBeNull();
    }

    [Fact]
    public void An_edit_on_an_older_version_keeps_a_marked_line_it_never_saw_but_not_one_it_removed()
    {
        // He edited version 1 (Stored); the confirm (version 2) added e-rate-1 meanwhile. His edit lacks it: not his removal.
        var his = Revised(d => Expenses(d)[0]!["reason"] = "बियाणे आणि खत");
        var kept = RateConfirmRevision.CarryUnseenMarkedLines(Confirmed, Stored, his);
        using (var doc = JsonDocument.Parse(kept))
        {
            var lines = doc.RootElement.GetProperty("activityExpenses");
            lines.GetArrayLength().Should().Be(2);
            lines[1].GetProperty("id").GetString().Should().Be("e-rate-1");
            lines[0].GetProperty("reason").GetString().Should().Be("बियाणे आणि खत");
        }

        // He edited version 2, which held the line, and removed it: left to the mark check.
        var removed = ConfirmedWith(d => Expenses(d).RemoveAt(1));
        RateConfirmRevision.CarryUnseenMarkedLines(Confirmed, Confirmed, removed).Should().BeSameAs(removed);
        RateConfirmRevision.CarryUnseenMarkedLines(Confirmed, null, removed).Should().BeSameAs(removed, "the version he edited unknown: nothing carried");
    }

    // ── review round 2 ─────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void R2a_a_voice_correction_that_replaces_the_expense_list_keeps_the_confirmed_line_and_is_no_refusal()
    {
        // The phone replaced the whole list with freshly parsed items: the confirm is simply absent.
        var his = ConfirmedWith(d => d["activityExpenses"] = new JsonArray(new JsonObject { ["id"] = "e-new", ["reason"] = "खत", ["totalAmount"] = 300 }));
        var kept = RateConfirmRevision.KeepStoredMarkedLines(Confirmed, Confirmed, his);
        kept.AltersAConfirm.Should().BeFalse();
        using var doc = JsonDocument.Parse(kept.DocumentJson);
        var lines = doc.RootElement.GetProperty("activityExpenses");
        lines.GetArrayLength().Should().Be(2);
        lines[0].GetProperty("id").GetString().Should().Be("e-new", "his lines first, as he sent them");
        lines[1].GetProperty("id").GetString().Should().Be("e-rate-1", "the confirm is kept exactly as stored, appended");
        JsonNode.DeepEquals(JsonNode.Parse(lines[1].GetRawText()), Obj(Confirmed)["activityExpenses"]![1]).Should().BeTrue();
        RateConfirmRevision.TouchedMarkedLines(Obj(Confirmed), Obj(kept.DocumentJson)).Should().BeEmpty();
    }

    [Fact]
    public void R2b_an_edit_on_an_older_version_sending_the_older_form_of_a_confirm_gets_the_stored_line_back()
    {
        // Version 2 held the confirm at 1800; the reviewer changed it to 1700 (version 3); he edited version 2.
        var v2 = Confirmed;
        var v3 = ConfirmedWith(d => { Expenses(d)[1]!["totalAmount"] = 1700; });
        var his = ConfirmedWith(d => Expenses(d)[0]!["reason"] = "बियाणे आणि खत"); // still the v2 form of e-rate-1
        var kept = RateConfirmRevision.KeepStoredMarkedLines(v3, v2, his);
        kept.AltersAConfirm.Should().BeFalse("his version held another form: not his decision about the confirm");
        using var doc = JsonDocument.Parse(kept.DocumentJson);
        doc.RootElement.GetProperty("activityExpenses")[1].GetProperty("totalAmount").GetInt32().Should().Be(1700);
        doc.RootElement.GetProperty("activityExpenses")[0].GetProperty("reason").GetString().Should().Be("बियाणे आणि खत");

        // The version he edited not held: never a refusal either.
        RateConfirmRevision.KeepStoredMarkedLines(v3, null, his).AltersAConfirm.Should().BeFalse();
        // A line his version did not hold at all, sent with the same id in another form: replaced, no refusal.
        RateConfirmRevision.KeepStoredMarkedLines(Confirmed, Stored, ConfirmedWith(d => Expenses(d)[1]!["totalAmount"] = 5)).AltersAConfirm.Should().BeFalse();
    }

    [Fact]
    public void R2c_a_deliberate_change_of_a_confirm_his_version_held_as_stored_is_refused()
    {
        foreach (var edit in new Action<JsonObject>[]
                 {
                     d => Expenses(d)[1]!["totalAmount"] = 1000,
                     d => Expenses(d)[1]!["reason"] = "माझे शब्द",
                     d => ((JsonObject)Expenses(d)[1]!).Remove("rateConfirmed"),
                     d => Expenses(d)[1]!["rateConfirmed"]!["estimate"] = 1801,
                 })
        {
            RateConfirmRevision.KeepStoredMarkedLines(Confirmed, Confirmed, ConfirmedWith(edit)).AltersAConfirm.Should().BeTrue();
        }

        // Sent unchanged: nothing to do, the same instance back.
        var same = RateConfirmRevision.KeepStoredMarkedLines(Confirmed, Confirmed, Confirmed);
        same.AltersAConfirm.Should().BeFalse();
        same.DocumentJson.Should().BeSameAs(Confirmed);
        // Only the server's place keys differ: not a change of the confirm.
        RateConfirmRevision.KeepStoredMarkedLines(Confirmed, Confirmed, ConfirmedWith(d => Expenses(d)[1]!["placeKind"] = "unclear"))
            .AltersAConfirm.Should().BeFalse();
    }

    [Fact]
    public void R2d_for_a_seat_that_may_change_marks_a_removed_confirm_is_a_touched_mark_for_the_full_check_not_kept()
    {
        // A mark changer's path never calls KeepStoredMarkedLines (the handler); his removal reaches the full check as a touched mark,
        // which asks only MayChangeMarksAsync (his own decision). Here: the removal is visible as such, and nothing re-adds it.
        var removed = ConfirmedWith(d => Expenses(d).RemoveAt(1));
        RateConfirmRevision.TouchedMarkedLines(Obj(Confirmed), Obj(removed)).Should().BeEquivalentTo(new[] { "e-rate-1" });
        RateConfirmRevision.CarryUnseenMarkedLines(Confirmed, Confirmed, removed).Should().BeSameAs(removed);
    }

    [Fact]
    public void R2_item3_an_escaped_mark_key_is_still_found_and_stripped()
    {
        var escaped = Confirmed.Replace("\"rateConfirmed\"", "\"rate\\u0043onfirmed\"", StringComparison.Ordinal);
        escaped.Should().NotContain("rateConfirmed");
        RateConfirmRevision.HoldsMarks(escaped).Should().BeTrue();
        RateConfirmRevision.HoldsMarks(Stored).Should().BeFalse();
        RateConfirmRevision.HoldsMarks("""{"a":"x\\ny"}""").Should().BeFalse("a backslash alone is parsed, and no key spells the mark");
        RateConfirmRevision.MarkedLineIds(escaped).Should().BeEquivalentTo(new[] { "e-rate-1" });

        var stripped = RateConfirmRevision.WithoutHiddenConfirmParts(escaped, hideMarks: true, hideLabourAmounts: false);
        stripped.Should().NotContain("rateConfirmed").And.NotContain("rateAmount").And.NotContain("\\u0043");
        ((JsonObject)Obj(stripped)["activityExpenses"]![1]!).Select(p => p.Key)
            .Should().BeEquivalentTo(new[] { "id", "category", "reason", "totalAmount", "provenance" }, "the escaped mark parsed as the mark and was taken out");
    }

    [Fact]
    public void B005_only_a_confirm_only_version_leaves_the_days_verification_standing()
    {
        RateConfirmRevision.LeavesVerificationStanding(Stored, Confirmed).Should().BeTrue("a confirm adds cost information only");
        RateConfirmRevision.LeavesVerificationStanding(Stored, Revised(d => Expenses(d)[0]!["totalAmount"] = 600))
            .Should().BeFalse("an ordinary expense edit is a material change");
        RateConfirmRevision.LeavesVerificationStanding(Stored, Revised(d => Expenses(d).Add(new JsonObject { ["id"] = "e-2", ["reason"] = "खत", ["totalAmount"] = 300 })))
            .Should().BeFalse("a new unmarked expense line");
        RateConfirmRevision.LeavesVerificationStanding(Stored, Revised(d => { Expenses(d).Add(ConfirmedLine()); d["fullTranscript"] = "x"; }))
            .Should().BeFalse("a confirm mixed with another change is judged as an ordinary change");
        RateConfirmRevision.LeavesVerificationStanding(null, Confirmed).Should().BeFalse();
        RateConfirmRevision.LeavesVerificationStanding(Confirmed, Confirmed).Should().BeFalse("nothing new is no confirm");
    }

    // ── fix round 3 ───────────────────────────────────────────────────────────────────────────────────────────

    private const string FullDay = """
        {"schema":1,"fullTranscript":"ट्रॅक्टर दोन तास, खत, पाणी",
         "machinery":[{"id":"m-1","type":"tractor","hoursUsed":2}],
         "inputs":[{"id":"i-1","product":"युरिया","quantity":50,"cost":1350}],
         "irrigation":[{"id":"w-1","method":"drip","durationHours":2}],
         "labour":[{"id":"lb-1","count":3}],
         "activityExpenses":[{"id":"e-1","reason":"बियाणे","totalAmount":500}]}
        """;

    [Theory]
    [InlineData("inputs")]
    [InlineData("irrigation")]
    [InlineData("labour")]
    public void D1_a_bucket_left_out_next_to_a_new_confirm_does_not_leave_the_day_verified(string bucket)
    {
        var day = (JsonObject)JsonNode.Parse(FullDay)!;
        day.Remove(bucket);
        Expenses(day).Add(ConfirmedLine());
        var stored = day.ToJsonString();

        RateConfirmRevision.IsConfirmOnly(FullDay, stored, allowServerPlaceMarks: true)
            .Should().BeTrue("IsConfirmOnly alone treats a part the document leaves out as unchanged");
        RateConfirmRevision.LeavesVerificationStanding(FullDay, stored)
            .Should().BeFalse($"'{bucket}' is gone from the stored version: a material change");
    }

    [Fact]
    public void D1_a_changed_key_or_the_exact_current_version_plus_the_confirm()
    {
        var changed = (JsonObject)JsonNode.Parse(FullDay)!;
        changed["irrigation"]![0]!["durationHours"] = 3;
        Expenses(changed).Add(ConfirmedLine());
        RateConfirmRevision.LeavesVerificationStanding(FullDay, changed.ToJsonString()).Should().BeFalse("a changed key");

        var exact = RateConfirmRevision.CurrentPlusNewLines(FullDay, Revised(d => Expenses(d).Add(ConfirmedLine())));
        RateConfirmRevision.LeavesVerificationStanding(FullDay, exact).Should().BeTrue("the current version plus the confirm, nothing else");

        // The server's own place marks on the new line are allowed.
        var placed = (JsonObject)JsonNode.Parse(FullDay)!;
        var line = ConfirmedLine();
        line["placeKind"] = "unclear";
        Expenses(placed).Add(line);
        RateConfirmRevision.LeavesVerificationStanding(FullDay, placed.ToJsonString()).Should().BeTrue();

        // A key added at the top: not standing.
        var added = (JsonObject)JsonNode.Parse(FullDay)!;
        Expenses(added).Add(ConfirmedLine());
        added["observations"] = new JsonArray(new JsonObject { ["id"] = "o-1", ["text"] = "रोग" });
        RateConfirmRevision.LeavesVerificationStanding(FullDay, added.ToJsonString()).Should().BeFalse();
    }

    private static readonly HashSet<string> NoneIntroduced = new(StringComparer.Ordinal);

    [Fact]
    public void D2_a_kept_mark_whose_machine_line_is_gone_is_an_orphan_of_machinery_only()
    {
        // The maker's voice correction replaced m-1 by m-9; the confirm on m-1 was kept as stored.
        var replaced = ConfirmedWith(d => d["machinery"] = new JsonArray(new JsonObject { ["id"] = "m-9", ["type"] = "tractor", ["hoursUsed"] = 3 }));
        RateConfirmRevision.OrphanedBuckets(Obj(replaced), NoneIntroduced, _ => true).Should().BeEquivalentTo(new[] { "machinery" });
        RateConfirmRevision.OrphanedBuckets(Obj(Confirmed), NoneIntroduced, _ => true).Should().BeEmpty("m-1 still stands");

        // A NEW confirm for m-9 in the same document: the kept orphan blocks the machinery bucket (the new mark is not an orphan itself).
        var withNew = Obj(replaced);
        Expenses(withNew).Add(ConfirmedLine("e-rate-9", Mark(m => { m["forLineId"] = "m-9"; m["quantity"] = 3; m["estimate"] = 2700; }), 2700m));
        var introduced = new HashSet<string>(StringComparer.Ordinal) { "e-rate-9" };
        RateConfirmRevision.OrphanedBuckets(withNew, introduced, _ => true).Should().BeEquivalentTo(new[] { "machinery" });

        // The mark changer removes the orphaned confirmed line in the same revision: no orphan left.
        Expenses(withNew).RemoveAt(1); // e-rate-1 (the m-1 confirm)
        RateConfirmRevision.OrphanedBuckets(withNew, introduced, _ => true).Should().BeEmpty();
    }

    [Fact]
    public void D2_a_kept_labour_mark_whose_row_is_not_of_this_log_is_an_orphan_of_labour_and_does_not_block_machinery()
    {
        const string crew = "50000000-0000-0000-0000-000000000001";
        var labourMark = Mark(m =>
        {
            m["forBucket"] = "labour"; m["forLineId"] = crew; m["basis"] = "PerDay";
            m["quantity"] = 1; m["quantityFrom"] = "oneDay"; m["people"] = 8; m["rateAmount"] = 350; m["estimate"] = 2800;
        });
        var labourLine = ConfirmedLine("e-rate-l", labourMark, 2800m);
        labourLine["category"] = "Labour";
        var document = Obj(Revised(d => Expenses(d).Add(labourLine)));

        RateConfirmRevision.OrphanedBuckets(document, NoneIntroduced, id => id == crew).Should().BeEmpty("the crew is a row of this log");
        var orphans = RateConfirmRevision.OrphanedBuckets(document, NoneIntroduced, _ => false);
        orphans.Should().BeEquivalentTo(new[] { "labour" });
        orphans.Should().NotContain("machinery", "an orphan in the other bucket does not block a machine confirm");
    }

    [Fact]
    public void A_locked_editors_carried_prices_keep_the_stored_mark()
    {
        var logId = Guid.NewGuid();
        var confirmed = Revised(d => Expenses(d).Add(ConfirmedLine()));
        // His copy changed the mark's estimate: a locked editor's prices (and the mark with them) are the record's.
        var his = Revised(d => Expenses(d).Add(ConfirmedLine(mark: Mark(m => m["estimate"] = 5))));
        var kept = RecordMoneyLines.CarryPricesForward(logId, confirmed, his);
        using var doc = JsonDocument.Parse(kept);
        doc.RootElement.GetProperty("activityExpenses")[1].GetProperty("rateConfirmed").GetProperty("estimate").GetInt32().Should().Be(1800);
    }
}
