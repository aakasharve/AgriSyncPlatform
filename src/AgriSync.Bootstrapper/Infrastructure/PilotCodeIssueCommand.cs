// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using User.Application.UseCases.Auth.PilotCodes;
using User.Domain.Security;

namespace AgriSync.Bootstrapper.Infrastructure;

/// <summary>
/// The one way pilot codes are made, run by a human exactly like <c>--migrate-only</c>:
/// <code>
///   dotnet AgriSync.Bootstrapper.dll --issue-pilot-codes 100 --batch pilot-2026-12-08 --out C:\somewhere\private\codes.csv
/// </code>
/// </summary>
/// <remarks>
/// <para>It returns before <c>app.Run()</c>: no hosted service starts and nothing is served. It applies NO migration (it refuses when
/// <c>public.pilot_codes</c> is missing). It writes ONLY through the owner connection <c>ConnectionStrings:UserDb_Migration</c>: the running
/// API's role may read and redeem a code but never insert one (migration <c>AddPilotCodes</c>), so a leaked API credential cannot mint codes.
/// (R17 E22: the owner connection is resolved like the boot migrations' - <c>UserDb_Migration</c>, else <c>ShramSafalDb_Migration</c> - and takes the
/// owner role <c>Migrations:OwnerRole</c>; in Production that role is required. See <see cref="StartupMigrations"/>.)
/// It needs the key <c>Auth:PilotCodePepper</c> (the codes are stored as their HMAC under it).</para>
/// <para><b>What leaves the machine, and where.</b> The plain codes go to ONE place, the file named by <c>--out</c> (columns
/// <c>code,batch</c>, a header line first), and nowhere else: this command never writes a code to the console, a log or the database
/// (the database holds only each code's hash). It REFUSES to overwrite: an existing <c>--out</c> file, or a batch label that was already
/// issued, stops it before anything is written. The file is written before the database commit; if the commit then fails the file is removed again, so a
/// file on disk always lists codes that exist.</para>
/// <para>At most <see cref="MaxCount"/> codes per run.</para>
/// <para><b>Exit codes:</b> 0 = done; 2 = refused by a precondition, nothing written; 1 = failed, rolled back.</para>
/// </remarks>
public static partial class PilotCodeIssueCommand
{
    public const string Flag = "--issue-pilot-codes";
    public const string BatchFlag = "--batch";
    public const string OutFlag = "--out";

    public const int MaxCount = 1000;

    public const int ExitOk = 0;
    public const int ExitFailed = 1;
    public const int ExitRefused = 2;

    /// <summary>The migration (owner) connection the command writes through.</summary>
    internal const string OwnerConnectionName = "UserDb_Migration";

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")]
    private static partial Regex BatchLabelPattern();

    public static async Task<int> RunAsync(
        IServiceProvider services,
        IReadOnlyCollection<string> args,
        TextWriter output,
        DateTime utcNow,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(args);
        ArgumentNullException.ThrowIfNull(output);

        string? outPath = null;
        var fileWritten = false;
        try
        {
            var request = Parse(args);
            outPath = request.OutPath;

            var options = services.GetRequiredService<IOptions<PilotCodeOptions>>().Value;
            var pepper = options.PilotCodePepper;
            if (string.IsNullOrWhiteSpace(pepper) || pepper.Length < PilotCodeOptions.MinimumPepperLength)
            {
                throw new Refused(
                    $"Auth:PilotCodePepper (environment variable Auth__PilotCodePepper) must be set to a key of at least {PilotCodeOptions.MinimumPepperLength} characters: "
                    + "the codes are stored as their HMAC under it, and the same key must be set on the server that checks them.");
            }

            // spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review, E22) — the same owner connection the boot migrations
            // use (StartupMigrations): ConnectionStrings:UserDb_Migration, else ShramSafalDb_Migration (production sets that one; the
            // placeholder appsettings.Production.json carries is not a setting), taking the owner role Migrations:OwnerRole at connect time.
            // On production pilot_codes belongs to that role (R17 A1 migrates as it) and nothing else may insert.
            var configuration = services.GetRequiredService<IConfiguration>();
            var isProduction = services.GetService<IHostEnvironment>()?.IsProduction() ?? false;
            StartupMigrations.Plan owner;
            try
            {
                owner = StartupMigrations.ForOwnerCommand(
                    configuration, isProduction, "No pilot code was issued", "UserDb", configuration.GetConnectionString("UserDb"));
            }
            catch (StartupMigrations.RefusedException refused) when (refused.Message.Contains("no migration connection is set", StringComparison.Ordinal))
            {
                throw new Refused(
                    $"ConnectionStrings:{OwnerConnectionName} (environment variable ConnectionStrings__{OwnerConnectionName}, or ConnectionStrings__ShramSafalDb_Migration) "
                    + "is not set. Codes are written through the owner connection only; the API's own role cannot insert them.");
            }
            catch (StartupMigrations.RefusedException refused)
            {
                throw new Refused(refused.Message);
            }

            if (File.Exists(request.OutPath) || Directory.Exists(request.OutPath))
            {
                throw new Refused($"--out '{request.OutPath}' already exists. This command never overwrites a file; choose a new path.");
            }

            var directory = Path.GetDirectoryName(Path.GetFullPath(request.OutPath));
            if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory))
            {
                throw new Refused($"The folder of --out '{request.OutPath}' does not exist.");
            }

            await output.WriteLineAsync(
                $"{Flag}: issuing {request.Count} code(s), batch '{request.Batch}', to '{request.OutPath}'. "
                + "Codes go ONLY to that file (never to this console or a log); the database keeps hashes. No migration, no hosted service.");

            await using var connection = new NpgsqlConnection(owner.ConnectionString);
            try
            {
                await connection.OpenAsync(cancellationToken);
            }
            catch (PostgresException ex) when (owner.OwnerRole is not null && ex.SqlState == PostgresErrorCodes.InsufficientPrivilege)
            {
                throw new Refused(
                    $"the login of ConnectionStrings:{owner.ConnectionName} cannot take the owner role {owner.OwnerRole} ({ex.MessageText}). "
                    + $"Grant it the role, or use the login that has it.");
            }

            await RequireOwnerAsync(connection, cancellationToken);

            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

            await using (var used = new NpgsqlCommand("SELECT EXISTS (SELECT 1 FROM public.pilot_codes WHERE batch_label = @b)", connection, transaction))
            {
                used.Parameters.AddWithValue("b", request.Batch);
                if ((bool)(await used.ExecuteScalarAsync(cancellationToken))!)
                {
                    throw new Refused($"Batch '{request.Batch}' has already been issued. Use a new label; a batch is never topped up or reissued.");
                }
            }

            var codes = MakeDistinctCodes(request.Count);
            foreach (var code in codes)
            {
                await using var insert = new NpgsqlCommand(
                    "INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc) VALUES (@id, @h, @b, 0, @t)",
                    connection, transaction);
                insert.Parameters.AddWithValue("id", Guid.NewGuid());
                insert.Parameters.AddWithValue("h", PilotCodeFormat.Hash(code, pepper));
                insert.Parameters.AddWithValue("b", request.Batch);
                insert.Parameters.AddWithValue("t", utcNow);
                await insert.ExecuteNonQueryAsync(cancellationToken);
            }

            // The file first (CreateNew: it can never replace one), then the commit. A failed commit removes the file again.
            var csv = new StringBuilder("code,batch\n");
            foreach (var code in codes)
            {
                csv.Append(code).Append(',').Append(request.Batch).Append('\n');
            }

            await using (var stream = new FileStream(request.OutPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                fileWritten = true;
                await stream.WriteAsync(new UTF8Encoding(false).GetBytes(csv.ToString()), cancellationToken);
            }

            await transaction.CommitAsync(cancellationToken);
            fileWritten = false;

            await output.WriteLineAsync($"{Flag}: committed. {request.Count} code(s) issued in batch '{request.Batch}'; written to '{request.OutPath}'.");
            return ExitOk;
        }
        catch (Refused refused)
        {
            await output.WriteLineAsync($"{Flag}: REFUSED - {refused.Message}");
            return ExitRefused;
        }
        catch (Exception ex)
        {
            if (fileWritten && outPath is not null)
            {
                TryDelete(outPath);
            }

            // The exception text can carry a connection string fragment or a SQL parameter; print its type and message only, never a code.
            await output.WriteLineAsync($"{Flag}: FAILED and rolled back - {ex.GetType().Name}: {ex.Message}");
            return ExitFailed;
        }
    }

    private static Request Parse(IReadOnlyCollection<string> args)
    {
        var words = args.SkipWhile(a => !string.Equals(a, Flag, StringComparison.Ordinal)).Skip(1).ToList();

        string? ValueOf(string flag)
        {
            var at = words.FindIndex(w => string.Equals(w, flag, StringComparison.Ordinal));
            return at >= 0 && at + 1 < words.Count ? words[at + 1] : null;
        }

        var countWord = words.FirstOrDefault(w => !w.StartsWith("--", StringComparison.Ordinal));
        if (countWord is null || !int.TryParse(countWord, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var count) || count < 1)
        {
            throw new Refused($"Usage: {Flag} <count 1-{MaxCount}> {BatchFlag} <label> {OutFlag} <new file path>. The count is missing or is not a whole number of at least 1.");
        }

        if (count > MaxCount)
        {
            throw new Refused($"At most {MaxCount} codes per run; {count} was asked for.");
        }

        var batch = ValueOf(BatchFlag);
        if (batch is null || !BatchLabelPattern().IsMatch(batch))
        {
            throw new Refused($"{BatchFlag} <label> is required: 1-64 characters, letters, digits, '.', '_' or '-', starting with a letter or digit.");
        }

        var outPath = ValueOf(OutFlag);
        if (string.IsNullOrWhiteSpace(outPath) || outPath.StartsWith("--", StringComparison.Ordinal))
        {
            throw new Refused($"{OutFlag} <file path> is required: the file the codes are written to (it must not exist yet).");
        }

        return new Request(count, batch, outPath);
    }

    /// <summary>The owner connection must be able to insert; the API's role cannot, and a refusal here is clearer than a permission error.</summary>
    private static async Task RequireOwnerAsync(NpgsqlConnection connection, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT to_regclass('public.pilot_codes') IS NOT NULL, "
            + "COALESCE(has_table_privilege(current_user, 'public.pilot_codes', 'INSERT'), false)", connection);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        await reader.ReadAsync(cancellationToken);
        if (!reader.GetBoolean(0))
        {
            throw new Refused("public.pilot_codes does not exist in this database: the migration AddPilotCodes has not run. This command never migrates.");
        }

        if (!reader.GetBoolean(1))
        {
            throw new Refused(
                "This connection cannot insert pilot codes. Run the command with ConnectionStrings__UserDb_Migration (or ConnectionStrings__ShramSafalDb_Migration) "
                + "set to a login of the role that owns the tables, with Migrations__OwnerRole naming that role on production; "
                + "the API's own role is denied INSERT on purpose.");
        }
    }

    private static List<string> MakeDistinctCodes(int count)
    {
        var codes = new HashSet<string>(count, StringComparer.Ordinal);
        while (codes.Count < count)
        {
            codes.Add(PilotCodeFormat.Generate());
        }

        return [.. codes];
    }

    private static void TryDelete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (IOException)
        {
            // Leaving it is safer than hiding it: the console line above already says the run failed.
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    private sealed record Request(int Count, string Batch, string OutPath);

    private sealed class Refused(string message) : Exception(message);
}
