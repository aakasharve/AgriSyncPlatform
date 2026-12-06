using System.Text.Json;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Finance;

namespace ShramSafal.Application.Services;

/// <summary>
/// spec: plr-d10 register G37; D-18 / G2; doctrine P3, P4, P7 - "the same purchase": of two entries for one spend, the repeat is
/// corrected to nothing and the other is the only place the spend is counted. The server's own record of that is the audit row of
/// the repeat's correction (<c>CostEntry</c> / <c>Corrected</c> naming <c>duplicateOfCostEntryId</c>), never the reason a phone typed.
/// </summary>
public static class SamePurchase
{
    /// <summary>What each corrected entry of <paramref name="entries"/> says now (its latest correction). Uncorrected ones are not listed.</summary>
    public static async Task<IReadOnlyDictionary<Guid, decimal>> CorrectedAmountsAsync(
        IShramSafalRepository repository, IReadOnlyCollection<CostEntry> entries, CancellationToken ct = default)
    {
        var corrected = entries.Where(e => e.IsCorrected).Select(e => e.Id).ToList();
        if (corrected.Count == 0)
        {
            return new Dictionary<Guid, decimal>();
        }

        return (await repository.GetCorrectionsForEntriesAsync(corrected, ct))
            .GroupBy(c => c.CostEntryId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.CorrectedAtUtc).First().CorrectedAmount);
    }

    /// <summary>
    /// Of <paramref name="kept"/> (entries of <paramref name="farmId"/>), those a repeat still leans on: another entry stands at nothing
    /// as a repeat of it (<see cref="StandingAsync"/>). Setting such an entry to nothing too would leave a real spend counted nowhere.
    /// </summary>
    public static async Task<IReadOnlySet<Guid>> LeanedOnAsync(
        IShramSafalRepository repository, Guid farmId, IReadOnlyCollection<Guid> kept, ILogger logger, CancellationToken ct = default)
    {
        if (kept.Count == 0)
        {
            return new HashSet<Guid>();
        }

        return (await StandingAsync(repository, farmId, m => kept.Contains(m.Kept), logger, ct)).Select(m => m.Kept).ToHashSet();
    }

    /// <summary>
    /// Of <paramref name="entries"/> (entries of <paramref name="farmId"/>), the marked repeats standing at nothing
    /// (<see cref="StandingAsync"/>): never offered as a possible duplicate. Only these entries are asked about, so the answer can
    /// only take away from the list given.
    /// </summary>
    public static async Task<IReadOnlySet<Guid>> StandingRepeatsAsync(
        IShramSafalRepository repository, Guid farmId, IReadOnlyCollection<CostEntry> entries, ILogger logger, CancellationToken ct = default)
    {
        var asked = entries.Where(e => e.IsCorrected).Select(e => e.Id).ToHashSet(); // a mark is a correction
        if (asked.Count == 0)
        {
            return new HashSet<Guid>();
        }

        return (await StandingAsync(repository, farmId, m => asked.Contains(m.Repeat), logger, ct)).Select(m => m.Repeat).ToHashSet();
    }

    /// <summary>
    /// The one reading of "a marked repeat standing at nothing": of the farm's marks <paramref name="asked"/> about, those whose repeat
    /// is an entry of <paramref name="farmId"/> and whose LATEST correction is the very one the mark names, at nothing. A repeat that
    /// has since been corrected again no longer stands so.
    /// </summary>
    private static async Task<IReadOnlyList<(Guid Repeat, Guid Correction, Guid Kept)>> StandingAsync(
        IShramSafalRepository repository, Guid farmId, Func<(Guid Repeat, Guid Correction, Guid Kept), bool> asked, ILogger logger,
        CancellationToken ct)
    {
        var marks = (await MarksAsync(repository, farmId, logger, ct)).Where(asked).ToList();
        if (marks.Count == 0)
        {
            return marks;
        }

        var repeatIds = marks.Select(m => m.Repeat).Distinct().ToList();
        var ofThisFarm = (await repository.GetCostEntriesByIdsAsync(repeatIds, ct))
            .Where(e => (Guid)e.FarmId == farmId)
            .Select(e => e.Id)
            .ToHashSet();
        var latest = (await repository.GetCorrectionsForEntriesAsync(repeatIds, ct))
            .GroupBy(c => c.CostEntryId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.CorrectedAtUtc).First());

        return marks
            .Where(m => ofThisFarm.Contains(m.Repeat) && latest.TryGetValue(m.Repeat, out var last)
                && last.Id == m.Correction && last.CorrectedAmount == 0m)
            .ToList();
    }

    /// <summary>Every "same purchase" mark in the farm's trail: the repeat, the correction that marked it, and the entry kept.</summary>
    private static async Task<List<(Guid Repeat, Guid Correction, Guid Kept)>> MarksAsync(
        IShramSafalRepository repository, Guid farmId, ILogger logger, CancellationToken ct)
    {
        var marks = new List<(Guid Repeat, Guid Correction, Guid Kept)>();
        foreach (var row in await repository.GetSamePurchaseMarkRowsAsync(farmId, ct))
        {
            try
            {
                using var payload = JsonDocument.Parse(row.Payload);
                if (Id(payload.RootElement, "duplicateOfCostEntryId") is { } of
                    && Id(payload.RootElement, "financeCorrectionId") is { } correction)
                {
                    marks.Add((row.EntityId, correction, of));
                }
            }
            catch (JsonException ex)
            {
                logger.LogWarning(ex, "Audit row {AuditEventId} of money {CostEntryId} could not be read.", row.Id, row.EntityId);
            }
        }

        return marks;
    }

    private static Guid? Id(JsonElement payload, string key) =>
        payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty(key, out var value)
            && value.ValueKind == JsonValueKind.String && value.TryGetGuid(out var id)
            ? id
            : null;
}
