using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G54; doctrine P4) - a copy that stops short of what he
/// said about WHERE or WHO: "रमेश" out of "रमेश भाऊ आणि सुरेश", "G1" out of "G1 प्लॉट जवळ". The phone would pick that man or that
/// plot and mark it heard. When a word that joins, negates or tells nearness stands beside the copied words, the kept words are
/// WIDENED to that literal piece of his sentence, so the phone picks nothing and shows what he said. The widened value is always
/// a slice of the transcript: nothing is added, reworded or dropped. A needless widening costs him one tap; a missed one sends
/// work to the wrong plot or man, so in doubt it widens. The words themselves are listed in the vocabulary part of this class.
///
/// <list type="bullet">
/// <item><b>Joining</b>, either side: आणि, व, अन, तसेच, आणखी, और, प्लस, and, with, plus, किंवा, अथवा, or; सोबत, बरोबर, सह, सकट
/// (also written into the word); "&amp;" and "+"; "ते" between two numbers; two words written as one with "-" or "/" ("G1-G2");
/// after the words also वगैरे, इत्यादी; after the words, a comma list that ends in a joining word ("रमेश, सुरेश आणि गणेश");
/// "पासून ... पर्यंत" between two names or plots, either end copied.</item>
/// <item><b>Negating</b>: a "no" after the words, even across a comma ("रमेश नको"), or before them with no break ("नको रमेश",
/// "except Ramesh"); after them also शिवाय, सोडून, वगळता, वगळून, व्यतिरिक्त and ऐवजी.</item>
/// <item><b>Nearness</b> after: जवळ, आसपास, पाशी, शेजारी, लगत, भोवती, पुढे, मागे, खाली, अलीकडे, पलीकडे, बाहेर, समोर, बाजू(ला),
/// लागून and their describing forms. Before the words only a describing form ("बाजूच्या G1", "विहिरीजवळच्या G1") or near, next,
/// beside, behind, opposite, outside, below.</item>
/// <item><b>Words between</b>: within one clause, up to three words may stand between his words and the word that changes them.
/// Beside a place: plot, garden and crop words, "new / big / second", labels, possessives, "then / also", a "च्या / तल्या"
/// word. Beside a person: titles (भाऊ, दादा, पाटील, साहेब ...), possessives, यांच्या, "then / also", "of the village" words, and
/// up to two unlisted words that may be a surname or the other half of his name - never a word of work, of time, a number or a
/// pump. A word of time may be passed, but then only a "no" or a "leave out" counts. After his words, a word with its own case
/// ending lets only a word of time follow it.</item>
/// <item><b>Left as they are</b>: the plain endings and postpositions of the thing itself (रमेशला, रमेशने, G1 मध्ये, G1 वर,
/// रमेशकडे, G1 साठी, आत); a nearness word after a word that already has its own ending ("रमेशला पुढच्या आठवड्यात", "रमेशला
/// शेजारच्या प्लॉटवर पाठवा" - लागून alone may follow one); "next week"; ऐवजी before the words (they are the replacement).</item>
/// </list>
///
/// <para><b>What still passes shortened:</b> a plot or crop word that is not listed, in its plain form, between a plot name and
/// the changing word ("G1 शेवगा आणि G2"); more than three words between, or more than two unlisted ones beside a name; a "no"
/// after a word of work ("रमेश फवारणीला नको", "G1 फवारणी नको"), after a number ("रमेश २ वाजता नको"), or after a name with its
/// own ending and then a verb ("रमेशला सांगू नको"); a word of time between a joining word and the second name ("G1 आणि उद्या
/// G2", "G2" copied); a changing word across a comma unless it stands right beside; names or plots listed with commas and no
/// joining word ("G1, G2, G3"), and a comma list copied at its middle widens only to its neighbour; "ते" between two names with
/// no number ("रमेश ते सुरेश") and English "from ... to"; a relation told with a word not listed that nothing listed follows
/// ("G1 च्या वरच्या प्लॉटला"). A joining word that only joins two verbs may widen too: it costs one tap.</para>
/// </summary>
internal static partial class PlanHeardGuard
{
    private const int MostBetween = 3;

    private const int MostSurnames = 2;

    private const int LongestStretch = 5; // words from "पासून" to "पर्यंत"

    /// <summary>One written word of a sentence: where it stands, and as compared.</summary>
    private readonly record struct Word(int Start, int End, string Compared);

    /// <summary>One place the copied words stand: the first and last word, and what the last one goes on with.</summary>
    private readonly record struct Mention(int First, int Last, string Tail);

    /// <summary>
    /// The literal piece of his sentence the copy must be widened to, or null when nothing beside it changes who or where
    /// (<paramref name="place"/>) is meant. Of several mentions inside the task's own words the first that has such a word beside
    /// it decides.
    /// </summary>
    private static string? Widened(Wording wording, string said, bool place)
    {
        var sentence = wording.Sentence.Read;
        var words = WordsIn(sentence);
        foreach (var mention in InTheQuote(words, wording.Own, Mentions(words, said)))
        {
            var from = ReachBefore(sentence, words, mention.First, place);
            var to = ReachAfter(sentence, words, mention, place);
            if (Stretch(sentence, words, mention, place) is { } stretch)
            {
                from = Math.Min(from, stretch.From);
                to = Math.Max(to, stretch.To);
            }

            if (from < mention.First || to > mention.Last || WrittenKind(mention.Tail) is not null)
            {
                return wording.Sentence.Written[words[from].Start..words[to].End];
            }
        }

        return null;
    }

    /// <summary>The written words of a text, the figures of one number kept together as <see cref="Compared"/> keeps them.</summary>
    private static List<Word> WordsIn(string text)
    {
        var inWord = new bool[text.Length];
        for (var at = 0; at < text.Length; at++)
        {
            inWord[at] = char.IsLetterOrDigit(text[at])
                         || char.GetUnicodeCategory(text[at]) is System.Globalization.UnicodeCategory.NonSpacingMark
                             or System.Globalization.UnicodeCategory.SpacingCombiningMark
                         || text[at] is '‌' or '‍';
        }

        foreach (Match figures in InsideANumber().Matches(text))
        {
            Array.Fill(inWord, true, figures.Index, figures.Length);
        }

        var words = new List<Word>();
        for (var at = 0; at < text.Length; at++)
        {
            if (!inWord[at])
            {
                continue;
            }

            var end = at;
            while (end < text.Length && inWord[end])
            {
                end++;
            }

            var compared = Compared(text[at..end]);
            if (compared.Length > 0)
            {
                words.Add(new Word(at, end, compared));
            }

            at = end;
        }

        return words;
    }

    /// <summary>Each place <paramref name="said"/> (as compared) stands as whole words, the last one perhaps with an ending.</summary>
    private static List<Mention> Mentions(List<Word> words, string said)
    {
        var parts = said.Split(' ');
        var pronoun = Pronouns.Contains(said);
        var found = new List<Mention>();
        for (var first = 0; first + parts.Length <= words.Count; first++)
        {
            var last = first + parts.Length - 1;
            if (Enumerable.Range(0, parts.Length - 1).Any(k => words[first + k].Compared != parts[k])
                || !words[last].Compared.StartsWith(parts[^1], StringComparison.Ordinal))
            {
                continue;
            }

            var tail = words[last].Compared[parts[^1].Length..];
            if (tail.Length == 0
                || (pronoun
                    ? EmphaticOnly.IsMatch(tail)
                    : WordGoesOn.IsMatch(tail) || WrittenKind(tail) is not null || StartsAStretch(words, last, tail)))
            {
                found.Add(new Mention(first, last, tail));
            }
        }

        return found;
    }

    /// <summary>"G1पासून G4पर्यंत": "पासून" written into his word is an ending of it only when the "पर्यंत" follows.</summary>
    private static bool StartsAStretch(List<Word> words, int last, string tail) =>
        FromWritten.IsMatch(tail)
        && words.Skip(last + 1).Take(LongestStretch).Any(word => UpToMark.IsMatch(word.Compared));

    /// <summary>The mentions inside the words the task quotes; all of them when the quote cannot be placed word for word.</summary>
    private static List<Mention> InTheQuote(List<Word> words, string quote, List<Mention> found)
    {
        var quoted = Compared(quote).Split(' ');
        var starts = Enumerable.Range(0, Math.Max(0, words.Count - quoted.Length + 1))
            .Where(at => Enumerable.Range(0, quoted.Length).All(k => words[at + k].Compared == quoted[k]))
            .ToList();
        var inside = found.Where(m => starts.Any(at => m.First >= at && m.Last < at + quoted.Length)).ToList();
        return inside.Count > 0 ? inside : found;
    }

    // ------------------------------------------------------------------------------------------------ to the right

    /// <summary>The last word the copy must reach to the right: its own last word when nothing after it changes the meaning.</summary>
    private static int ReachAfter(string sentence, List<Word> words, Mention mention, bool place)
    {
        var to = mention.Last;
        var ended = mention.Tail.Length > 0 ? EndsWritten.IsMatch(mention.Tail) : EndsAWholeWord.IsMatch(words[to].Compared);
        while (to + 1 < words.Count)
        {
            var further = WrittenTogether(sentence, words, to)
                ? JoinedAfter(words, to + 1)
                : ChangedAfter(sentence, words, to, ended, place) ?? ListedAfter(sentence, words, to);
            if (further is not { } reached || reached <= to)
            {
                break;
            }

            to = reached;
            ended = EndsAWholeWord.IsMatch(words[to].Compared);
        }

        return to;
    }

    /// <summary>
    /// The first word after <paramref name="to"/> that changes who or where is meant, looking past the words that may stand
    /// between: how far the copy must then reach, or null.
    /// </summary>
    private static int? ChangedAfter(string sentence, List<Word> words, int to, bool ended, bool place)
    {
        var between = 0;
        var surnames = 0;
        var onlyNo = false; // after a word of time only a "no" or a "leave out" still speaks of his words
        for (var at = to + 1; at < words.Count; at++)
        {
            var word = words[at].Compared;
            if (Particles.Contains(word))
            {
                ended |= EndingParticles.Contains(word);
                continue;
            }

            var parted = Parted(sentence, words, to, at);
            if (between > 0 && parted)
            {
                return null;
            }

            var kind = AloneKind(word);
            if ((SpokenPlanWords.SayNo(word) && !(surnames > 0 && word == OffWord)) || kind is Beside.LeaveOut)
            {
                return at;
            }

            var next = Math.Min(at + 1, words.Count - 1);
            var time = IsTimeOrSoft(word) || (kind is Beside.Describing && SaysATime(words, at));
            if (!onlyNo && !time)
            {
                var joined = at + 1 < words.Count ? JoinedAfter(words, at + 1) : at;
                if (JoinWords.Contains(word) || kind is Beside.Company or Beside.Instead || IsRange(words, to, at, joined))
                {
                    return joined;
                }

                if (kind is Beside.AndSoOn)
                {
                    return at;
                }

                if (kind is Beside.Near or Beside.Describing)
                {
                    // After a word with its own ending the nearness is something else's.
                    return ended && !word.StartsWith(AdjoiningStem, StringComparison.Ordinal) ? null
                        : kind is Beside.Near ? at
                        : next;
                }
            }

            if (parted || (kind is not null && !time))
            {
                return null; // only a word right beside speaks across a break
            }

            if (!onlyNo && !time && WrittenInto(word, place, ended) is { } written)
            {
                return written is Beside.Describing ? next : at;
            }

            if (between == MostBetween)
            {
                return null;
            }

            if (time)
            {
                onlyNo = true;
            }
            else if (onlyNo || ended)
            {
                return null;
            }
            else if (Between(word, place) is { } itsEnding)
            {
                ended = itsEnding;
            }
            else if (!place && surnames < MostSurnames && MayBeASurname(word))
            {
                surnames++;
                ended = EndsAWholeWord.IsMatch(word);
            }
            else
            {
                return null;
            }

            between++;
        }

        return null;
    }

    /// <summary>"रमेश, सुरेश आणि गणेश": names or plots listed with commas, the last one joined. The end of that last one, or null.</summary>
    private static int? ListedAfter(string sentence, List<Word> words, int to)
    {
        var at = to + 1;
        for (var own = 0; at < words.Count && !Comma(sentence, words, at - 1); at++) // the rest of the first one: "रमेश भाऊ,"
        {
            if (!Particles.Contains(words[at].Compared) && (++own > 2 || !MayBeListed(words[at].Compared)))
            {
                return null;
            }
        }

        while (at < words.Count && Comma(sentence, words, at - 1))
        {
            if (JoinWords.Contains(words[at].Compared))
            {
                break; // "रमेश, सुरेश, आणि गणेश"
            }

            if (!MayBeListed(words[at].Compared))
            {
                return null;
            }

            at++;
            if (at < words.Count && !Comma(sentence, words, at - 1) && MayBeListed(words[at].Compared))
            {
                at++; // "सुरेश भाऊ", "प्लॉट 2"
            }

            if (at < words.Count && JoinWords.Contains(words[at].Compared)
                && (Comma(sentence, words, at - 1) || !Parted(sentence, words, at - 1, at)))
            {
                break;
            }
        }

        return at > to + 1 && at + 1 < words.Count && JoinWords.Contains(words[at].Compared)
               && Enumerable.Range(to, at - to).Any(left => Comma(sentence, words, left))
            ? JoinedAfter(words, at + 1)
            : null;
    }

    // ------------------------------------------------------------------------------------------------ to the left

    /// <summary>The first word the copy must reach back to: its own first word when nothing before it changes the meaning.</summary>
    private static int ReachBefore(string sentence, List<Word> words, int first, bool place)
    {
        var from = first;
        while (from > 0)
        {
            var further = WrittenTogether(sentence, words, from - 1)
                ? JoinedBefore(words, from - 1)
                : ChangedBefore(sentence, words, from, place);
            if (further is not { } reached || reached >= from)
            {
                break;
            }

            from = reached;
        }

        return from;
    }

    /// <summary>
    /// The same as <see cref="ChangedAfter"/>, before <paramref name="from"/>. "Leave out", "instead" and nearness said before
    /// his words are another's; what goes before as "together with" or "the neighbouring" is theirs.
    /// </summary>
    private static int? ChangedBefore(string sentence, List<Word> words, int from, bool place)
    {
        var between = 0;
        var surnames = 0;
        var onlyNo = false;
        for (var at = from - 1; at >= 0; at--)
        {
            var word = words[at].Compared;
            if (Particles.Contains(word))
            {
                continue;
            }

            if (between > 0 && Parted(sentence, words, at, from))
            {
                return null;
            }

            if (LeaveOutBefore.Contains(word) || (SpokenPlanWords.SayNo(word) && !IsANumberSign(words, at, from)))
            {
                // A "no" across a break is somebody else's ("रमेश नको, सुरेश"); with none, the word before it comes too: it may
                // be the one the "no" is about ("रमेश नको सुरेश").
                return Parted(sentence, words, at, from) ? null
                    : at > 0 && !Parted(sentence, words, at - 1, at) ? at - 1
                    : at;
            }

            if (!onlyNo)
            {
                var kind = AloneKind(word);
                if (JoinWords.Contains(word) || kind is Beside.Company || IsRangeBefore(words, at, from))
                {
                    var other = BackOverParticles(words, at - 1);
                    return other < 0 ? null : JoinedBefore(words, other); // null: nothing in this sentence on the other side
                }

                if (kind is Beside.Describing)
                {
                    // "बाजूच्या G1", with the thing it is beside: "विहिरीच्या बाजूच्या G1"
                    return at > 0 && words[at - 1].Compared.EndsWith(OwnerEnding, StringComparison.Ordinal)
                        ? at - (words[at - 1].Compared == OwnerEnding && at > 1 ? 2 : 1)
                        : at;
                }

                if (NearBefore.Contains(word))
                {
                    return at;
                }

                // "रमेशसोबत सुरेश", "विहिरीजवळच्या G1": written into the word before, in the same clause.
                if (!Parted(sentence, words, at, from) && WrittenInto(word, place, ended: false) is Beside.Company or Beside.Describing)
                {
                    return JoinedBefore(words, at);
                }
            }

            if (between == MostBetween || Parted(sentence, words, at, from))
            {
                return null;
            }

            if (IsTimeOrSoft(word))
            {
                onlyNo = true;
            }
            else if (onlyNo)
            {
                return null;
            }
            else if (Between(word, place) is null)
            {
                // "सुरेश आणि कुंभार रमेश", "पाटील" copied out of "सुरेश आणि रमेश पाटील"
                if (place || surnames == MostSurnames || !MayBeASurname(word))
                {
                    return null;
                }

                surnames++;
            }

            between++;
        }

        return null;
    }

    private static int BackOverParticles(List<Word> words, int at)
    {
        while (at >= 0 && Particles.Contains(words[at].Compared))
        {
            at--;
        }

        return at;
    }

    // ------------------------------------------------------------------------------------------------ a stretch from one to another

    /// <summary>
    /// "G1 पासून G4 पर्यंत", "रमेशपासून सुरेशपर्यंत": the copied words are one end of a stretch between two names or plots. The
    /// whole stretch, or null. A stretch of time ("सकाळपासून संध्याकाळपर्यंत") beside the words is not theirs.
    /// </summary>
    private static (int From, int To)? Stretch(string sentence, List<Word> words, Mention mention, bool place)
    {
        if (MarkOf(sentence, words, mention, place, FromMark) is { } starts)
        {
            for (var at = starts + 1; at < words.Count && at <= starts + LongestStretch; at++)
            {
                if (UpToMark.IsMatch(words[at].Compared) && !Parted(sentence, words, starts, at))
                {
                    return (mention.First, at);
                }
            }
        }

        if (MarkOf(sentence, words, mention, place, UpToMark) is { } ends)
        {
            for (var at = mention.First - 1; at >= 0 && at >= mention.First - LongestStretch; at--)
            {
                if (FromMark.Match(words[at].Compared) is { Success: true } mark && !Parted(sentence, words, at, mention.First))
                {
                    var start = mark.Index == 0 ? BackOverParticles(words, at - 1) : at; // alone, or written into the first one
                    return (JoinedBefore(words, start < 0 ? at : start), ends);
                }
            }
        }

        return null;
    }

    /// <summary>
    /// Where the copy carries <paramref name="mark"/>: written into it, or in a word after it (alone, or written into a plot word
    /// or a title: "प्लॉटपासून"), past the words that may stand between.
    /// </summary>
    private static int? MarkOf(string sentence, List<Word> words, Mention mention, bool place, Regex mark)
    {
        if (mark.IsMatch(mention.Tail))
        {
            return mention.Last;
        }

        var between = 0;
        for (var at = mention.Last + 1; at < words.Count && between <= MostBetween; at++)
        {
            var word = words[at].Compared;
            if (Parted(sentence, words, mention.Last, at))
            {
                break;
            }

            if (mark.Match(word) is { Success: true } found && (found.Index == 0 || Between(word[..found.Index], place) is not null))
            {
                return at;
            }

            if (Particles.Contains(word))
            {
                continue;
            }

            if (Between(word, place) is null && (place || !MayBeASurname(word)))
            {
                break;
            }

            between++;
        }

        return null;
    }

    // ------------------------------------------------------------------------------------------------ the pieces both sides use

    /// <summary>Two words signed or written as one: "रमेश &amp; सुरेश", "G1+G2", "G1-G2", "G1/G2" - never a written ending ("रमेश-ला").</summary>
    private static bool WrittenTogether(string sentence, List<Word> words, int left)
    {
        var between = sentence[words[left].End..words[left + 1].Start];
        return between.Trim() is "&" or "+"
               || (between is "-" or "/" && !Particles.Contains(words[left].Compared) && !Particles.Contains(words[left + 1].Compared));
    }

    /// <summary>The end of what was joined on the right: the words that only describe the next one, and that one.</summary>
    private static int JoinedAfter(List<Word> words, int at)
    {
        while (at + 1 < words.Count && Describes(words[at].Compared, words[at + 1].Compared))
        {
            at++;
        }

        return at;
    }

    /// <summary>The start of what was joined on the left: its word, the words that only describe it, and the name before a title.</summary>
    private static int JoinedBefore(List<Word> words, int at)
    {
        while (at > 0
               && (Describes(words[at - 1].Compared, words[at].Compared)
                   || (TitleRest(words[at].Compared) is not null && MayBeASurname(words[at - 1].Compared))))
        {
            at--;
        }

        return at;
    }

    private static bool Describes(string word, string next) =>
        LabelWords.Contains(word)
        || Honorifics.Contains(word)
        || SaysMore(word)
        || StartsAs(word, DescribingStarts)
        || EndsAs(word, OwnerEndings)
        || (SpokenNumberWords.AnyIn(word) && (SpokenPlanWords.NamePeople(next) || LabelWords.Contains(next)));

    private static bool IsRange(List<Word> words, int left, int at, int joined) =>
        words[at].Compared == RangeWord && joined > at
        && SpokenNumberWords.AnyIn(words[left].Compared) && SpokenNumberWords.AnyIn(words[joined].Compared);

    private static bool IsRangeBefore(List<Word> words, int at, int from) =>
        words[at].Compared == RangeWord && at > 0
        && SpokenNumberWords.AnyIn(words[BackOverParticles(words, at - 1) is var left and >= 0 ? left : at].Compared)
        && SpokenNumberWords.AnyIn(words[JoinedAfter(words, from)].Compared);

    /// <summary>"plot no 2": this "no" is the number sign, it refuses nothing.</summary>
    private static bool IsANumberSign(List<Word> words, int at, int from) =>
        words[at].Compared == "no" && at > 0 && LabelWords.Contains(words[at - 1].Compared) && SpokenNumberWords.AnyIn(words[from].Compared);

    private static bool Parted(string sentence, List<Word> words, int left, int right) =>
        ClauseBreaks().IsMatch(sentence[words[left].End..words[right].Start]);

    /// <summary>Does only a comma stand between this word and the next?</summary>
    private static bool Comma(string sentence, List<Word> words, int left) =>
        left + 1 < words.Count && sentence[words[left].End..words[left + 1].Start].Trim() == ",";

    private static bool SaysATime(List<Word> words, int at) =>
        at + 1 < words.Count && StartsAs(words[at].Compared, TimeNextStems) && StartsAs(words[at + 1].Compared, TimeStems);
}
