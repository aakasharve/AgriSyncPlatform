// spec: D-205 (register S4, first slice) - the two reads that find a record by any of its plots, as the PostgreSQL provider writes them
using System.Data.Common;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// NO DATABASE: the connection is never opened (its opening is suppressed) and no command runs (the SQL is taken as the command
/// is about to be sent). It proves only that each read TRANSLATES and asks the record's plot set; what the rows are under row
/// security needs a real Postgres.
/// </summary>
public sealed class SharedRecordQueryTranslationTests
{
    private static readonly Guid Farm = Guid.Parse("5c000000-0000-4000-8000-0000000000f1");
    private static readonly Guid Plot = Guid.Parse("5c000000-0000-4000-8000-0000000000a1");

    [Fact]
    public async Task The_dispute_count_of_a_plot_asks_the_records_plot_set_too()
    {
        var sql = await SqlOf(repository => repository.GetDisputedLogCountForPlotAsync(Plot));

        sql.Should().Contain("plot_ids").And.Contain("plot_id").And.Contain("scope");
    }

    [Fact]
    public async Task The_records_over_several_plots_that_name_a_plot_are_found_by_farm_day_and_plot_set()
    {
        var sql = await SqlOf(repository => repository.GetMultiPlotLogsNamingPlotAsync(Farm, Plot, [new DateOnly(2026, 12, 4)]));

        sql.Should().Contain("plot_ids").And.Contain("farm_id").And.Contain("log_date").And.Contain("scope");
    }

    private static async Task<string> SqlOf(Func<ShramSafalRepository, Task> read)
    {
        var capture = new CaptureSql();
        await using var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseNpgsql("Host=127.0.0.1;Port=1;Database=offline;Username=offline;Password=offline;Timeout=1")
            .AddInterceptors(new NeverOpens(), capture)
            .Options);

        var failure = await Record.ExceptionAsync(() => read(new ShramSafalRepository(db)));

        capture.Sql.Should().NotBeNull($"the read must translate; it failed before any command: {failure?.Message}");
        return capture.Sql!;
    }

    private sealed class NeverOpens : DbConnectionInterceptor
    {
        public override ValueTask<InterceptionResult> ConnectionOpeningAsync(
            DbConnection connection, ConnectionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(InterceptionResult.Suppress());

        public override ValueTask<InterceptionResult> ConnectionClosingAsync(
            DbConnection connection, ConnectionEventData eventData, InterceptionResult result) =>
            ValueTask.FromResult(InterceptionResult.Suppress());
    }

    private sealed class StopHere : Exception;

    private sealed class CaptureSql : DbCommandInterceptor
    {
        public string? Sql { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Sql = command.CommandText;
            throw new StopHere();
        }
    }
}
