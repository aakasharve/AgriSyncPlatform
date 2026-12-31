using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

internal sealed class DailyLogConfiguration : IEntityTypeConfiguration<DailyLog>
{
    public void Configure(EntityTypeBuilder<DailyLog> builder)
    {
        // spec: plr-d10 pilot lane PERM - ck_daily_logs_money_audience: a record's money is either its normal readers' (NULL) or the registrant's and
        // its maker's ('OnlyMe'); nothing else is a value.
        builder.ToTable("daily_logs", t => t.HasCheckConstraint(
            "ck_daily_logs_money_audience",
            "money_audience IS NULL OR money_audience = 'OnlyMe'"));

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id)
            .ValueGeneratedNever();

        builder.Property(x => x.FarmId)
            .HasColumnName("farm_id")
            .HasConversion(TypedIdConverters.FarmId)
            .IsRequired();

        // LABOUR_PHASE2 P2.1 — farm context durable.
        //
        // scope: the farmer's explicit spatial assertion (Plot | MultiPlot |
        // Farm), stored as the literal enum member name. Same shape as
        // disturbance_events.scope (DisturbanceEventConfiguration.cs:17-18):
        // varchar(10) + HasConversion<string>(). The ck_daily_logs_scope CHECK
        // compares against these exact strings.
        builder.Property(x => x.Scope)
            .HasColumnName("scope")
            .HasConversion<string>()
            .HasMaxLength(10)
            .IsRequired();

        // plot_ids: the CANONICAL spatial assertion — a set, because one shared
        // engagement over three plots is one engagement (founder decision O-2).
        // PrimitiveCollection with a List<Guid> backing field, no converter and
        // no comparer, copied from the one live uuid[] mapping in this model
        // (TestInstanceConfiguration.cs:117-128). PrimitiveCollection is what
        // lets both Npgsql (native uuid[]) and the EF InMemory provider (an
        // in-process list) materialise it — the unit-test harnesses run without
        // Npgsql. day_ledgers.global_expense_ids is NOT a usable precedent: the
        // column exists but has had no EF mapping since Feb 2026.
        builder.PrimitiveCollection<List<Guid>>("_plotIds")
            .HasField("_plotIds")
            .UsePropertyAccessMode(PropertyAccessMode.Field)
            .HasColumnName("plot_ids")
            .HasColumnType("uuid[]")
            .IsRequired();
        builder.Ignore(x => x.PlotIds);

        // plot_id / crop_cycle_id: NO LONGER IsRequired(). A farm-wide log has
        // no plot and no crop cycle; the honest record of that is NULL welded to
        // an explicit scope by the CHECK, never a fabricated id or a sentinel.
        // plot_id is retained as a compatibility projection of the single-plot
        // case so every existing single-plot reader keeps working untouched.
        builder.Property(x => x.PlotId)
            .HasColumnName("plot_id");

        builder.Property(x => x.CropCycleId)
            .HasColumnName("crop_cycle_id");

        builder.Property(x => x.OperatorUserId)
            .HasColumnName("operator_user_id")
            .HasConversion(TypedIdConverters.UserId)
            .IsRequired();

        builder.Property(x => x.LogDate)
            .HasColumnName("log_date")
            .IsRequired();

        builder.Property(x => x.IdempotencyKey)
            .HasColumnName("idempotency_key")
            .HasMaxLength(150);

        builder.Property(x => x.CreatedAtUtc)
            .HasColumnName("created_at_utc")
            .IsRequired();

        builder.Property(x => x.ModifiedAtUtc)
            .HasColumnName("modified_at_utc")
            .IsRequired();

        builder.OwnsOne(x => x.Location, location =>
        {
            location.Property(x => x.Latitude)
                .HasColumnName("location_latitude")
                .HasPrecision(10, 7);

            location.Property(x => x.Longitude)
                .HasColumnName("location_longitude")
                .HasPrecision(10, 7);

            location.Property(x => x.AccuracyMeters)
                .HasColumnName("location_accuracy_meters")
                .HasPrecision(10, 2);

            location.Property(x => x.Altitude)
                .HasColumnName("location_altitude")
                .HasPrecision(10, 2);

            location.Property(x => x.CapturedAtUtc)
                .HasColumnName("location_captured_at_utc");

            location.Property(x => x.Provider)
                .HasColumnName("location_provider")
                .HasMaxLength(50);

            location.Property(x => x.PermissionState)
                .HasColumnName("location_permission_state")
                .HasMaxLength(30);
        });
        builder.Navigation(x => x.Location).IsRequired(false);

        builder.OwnsOne(x => x.Provenance, p =>
        {
            p.ConfigureProvenance();
            // DATA_PRINCIPLE_SPINE sub-phase 01.4 (F1 snapshot drift fix) —
            // surface the migration's (prompt_version, model_version) compound
            // index on the EF model so the snapshot matches the database.
            p.HasIndex(x => new { x.PromptVersion, x.ModelVersion })
                .HasDatabaseName("ix_daily_logs_prompt_model");
        });
        builder.Navigation(x => x.Provenance).IsRequired();

        builder.Property(x => x.SourceAiJobId)
            .HasColumnName("source_ai_job_id");
        // DATA_PRINCIPLE_SPINE sub-phase 01.4 (F1 snapshot drift fix) —
        // mirror the migration's source_ai_job_id index on the EF model.
        builder.HasIndex(x => x.SourceAiJobId)
            .HasDatabaseName("ix_daily_logs_source_ai_job_id");

        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 1.6 — ADR-DS-015 §C
        // forward-compat seam. The column ships NOT NULL with default
        // '[]'::jsonb so legacy rows backfill deterministically and the
        // future m2m consumer never has to handle a NULL.
        builder.Property(x => x.EvidenceSourcesJson)
            .HasColumnName("evidence_sources")
            .HasColumnType("jsonb")
            .HasDefaultValueSql("'[]'::jsonb")
            .IsRequired();

        // wave-3.10, founder decision 8 (2026-08-16) — the farmer's own statement about
        // the day. Additive and NULLABLE: every log written before this change keeps a
        // NULL here, and PersistedDayRootBuilder omits the key when it is null, so a
        // historical row contributes exactly nothing (P4). No default, no backfill.
        builder.Property(x => x.DayOutcome)
            .HasColumnName("day_outcome")
            .HasMaxLength(32);

        // spec: plr-d10 (I27) — the recording this log was saved from (additive, nullable:
        // every older row and every typed entry has none) and the record's version (additive,
        // NOT NULL DEFAULT 1, so an older server binary inserting without the column still
        // writes a valid row — doctrine E8).
        builder.Property(x => x.VoiceClipId)
            .HasColumnName("voice_clip_id");
        builder.Property(x => x.ContentVersion)
            .HasColumnName("content_version")
            .HasDefaultValue(1)
            .IsRequired();

        // spec: plr-d10 (lane F1, review N12) — the हजेरी door, when it is the door ("labour").
        // Additive and NULLABLE with no default and no back-fill: NULL is "another door, or saved
        // before this was kept" (doctrine P4, E8 — an older binary inserts without it).
        builder.Property(x => x.CaptureScope)
            .HasColumnName("capture_scope")
            .HasMaxLength(16);

        // spec: trusted-control-room-2026-11-20 (pilot plan v2, Task T5) — what the phone said about a sample plot. Additive and
        // NULLABLE with no default and no back-fill: NULL is "not said" (an older phone, or saved before this was kept; doctrine P4,
        // E8 — an older binary inserts without it).
        builder.Property(x => x.FromSamplePlot)
            .HasColumnName("from_sample_plot");

        // spec: plr-d10 lane PRV (founder D-26) — who may see the record. NOT NULL DEFAULT 'Team' (the member name,
        // CHECK-constrained in the migration), so an older binary inserting without the column writes today's
        // behaviour (doctrine E8). When it last changed: NULLABLE, NULL = never.
        builder.Property(x => x.Audience)
            .HasColumnName("audience")
            .HasConversion<string>()
            .HasMaxLength(16)
            .HasDefaultValue(ShramSafal.Domain.RecordPrivacy.RecordAudience.Team)
            .HasSentinel(ShramSafal.Domain.RecordPrivacy.RecordAudience.Team)
            .IsRequired();
        builder.Property(x => x.AudienceChangedAtUtc)
            .HasColumnName("audience_changed_at_utc");

        // spec: plr-d10 pilot lane PERM (founder 27 Nov follow-ups 1 and 2) - who sees the MONEY the record states: NULL = its normal readers (every
        // record made while the farm's money was not private, and every older record), 'OnlyMe' = the registrant and its maker. NULLABLE, no default,
        // no back-fill; CHECK ck_daily_logs_money_audience in migration AddMoneyPrivateSwitch. An older binary never names it.
        builder.Property(x => x.MoneyAudience)
            .HasColumnName("money_audience")
            .HasConversion<string>()
            .HasMaxLength(16);
        builder.Ignore(x => x.MoneyIsPrivate);

        // spec: plr-d10 lane MU-4 fix pass 1 (M2) — the last move to another place, and every plot it stood on before.
        builder.Property(x => x.PlaceChangedAtUtc)
            .HasColumnName("place_changed_at_utc");
        builder.PrimitiveCollection<List<Guid>>("_formerPlotIds")
            .HasField("_formerPlotIds")
            .UsePropertyAccessMode(PropertyAccessMode.Field)
            .HasColumnName("former_plot_ids")
            .HasColumnType("uuid[]")
            .HasDefaultValueSql("'{}'::uuid[]")
            .IsRequired();
        builder.Ignore(x => x.FormerPlotIds);

        builder.HasIndex(x => x.IdempotencyKey)
            .IsUnique()
            .HasFilter("idempotency_key IS NOT NULL");
        builder.HasIndex(x => x.FarmId);
        builder.HasIndex(x => new { x.FarmId, x.LogDate });
        builder.HasIndex(x => x.CropCycleId);
        builder.HasIndex(x => x.OperatorUserId);
        builder.HasIndex(x => x.ModifiedAtUtc);

        builder.HasMany(x => x.Tasks)
            .WithOne()
            .HasForeignKey(x => x.DailyLogId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasMany(x => x.VerificationEvents)
            .WithOne()
            .HasForeignKey(x => x.DailyLogId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Navigation(x => x.Tasks).UsePropertyAccessMode(PropertyAccessMode.Field);
        builder.Navigation(x => x.VerificationEvents).UsePropertyAccessMode(PropertyAccessMode.Field);

        builder.Ignore(x => x.CurrentVerificationStatus);
        builder.Ignore(x => x.LastVerificationStatus);
        // Lane L2 (review B1) — derived on every load from the stored content versions, never a column or a navigation.
        builder.Ignore(x => x.LiveTasks);
        // spec: plr-d10 (Part 03 B5) — the talk's change window is a rule over created_at_utc and the auto-save marker,
        // never a column.
        builder.Ignore(x => x.EditableUntilUtc);
        builder.Ignore(x => x.DomainEvents);
    }
}
