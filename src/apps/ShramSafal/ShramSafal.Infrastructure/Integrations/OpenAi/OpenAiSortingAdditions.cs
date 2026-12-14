// spec: r14-test-build-review-repair-plan-2026-12-14 (D3 prompt repair, founder go 15 Dec 2026: "Yes, fix them").
// OpenAI's own additions to the shared sorting prompt, like NoWorkRule in OpenAiAiProvider. They live ONLY in OpenAI's
// copy: measured live on 15 Dec, the same text in the shared prompt fixed OpenAI but moved Sarvam (the backup), which then
// saved "सोमवारी पोटॅश टाकणे आणि खुरपणी करणे" as work done today 4 times in 6 (0 in 6 on the shared prompt as it was).
// The shared prompt, its version label and Sarvam's answers are unchanged.
namespace ShramSafal.Infrastructure.Integrations.OpenAi;

/// <summary>The R14 D3 rules and worked examples OpenAI gets, right before the shared prompt's last rule.</summary>
internal static class OpenAiSortingAdditions
{
    /// <summary>Where the block goes: after the shared worked examples (and a correction, if any), before the last rule.</summary>
    internal const string Anchor = "--- FINAL RULE ---";

    internal const string RulesHeader = "--- MORE RULES FOR THIS MODEL ---";

    internal const string ExamplesHeader = "--- MORE WORKED EXAMPLES FOR THIS MODEL ---";

    // The misses of the live OpenAI run on the founder's 10:08 note: the tractor money came back as a question "rent or
    // fuel?", and "प्रत्येक ओळीला 10 पाट्यात खत गेलं" became a second "खत" row or a note, never the urea's amount.
    internal const string Rules = """
        - Money said for a machine with no hire word (भाडे, भाड्याने) and no fuel word (डिझेल) is ONE activityExpenses row
          whose reason is the machine word ("ट्रॅक्टरचे ₹800 झाले" => reason "ट्रॅक्टर", totalAmount 800). That row IS the
          answer: never leave the money out, and never ask whether it was rent or fuel.
        - A dose said PER ROW ("प्रत्येक ओळीला", "ओळीला") is quantity + unit with basisQty 1 and basisUnit "row". It is
          the whole answer: never ask how many rows there were or how big the basket is.
        - ONE product, ONE row: when he names a fertilizer he put on today ("डीएपी टाकलं") and a later sentence
          gives only an amount of "खत" with no product named ("प्रत्येक ओळीला दोन पाट्या खत गेलं"), that amount
          is for that fertilizer: put its quantity + unit on THAT row, quote both phrases in its sourceText joined
          by ". ", and make NO second row and NO observation for it. The same holds for "औषध" and the one spray
          product he named. Exceptions: when that row already has an amount, or he named two or more such
          products, the later amount is an unclearSegments item; it never goes onto a product he only plans.
        """;

    // Again NOT his sentences: other products and numbers.
    internal static readonly string[] Examples =
    [
        // JOB NAMES (-णे) ARE TODAY'S WORK: a note that only names jobs is what he did today (the 10:21 note came back
        // IRRELEVANT_INPUT with "done today or later?"). No question, no plannedTask. This example is the WHOLE fix: a
        // written rule for it was measured live (15 Dec) and moved rain days and Monday plans, so there is none. It carries
        // NO plan: with "उद्या पोटॅश टाकणे आहे" in it, a model copied that half and made "युरिया टाकणे" a plan.
        """
        Input: "खुरपणी करणे आणि बाविस्टीन फवारणे."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"खुरपणी","workTypes":["Weeding"],"sourceText":"खुरपणी करणे"}],"inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","sourceText":"बाविस्टीन फवारणे"}],"plannedTasks":[],"unclearSegments":[],"confidence":0.9}
        """,

        // MACHINE MONEY WITH NO HIRE OR FUEL WORD: ONE expense row named after the machine, the
        // amount as said. The machinery row carries no money, and nothing is asked.
        """
        Input: "आज ट्रॅक्टरने नांगरणी केली. ट्रॅक्टरचे बाराशे रुपये झाले."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"नांगरणी","workTypes":["Tillage"],"sourceText":"ट्रॅक्टरने नांगरणी केली"}],"machinery":[{"type":"tractor","sourceText":"ट्रॅक्टरने नांगरणी केली"}],"activityExpenses":[{"reason":"ट्रॅक्टर","totalAmount":1200,"sourceText":"ट्रॅक्टरचे बाराशे रुपये झाले"}],"unclearSegments":[],"plannedTasks":[],"confidence":0.93}
        """,

        // RAIN STOPPED THE WHOLE DAY: work blocked by the weather is a disturbance with its reason, not a plain no-work
        // day. Measured 15 Dec: once the job-name example above was added, a rain day ("काम झालं नाही") came back
        // NO_WORK_PLANNED 2 times in 30 (0 in 26 before), losing why nothing was done. Not that sentence: other words.
        // FULL_DAY says every part stopped, so no blockedSegments list (and the snake-case segment words stay out).
        """
        Input: "दिवसभर पाऊस होता, त्यामुळे शेतात कोणतंच काम करता आलं नाही."
        Output: {"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"scope":"FULL_DAY","group":"weather","reason":"rain","severity":"MEDIUM","blockedSegments":[],"note":"दिवसभर पाऊस होता, त्यामुळे शेतात कोणतंच काम करता आलं नाही"},"unclearSegments":[],"plannedTasks":[],"confidence":0.92}
        """,

        // ONE PRODUCT, ONE ROW, PER ROW: the later "खत" amount belongs to the one product he named.
        // It goes on that row with its basis (per row), both phrases quoted. No second row, no question.
        """
        Input: "आज डीएपी टाकलं. प्रत्येक ओळीला दोन पाट्या खत गेलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"DAP","rawProductName":"डीएपी","type":"fertilizer","quantity":2,"unit":"पाटी","basisQty":1,"basisUnit":"row","sourceText":"डीएपी टाकलं. प्रत्येक ओळीला दोन पाट्या खत गेलं"}],"unclearSegments":[],"plannedTasks":[],"confidence":0.92}
        """
    ];

    /// <summary>The whole block as OpenAI reads it.</summary>
    internal static string Block() =>
        RulesHeader + "\n" + Rules + "\n\n" + ExamplesHeader + "\n" + string.Join("\n\n", Examples);

    /// <summary>The shared sorting prompt with the block put right before its last rule (at the end if that rule is gone).</summary>
    internal static string InsertInto(string prompt)
    {
        var at = prompt.IndexOf(Anchor, StringComparison.Ordinal);
        return at < 0 ? prompt + "\n\n" + Block() : prompt.Insert(at, Block() + "\n\n");
    }
}
