// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (voice live words, founder 28 Nov 2026)
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Ports.External;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.TrialSafety;

/// <summary>
/// <c>POST /shramsafal/ai/live-words</c> (the words shown while he speaks) over the real pipeline on real Postgres as the app role: the
/// same trial / plan gate as <c>/ai/voice-parse</c> (a refused farm costs no speech-to-text), only one phrase in the one format the
/// recorder writes, and every answer the phone must tell apart (words, busy, off, unavailable). The speech service itself is a fake:
/// no test here reaches Sarvam.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class LiveWordsRealPostgresTests(TrialSafetyDatabase db) : IClassFixture<TrialSafetyDatabase>
{
    [Fact]
    public async Task A_refused_farm_a_stranger_and_a_missing_farm_cost_no_speech_to_text_and_an_extension_opens_the_door()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        var fake = new FakeLiveWords { Reply = new LiveWordsResult(LiveWordsOutcome.Words, "आज पाच मजूर होते", 700) };
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake));
        using var client = app.GetTestClient();

        using (var expired = await PostAsync(client, owner, farm, Wav(3)))
        {
            var text = await expired.Content.ReadAsStringAsync();
            expired.StatusCode.Should().Be(HttpStatusCode.Forbidden, text);
            text.Should().Contain("entitlement.subscriptionexpired");
        }

        using (var stranger = await PostAsync(client, Guid.NewGuid(), farm, Wav(3)))
        {
            stranger.StatusCode.Should().Be(HttpStatusCode.Forbidden, "a non-member is refused by the farm scope");
            (await stranger.Content.ReadAsStringAsync()).Should().NotContain("entitlement.");
        }

        using (var noFarm = await PostAsync(client, owner, farm: null, Wav(3)))
        {
            noFarm.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            (await noFarm.Content.ReadAsStringAsync()).Should().Contain("farm_id is required");
        }

        fake.Calls.Should().Be(0, "no speech-to-text is bought for a refused request");

        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10));
        using var ok = await PostAsync(client, owner, farm, Wav(3), seq: 7);
        var body = await ok.Content.ReadAsStringAsync();
        ok.StatusCode.Should().Be(HttpStatusCode.OK, body);
        using var json = JsonDocument.Parse(body);
        json.RootElement.GetProperty("text").GetString().Should().Be("आज पाच मजूर होते");
        json.RootElement.GetProperty("seq").GetInt32().Should().Be(7);
        ok.Headers.GetValues("Server-Timing").Should().ContainSingle().Which.Should().Be("stt;dur=700");
        fake.Calls.Should().Be(1);
        fake.LastWavBytes.Should().Be(Wav(3).Length);
    }

    [Fact]
    public async Task Anything_but_one_short_phrase_in_the_recorders_own_format_is_refused_before_speech_to_text()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10));
        var fake = new FakeLiveWords { Reply = new LiveWordsResult(LiveWordsOutcome.Words, "x", 1) };
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake));
        using var client = app.GetTestClient();

        foreach (var (what, audio) in new (string, byte[])[]
        {
            ("not a WAV", Encoding.UTF8.GetBytes(new string('x', 5000))),
            ("longer than 12 s", Wav(13)),
            ("too short", Wav(0.1)),
            ("8 kHz", Wav(2, rate: 8000)),
        })
        {
            using var refused = await PostAsync(client, owner, farm, audio);
            refused.StatusCode.Should().Be(HttpStatusCode.BadRequest, what);
        }

        using (var noAudio = await PostAsync(client, owner, farm, audio: null))
        {
            noAudio.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }

        fake.Calls.Should().Be(0);
    }

    [Theory]
    [InlineData(LiveWordsOutcome.Quiet, HttpStatusCode.OK, null)]
    [InlineData(LiveWordsOutcome.Busy, HttpStatusCode.TooManyRequests, "ShramSafal.LiveWordsBusy")]
    [InlineData(LiveWordsOutcome.Unavailable, HttpStatusCode.ServiceUnavailable, "ShramSafal.LiveWordsUnavailable")]
    public async Task Each_outcome_has_its_own_answer_the_phone_can_tell_apart(LiveWordsOutcome outcome, HttpStatusCode status, string? code)
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10));
        var fake = new FakeLiveWords { Reply = LiveWordsResult.Of(outcome, 40) };
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake));
        using var client = app.GetTestClient();

        using var response = await PostAsync(client, owner, farm, Wav(2));

        var text = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(status, text);
        if (code is null)
        {
            JsonDocument.Parse(text).RootElement.GetProperty("text").GetString().Should().BeEmpty("a quiet phrase is an answer, not an error");
        }
        else
        {
            text.Should().Contain(code);
        }
    }

    [Fact]
    public async Task Switched_off_on_the_server_the_route_says_so_and_nothing_else_runs()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, _, owner) = await SeedExpiredFarmAsync(); // an expired farm: the "off" answer comes before the gate, so no farm is read
        var fake = new FakeLiveWords { IsEnabled = false };
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake));
        using var client = app.GetTestClient();

        using var response = await PostAsync(client, owner, farm, Wav(2));

        response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        (await response.Content.ReadAsStringAsync()).Should().Contain("ShramSafal.LiveWordsOff");
        fake.Calls.Should().Be(0);
    }

    /// <summary>
    /// Founder, 28 Nov 2026: no live words for the pilot. The REAL transcriber (no fake) with the shipped default
    /// (<c>Sarvam:LiveWordsEnabled</c> absent = false): the route says "off" before any farm or audio is read, so no speech-to-text
    /// runs. The "on" behaviour above is proven with a fake that is switched on explicitly (<see cref="FakeLiveWords.IsEnabled"/>).
    /// </summary>
    [Fact]
    public async Task By_default_the_real_server_has_live_words_switched_off()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10)); // the farm itself is open
        await using var app = await db.BuildHostAsync();
        using var client = app.GetTestClient();

        using var response = await PostAsync(client, owner, farm, Wav(2));

        response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        (await response.Content.ReadAsStringAsync()).Should().Contain("ShramSafal.LiveWordsOff");
    }

    /// <summary>
    /// Founder, 8 Dec 2026: Sathi's question has a mic. The short spoken answer has its own route and its own switch: heard while
    /// the live words stay off (28 Nov), through the same gate, written nowhere.
    /// </summary>
    [Fact]
    public async Task A_spoken_answer_is_heard_while_live_words_stay_off()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        var fake = new FakeLiveWords { IsEnabled = false, Reply = new LiveWordsResult(LiveWordsOutcome.Words, "करप्यासाठी मारलं", 300) };
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake));
        using var client = app.GetTestClient();

        using (var expired = await PostAsync(client, owner, farm, Wav(3), route: AnswerRoute))
        {
            expired.StatusCode.Should().Be(HttpStatusCode.Forbidden, "an answer passes the same trial / plan gate");
        }

        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10));
        using (var heard = await PostAsync(client, owner, farm, Wav(3), route: AnswerRoute))
        {
            var body = await heard.Content.ReadAsStringAsync();
            heard.StatusCode.Should().Be(HttpStatusCode.OK, body);
            JsonDocument.Parse(body).RootElement.GetProperty("text").GetString().Should().Be("करप्यासाठी मारलं");
        }

        using (var preview = await PostAsync(client, owner, farm, Wav(3)))
        {
            preview.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
            (await preview.Content.ReadAsStringAsync()).Should().Contain("ShramSafal.LiveWordsOff");
        }

        fake.AnswerCalls.Should().Be(1);
        fake.Calls.Should().Be(0);
    }

    /// <summary>
    /// R17 release review item 8, through the REAL notice gate and the consent ledger: a person with no privacy notice on record
    /// is refused before any audio reaches the speech-to-text service, with words that say so; once a GRANTED acceptance of an
    /// older notice (the Play Store phone's) is on record, he is heard (any accepted version counts, P11).
    /// </summary>
    [Fact]
    public async Task No_notice_on_record_sends_nothing_and_an_older_accepted_notice_lets_him_be_heard()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10));
        var fake = new FakeLiveWords { Reply = new LiveWordsResult(LiveWordsOutcome.Words, "आज पाच मजूर होते", 700) };
        await using var app = await db.BuildHostAsync(
            configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake), realNoticeGate: true);
        using var client = app.GetTestClient();
        // R18 S3.1: a phone that reports its real version (1.0.18 or later) is the one this rule is about; a Play 1.0.17 phone is below.
        client.DefaultRequestHeaders.Add("X-App-Version", "1.0.18");

        using (var refused = await PostAsync(client, owner, farm, Wav(3)))
        {
            var text = await refused.Content.ReadAsStringAsync();
            refused.StatusCode.Should().Be(HttpStatusCode.Forbidden, text);
            text.Should().Contain("ShramSafal.Forbidden");
            text.Should().Contain("Nothing was sent to any AI service: this account has not accepted the privacy notice.");
        }

        fake.Calls.Should().Be(0, "no audio of a person with no notice reaches speech-to-text");

        await db.SeedNoticeAcceptanceAsync(owner, "notice-2026-10-13.2");
        using (var heard = await PostAsync(client, owner, farm, Wav(3)))
        {
            var text = await heard.Content.ReadAsStringAsync();
            heard.StatusCode.Should().Be(HttpStatusCode.OK, text);
            text.Should().Contain("आज पाच मजूर होते");
        }

        fake.Calls.Should().Be(1);
    }

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (Task S3.1, P11) - NOT RUN by the S3 builder (founder 31 Dec: tests at the final stage). Play 1.0.17
    /// cannot show the notice to a person already signed in: with no acceptance on record, a call with no X-App-Version header (its fetch
    /// calls) or with 0.9.0 (its axios calls) is heard as before R17, through the same real notice gate.
    /// </summary>
    [Theory]
    [InlineData(null)]
    [InlineData("0.9.0")]
    public async Task A_play_1_0_17_phone_with_no_notice_on_record_is_heard_as_before(string? appVersion)
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, account, owner) = await SeedExpiredFarmAsync();
        await db.SeedExtensionAsync(account, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddDays(10));
        var fake = new FakeLiveWords { Reply = new LiveWordsResult(LiveWordsOutcome.Words, "आज पाच मजूर होते", 700) };
        await using var app = await db.BuildHostAsync(
            configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake), realNoticeGate: true);
        using var client = app.GetTestClient();
        if (appVersion is not null)
        {
            client.DefaultRequestHeaders.Add("X-App-Version", appVersion);
        }

        using var heard = await PostAsync(client, owner, farm, Wav(3));
        var text = await heard.Content.ReadAsStringAsync();
        heard.StatusCode.Should().Be(HttpStatusCode.OK, text);
        text.Should().Contain("आज पाच मजूर होते");
        fake.Calls.Should().Be(1);
    }

    [Fact]
    public async Task With_spoken_answers_switched_off_the_answer_route_says_so()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var (farm, _, owner) = await SeedExpiredFarmAsync();
        var fake = new FakeLiveWords { AnswersOn = false };
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => fake));
        using var client = app.GetTestClient();

        using var response = await PostAsync(client, owner, farm, Wav(2), route: AnswerRoute);

        response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        (await response.Content.ReadAsStringAsync()).Should().Contain("ShramSafal.AnswerWordsOff");
        fake.AnswerCalls.Should().Be(0);
    }

    [Fact]
    public async Task Nobody_signed_in_is_refused()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        await using var app = await db.BuildHostAsync(configureServices: s => s.AddScoped<ILiveWordsTranscriber>(_ => new FakeLiveWords()));
        using var client = app.GetTestClient();

        using var request = new HttpRequestMessage(HttpMethod.Post, "/shramsafal/ai/live-words") { Content = new MultipartFormDataContent() };
        using var response = await client.SendAsync(request);

        response.StatusCode.Should().BeOneOf(HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden);
    }

    // ── helpers ──

    private async Task<(Guid Farm, Guid Account, Guid Owner)> SeedExpiredFarmAsync()
    {
        var farm = Guid.NewGuid();
        var account = Guid.NewGuid();
        var owner = Guid.NewGuid();
        await db.SeedAccountAsync(account, owner, farm);
        await db.SeedFarmAsync(farm, owner, account, ShramSafal.Domain.Farms.FarmCode.New());
        await db.SeedSubscriptionAsync(account, 4, DateTime.UtcNow.AddDays(-2));
        return (farm, account, owner);
    }

    private const string AnswerRoute = "/shramsafal/ai/answer-words";

    private static Task<HttpResponseMessage> PostAsync(HttpClient client, Guid who, Guid? farm, byte[]? audio, int seq = 1, string route = "/shramsafal/ai/live-words")
    {
        var form = new MultipartFormDataContent { { new StringContent("mr-IN"), "language_hint" }, { new StringContent(seq.ToString()), "seq" } };
        if (farm is { } id)
        {
            form.Add(new StringContent(id.ToString()), "farm_id");
        }

        if (audio is not null)
        {
            var file = new ByteArrayContent(audio);
            file.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("audio/wav");
            form.Add(file, "audio", "phrase.wav");
        }

        return TrialSafetyDatabase.SendAsync(client, HttpMethod.Post, route, who, content: form);
    }

    private static byte[] Wav(double seconds, int rate = 16000)
    {
        var data = (int)(seconds * 16000 * 2);
        var bytes = new byte[44 + data];
        Encoding.ASCII.GetBytes("RIFF").CopyTo(bytes, 0);
        BitConverter.GetBytes(36 + data).CopyTo(bytes, 4);
        Encoding.ASCII.GetBytes("WAVEfmt ").CopyTo(bytes, 8);
        BitConverter.GetBytes(16).CopyTo(bytes, 16);
        BitConverter.GetBytes((short)1).CopyTo(bytes, 20);
        BitConverter.GetBytes((short)1).CopyTo(bytes, 22);
        BitConverter.GetBytes(rate).CopyTo(bytes, 24);
        BitConverter.GetBytes(rate * 2).CopyTo(bytes, 28);
        BitConverter.GetBytes((short)2).CopyTo(bytes, 32);
        BitConverter.GetBytes((short)16).CopyTo(bytes, 34);
        Encoding.ASCII.GetBytes("data").CopyTo(bytes, 36);
        BitConverter.GetBytes(data).CopyTo(bytes, 40);
        return bytes;
    }

    private sealed class FakeLiveWords : ILiveWordsTranscriber
    {
        public bool IsEnabled { get; init; } = true;
        public LiveWordsResult Reply { get; init; } = LiveWordsResult.Of(LiveWordsOutcome.Quiet);
        public int Calls;
        public int LastWavBytes;

        public bool Enabled => IsEnabled;

        public bool AnswersOn { get; init; } = true;
        public bool AnswersEnabled => AnswersOn;
        public int AnswerCalls;

        public Task<LiveWordsResult> TranscribeAsync(byte[] wav, string? languageHint, CancellationToken ct)
        {
            Interlocked.Increment(ref Calls);
            LastWavBytes = wav.Length;
            return Task.FromResult(Reply);
        }

        public Task<LiveWordsResult> TranscribeAnswerAsync(byte[] wav, string? languageHint, CancellationToken ct)
        {
            Interlocked.Increment(ref AnswerCalls);
            LastWavBytes = wav.Length;
            return Task.FromResult(Reply);
        }
    }
}

/// <summary>The phone's timing line for its previous recording, made safe to write into the server's log.</summary>
public sealed class ClientTimingSanitizeTests
{
    [Fact]
    public void A_normal_line_goes_through_unchanged()
    {
        const string line = "stopToAck=410,stopToUpload=520,upload=900,server=5200,s3=300,stt=2400,struct=2500,stopToResult=7100,recording=31400,net=4g,mem=mid";

        AiEndpoints.SanitizeClientTiming(line).Should().Be(line);
    }

    [Fact]
    public void A_line_break_or_free_text_cannot_get_into_the_log()
    {
        const string forged = "a=1\r\n[ERROR] forged line <script> उदाहरण";

        var safe = AiEndpoints.SanitizeClientTiming(forged)!;

        safe.Should().StartWith("a=1").And.HaveLength(forged.Length);
        safe.Should().NotContainAny("\r", "\n", "[", "]", "<", ">", " ", "उ");
        safe.Should().Contain("ERROR").And.Contain("script");
    }

    [Fact]
    public void Blank_is_nothing_and_long_is_cut()
    {
        AiEndpoints.SanitizeClientTiming(null).Should().BeNull();
        AiEndpoints.SanitizeClientTiming("   ").Should().BeNull();
        AiEndpoints.SanitizeClientTiming(new string('a', 1000))!.Length.Should().Be(240);
    }
}
