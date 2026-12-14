// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.pilot_monthly_costs</c>: what serving the pilot cost the team, one row per entry. Append-only by GRANT (migration
/// <c>AddPilotMonthlyCosts</c>: the app role holds SELECT and INSERT only). No farm and no person column: a staff record read only
/// through the platform-seat routes, with no row-level security, like <c>pilot_actions</c>. A correction is a new row naming the
/// row it replaces (one correction per row, so the history never forks); the old row stays.
/// </summary>
internal sealed class PilotMonthlyCostConfiguration : IEntityTypeConfiguration<PilotMonthlyCost>
{
    /// <summary>The unique index a racing second correction of the same row hits.</summary>
    internal const string UniqueReplacesIndex = "ux_pilot_monthly_costs_replaces";

    public void Configure(EntityTypeBuilder<PilotMonthlyCost> builder)
    {
        builder.ToTable("pilot_monthly_costs", t =>
        {
            t.HasCheckConstraint(
                "ck_pilot_monthly_costs_kind",
                $"kind IN ({string.Join(",", PilotMonthlyCostWords.Kind.Words.Select(w => $"'{w}'"))})");
            t.HasCheckConstraint("ck_pilot_monthly_costs_rupees", "rupees >= 0");
            t.HasCheckConstraint("ck_pilot_monthly_costs_month", "EXTRACT(DAY FROM month) = 1");
            t.HasCheckConstraint("ck_pilot_monthly_costs_not_self", "replaces_cost_id IS NULL OR replaces_cost_id <> id");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.Month).HasColumnName("month").IsRequired();
        builder.Property(x => x.Kind).HasColumnName("kind").HasMaxLength(24)
            .HasConversion(value => PilotMonthlyCostWords.Kind.Word(value), word => PilotMonthlyCostWords.Kind.Parse(word))
            .IsRequired();
        builder.Property(x => x.Rupees).HasColumnName("rupees").IsRequired();
        builder.Property(x => x.OneOffResearch).HasColumnName("one_off_research").IsRequired();
        builder.Property(x => x.Note).HasColumnName("note").HasMaxLength(PilotMonthlyCost.MaxNoteLength);
        builder.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id").IsRequired();
        builder.Property(x => x.EnteredAtUtc).HasColumnName("entered_at_utc").IsRequired();
        builder.Property(x => x.ReplacesCostId).HasColumnName("replaces_cost_id");

        // One correction per row: a second correction of the same row would fork its history.
        builder.HasIndex(x => x.ReplacesCostId)
            .IsUnique()
            .HasDatabaseName(UniqueReplacesIndex)
            .HasFilter("replaces_cost_id IS NOT NULL");

        // The overview reads the month's rows.
        builder.HasIndex(x => x.Month)
            .HasDatabaseName("ix_pilot_monthly_costs_month");

        // A correction names a row of this table; rows are never deleted, so the line cannot break.
        builder.HasOne<PilotMonthlyCost>()
            .WithMany()
            .HasForeignKey(x => x.ReplacesCostId)
            .HasConstraintName("fk_pilot_monthly_costs_replaces")
            .OnDelete(DeleteBehavior.Restrict);

        builder.Ignore(x => x.DomainEvents);
    }
}
