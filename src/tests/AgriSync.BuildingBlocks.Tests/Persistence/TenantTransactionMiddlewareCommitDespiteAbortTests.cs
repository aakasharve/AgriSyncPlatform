// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; CTO ruling 5 Dec, R007) - work done after a request's change is
// saved must not be able to undo that change because the caller went away
using AgriSync.BuildingBlocks.Persistence;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace AgriSync.BuildingBlocks.Tests.Persistence;

public sealed class TenantTransactionMiddlewareCommitDespiteAbortTests
{
    [Fact]
    public async Task A_dropped_request_still_commits_when_the_work_done_requires_it()
    {
        var (failure, stored) = await DroppedRequestAsync(require: true, thenFail: false);

        Assert.Null(failure);
        Assert.Equal(1, stored);
    }

    [Fact]
    public async Task A_dropped_request_rolls_back_as_before_when_nothing_requires_it()
    {
        var (failure, stored) = await DroppedRequestAsync(require: false, thenFail: false);

        Assert.IsAssignableFrom<OperationCanceledException>(failure);
        Assert.Equal(0, stored);
    }

    [Fact]
    public async Task A_failure_still_rolls_back_whatever_was_required()
    {
        var (failure, stored) = await DroppedRequestAsync(require: true, thenFail: true);

        Assert.IsType<InvalidOperationException>(failure);
        Assert.Equal(0, stored);
    }

    private static async Task<(Exception? Failure, int Stored)> DroppedRequestAsync(bool require, bool thenFail)
    {
        await using var connection = new SqliteConnection("DataSource=:memory:");
        await connection.OpenAsync();
        await using var db = new Notes(new DbContextOptionsBuilder<Notes>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();

        await using var services = new ServiceCollection().AddScoped<CommitDespiteAbort>().BuildServiceProvider();
        await using var scope = services.CreateAsyncScope();
        using var caller = new CancellationTokenSource();
        var http = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        http.RequestAborted = caller.Token;
        http.Request.Path = "/shramsafal/logs";

        var middleware = new TenantTransactionMiddleware(async context =>
        {
            db.Add(new Note { Text = "saved" });
            await db.SaveChangesAsync();
            if (require)
            {
                context.RequestServices.GetRequiredService<CommitDespiteAbort>().Require();
            }

            caller.Cancel();
            if (thenFail)
            {
                throw new InvalidOperationException("simulated");
            }
        });

        var failure = await Record.ExceptionAsync(() => middleware.InvokeAsync(http, new OneContext(db), new TenantContext()));

        return (failure, await db.Set<Note>().AsNoTracking().CountAsync());
    }

    private sealed class Note
    {
        public int Id { get; set; }

        public string Text { get; set; } = string.Empty;
    }

    private sealed class Notes(DbContextOptions<Notes> options) : DbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder) => modelBuilder.Entity<Note>();
    }

    private sealed class OneContext(DbContext db) : ITenantScopedDbContextRegistry
    {
        public IReadOnlyList<DbContext> GetWritingContexts(IServiceProvider scopedServices) => [db];
    }
}
