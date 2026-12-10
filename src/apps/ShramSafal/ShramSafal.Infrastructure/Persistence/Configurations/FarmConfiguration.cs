using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShramSafal.Domain.Farms;

namespace ShramSafal.Infrastructure.Persistence.Configurations;

internal sealed class FarmConfiguration : IEntityTypeConfiguration<Farm>
{
    public void Configure(EntityTypeBuilder<Farm> builder)
    {
        builder.ToTable("farms", t =>
            // spec: plr-d10 pilot lane A3 - the owner's stated area is all-or-nothing and inside the rule (more than 0, at most 100000 acres).
            t.HasCheckConstraint(
                "ck_farms_stated_area",
                "(stated_area_acres IS NULL AND stated_area_set_at_utc IS NULL) "
                + "OR (stated_area_acres > 0 AND stated_area_acres <= 100000 AND stated_area_set_at_utc IS NOT NULL)"));

        builder.HasKey(x => x.Id);

        builder.Property(x => x.Id)
            .HasConversion(TypedIdConverters.FarmId)
            .ValueGeneratedNever();

        builder.Property(x => x.Name)
            .HasColumnName("name")
            .HasMaxLength(120)
            .IsRequired();

        builder.Property(x => x.OwnerUserId)
            .HasColumnName("owner_user_id")
            .HasConversion(TypedIdConverters.UserId)
            .IsRequired();

        builder.Property(x => x.CreatedAtUtc)
            .HasColumnName("created_at_utc")
            .IsRequired();

        builder.Property(x => x.ModifiedAtUtc)
            .HasColumnName("modified_at_utc")
            .IsRequired();

        builder.Property(x => x.CanonicalCentreLat)
            .HasColumnName("canonical_centre_lat")
            .HasPrecision(10, 7);

        builder.Property(x => x.CanonicalCentreLng)
            .HasColumnName("canonical_centre_lng")
            .HasPrecision(10, 7);

        builder.Property(x => x.CentreSource)
            .HasColumnName("centre_source")
            .HasConversion<string>()
            .HasMaxLength(40);

        builder.Property(x => x.WeatherRadiusKm)
            .HasColumnName("weather_radius_km")
            .HasPrecision(8, 3)
            .HasDefaultValue(3.0)
            .IsRequired();

        builder.Property(x => x.TotalMappedAreaAcres)
            .HasColumnName("total_mapped_area_acres")
            .HasPrecision(18, 4);

        builder.Property(x => x.TotalGovtAreaAcres)
            .HasColumnName("total_govt_area_acres")
            .HasPrecision(18, 4);

        // spec: plr-d10 pilot lane A3 - the acres the owner states about the farm (a statement beside the mapped and government areas, never a
        // replacement for either). Both columns are NULL until stated. Migration AddFarmStatedArea (additive).
        builder.Property(x => x.StatedAreaAcres)
            .HasColumnName("stated_area_acres")
            .HasPrecision(18, 4);

        builder.Property(x => x.StatedAreaSetAtUtc)
            .HasColumnName("stated_area_set_at_utc");

        builder.Property(x => x.GeoValidationStatus)
            .HasColumnName("geo_validation_status")
            .HasConversion<string>()
            .HasMaxLength(40)
            .HasDefaultValue(GeoValidationStatus.Unchecked)
            .IsRequired();

        // Phase 2 multi-tenant fields. NOT NULL post-backfill (invariant I5).
        builder.Property(x => x.OwnerAccountId)
            .HasColumnName("owner_account_id")
            .HasConversion(TypedIdConverters.OwnerAccountId)
            .IsRequired();

        // lane WID - the farm's own PIN code, only when the owner said so; never guessed.
        builder.Property(x => x.PinCode)
            .HasColumnName("pin_code")
            .HasMaxLength(6);

        builder.Property(x => x.FarmCode)
            .HasColumnName("farm_code")
            .HasMaxLength(12);

        // spec: data-principle-spine-2026-05-05/10.5 (OQ-8) — corpus-
        // inclusion gate for labour-heavy farms. Default false; ops
        // engineer flips manually per the runbook after counsel sign-off.
        builder.Property(x => x.LabourHeavyCorpusEnabled)
            .HasColumnName("labour_heavy_corpus_enabled")
            .HasDefaultValue(false)
            .IsRequired();

        // spec: plr-d10 repair D-177 (founder 27 Nov, B1.4) - the farm's own-bill switch: may a person who checks money approve a bill he made
        // himself. false for every farm, old and new, unless its primary owner turned it on. Migration AddFarmOwnBillApprovalSwitch.
        builder.Property(x => x.ReviewerMayApproveOwnBill)
            .HasColumnName("reviewer_may_approve_own_bill")
            .HasDefaultValue(false)
            .IsRequired();

        // spec: plr-d10 pilot lane PERM (founder 27 Nov follow-up 2) - the farm's money-private switch: while on, every NEW money record is seen by the
        // registrant and its maker only. false for every farm, old and new, unless its registrant turned it on. Migration AddMoneyPrivateSwitch.
        builder.Property(x => x.MoneyPrivateToHolder)
            .HasColumnName("money_private_to_holder")
            .HasDefaultValue(false)
            .IsRequired();

        // spec: plr-d10 (test app register G15; founder 19 Nov) - the farm's packet-photo switch: while on, the phone asks for the product packet
        // photo every time. false for every farm, old and new, unless its primary account holder turned it on. Migration AddFarmPacketPhotoAskSwitch.
        builder.Property(x => x.AskPacketPhotoEveryTime)
            .HasColumnName("ask_packet_photo_every_time")
            .HasDefaultValue(false)
            .IsRequired();

        builder.HasIndex(x => x.ModifiedAtUtc);
        builder.HasIndex(x => x.OwnerAccountId)
            .HasDatabaseName("ix_farms_owner_account_id");
        builder.HasIndex(x => new { x.OwnerAccountId, x.Id })
            .HasDatabaseName("ix_farms_owner_account_id_id");
        builder.HasIndex(x => x.FarmCode)
            .IsUnique()
            .HasDatabaseName("ux_farms_farm_code")
            .HasFilter("farm_code IS NOT NULL");

        builder.Ignore(x => x.DomainEvents);
    }
}
