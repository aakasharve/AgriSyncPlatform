// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

internal sealed class PlotBoundaryConfiguration : IEntityTypeConfiguration<PlotBoundary>
{
    public void Configure(EntityTypeBuilder<PlotBoundary> builder)
    {
        builder.ToTable("plot_boundaries");

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id)
            .HasColumnName("id")
            .ValueGeneratedNever();

        builder.Property(x => x.FarmId)
            .HasColumnName("farm_id")
            .HasConversion(TypedIdConverters.FarmId)
            .IsRequired();

        builder.Property(x => x.OwnerAccountId)
            .HasColumnName("owner_account_id")
            .HasConversion(TypedIdConverters.OwnerAccountId)
            .IsRequired();

        builder.Property(x => x.PlotId)
            .HasColumnName("plot_id")
            .IsRequired();

        builder.Property(x => x.PointsJson)
            .HasColumnName("points_json")
            .HasColumnType("jsonb")
            .IsRequired();

        builder.Property(x => x.AreaAcres)
            .HasColumnName("area_acres")
            .HasPrecision(18, 4)
            .IsRequired();

        builder.Property(x => x.CentreLat)
            .HasColumnName("centre_lat")
            .IsRequired();

        builder.Property(x => x.CentreLng)
            .HasColumnName("centre_lng")
            .IsRequired();

        builder.Property(x => x.Source)
            .HasColumnName("source")
            .HasConversion<string>()
            .HasMaxLength(40)
            .IsRequired();

        builder.Property(x => x.Version)
            .HasColumnName("version")
            .IsRequired();

        builder.Property(x => x.IsActive)
            .HasColumnName("is_active")
            .IsRequired();

        builder.Property(x => x.CreatedByUserId)
            .HasColumnName("created_by_user_id")
            .HasConversion(TypedIdConverters.UserId)
            .IsRequired();

        builder.Property(x => x.CreatedAtUtc)
            .HasColumnName("created_at_utc")
            .IsRequired();

        builder.Property(x => x.ArchivedAtUtc)
            .HasColumnName("archived_at_utc");

        // The pull: a farm's rows saved after the cursor.
        builder.HasIndex(x => new { x.FarmId, x.CreatedAtUtc })
            .HasDatabaseName("ix_plot_boundaries_farm_id_created_at_utc");

        builder.HasIndex(x => x.PlotId)
            .IsUnique()
            .HasDatabaseName("ux_plot_boundaries_active_plot_id")
            .HasFilter("is_active = TRUE");

        // No foreign keys on purpose (doctrine E4): the migration's place trigger refuses a row whose plot is not on its farm.
        builder.Ignore(x => x.DomainEvents);
    }
}
