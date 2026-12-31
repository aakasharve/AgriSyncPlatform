// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.pilot_farm_profiles</c>: each pilot farm's starting profile, entered by the team. Append-only by GRANT (migration
/// <c>AddPilotFarmProfiles</c>: the app role holds SELECT and INSERT only). A staff record about farms read only through the
/// platform-seat routes, with no row-level security, like <c>pilot_research_events</c> and <c>pilot_actions</c>. Each farm's
/// history is one line: one first row per farm and one correction per row, so a farm has exactly one current profile. The
/// database refuses an answer without the farmer's yes, and an erased row that still holds an answer.
/// </summary>
internal sealed class PilotFarmProfileConfiguration : IEntityTypeConfiguration<PilotFarmProfile>
{
    /// <summary>The unique index a racing second correction of the same row hits.</summary>
    internal const string UniqueReplacesIndex = "ux_pilot_farm_profiles_replaces";

    /// <summary>The unique index a racing second first profile of the same farm hits.</summary>
    internal const string UniqueFirstRowIndex = "ux_pilot_farm_profiles_farm_first_row";

    /// <summary>Every answer column, in the plan's order (the erasure scrub clears exactly these).</summary>
    internal static readonly string[] AnswerColumns =
    [
        "age_group", "phone_comfort", "reading_comfort_and_language", "main_crop_and_stage", "plots_used", "labour_dependency",
        "records_kept_before", "who_manages_the_farm", "network_at_the_farm", "why_they_tried_it",
    ];

    private static readonly string AllAnswersEmpty = string.Join(" AND ", AnswerColumns.Select(c => $"{c} IS NULL"));

    public void Configure(EntityTypeBuilder<PilotFarmProfile> builder)
    {
        builder.ToTable("pilot_farm_profiles", t =>
        {
            t.HasCheckConstraint("ck_pilot_farm_profiles_no_answers_without_yes", $"farmer_said_yes OR ({AllAnswersEmpty})");
            t.HasCheckConstraint("ck_pilot_farm_profiles_erased_means_empty", $"answers_erased_at_utc IS NULL OR ({AllAnswersEmpty})");
            t.HasCheckConstraint("ck_pilot_farm_profiles_not_self", "replaces_profile_id IS NULL OR replaces_profile_id <> id");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").IsRequired();
        builder.Property(x => x.RecordedOn).HasColumnName("recorded_on").IsRequired();
        builder.Property(x => x.FarmerSaidYes).HasColumnName("farmer_said_yes").IsRequired();
        builder.Property(x => x.AgeGroup).HasColumnName("age_group").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.PhoneComfort).HasColumnName("phone_comfort").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.ReadingComfortAndLanguage).HasColumnName("reading_comfort_and_language")
            .HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.MainCropAndStage).HasColumnName("main_crop_and_stage").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.PlotsUsed).HasColumnName("plots_used").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.LabourDependency).HasColumnName("labour_dependency").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.RecordsKeptBefore).HasColumnName("records_kept_before").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.WhoManagesTheFarm).HasColumnName("who_manages_the_farm").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.NetworkAtTheFarm).HasColumnName("network_at_the_farm").HasMaxLength(PilotFarmProfile.MaxAnswerLength);
        builder.Property(x => x.WhyTheyTriedIt).HasColumnName("why_they_tried_it").HasMaxLength(PilotFarmProfile.MaxWhyTriedLength);
        builder.Property(x => x.AnswersErasedAtUtc).HasColumnName("answers_erased_at_utc");
        builder.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id").IsRequired();
        builder.Property(x => x.EnteredAtUtc).HasColumnName("entered_at_utc").IsRequired();
        builder.Property(x => x.ReplacesProfileId).HasColumnName("replaces_profile_id");

        // One correction per row: a second correction of the same row would fork the farm's history.
        builder.HasIndex(x => x.ReplacesProfileId)
            .IsUnique()
            .HasDatabaseName(UniqueReplacesIndex)
            .HasFilter("replaces_profile_id IS NOT NULL");

        // One first profile per farm: a second one must be a correction of the first.
        builder.HasIndex(x => x.FarmId)
            .IsUnique()
            .HasDatabaseName(UniqueFirstRowIndex)
            .HasFilter("replaces_profile_id IS NULL");

        // The overview and the farm page read the pilot farms' rows.
        builder.HasIndex(x => new { x.FarmId, x.EnteredAtUtc })
            .HasDatabaseName("ix_pilot_farm_profiles_farm_entered");

        // A correction names a row of this table; rows are never deleted, so the line cannot break.
        builder.HasOne<PilotFarmProfile>()
            .WithMany()
            .HasForeignKey(x => x.ReplacesProfileId)
            .HasConstraintName("fk_pilot_farm_profiles_replaces")
            .OnDelete(DeleteBehavior.Restrict);

        builder.Ignore(x => x.Answers);
        builder.Ignore(x => x.DomainEvents);
    }
}
