// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
//
// POST /user/auth/consent-check, the handler on doubles. The five rules of the plan, in order:
//   1 pilot codes off -> "not known" for every number, and nothing is read;
//   2 at most 10 checks per client address per hour, in memory only;
//   3 the person is found by the normalised number; no person -> "not known";
//   4 the ledger reader names the version (the ledger rules themselves are proven on real Postgres in
//     ShramSafal.Sync.IntegrationTests/Consent/ConsentOnFileReaderTests.cs);
//   5 nothing is stored (the handler has no writer at all; the real-database proof is A_check_writes_no_row).
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using User.Application.Ports;
using User.Application.UseCases.Auth.ConsentCheck;
using UserDomainTests.Pilot;
using Xunit;

namespace UserDomainTests.Auth;

public sealed class ConsentCheckHandlerTests
{
    private const string Current = "core-notice-2026-12-01";
    private const string Older = "core-notice-2026-08-16";
    private const string ClientA = "ip:203.0.113.7";

    private static readonly string[] Asked = [Current, Older];

    private sealed class World
    {
        public World(bool gateOn = true, bool withReader = true)
        {
            Pilot = new PilotWorld(gateOn);
            Handler = new ConsentCheckHandler(Pilot.Users, Checks, Pilot.Clock, Pilot.Gate, withReader ? Ledger : null);
        }

        public PilotWorld Pilot { get; }
        public FakeConsentOnFile Ledger { get; } = new();
        public FakeCheckLog Checks { get; } = new();
        public ConsentCheckHandler Handler { get; }

        /// <summary>A person the server knows, whose ledger (as the reader sees it) names <paramref name="agreed"/>.</summary>
        public (string Phone, UserId Id) Person(string phone, string? agreed)
        {
            Pilot.Users.Know(phone);
            var id = Pilot.Users.ByPhone[phone].Id;
            if (agreed is not null)
            {
                Ledger.Agreed[id.Value] = agreed;
            }

            return (phone, id);
        }

        public Task<Result<ConsentCheckResult>> CheckAsync(string phone, IReadOnlyList<string>? versions = null, string? client = ClientA) =>
            Handler.HandleAsync(new ConsentCheckCommand(phone, versions ?? Asked, client));
    }

    [Fact]
    public async Task Linked_granted_consent_for_an_asked_version_answers_that_version()
    {
        var w = new World();
        var (phone, id) = w.Person("9876500001", Current);

        var result = await w.CheckAsync("+91 98765 00001");

        result.IsSuccess.Should().BeTrue();
        result.Value!.AgreedVersion.Should().Be(Current);
        var ask = w.Ledger.Asks.Should().ContainSingle().Subject;
        ask.UserId.Should().Be(id.Value, "the ledger is read for the person the NORMALISED number names ({0})", phone);
        ask.Versions.Should().BeEquivalentTo(Asked, "with exactly the versions asked");
    }

    [Fact]
    public async Task A_version_not_asked_answers_not_known()
    {
        var w = new World();
        w.Person("9876500002", Older);

        var result = await w.CheckAsync("9876500002", [Current]);

        result.IsSuccess.Should().BeTrue();
        result.Value!.AgreedVersion.Should().BeNull("he agreed to a wording the phone did not ask about");
    }

    [Fact]
    public async Task A_reader_answer_outside_the_asked_list_is_never_passed_on()
    {
        // Defence in depth: even a reader that names some other version cannot make the server say "yes" to a wording not asked.
        var w = new World();
        var (_, id) = w.Person("9876500003", null);
        w.Ledger.Agreed[id.Value] = "core-notice-1999-01-01";
        w.Ledger.IgnoreAskedList = true;

        var result = await w.CheckAsync("9876500003", [Current]);

        result.Value!.AgreedVersion.Should().BeNull();
    }

    [Fact]
    public async Task A_person_with_nothing_on_file_answers_not_known()
    {
        // An unlinked acceptance, a later withdrawal or no row at all: the reader names nothing (proven on real Postgres).
        var w = new World();
        w.Person("9876500004", null);

        var result = await w.CheckAsync("9876500004");

        result.IsSuccess.Should().BeTrue();
        result.Value!.AgreedVersion.Should().BeNull();
    }

    [Fact]
    public async Task Unknown_number_answers_not_known_with_the_same_shape()
    {
        var w = new World();
        var (_, _) = w.Person("9876500005", Current);

        var unknown = await w.CheckAsync("9876599999");
        var known = await w.CheckAsync("9876500005");

        unknown.IsSuccess.Should().BeTrue("an unknown number is not an error: it gets the same answer as a person who never agreed");
        unknown.Value.Should().BeOfType<ConsentCheckResult>().And.BeEquivalentTo(new ConsentCheckResult(null));
        known.Value.Should().BeOfType<ConsentCheckResult>("the same type carries both answers");
        w.Ledger.Asks.Should().ContainSingle("no ledger read happens for a number that names nobody");
    }

    [Theory]
    [InlineData("9876500006")]
    [InlineData("9876599998")]
    public async Task Pilot_codes_off_answers_not_known_for_every_number(string phone)
    {
        var w = new World(gateOn: false);
        w.Person("9876500006", Current);
        var existsBefore = w.Pilot.Users.ExistsCalls;

        var result = await w.CheckAsync(phone);

        result.IsSuccess.Should().BeTrue();
        result.Value!.AgreedVersion.Should().BeNull(
            "with pilot codes off, start-otp tells nothing about a number, so neither may this (D-223)");
        w.Pilot.Users.LookupCalls.Should().Be(0, "the user repository is never asked");
        w.Pilot.Users.ExistsCalls.Should().Be(existsBefore, "the user repository is never asked");
        w.Ledger.Asks.Should().BeEmpty("the ledger is never read");
        w.Checks.Entries.Should().BeEmpty("nothing is counted either: the answer is the same for every caller");
    }

    [Fact]
    public async Task Over_the_budget_is_refused_429()
    {
        var w = new World();
        w.Person("9876500007", Current);

        for (var i = 0; i < ConsentCheckHandler.MaxChecksPerWindow; i++)
        {
            (await w.CheckAsync("9876500007")).IsSuccess.Should().BeTrue($"check {i + 1} is within the budget");
        }

        var asksBefore = w.Ledger.Asks.Count;
        var refused = await w.CheckAsync("9876500007");

        refused.IsFailure.Should().BeTrue();
        refused.Error.Code.Should().Be("consent_check.rate_limited");
        w.Ledger.Asks.Should().HaveCount(asksBefore, "a refused check reads nothing");

        // Another address keeps its own budget; the window is one hour.
        (await w.CheckAsync("9876500007", client: "ip:198.51.100.9")).IsSuccess.Should().BeTrue();
        w.Pilot.Now = w.Pilot.Now.Add(ConsentCheckHandler.CheckWindow).AddSeconds(1);
        (await w.CheckAsync("9876500007")).IsSuccess.Should().BeTrue("the oldest checks have aged out of the hour");
    }

    [Fact]
    public async Task A_request_with_no_client_address_shares_one_budget()
    {
        var w = new World();

        for (var i = 0; i < ConsentCheckHandler.MaxChecksPerWindow; i++)
        {
            await w.CheckAsync("9876500008", client: null);
        }

        (await w.CheckAsync("9876500008", client: "  ")).Error.Code.Should().Be("consent_check.rate_limited",
            "no address is one shared, stricter key, never no budget");
    }

    [Theory]
    [InlineData("12345")]
    [InlineData("abc")]
    [InlineData("1234567890123")]
    public async Task An_invalid_phone_is_a_validation_error_and_reads_nothing(string phone)
    {
        var w = new World();

        var result = await w.CheckAsync(phone);

        result.IsFailure.Should().BeTrue();
        result.Error.Kind.Should().Be(ErrorKind.Validation);
        result.Error.Code.Should().Be("consent_check.invalid_phone");
        result.Error.Description.Should().NotContain(phone, "the number never appears in a message or log");
        w.Checks.Entries.Should().BeEmpty();
        w.Pilot.Users.LookupCalls.Should().Be(0);
    }

    public static TheoryData<string[]> BadVersionLists => new()
    {
        Array.Empty<string>(),
        Enumerable.Range(0, ConsentCheckHandler.MaxNoticeVersions + 1).Select(i => $"v-{i}").ToArray(),
        new[] { new string('v', ConsentCheckHandler.MaxNoticeVersionLength + 1) },
        new[] { "  " },
    };

    [Theory]
    [MemberData(nameof(BadVersionLists))]
    public async Task A_version_list_outside_1_to_10_short_names_is_a_validation_error(string[] versions)
    {
        var w = new World();

        var result = await w.CheckAsync("9876500009", versions);

        result.IsFailure.Should().BeTrue();
        result.Error.Kind.Should().Be(ErrorKind.Validation);
        result.Error.Code.Should().Be("consent_check.invalid_notice_versions");
        w.Checks.Entries.Should().BeEmpty();
    }

    [Fact]
    public async Task A_missing_version_list_is_a_validation_error()
    {
        var w = new World();

        var result = await w.Handler.HandleAsync(new ConsentCheckCommand("9876500010", null, ClientA));

        result.Error.Code.Should().Be("consent_check.invalid_notice_versions");
    }

    [Fact]
    public async Task A_host_with_no_ledger_reader_answers_not_known()
    {
        // The hand-built hosts that wire the User context without the composition root's reader: fail closed (the page shows).
        var w = new World(withReader: false);
        w.Person("9876500011", Current);

        var result = await w.CheckAsync("9876500011");

        result.IsSuccess.Should().BeTrue();
        result.Value!.AgreedVersion.Should().BeNull();
    }

    // ── doubles ────────────────────────────────────────────────────────────────────────────────

    internal sealed class FakeConsentOnFile : IConsentOnFileReader
    {
        public Dictionary<Guid, string> Agreed { get; } = new();
        public List<(Guid UserId, HashSet<string> Versions)> Asks { get; } = [];
        public bool IgnoreAskedList { get; set; }

        public Task<string?> FindAgreedNoticeVersionAsync(UserId userId, IReadOnlyCollection<string> noticeVersions, CancellationToken ct = default)
        {
            Asks.Add((userId.Value, noticeVersions.ToHashSet()));
            if (!Agreed.TryGetValue(userId.Value, out var version))
            {
                return Task.FromResult<string?>(null);
            }

            return Task.FromResult<string?>(IgnoreAskedList || noticeVersions.Contains(version) ? version : null);
        }
    }

    internal sealed class FakeCheckLog : IConsentCheckLog
    {
        public List<(string Key, DateTime At)> Entries { get; } = [];

        public int CountSince(string clientKey, DateTime sinceUtc) => Entries.Count(e => e.Key == clientKey && e.At >= sinceUtc);

        public void Record(string clientKey, DateTime utcNow) => Entries.Add((clientKey, utcNow));
    }
}
