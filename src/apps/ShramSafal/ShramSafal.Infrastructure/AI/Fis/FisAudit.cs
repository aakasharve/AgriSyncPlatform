using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; CTO call 2: FIS writes the same AI-job audit row, without editing
// AiOrchestrator.cs)

/// <summary>
/// Wraps one प्रयोग साथी model call in the existing AI-job audit row (<see cref="AiJob"/>, <see cref="AiOperationType.FisSathi"/>), with the same public
/// calls the orchestrator makes: <c>AiJob.Create</c> → <c>AddAttempt(Gemini)</c> → <c>MarkSucceeded</c> / <c>MarkFailed</c> → <c>AddAsync</c> +
/// <c>SaveChangesAsync</c>. The idempotency key is <c>fis:&lt;kind&gt;:&lt;requestId&gt;</c>: a succeeded job with that key returns its stored answer without
/// calling again; a failed one gets one more attempt on the same row. With AI processing switched off it never calls and answers not-ok.
/// The stored answer is the model's raw JSON; the normaliser is pure, so reading it again gives the same result.
/// </summary>
internal sealed class FisAudit(IAiJobRepository jobs)
{
    public async Task<(bool Ok, string? Json)> RunAsync(
        string kind,
        string requestId,
        Guid userId,
        Guid farmId,
        string inputHash,
        FisPrompt prompt,
        string model,
        string source,
        string? appVersion,
        Func<Task<(bool Ok, string? Json)>> call,
        CancellationToken ct = default)
    {
        var config = await jobs.GetProviderConfigAsync(ct);
        if (config.IsAiProcessingDisabled)
        {
            return (false, null);
        }

        var key = $"fis:{kind}:{requestId}";
        var existing = await jobs.GetByIdempotencyKeyAsync(key, ct);
        if (existing is { Status: AiJobStatus.Succeeded, NormalizedResultJson: { } stored })
        {
            return (true, stored);
        }

        var job = existing ?? AiJob.Create(
            Guid.NewGuid(),
            key,
            AiOperationType.FisSathi,
            userId,
            farmId,
            inputHash,
            rawInputRef: null,
            provenance: new Provenance(source, model, prompt.Version, prompt.ContentHash, appVersion, prompt.ContentHash));
        var attempt = job.AddAttempt(AiProviderType.Gemini, inputHash);

        (bool Ok, string? Json) result;
        try
        {
            result = await call();
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            result = (false, null);
        }

        if (result.Ok && !string.IsNullOrWhiteSpace(result.Json))
        {
            job.MarkSucceeded(result.Json!, attempt);
        }
        else
        {
            job.MarkFailed();
            result = (false, null);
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
