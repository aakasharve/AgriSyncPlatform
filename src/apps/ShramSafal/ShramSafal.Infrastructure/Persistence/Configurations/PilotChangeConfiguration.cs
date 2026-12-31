// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T19)
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.pilot_changes</c>: the pilot's change log, one release or change per row. Append-only by GRANT (migration
/// <c>AddPilotChanges</c>: the app role holds SELECT and INSERT only). No farm and no person column (a staff record read only through
/// the platform-seat routes, with no row-level security, like <c>pilot_monthly_costs</c>). The build switches are a JSON object of
/// name to true or false (the names change between builds, so they are never columns). A correction, or "what we saw", is a new row
/// naming the row it replaces (one per row); the old row stays.
/// </summary>
internal sealed class PilotChangeConfiguration : IEntityTypeConfiguration<PilotChange>
{
    /// <summary>The unique index a racing second correction of the same row hits.</summary>
    internal const string UniqueReplacesIndex = "ux_pilot_changes_replaces";

    // A null column stays null (EF Core never hands a converter a null); the switches are compared by name and value.
    private static readonly ValueConverter<IReadOnlyDictionary<string, bool>?, string> FlagsConverter = new(
        v => JsonSerializer.Serialize(v, (JsonSerializerOptions?)null),
        v => JsonSerializer.Deserialize<Dictionary<string, bool>>(v, (JsonSerializerOptions?)null));

    private static readonly ValueComparer<IReadOnlyDictionary<string, bool>?> FlagsComparer = new(
        (a, b) => ReferenceEquals(a, b) || (a != null && b != null && a.Count == b.Count
                                             && a.All(kv => b.ContainsKey(kv.Key) && b[kv.Key] == kv.Value)),
        v => v == null
            ? 0
            : v.OrderBy(kv => kv.Key, StringComparer.Ordinal).Aggregate(0, (hash, kv) => HashCode.Combine(hash, kv.Key, kv.Value)),
        v => v == null ? null : new Dictionary<string, bool>(v, StringComparer.Ordinal));

    public void Configure(EntityTypeBuilder<PilotChange> builder)
    {
        builder.ToTable("pilot_changes", t =>
        {
            t.HasCheckConstraint(
                "ck_pilot_changes_source",
                $"source IN ({string.Join(",", PilotChangeWords.Source.Words.Select(w => $"'{w}'"))})");
            t.HasCheckConstraint(
                "ck_pilot_changes_part",
                $"part_affected IS NULL OR part_affected IN ({string.Join(",", PilotResearchWords.Part.Words.Select(w => $"'{w}'"))})");
            t.HasCheckConstraint("ck_pilot_changes_version_code", "version_code IS NULL OR version_code >= 0");
            t.HasCheckConstraint("ck_pilot_changes_flags", "flags IS NULL OR jsonb_typeof(flags) = 'object'");
            t.HasCheckConstraint("ck_pilot_changes_not_self", "replaces_change_id IS NULL OR replaces_change_id <> id");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.Source).HasColumnName("source").HasMaxLength(16)
            .HasConversion(v => PilotChangeWords.Source.Word(v), w => PilotChangeWords.Source.Parse(w))
            .IsRequired();
        builder.Property(x => x.AppVersion).HasColumnName("app_version").HasMaxLength(PilotChange.MaxAppVersionLength);
        builder.Property(x => x.VersionCode).HasColumnName("version_code");
        builder.Property(x => x.GitSha).HasColumnName("git_sha").HasMaxLength(PilotChange.MaxGitShaLength);
        builder.Property(x => x.BuiltAtUtc).HasColumnName("built_at_utc").HasMaxLength(PilotChange.MaxBuiltAtLength);
        builder.Property(x => x.BuildMode).HasColumnName("build_mode").HasMaxLength(PilotChange.MaxBuildModeLength);
        builder.Property(x => x.Flags).HasColumnName("flags").HasColumnType("jsonb").HasConversion(FlagsConverter, FlagsComparer);
        builder.Property(x => x.VoiceModel).HasColumnName("voice_model").HasMaxLength(PilotChange.MaxModelLength);
        builder.Property(x => x.SortingModel).HasColumnName("sorting_model").HasMaxLength(PilotChange.MaxModelLength);
        builder.Property(x => x.PromptVersion).HasColumnName("prompt_version").HasMaxLength(PilotChange.MaxModelLength);
        builder.Property(x => x.ReachedFarmersOn).HasColumnName("reached_farmers_on");
        builder.Property(x => x.HopedToImprove).HasColumnName("hoped_to_improve").HasMaxLength(PilotChange.MaxWordsLength);
        builder.Property(x => x.PartAffected).HasColumnName("part_affected").HasMaxLength(24)
            .HasConversion(
                v => v == null ? null : PilotResearchWords.Part.Word(v.Value),
                w => w == null ? null : PilotResearchWords.Part.Parse(w));
        builder.Property(x => x.WhatWeSaw).HasColumnName("what_we_saw").HasMaxLength(PilotChange.MaxWordsLength);
        builder.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id").IsRequired();
        builder.Property(x => x.EnteredAtUtc).HasColumnName("entered_at_utc").IsRequired();
        builder.Property(x => x.ReplacesChangeId).HasColumnName("replaces_change_id");

        // One correction per row: a second correction of the same row would fork its history.
        builder.HasIndex(x => x.ReplacesChangeId)
            .IsUnique()
            .HasDatabaseName(UniqueReplacesIndex)
            .HasFilter("replaces_change_id IS NOT NULL");

        // The overview reads every row in the order they were entered.
        builder.HasIndex(x => x.EnteredAtUtc)
            .HasDatabaseName("ix_pilot_changes_entered");

        // A correction names a row of this table; rows are never deleted, so the line cannot break.
        builder.HasOne<PilotChange>()
            .WithMany()
            .HasForeignKey(x => x.ReplacesChangeId)
            .HasConstraintName("fk_pilot_changes_replaces")
            .OnDelete(DeleteBehavior.Restrict);

        builder.Ignore(x => x.Release);
        builder.Ignore(x => x.DomainEvents);
    }
}
