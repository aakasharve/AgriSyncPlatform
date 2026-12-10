using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;

namespace ShramSafal.Domain.Farms;

public sealed class Farm : Entity<FarmId>
{
    private Farm() : base(FarmId.Empty) { } // EF Core

    private Farm(FarmId id, string name, UserId ownerUserId, DateTime createdAtUtc)
        : base(id)
    {
        Name = name;
        OwnerUserId = ownerUserId;
        CreatedAtUtc = createdAtUtc;
        ModifiedAtUtc = createdAtUtc;
    }

    public string Name { get; private set; } = string.Empty;
    public UserId OwnerUserId { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public DateTime ModifiedAtUtc { get; private set; }
    public double? CanonicalCentreLat { get; private set; }
    public double? CanonicalCentreLng { get; private set; }
    public FarmCentreSource? CentreSource { get; private set; }
    public double WeatherRadiusKm { get; private set; } = 3.0;
    public decimal? TotalMappedAreaAcres { get; private set; }
    public decimal? TotalGovtAreaAcres { get; private set; }
    public GeoValidationStatus GeoValidationStatus { get; private set; } = GeoValidationStatus.Unchecked;

    /// <summary>
    /// Reference to the commercial tenant that owns this farm.
    /// NOT NULL post-Phase 2 per invariant I5. The backing nullable is
    /// kept at EF-mapping level only because EF needs a nullable clr
    /// type during model build for the NOT NULL column.
    /// </summary>
    public OwnerAccountId OwnerAccountId { get; private set; }

    /// <summary>
    /// Human-friendly code for the farm (6 chars Crockford base32, generated
    /// only by the static <c>ShramSafal.Domain.Farms.FarmCode.New()</c>).
    ///
    /// <para>spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — supersedes the
    /// earlier "DISPLAY ONLY — never grants access". The code still grants no
    /// access by itself: TYPING it (<c>POST /shramsafal/join/by-code</c>) only
    /// creates a join REQUEST — a <see cref="MembershipStatus.PendingApproval"/>
    /// seat with a placeholder role — that the farm's owner must approve and
    /// give a role to. Since lane MU-2 the signed QR token joins no one either:
    /// a scan, like the typed code, only makes a waiting request the owner
    /// approves (<c>ClaimJoinHandler</c>). "No access" is enforced outside this
    /// entity: every data and operational gate (sync pull, push, REST farm
    /// scope, role checks, user-scoped data RLS) counts the owner and ACTIVE
    /// seats only — see <c>PendingJoinRequestAccessRealPostgresTests</c>. Older
    /// binaries do NOT (they count any seat that has not ended), so a code
    /// rollback past the release that added typing first runs
    /// <c>Scripts/end-typed-code-join-requests.sql</c> (doctrine E8).</para>
    ///
    /// <para>Nullable in the schema on purpose (a NOT NULL column would break
    /// rollback); every creation path assigns one and the startup backfill
    /// <c>FarmCodeBackfillRunner</c> gives one to every farm made before.</para>
    /// </summary>
    public string? FarmCode { get; private set; }

    /// <summary>
    /// DATA_PRINCIPLE_SPINE Phase 10 sub-phase 10.5 (OQ-8) — gate for
    /// the Phase 09 corpus reader. Defaults to <c>false</c>; an ops
    /// engineer flips this via the
    /// <c>LABOUR_HEAVY_CORPUS_ENABLEMENT.md</c> runbook AFTER counsel
    /// sign-off + first-100-clips review. The Phase 09 reader query
    /// filters with
    /// <c>WHERE labour_heavy_corpus_enabled = true OR job_card_count &lt;= 5</c>
    /// — see envelope §10.5 forward-reference.
    /// </summary>
    public bool LabourHeavyCorpusEnabled { get; private set; }

    /// <summary>
    /// spec: plr-d10 lane WID (founder D-54, section 9/10) - the PIN code of the place the farm is in, recorded only when
    /// the owner says so ("this is the farm's PIN too"), never guessed. When on record, adding a worker offers the
    /// one-tap "farm's own PIN" chip; when absent the chip is not shown. 6 digits, the first 1-9.
    /// </summary>
    public string? PinCode { get; private set; }

    /// <summary>
    /// spec: plr-d10 repair D-177 (founder 27 Nov, B1.4: "an owner switch for each farm; off unless the owner turns it on") - may a person who checks
    /// money on THIS farm approve a bill he made himself. <c>false</c> for every farm, old and new, until the farm's primary owner turns it on; only he
    /// may (the <c>farm.own_bill_approval.set</c> door). Read when an approval ARRIVES at the server (<c>BillApprovalRules.MayApproveOwnBill</c>). It
    /// covers approval only: correcting a bill is unchanged. The primary owner approves his own bills either way.
    /// </summary>
    public bool ReviewerMayApproveOwnBill { get; private set; }

    /// <summary>repair D-177 - sets the farm's own-bill switch. Returns false, and changes nothing, when it already holds this value.</summary>
    public bool SetReviewerMayApproveOwnBill(bool allowed, DateTime utcNow)
    {
        if (ReviewerMayApproveOwnBill == allowed)
        {
            return false;
        }

        ReviewerMayApproveOwnBill = allowed;
        ModifiedAtUtc = utcNow;
        return true;
    }

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane PERM; founder 27 Nov follow-up 2: "पैशांच्या नोंदी फक्त मला दिसू दे") - while
    /// this is on, every NEW money record of the farm (a bill or खर्च, and the money a work record states) is seen only by the farm's registrant and
    /// the person who made it. Decided when the record ARRIVES at the server and stamped on the record in the same save; a later change of this
    /// switch never moves a record already made (follow-up 1: new records only). <c>false</c> for every farm, old and new, until its registrant
    /// turns it on (the <c>farm.money_private.set</c> door).
    /// </summary>
    public bool MoneyPrivateToHolder { get; private set; }

    /// <summary>pilot lane PERM - sets the farm's money-private switch. Returns false, and changes nothing, when it already holds this value.</summary>
    public bool SetMoneyPrivateToHolder(bool isPrivate, DateTime utcNow)
    {
        if (MoneyPrivateToHolder == isPrivate)
        {
            return false;
        }

        MoneyPrivateToHolder = isPrivate;
        ModifiedAtUtc = utcNow;
        return true;
    }

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G15; founder 19 Nov 2026: the product packet photo is not compulsory,
    /// and the OWNER chooses whether it is asked for every time) - while on, the phone asks for the packet photo each time. It is only an ask: no
    /// record is refused, held or changed for want of a photo, and no server rule reads it. <c>false</c> for every farm, old and new, until the
    /// farm's primary account holder turns it on.
    /// </summary>
    public bool AskPacketPhotoEveryTime { get; private set; }

    /// <summary>register G15 - sets the farm's packet-photo switch. Returns false, and changes nothing, when it already holds this value.</summary>
    public bool SetAskPacketPhotoEveryTime(bool ask, DateTime utcNow)
    {
        if (AskPacketPhotoEveryTime == ask)
        {
            return false;
        }

        AskPacketPhotoEveryTime = ask;
        ModifiedAtUtc = utcNow;
        return true;
    }

    /// <summary>The most acres an owner may state for one farm.</summary>
    public const decimal MaxStatedAreaAcres = 100_000m;

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A3) - the acres the OWNER states about this farm, in his own words ("my
    /// farm is this many acres"). It is a statement, not a measurement: it sits beside <see cref="TotalMappedAreaAcres"/> and
    /// <see cref="TotalGovtAreaAcres"/> and never replaces, rounds or corrects either, and nothing is computed from it (P1: what the farmer said is kept as he said it).
    /// <c>null</c> until an owner states one; stored to four decimals (the same as the mapped area), so what is read back is exactly what was stored.
    /// </summary>
    public decimal? StatedAreaAcres { get; private set; }

    /// <summary>When the owner last stated <see cref="StatedAreaAcres"/> (UTC); <c>null</c> exactly when no area is stated.</summary>
    public DateTime? StatedAreaSetAtUtc { get; private set; }

    /// <summary>
    /// The value a stated area is stored as: rounded to four decimals, and only when it is more than zero and at most
    /// <see cref="MaxStatedAreaAcres"/>. <c>null</c> when it breaks that rule. The one rule, used by the handler and the entity alike.
    /// </summary>
    public static decimal? NormalizeStatedArea(decimal acres)
    {
        var rounded = decimal.Round(acres, 4, MidpointRounding.AwayFromZero);
        return rounded > 0m && rounded <= MaxStatedAreaAcres ? rounded : null;
    }

    /// <summary>Records the area the owner states (<see cref="NormalizeStatedArea"/>); throws and changes nothing when it breaks the rule.</summary>
    public void SetStatedArea(decimal acres, DateTime utcNow)
    {
        var normalized = NormalizeStatedArea(acres)
            ?? throw new ArgumentOutOfRangeException(nameof(acres), acres, $"A stated area is more than 0 and at most {MaxStatedAreaAcres} acres.");
        StatedAreaAcres = normalized;
        StatedAreaSetAtUtc = utcNow;
        ModifiedAtUtc = utcNow;
    }

    public static Farm Create(FarmId id, string name, UserId ownerUserId, DateTime createdAtUtc)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            throw new ArgumentException("Farm name is required.", nameof(name));
        }

        return new Farm(id, name.Trim(), ownerUserId, createdAtUtc);
    }

    /// <summary>
    /// Attach this farm to an OwnerAccount. Called by the Phase 2 backfill
    /// on existing farms and by the first-farm wizard for new farms.
    /// Emits no event here — the AccountsApp owns the
    /// <c>FarmAttachedToOwnerAccount.v1</c> integration event via its own
    /// Outbox path.
    /// </summary>
    public void AttachToOwnerAccount(OwnerAccountId ownerAccountId, DateTime utcNow)
    {
        if (ownerAccountId.IsEmpty)
        {
            throw new ArgumentException("OwnerAccountId is required.", nameof(ownerAccountId));
        }

        if (!OwnerAccountId.IsEmpty && OwnerAccountId != ownerAccountId)
        {
            throw new InvalidOperationException(
                $"Farm '{Id}' is already attached to OwnerAccount '{OwnerAccountId}'. " +
                $"Ownership transfer is a separate spec (§10 out-of-scope).");
        }

        OwnerAccountId = ownerAccountId;
        ModifiedAtUtc = utcNow;
    }

    /// <summary>lane WID - records the farm's PIN once, when none is on record; never overwrites one silently.</summary>
    public bool RecordPinCodeOnce(string pinCode, DateTime utcNow)
    {
        var pin = ShramSafal.Domain.Identity.HomePinCode.Normalize(pinCode)
            ?? throw new ArgumentException("A PIN code is 6 digits and does not start with 0.", nameof(pinCode));
        if (PinCode is not null)
        {
            return false;
        }

        PinCode = pin;
        ModifiedAtUtc = utcNow;
        return true;
    }

    public void AssignFarmCode(string farmCode, DateTime utcNow)
    {
        if (string.IsNullOrWhiteSpace(farmCode))
        {
            throw new ArgumentException("FarmCode is required.", nameof(farmCode));
        }

        FarmCode = farmCode.Trim().ToUpperInvariant();
        ModifiedAtUtc = utcNow;
    }

    public void SetCanonicalCentre(
        double latitude,
        double longitude,
        FarmCentreSource source,
        DateTime utcNow)
    {
        if (latitude is < -90 or > 90 || double.IsNaN(latitude) || double.IsInfinity(latitude))
        {
            throw new ArgumentOutOfRangeException(nameof(latitude), "Latitude must be between -90 and 90.");
        }

        if (longitude is < -180 or > 180 || double.IsNaN(longitude) || double.IsInfinity(longitude))
        {
            throw new ArgumentOutOfRangeException(nameof(longitude), "Longitude must be between -180 and 180.");
        }

        CanonicalCentreLat = latitude;
        CanonicalCentreLng = longitude;
        CentreSource = source;
        ModifiedAtUtc = utcNow;
    }

    public void SetMappedArea(decimal totalMappedAreaAcres, DateTime utcNow)
    {
        if (totalMappedAreaAcres <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(totalMappedAreaAcres), "Mapped area must be greater than zero.");
        }

        TotalMappedAreaAcres = totalMappedAreaAcres;
        ModifiedAtUtc = utcNow;
    }

    public void MarkGeoValidation(GeoValidationStatus status, DateTime utcNow)
    {
        GeoValidationStatus = status;
        ModifiedAtUtc = utcNow;
    }
}
