// spec: farmer-experiments-fis-2026-11-30 (Task S6) - an experiment observation's photo is read where the observation is read (its plot, and
// MayReadRecordOf its author); a photo whose place is unknown answers no; and a photo of a parent type nobody knows is hidden (fail closed).
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Attachments;
using Xunit;

namespace ShramSafal.Domain.Tests.Services;

public sealed class RecordVisibilityExperimentTests
{
    private static readonly Guid Farm = Guid.Parse("f6000000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("f6000000-0000-4000-8000-0000000000f2");
    private static readonly Guid PlotA = Guid.Parse("f6000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotB = Guid.Parse("f6000000-0000-4000-8000-0000000000b1");
    private static readonly Guid Owner = Guid.Parse("f6000000-0000-4000-8000-000000000001");
    private static readonly Guid Seat = Guid.Parse("f6000000-0000-4000-8000-000000000002");
    private static readonly Guid Observation = Guid.Parse("f6000000-0000-4000-8000-0000000000c1");
    private static readonly DateTime Now = new(2026, 11, 30, 6, 0, 0, DateTimeKind.Utc);

    private static Attachment Photo(string type, Guid linked) =>
        Attachment.Create(Guid.NewGuid(), new FarmId(Farm), linked, type, "p.jpg", "image/jpeg", new UserId(Owner), Now);

    private static FarmReadScope Scope(bool ownOnly = false, bool primary = false, IReadOnlySet<Guid>? plots = null) =>
        new(Farm, ownOnly, true, true, false, true, true, !ownOnly, primary, null) { PlotIds = plots };

    private static ExperimentObservationPlace Place(Guid plot, Guid by, Guid? observation = null, Guid? farm = null) =>
        new(observation ?? Observation, farm ?? Farm, plot, by);

    [Fact]
    public void Unknown_parent_type_is_hidden_and_farm_bill_log_cost_results_are_unchanged()
    {
        var visibility = RecordVisibility.None(Seat);

        visibility.MaySeeAttachment(Photo(AttachmentParentRule.FarmParent, Farm)).Should().BeTrue();
        visibility.MaySeeAttachment(Photo(AttachmentParentRule.BillParent, Farm)).Should().BeTrue();
        visibility.MaySeeAttachment(Photo(AttachmentParentRule.RecordParent, Guid.NewGuid())).Should().BeTrue();
        visibility.MaySeeAttachment(Photo(AttachmentParentRule.MoneyParent, Guid.NewGuid())).Should().BeTrue();
        visibility.MaySeeAttachment(Photo(AttachmentParentRule.ExperimentObservationParent, Observation))
            .Should().BeTrue("an observation has no audience; its place and maker are judged by AttachmentParentRule.MayRead");
        visibility.MaySeeAttachment(Photo("Mystery", Guid.NewGuid())).Should().BeFalse("a parent type nobody knows fails closed");
        visibility.MaySeeAttachment(Photo("Plot", PlotA)).Should().BeFalse("a parent type nobody knows fails closed");
    }

    [Fact]
    public void Observation_photo_of_other_plot_is_not_readable_by_chosen_plot_seat()
    {
        var chosen = Scope(plots: new HashSet<Guid> { PlotA });
        var photo = Photo(AttachmentParentRule.ExperimentObservationParent, Observation);

        AttachmentParentRule.MayRead(chosen, Seat, photo, null, Place(PlotB, Owner)).Should().BeFalse("another plot's observation");
        AttachmentParentRule.MayRead(chosen, Seat, photo, null, Place(PlotA, Owner)).Should().BeTrue("his plot's observation");
    }

    [Fact]
    public void Own_records_only_seat_reads_only_his_own_observation_photos()
    {
        var ownOnly = Scope(ownOnly: true);
        var photo = Photo(AttachmentParentRule.ExperimentObservationParent, Observation);

        AttachmentParentRule.MayRead(ownOnly, Seat, photo, null, Place(PlotA, Owner)).Should().BeFalse("the owner's observation");
        AttachmentParentRule.MayRead(ownOnly, Seat, photo, null, Place(PlotA, Seat)).Should().BeTrue("his own observation");
    }

    [Fact]
    public void Missing_or_mismatched_place_fails_closed_even_for_the_primary_account_holder()
    {
        var primary = Scope(primary: true);
        var photo = Photo(AttachmentParentRule.ExperimentObservationParent, Observation);

        AttachmentParentRule.MayRead(primary, Owner, photo, null, null).Should().BeFalse("no place, no photo");
        AttachmentParentRule.MayRead(primary, Owner, photo, null).Should().BeFalse("the 4-argument rule knows no place");
        AttachmentParentRule.MayRead(primary, Owner, photo, null, Place(PlotA, Owner, observation: Guid.NewGuid())).Should().BeFalse("another observation's place");
        AttachmentParentRule.MayRead(primary, Owner, photo, null, Place(PlotA, Owner, farm: OtherFarm)).Should().BeFalse("a place on another farm");
        AttachmentParentRule.MayRead(primary, Owner, photo, null, Place(PlotA, Seat)).Should().BeTrue();
    }

    [Fact]
    public void The_overload_leaves_money_and_record_photos_as_they_were()
    {
        var noMoney = new FarmReadScope(Farm, false, false, false, false, true, true, true, false, null);
        AttachmentParentRule.MayRead(noMoney, Seat, Photo(AttachmentParentRule.BillParent, Farm), null, Place(PlotA, Seat)).Should().BeFalse();
        AttachmentParentRule.MayRead(noMoney, Seat, Photo(AttachmentParentRule.RecordParent, Guid.NewGuid()), null, null).Should().BeTrue();
        AttachmentParentRule.MayRead(noMoney, Seat, Photo("Mystery", Guid.NewGuid()), null, null).Should().BeFalse();
    }
}
