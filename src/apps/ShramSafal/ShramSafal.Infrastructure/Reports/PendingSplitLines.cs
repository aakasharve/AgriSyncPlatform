// spec: D-39 / D-205; doctrine P4, P5 - what a report says of a bill whose split counts nowhere
using System.Collections.Generic;
using System.Linq;
using QuestPDF.Fluent;
using ShramSafal.Application.Services;

namespace ShramSafal.Infrastructure.Reports;

/// <summary>
/// The "split pending" part of a report: one line per bill of the period whose split its bill has left behind (corrected since). Its
/// money is in none of the report's totals, and the report says so rather than looking complete or empty. The PDFs are English today.
/// </summary>
internal static class PendingSplitLines
{
    public const string Heading = "Split pending (not counted in the totals)";

    public static IReadOnlyList<string> Of(IReadOnlyList<PendingSplit> pending) =>
        pending
            .Select(p => $"{p.LedgerDate:yyyy-MM-dd} - Source {p.CostEntryId.ToString("N")[..8]}: "
                + (p.Amount is { } amount ? $"{p.CurrencyCode} {amount:N2}, " : string.Empty)
                + "changed after it was split")
            .ToList();

    public static void Compose(ColumnDescriptor column, IReadOnlyList<string> lines)
    {
        if (lines.Count == 0)
        {
            return;
        }

        column.Item().PaddingBottom(5).Text(Heading).FontSize(14).SemiBold();
        foreach (var line in lines)
        {
            column.Item().Text(line);
        }

        column.Item().PaddingBottom(10);
    }
}
