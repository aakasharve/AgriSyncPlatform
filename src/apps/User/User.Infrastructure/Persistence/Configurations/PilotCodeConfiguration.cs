// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using User.Domain.Security;

namespace User.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>public.pilot_codes</c>: one row per pilot code, holding only the HMAC of the code. The grants (the app role: SELECT and UPDATE
/// only) and the Down() guard live in the <c>AddPilotCodes</c> migration, because EF cannot express them.
/// </summary>
internal sealed class PilotCodeConfiguration : IEntityTypeConfiguration<PilotCode>
{
    public void Configure(EntityTypeBuilder<PilotCode> builder)
    {
        builder.ToTable("pilot_codes", t =>
        {
            t.HasCheckConstraint("ck_pilot_codes_status", "status IN (0, 1, 2)");
            t.HasCheckConstraint("ck_pilot_codes_code_hash", "code_hash ~ '^[0-9a-f]{64}$'");
            t.HasCheckConstraint("ck_pilot_codes_batch_label", "char_length(batch_label) BETWEEN 1 AND 64");
            // Redeemed (1) exactly when it says who and when; Issued (0) and Revoked (2) say neither.
            t.HasCheckConstraint(
                "ck_pilot_codes_redeemed",
                "(status = 1 AND redeemed_by_user_id IS NOT NULL AND redeemed_at_utc IS NOT NULL) "
                + "OR (status IN (0, 2) AND redeemed_by_user_id IS NULL AND redeemed_at_utc IS NULL)");
        });

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();

        builder.Property(x => x.CodeHash).HasColumnName("code_hash").HasColumnType("text").IsRequired();
        builder.Property(x => x.BatchLabel).HasColumnName("batch_label").HasColumnType("text").IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();

        // The concurrency token: the UPDATE that redeems a code carries "WHERE status = 0", so two phones racing one code have one winner.
        builder.Property(x => x.Status)
            .HasColumnName("status")
            .HasColumnType("smallint")
            .HasConversion<short>()
            .IsConcurrencyToken()
            .IsRequired();

        builder.Property(x => x.RedeemedByUserId).HasColumnName("redeemed_by_user_id");
        builder.Property(x => x.RedeemedAtUtc).HasColumnName("redeemed_at_utc");

        builder.HasIndex(x => x.CodeHash).HasDatabaseName("ux_pilot_codes_code_hash").IsUnique();
        // One account redeems at most one code.
        builder.HasIndex(x => x.RedeemedByUserId)
            .HasDatabaseName("ux_pilot_codes_redeemed_by_user_id")
            .IsUnique()
            .HasFilter("redeemed_by_user_id IS NOT NULL");
        builder.HasIndex(x => x.BatchLabel).HasDatabaseName("ix_pilot_codes_batch_label");
    }
}
