using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using User.Application.Ports;
using User.Domain.Identity;
using User.Domain.Membership;
using User.Infrastructure.Persistence;

namespace AgriSync.Bootstrapper.Infrastructure;

/// <summary>
/// Ensures a permanent blank-experience test account exists.
/// Phone: 0000000000 / Password: real@1234
/// No farm, no plots, no data — shows the app as a brand-new user would see it.
/// Runs on every startup in Development, and elsewhere only with SEED_BLANK_TEST_USER=true; idempotent.
/// NEVER in Production (R17 release review item 9): there the switch is refused with <see cref="ProductionRefusal"/>.
/// </summary>
public sealed class BlankTestUserSeeder(
    UserDbContext userContext,
    IPasswordHasher passwordHasher,
    IHostEnvironment hostEnvironment,
    ILogger<BlankTestUserSeeder> logger)
{
    private const string AppId = "shramsafal";
    private const string Phone = "0000000000";
    private const string Password = "real@1234";
    private const string DisplayName = "New Farmer";

    private static readonly UserId PreferredId =
        new(Guid.Parse("00000000-0000-0000-0000-000000000099"));

    /// <summary>
    /// R17 release review item 9: what is logged (Critical) when <c>SEED_BLANK_TEST_USER</c> is on in Production. Nothing is seeded.
    /// </summary>
    public const string ProductionRefusal =
        "Blank test user NOT seeded: SEED_BLANK_TEST_USER is set, but this is Production. Its password is written in the public "
        + "code, so this account must never exist on the live server. Remove the switch from the live server's settings.";

    public Task SeedAsync(CancellationToken ct = default) =>
        SeedAsync(Environment.GetEnvironmentVariable("SEED_BLANK_TEST_USER"), ct);

    /// <summary>The same, with the switch's value given (a test does not have to change the process environment).</summary>
    public async Task SeedAsync(string? seedSwitch, CancellationToken ct)
    {
        var explicitlyEnabled = string.Equals(
            seedSwitch,
            "true",
            StringComparison.OrdinalIgnoreCase);

        // R17 release review item 9: never in Production, whatever the switch says. Refused loudly, not thrown: a throw here
        // stops the live server's boot (Program.cs rethrows startup failures outside Development), so one wrong switch would
        // become an outage. Nothing is read or written.
        if (hostEnvironment.IsProduction())
        {
            if (explicitlyEnabled)
            {
                logger.LogCritical(ProductionRefusal);
            }

            return;
        }

        if (!hostEnvironment.IsDevelopment() && !explicitlyEnabled)
        {
            logger.LogInformation("Skipping blank test user seeding because environment is {EnvironmentName} and SEED_BLANK_TEST_USER is not enabled.", hostEnvironment.EnvironmentName);
            return;
        }

        var nowUtc = DateTime.UtcNow;
        var existing = await userContext.Users
            .FirstOrDefaultAsync(u => u.Phone.Value == Phone, ct);

        if (existing is not null)
        {
            // Re-hash password if it changed.
            if (!passwordHasher.Verify(Password, existing.Credential.PasswordHash))
            {
                var replacementId = existing.Id;
                userContext.Users.Remove(existing);
                await userContext.SaveChangesAsync(ct);

                existing = null;
                _ = replacementId; // keep same id on next insert would require re-query; safe to let EF assign
            }
        }

        if (existing is null)
        {
            var user = User.Domain.Identity.User.Register(
                PreferredId,
                PhoneNumber.Create(Phone),
                DisplayName,
                passwordHasher.Hash(Password),
                nowUtc);

            // spec I19 (pre-launch repair, D-23) — a password login no longer verifies a number,
            // so this founder TEST user is marked verified here, on purpose and in the open.
            user.MarkPhoneVerified(nowUtc);

            user.AddMembership(
                Guid.Parse("00000000-0000-0000-0099-000000000001"),
                AppId,
                AppRole.PrimaryOwner,
                nowUtc);

            userContext.Users.Add(user);
            await userContext.SaveChangesAsync(ct);
            return;
        }

        // spec I19 — a test user seeded before the change relied on the (removed) login stamp.
        if (existing.PhoneVerifiedAtUtc is null)
        {
            existing.MarkPhoneVerified(nowUtc);
            await userContext.SaveChangesAsync(ct);
        }

        var membership = existing.Memberships
            .FirstOrDefault(m => m.AppId.Equals(AppId, StringComparison.OrdinalIgnoreCase) && !m.IsRevoked);

        if (membership is null)
        {
            existing.AddMembership(
                Guid.Parse("00000000-0000-0000-0099-000000000002"),
                AppId,
                AppRole.PrimaryOwner,
                nowUtc);
            await userContext.SaveChangesAsync(ct);
        }
    }
}
