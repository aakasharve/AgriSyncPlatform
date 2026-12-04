using System.Globalization;
using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.5; findings B7, C6, D2; doctrine P4, P7) - a number
/// on the record is a number the farmer said. Live answers: "तीन गडी होते, प्रत्येकी चारशे रुपये दिले" came back as an expense of
/// <c>1200</c> with the note "(३ गडी x ४०० रुपये)" and no wage on the labour row; "दोन टाक्या मारल्या, एक टाकी चारशे लिटरची" came back
/// as <c>carrierVolume: 800</c>. Both are the model's own multiplication, stored as if he had said them.
///
/// <para><b>1. A WAGE said per person lives on the labour row.</b> An expense row moves only when it reads as a wage (review
/// round 1, H1): its own words carry a per-person word ("प्रत्येकी", "एकाला", "माणशी") and exactly one said amount, there is
/// exactly one labour row, AND either the row names wages (मजुरी, पगार, हजेरी, "गड्यांना" ...) or its words are nothing but the bare
/// "प्रत्येकी N रुपये दिले" with no other purpose word. "प्रत्येकी पन्नास रुपये चहाला दिले" is tea money: it stays an expense. A moved
/// wage becomes the labour row's <c>wagePerPerson</c> and the expense row is removed, so the same wage is not on the record
/// twice. Nothing is multiplied anywhere.</para>
///
/// <para><b>2. A money amount or machine figure that was not said is removed.</b> The transcript's numbers are read by
/// <see cref="SaidNumbers"/> (digits in either script, and number words). A money key (or a machine's hours / fuel) whose value is
/// not among them is taken off the row and its name is written to the row's <c>unsaidRemoved</c> list, so a reader can tell "he
/// said none" from "the server refused one". A 0 in such a key is "not said" written as a number and is removed without a note.
/// The row, his words and every said value stay. With no transcript there is nothing to check against and nothing is removed.</para>
///
/// <para><b>3. Tank size and tank count stay apart, and <c>carrierVolume</c> is only ever a TOTAL he stated (CTO ruling M1).</b>
/// When he gives a size for one tank and how many tanks ("दोन टाक्या मारल्या, एक टाकी चारशे लिटरची") the row carries
/// <c>tankVolume</c> 400, <c>tankUnit</c> "L", <c>tankCount</c> 2 and NO <c>carrierVolume</c>: 800 is nobody's word. A tank count
/// is only a number he said right next to a tank word (टाकी, टाक्या, ड्रम, पंप; review H5); a <c>tankCount</c> that is not is
/// removed. A carrier volume that cannot be explained as (said tank count) x (said size) is left as it is.</para>
/// </summary>
internal static class SaidAmountGuard
{
    public const string RemovedKey = "unsaidRemoved";

    private static readonly (string Bucket, string[] Keys)[] CheckedKeys =
    [
        ("activityExpenses", ["totalAmount", "amountEach", "rate"]),
        ("labour", ["wagePerPerson", "totalCost", "totalWage", "wage"]),
        ("machinery", ["rentalCost", "fuelCost", "hoursUsed", "fuelQuantity"]),
        ("inputs", ["cost", "totalCost", "price", "unitPrice"]),
    ];

    // Whole words only: "each" must not match inside another word.
    private static readonly HashSet<string> PerPersonWords = new(StringComparer.Ordinal)
    {
        "प्रत्येकी", "प्रत्येकाला", "प्रत्येकास", "प्रत्येकीला", "एकेकाला", "एकेकीला", "माणशी", "दरडोई", "डोक्याला", "each",
    };
    // "एकाला" / "एकीला" are NOT here (review round 3, R5): "एकाला दवाखान्याला दोनशे रुपये दिले" is two hundred given to ONE
    // person, not two hundred each.

    // The words a wage sentence is made of besides the per-person word and the number: "प्रत्येकी चारशे रुपये दिले",
    // "गड्यांना प्रत्येकी चारशे मजुरी दिली". Any OTHER word is a purpose of its own ("चहाला", "नाश्त्याला", "दवाखान्यात") and the
    // row then stays an expense, wage word or not (review round 2, N9).
    private static readonly HashSet<string> WageSentenceWords = new(StringComparer.Ordinal)
    {
        "रुपये", "रुपया", "रुपए", "रु", "rs", "rupees", "दिले", "दिलं", "दिला", "दिली", "दिलेत", "आज", "त्यांना", "रोज", "रोजचे",
        "paid", "gave", "मजुरी", "मजूरी", "पगार", "हजेरी", "रोजंदारी", "गड्यांना", "गड्याला", "बायकांना", "बाईला", "मजुरांना",
        "मजुराला", "माणसांना", "कामगारांना", "लोकांना", "wage", "wages", "salary", SaidNumbers.Break,
        // The people and the "were there" verb: "तीन गडी होते, प्रत्येकी चारशे रुपये दिले" is still nothing but a wage (round 3, R3).
        "गडी", "गड्यांनी", "बायका", "बाया", "बायकांनी", "महिला", "पुरुष", "मजूर", "मजुरांनी", "माणसं", "माणसे", "माणसांनी", "लोक",
        "लोकांनी", "जण", "जणं", "जणी", "कामगार", "होते", "होत्या", "होती", "होता", "होतं", "आले", "आल्या", "आली", "कामाला",
    };

    // A tank, as a whole word with its endings: "टाकी", "टाक्या", "टाक्यांत", "टँक", "ड्रम", "पंप". NOT the bare stem "टाक":
    // "टाकलं" / "टाकल्या" is the verb "put", not a tank (review round 2, N7).
    private static readonly string[] TankWords = ["टाकी", "टाक्या", "टँक", "टॅंक", "ड्रम", "पंप", "tank", "drum"];

    private static readonly string[] LitreWords = ["लिटर", "लीटर", "litre", "liter", "ltr"];

    public static void Apply(JsonObject root)
    {
        var transcript = Text(root["fullTranscript"]);
        if (transcript.Length == 0)
        {
            return;
        }

        var said = SaidNumbers.In(transcript);
        MoveWageSaidPerPerson(root, said);
        KeepTheAmountSaidForEach(root, said);
        AnAmountSaidOnceIsTheTotal(root, transcript);
        ARateIsNotATotal(root, said, transcript);
        RemoveUnsaid(root, said);
        KeepTanksApart(root, said, transcript);
    }

    /// <summary>
    /// Do these words read as the workers' wage, said per person? Only his own words for the row decide: a per-person word, the
    /// amount, and nothing but wage-sentence words around them. A category or reason the model wrote never makes a wage, and a
    /// wage word beside another purpose ("गड्यांना चहाला प्रत्येकी पन्नास") is that other purpose. Exposed for the tests.
    /// </summary>
    /// <summary>
    /// The amount he said FOR EACH: the number that stands right after the per-person word ("प्रत्येकी चारशे पन्नास" is 450), else
    /// the one right before it. Never the head count said elsewhere in the same words ("तीन गडी होते, प्रत्येकी चारशे": 400, not
    /// 3). Null when no number stands beside the per-person word. Exposed for the tests.
    /// </summary>
    internal static decimal? AmountSaidForEach(string words)
    {
        var tokens = SaidNumbers.Tokens(words);
        for (var at = 0; at < tokens.Count; at++)
        {
            if (!PerPersonWords.Contains(tokens[at]))
            {
                continue;
            }

            // The number right after the per-person word counts only when it is MONEY (review round 4, S7): followed by a money
            // word, or by nothing but the end of the clause or a wage-sentence word ("प्रत्येकी चारशे", "प्रत्येकी चारशे दिले").
            // "प्रत्येकी दोन चहा दिले" is two teas each, not two rupees.
            var after = tokens.Skip(at + 1).TakeWhile(IsPartOfANumber).ToList();
            if (after.Count > 0)
            {
                var next = at + 1 + after.Count < tokens.Count ? tokens[at + 1 + after.Count] : SaidNumbers.Break;
                if (IsMoneyWord(next) || WageSentenceWords.Contains(next))
                {
                    return SaidNumbers.In(string.Join(" ", after)).Max();
                }

                continue;
            }

            // "चारशे रुपये प्रत्येकी", "चारशे प्रत्येकी": the amount stands right before the word.
            var beforeEnd = at;
            while (beforeEnd > 0 && IsMoneyWord(tokens[beforeEnd - 1]))
            {
                beforeEnd--;
            }

            var before = tokens.Take(beforeEnd).Reverse().TakeWhile(IsPartOfANumber).Reverse().ToList();
            if (before.Count > 0)
            {
                return SaidNumbers.In(string.Join(" ", before)).Max();
            }
        }

        return null;
    }

    private static bool IsMoneyWord(string token) =>
        token.StartsWith("रुपय", StringComparison.Ordinal) || token is "रुपए" or "रु" or "rs" or "rupees" or "rupee" or "inr";

    // "साडे" and "पावणे" are no number alone, but they belong to the number that follows ("साडे तीनशे").
    private static bool IsPartOfANumber(string token) => SaidNumbers.ValueOf(token) is not null || token is "साडे" or "पावणे";

    internal static bool ReadsAsWagePerPerson(string words)
    {
        var tokens = SaidNumbers.Tokens(words);
        return tokens.Any(PerPersonWords.Contains)
               && tokens.All(t => PerPersonWords.Contains(t) || WageSentenceWords.Contains(t) || IsPartOfANumber(t));
    }

    /// <summary>
    /// CTO ruling, round 3 (live R04): "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले" came back as a multiplied total; the guard took
    /// the total off and the 50 each was lost with it. For an expense row whose own words carry a per-person word and exactly one
    /// amount, that amount is what he said FOR EACH: it is kept as <c>amountEach</c>. A <c>totalAmount</c> that is the same
    /// number (it was never a total), or that is that number times a head count he said, is removed; the total is never kept.
    /// </summary>
    /// <summary>
    /// CTO ruling, round 6 (live Y9): "एकाला दवाखान्याला दोनशे रुपये दिले" came back as <c>{reason:"दवाखाना", amountEach:200}</c> with
    /// no total, so two hundred real rupees fell out of every money view. <c>amountEach</c> stays ONLY when his words for the
    /// row, or the transcript clause those words came from (for a row with no words, the transcript), hold a real per-person marker: प्रत्येकी, प्रत्येकाला, एकेकाला, माणशी, or
    /// the amount said twice over the heads ("पन्नास पन्नास दिले"). "एकाला" and "दोघांना" say WHO got it, not "each". Without a
    /// marker the amount he said once is the total: it moves to <c>totalAmount</c> (or simply goes, when the row already has
    /// the total).
    /// </summary>
    private static void AnAmountSaidOnceIsTheTotal(JsonObject root, string transcript)
    {
        if (root["activityExpenses"] is not JsonArray expenses)
        {
            return;
        }

        foreach (var expense in expenses.OfType<JsonObject>())
        {
            if (Number(expense["amountEach"]) is not { } each)
            {
                continue;
            }

            // The marker counts in the row's own words OR in the transcript clause they came from (final review, M2): a row
            // quoting only "चहाला पन्नास रुपये दिले" out of "प्रत्येकी पन्नास रुपये चहाला दिले" is still fifty EACH. The clause is found
            // the way the planned-task guard finds one: by the exact words, else by the best word overlap.
            var words = Text(expense["sourceText"]);
            if (HasPerPersonMarker(words.Length > 0 ? words : transcript, each)
                || words.Length > 0 && HasPerPersonMarker(ClauseHolding(words, transcript), each))
            {
                continue;
            }

            expense.Remove("amountEach");
            if (expense["totalAmount"] is null)
            {
                expense["totalAmount"] = each;
            }
        }
    }

    public const string RateKey = "rate";
    public const string RateUnitKey = "rateUnit";

    private static readonly HashSet<string> RateWords = new(StringComparer.Ordinal) { "प्रति", "per" };

    // "एकीला वीस रुपये": twenty to ONE woman. It is "each" only when the same words also count the heads (round 12).
    private static readonly HashSet<string> ToOnePersonWords = new(StringComparer.Ordinal) { "एकीला", "एकाला", "एकीस", "एकास" };

    private static readonly string[] PersonUnitStems =
        ["माणूस", "माणस", "माणश", "व्यक्ती", "मजूर", "मजुर", "जण", "गडी", "गड्या", "बाई", "डोक", "person", "head", "worker", "labour"];

    internal static readonly HashSet<string> HeadWords = new(StringComparer.Ordinal)
    {
        "बायका", "बाया", "बायकांना", "महिला", "महिलांना", "पुरुष", "पुरुषांना", "गडी", "गड्यांना", "मजूर", "मजुरांना", "माणसं",
        "माणसे", "माणसांना", "लोक", "लोकांना", "जण", "जणं", "जणी", "जणांना", "जणींना", "कामगार", "कामगारांना",
    };

    /// <summary>
    /// CTO ruling, round 12 (the 1,549-log test). Two mistakes of the "an amount said once is the total" rule:
    /// <list type="bullet">
    /// <item>H-0027 "केळीच्या क्रेटचे भाडे आठ रुपये प्रति क्रेट, पन्नास क्रेट" was saved as a total of 8. "प्रति (unit)" makes the
    /// amount a RATE: it is kept as <c>rate</c> 8 and <c>rateUnit</c> "क्रेट" (his word), and a <c>totalAmount</c> or
    /// <c>amountEach</c> holding that same number is removed. The count he said of that unit ("पन्नास क्रेट") is kept as
    /// <c>quantity</c> + <c>unit</c> when the row has none. Nothing is multiplied: 400 is nobody's word. "प्रति माणूस" is a
    /// per-person amount and goes to <c>amountEach</c>.</item>
    /// <item>H-0077 "एकीला वीस रुपये खर्च, तेरा बायका" was saved as a total of 20. "एकीला / एकाला (amount) रुपये" is FOR EACH
    /// when the same words (or their sentence) also give a head count ("तेरा बायका"): <c>amountEach</c> 20, and no total. With
    /// no head count it stays what round 6 made it, the total: "एकाला दवाखान्याला दोनशे रुपये दिले" is 200 to one man.</item>
    /// </list>
    /// </summary>
    private static void ARateIsNotATotal(JsonObject root, HashSet<decimal> said, string transcript)
    {
        if (root["activityExpenses"] is not JsonArray expenses)
        {
            return;
        }

        foreach (var expense in expenses.OfType<JsonObject>())
        {
            var words = Text(expense["sourceText"]);
            if (words.Length == 0)
            {
                continue;
            }

            if (RateSaid(words) is { } rate)
            {
                if (PersonUnitStems.Any(stem => rate.Unit.StartsWith(stem, StringComparison.Ordinal)))
                {
                    KeepAsEach(expense, rate.Amount, said, null);
                    continue;
                }

                expense[RateKey] = rate.Amount;
                expense[RateUnitKey] = rate.Unit;
                foreach (var key in new[] { "totalAmount", "amountEach" })
                {
                    if (Number(expense[key]) == rate.Amount)
                    {
                        expense.Remove(key);
                    }
                }

                if (expense["quantity"] is null && CountSaidOf(rate.Unit, words) is { } count)
                {
                    expense["quantity"] = count;
                    if (Text(expense["unit"]).Length == 0)
                    {
                        expense["unit"] = rate.Unit;
                    }
                }

                continue;
            }

            // Round 13 (review U8): "एकाला दोनशे रुपये उचल दिली, पाच गडी होते" is an advance to ONE man, not two hundred each.
            // Round 14: "for each" whenever a head count is said, except for an advance or a loan.
            if (AmountSaidToOnePerson(words) is { } each
                && !SaysAnAdvanceOrLoan(words + " " + ClauseHolding(words, transcript))
                && (HeadCountIn(words) ?? HeadCountIn(ClauseHolding(words, transcript))) is { } heads)
            {
                KeepAsEach(expense, each, said, heads);
            }
        }
    }

    private static readonly string[] AdvanceStems = ["उचल", "ॲडव्हान्स", "अॅडव्हान्स", "अ‍ॅडव्हान्स", "ऍडव्हान्स", "advance", "उसने", "उसनं", "उधार", "कर्ज"];

    /// <summary>
    /// CTO ruling, round 14 (H-0077 reopened): "एकाला / एकीला X" with a head count is FOR EACH unless the words speak of an
    /// advance or a loan (उचल, ॲडव्हान्स, उसने, उधार, कर्ज). No pay or treat word is needed: "एकीला वीस रुपये खर्च, तेरा बायका"
    /// is twenty each. Known limit (accepted): an advance said with a word not in this list is read as "each".
    /// Exposed for the tests.
    /// </summary>
    internal static bool SaysAnAdvanceOrLoan(string words) =>
        SaidNumbers.Tokens(words).Any(t => AdvanceStems.Any(stem => t.StartsWith(stem, StringComparison.Ordinal)));

    private static void KeepAsEach(JsonObject expense, decimal each, HashSet<decimal> said, decimal? heads)
    {
        expense["amountEach"] = each;
        var total = Number(expense["totalAmount"]);
        if (total == each || total is { } t && heads is { } h && t == each * h && !SaidNumbers.Holds(said, t))
        {
            expense.Remove("totalAmount");
        }
    }

    /// <summary>
    /// The money amount he said "प्रति (unit)" and that unit, in his word: "आठ रुपये प्रति क्रेट", "प्रति क्रेट आठ रुपये". Only an
    /// amount with a money word beside it: "दोन ग्रॅम प्रति लिटर" is a dose, not money. Exposed for the tests.
    /// </summary>
    internal static (decimal Amount, string Unit)? RateSaid(string words)
    {
        var tokens = SaidNumbers.Tokens(words);
        for (var at = 0; at + 1 < tokens.Count; at++)
        {
            if (!RateWords.Contains(tokens[at]))
            {
                continue;
            }

            var unit = tokens[at + 1];
            if (unit == SaidNumbers.Break || IsPartOfANumber(unit) || IsMoneyWord(unit))
            {
                continue;
            }

            // "आठ रुपये प्रति क्रेट": the money stands right before the word.
            var beforeEnd = at;
            while (beforeEnd > 0 && IsMoneyWord(tokens[beforeEnd - 1]))
            {
                beforeEnd--;
            }

            var before = tokens.Take(beforeEnd).Reverse().TakeWhile(IsPartOfANumber).Reverse().ToList();
            if (beforeEnd < at && before.Count > 0)
            {
                return (SaidNumbers.In(string.Join(" ", before)).Max(), unit);
            }

            // "प्रति क्रेट आठ रुपये": the money stands right after the unit.
            var after = tokens.Skip(at + 2).TakeWhile(IsPartOfANumber).ToList();
            if (after.Count > 0 && at + 2 + after.Count < tokens.Count && IsMoneyWord(tokens[at + 2 + after.Count]))
            {
                return (SaidNumbers.In(string.Join(" ", after)).Max(), unit);
            }
        }

        return null;
    }

    /// <summary>How many of that unit he said ("पन्नास क्रेट"), other than the unit right after "प्रति". Null when he said none.</summary>
    private static decimal? CountSaidOf(string unit, string words)
    {
        var tokens = SaidNumbers.Tokens(words);
        for (var at = 1; at < tokens.Count; at++)
        {
            if (tokens[at] != unit || RateWords.Contains(tokens[at - 1]))
            {
                continue;
            }

            var before = tokens.Take(at).Reverse().TakeWhile(IsPartOfANumber).Reverse().ToList();
            if (before.Count > 0)
            {
                return SaidNumbers.In(string.Join(" ", before)).Max();
            }
        }

        return null;
    }

    /// <summary>"एकीला वीस रुपये": the money that stands right after the to-one-person word. Exposed for the tests.</summary>
    internal static decimal? AmountSaidToOnePerson(string words)
    {
        var tokens = SaidNumbers.Tokens(words);
        for (var at = 0; at < tokens.Count; at++)
        {
            if (!ToOnePersonWords.Contains(tokens[at]))
            {
                continue;
            }

            var after = tokens.Skip(at + 1).TakeWhile(IsPartOfANumber).ToList();
            if (after.Count > 0 && at + 1 + after.Count < tokens.Count && IsMoneyWord(tokens[at + 1 + after.Count]))
            {
                return SaidNumbers.In(string.Join(" ", after)).Max();
            }
        }

        return null;
    }

    /// <summary>A head count he said: a number of two or more right before a people word ("तेरा बायका"). Exposed for the tests.</summary>
    internal static decimal? HeadCountIn(string words)
    {
        var tokens = SaidNumbers.Tokens(words);
        for (var at = 1; at < tokens.Count; at++)
        {
            if (!HeadWords.Contains(tokens[at]))
            {
                continue;
            }

            var before = tokens.Take(at).Reverse().TakeWhile(IsPartOfANumber).Reverse().ToList();
            if (before.Count > 0 && SaidNumbers.In(string.Join(" ", before)).Max() is var heads && heads >= 2m)
            {
                return heads;
            }
        }

        return null;
    }

    /// <summary>The transcript clause a row's words came from; empty when none can be found.</summary>
    private static string ClauseHolding(string words, string transcript) =>
        DoneWorkPlannedTaskGuard.IsInTranscript(words, transcript)
            ? DoneWorkPlannedTaskGuard.ClauseOf(words, transcript)
            : DoneWorkPlannedTaskGuard.BestOverlappingClause(words, transcript) ?? string.Empty;

    /// <summary>Do these words say the amount was FOR EACH person? Exposed for the tests.</summary>
    internal static bool HasPerPersonMarker(string words, decimal amount)
    {
        var tokens = SaidNumbers.Tokens(words);
        if (tokens.Any(PerPersonWords.Contains))
        {
            return true;
        }

        // The amount said twice in a row is the Marathi way of "that much each": "पन्नास पन्नास दिले".
        for (var i = 0; i + 1 < tokens.Count; i++)
        {
            if (SaidNumbers.ValueOf(tokens[i]) == amount && SaidNumbers.ValueOf(tokens[i + 1]) == amount)
            {
                return true;
            }
        }

        return false;
    }

    private static void KeepTheAmountSaidForEach(JsonObject root, HashSet<decimal> said)
    {
        if (root["activityExpenses"] is not JsonArray expenses)
        {
            return;
        }

        foreach (var expense in expenses.OfType<JsonObject>())
        {
            var words = Text(expense["sourceText"]);
            if (words.Length == 0 || !SaidNumbers.Tokens(words).Any(PerPersonWords.Contains))
            {
                continue;
            }

            // The number beside the per-person word, never the head count in the same words ("तीन गडी होते, प्रत्येकी पन्नास").
            if (AmountSaidForEach(words) is not { } each || each <= 0m)
            {
                continue;
            }

            expense["amountEach"] = each;

            // A total stays only when he said one himself ("एकूण दीडशे दिले"). The each-amount written as the total, and the
            // each-amount times a head count he said, are not totals he stated.
            var total = Number(expense["totalAmount"]);
            var isTheEachItself = total == each;
            var isEachTimesAHeadCount = total is { } t && !SaidNumbers.Holds(said, t) && t % each == 0m
                                        && t / each >= 2m && SaidNumbers.Holds(said, t / each);
            if (isTheEachItself || isEachTimesAHeadCount)
            {
                expense.Remove("totalAmount");
            }
        }
    }

    private static void MoveWageSaidPerPerson(JsonObject root, HashSet<decimal> said)
    {
        if (root["activityExpenses"] is not JsonArray expenses || root["labour"] is not JsonArray labour)
        {
            return;
        }

        var workers = labour.OfType<JsonObject>().ToList();
        if (workers.Count != 1)
        {
            // Two groups of workers: which one the wage belongs to is not this guard's to decide.
            return;
        }

        var row = workers[0];
        for (var i = expenses.Count - 1; i >= 0; i--)
        {
            if (expenses[i] is not JsonObject expense)
            {
                continue;
            }

            var words = Text(expense["sourceText"]);
            if (words.Length == 0 || !ReadsAsWagePerPerson(words))
            {
                continue;
            }

            // The wage for one person is the number beside the per-person word, never the head count in the same words.
            if (AmountSaidForEach(words) is not { } wage || wage <= 0m)
            {
                continue;
            }

            // A wage already on the row counts only when he said that number; a multiplied one is replaced by the said one.
            var existing = Number(row["wagePerPerson"]);
            if (existing is null || !SaidNumbers.Holds(said, existing.Value))
            {
                row["wagePerPerson"] = wage;
                row["wageSourceText"] = words;
            }
            else if (existing != wage)
            {
                continue;
            }

            expenses.RemoveAt(i);
        }
    }

    private static void RemoveUnsaid(JsonObject root, HashSet<decimal> said)
    {
        foreach (var (bucket, keys) in CheckedKeys)
        {
            if (root[bucket] is not JsonArray rows)
            {
                continue;
            }

            foreach (var row in rows.OfType<JsonObject>())
            {
                foreach (var key in keys)
                {
                    if (!row.ContainsKey(key))
                    {
                        continue;
                    }

                    if (row[key] is null || Number(row[key]) is 0m)
                    {
                        // A null or a 0 is "not said" written the wrong way (the phone reads these as optional numbers, which
                        // reject null, and a 0 rupee cost is nobody's statement).
                        row.Remove(key);
                        continue;
                    }

                    if (Number(row[key]) is { } value && !SaidNumbers.Holds(said, value))
                    {
                        row.Remove(key);
                        NoteRemoved(row, key);
                    }
                }
            }
        }
    }

    private static void KeepTanksApart(JsonObject root, HashSet<decimal> said, string transcript)
    {
        if (root["inputs"] is not JsonArray inputs)
        {
            return;
        }

        var tankCounts = TankCountsSaid(transcript);
        foreach (var row in inputs.OfType<JsonObject>())
        {
            // A tank count is a number he said next to a tank word, or it is nothing.
            if (row.ContainsKey("tankCount") && (Number(row["tankCount"]) is not { } count || !tankCounts.Contains(count)))
            {
                row.Remove("tankCount");
                NoteRemoved(row, "tankCount");
            }

            // An older answer shape: carrierVolume holding a product the model worked out. Unfold it, when it can be proven.
            if (Number(row["carrierVolume"]) is { } volume && volume > 0m && !SaidNumbers.Holds(said, volume)
                && TankSplit(said, tankCounts, volume, transcript) is { } split)
            {
                row["tankVolume"] = split.Size;
                row["tankCount"] = split.Count;
                if (Text(row["carrierUnit"]) is { Length: > 0 } unit)
                {
                    row["tankUnit"] = unit;
                }

                row.Remove("carrierVolume");
                row.Remove("carrierUnit");
            }

            // carrierVolume next to a tank size and count that multiply to it is the same worked-out total: it goes.
            if (Number(row["carrierVolume"]) is { } total && Number(row["tankVolume"]) is { } size && Number(row["tankCount"]) is { } tanks
                && size * tanks == total && !SaidNumbers.Holds(said, total))
            {
                row.Remove("carrierVolume");
                if (Text(row["tankUnit"]).Length == 0 && Text(row["carrierUnit"]) is { Length: > 0 } unit)
                {
                    row["tankUnit"] = unit;
                }

                row.Remove("carrierUnit");
            }

            row.Remove("carrierVolumeBasis");
        }
    }

    /// <summary>The numbers he said right before a tank word: "दोन टाक्या", "एक टाकी", "अडीच टाक्या", "3 ड्रम". Exposed for the tests.</summary>
    internal static HashSet<decimal> TankCountsSaid(string transcript)
    {
        var counts = new HashSet<decimal>();
        var tokens = SaidNumbers.Tokens(transcript);
        for (var i = 0; i + 1 < tokens.Count; i++)
        {
            // One tank ("एक टाकी") and a part of one ("अडीच टाक्या") are counts he said too (review round 2, N7).
            if (SaidNumbers.ValueOf(tokens[i]) is { } n && n > 0m && n <= 50m
                && TankWords.Any(w => tokens[i + 1].StartsWith(w, StringComparison.Ordinal)))
            {
                counts.Add(n);
            }
        }

        return counts;
    }

    /// <summary>
    /// The one way <paramref name="volume"/> is (a tank count he said) x (a size he said). Null when there is none, or more than
    /// one that the transcript's own litre word does not settle.
    /// </summary>
    internal static (decimal Count, decimal Size)? TankSplit(HashSet<decimal> said, HashSet<decimal> tankCounts, decimal volume, string transcript)
    {
        var splits = new List<(decimal Count, decimal Size)>();
        foreach (var count in tankCounts.Where(c => c > 1m))
        {
            var size = volume / count;
            if (said.Contains(size) && count * size == volume)
            {
                splits.Add((count, size));
            }
        }

        if (splits.Count == 1)
        {
            return splits[0];
        }

        // More than one reading: keep the one whose size he said right before a litre word.
        var beforeLitre = splits.Where(s => SaidBeforeLitre(transcript, s.Size)).ToList();
        return beforeLitre.Count == 1 ? beforeLitre[0] : null;
    }

    private static bool SaidBeforeLitre(string transcript, decimal size)
    {
        var tokens = SaidNumbers.Tokens(transcript);
        for (var i = 0; i + 1 < tokens.Count; i++)
        {
            if (SaidNumbers.ValueOf(tokens[i]) == size && LitreWords.Any(w => tokens[i + 1].StartsWith(w, StringComparison.Ordinal)))
            {
                return true;
            }
        }

        return false;
    }

    private static void NoteRemoved(JsonObject row, string key)
    {
        if (row[RemovedKey] is not JsonArray removed)
        {
            removed = [];
            row[RemovedKey] = removed;
        }

        removed.Add(key);
    }

    private static decimal? Number(JsonNode? node)
    {
        if (node is not JsonValue value)
        {
            return null;
        }

        if (value.TryGetValue<decimal>(out var m))
        {
            return m;
        }

        if (value.TryGetValue<double>(out var d))
        {
            return (decimal)d;
        }

        return value.TryGetValue<string>(out var s) &&
               decimal.TryParse(s.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : null;
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
