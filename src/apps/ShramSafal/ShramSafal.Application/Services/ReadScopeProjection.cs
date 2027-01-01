using System.Text.Json;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;

namespace ShramSafal.Application.Services;

/// <summary>
/// lane MU-3 fix 1 (F4, F5, F7) — ONE projection of what a reader may receive, used by the sync pull AND by
/// every answer that hands a record, money or a job card back (move, revise, verify, add a task, the job-card
/// commands and reads), so a command never returns what the pull would withhold.
///
/// <para><b>Money and wages (founder D-22 / D-26; the orchestrator's line, fix 1 F4).</b></para>
/// <list type="bullet">
/// <item><b>MONEY — needs see money:</b> crew totals and the farm's books: a crew's stated total
/// (<c>totalCost</c>), the amounts a record states (<see cref="LogContentDocument.MoneyKeys"/>), the "₹"
/// parts of a task line, cost entries, corrections, the day ledger, summaries, exports.</item>
/// <item><b>A WAGE — needs see wages (which needs see money):</b> a named worker's own pay: a crew's
/// per-person wage (<c>wagePerPerson</c>), a job card's rates and payout, a worker's earnings, the wage
/// book's per-person rows.</item>
/// </list>
/// <para>A person's OWN record (and his own job card) always comes back whole: it is his own statement.
/// No scope at all reads nothing — every amount is withheld (fail closed).</para>
/// </summary>
public static class ReadScopeProjection
{
    /// <summary>
    /// The record as <paramref name="readerUserId"/> may receive it.
    /// <para><b>Words on a record that mentions money (F3, founder D-66 = option 1).</b> A reader who did not make
    /// the record and does not see the farm's money, on a record that mentions money
    /// (<see cref="MoneyMention.InRecord"/>), gets none of its words: the content's word fields
    /// (<see cref="LogContentDocument.WordKeys"/>: the whole transcript, each item's spoken phrase and Sathi's
    /// restatement, notes, descriptions), and any task note, deviation note, crew note or crew task, or
    /// confirmation reason that itself names money — each withheld WHOLE, never cut. The work itself stays, and
    /// <see cref="DailyLogDto.WordsWithheldForMoney"/> says why the words are missing. His own records, records
    /// without money and a reader who sees money are untouched.</para>
    /// <para><b>Places (register G66).</b> A seat on chosen plots - its maker too - receives the content's place marks and plot ids
    /// only as far as its own plots go (<see cref="PlaceMarkProjection"/>). <paramref name="plotNames"/>: the farm's plots by id, to
    /// tell which place name is one it receives; without them every plot name is withheld.</para>
    /// </summary>
    public static DailyLogDto Record(
        DailyLogDto dto, FarmReadScope? scope, Guid readerUserId, IReadOnlyDictionary<Guid, string>? plotNames = null)
    {
        ArgumentNullException.ThrowIfNull(dto);
        var isMaker = readerUserId != Guid.Empty && dto.OperatorUserId == readerUserId;
        // spec: plr-d10 register S5 (D-206; review M2) - the rate-list confirmations, judged on the reader's scope as given, maker included.
        var projected = RateConfirmations(AmountsAndWords(dto, scope, isMaker, readerUserId), scope);
        if (scope?.PlotIds is not { } his || projected.Content is not { } content)
        {
            return projected;
        }

        // Judged against the record's STORED plots (dto), after amounts and words were decided on the record as stored.
        var stored = content.Document.GetRawText();
        var placed = PlaceMarkProjection.Document(stored, new PlaceMarkProjection.Seat(dto.PlotIds, his, isMaker, plotNames));
        if (ReferenceEquals(placed, stored))
        {
            return projected;
        }

        using var document = JsonDocument.Parse(placed);
        return projected with { Content = content with { Document = document.RootElement.Clone() } };
    }

    private static DailyLogDto AmountsAndWords(DailyLogDto dto, FarmReadScope? scope, bool isMaker, Guid readerUserId)
    {
        if (isMaker)
        {
            return dto;
        }

        // spec: plr-d10 pilot lane PERM (founder 27 Nov follow-ups 1 and 2) — a record made while the farm's money was private keeps its MONEY for the
        // registrant (and its maker, above): every other reader gets it exactly as a seat without "पैसे पाहणे" does (no amount, no money words, the
        // withheld flags), and is not even told it is stamped. One rule here, so every door that serves a record honours it.
        if (dto.MoneyAudience is not null && scope?.IsRecordHolder != true)
        {
            dto = dto with { MoneyAudience = null };
            if (scope is not null)
            {
                scope = RecordMoneyAccess.WithoutMoney(scope);
            }
        }

        // spec: plr-d10 lane MU-4 (§11.6) — a record that spans plots reaches a chosen-plots seat with its plot list
        // narrowed to HIS plots, and without the money it states: its amounts are the whole record's, across plots that are
        // not his (my call, the D-69 projection — the same as a record whose own money is kept from him).
        if (scope?.PlotIds is { } his && !CoversRecord(scope, dto.PlotIds))
        {
            var kept = dto.PlotIds.Where(his.Contains).ToList();
            dto = dto with
            {
                PlotIds = kept,
                PlotId = dto.PlotId is { } single && his.Contains(single) ? single : null,
                CropCycleId = dto.PlotId is { } one && his.Contains(one) ? dto.CropCycleId : null,
                // spec: D-205 (register S4 slice 2) — and only HIS plots' own context.
                PlotEntries = dto.PlotEntries?.Where(entry => his.Contains(entry.PlotId)).ToList(),
            };
            scope = RecordMoneyAccess.WithoutMoney(scope);
        }

        var seesMoney = scope?.SeeMoney == true;
        // spec: plr-d10 lane MU-1 (founder D-70 option 2, F124) — a wage on a record is a DAY wage (hajeri has no plot to split
        // by): a seat on chosen plots that holds see wages still gets NONE of it - not the wage per person, not the crew's
        // total (the wage times the crew) and not the words (a spoken wage). He keeps the rest of the money of his plots and
        // every job card's pay (see JobCard, which keeps following see wages).
        var seesWages = scope?.SeeDayWages == true;
        var dayWagesRuledOut = scope is { SeeWages: true, SeeDayWages: false };
        if (seesMoney && seesWages)
        {
            return dto;
        }

        // Asked of the record as stored, BEFORE any amount below is taken out of it.
        var wordsWithheld = MoneyMention.WithholdsWords(dto, scope, readerUserId);
        var content = dto.Content;
        if (wordsWithheld && content is not null)
        {
            content = WithoutWords(content);
        }

        // D-67 (fix 2, N4) — free text that names money is a seat-without-see-WAGES matter: a named worker's pay can be
        // in his words even where the farm's money is seen. Money VALUES still follow see money.
        return dto with
        {
            Tasks = dto.Tasks.Select(t => t with
            {
                Notes = TaskNotes(t.Notes, seesMoney),
                DeviationNote = Unless(t.DeviationNote),
            }).ToList(),
            Labour = dto.Labour?
                .Select(l => l with
                {
                    WagePerPerson = seesWages ? l.WagePerPerson : null,
                    // register S6 (audit 29 Nov D7) - a rate is a wage of the same kind as the per-person wage (a rate per acre is what a person is
                    // paid for an acre): it follows see wages, and its basis goes with it so no half of the statement is left lying about.
                    Rate = seesWages ? l.Rate : null,
                    RateBasis = seesWages ? l.RateBasis : null,
                    TotalCost = seesMoney && !dayWagesRuledOut ? l.TotalCost : null,
                    // F10 — a stated amount withheld by rule says so; one never stated stays "not stated".
                    WageWithheld = !seesWages && (l.WagePerPerson is not null || l.Rate is not null) ? true : l.WageWithheld,
                    TotalCostWithheld = (!seesMoney || dayWagesRuledOut) && l.TotalCost is not null ? true : l.TotalCostWithheld,
                    Notes = Unless(l.Notes),
                    Task = Unless(l.Task),
                    // register S6 (audit 29 Nov D6; fix round 1) - his phrase for the row. It goes WHOLE, never cut, for a reader who may not
                    // see wages when ANY of: the phrase itself names money (the regex: a rupee mark, "रुपये", "Rs"); this ROW states money
                    // (a rate, a wage or a total - the amount can sit in his words as number words with no money marker, "प्रति वेल पाच",
                    // which no regex can tell from a count); or the record's words are withheld for money (wordsWithheld, which also covers
                    // another row or the content stating money). The speaker (his own record) and the primary owner (sees money AND wages) never
                    // reach this line - they are returned whole above.
                    SourceText = SourceTextWithheld(l, seesMoney, seesWages, wordsWithheld) ? null : l.SourceText,
                })
                .ToList(),
            VerificationEvents = dto.VerificationEvents.Select(v => v with { Reason = Unless(v.Reason) }).ToList(),
            Content = seesMoney || content is null ? content : WithoutMoney(content),
            WordsWithheldForMoney = wordsWithheld ? true : dto.WordsWithheldForMoney,
        };

        // A free-text field that itself names money goes WHOLE; anything else stays exactly as written.
        static string? Unless(string? text) => MoneyMention.InText(text) ? null : text;

        // register S6 fix round 1 - his phrase for a labour row is withheld whole from a reader who may not see this row's money.
        static bool SourceTextWithheld(LabourEngagementDto row, bool seesMoney, bool seesWages, bool wordsWithheld)
        {
            if (string.IsNullOrEmpty(row.SourceText))
            {
                return false;
            }

            var rowStatesMoney = row.WagePerPerson is not null || row.Rate is not null || row.TotalCost is not null
                                 || row.WageWithheld == true || row.TotalCostWithheld == true;
            return wordsWithheld
                   || (rowStatesMoney && (!seesWages || !seesMoney))
                   || MoneyMention.InText(row.SourceText);
        }

        // A task line's own amount labels (the app's "Cost: ₹…", "Rent: ₹…", "Fuel: ₹…") are VALUES: taken off only for
        // a seat without see money. Any other part is HIS words: if it names money, the whole note goes — never cut.
        static string? TaskNotes(string? notes, bool seesMoney)
        {
            if (notes is null)
            {
                return null;
            }

            var hisWordsNameMoney = notes.Split(" • ")
                .Any(part => !IsAmountLabel(part.Trim()) && MoneyMention.InText(part));
            return hisWordsNameMoney ? null : seesMoney ? notes : LogTaskProjection.NotesWithoutMoney(notes);
        }

        static bool IsAmountLabel(string part) =>
            part.StartsWith("Cost: ₹", StringComparison.Ordinal)
            || part.StartsWith("Rent: ₹", StringComparison.Ordinal)
            || part.StartsWith("Fuel: ₹", StringComparison.Ordinal);
    }

    /// <summary>
    /// lane MU-4 (§11.6) — do this seat's plots cover the record's plots? Every record for a seat that covers all plots; a record on
    /// no plot for any seat. A record that also stands on plots outside a chosen-plots seat reaches it narrowed and without its
    /// money (above). The ONE rule: the rate-list confirmation asks it too (RateConfirmRevision.MayChangeMarksAsync).
    /// </summary>
    public static bool CoversRecord(FarmReadScope? scope, IEnumerable<Guid> recordPlotIds)
    {
        ArgumentNullException.ThrowIfNull(recordPlotIds);
        return scope?.PlotIds is not { } his || recordPlotIds.All(his.Contains);
    }

    /// <summary>
    /// spec: plr-d10 register S5 (D-206; review M2) — does this reader receive a record's <c>rateConfirmed</c> marks? A mark names
    /// a Work rate's amount and version (a wage for labour): only a seat that reads Work rates (<see cref="FarmRateGate.MayReadRate"/>)
    /// and whose day wages are not ruled out (<see cref="FarmReadScope.DayWagesRuledOut"/>). The record's maker is asked the same:
    /// the mark is the reviewer's statement, never his. No scope reads nothing.
    /// </summary>
    public static bool SeesRateMarks(FarmReadScope? scope) =>
        scope is not null && FarmRateGate.MayReadRate(scope, Domain.Finance.FarmRateKind.Work) && !scope.DayWagesRuledOut;

    /// <summary>
    /// spec: plr-d10 register S5 (review M2) — does this reader receive a LABOUR confirm's amount (the line whose mark says
    /// <c>forBucket: "labour"</c>)? It is a crew's day wage total, so the crew-total rule above (<c>TotalCost</c>): see money, and
    /// day wages not ruled out (founder D-70). The record's maker is asked the same: the amount is the reviewer's, never his.
    /// </summary>
    public static bool SeesConfirmedLabourAmounts(FarmReadScope? scope) =>
        scope is { SeeMoney: true, DayWagesRuledOut: false };

    /// <summary>The record's content without the confirmation parts this scope may not receive (<see cref="SeesRateMarks"/>,
    /// <see cref="SeesConfirmedLabourAmounts"/>). The same instance when nothing goes.</summary>
    public static DailyLogDto RateConfirmations(DailyLogDto dto, FarmReadScope? scope)
    {
        ArgumentNullException.ThrowIfNull(dto);
        if (dto.Content is not { } content)
        {
            return dto;
        }

        var raw = content.Document.GetRawText();
        var kept = RateConfirmRevision.WithoutHiddenConfirmParts(raw, !SeesRateMarks(scope), !SeesConfirmedLabourAmounts(scope));
        if (ReferenceEquals(kept, raw))
        {
            return dto;
        }

        using var document = JsonDocument.Parse(kept);
        return dto with { Content = content with { Document = document.RootElement.Clone() } };
    }

    /// <summary>
    /// spec: D-205 (register S4 slice 2; CTO ruling 5 Dec) — what a schedule says about each plot of a shared record (day 0, the day
    /// count, the stage, the verdicts) reaches only a reader of that plot's schedules: a seat that sees the farm's overview. A seat on
    /// chosen plots gets nothing of any other plot, not even on a record he made himself. What he may read stays as it was judged: a
    /// schedule switched or left since takes nothing away. Without the overview: which plot, season and crop stay, the rest goes.
    /// </summary>
    public static DailyLogDto PlotSchedules(DailyLogDto dto, FarmReadScope? scope)
    {
        ArgumentNullException.ThrowIfNull(dto);
        if (dto.PlotEntries is not { Count: > 0 } entries)
        {
            return dto;
        }

        IEnumerable<DailyLogPlotEntryDto> his = scope is null ? entries : entries.Where(entry => scope.CoversPlot(entry.PlotId));
        return dto with
        {
            // spec: r18-build-plan-2026-12-31 (F6) - a seat without शेड्यूल बघणे gets no schedule day either (FarmReadScope.SeesSchedule).
            PlotEntries = (scope?.SeesSchedule == true ? his : his.Select(WithoutSchedule)).ToList(),
        };

        static DailyLogPlotEntryDto WithoutSchedule(DailyLogPlotEntryDto entry) => entry with
        {
            DayZeroDate = null,
            DayZeroSource = null,
            ScheduleTemplateId = null,
            DayOfSeason = null,
            StageName = null,
            ScheduleChecks = null,
        };
    }

    /// <summary>
    /// <see cref="Record"/> for a command answer: the reader's scope is read only when the record is not his own (his
    /// own record always comes back whole, so its maker is never asked for a standing).
    /// </summary>
    public static async Task<DailyLogDto> RecordForAsync(
        Ports.IShramSafalRepository repository, DailyLogDto dto, Guid readerUserId, DateTime atUtc, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(dto);
        if (readerUserId != Guid.Empty && dto.OperatorUserId == readerUserId)
        {
            // spec: plr-d10 register S5 (review M2) - except the rate-list confirmations, which are never his own statement.
            return dto.Content is null || !RateConfirmRevision.HoldsMarks(dto.Content.Document.GetRawText())
                ? dto
                : RateConfirmations(dto, await FarmReadGate.ScopeAsync(repository, dto.FarmId, readerUserId, atUtc, ct));
        }

        // lane PRV fix pass 2 (D-69) — a record whose own money is kept from him: as for a seat without see money. Fix pass
        // 3 (item 8): asked of the record as stored (a command answer's DTO carries neither its crews nor its document).
        var scope = await FarmReadGate.ScopeAsync(repository, dto.FarmId, readerUserId, atUtc, ct);
        var visibility = await RecordVisibility.ForFarmAsync(repository, dto.FarmId, readerUserId, atUtc, ct);
        scope = RecordMoneyAccess.ScopeFor(dto, scope, visibility);
        if (scope is { SeeMoney: true } && visibility.HiddenCostIds.Count > 0
            && await repository.GetDailyLogByIdAsync(dto.Id, ct) is { } stored)
        {
            scope = await RecordMoneyAccess.ScopeForStoredAsync(repository, stored, scope, readerUserId, atUtc, ct);
        }

        return Record(dto, scope, readerUserId);
    }

    /// <summary>
    /// A job card as the reader may receive it: its rates and payout are a worker's pay (a wage). Fix 2 (N3): the id of
    /// the payout's money entry goes with the pay — that entry (with its amount) reaches every see-money seat, so the
    /// id would join a named worker to what he was paid. A line's own words that name money go whole too (N4). The
    /// SAME instance comes back when nothing is withheld (callers compare by reference).
    /// </summary>
    public static JobCardDto JobCard(JobCardDto dto, FarmReadScope? scope, Guid readerUserId)
    {
        ArgumentNullException.ThrowIfNull(dto);
        if (scope?.SeeWages == true || (readerUserId != Guid.Empty && dto.AssignedWorkerUserId == readerUserId))
        {
            return dto;
        }

        return dto with
        {
            EstimatedTotalAmount = null,
            PayoutCostEntryId = null,
            LineItems = dto.LineItems
                .Select(i => i with { RatePerHourAmount = null, Notes = MoneyMention.InText(i.Notes) ? null : i.Notes })
                .ToList(),
            CancellationReason = MoneyMention.InText(dto.CancellationReason) ? null : dto.CancellationReason,
        };
    }

    /// <summary>Money rows (cost entries, corrections) only for a reader who sees money; otherwise none.</summary>
    public static IReadOnlyList<T> Money<T>(IReadOnlyList<T> rows, FarmReadScope? scope) =>
        scope?.SeeMoney == true ? rows : [];

    /// <summary>The content document without his words (F3): every value stays.</summary>
    public static LogContentDto WithoutWords(LogContentDto content)
    {
        ArgumentNullException.ThrowIfNull(content);
        using var stripped = JsonDocument.Parse(LogContentDocument.StripWords(content.Document.GetRawText()));
        return content with { Document = stripped.RootElement.Clone() };
    }

    /// <summary>The content document without the amounts it states.</summary>
    public static LogContentDto WithoutMoney(LogContentDto content)
    {
        ArgumentNullException.ThrowIfNull(content);
        using var stripped = JsonDocument.Parse(LogContentDocument.StripMoney(content.Document.GetRawText()));
        return content with { Document = stripped.RootElement.Clone(), AmountsWithheld = true };
    }
}
