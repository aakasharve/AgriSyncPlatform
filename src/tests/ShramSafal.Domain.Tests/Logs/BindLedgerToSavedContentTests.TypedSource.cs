// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G31 first part; doctrine P4, P8)
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed partial class BindLedgerToSavedContentTests
{
    // A record sorted from words he TYPED says so on the record and on every row derived from it; it never says voice. A spoken
    // note sent again as words carries the recording's length and stays voice. Writing "text" is switched on here.
    [Theory]
    [InlineData(null, "text")]
    [InlineData(6000, "voice")]
    public async Task A_typed_notes_record_and_its_rows_do_not_say_voice(int? recordingMs, string expected)
    {
        var repo = SeededRepo();
        var job = VoiceJob(AiAnswer);
        job.RecordTypedInput();
        if (recordingMs is { } length)
        {
            job.SetInputDurations(speechDurationMs: null, rawDurationMs: length);
        }

        var result = await HandlerOver(repo, job, writeText: true).HandleAsync(CreateCommand(SavedContent, AiJobGuid));

        result.IsSuccess.Should().BeTrue();
        (await repo.GetDailyLogByIdAsync(LogGuid))!.Provenance.Source.Should().Be(expected);
        repo.CapturedOperations.Should().OnlyContain(o => o.Provenance.Source == expected);
        repo.CapturedInputItems.Should().NotBeEmpty();
        repo.CapturedObservations.Should().ContainSingle().Which.Source.Should().Be(
            expected == Source.Text ? ObservationSource.Manual : ObservationSource.Voice);
    }

    // fix round 1 (review B007) - the server before this one cannot read "text", so writing it is a setting, OFF unless set:
    // absent or off, every row is written as before; what the server noted about the parse is unchanged.
    [Theory]
    [InlineData(null)]
    [InlineData(false)]
    public async Task With_the_setting_off_a_typed_note_is_written_as_before(bool? setting)
    {
        var repo = SeededRepo();
        var job = VoiceJob(AiAnswer);
        job.RecordTypedInput();

        var result = await HandlerOver(repo, job, setting).HandleAsync(CreateCommand(SavedContent, AiJobGuid));

        result.IsSuccess.Should().BeTrue();
        (await repo.GetDailyLogByIdAsync(LogGuid))!.Provenance.Source.Should().Be(Source.Voice);
        repo.CapturedOperations.Should().NotBeEmpty().And.OnlyContain(o => o.Provenance.Source == Source.Voice);
        repo.CapturedObservations.Should().ContainSingle().Which.Source.Should().Be(ObservationSource.Voice);
        job.WasTypedWordsOnly().Should().BeTrue("the job's own note is not behind the setting");
    }

    // A record that reads "text" (written while the setting was on) is always read. What is derived from it later says "text"
    // only while the setting is on, with the parse job proven and without it.
    [Theory]
    [InlineData(true, true, "text")]
    [InlineData(true, false, "text")]
    [InlineData(false, true, "voice")]
    [InlineData(false, false, "voice")]
    public async Task Rows_derived_from_a_record_that_reads_text_say_text_only_while_the_setting_is_on(
        bool writeText, bool jobProven, string expected)
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(
            LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now,
            new Provenance(Source.Text, "gemini-3.5-flash-lite", "legacy-2026-02-22", null, "1.0.18"));
        repo.AddLog(log);

        await new LedgerDerivationService(repo, Writes(writeText)).DeriveFromContentAsync(
            log, SavedContent, jobProven ? VoiceJob(AiAnswer) : null, new Ids(), new FixedClock(Now), deriveLabour: false);

        repo.CapturedOperations.Should().NotBeEmpty().And.OnlyContain(o => o.Provenance.Source == expected);
        repo.CapturedObservations.Should().ContainSingle().Which.Source.Should().Be(
            expected == Source.Text ? ObservationSource.Manual : ObservationSource.Voice);
        log.Provenance.Source.Should().Be(Source.Text, "what is already written is not rewritten");
    }

    private static IOptions<ProvenanceWriteOptions>? Writes(bool? setting) =>
        setting is { } on ? Options.Create(new ProvenanceWriteOptions { WriteTypedTextSource = on }) : null;

    private static CreateDailyLogHandler HandlerOver(InMemoryShramSafalRepository repo, AiJob job, bool? writeText) => new(
        repo,
        new Ids(),
        new FixedClock(Now),
        new AllowAll(),
        new NoAnalytics(),
        new OneJob(job),
        NullLogger<CreateDailyLogHandler>.Instance,
        new LedgerDerivationService(repo, Writes(writeText)),
        new Common.NullDailyRichnessDerivationService(),
        dbContext: null,
        provenanceWrites: Writes(writeText));
}
