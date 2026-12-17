using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Crops;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

internal sealed class CropCycleConfiguration : IEntityTypeConfiguration<CropCycle>
{
    public void Configure(EntityTypeBuilder<CropCycle> builder)
    {
        // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - the domain's shape rule for land preparation: a preparation day IS
        // the season's start, and day 1 exists only after one and never before it.
        builder.ToTable("crop_cycles", t => t.HasCheckConstraint(
            "ck_crop_cycles_preparation",
            "(preparation_started_on IS NULL AND day_one_on IS NULL) OR " +
            "(preparation_started_on = start_date AND (day_one_on IS NULL OR day_one_on >= preparation_started_on))"));

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id)
            .ValueGeneratedNever();

        builder.Property(x => x.FarmId)
            .HasColumnName("farm_id")
            .HasConversion(TypedIdConverters.FarmId)
            .IsRequired();

        builder.Property(x => x.PlotId)
            .HasColumnName("plot_id")
            .IsRequired();

        builder.Property(x => x.CropName)
            .HasColumnName("crop_name")
            .HasMaxLength(120)
            .IsRequired();

        builder.Property(x => x.Stage)
            .HasColumnName("stage")
            .HasMaxLength(80)
            .IsRequired();

        builder.Property(x => x.StartDate)
            .HasColumnName("start_date")
            .IsRequired();

        builder.Property(x => x.EndDate)
            .HasColumnName("end_date");

        // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - land preparation before day 1. Nullable, no data rewrite:
        // every existing season stays an ordinary one (both null, day 1 = start_date).
        builder.Property(x => x.PreparationStartedOn)
            .HasColumnName("preparation_started_on");

        builder.Property(x => x.DayOneOn)
            .HasColumnName("day_one_on");

        builder.Property(x => x.CreatedAtUtc)
            .HasColumnName("created_at_utc")
            .IsRequired();

        builder.Property(x => x.ModifiedAtUtc)
            .HasColumnName("modified_at_utc")
            .IsRequired();

        builder.HasIndex(x => new { x.FarmId, x.PlotId, x.StartDate });
        builder.HasIndex(x => x.ModifiedAtUtc);
        builder.Ignore(x => x.DomainEvents);
        builder.Ignore(x => x.DayOne);
        builder.Ignore(x => x.InPreparation);
        builder.Ignore(x => x.CountsFrom);
    }
}
