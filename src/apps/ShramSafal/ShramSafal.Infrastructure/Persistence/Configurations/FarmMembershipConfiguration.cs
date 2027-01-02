using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

internal sealed class FarmMembershipConfiguration : IEntityTypeConfiguration<FarmMembership>
{
    public void Configure(EntityTypeBuilder<FarmMembership> builder)
    {
        // lane MU-4 — ck_farm_memberships_plot_scope: chosen plots name one or more plots, every other scope names none.
        builder.ToTable("farm_memberships", t =>
        {
            t.HasCheckConstraint(
                "ck_farm_memberships_plot_scope",
                "(plot_scope = 'ChosenPlots') = (cardinality(scope_plot_ids) > 0) "
                + "AND plot_scope IN ('AllPlots', 'ChosenPlots', 'OwnWork')");
            // spec: plr-d10 pilot lane PERM — ck_farm_memberships_work_kinds: no limit (NULL), or one or more of the six kinds that can be limited.
            t.HasCheckConstraint(
                "ck_farm_memberships_work_kinds",
                "allowed_work_kinds IS NULL OR (cardinality(allowed_work_kinds) >= 1 AND allowed_work_kinds <@ "
                + "ARRAY['cropActivities','irrigation','inputs','labour','machinery','activityExpenses']::text[])");
        });

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id)
            .ValueGeneratedNever();

        builder.Property(x => x.FarmId)
            .HasColumnName("farm_id")
            .HasConversion(TypedIdConverters.FarmId)
            .IsRequired();

        // owner_account_id: denormalised from ssf.farms for the Phase 03.3 RLS
        // policies. Migration 20260516120000 added it NOT NULL but deliberately
        // left it OFF the EF model ("Phase 03.2/03.3 will extend the EF model").
        // Mapped here as a shadow property so EF includes it on INSERT; populated
        // centrally in ShramSafalDbContext.SaveChangesAsync from the membership's
        // farm (every farm has a non-null owner_account_id). Before this, EVERY
        // farm_memberships insert (bootstrap, CreateFarm, ClaimJoin) wrote NULL and
        // hit a 23502 not-null violation — masked until the RLS tenant-context fix
        // let the insert path actually run.
        builder.Property<System.Guid>("owner_account_id")
            .HasColumnName("owner_account_id")
            .IsRequired();

        builder.HasIndex("owner_account_id")
            .HasDatabaseName("ix_farm_memberships_owner_account_id");

        builder.Property(x => x.UserId)
            .HasColumnName("user_id")
            .HasConversion(TypedIdConverters.UserId)
            .IsRequired();

        builder.Property(x => x.Role)
            .HasColumnName("role")
            .HasConversion<string>()
            .HasMaxLength(30)
            .IsRequired();

        builder.Property(x => x.GrantedAtUtc)
            .HasColumnName("granted_at_utc")
            .IsRequired();

        builder.Property(x => x.ModifiedAtUtc)
            .HasColumnName("modified_at_utc")
            .IsRequired();

        // Legacy column preserved. New code reads Status but the column
        // is kept (and kept in sync via IsRevoked getter) so old
        // integration queries and sync diffs do not change shape.
        builder.Ignore(x => x.IsRevoked);
        builder.Ignore(x => x.IsActive);
        builder.Ignore(x => x.IsTerminal);

        builder.Property(x => x.RevokedAtUtc)
            .HasColumnName("revoked_at_utc");

        // Phase 2 state-machine fields (plan §8.5.1).
        builder.Property(x => x.Status)
            .HasColumnName("status")
            .HasConversion<int>()
            .HasDefaultValue(MembershipStatus.Active)
            .IsRequired();

        builder.Property(x => x.JoinedVia)
            .HasColumnName("joined_via")
            .HasConversion<int>()
            .HasDefaultValue(JoinedVia.PrimaryOwnerBootstrap)
            .IsRequired();

        builder.Property(x => x.InvitationId)
            .HasColumnName("invitation_id")
            .HasConversion(
                v => v == null ? (Guid?)null : v.Value.Value,
                v => v == null ? null : new AgriSync.SharedKernel.Contracts.Ids.FarmInvitationId(v.Value));

        builder.Property(x => x.ApprovedByUserId)
            .HasColumnName("approved_by_user_id")
            .HasConversion(
                v => v == null ? (Guid?)null : v.Value.Value,
                v => v == null ? null : new AgriSync.SharedKernel.Contracts.Ids.UserId(v.Value));

        builder.Property(x => x.LastSeenAtUtc)
            .HasColumnName("last_seen_at_utc");

        builder.Property(x => x.ExitedAtUtc)
            .HasColumnName("exited_at_utc");

        // LABOUR_PHASE2 Phase 5 (migration ②, founder decision O-4) — the
        // owner's explicit grant of labour-record management.
        //
        // NOT NULL DEFAULT false, and no index: the column is only ever read
        // alongside (farm_id, user_id), which ix_farm_memberships_farm_user_
        // nonterminal already covers, so an index here would cost writes and
        // buy nothing. No RLS change either — ssf.farm_memberships already
        // carries p_tenant_farm_memberships (FOR ALL, USING + WITH CHECK on
        // farm_id) from 20260516130000_EnableRowLevelSecurity, NULLIF-hardened
        // by 20260609144905; a policy names TABLES and COLUMNS it filters on,
        // and this column is neither.
        builder.Property(x => x.CanManageLabourRecords)
            .HasColumnName("can_manage_labour_records")
            .HasDefaultValue(false)
            .IsRequired();

        // R1 Task 2.2 (founder master review 2026-09-02, D5) — when the grant
        // stops answering. Nullable, no default, NO BACKFILL: every pre-existing
        // grant means "no end date", which is exactly what was decided when it
        // was given. Same no-index / no-RLS reasoning as the grant column above:
        // read only beside (farm_id, user_id), covered by
        // ix_farm_memberships_farm_user_nonterminal; policies name tables and
        // rows, not columns. No GRANT needed — privileges are per-table.
        builder.Property(x => x.LabourGrantExpiresAtUtc)
            .HasColumnName("labour_grant_expires_at_utc");

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — migration AddMembershipAccessFields.
        // Every column is NULLABLE with NO default and NO backfill: a row written before step 2
        // means "the role's defaults" (permissions null), "no recorded decision" (the three
        // status_* columns) and "access never changed since the seat was made"
        // (access_changed_at_utc). Older binaries never read them (P11). No index (read only beside
        // (farm_id, user_id), which ix_farm_memberships_farm_user_nonterminal covers) and no RLS
        // change (policies name rows, not columns).
        builder.Property(x => x.Permissions)
            .HasColumnName("permissions")
            .HasConversion<int?>();

        builder.Property(x => x.StatusReason)
            .HasColumnName("status_reason")
            .HasMaxLength(FarmMembership.MaxStatusReasonLength);

        builder.Property(x => x.StatusChangedByUserId)
            .HasColumnName("status_changed_by_user_id")
            .HasConversion(
                v => v == null ? (Guid?)null : v.Value.Value,
                v => v == null ? null : new AgriSync.SharedKernel.Contracts.Ids.UserId(v.Value));

        builder.Property(x => x.StatusChangedAtUtc)
            .HasColumnName("status_changed_at_utc");

        builder.Property(x => x.AccessChangedAtUtc)
            .HasColumnName("access_changed_at_utc");

        // lane 2b (MU design §11.2) — migration SplitFarmAuthorities. When each STORED authority
        // ends, one jsonb document keyed by the authority's persisted bit value (format in
        // FarmAuthorities). NULLABLE, no default: NULL = nothing has an end. No index (read only
        // beside (farm_id, user_id), covered by ix_farm_memberships_farm_user_nonterminal) and no
        // RLS change (p_tenant_farm_memberships names the row, not the column).
        builder.Property(x => x.AuthorityExpiresAtJson)
            .HasColumnName("authority_expires_at")
            .HasColumnType("jsonb");

        // spec: plr-d10 lane MU-4 — migration AddMembershipPlotScope. Which plots the seat covers, as the literal member
        // name (the DailyLogScope shape: varchar + HasConversion<string>), NOT NULL DEFAULT 'AllPlots' so every row written
        // before MU-4 covers every plot (P11), and the chosen plots as a native uuid[] (the DailyLog.plot_ids mapping),
        // NOT NULL DEFAULT '{}' (empty = no chosen plot). ck_farm_memberships_plot_scope (on the table, above) ties the two
        // together. No new table, so no new RLS policy: p_tenant_farm_memberships names the row, not the column (F8 does
        // not arise).
        builder.Property(x => x.PlotScope)
            .HasColumnName("plot_scope")
            .HasConversion<string>()
            .HasMaxLength(12)
            .HasDefaultValue(MembershipPlotScope.AllPlots)
            .IsRequired();

        builder.PrimitiveCollection<List<Guid>>("_scopePlotIds")
            .HasField("_scopePlotIds")
            .UsePropertyAccessMode(PropertyAccessMode.Field)
            .HasColumnName("scope_plot_ids")
            .HasColumnType("uuid[]")
            .HasDefaultValueSql("'{}'::uuid[]")
            .IsRequired();
        builder.Ignore(x => x.ScopePlotIds);

        // spec: plr-d10 pilot lane PERM — migration AddMemberWorkKinds. The kinds of work the seat may record, as a native text[] of the record's own
        // bucket names, NULLABLE with no default and no back-fill: every existing row reads NULL = every kind (P9, P11). When it last changed: NULLABLE.
        // No new table, so no new RLS policy: p_tenant_farm_memberships names the row, not the column.
        builder.PrimitiveCollection<List<string>>("_allowedWorkKinds")
            .HasField("_allowedWorkKinds")
            .UsePropertyAccessMode(PropertyAccessMode.Field)
            .HasColumnName("allowed_work_kinds")
            .HasColumnType("text[]")
            .IsRequired(false);
        builder.Ignore(x => x.AllowedWorkKinds);
        builder.Property(x => x.WorkKindsChangedAtUtc)
            .HasColumnName("work_kinds_changed_at_utc");

        // spec: farmer-experiments-fis-2026-11-30 (D-208) - migration AddFarmerExperiments. प्रयोग switched on for this seat: REQUIRED, default false, no
        // back-fill, so every existing seat reads off (P11). ck_farm_memberships_work_kinds is untouched.
        builder.Property(x => x.MayStartExperiments)
            .HasColumnName("may_start_experiments")
            .HasDefaultValue(false)
            .IsRequired();

        // spec: r18-build-plan-2026-12-31 (F1, F6 option B) - migration AddSeatRights. The three seat rights, NULLABLE with no default: NULL = the
        // role's default (SeatRights), so every seat reads what it read before. Back-filled once: a कामगार whose old प्रयोग switch was on gets
        // प्रयोग बघणे and निरीक्षण नोंदवणे. No new table, so no new RLS policy: p_tenant_farm_memberships names the row, not the column.
        builder.Property(x => x.SeesScheduleRight)
            .HasColumnName("sees_schedule");
        builder.Property(x => x.SeesExperimentsRight)
            .HasColumnName("sees_experiments");
        builder.Property(x => x.RecordsObservationsRight)
            .HasColumnName("records_observations");

        // spec: plr-d10 lane MU-2 — three additive, nullable columns: every existing row reads NULL (no label guessed,
        // no invitation, no worker link), so an old seat answers exactly what it answered (P10, P11).
        builder.Property(x => x.Label)
            .HasColumnName("relationship_label")
            .HasConversion<string>()
            .HasMaxLength(16);

        builder.Property(x => x.PersonalInvitationId)
            .HasColumnName("personal_invitation_id");

        builder.Property(x => x.FieldOperatorId)
            .HasColumnName("field_operator_id");

        builder.Ignore(x => x.IsGenericJoinRequest);

        builder.Ignore(x => x.EffectivePermissions);
        builder.Ignore(x => x.EndedAfterOwnerStop);
        builder.Ignore(x => x.WasLetInByOwner);

        builder.HasIndex(x => x.FarmId);
        builder.HasIndex(x => x.UserId);

        // Preserve the historical partial unique index on is_revoked so
        // existing callers that still read the column do not break. The
        // new Status-aware unique index is added by the migration.
        builder.HasIndex(x => new { x.FarmId, x.UserId })
            .HasDatabaseName("ix_farm_memberships_farm_user_nonterminal")
            .HasFilter("status NOT IN (5, 6)") // 5 = Revoked, 6 = Exited
            .IsUnique();

        builder.Ignore(x => x.DomainEvents);
    }
}
