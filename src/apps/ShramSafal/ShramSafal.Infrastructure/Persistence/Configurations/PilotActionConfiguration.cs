// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T15)
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>ssf.pilot_actions</c>: who took, closed or dropped each Today item. Append-only by GRANT (migration <c>AddPilotActions</c>:
/// the app role holds SELECT and INSERT only; the resolution words change only on the privileged connection, by owner erasure).
/// The farm and the owner are plain columns (no foreign key): the table has no row-level security, a staff record read only
/// through the platform-seat routes, like <c>pilot_research_events</c> and <c>control_room_people</c>. Each item has one chain:
/// its first row replaces nothing (one per item key), and every later row names the row it follows (one follower per row), so
/// the history never forks. The owner is exactly one kind (migration <c>AddPilotActionFounderOwner</c>, the CTO's decision of 15
/// Dec): a team person (<c>owner_person_id</c>) or the founder (<c>owner_is_founder</c>, no person id), checked by the table itself.
/// </summary>
internal sealed class PilotActionConfiguration : IEntityTypeConfiguration<PilotAction>
{
    /// <summary>The unique index a racing second follower of the same row hits.</summary>
    internal const string UniqueReplacesIndex = "ux_pilot_actions_replaces";

    /// <summary>The unique index a racing second first row of the same item hits.</summary>
    internal const string UniqueFirstRowIndex = "ux_pilot_actions_item_first_row";

    /// <summary>Exactly one kind of owner: a team person, or the founder (no person id).</summary>
    internal const string OneOwnerKindCheck = "ck_pilot_actions_one_owner_kind";

    public void Configure(EntityTypeBuilder<PilotAction> builder)
    {
        builder.ToTable("pilot_actions", t =>
        {
            t.HasCheckConstraint(
                "ck_pilot_actions_status",
                $"status IN ({string.Join(",", PilotActionWords.Status.Words.Select(w => $"'{w}'"))})");
            t.HasCheckConstraint(
                "ck_pilot_actions_resolution",
                "status = 'open' OR resolution IS NOT NULL OR resolution_erased_at_utc IS NOT NULL");
            t.HasCheckConstraint("ck_pilot_actions_item_key", "length(btrim(item_key)) > 0");
            t.HasCheckConstraint("ck_pilot_actions_not_self", "replaces_action_id IS NULL OR replaces_action_id <> id");
            t.HasCheckConstraint(OneOwnerKindCheck, "(owner_person_id IS NULL) = owner_is_founder");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(x => x.ItemKey).HasColumnName("item_key").HasMaxLength(PilotAction.MaxItemKeyLength).IsRequired();
        builder.Property(x => x.FarmId).HasColumnName("farm_id");
        builder.Property(x => x.OwnerPersonId).HasColumnName("owner_person_id");
        builder.Property(x => x.OwnerIsFounder).HasColumnName("owner_is_founder").IsRequired();
        builder.Property(x => x.DueDate).HasColumnName("due_date").IsRequired();
        builder.Property(x => x.Status).HasColumnName("status").HasMaxLength(16)
            .HasConversion(value => PilotActionWords.Status.Word(value), word => PilotActionWords.Status.Parse(word))
            .IsRequired();
        builder.Property(x => x.Resolution).HasColumnName("resolution").HasMaxLength(PilotAction.MaxResolutionLength);
        builder.Property(x => x.ResolutionErasedAtUtc).HasColumnName("resolution_erased_at_utc");
        builder.Property(x => x.EnteredByUserId).HasColumnName("entered_by_user_id").IsRequired();
        builder.Property(x => x.EnteredAtUtc).HasColumnName("entered_at_utc").IsRequired();
        builder.Property(x => x.ReplacesActionId).HasColumnName("replaces_action_id");

        // One follower per row: a second follower of the same row would fork the item's history.
        builder.HasIndex(x => x.ReplacesActionId)
            .IsUnique()
            .HasDatabaseName(UniqueReplacesIndex)
            .HasFilter("replaces_action_id IS NOT NULL");

        // One first row per item: a second chain for the same item would fork it too.
        builder.HasIndex(x => x.ItemKey)
            .IsUnique()
            .HasDatabaseName(UniqueFirstRowIndex)
            .HasFilter("replaces_action_id IS NULL");

        // Erasure finds a farm's rows; the overview reads them all (a staff list of tens of rows).
        builder.HasIndex(x => new { x.FarmId, x.EnteredAtUtc })
            .HasDatabaseName("ix_pilot_actions_farm_entered");

        // A follower names a row of this table; rows are never deleted, so the chain cannot break.
        builder.HasOne<PilotAction>()
            .WithMany()
            .HasForeignKey(x => x.ReplacesActionId)
            .HasConstraintName("fk_pilot_actions_replaces")
            .OnDelete(DeleteBehavior.Restrict);

        builder.Ignore(x => x.DomainEvents);
    }
}
