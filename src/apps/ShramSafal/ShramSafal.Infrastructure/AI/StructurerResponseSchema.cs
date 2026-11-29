using System.Text.Json;
using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// 28 Nov 2026 (CTO scope add) — the response schema sent to Gemini for the sorting call, so the model's answer is ENFORCED
/// to be valid JSON of the right skeleton instead of merely asked for in the prompt (the 20-sample test ran without one, and
/// one 3.5 Flash-Lite answer carried a stray <c>- "femaleCount": 3</c> line that cost a whole labour row).
///
/// <para>
/// <b>What it fixes and what it leaves alone.</b> It fixes the skeleton only: the answer is an object, <c>dayOutcome</c> is
/// there and is one of the four values the app knows, and the eight row buckets are arrays of objects. The rows themselves
/// are OPEN objects (<c>additionalProperties: true</c>): every field the prompt asks a row to carry (
/// <c>mixId</c>, <c>carrierVolume</c>, <c>sourceText</c>, ...) still comes through, because a field this schema forgot to
/// name would be silently dropped by the model. The prompt text is not touched. Keys not named here (<c>summary</c>,
/// <c>disturbance</c>, <c>missingSegments</c>, <c>referenced_date</c>, ...) stay free for the same reason.
/// </para>
///
/// <para>
/// <b>29 Nov 2026 (audit, lane L1.1) - the rows that had no shape get their key NAMES.</b> Machinery and expense rows had no
/// field named anywhere, so the model invented keys per call (<c>equipment</c> one time, <c>machineType</c> the next) and no
/// reader found them. Those rows, the labour wage, the place words and a planned task's own words are now NAMED here with their
/// types. They are still open objects (<c>additionalProperties: true</c>) and nothing in a row is <c>required</c>: naming a key
/// tells the model what to call a thing he said, it never asks for a value he did not say. The same names are in the prompt's
/// output shape, and <c>RowKeyCanonicalGuard</c> maps a drifted name for every provider.
/// </para>
///
/// <para>
/// Sent only for a sorting prompt (one that asks for a <c>dayOutcome</c>); the verification prompt has its own, different
/// answer and gets none. Switchable with <c>Gemini:StructurerResponseSchema</c>.
/// </para>
/// </summary>
internal static class StructurerResponseSchema
{
    /// <summary>The eight buckets whose rows are objects in the prompt's own examples.</summary>
    private static readonly string[] RowBuckets =
    [
        "cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses", "observations", "plannedTasks"
    ];

    /// <summary>The machine words of the row contract (lower-case).</summary>
    internal static readonly string[] MachineTypes =
    [
        "tractor", "blower", "sprayer", "drone", "rotavator", "tiller", "harvester", "other"
    ];

    /// <summary>The buckets whose rows are work he did somewhere: each MAY carry the place words he said.</summary>
    private static readonly string[] PlaceBuckets = ["cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses"];

    private static readonly Lazy<JsonElement> Cached = new(Build);

    public static JsonElement Json => Cached.Value;

    private static JsonElement Build()
    {
        var properties = new JsonObject
        {
            ["dayOutcome"] = new JsonObject
            {
                ["type"] = "string",
                ["enum"] = new JsonArray(AiResponseNormalizer.AllowedDayOutcomes.Order(StringComparer.Ordinal).Select(v => (JsonNode?)JsonValue.Create(v)).ToArray()),
            },
            ["summary"] = new JsonObject { ["type"] = "string" },
            ["confidence"] = new JsonObject { ["type"] = "number" },
        };

        foreach (var bucket in RowBuckets)
        {
            var item = new JsonObject
            {
                ["type"] = "object",
                ["additionalProperties"] = true,
            };

            if (RowProperties(bucket) is { Count: > 0 } named)
            {
                item["properties"] = named;
            }

            properties[bucket] = new JsonObject
            {
                ["type"] = "array",
                ["items"] = item,
            };
        }

        var schema = new JsonObject
        {
            ["type"] = "object",
            ["properties"] = properties,
            ["required"] = new JsonArray("dayOutcome"),
            ["additionalProperties"] = true,
        };

        return JsonSerializer.SerializeToElement(schema);
    }

    /// <summary>The keys NAMED for one bucket's rows (none of them required). Empty for a bucket whose rows stay unnamed.</summary>
    private static JsonObject RowProperties(string bucket)
    {
        var named = new JsonObject();
        switch (bucket)
        {
            case "machinery":
                named["type"] = new JsonObject
                {
                    ["type"] = "string",
                    ["enum"] = new JsonArray(MachineTypes.Select(v => (JsonNode?)JsonValue.Create(v)).ToArray()),
                };
                named["implement"] = Text();
                named["ownership"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("owned", "rented") };
                named["hoursUsed"] = Number();
                named["fuelQuantity"] = Number();
                named["fuelUnit"] = Text();
                named["rentalCost"] = Number();
                named["fuelCost"] = Number();
                named["sourceText"] = Text();
                break;
            case "activityExpenses":
                named["reason"] = Text();
                named["totalAmount"] = Number();
                named["sourceText"] = Text();
                break;
            case "labour":
                named["wagePerPerson"] = Number();
                break;
            case "plannedTasks":
                named["title"] = Text();
                named["dueHint"] = Text();
                named["sourceText"] = Text();
                break;
        }

        if (PlaceBuckets.Contains(bucket))
        {
            named["placeSaid"] = Text();
        }

        return named;
    }

    private static JsonObject Text() => new() { ["type"] = "string" };

    private static JsonObject Number() => new() { ["type"] = "number" };
}
