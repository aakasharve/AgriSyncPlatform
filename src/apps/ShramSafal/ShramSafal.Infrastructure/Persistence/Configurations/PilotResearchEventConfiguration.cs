// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.pilot_research_events</c>: the team's research events, one row per call, visit, reminder, watched use, farmer
/// remark or demo. Append-only by GRANT (migration <c>AddPilotResearchEvents</c>: the app role holds SELECT and INSERT
/// only; the free words change only on the privileged connection, by owner erasure or the founder's audited redaction). The farm is a plain column (no foreign key to farms) and the table has no row-level security: it is a staff
/// record read only through the platform-seat routes, like <c>control_room_people</c>. Every closed answer is stored as
/// its word and the database refuses any other word, an answer about a use on an event that is not about one, and a
/// found count above the jobs noted. A correction names the row it replaces (one correction per row).
/// </summary>
internal sealed class PilotResearchEventConfiguration : IEntityTypeConfiguration<PilotResearchEvent>
{
    public void Configure(EntityTypeBuilder<PilotResearchEvent> builder)
    {
        builder.ToTable("pilot_research_events", t =>
        {
            t.HasCheckConstraint("ck_pilot_research_events_kind", In("kind", PilotResearchWords.Kind.Words));
            t.HasCheckConstraint("ck_pilot_research_events_trigger", "trigger IS NULL OR " + In("trigger", PilotResearchWords.Trigger.Words));
            t.HasCheckConstraint("ck_pilot_research_events_assistance", "assistance IS NULL OR " + In("assistance", PilotResearchWords.Assistance.Words));
            t.HasCheckConstraint("ck_pilot_research_events_evidence", "evidence IS NULL OR " + In("evidence", PilotResearchWords.Evidence.Words));
            t.HasCheckConstraint("ck_pilot_research_events_person_role", "person_role IS NULL OR " + In("person_role", PilotResearchWords.PersonRole.Words));
            t.HasCheckConstraint("ck_pilot_research_events_person", "person_user_id IS NULL OR person_role IS NOT NULL");
            t.HasCheckConstraint("ck_pilot_research_events_follow_up_due", "follow_up_due IS NULL OR follow_up_due >= event_date");
            t.HasCheckConstraint("ck_pilot_research_events_part", In("part", PilotResearchWords.Part.Words));
            t.HasCheckConstraint("ck_pilot_research_events_reason", In("reason", PilotResearchWords.Reason.Words));
            t.HasCheckConstraint("ck_pilot_research_events_outcome", "outcome IS NULL OR " + In("outcome", PilotResearchWords.Outcome.Words));
            t.HasCheckConstraint("ck_pilot_research_events_helped", In("helped", PilotResearchWords.Helped.Words));
            t.HasCheckConstraint(
                "ck_pilot_research_events_about_use",
                "(about_use AND kind <> 'demo' AND work_day IS NOT NULL AND trigger IS NOT NULL AND assistance IS NOT NULL) OR "
                + "(NOT about_use AND work_day IS NULL AND trigger IS NULL AND assistance IS NULL AND jobs_noted IS NULL AND jobs_found IS NULL)");
            t.HasCheckConstraint(
                "ck_pilot_research_events_jobs",
                "(jobs_noted IS NULL AND jobs_found IS NULL) OR "
                + "(jobs_noted IS NOT NULL AND jobs_found IS NOT NULL AND jobs_found >= 0 AND jobs_found <= jobs_noted)");
            t.HasCheckConstraint("ck_pilot_research_events_work_day", "work_day IS NULL OR work_day <= event_date");
            t.HasCheckConstraint(
                "ck_pilot_research_events_team_minutes",
                $"team_minutes IS NULL OR (team_minutes >= 0 AND team_minutes <= {PilotResearchEvent.MaxTeamMinutes})");
            t.HasCheckConstraint("ck_pilot_research_events_words", "what_happened IS NOT NULL OR words_erased_at_utc IS NOT NULL");
            t.HasCheckConstraint("ck_pilot_research_events_not_self", "replaces_event_id IS NULL OR replaces_event_id <> id");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.FarmId).HasColumnName("farm_id").IsRequired();
        builder.Property(x => x.EventDate).HasColumnName("event_date").IsRequired();
        builder.Property(x => x.InteractionAtUtc).HasColumnName("interaction_at_utc");
        builder.Property(x => x.Kind).HasColumnName("kind").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Kind)).IsRequired();
        builder.Property(x => x.RecordId).HasColumnName("record_id");
        builder.Property(x => x.PersonRole).HasColumnName("person_role").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.PersonRole));
        builder.Property(x => x.PersonUserId).HasColumnName("person_user_id");
        builder.Property(x => x.AboutUse).HasColumnName("about_use").IsRequired();
        builder.Property(x => x.WorkDay).HasColumnName("work_day");
        builder.Property(x => x.Trigger).HasColumnName("trigger").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Trigger));
        builder.Property(x => x.Assistance).HasColumnName("assistance").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Assistance));
        builder.Property(x => x.Evidence).HasColumnName("evidence").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Evidence));
        builder.Property(x => x.JobsNoted).HasColumnName("jobs_noted");
        builder.Property(x => x.JobsFound).HasColumnName("jobs_found");
        builder.Property(x => x.UsedForDecision).HasColumnName("used_for_decision");
        builder.Property(x => x.ReplacedNotebookMemoryOrCalls).HasColumnName("replaced_notebook_memory_or_calls");
        builder.Property(x => x.Part).HasColumnName("part").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Part)).IsRequired();
        builder.Property(x => x.TeamMinutes).HasColumnName("team_minutes");
        builder.Property(x => x.Reason).HasColumnName("reason").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Reason)).IsRequired();
        builder.Property(x => x.Outcome).HasColumnName("outcome").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Outcome));
        builder.Property(x => x.Helped).HasColumnName("helped").HasMaxLength(24)
            .HasConversion(Words(PilotResearchWords.Helped)).IsRequired();
        builder.Property(x => x.WhatHappened).HasColumnName("what_happened").HasMaxLength(PilotResearchEvent.MaxWhatHappenedLength);
        builder.Property(x => x.FollowUp).HasColumnName("follow_up").HasMaxLength(PilotResearchEvent.MaxFollowUpLength);
        builder.Property(x => x.FollowUpOwnerUserId).HasColumnName("follow_up_owner_user_id");
        builder.Property(x => x.FollowUpDue).HasColumnName("follow_up_due");
        builder.Property(x => x.WordsErasedAtUtc).HasColumnName("words_erased_at_utc");
        builder.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id").IsRequired();
        builder.Property(x => x.EnteredAtUtc).HasColumnName("entered_at_utc").IsRequired();
        builder.Property(x => x.ReplacesEventId).HasColumnName("replaces_event_id");

        // One correction per row: a second correction of the same row would fork the history.
        builder.HasIndex(x => x.ReplacesEventId)
            .IsUnique()
            .HasDatabaseName(UniqueReplacesIndex)
            .HasFilter("replaces_event_id IS NOT NULL");

        // The pilot reads one farm list over a date window.
        builder.HasIndex(x => new { x.FarmId, x.EventDate })
            .HasDatabaseName("ix_pilot_research_events_farm_event_date");

        // A correction names a row of this table; rows are never deleted, so the chain cannot break.
        builder.HasOne<PilotResearchEvent>()
            .WithMany()
            .HasForeignKey(x => x.ReplacesEventId)
            .HasConstraintName("fk_pilot_research_events_replaces")
            .OnDelete(DeleteBehavior.Restrict);

        builder.Ignore(x => x.DomainEvents);
    }

    /// <summary>The unique index a racing second correction hits (the store answers "already replaced").</summary>
    internal const string UniqueReplacesIndex = "ux_pilot_research_events_replaces";

    private static string In(string column, IReadOnlyList<string> words) =>
        $"{column} IN ({string.Join(",", words.Select(w => $"'{w}'"))})";

    private static ValueConverter<T, string> Words<T>(PilotWordList<T> list) where T : struct, Enum =>
        new(value => list.Word(value), word => list.Parse(word));
}
