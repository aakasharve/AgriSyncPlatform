// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.daily_log_plot_entries</c>: each plot's own context of one record over several plots (see <see cref="DailyLogPlotEntry"/>).
/// Farm isolation (FORCE row security on <c>farm_id</c>, the member read policy) and the app role's grants live in the migration
/// (<c>AddDailyLogPlotEntries</c>), because EF cannot express them. No foreign keys, on purpose, as <c>input_use_facts</c>: the rows
/// are derived and rebuildable, and the demo-farm clear and the test-fixture reset delete saved records and know nothing of this
/// table, so a key would make them fail with 23503; a row is only ever read beside its record, and only while it still stands for it.
/// No quantity, labour or money column exists, on purpose (P7).
/// </summary>
internal sealed class DailyLogPlotEntryConfiguration : IEntityTypeConfiguration<DailyLogPlotEntry>
{
    public void Configure(EntityTypeBuilder<DailyLogPlotEntry> builder)
    {
        builder.ToTable("daily_log_plot_entries", t =>
        {
            t.HasCheckConstraint("ck_daily_log_plot_entries_day_of_season", "day_of_season IS NULL OR day_of_season >= 0");
            t.HasCheckConstraint(
                "ck_daily_log_plot_entries_day_zero_source",
                "day_zero_source IS NULL OR day_zero_source IN ('schedule', 'crop-cycle-start', 'stated-later')");
            // Nothing is said of a plot without its season; a day only with the day 0 it counts from; a stage only with a day.
            t.HasCheckConstraint(
                "ck_daily_log_plot_entries_context",
                "(crop_cycle_id IS NOT NULL OR (crop_name IS NULL AND day_zero_date IS NULL AND schedule_checks IS NULL)) "
                + "AND (day_zero_date IS NULL) = (day_zero_source IS NULL) "
                + "AND (day_zero_date IS NOT NULL OR (schedule_template_id IS NULL AND day_of_season IS NULL)) "
                + "AND (stage_name IS NULL OR day_of_season IS NOT NULL)");
        });
        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).ValueGeneratedNever();

        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.DailyLogId).HasColumnName("daily_log_id").IsRequired();
        builder.Property(x => x.PlotId).HasColumnName("plot_id").IsRequired();
        builder.Property(x => x.RecordDate).HasColumnName("record_date").IsRequired();
        builder.Property(x => x.CropCycleId).HasColumnName("crop_cycle_id");
        builder.Property(x => x.CropName).HasColumnName("crop_name").HasMaxLength(DailyLogPlotEntry.MaxText);
        builder.Property(x => x.DayZeroDate).HasColumnName("day_zero_date");
        builder.Property(x => x.DayZeroSource).HasColumnName("day_zero_source").HasMaxLength(24);
        builder.Property(x => x.ScheduleTemplateId).HasColumnName("schedule_template_id");
        builder.Property(x => x.DayOfSeason).HasColumnName("day_of_season");
        builder.Property(x => x.StageName).HasColumnName("stage_name").HasMaxLength(DailyLogPlotEntry.MaxText);
        builder.Property(x => x.ScheduleChecksJson).HasColumnName("schedule_checks").HasColumnType("jsonb");
        builder.Property(x => x.DerivedAtUtc).HasColumnName("derived_at_utc").IsRequired();

        // One row per plot of a record: a re-derivation replaces the record's rows. Its leading column also serves the read by record.
        builder.HasIndex(x => new { x.DailyLogId, x.PlotId }).IsUnique().HasDatabaseName("ux_daily_log_plot_entries_log_plot");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_daily_log_plot_entries_farm_id");

        builder.Ignore(x => x.ScheduleChecks);
        builder.Ignore(x => x.DomainEvents);
    }
}
