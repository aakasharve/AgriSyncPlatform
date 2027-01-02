using System.Diagnostics;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; CTO call 2: FIS writes the same AI-job audit row, without editing
// AiOrchestrator.cs)

/// <summary>
/// Wraps one प्रयोग साथी question in the existing AI-job audit row (<see cref="AiJob"/>, <see cref="AiOperationType.FisSathi"/>), with the same public
/// calls the orchestrator makes: <c>AiJob.Create</c> → one <c>AddAttempt</c> per company asked → <c>MarkSucceeded</c> /
/// <c>MarkFallbackSucceeded</c> / <c>MarkFailed</c> → <c>AddAsync</c> + <c>SaveChangesAsync</c>. The idempotency key is
/// <c>fis:&lt;kind&gt;:&lt;requestId&gt;</c>: an answered job with that key returns its stored answer without calling again; a failed one gets new
/// attempts on the same row. With AI processing switched off it asks nobody and answers not-ok.
/// The stored answer is the model's raw JSON; the normaliser is pure, so reading it again gives the same result.
/// </summary>
internal sealed class FisAudit(IAiJobRepository jobs)
{
    public async Task<(bool Ok, string? Json, string? Model)> RunAsync(
        string kind,
        string requestId,
        Guid userId,
        Guid farmId,
        string inputHash,
        FisPrompt prompt,
        string source,
        string? appVersion,
        Func<CancellationToken, Task<IReadOnlyList<FisStep>>> steps,
        Func<string, bool> usable,
        CancellationToken ct = default)
    {
        var config = await jobs.GetProviderConfigAsync(ct);
        if (config.IsAiProcessingDisabled)
        {
            return (false, null, null);
        }

        var key = $"fis:{kind}:{requestId}";
        var existing = await jobs.GetByIdempotencyKeyAsync(key, ct);
        if (existing is { Status: AiJobStatus.Succeeded or AiJobStatus.FallbackSucceeded, NormalizedResultJson: { } stored })
        {
            return (true, stored, existing.Provenance.ModelVersion);
        }

        var asked = await steps(ct);
        if (asked.Count == 0)
        {
            // D-224: nobody may answer this person (OpenAI not allowed or not set up). Nothing was sent, so there is nothing to record.
            return (false, null, null);
        }

        var job = existing ?? AiJob.Create(
            Guid.NewGuid(),
            key,
            AiOperationType.FisSathi,
            userId,
            farmId,
            inputHash,
            rawInputRef: null,
            provenance: new Provenance(source, asked[0].Model, prompt.Version, prompt.ContentHash, appVersion, prompt.ContentHash));

        (bool Ok, string? Json, string? Model) result = (false, null, null);
        for (var i = 0; i < asked.Count && !result.Ok; i++)
        {
            var step = asked[i];
            var attempt = job.AddAttempt(step.Provider, AiPromptLineage.ComputeFullContentHash(step.Sent));
            attempt.UpdateProvenance(step.Model);

            var watch = Stopwatch.StartNew();
            (bool Ok, string? Json, string? Error) answer;
            try
            {
                answer = await step.Call(ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                answer = (false, null, $"The call failed: {ex.GetType().Name}.");
            }

            var latency = (int)watch.ElapsedMilliseconds;
            if (answer.Ok && !string.IsNullOrWhiteSpace(answer.Json) && usable(answer.Json))
            {
                attempt.RecordSuccess(answer.Json, latency, tokens: null, confidence: null);
                job.UpdateProvenance(step.Model);
                if (i == 0)
                {
                    job.MarkSucceeded(answer.Json, attempt);
                }
                else
                {
                    job.MarkFallbackSucceeded(answer.Json, attempt);
                }

                result = (true, answer.Json, step.Model);
            }
            else
            {
                var error = answer.Error ?? "The answer was not usable.";
                attempt.RecordFailure(new AiFailureClassifier().ClassifyProviderError(error), error, rawResponse: null, latency);
            }
        }

        if (!result.Ok)
        {
            job.MarkFailed();
        }

        if (existing is null)
        {
            await jobs.AddAsync(job, ct);
        }
        else
        {
            await jobs.UpdateAsync(job, ct);
        }

        await jobs.SaveChangesAsync(ct);
        return result;
    }
}
