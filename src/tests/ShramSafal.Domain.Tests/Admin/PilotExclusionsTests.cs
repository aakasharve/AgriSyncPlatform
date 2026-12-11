// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T2, built with T1)
//
// The pilot's exclusions: the Company MIS test-account list (CompanyMis:ExcludedUserIds) plus the batch labels of
// codes given to the team, test phones and demos (Pilot:NonPilotBatchLabels). Git carries an empty labels list.
// A labels value set as one value instead of a list stops start-up (it would silently read as an empty list and
// count the team's phones as pilot farms); a label that cannot be a batch label stops start-up too. Neither message
// repeats the value. Made-up values only.

using FluentAssertions;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotExclusionsTests
{
    private static readonly Guid FakeOne = Guid.Parse("eeeeeeee-0000-0000-0000-0000000071c1");

    [Fact]
    public void From_keeps_the_company_list_and_trims_labels()
    {
        var users = new CompanyMisExclusions(new HashSet<Guid> { FakeOne });

        var exclusions = PilotExclusions.From(users, new[] { "  team-2026-12-08 ", "", null, "   ", "demo.mohite" });

        exclusions.UserIds.Should().BeEquivalentTo(new[] { FakeOne });
        exclusions.BatchLabels.Should().BeEquivalentTo(new[] { "team-2026-12-08", "demo.mohite" });
        exclusions.LeavesOutBatch("TEAM-2026-12-08").Should().BeTrue("labels match whatever their letter case");
        exclusions.LeavesOutBatch("pilot-2026-12-08").Should().BeFalse();
        exclusions.LeavesOutUser(FakeOne).Should().BeTrue();
        exclusions.NoTestAccountsListed.Should().BeFalse();
    }

    [Fact]
    public void An_absent_labels_key_is_an_empty_list()
    {
        var exclusions = PilotExclusions.FromConfiguration(CompanyMisExclusions.None, null, null);

        exclusions.BatchLabels.Should().BeEmpty();
        exclusions.NoTestAccountsListed.Should().BeTrue("the Company MIS list is empty");
    }

    [Fact]
    public void Single_value_throws_without_echo()
    {
        const string Single = "team-batch-single-value";

        var act = () => PilotExclusions.FromConfiguration(CompanyMisExclusions.None, Single, Array.Empty<string?>());

        var thrown = act.Should().Throw<InvalidOperationException>().Which;
        thrown.Message.Should().Contain("Pilot:NonPilotBatchLabels", "the message names the key to fix");
        thrown.Message.Should().Contain("Pilot__NonPilotBatchLabels__0", "the message asks for a list");
        thrown.Message.Should().NotContain(Single, "the value is never echoed");
    }

    [Fact]
    public void A_label_that_cannot_be_a_batch_label_throws_naming_its_position_not_its_value()
    {
        const string NotALabel = "fake phone 98xxxxxx01";

        var act = () => PilotExclusions.FromConfiguration(
            CompanyMisExclusions.None, null, new[] { "team-2026-12-08", NotALabel });

        var thrown = act.Should().Throw<InvalidOperationException>().Which;
        thrown.Message.Should().Contain("Pilot:NonPilotBatchLabels");
        thrown.Message.Should().Contain("position 1");
        thrown.Message.Should().NotContain(NotALabel);
    }
}
