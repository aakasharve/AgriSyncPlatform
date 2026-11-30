// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S2)
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// spec: farmer-experiments-fis-2026-11-30 - the seven <c>ssf.experiment*</c> tables of शेतीतील प्रयोग (migration <c>AddFarmerExperiments</c>). Every table
/// carries its own <c>farm_id</c> under FORCE row security (F8: the child's farm is written in the same save as the parent). A child's farm is its
/// parent's by a composite foreign key onto the parent's (<c>id</c>, <c>farm_id</c>) key; the experiment's plot and crop season, and a log link's work log,
/// are checked against the farm by triggers. Grants (append-only by privilege for all but <c>experiments</c>), policies and triggers live in the migration.
/// His words, Sathi text and measurements are separate columns. Enums are stored as smallint (their declared order).
/// </summary>
internal static class ExperimentMapping
{
    internal static readonly Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<UserId?, Guid?> NullableUserId =
        new(v => v.HasValue ? (Guid?)v.Value.Value : null, v => v.HasValue ? (UserId?)new UserId(v.Value) : null);

    internal static void Stamp<T>(EntityTypeBuilder<T> builder, bool required)
        where T : class
    {
        builder.Property<string>("PromptVersion").HasColumnName("prompt_version").HasMaxLength(80).IsRequired(required);
        builder.Property<string>("PromptHash").HasColumnName("prompt_hash").HasMaxLength(64).IsRequired(required);
        builder.Property<string>("Model").HasColumnName("model").HasMaxLength(80).IsRequired(required);
    }
}

internal sealed class ExperimentConfiguration : IEntityTypeConfiguration<Experiment>
{
    public void Configure(EntityTypeBuilder<Experiment> builder)
    {
        builder.ToTable("experiments", t =>
        {
            t.HasCheckConstraint("ck_experiments_status", "status IN (0, 1, 2, 3)");
            t.HasCheckConstraint("ck_experiments_version_no", "current_version_no >= 0");
            t.HasCheckConstraint("ck_experiments_closed", "(close_id IS NULL) = (status IN (0, 1))");
        });

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.HasAlternateKey(x => new { x.Id, x.FarmId }).HasName("ux_experiments_id_farm");

        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.PlotId).HasColumnName("plot_id").IsRequired();
        builder.Property(x => x.CropCycleId).HasColumnName("crop_cycle_id");
        builder.Property(x => x.IdeaText).HasColumnName("idea_text").HasMaxLength(Experiment.MaxIdeaLength).IsRequired();
        builder.Property(x => x.IdeaMode).HasColumnName("idea_mode").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.StartKind).HasColumnName("start_kind").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.Status).HasColumnName("status").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.CurrentVersionNo).HasColumnName("current_version_no").IsRequired();
        builder.Property(x => x.ConfirmedVersionId).HasColumnName("confirmed_version_id");
        builder.Property(x => x.StartDate).HasColumnName("start_date").HasColumnType("date");
        builder.Property(x => x.RemindersOn).HasColumnName("reminders_on").IsRequired();
        builder.Property(x => x.CreatedBy).HasColumnName("created_by_user_id").HasConversion(TypedIdConverters.UserId).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();
        builder.Property(x => x.ModifiedAtUtc).HasColumnName("modified_at_utc").IsRequired();
        builder.Property(x => x.CloseId).HasColumnName("close_id");
        builder.Property(x => x.CloseKind).HasColumnName("close_kind").HasColumnType("smallint").HasConversion<short?>();
        builder.Property(x => x.Conclusion).HasColumnName("conclusion").HasMaxLength(Experiment.MaxConclusionLength);
        builder.Property(x => x.ConclusionMode).HasColumnName("conclusion_mode").HasColumnType("smallint").HasConversion<short?>();
        builder.Property(x => x.FinalOutcome).HasColumnName("final_outcome").HasColumnType("smallint").HasConversion<short?>();
        builder.Property(x => x.ClosedBy).HasColumnName("closed_by_user_id").HasConversion(ExperimentMapping.NullableUserId);
        builder.Property(x => x.ClosedAtUtc).HasColumnName("closed_at_utc");

        builder.HasMany(x => x.Versions)
            .WithOne()
            .HasForeignKey(v => new { v.ExperimentId, v.FarmId })
            .HasPrincipalKey(x => new { x.Id, x.FarmId })
            .HasConstraintName("fk_experiment_versions_experiment_farm")
            .OnDelete(DeleteBehavior.Restrict);
        builder.Navigation(x => x.Versions).HasField("_versions").UsePropertyAccessMode(PropertyAccessMode.Field);

        builder.HasIndex(x => new { x.FarmId, x.PlotId, x.Status }).HasDatabaseName("ix_experiments_farm_plot_status");
        builder.Ignore(x => x.DomainEvents);
    }
}

internal sealed class ExperimentVersionConfiguration : IEntityTypeConfiguration<ExperimentVersion>
{
    public void Configure(EntityTypeBuilder<ExperimentVersion> builder)
    {
        builder.ToTable("experiment_versions", t =>
        {
            t.HasCheckConstraint("ck_experiment_versions_no", "version_no >= 1");
            t.HasCheckConstraint("ck_experiment_versions_kind", "kind IN (0, 1, 2)");
        });

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.ExperimentId).HasColumnName("experiment_id").IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.VersionNo).HasColumnName("version_no").IsRequired();
        builder.Property(x => x.Kind).HasColumnName("kind").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.ProtocolSchema).HasColumnName("protocol_schema").IsRequired();
        builder.Property(x => x.ProtocolJson).HasColumnName("protocol_json").HasColumnType("jsonb").IsRequired();
        builder.Property(x => x.StartDate).HasColumnName("start_date").HasColumnType("date");
        builder.Property(x => x.ChangeNote).HasColumnName("change_note").HasMaxLength(ExperimentVersion.MaxChangeNoteLength);
        builder.Property(x => x.SaidText).HasColumnName("said_text").HasMaxLength(ExperimentVersion.MaxSaidTextLength);
        ExperimentMapping.Stamp(builder, required: false);
        builder.Property(x => x.CreatedBy).HasColumnName("created_by_user_id").HasConversion(TypedIdConverters.UserId).IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();

        builder.HasIndex(x => new { x.ExperimentId, x.VersionNo }).IsUnique().HasDatabaseName("ux_experiment_versions_experiment_no");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_experiment_versions_farm");
        builder.Ignore(x => x.Stamp);
        builder.Ignore(x => x.DomainEvents);
    }
}

internal sealed class ExperimentAnswerConfiguration : IEntityTypeConfiguration<ExperimentAnswer>
{
    public void Configure(EntityTypeBuilder<ExperimentAnswer> builder)
    {
        builder.ToTable("experiment_answers");

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.ExperimentId).HasColumnName("experiment_id").IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.QuestionKey).HasColumnName("question_key").HasMaxLength(80).IsRequired();
        builder.Property(x => x.QuestionJson).HasColumnName("question_json").HasMaxLength(ExperimentAnswer.MaxQuestionJsonLength).IsRequired();
        builder.Property(x => x.QuestionSource).HasColumnName("question_source").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.PromptVersion).HasColumnName("prompt_version").HasMaxLength(80);
        builder.Property(x => x.PromptHash).HasColumnName("prompt_hash").HasMaxLength(64);
        builder.Property(x => x.AnswerText).HasColumnName("answer_text").HasMaxLength(ExperimentAnswer.MaxAnswerLength).IsRequired();
        builder.Property(x => x.AnswerMode).HasColumnName("answer_mode").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.FromKey).HasColumnName("from_key").HasMaxLength(80);
        builder.Property(x => x.ByUserId).HasColumnName("by_user_id").HasConversion(TypedIdConverters.UserId).IsRequired();
        builder.Property(x => x.AnsweredAtUtc).HasColumnName("answered_at_utc").IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();

        builder.HasOne<Experiment>().WithMany()
            .HasForeignKey(x => new { x.ExperimentId, x.FarmId })
            .HasPrincipalKey(e => new { e.Id, e.FarmId })
            .HasConstraintName("fk_experiment_answers_experiment_farm")
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => new { x.ExperimentId, x.QuestionKey }).HasDatabaseName("ix_experiment_answers_experiment_key");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_experiment_answers_farm");
        builder.Ignore(x => x.DomainEvents);
    }
}

internal sealed class ExperimentObservationConfiguration : IEntityTypeConfiguration<ExperimentObservation>
{
    public void Configure(EntityTypeBuilder<ExperimentObservation> builder)
    {
        builder.ToTable("experiment_observations", t =>
        {
            t.HasCheckConstraint("ck_experiment_observations_day", $"day_number BETWEEN 0 AND {ExperimentObservation.MaxDayNumber}");
            // D-209b / P1: a work-log observation names its log and is never reviewed at record; a farmer's names no log.
            t.HasCheckConstraint("ck_experiment_observations_source",
                "(source = 1 AND daily_log_id IS NOT NULL AND NOT reviewed_at_record) OR (source = 0 AND daily_log_id IS NULL)");
        });

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.HasAlternateKey(x => new { x.Id, x.FarmId }).HasName("ux_experiment_observations_id_farm");
        builder.Property(x => x.ExperimentId).HasColumnName("experiment_id").IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.PlotId).HasColumnName("plot_id").IsRequired();
        builder.Property(x => x.PlanItemId).HasColumnName("plan_item_id").HasMaxLength(3);
        builder.Property(x => x.DayNumber).HasColumnName("day_number").IsRequired();
        builder.Property(x => x.Said).HasColumnName("said").HasMaxLength(ExperimentObservation.MaxSaidLength).IsRequired();
        builder.Property(x => x.SaidMode).HasColumnName("said_mode").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.Outcome).HasColumnName("outcome").HasColumnType("smallint").HasConversion<short?>();
        builder.Property(x => x.FollowUpJson).HasColumnName("follow_up_json").HasMaxLength(ExperimentObservation.MaxFollowUpJsonLength);
        builder.Property(x => x.ByUserId).HasColumnName("by_user_id").HasConversion(TypedIdConverters.UserId).IsRequired();
        builder.Property(x => x.RecordedAtUtc).HasColumnName("recorded_at_utc").IsRequired();
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();
        builder.Property(x => x.Source).HasColumnName("source").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.DailyLogId).HasColumnName("daily_log_id");
        builder.Property(x => x.ReviewedAtRecord).HasColumnName("reviewed_at_record").IsRequired();

        builder.HasOne<Experiment>().WithMany()
            .HasForeignKey(x => new { x.ExperimentId, x.FarmId })
            .HasPrincipalKey(e => new { e.Id, e.FarmId })
            .HasConstraintName("fk_experiment_observations_experiment_farm")
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => new { x.ExperimentId, x.DailyLogId })
            .HasFilter("source = 1")
            .HasDatabaseName("ix_experiment_observations_work_log");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_experiment_observations_farm");
        builder.Ignore(x => x.DomainEvents);
    }
}

internal sealed class ExperimentObservationReadingConfiguration : IEntityTypeConfiguration<ExperimentObservationReading>
{
    public void Configure(EntityTypeBuilder<ExperimentObservationReading> builder)
    {
        builder.ToTable("experiment_observation_readings", t =>
            t.HasCheckConstraint("ck_experiment_observation_readings_count", $"measurement_count BETWEEN 0 AND {ExperimentObservationReading.MaxMeasurements}"));

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.ObservationId).HasColumnName("observation_id").IsRequired();
        builder.Property(x => x.ExperimentId).HasColumnName("experiment_id").IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.MeasurementsJson).HasColumnName("measurements_json").HasMaxLength(ExperimentObservationReading.MaxJsonLength).IsRequired();
        builder.Property(x => x.MeasurementCount).HasColumnName("measurement_count").IsRequired();
        builder.Property(x => x.Seen).HasColumnName("seen").HasMaxLength(ExperimentObservationReading.MaxSeenLength);
        builder.Property(x => x.SathiLine).HasColumnName("sathi_line").HasMaxLength(ExperimentObservationReading.MaxSathiLineLength);
        builder.Property(x => x.FollowUpJson).HasColumnName("follow_up_json").HasMaxLength(ExperimentObservationReading.MaxJsonLength);
        ExperimentMapping.Stamp(builder, required: true);
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();

        builder.HasOne<ExperimentObservation>().WithMany()
            .HasForeignKey(x => new { x.ObservationId, x.FarmId })
            .HasPrincipalKey(o => new { o.Id, o.FarmId })
            .HasConstraintName("fk_experiment_observation_readings_observation_farm")
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => x.ObservationId).IsUnique().HasDatabaseName("ux_experiment_observation_readings_observation");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_experiment_observation_readings_farm");
        builder.Ignore(x => x.Stamp);
        builder.Ignore(x => x.DomainEvents);
    }
}

internal sealed class ExperimentObservationReviewConfiguration : IEntityTypeConfiguration<ExperimentObservationReview>
{
    public void Configure(EntityTypeBuilder<ExperimentObservationReview> builder)
    {
        builder.ToTable("experiment_observation_reviews", t =>
            t.HasCheckConstraint("ck_experiment_observation_reviews_decision", "decision IN (0, 1)"));

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.ObservationId).HasColumnName("observation_id").IsRequired();
        builder.Property(x => x.ExperimentId).HasColumnName("experiment_id").IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.Decision).HasColumnName("decision").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.Outcome).HasColumnName("outcome").HasColumnType("smallint").HasConversion<short?>();
        builder.Property(x => x.ByUserId).HasColumnName("by_user_id").HasConversion(TypedIdConverters.UserId).IsRequired();
        builder.Property(x => x.AtUtc).HasColumnName("at_utc").IsRequired();

        builder.HasOne<ExperimentObservation>().WithMany()
            .HasForeignKey(x => new { x.ObservationId, x.FarmId })
            .HasPrincipalKey(o => new { o.Id, o.FarmId })
            .HasConstraintName("fk_experiment_observation_reviews_observation_farm")
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => new { x.ObservationId, x.AtUtc }).HasDatabaseName("ix_experiment_observation_reviews_observation_at");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_experiment_observation_reviews_farm");
        builder.Ignore(x => x.DomainEvents);
    }
}

internal sealed class ExperimentLogLinkConfiguration : IEntityTypeConfiguration<ExperimentLogLink>
{
    public void Configure(EntityTypeBuilder<ExperimentLogLink> builder)
    {
        builder.ToTable("experiment_log_links", t =>
            t.HasCheckConstraint("ck_experiment_log_links_outcome", "(feed_outcome = 0) = (observation_id IS NOT NULL) AND feed_outcome IN (0, 1)"));

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.ExperimentId).HasColumnName("experiment_id").IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").HasConversion(TypedIdConverters.FarmId).IsRequired();
        builder.Property(x => x.DailyLogId).HasColumnName("daily_log_id").IsRequired();
        builder.Property(x => x.FeedOutcome).HasColumnName("feed_outcome").HasColumnType("smallint").HasConversion<short>().IsRequired();
        builder.Property(x => x.ObservationId).HasColumnName("observation_id");
        ExperimentMapping.Stamp(builder, required: true);
        builder.Property(x => x.CreatedAtUtc).HasColumnName("created_at_utc").IsRequired();

        builder.HasOne<Experiment>().WithMany()
            .HasForeignKey(x => new { x.ExperimentId, x.FarmId })
            .HasPrincipalKey(e => new { e.Id, e.FarmId })
            .HasConstraintName("fk_experiment_log_links_experiment_farm")
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => new { x.ExperimentId, x.DailyLogId }).IsUnique().HasDatabaseName("ux_experiment_log_links_experiment_log");
        builder.HasIndex(x => x.FarmId).HasDatabaseName("ix_experiment_log_links_farm");
        builder.Ignore(x => x.Stamp);
        builder.Ignore(x => x.DomainEvents);
    }
}
