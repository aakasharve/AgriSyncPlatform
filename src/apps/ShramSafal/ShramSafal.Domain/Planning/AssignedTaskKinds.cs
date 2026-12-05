// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; founder 27 Nov "kinds of work he may record"; D-24, D-77; doctrine P4)
using System.Text.Json;
using ShramSafal.Domain.Compare;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Domain.Planning;

/// <summary>
/// Is one line of a record THE WORK OF a task, so that the task may open that line's kind of work for the person it was handed to?
/// Read from the task's own words with the one table that says "the same work in different words" (<see cref="WorkRecogniser"/>).
/// <list type="bullet">
/// <item><b>पाणी</b>: a line of the irrigation bucket, for an irrigation task.</item>
/// <item><b>औषध / खत</b>: the limit holds them as one kind of work, but a spray task opens spray lines only and a fertiliser task
/// fertiliser lines only, shown by the line's own type, method and products; where the task names what is applied, the line's
/// products must read as the same thing. A line that shows neither counts for nothing.</item>
/// <item><b>पीक काम</b>: that bucket holds every sort of crop work, so a line counts only when it NAMES the task's work: the same
/// work by the table, or, for words the table does not know, the task's whole words inside the line's name. Every named work type
/// of the line must count.</item>
/// <item>Labour, machinery and money are never a task's kind. A line said to be another place and not answered counts for nothing.</item>
/// </list>
/// Anything unreadable or unrecognised answers NO: the door then does exactly what it did before.
/// </summary>
public static class AssignedTaskKinds
{
    public static bool Covers(string taskTitle, string kind, JsonElement line)
    {
        ArgumentNullException.ThrowIfNull(taskTitle);
        if (line.ValueKind != JsonValueKind.Object || OpenPlace.SaidElsewhere(line))
        {
            return false;
        }

        var task = WorkRecogniser.Recognise(taskTitle);
        return kind switch
        {
            WorkKinds.Irrigation => task is { Part: WorkPart.Irrigation },
            WorkKinds.Inputs => task is { Part: WorkPart.Spray or WorkPart.Nutrition } && IsTheApplication(task, line),
            WorkKinds.CropActivities => NamesTheWork(taskTitle, task, line),
            _ => false,
        };
    }

    /// <summary>Spraying and giving fertiliser are two works (<see cref="WorkPart"/>) although the limit holds them as one kind.</summary>
    private static bool IsTheApplication(WorkIdentity task, JsonElement line)
    {
        var type = Word(line, "type");
        var method = Word(line, "method");
        if (task.Part == WorkPart.Spray && method is "soil" or "drip" or "fertigation")
        {
            return false; // put on the soil, or sent through the water, is not a spray
        }

        var products = ProductNames(line).Select(name => WorkRecogniser.Recognise(name)).ToList();
        if (task.Role is not null && products.Count > 0)
        {
            // The task names what is applied: a product read as something else is other work, and a line none of whose
            // products can be read shows nothing.
            var read = products.OfType<WorkIdentity>().Where(p => p.Role is not null).ToList();
            return read.Count > 0 && read.All(p => WorkRecogniser.Same(task, p).Matched);
        }

        var saidMedicine = type is "pesticide" or "fungicide";
        // Sulphur stands in the table as a nutrient and is also sprayed against mildew: a line that says it is a medicine is
        // believed. No other product named as a nutrient is.
        var fertiliser = type == "fertilizer" || method == "fertigation"
            || products.Any(p => p is { Part: WorkPart.Nutrition } && !(saidMedicine && p.NutrientKey == "sulphur"));
        var spray = saidMedicine || products.Any(p => p is { Part: WorkPart.Spray });
        return task.Part == WorkPart.Spray
            ? !fertiliser && (spray || method is "spray" or "drenching")
            : fertiliser && !spray;
    }

    private static string? Word(JsonElement line, string key) =>
        line.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()?.Trim().ToLowerInvariant()
            : null;

    private static IEnumerable<string> ProductNames(JsonElement line)
    {
        var items = line.TryGetProperty("mix", out var mix) && mix.ValueKind == JsonValueKind.Array
            ? mix.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.Object).Append(line)
            : [line];
        foreach (var item in items)
        {
            if (item.TryGetProperty("productName", out var name) && name.ValueKind == JsonValueKind.String
                && !string.IsNullOrWhiteSpace(name.GetString()))
            {
                yield return name.GetString()!;
            }
        }
    }

    private static bool NamesTheWork(string taskTitle, WorkIdentity? task, JsonElement line)
    {
        var title = line.TryGetProperty("title", out var named) && named.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(named.GetString())
                ? named.GetString()
                : null;

        if (line.TryGetProperty("workTypes", out var types) && types.ValueKind == JsonValueKind.Array && types.GetArrayLength() > 0)
        {
            // The named work types are the works of the line; a title the table reads as other work is other work too.
            return types.EnumerateArray().All(t => t.ValueKind == JsonValueKind.String && SameWork(taskTitle, task, t.GetString()!))
                && (title is null || WorkRecogniser.Recognise(title) is null || SameWork(taskTitle, task, title));
        }

        return title is not null && SameWork(taskTitle, task, title);
    }

    private static bool SameWork(string taskTitle, WorkIdentity? task, string recorded)
    {
        var done = WorkRecogniser.Recognise(recorded);
        if (task is not null && done is not null)
        {
            return WorkRecogniser.Same(task, done).Matched;
        }

        if (task is not null || done is not null)
        {
            return false; // one side is a known work and the other is not: nothing shows they are the same
        }

        // Neither is in the table (R12): only the task's WHOLE words, as words, inside what was recorded.
        var wanted = WorkVocabulary.Normalise(taskTitle);
        return wanted.Length > 0
            && $" {WorkVocabulary.Normalise(recorded)} ".Contains($" {wanted} ", StringComparison.Ordinal);
    }
}
