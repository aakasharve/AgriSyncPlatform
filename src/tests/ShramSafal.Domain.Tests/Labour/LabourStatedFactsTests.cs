// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, "L6 contract hardening", server half; audit 29 Nov findings D6 and D7)
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Labour;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Labour;

/// <summary>
/// Register S6 (audit 29 Nov, findings D6 and D7). A labour row states five things beside its counts that the phone's own row held and the first
/// sync used to lose: HIS phrase for the row (<c>sourceText</c>), the mark the server's check put on it (<c>provenanceVerified</c>), the gender word,
/// and a rate beside what it is charged per (<c>rate</c> + <c>rateBasis</c>). These tests pin, without a database: the two vocabularies, the entity,
/// the factory, the wire reader and its refusal sentences (word for word), the DTO (written only when set), the read rules (a rate is a wage; a phrase
/// naming money goes whole) and the words gate for the phrase. The write and the read-back through Postgres, the migration's Down refusal and the
/// erasure of the phrase are in <c>LabourStatedFactsRoundTripRealPostgresTests</c>, <c>LabourStatedFieldsMigrationRealPostgresTests</c> and
/// <c>ErasureWorkerAnonymizationTest</c> (Sync.IntegrationTests) - written, gated by the CTO.
/// </summary>
public sealed class LabourStatedFactsTests
{
    private static readonly JsonSerializerOptions WireOptions = new(JsonSerializerDefaults.Web);
    private static readonly Guid FarmA = Guid.Parse("a1000000-0000-0000-0000-00000000000a");
    private static readonly Guid Speaker = Guid.Parse("30000000-0000-0000-0000-000000000003");
    private static readonly Guid Reader = Guid.Parse("20000000-0000-0000-0000-000000000002");
    private static readonly Guid Owner = Guid.Parse("10000000-0000-0000-0000-000000000001");
    private static readonly Guid RowId = Guid.Parse("eeeeeeee-2222-2222-2222-222222222222");

    // ── vocabularies ─────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("per_person_day", "per_person_day")]
    [InlineData("PER PERSON DAY", "per_person_day")]
    [InlineData("per-person-day", "per_person_day")]
    [InlineData("perpersonday", "per_person_day")]
    [InlineData("per_vine", "per_vine")]
    [InlineData("Per Vine", "per_vine")]
    [InlineData("per_row", "per_row")]
    [InlineData("per_acre", "per_acre")]
    [InlineData("lump_sum", "lump_sum")]
    [InlineData("Lump Sum", "lump_sum")]
    public void A_rate_basis_word_is_read_into_the_one_spelling(string said, string expected) =>
        LabourRateBasis.Normalize(said).Should().Be(expected);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_or_missing_basis_is_not_stated_and_stays_null(string? said) =>
        LabourRateBasis.Normalize(said).Should().BeNull();

    [Theory]
    [InlineData("daily")]
    [InlineData("per_hectare")]
    [InlineData("per hectare")]
    [InlineData("₹/वेल")]
    [InlineData("123")]
    [InlineData("other")]
    [InlineData("OTHER")]
    public void A_basis_that_was_stated_but_the_server_cannot_read_is_stored_as_other_never_lost_as_blank_and_never_guessed(string said) =>
        LabourRateBasis.Normalize(said).Should().Be("other");

    [Fact]
    public void The_rate_basis_list_is_the_five_words_of_the_phone_and_the_prompt_and_other_is_a_stored_value_only()
    {
        LabourRateBasis.All.Should().Equal("per_person_day", "per_vine", "per_row", "per_acre", "lump_sum");
        LabourRateBasis.All.Should().NotContain(LabourRateBasis.Other, "the phone and the prompt are never asked to send it");
        LabourRateBasis.Other.Should().Be("other");
        LabourRateBasis.Normalize(LabourRateBasis.Other).Should().Be("other", "other is stable when it is read back and normalised again");
    }

    // ── fix round 1 (finding 2 + 3): ONE rule for whether a stated rate is also the per-person wage ─────

    /// <summary>
    /// The shared table. The same rows are run through the rule itself, through the factory every writer builds a labour row with, through the
    /// voice path (LedgerDerivationServiceTests) and through the push path (LabourRateRuleOnBothWritersTests): two writers, one rule.
    /// (stated wage, stated rate, stated basis word, expected stored wage, expected stored basis)
    /// </summary>
    public static TheoryData<decimal?, decimal?, string?, decimal?, string?> RateRuleTable => new()
    {
        { null, 400m, "per_person_day", 400m, "per_person_day" },
        { null, 400m, "Per Person Day", 400m, "per_person_day" },
        { null, 400m, null, 400m, null },                 // no basis said: the legacy reading every shipped phone and the manual form rely on (P11)
        { null, 400m, "", 400m, null },
        { null, 400m, "   ", 400m, null },
        { null, 5m, "per_vine", null, "per_vine" },       // a rate per vine is not a day wage (P7)
        { null, 40m, "per_row", null, "per_row" },
        { null, 1500m, "per_acre", null, "per_acre" },
        { null, 9000m, "lump_sum", null, "lump_sum" },
        { null, 400m, "daily", null, "other" },           // said but not understood: NEVER a per-person wage, and not lost as blank
        { null, 400m, "per hectare", null, "other" },
        { null, 400m, "other", null, "other" },
        { 350m, 1500m, "per_acre", 350m, "per_acre" },    // a stated wage wins; the acre rate stays its own
        { 350m, 400m, "daily", 350m, "other" },
        { 350m, null, null, 350m, null },
        { null, null, "per_vine", null, "per_vine" },     // a basis with no rate: the basis is kept, there is no wage
        { null, 0m, null, null, null },                   // a rate of 0 or less is "not stated", never a wage
        { null, -3m, "per_person_day", null, "per_person_day" },
        { null, null, null, null, null },
    };

    [Theory]
    [MemberData(nameof(RateRuleTable))]
    public void The_one_rule_decides_whether_a_stated_rate_is_also_the_wage(
        decimal? wage, decimal? rate, string? basis, decimal? expectedWage, string? expectedBasis)
    {
        LabourRateBasis.WageFrom(wage, rate, basis).Should().Be(expectedWage);
        LabourRateBasis.Normalize(basis).Should().Be(expectedBasis);
    }

    [Theory]
    [MemberData(nameof(RateRuleTable))]
    public void The_factory_every_writer_builds_a_labour_row_with_applies_that_same_rule(
        decimal? wage, decimal? rate, string? basis, decimal? expectedWage, string? expectedBasis)
    {
        var row = Row(wagePerPerson: wage, rate: rate, rateBasis: basis);

        row.WagePerPerson.Should().Be(expectedWage);
        row.RateBasis.Should().Be(expectedBasis);
        row.Rate.Should().Be(rate is > 0m ? rate : null, "the rate itself is stored as stated beside the wage, whatever the wage is");
        row.TotalCost.Should().BeNull("a rate is never multiplied into a total");
    }

    [Theory]
    [InlineData("Female", "female")]
    [InlineData(" MIXED ", "mixed")]
    [InlineData("male", "male")]
    [InlineData("unknown", "unknown")]
    public void A_gender_word_is_read_into_the_one_spelling(string said, string expected) =>
        LabourGender.Normalize(said).Should().Be(expected);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("woman")]
    [InlineData("बायका")]
    public void A_gender_word_that_is_not_one_of_the_four_is_not_guessed_at(string? said) =>
        LabourGender.Normalize(said).Should().BeNull();

    // ── entity and factory ───────────────────────────────────────────────────────────────

    private static LabourAssignment Row(
        string? sourceText = null, bool? provenanceVerified = null, string? gender = null, decimal? rate = null, string? rateBasis = null,
        decimal? wagePerPerson = null, decimal? totalCost = null) =>
        LabourAssignmentFactory.FromParsed(
            id: RowId,
            dailyLogId: Guid.NewGuid(),
            engagementType: LabourEngagementType.Hired,
            maleCount: null,
            femaleCount: 4,
            workerCount: null,
            wagePerPerson: wagePerPerson,
            contractUnit: null,
            contractQuantity: null,
            totalCost: totalCost,
            linkedActivityId: null,
            createdAtUtc: new DateTime(2026, 12, 6, 6, 0, 0, DateTimeKind.Utc),
            time: LabourTime.ServerAssumed(),
            sourceText: sourceText,
            provenanceVerified: provenanceVerified,
            gender: gender,
            rate: rate,
            rateBasis: rateBasis);

    [Fact]
    public void A_row_that_states_none_of_the_five_keeps_all_five_null()
    {
        var row = Row();

        row.SourceText.Should().BeNull();
        row.ProvenanceVerified.Should().BeNull();
        row.Gender.Should().BeNull();
        row.Rate.Should().BeNull();
        row.RateBasis.Should().BeNull();
    }

    [Fact]
    public void A_row_keeps_what_it_states_beside_its_counts_and_never_folds_the_rate_into_the_wage()
    {
        var row = Row(sourceText: "  चार बायका, प्रति वेल पाच रुपये  ", provenanceVerified: true, gender: "Female", rate: 5m, rateBasis: "per_vine");

        row.SourceText.Should().Be("चार बायका, प्रति वेल पाच रुपये", "his phrase is kept, trimmed, never rewritten");
        row.ProvenanceVerified.Should().BeTrue();
        row.Gender.Should().Be("female");
        row.Rate.Should().Be(5m);
        row.RateBasis.Should().Be("per_vine");
        row.WagePerPerson.Should().BeNull("a rate per vine is not a wage per person");
        row.TotalCost.Should().BeNull("rate x count is never a total (no-multiply)");
    }

    [Fact]
    public void A_failed_provenance_check_is_kept_as_false_never_as_not_stated()
    {
        Row(provenanceVerified: false).ProvenanceVerified.Should().BeFalse();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_phrase_is_not_stored_as_a_phrase(string? blank) => Row(sourceText: blank).SourceText.Should().BeNull();

    [Theory]
    [InlineData(0)]
    [InlineData(-3)]
    public void A_rate_that_is_not_a_positive_amount_is_not_stored(int said) => Row(rate: said).Rate.Should().BeNull();

    [Fact]
    public void A_gender_word_the_server_does_not_model_is_kept_as_not_stated_rather_than_stored_wrong()
    {
        var row = Row(gender: "woman");

        row.Gender.Should().BeNull();
    }

    [Fact]
    public void A_basis_word_the_server_does_not_model_is_stored_as_other_so_the_rate_is_never_read_as_a_day_wage()
    {
        var row = Row(rate: 400m, rateBasis: "daily");

        row.RateBasis.Should().Be("other", "a basis WAS stated; blank would be read as the legacy per-person wage");
        row.Rate.Should().Be(400m, "the number he said is kept");
        row.WagePerPerson.Should().BeNull("a rate with a basis nobody could read is not a per-person wage");
    }

    // ── the wire reader: tolerant of a missing key, loud about a wrong kind ──────────────

    private static JsonElement Payload(string json) => JsonDocument.Parse(json).RootElement.Clone();

    [Fact]
    public void The_wire_reader_reads_the_five_keys_by_the_rows_own_id_whatever_the_key_case()
    {
        var read = LabourStatedFields.ReadAll(Payload($$"""
            {"labour":[{"labourAssignmentId":"{{RowId}}","SourceText":"चार बायका","provenanceVerified":false,"gender":"female","rate":5,"rateBasis":"per_vine"}]}
            """));

        var stated = read[RowId];
        stated.SourceText.Should().Be("चार बायका");
        stated.ProvenanceVerified.Should().BeFalse();
        stated.Gender.Should().Be("female");
        stated.Rate.Should().Be(5m);
        stated.RateBasis.Should().Be("per_vine");
    }

    [Fact]
    public void A_row_stating_none_and_a_row_with_no_id_are_not_in_the_reading()
    {
        var read = LabourStatedFields.ReadAll(Payload($$"""
            {"labour":[{"labourAssignmentId":"{{RowId}}","count":3},{"sourceText":"no id","rate":4}]}
            """));

        read.Should().BeEmpty();
        LabourStatedFields.ReadAll(Payload("""{"workDate":"2026-12-06"}""")).Should().BeEmpty("a payload with no labour has nothing to read");
    }

    [Fact]
    public void An_old_phone_that_sends_none_of_the_keys_is_accepted_untouched()
    {
        LabourStatedFields.Problem(Payload($$"""
            {"labour":[{"labourAssignmentId":"{{RowId}}","count":3,"wagePerPerson":400}]}
            """)).Should().BeNull();
    }

    [Fact]
    public void A_null_for_any_of_the_five_is_the_same_as_not_sent()
    {
        LabourStatedFields.Problem(Payload($$"""
            {"labour":[{"labourAssignmentId":"{{RowId}}","sourceText":null,"provenanceVerified":null,"gender":null,"rate":null,"rateBasis":null}]}
            """)).Should().BeNull();
    }

    [Theory]
    [InlineData("""{"labour":[{"sourceText":5}]}""", "create_daily_log labour[].sourceText must be a string of at most 2000 characters.")]
    [InlineData("""{"labour":[{"provenanceVerified":"yes"}]}""", "create_daily_log labour[].provenanceVerified must be a boolean.")]
    [InlineData("""{"labour":[{"gender":1}]}""", "create_daily_log labour[].gender must be a string.")]
    [InlineData("""{"labour":[{"rate":"five"}]}""", "create_daily_log labour[].rate must be a number.")]
    [InlineData("""{"labour":[{"rateBasis":{"unit":"vine"}}]}""", "create_daily_log labour[].rateBasis must be a string.")]
    public void A_wrong_kind_is_refused_in_these_exact_words(string payload, string sentence) =>
        LabourStatedFields.Problem(Payload(payload)).Should().Be(sentence);

    [Fact]
    public void A_phrase_over_the_cap_is_refused_whole_never_cut_short()
    {
        var atTheCap = new string('अ', LabourAssignmentFactory.MaxSourceTextLength);
        var overTheCap = atTheCap + "अ";

        LabourStatedFields.Problem(Payload($$"""{"labour":[{"sourceText":"{{atTheCap}}"}]}""")).Should().BeNull();
        LabourStatedFields.Problem(Payload($$"""{"labour":[{"sourceText":"{{overTheCap}}"}]}"""))
            .Should().Be("create_daily_log labour[].sourceText must be a string of at most 2000 characters.");
    }

    [Fact]
    public void A_wrong_kind_in_the_reading_is_ignored_the_refusal_above_is_what_stops_the_save()
    {
        LabourStatedFields.ReadAll(Payload($$"""
            {"labour":[{"labourAssignmentId":"{{RowId}}","sourceText":5,"rate":"five","rateBasis":"per_acre"}]}
            """))[RowId].Should().BeEquivalentTo(new LabourStatedFields(null, null, null, null, "per_acre"));
    }

    // ── the DTO: each of the five written ONLY when set (old phones see the same bytes) ──

    private static LabourEngagementDto Dto(
        decimal? wage = null, string? sourceText = null, bool? verified = null, string? gender = null, decimal? rate = null, string? basis = null,
        decimal? total = null) =>
        new(RowId, Guid.NewGuid(), "Hired", 4, null, 4, wage, null, null, total, 8m, "Assumed", null, null, null, [], DateTime.UtcNow, null, [],
            SourceText: sourceText, ProvenanceVerified: verified, Gender: gender, Rate: rate, RateBasis: basis);

    [Fact]
    public void A_row_that_states_none_of_the_five_writes_none_of_the_five_keys()
    {
        var keys = JsonDocument.Parse(JsonSerializer.Serialize(Dto(), WireOptions)).RootElement.EnumerateObject().Select(p => p.Name).ToList();

        keys.Should().NotContain(["sourceText", "provenanceVerified", "gender", "rate", "rateBasis"]);
    }

    [Fact]
    public void A_row_that_states_them_writes_them_beside_the_wage_never_inside_it()
    {
        var json = JsonDocument.Parse(JsonSerializer.Serialize(
            Dto(wage: null, sourceText: "चार बायका", verified: false, gender: "female", rate: 5m, basis: "per_vine"), WireOptions)).RootElement;

        json.GetProperty("sourceText").GetString().Should().Be("चार बायका");
        json.GetProperty("provenanceVerified").GetBoolean().Should().BeFalse("a failed check is written as false, not left out");
        json.GetProperty("gender").GetString().Should().Be("female");
        json.GetProperty("rate").GetDecimal().Should().Be(5m);
        json.GetProperty("rateBasis").GetString().Should().Be("per_vine");
        json.GetProperty("wagePerPerson").ValueKind.Should().Be(JsonValueKind.Null, "the rate per vine is not the wage per person");
    }

    [Fact]
    public void The_one_projection_site_reads_the_five_back_exactly_as_stored()
    {
        var dto = Row(sourceText: "चार बायका", provenanceVerified: true, gender: "female", rate: 5m, rateBasis: "per_vine").ToDto([]);

        dto.SourceText.Should().Be("चार बायका");
        dto.ProvenanceVerified.Should().BeTrue();
        dto.Gender.Should().Be("female");
        dto.Rate.Should().Be(5m);
        dto.RateBasis.Should().Be("per_vine");
        dto.WagePerPerson.Should().BeNull();
        dto.TotalCost.Should().BeNull();
    }

    // ── the read rules: a rate is a wage; a phrase that names money goes whole ───────────

    private static FarmReadScope Scope(FarmPermission bits) =>
        FarmReadScope.Of(FarmA, new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, bits, LabourGrant: false, AccessChangedAtUtc: null), DateTime.UtcNow)!;

    private static DailyLogDto Record(params LabourEngagementDto[] rows)
    {
        using var doc = JsonDocument.Parse("""{"schema":1}""");
        return new DailyLogDto(
            Guid.NewGuid(), FarmA, null, null, Speaker, new DateOnly(2026, 12, 6), null, DateTime.UtcNow, DateTime.UtcNow, null, null,
            [], [], "Farm", [], Labour: rows.ToList(), Content: new LogContentDto(1, 1, doc.RootElement.Clone()));
    }

    [Fact]
    public void A_reader_who_may_not_see_wages_gets_neither_the_rate_nor_its_basis_and_is_told_a_wage_was_withheld()
    {
        var withheld = ReadScopeProjection.Record(
            Record(Dto(rate: 5m, basis: "per_vine", gender: "female", verified: true)), Scope(FarmPermission.SeeMoney), Reader).Labour![0];

        withheld.Rate.Should().BeNull();
        withheld.RateBasis.Should().BeNull();
        withheld.WageWithheld.Should().BeTrue("a rate was stated and is withheld by rule, and the row says so");
        withheld.Gender.Should().Be("female", "a gender word and the provenance mark are not money");
        withheld.ProvenanceVerified.Should().BeTrue();
    }

    [Fact]
    public void A_reader_who_may_see_wages_gets_the_rate_beside_its_basis()
    {
        var seen = ReadScopeProjection.Record(
            Record(Dto(rate: 5m, basis: "per_vine")), Scope(FarmPermission.SeeMoney | FarmPermission.SeeWages), Reader);

        seen.Labour![0].Rate.Should().Be(5m);
        seen.Labour![0].RateBasis.Should().Be("per_vine");
        seen.Labour![0].WageWithheld.Should().BeNull();
    }

    [Fact]
    public void A_row_that_stated_no_rate_and_no_wage_is_not_marked_withheld()
    {
        ReadScopeProjection.Record(Record(Dto(gender: "female")), Scope(FarmPermission.SeeMoney), Reader).Labour![0].WageWithheld.Should().BeNull();
    }

    [Fact]
    public void His_phrase_for_a_row_that_names_money_is_taken_out_whole_for_a_reader_who_may_not_see_wages()
    {
        var plain = ReadScopeProjection.Record(Record(Dto(sourceText: "चार बायका")), Scope(FarmPermission.SeeMoney), Reader).Labour![0];
        var money = ReadScopeProjection.Record(Record(Dto(sourceText: "चार बायका, चारशे रुपये रोज")), Scope(FarmPermission.SeeMoney), Reader).Labour![0];

        plain.SourceText.Should().Be("चार बायका");
        money.SourceText.Should().BeNull("a phrase that itself names an amount is withheld whole, never half-hidden");
    }

    // ── fix round 1 (finding 1): an amount in his words, said as number words with no money marker ─────────

    // Number words and no rupee marker: no regex can tell "पाच" (five) here from a count. The row's own stated money is what gives it away.
    private const string AmountInNumberWords = "चार बायका, प्रति वेल पाच";

    private static LabourEngagementDto? PhraseSeenBy(Guid reader, FarmReadScope? scope, LabourEngagementDto row, params LabourEngagementDto[] others) =>
        ReadScopeProjection.Record(Record([row, .. others]), scope, reader).Labour!.First(l => l.LabourAssignmentId == row.LabourAssignmentId);

    [Theory]
    [InlineData(5, null, null)]   // a rate per vine
    [InlineData(null, 400, null)] // a per-person wage
    [InlineData(null, null, 1600)] // a stated total
    public void A_phrase_with_an_amount_in_number_words_is_withheld_from_a_reader_who_may_not_see_wages_when_the_row_states_money(
        int? rate, int? wage, int? total)
    {
        var row = Dto(rate: rate, basis: rate is null ? null : "per_vine", wage: wage, total: total, sourceText: AmountInNumberWords);

        var seen = PhraseSeenBy(Reader, Scope(FarmPermission.SeeMoney), row)!;

        seen.SourceText.Should().BeNull("the row states money and he may not see wages: his phrase may hold the amount, and goes whole");
        seen.Rate.Should().BeNull();
        seen.WagePerPerson.Should().BeNull();
    }

    [Fact]
    public void A_reader_with_no_scope_at_all_fails_closed_the_phrase_of_a_row_that_states_money_is_withheld()
    {
        PhraseSeenBy(Reader, null, Dto(rate: 5m, basis: "per_vine", sourceText: AmountInNumberWords))!.SourceText.Should().BeNull();
    }

    [Fact]
    public void A_reader_who_may_see_wages_the_speaker_and_the_primary_owner_keep_the_phrase_whole()
    {
        var row = Dto(rate: 5m, basis: "per_vine", sourceText: AmountInNumberWords);

        PhraseSeenBy(Reader, Scope(FarmPermission.SeeMoney | FarmPermission.SeeWages), row)!.SourceText.Should().Be(AmountInNumberWords, "sees wages");
        PhraseSeenBy(Speaker, Scope(FarmPermission.SeeMoney), row)!.SourceText.Should().Be(AmountInNumberWords, "the speaker: his own record, his own words");
        PhraseSeenBy(Owner, Scope(FarmPermission.SeeMoney | FarmPermission.SeeWages), row)!.SourceText.Should().Be(AmountInNumberWords, "the primary owner sees money and wages");
    }

    [Fact]
    public void A_phrase_of_a_row_that_states_no_money_on_a_record_that_states_none_is_kept()
    {
        var seen = PhraseSeenBy(Reader, Scope(FarmPermission.SeeMoney), Dto(sourceText: "चार बायका, खुरपणी", gender: "female"))!;

        seen.SourceText.Should().Be("चार बायका, खुरपणी");
    }

    [Fact]
    public void Money_stated_on_another_row_of_the_record_also_withholds_this_rows_phrase_as_the_record_words_are_withheld()
    {
        var plain = Dto(sourceText: "रवी आणि सीता, दोघांना पाचशे") with { LabourAssignmentId = Guid.NewGuid() };
        var priced = Dto(rate: 5m, basis: "per_vine", sourceText: "चार बायका");

        var seen = PhraseSeenBy(Reader, Scope(FarmPermission.SeeMoney), plain, priced)!;

        seen.SourceText.Should().BeNull("the record states money and he may not see wages, so none of its words reach him (as for the content's words)");
    }

    [Fact]
    public void A_phrase_withheld_for_money_is_reported_on_the_record_the_same_way_its_other_words_are()
    {
        var record = ReadScopeProjection.Record(
            Record(Dto(rate: 5m, basis: "per_vine", sourceText: AmountInNumberWords)), Scope(FarmPermission.SeeMoney), Reader);

        record.WordsWithheldForMoney.Should().BeTrue();
    }

    [Fact]
    public void A_stated_rate_or_a_phrase_naming_money_makes_the_record_a_money_record()
    {
        MoneyMention.InRecord(Record(Dto(rate: 5m, basis: "per_acre"))).Should().BeTrue();
        MoneyMention.InRecord(Record(Dto(sourceText: "चारशे रुपये रोज"))).Should().BeTrue();
        MoneyMention.InRecord(Record(Dto(sourceText: "चार बायका", gender: "female"))).Should().BeFalse();
    }

    // ── the words gate for his phrase (the pull's one rule) ──────────────────────────────

    private static DailyLog Log() =>
        DailyLog.Create(Guid.NewGuid(), new FarmId(FarmA), Guid.NewGuid(), Guid.NewGuid(), new UserId(Speaker),
            new DateOnly(2026, 12, 6), null, null, DateTime.UtcNow);

    private static IReadOnlyDictionary<Guid, FarmAccess?> Seat(AppRole role, bool registrant = false, FarmPermission? bits = null) =>
        new Dictionary<Guid, FarmAccess?> { [FarmA] = new FarmAccess(role, MembershipStatus.Active, registrant, bits, LabourGrant: false, AccessChangedAtUtc: null) };

    [Fact]
    public void Only_the_speaker_the_primary_owner_and_a_confirm_records_holder_may_hear_the_phrase()
    {
        var log = Log();
        var now = DateTime.UtcNow;

        PullSyncChangesHandler.MayHearWords(Speaker, log, Seat(AppRole.Worker), now).Should().BeTrue("the speaker hears his own words");
        PullSyncChangesHandler.MayHearWords(Owner, log, Seat(AppRole.Mukadam, registrant: true), now).Should().BeTrue("the primary owner");
        PullSyncChangesHandler.MayHearWords(Reader, log, Seat(AppRole.Mukadam, bits: FarmPermission.ConfirmRecords), now).Should().BeTrue("a confirm-records holder");
        PullSyncChangesHandler.MayHearWords(Reader, log, Seat(AppRole.Mukadam), now).Should().BeFalse("a seat that only sees the numbers");
        PullSyncChangesHandler.MayHearWords(Reader, log, new Dictionary<Guid, FarmAccess?>(), now).Should().BeFalse("not a member of the farm");
        PullSyncChangesHandler.MayHearWords(Guid.Empty, log, Seat(AppRole.Mukadam, registrant: true), now).Should().BeFalse("no reader at all");
    }
}
