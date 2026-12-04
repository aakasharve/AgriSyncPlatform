// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7, review B7) — a recording in which nothing was heard is a
// succeeded job with an empty transcript: there is never anything to copy, so the one-time transcript backfill must not
// take it. Taken oldest first, a batch of such rows would otherwise block every row behind them.
//
// The exclusion is a jsonb containment, so it is proven on a real PostgreSQL: a throwaway database made through
// REQUIRES_POSTGRES_ROOT_CONN (RequiresPostgresConnection), with the full migration chain, dropped afterwards.
//
// The worker's own candidate query is run on a context with no tenant interceptor. RunBatchAsync itself is not driven
// here: it opens a scope that sets no tenant claim, which the interceptor of the normal wiring refuses (read from the
// code, older than this test; TranscriptBackfillWorkerTests covers the batch and needs Docker).
using System;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.AI;

[Trait("Category", "RequiresPostgres")]
public sealed class TranscriptBackfillQueueRealPostgresTests : IAsyncLifetime
{
    private string _rootConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _scratchConn = string.Empty;

    public async Task InitializeAsync()
    {
        _rootConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();

        _scratchDbName = $"ssf_s7_backfill_queue_{Guid.NewGuid():N}";
        await using (var admin = new NpgsqlConnection(_rootConn))
        {
            await admin.OpenAsync();
            await using var create = admin.CreateCommand();
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
        }

        _scratchConn = new NpgsqlConnectionStringBuilder(_rootConn) { Database = _scratchDbName }.ConnectionString;
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);
    }

    public async Task DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();

        await using var admin = new NpgsqlConnection(_rootConn);
        await admin.OpenAsync();
        await using var drop = admin.CreateCommand();
        drop.CommandText = $"DROP DATABASE IF EXISTS \"{_scratchDbName}\" WITH (FORCE)";
        await drop.ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task A_nothing_heard_job_is_not_picked_and_a_job_still_to_be_backfilled_is()
    {
        // Oldest: stored the way the voice path stores it.
        var nothingHeard = NewJob("nothing-heard");
        nothingHeard.CompleteWithNothingHeard(NothingHeardAnswer.Json);

        // Next: an ordinary answer whose words were never copied into the transcript column.
        var toBackfill = Succeeded("to-backfill", """{"dayOutcome":"WORK_RECORDED","fullTranscript":"आज पाणी दिलं"}""");

        // Newest: the same day outcome as "nothing heard", but with words. Only the empty one is left alone.
        var irrelevantWithWords = Succeeded("irrelevant-with-words", """{"dayOutcome":"IRRELEVANT_INPUT","fullTranscript":"क्रिकेट बघितलं"}""");

        await using (var db = Context())
        {
            Add(db, nothingHeard, new DateTime(2026, 3, 1, 8, 0, 0, DateTimeKind.Utc));
            Add(db, toBackfill, new DateTime(2026, 3, 2, 8, 0, 0, DateTimeKind.Utc));
            Add(db, irrelevantWithWords, new DateTime(2026, 3, 3, 8, 0, 0, DateTimeKind.Utc));
            await db.SaveChangesAsync();
        }

        await using var read = Context();

        // It is in every other way a row the backfill would take.
        var stored = await read.AiJobs.AsNoTracking().SingleAsync(j => j.Id == nothingHeard.Id);
        stored.Status.Should().Be(AiJobStatus.Succeeded);
        stored.TranscriptCodemix.Should().BeNull();
        stored.NormalizedResultJson.Should().NotBeNull();

        var firstBatch = await TranscriptBackfillWorker.Candidates(read.AiJobs).Take(1).AsNoTracking().ToListAsync();
        firstBatch.Should().ContainSingle("a batch of one must not be filled by the older nothing-heard row")
            .Which.Id.Should().Be(toBackfill.Id);

        var all = await TranscriptBackfillWorker.Candidates(read.AiJobs).AsNoTracking().ToListAsync();
        all.Select(j => j.Id).Should().Equal(toBackfill.Id, irrelevantWithWords.Id);
    }

    private ShramSafalDbContext Context() =>
        new(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(_scratchConn).Options);

    private static AiJob NewJob(string key) => AiJob.Create(
        Guid.NewGuid(), $"s7-backfill:{key}", AiOperationType.VoiceToStructuredLog, Guid.NewGuid(), Guid.NewGuid(), null, null);

    private static AiJob Succeeded(string key, string normalizedResultJson)
    {
        var job = NewJob(key);
        job.MarkSucceeded(normalizedResultJson, job.AddAttempt(AiProviderType.Sarvam));
        return job;
    }

    private static void Add(ShramSafalDbContext db, AiJob job, DateTime createdAtUtc)
    {
        db.AiJobs.Add(job);
        db.Entry(job).Property(nameof(AiJob.CreatedAtUtc)).CurrentValue = createdAtUtc;
    }
}
