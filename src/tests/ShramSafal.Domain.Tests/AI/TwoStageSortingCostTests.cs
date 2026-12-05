// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G39; fix round 1 after the independent review, B006)
using System.Text;
using FluentAssertions;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

/// <summary>
/// A real recording heard and then sorted: the sorter is handed words, but the call is part of hearing that recording, so
/// it is estimated exactly as before. Only a request that itself arrived as words is priced as words (that case is held by
/// <c>AiOrchestratorTests.Only_a_call_that_hears_the_recording_is_priced_by_its_length</c>).
/// </summary>
public sealed class TwoStageSortingCostTests
{
    [Theory]
    [InlineData("the-database-row-decides", false)]
    [InlineData("pilot-first-sorter-answers", false)]
    [InlineData("pilot-first-sorter-fails-and-the-backup-sorts", true)]
    public async Task Sorting_the_words_of_a_real_recording_is_estimated_as_before(string setup, bool firstSorterFails)
    {
        var failing = new VsProvider(
            AiProviderType.Gemini,
            takesVoice: false,
            (_, _) => Task.FromResult(VsProvider.Failed("Gemini call failed with status 503.")),
            structuresText: true);
        var rig = setup == "the-database-row-decides"
            ? VsRig.Create()
            : VsRig.Create(
                gemini: firstSorterFails ? failing : null,
                structurer: new VoiceStructurerOptions { Provider = "Gemini", Fallback = "Sarvam" });
        await using var recording = new MemoryStream([1, 2, 3, 4]);

        var run = await rig.Orchestrator.ParseVoiceTwoStageAsync(
            Guid.NewGuid(),
            Guid.NewGuid(),
            recording,
            "audio/webm",
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), null, null, null),
            $"b006-{setup}",
            inputRawDurationMs: 60_000);

        run.Result.Success.Should().BeTrue(run.Result.Error);
        var attempts = (await rig.JobAsync(run.JobId)).Attempts.ToList();
        attempts.Should().HaveCountGreaterThanOrEqualTo(firstSorterFails ? 2 : 1);
        var words = Encoding.UTF8.GetByteCount(VsTranscriber.DefaultTranscript);
        foreach (var attempt in attempts)
        {
            attempt.EstimatedCostUnits.Should().Be(
                new AiAttemptCostEstimator().EstimateUnits(
                    attempt.Provider, AiOperationType.VoiceToStructuredLog, words, null, 60_000),
                "{0} sorted the words of a 60 s recording", attempt.Provider);
        }
    }
}
