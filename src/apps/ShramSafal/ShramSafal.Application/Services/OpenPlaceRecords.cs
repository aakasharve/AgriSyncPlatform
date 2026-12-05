// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204)
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>
/// Which of these records have a place that is NOT DECIDED now (<see cref="OpenPlace"/>, judged by each record's newest stored
/// content, which the repository hands out only when its farm is the record's own, E4). Read only. It narrows what a reader of one
/// plot may count; it never changes who may see a record.
/// </summary>
public static class OpenPlaceRecords
{
    public static async Task<IReadOnlySet<Guid>> AmongAsync(
        IShramSafalRepository repository, IEnumerable<DailyLog> records, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(records);

        var placed = new Dictionary<Guid, DailyLog>();
        foreach (var record in records.Where(r => r.PlotIds.Count > 0))
        {
            placed[record.Id] = record;
        }

        if (placed.Count == 0)
        {
            return new HashSet<Guid>();
        }

        return (await repository.GetCurrentDailyLogContentsAsync(placed.Keys.ToList(), ct))
            .Where(content => placed.TryGetValue(content.DailyLogId, out var record)
                && content.FarmId == record.FarmId
                && OpenPlace.IsOpen(record, content.DocumentJson))
            .Select(content => content.DailyLogId)
            .ToHashSet();
    }

    public static async Task<bool> IsOpenAsync(IShramSafalRepository repository, DailyLog record, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(record);
        return (await AmongAsync(repository, [record], ct)).Contains(record.Id);
    }
}
