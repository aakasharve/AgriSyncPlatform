using AgriSync.BuildingBlocks.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;
using User.Domain.Membership;
using User.Domain.Security;

namespace User.Infrastructure.Persistence;

public sealed class UserDbContext(DbContextOptions<UserDbContext> options) : DbContext(options)
{
    public DbSet<Domain.Identity.User> Users => Set<Domain.Identity.User>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<AppMembership> Memberships => Set<AppMembership>();
    public DbSet<OtpChallenge> OtpChallenges => Set<OtpChallenge>();

    // spec: plr-d10 pilot lane A1 - the pilot codes (hashes only), read and redeemed by the sign-in routes.
    public DbSet<PilotCode> PilotCodes => Set<PilotCode>();

    // spec: plr-d10 pilot lane IDENT (S1) - a person's own identity card ("माझी ओळख"), one row per login.
    public DbSet<Domain.Identity.UserIdentityProfile> UserIdentityProfiles => Set<Domain.Identity.UserIdentityProfile>();

    // spec: plr-d10 pilot lane IDENT (S2) - the government village list (LGD), reference data read by code.
    public DbSet<Places.LgdDistrict> LgdDistricts => Set<Places.LgdDistrict>();
    public DbSet<Places.LgdTaluka> LgdTalukas => Set<Places.LgdTaluka>();
    public DbSet<Places.LgdVillage> LgdVillages => Set<Places.LgdVillage>();
    public DbSet<Places.LgdListVersion> LgdListVersions => Set<Places.LgdListVersion>();

    /// <summary>
    /// T-IGH-03-OUTBOX-WIRING: outbox queue. Maps to the same physical
    /// <c>ssf.outbox_messages</c> table that ShramSafalDbContext owns,
    /// so every writing DbContext drains into a single dispatcher
    /// target. This context does NOT own the table (excluded from
    /// migrations); ShramSafalDbContext's <c>AddOutboxMessages</c>
    /// migration creates and evolves it.
    /// </summary>
    public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("public");
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(UserDbContext).Assembly);

        // T-IGH-03-OUTBOX-WIRING: shared outbox table lives in ssf
        // schema. UserDbContext writes into it but does NOT own it.
        modelBuilder.ApplyConfiguration(new OutboxMessageConfiguration());
        modelBuilder.Entity<OutboxMessage>().ToTable(
            "outbox_messages",
            "ssf",
            t => t.ExcludeFromMigrations());
    }
}
