// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.pilot_voice_checks</c>: one person-checked team test recording per row. Append-only by GRANT (migration
/// <c>AddPilotVoiceChecks</c>: the app role holds SELECT and INSERT only). No farm and no person column (a staff record read only
/// through the platform-seat routes, with no row-level security, like <c>pilot_monthly_costs</c>). The database keeps the rules the
/// tile counts by: team test recordings only, each detail a known word, a kind of miss exactly when a detail is wrong, a wait and a
/// cost that cannot be negative. A correction is a new row naming the row it replaces (one correction per row); the old row stays.
/// </summary>
internal sealed class PilotVoiceCheckConfiguration : IEntityTypeConfiguration<PilotVoiceCheck>
{
    /// <summary>The unique index a racing second correction of the same row hits.</summary>
    internal const string UniqueReplacesIndex = "ux_pilot_voice_checks_replaces";

    private static string Words<T>(PilotWordList<T> list) where T : struct, Enum =>
        string.Join(",", list.Words.Select(w => $"'{w}'"));

    public void Configure(EntityTypeBuilder<PilotVoiceCheck> builder)
    {
        var details = Words(PilotVoiceCheckWords.Detail);
        builder.ToTable("pilot_voice_checks", t =>
        {
            // Farmers' own recordings wait for the legal check of the consent notice: the table takes team test recordings only.
            t.HasCheckConstraint("ck_pilot_voice_checks_team_test_only", "recording_from = 'team_test'");
            t.HasCheckConstraint(
                "ck_pilot_voice_checks_details",
                $"plot IN ({details}) AND workers IN ({details}) AND amount IN ({details}) AND money IN ({details})");
            t.HasCheckConstraint(
                "ck_pilot_voice_checks_a_detail_said",
                "NOT (plot = 'not_said' AND workers = 'not_said' AND amount = 'not_said' AND money = 'not_said')");
            t.HasCheckConstraint(
                "ck_pilot_voice_checks_miss",
                $"(kind_of_miss IS NULL) = NOT ('wrong' IN (plot, workers, amount, money)) "
                + $"AND (kind_of_miss IS NULL OR kind_of_miss IN ({Words(PilotVoiceCheckWords.Miss)}))");
            t.HasCheckConstraint(
                "ck_pilot_voice_checks_wait",
                $"wait_seconds IS NULL OR (wait_seconds >= 0 AND wait_seconds <= {PilotVoiceCheck.MaxWaitSeconds:0})");
            t.HasCheckConstraint("ck_pilot_voice_checks_cost", "cost_units IS NULL OR cost_units >= 0");
            t.HasCheckConstraint("ck_pilot_voice_checks_not_self", "replaces_check_id IS NULL OR replaces_check_id <> id");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.CheckedOn).HasColumnName("checked_on").IsRequired();
        builder.Property(x => x.RecordingFrom).HasColumnName("recording_from").HasMaxLength(16)
            .HasConversion(v => PilotVoiceCheckWords.RecordingFrom.Word(v), w => PilotVoiceCheckWords.RecordingFrom.Parse(w))
            .IsRequired();
        builder.Property(x => x.RecordingLabel).HasColumnName("recording_label").HasMaxLength(PilotVoiceCheck.MaxLabelLength).IsRequired();
        builder.Property(x => x.SpeechModel).HasColumnName("speech_model").HasMaxLength(PilotVoiceCheck.MaxModelLength).IsRequired();
        builder.Property(x => x.SpeechModelVersion).HasColumnName("speech_model_version")
            .HasMaxLength(PilotVoiceCheck.MaxVersionLength).IsRequired();
        builder.Property(x => x.UnderstandingModel).HasColumnName("understanding_model")
            .HasMaxLength(PilotVoiceCheck.MaxModelLength).IsRequired();
        builder.Property(x => x.UnderstandingModelVersion).HasColumnName("understanding_model_version")
            .HasMaxLength(PilotVoiceCheck.MaxVersionLength).IsRequired();
        builder.Property(x => x.PromptVersion).HasColumnName("prompt_version").HasMaxLength(PilotVoiceCheck.MaxVersionLength).IsRequired();
        builder.Property(x => x.WhatWasSaid).HasColumnName("what_was_said").HasMaxLength(PilotVoiceCheck.MaxWordsLength).IsRequired();
        builder.Property(x => x.WhatTheAppGot).HasColumnName("what_the_app_got").HasMaxLength(PilotVoiceCheck.MaxWordsLength).IsRequired();
        foreach (var (detail, column) in new[]
                 {
                     (nameof(PilotVoiceCheck.Plot), "plot"), (nameof(PilotVoiceCheck.Workers), "workers"),
                     (nameof(PilotVoiceCheck.Amount), "amount"), (nameof(PilotVoiceCheck.Money), "money"),
                 })
        {
            builder.Property<PilotVoiceDetail>(detail).HasColumnName(column).HasMaxLength(16)
                .HasConversion(v => PilotVoiceCheckWords.Detail.Word(v), w => PilotVoiceCheckWords.Detail.Parse(w))
                .IsRequired();
        }

        builder.Property(x => x.KindOfMiss).HasColumnName("kind_of_miss").HasMaxLength(24)
            .HasConversion(
                v => v == null ? null : PilotVoiceCheckWords.Miss.Word(v.Value),
                w => w == null ? null : PilotVoiceCheckWords.Miss.Parse(w));
        builder.Property(x => x.WaitSeconds).HasColumnName("wait_seconds").HasPrecision(6, 1);
        builder.Property(x => x.CostUnits).HasColumnName("cost_units").HasPrecision(10, 4);
        builder.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id").IsRequired();
        builder.Property(x => x.EnteredAtUtc).HasColumnName("entered_at_utc").IsRequired();
        builder.Property(x => x.ReplacesCheckId).HasColumnName("replaces_check_id");

        // One correction per row: a second correction of the same row would fork its history.
        builder.HasIndex(x => x.ReplacesCheckId)
            .IsUnique()
            .HasDatabaseName(UniqueReplacesIndex)
            .HasFilter("replaces_check_id IS NOT NULL");

        // The overview reads every row in the order they were entered.
        builder.HasIndex(x => x.EnteredAtUtc)
            .HasDatabaseName("ix_pilot_voice_checks_entered");

        // A correction names a row of this table; rows are never deleted, so the line cannot break.
        builder.HasOne<PilotVoiceCheck>()
            .WithMany()
            .HasForeignKey(x => x.ReplacesCheckId)
            .HasConstraintName("fk_pilot_voice_checks_replaces")
            .OnDelete(DeleteBehavior.Restrict);

        builder.Ignore(x => x.Details);
        builder.Ignore(x => x.EveryDetailRight);
        builder.Ignore(x => x.DomainEvents);
    }
}
