using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T2, built with T1).
/// Who is left out of the pilot numbers, never by name:
/// <list type="bullet">
/// <item>the test, staff and demo accounts of <see cref="CompanyMisExclusions"/> (<c>CompanyMis:ExcludedUserIds</c>);</item>
/// <item>the batch labels of codes given to the team, test phones and demos, from the configuration key
/// <see cref="BatchLabelsConfigurationKey"/> (a list; git carries an empty one, real labels live only in the server's
/// environment).</item>
/// </list>
/// With no account listed the pilot numbers fail closed (<see cref="NoTestAccountsListed"/>): an empty list cannot be
/// told apart from a list nobody set, and counting the team's own phones as pilot farms would be a made-up number (P4).
/// Labels match whatever their letter case: leaving out "Team" and "team" alike is the safe side.
/// </summary>
public sealed partial record PilotExclusions
{
    public const string BatchLabelsConfigurationKey = "Pilot:NonPilotBatchLabels";

    private PilotExclusions(IReadOnlySet<Guid> userIds, IReadOnlySet<string> batchLabels)
    {
        UserIds = userIds;
        BatchLabels = batchLabels;
    }

    public IReadOnlySet<Guid> UserIds { get; }

    public IReadOnlySet<string> BatchLabels { get; }

    /// <summary>True when no test, staff or demo account is listed: the pilot numbers must not be counted.</summary>
    public bool NoTestAccountsListed => UserIds.Count == 0;

    public bool LeavesOutUser(Guid userId) => UserIds.Contains(userId);

    public bool LeavesOutBatch(string batchLabel) => BatchLabels.Contains(batchLabel.Trim());

    /// <summary>
    /// The Company MIS list and the non-pilot batch labels. Labels are trimmed; empty or missing ones are ignored. A
    /// label that cannot be a batch label (1-64 characters: letters, digits, '.', '_' or '-', starting with a letter or
    /// digit, as <c>--issue-pilot-codes</c> requires) would never match anything and leave a batch counted, so it stops
    /// start-up; the message names the position, never the value.
    /// </summary>
    public static PilotExclusions From(CompanyMisExclusions users, IEnumerable<string?>? labels)
    {
        ArgumentNullException.ThrowIfNull(users);

        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var position = 0;
        foreach (var entry in labels ?? [])
        {
            var text = entry?.Trim();
            if (!string.IsNullOrEmpty(text))
            {
                if (!BatchLabelPattern().IsMatch(text))
                {
                    throw new InvalidOperationException(
                        $"Configuration '{BatchLabelsConfigurationKey}' entry at position {position} is not a batch label "
                        + "(1-64 characters: letters, digits, '.', '_' or '-', starting with a letter or digit). "
                        + "Fix the server environment value; the value itself is not repeated here.");
                }

                set.Add(text);
            }

            position++;
        }

        return new PilotExclusions(users.UserIds, set);
    }

    /// <summary>
    /// Builds the exclusions from the labels section's own value and its children. The key must be a LIST
    /// (<c>Pilot__NonPilotBatchLabels__0</c>, <c>__1</c>, ...). Set as one value it has no children and would read as
    /// an empty list, so a team batch would be counted as pilot farms: a value of its own stops start-up instead. The
    /// message never repeats the value.
    /// </summary>
    public static PilotExclusions FromConfiguration(
        CompanyMisExclusions users, string? labelsOwnValue, IEnumerable<string?>? labelChildren)
    {
        if (!string.IsNullOrWhiteSpace(labelsOwnValue))
        {
            throw new InvalidOperationException(
                $"Configuration '{BatchLabelsConfigurationKey}' is set as a single value; it must be a list: "
                + "Pilot__NonPilotBatchLabels__0, Pilot__NonPilotBatchLabels__1, ... "
                + "Fix the server environment; the value itself is not repeated here.");
        }

        return From(users, labelChildren);
    }

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")]
    private static partial Regex BatchLabelPattern();
}
