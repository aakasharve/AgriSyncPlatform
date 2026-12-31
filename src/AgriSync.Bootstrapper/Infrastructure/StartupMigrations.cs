// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review 19 Dec 2026, item A1)
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using Serilog;

namespace AgriSync.Bootstrapper.Infrastructure;

/// <summary>
/// WHO applies the boot migrations. Until R17 every context migrated on its RUNTIME connection, so on production the API's
/// own role (<c>agrisync_app</c>) ran every migration and owned every table it made. That made the append-only REVOKEs soft
/// (an owner can grant itself back what was revoked) and made <c>AddScheduleTotals</c> refuse half-way through the chain
/// (its function's owner may not be a role the app role belongs to), leaving production half-migrated.
/// </summary>
/// <remarks>
/// <para><b>The rule.</b> When <c>Migrations:OwnerRole</c> is set (production sets it to <c>agrisync_owner</c> in
/// <c>appsettings.Production.json</c>), pending migrations are applied through the context's MIGRATION connection
/// (<c>ConnectionStrings:&lt;Context&gt;_Migration</c>, then <c>UserDb_Migration</c>, then <c>ShramSafalDb_Migration</c>; on
/// production that is the <c>agrisync_admin</c> login), with the owner role taken at connect time (<c>Options=-c role=...</c>),
/// so every object a migration makes is owned by the owner role and every reconnect keeps it. The API at runtime stays on its
/// own connection. Before any migration of a context is applied, the session is checked: it runs as the owner role, the API's
/// role is not that role or a member of it, and no object in the app schemas belongs to a role the owner cannot act for.
/// Any failure REFUSES with a message that names what to do, and nothing of that context is applied.</para>
/// <para><b>Production without it refuses.</b> In Production a missing owner role or a missing migration connection is a
/// refusal, never a quiet fall-back to the runtime role. Outside Production (CI, Staging test stacks) nothing changes unless
/// <c>Migrations:OwnerRole</c> is set: migrations keep running on the runtime connection as before.</para>
/// <para>The one-time production change that makes <c>agrisync_owner</c> the owner of what <c>agrisync_app</c> owns today is
/// <see cref="OwnerRoleScript"/>; the deploy README says when to run it.</para>
/// </remarks>
public static partial class StartupMigrations
{
    /// <summary>The configuration key naming the role that owns the schema and applies migrations.</summary>
    public const string OwnerRoleKey = "Migrations:OwnerRole";

    /// <summary>The one-time production script that moves ownership from the app role to the owner role.</summary>
    public const string OwnerRoleScript = "ops/aws/agent-deploy-lane/move-ownership-to-agrisync-owner.sql";

    /// <summary>The value <c>appsettings.Production.json</c> carries for a key the environment must supply: not a setting.</summary>
    internal const string Placeholder = "OVERRIDE_VIA_ENVIRONMENT_VARIABLE";

    /// <summary>The schemas the application's contexts migrate into.</summary>
    internal static readonly string[] AppSchemas = ["public", "ssf", "accounts", "analytics", "mis"];

    /// <summary>A migration connection: the connection string to use (owner role already in its options), the configuration
    /// name it came from, and the owner role it takes (null outside Production when no owner role is configured).</summary>
    public sealed record Plan(string ConnectionString, string ConnectionName, string? OwnerRole);

    /// <summary>A refusal: nothing was applied or written. The message never contains a connection string.</summary>
    public sealed class RefusedException(string message) : InvalidOperationException(message);

    [GeneratedRegex("^[a-z_][a-z0-9_]{0,62}$")]
    private static partial Regex RoleNamePattern();

    /// <summary><c>UserDbContext</c> → <c>UserDb</c>, <c>ShramSafalDbContext</c> → <c>ShramSafalDb</c>: the runtime connection name.</summary>
    public static string ContextKey(Type contextType)
    {
        ArgumentNullException.ThrowIfNull(contextType);
        const string suffix = "Context";
        var name = contextType.Name;
        return name.EndsWith(suffix, StringComparison.Ordinal) ? name[..^suffix.Length] : name;
    }

    /// <summary>The migration connection names tried for a context, first one set wins.</summary>
    public static IReadOnlyList<string> CandidateNames(string contextKey) =>
        new[] { contextKey + "_Migration", "UserDb_Migration", "ShramSafalDb_Migration" }.Distinct(StringComparer.Ordinal).ToArray();

    /// <summary>
    /// The migration connection for applying a context's pending migrations at boot, or <c>null</c> to apply them on the runtime
    /// connection (only outside Production, and only when no owner role is configured). Throws <see cref="RefusedException"/>.
    /// </summary>
    public static Plan? ForStartup(IConfiguration configuration, bool isProduction, string refusalPrefix, string contextKey, string? runtimeConnectionString)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var ownerRole = OwnerRole(configuration, refusalPrefix);
        if (ownerRole is null)
        {
            if (!isProduction)
            {
                return null;
            }

            throw Refuse(refusalPrefix,
                $"{OwnerRoleKey} (environment variable Migrations__OwnerRole) is not set. Production applies migrations only as the role that owns "
                + "the schema (agrisync_owner), never as the API's own role.");
        }

        return Build(configuration, refusalPrefix, contextKey, runtimeConnectionString, ownerRole);
    }

    /// <summary>
    /// The owner connection for a one-shot owner command (for example <c>--issue-pilot-codes</c>). Outside Production with no owner
    /// role configured it is the migration connection as it is (the scratch or test superuser); in Production the owner role is
    /// required. Throws <see cref="RefusedException"/>.
    /// </summary>
    public static Plan ForOwnerCommand(IConfiguration configuration, bool isProduction, string refusalPrefix, string contextKey, string? runtimeConnectionString)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var ownerRole = OwnerRole(configuration, refusalPrefix);
        if (ownerRole is null && isProduction)
        {
            throw Refuse(refusalPrefix,
                $"{OwnerRoleKey} (environment variable Migrations__OwnerRole) is not set. In Production this command writes only as the role that "
                + "owns the tables (agrisync_owner).");
        }

        return Build(configuration, refusalPrefix, contextKey, runtimeConnectionString, ownerRole);
    }

    /// <summary>
    /// Applies a context's pending migrations (up to <paramref name="targetMigration"/> when given) if allowed. The production gate
    /// (<c>ALLOW_PRODUCTION_STARTUP_MIGRATIONS</c>) is checked exactly as before; then, when a migration connection applies
    /// (<see cref="ForStartup"/>), a fresh context from <paramref name="newMigrationContext"/> is pointed at it, the session is checked
    /// (<see cref="VerifyOwnerSessionAsync"/>), and only then are the migrations applied through it.
    /// </summary>
    /// <returns>True when migrations were applied.</returns>
    public static async Task<bool> ApplyIfAllowedAsync(
        DbContext runtimeContext,
        Func<DbContext> newMigrationContext,
        IConfiguration configuration,
        bool isProduction,
        bool productionGateOpen,
        string contextName,
        string? targetMigration = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(runtimeContext);
        ArgumentNullException.ThrowIfNull(newMigrationContext);
        ArgumentNullException.ThrowIfNull(configuration);

        var pending = (await runtimeContext.Database.GetPendingMigrationsAsync(cancellationToken)).ToArray();
        if (pending.Length == 0)
        {
            Log.Information("No pending migrations for {ContextName}.", contextName);
            return false;
        }

        // When a target is supplied, only migrations up to and including the target are in scope for this phase. Remaining
        // pending migrations are applied by a later phase.
        var inScope = pending;
        if (targetMigration is not null)
        {
            var targetIndex = Array.IndexOf(pending, targetMigration);
            if (targetIndex < 0)
            {
                // Target already applied (or not pending) — nothing to do in this phase.
                Log.Information(
                    "Target migration {Target} for {ContextName} is not pending — Phase already applied or skipped.",
                    targetMigration,
                    contextName);
                return false;
            }

            inScope = pending.Take(targetIndex + 1).ToArray();
        }

        if (isProduction && !productionGateOpen)
        {
            throw new InvalidOperationException(
                $"Pending migrations detected for {contextName}. Apply them in a deployment step before starting Production.");
        }

        var refusalPrefix = $"Refusing to apply the {inScope.Length} pending migration(s) for {contextName}";
        var plan = ForStartup(
            configuration, isProduction, refusalPrefix, ContextKey(runtimeContext.GetType()), runtimeContext.Database.GetConnectionString());

        if (plan is null)
        {
            Log.Information(
                "Applying {MigrationCount} pending migrations for {ContextName} (target: {Target}) on the runtime connection: {Migrations}",
                inScope.Length,
                contextName,
                targetMigration ?? "<latest>",
                inScope);
            await MigrateAsync(runtimeContext, targetMigration, cancellationToken);
            return true;
        }

        var migrationContext = newMigrationContext();
        migrationContext.Database.SetConnectionString(plan.ConnectionString);
        await OpenAsync(migrationContext, plan, refusalPrefix, cancellationToken);
        try
        {
            await VerifyOwnerSessionAsync(
                (NpgsqlConnection)migrationContext.Database.GetDbConnection(), plan, RuntimeRole(runtimeContext), refusalPrefix, cancellationToken);
        }
        finally
        {
            await migrationContext.Database.CloseConnectionAsync();
        }

        Log.Information(
            "Applying {MigrationCount} pending migrations for {ContextName} (target: {Target}) as the owner role {OwnerRole} through ConnectionStrings:{ConnectionName}: {Migrations}",
            inScope.Length,
            contextName,
            targetMigration ?? "<latest>",
            plan.OwnerRole,
            plan.ConnectionName,
            inScope);
        await MigrateAsync(migrationContext, targetMigration, cancellationToken);
        return true;
    }

    /// <summary>
    /// The session checks, on an OPEN connection, before anything is applied: it runs as the owner role; the API's role is not that
    /// role or a member of it (else it would own or take over what the migrations make, and match AddScheduleTotals' owner-only read
    /// policies); and every object in the app schemas belongs to a role the session can act for (else a later ALTER fails half-way).
    /// </summary>
    public static async Task VerifyOwnerSessionAsync(
        NpgsqlConnection connection, Plan plan, string? runtimeRole, string refusalPrefix, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(plan);

        await using var command = new NpgsqlCommand(
            """
            WITH foreign_owned AS (
                SELECT n.nspname || '.' || c.relname || ' (owner ' || pg_get_userbyid(c.relowner) || ')' AS what
                  FROM pg_class c
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = ANY(@schemas)
                   AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
                   AND NOT pg_has_role(current_user, c.relowner, 'USAGE')
                   AND NOT EXISTS (SELECT 1 FROM pg_depend d
                                    WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
            )
            SELECT current_user::text,
                   CASE WHEN @runtime = '' OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = @runtime) THEN false
                        ELSE pg_has_role(@runtime, current_user, 'MEMBER') END,
                   (SELECT count(*) FROM foreign_owned),
                   (SELECT what FROM foreign_owned ORDER BY what LIMIT 1)
            """,
            connection);
        command.Parameters.AddWithValue("schemas", AppSchemas);
        command.Parameters.AddWithValue("runtime", runtimeRole ?? string.Empty);

        string sessionRole;
        bool runtimeIsMember;
        long foreignOwned;
        string? firstForeign;
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            await reader.ReadAsync(cancellationToken);
            sessionRole = reader.GetString(0);
            runtimeIsMember = reader.GetBoolean(1);
            foreignOwned = reader.GetInt64(2);
            firstForeign = reader.IsDBNull(3) ? null : reader.GetString(3);
        }

        if (plan.OwnerRole is not null && !string.Equals(sessionRole, plan.OwnerRole, StringComparison.Ordinal))
        {
            throw Refuse(refusalPrefix,
                $"the migration session runs as {sessionRole}, not as the owner role {plan.OwnerRole}, so what it made would belong to the wrong role.");
        }

        if (runtimeIsMember)
        {
            throw Refuse(refusalPrefix,
                $"the API's own role {runtimeRole} is, or is a member of, the migration role {sessionRole}, so it would own (and could re-grant itself) "
                + $"everything the migrations make. Run {OwnerRoleScript} once first.");
        }

        if (foreignOwned > 0)
        {
            throw Refuse(refusalPrefix,
                $"{foreignOwned} object(s) in the app schemas belong to a role {sessionRole} cannot act for (first: {firstForeign}), so a migration "
                + $"that alters one would fail half-way. Run {OwnerRoleScript} once first, so the owner role owns every object.");
        }
    }

    private static async Task OpenAsync(DbContext migrationContext, Plan plan, string refusalPrefix, CancellationToken cancellationToken)
    {
        try
        {
            await migrationContext.Database.OpenConnectionAsync(cancellationToken);
        }
        catch (PostgresException ex) when (plan.OwnerRole is not null && ex.SqlState is PostgresErrorCodes.InsufficientPrivilege
                                               or PostgresErrorCodes.InvalidParameterValue or PostgresErrorCodes.UndefinedObject)
        {
            // The server's own words ("permission denied to set role ...") carry no secret; the connection string is never shown.
            throw Refuse(refusalPrefix,
                $"the login of ConnectionStrings:{plan.ConnectionName} cannot take the owner role {plan.OwnerRole} ({ex.SqlState}: {ex.MessageText}). "
                + $"Grant it the role (GRANT {plan.OwnerRole} TO <that login>) - see {OwnerRoleScript}.");
        }
    }

    private static async Task MigrateAsync(DbContext context, string? targetMigration, CancellationToken cancellationToken)
    {
        if (targetMigration is null)
        {
            await context.Database.MigrateAsync(cancellationToken);
        }
        else
        {
            await context.Database.GetService<IMigrator>().MigrateAsync(targetMigration, cancellationToken);
        }
    }

    private static string? RuntimeRole(DbContext runtimeContext) => TryParse(runtimeContext.Database.GetConnectionString())?.Username;

    private static string? OwnerRole(IConfiguration configuration, string refusalPrefix)
    {
        var value = configuration[OwnerRoleKey]?.Trim();
        if (string.IsNullOrEmpty(value) || string.Equals(value, Placeholder, StringComparison.Ordinal))
        {
            return null;
        }

        if (!RoleNamePattern().IsMatch(value))
        {
            throw Refuse(refusalPrefix, $"{OwnerRoleKey} must be a plain role name (lower-case letters, digits and '_').");
        }

        return value;
    }

    private static Plan Build(IConfiguration configuration, string refusalPrefix, string contextKey, string? runtimeConnectionString, string? ownerRole)
    {
        var names = CandidateNames(contextKey);
        string? name = null;
        string? value = null;
        foreach (var candidate in names)
        {
            var configured = configuration.GetConnectionString(candidate);
            if (IsUnset(configured))
            {
                continue;
            }

            name = candidate;
            value = configured;
            break;
        }

        if (name is null || value is null)
        {
            throw Refuse(refusalPrefix,
                $"no migration connection is set: set ConnectionStrings__{names[0]}"
                + (names.Count > 1 ? $" (or {string.Join(", or ", names.Skip(1).Select(n => "ConnectionStrings__" + n))})" : string.Empty)
                + (ownerRole is null ? " to the owner's login." : $" to a login that may take the owner role {ownerRole}.")
                + " The API's own connection is never used for this.");
        }

        var migration = TryParse(value)
            ?? throw Refuse(refusalPrefix, $"ConnectionStrings:{name} is not a valid connection string (its value is not shown).");

        var runtime = TryParse(runtimeConnectionString);
        if (runtime is not null && !string.IsNullOrEmpty(runtime.Host))
        {
            if (!SameDatabase(migration, runtime))
            {
                throw Refuse(refusalPrefix,
                    $"ConnectionStrings:{name} points at another database than the API's own connection (the host, port or database name differ).");
            }

            if (!string.IsNullOrEmpty(runtime.Username))
            {
                if (string.Equals(migration.Username, runtime.Username, StringComparison.Ordinal))
                {
                    throw Refuse(refusalPrefix,
                        $"ConnectionStrings:{name} logs in as the API's own role {runtime.Username}. Migrations run as a separate login that may take the owner role.");
                }

                if (ownerRole is not null && string.Equals(ownerRole, runtime.Username, StringComparison.Ordinal))
                {
                    throw Refuse(refusalPrefix,
                        $"{OwnerRoleKey} names the API's own role {runtime.Username}. The owner role must be one the API's role does not belong to.");
                }
            }
        }

        if (ownerRole is not null)
        {
            migration.Options = string.IsNullOrWhiteSpace(migration.Options)
                ? $"-c role={ownerRole}"
                : $"{migration.Options} -c role={ownerRole}";
        }

        return new Plan(migration.ConnectionString, name, ownerRole);
    }

    private static bool IsUnset(string? value) =>
        string.IsNullOrWhiteSpace(value) || string.Equals(value.Trim(), Placeholder, StringComparison.Ordinal);

    private static NpgsqlConnectionStringBuilder? TryParse(string? connectionString)
    {
        if (IsUnset(connectionString))
        {
            return null;
        }

        try
        {
            var builder = new NpgsqlConnectionStringBuilder(connectionString);
            return string.IsNullOrEmpty(builder.Host) && string.IsNullOrEmpty(builder.Database) ? null : builder;
        }
        catch (Exception ex) when (ex is ArgumentException or FormatException or KeyNotFoundException)
        {
            return null;
        }
    }

    private static bool SameDatabase(NpgsqlConnectionStringBuilder a, NpgsqlConnectionStringBuilder b) =>
        string.Equals(a.Host, b.Host, StringComparison.OrdinalIgnoreCase)
        && a.Port == b.Port
        && string.Equals(a.Database, b.Database, StringComparison.Ordinal);

    private static RefusedException Refuse(string refusalPrefix, string reason) => new($"{refusalPrefix}: {reason} Nothing was changed.");
}
