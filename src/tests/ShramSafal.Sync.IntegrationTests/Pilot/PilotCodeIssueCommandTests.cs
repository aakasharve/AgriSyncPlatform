// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using AgriSync.Bootstrapper.Infrastructure;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using User.Application.UseCases.Auth.PilotCodes;
using User.Domain.Security;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Pilot;

/// <summary>
/// <c>--issue-pilot-codes</c> against a real Postgres: what it writes, where, and everything it refuses. The "owner" connection is the scratch
/// database's superuser connection; the API's role (<c>agrisync_app</c>, SELECT and UPDATE only on the table) is used to prove the command will not run on it.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotCodeIssueCommandTests(PilotCodesDatabase db) : IClassFixture<PilotCodesDatabase>, IDisposable
{
    private static readonly string Pepper = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)); // per-run test key, never a literal
    private static readonly DateTime Now = new(2026, 12, 10, 6, 0, 0, DateTimeKind.Utc);
    private static readonly Regex CodeShape = new("^SS-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$");

    private readonly string _folder = Path.Combine(Path.GetTempPath(), "pilot-cli-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_folder))
        {
            Directory.Delete(_folder, recursive: true);
        }
    }

    private string NewOutPath()
    {
        Directory.CreateDirectory(_folder);
        return Path.Combine(_folder, Guid.NewGuid().ToString("N") + ".csv");
    }

    private static string NewBatch() => "t-" + Guid.NewGuid().ToString("N")[..12];

    private ServiceProvider Services(string? connection, string? pepper)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(connection is null
                ? new Dictionary<string, string?>()
                : new Dictionary<string, string?> { ["ConnectionStrings:UserDb_Migration"] = connection })
            .Build();
        return new ServiceCollection()
            .AddSingleton<IConfiguration>(config)
            .AddSingleton(Options.Create(new PilotCodeOptions { PilotCodePepper = pepper }))
            .BuildServiceProvider();
    }

    private async Task<(int Exit, string Console)> RunAsync(string connection, string? pepper, params string[] args)
    {
        await using var sp = Services(connection, pepper);
        var output = new StringWriter();
        var exit = await PilotCodeIssueCommand.RunAsync(sp, args, output, Now, CancellationToken.None);
        return (exit, output.ToString());
    }

    private static string[] Args(string count, string? batch, string? outPath)
    {
        var list = new List<string> { PilotCodeIssueCommand.Flag, count };
        if (batch is not null) { list.Add("--batch"); list.Add(batch); }
        if (outPath is not null) { list.Add("--out"); list.Add(outPath); }
        return [.. list];
    }

    [Fact]
    public async Task It_issues_the_codes_to_the_file_only_and_the_database_keeps_only_their_hashes()
    {
        var batch = NewBatch();
        var path = NewOutPath();

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("25", batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitOk, console);
        var lines = await File.ReadAllLinesAsync(path);
        lines[0].Should().Be("code,batch");
        var rows = lines.Skip(1).Select(l => l.Split(',')).ToList();
        rows.Should().HaveCount(25);
        rows.Should().OnlyContain(r => r.Length == 2 && CodeShape.IsMatch(r[0]) && r[1] == batch);
        rows.Select(r => r[0]).Distinct().Should().HaveCount(25, "no code twice");

        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b AND status = 0 AND redeemed_by_user_id IS NULL", ("b", batch)))
            .Should().Be(25);
        foreach (var code in rows.Select(r => r[0]))
        {
            (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE code_hash = @h", ("h", PilotCodeFormat.Hash(code, Pepper))))
                .Should().Be(1, "each code in the file is in the table under its HMAC");
            (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE code_hash = @c OR code_hash = @n", ("c", code), ("n", PilotCodeFormat.Normalize(code))))
                .Should().Be(0, "the table never holds a code itself");
            console.Should().NotContain(code, "no code is ever printed");
            console.Should().NotContain(PilotCodeFormat.Normalize(code));
        }

        console.Should().NotContain(Pepper, "the key is never printed");
        console.Should().Contain(path);
    }

    [Fact]
    public async Task It_issues_the_most_it_may_in_one_run()
    {
        var batch = NewBatch();
        var path = NewOutPath();

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("1000", batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitOk, console);
        (await File.ReadAllLinesAsync(path)).Should().HaveCount(1001);
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(1000);
    }

    [Theory]
    [InlineData("1001")]
    [InlineData("0")]
    [InlineData("-5")]
    [InlineData("many")]
    public async Task It_refuses_a_count_outside_one_to_one_thousand_and_writes_nothing(string count)
    {
        var batch = NewBatch();
        var path = NewOutPath();

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args(count, batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        File.Exists(path).Should().BeFalse();
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(0);
    }

    [Fact]
    public async Task It_refuses_to_overwrite_an_existing_file_and_leaves_it_and_the_table_alone()
    {
        var batch = NewBatch();
        var path = NewOutPath();
        await File.WriteAllTextAsync(path, "precious");

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("5", batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        console.Should().Contain("already exists");
        (await File.ReadAllTextAsync(path)).Should().Be("precious");
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(0);
    }

    [Fact]
    public async Task It_refuses_a_batch_label_that_was_already_issued_and_adds_no_code_and_no_file()
    {
        var batch = NewBatch();
        (await RunAsync(db.SuperuserConn, Pepper, Args("3", batch, NewOutPath()))).Exit.Should().Be(PilotCodeIssueCommand.ExitOk);
        var second = NewOutPath();

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("3", batch, second));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        console.Should().Contain("already been issued");
        File.Exists(second).Should().BeFalse();
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(3);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("has space")]
    [InlineData("-leading-dash")]
    [InlineData("semi;colon")]
    public async Task It_refuses_a_missing_or_malformed_batch_label(string? batch)
    {
        var path = NewOutPath();

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("2", batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        File.Exists(path).Should().BeFalse();
    }

    [Fact]
    public async Task It_refuses_without_an_out_file()
    {
        var batch = NewBatch();

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("2", batch, null));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(0);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("too-short-to-be-a-key")]
    public async Task It_refuses_without_a_usable_key(string? pepper)
    {
        var batch = NewBatch();
        var path = NewOutPath();

        var (exit, console) = await RunAsync(db.SuperuserConn, pepper, Args("2", batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        console.Should().Contain("PilotCodePepper");
        File.Exists(path).Should().BeFalse();
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(0);
    }

    [Fact]
    public async Task It_refuses_to_run_on_the_API_role_which_may_not_insert_and_on_a_missing_owner_connection()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var batch = NewBatch();

        var path = NewOutPath();
        var (exit, console) = await RunAsync(db.AppConn, Pepper, Args("2", batch, path));
        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        console.Should().Contain("cannot insert");
        File.Exists(path).Should().BeFalse();

        await using var sp = Services(null, Pepper);
        var output = new StringWriter();
        var noConnection = await PilotCodeIssueCommand.RunAsync(sp, Args("2", batch, NewOutPath()), output, Now, CancellationToken.None);
        noConnection.Should().Be(PilotCodeIssueCommand.ExitRefused, output.ToString());
        output.ToString().Should().Contain("UserDb_Migration");

        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(0);
    }

    [Fact]
    public async Task It_refuses_when_the_folder_of_the_file_does_not_exist()
    {
        var batch = NewBatch();
        var path = Path.Combine(_folder, "no-such-folder", "codes.csv");

        var (exit, console) = await RunAsync(db.SuperuserConn, Pepper, Args("2", batch, path));

        exit.Should().Be(PilotCodeIssueCommand.ExitRefused, console);
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE batch_label = @b", ("b", batch))).Should().Be(0);
    }
}
