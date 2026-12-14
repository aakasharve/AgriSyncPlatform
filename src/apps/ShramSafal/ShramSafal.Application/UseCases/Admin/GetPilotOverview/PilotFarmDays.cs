// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T11)
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>One square of the 14-day strip: an India day, its pilot day, and the kind of day it was (<see cref="PilotFarmDays"/>).</summary>
public sealed record PilotDayCell(DateOnly Day, int PilotDay, string Kind);

/// <summary>
/// The farm's days since it joined the pilot (§3). <see cref="Lines"/> count pilot days by PHONE day (behaviour), each of
/// <see cref="PilotDays"/>; practice records are counted one by one. <see cref="Strip"/> places records by WORK date (the four
/// times, §3: the 14-day strip is farm history). With <see cref="NotMeasuredReason"/> set every line says why and the strip is
/// empty: never a day drawn from nothing.
/// </summary>
public sealed record PilotDaysDto(
    int PilotDays, string? NotMeasuredReason, IReadOnlyList<PilotLine> Lines, IReadOnlyList<PilotDayCell> Strip);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §3, T11). The farm page's day kinds and 14-day strip, pure. Every record
/// is classed by <see cref="PilotIndependence"/> over the events relevant to it (T6); a day takes the BEST class of its confirmed
/// real records (we know &gt; seems &gt; farmer-led &gt; step-by-step &gt; entered by our team &gt; not known); a day with no confirmed
/// real record is "saved, not confirmed" when it has a real saved record, else "no farm work" when its only entries say so, else
/// "only practice" when practice is all it has, else "no entry". A real record on a demo day keeps the day real (correction 2).
/// </summary>
public static class PilotFarmDays
{
    public const string WeKnow = "weKnow";
    public const string Seems = "seems";
    public const string FarmerLed = "farmerLed";
    public const string StepByStep = "stepByStep";
    public const string EnteredByOurTeam = "enteredByOurTeam";
    public const string NotKnown = "notKnown";
    public const string OnlyPractice = "onlyPractice";
    public const string SavedNotConfirmed = "savedNotConfirmed";
    public const string NoFarmWork = "noFarmWork";
    public const string NoEntry = "noEntry";

    /// <summary>A strip square for a pilot day that has not come yet.</summary>
    public const string NotYet = "notYet";

    /// <summary>Small tip, our reminder, step-by-step and entered by our team: the picture's "Days with our help".</summary>
    public const string WithOurHelp = "withOurHelp";

    /// <summary>§3 "Farmer-led (tile 3 line, farm page): we know + seems + farmer-led".</summary>
    public const string FarmerLedTotal = "farmerLedTotal";

    public const string SmallTip = "smallTip";
    public const string OurReminder = "ourReminder";
    public const string PracticeRecords = "practiceRecords";
    public const string PhoneTimeMissingOrDoubtful = "phoneTimeMissingOrDoubtful";

    public const int StripDays = PilotOverview.RecentDays;

    /// <summary>The kinds of a day, best first; every pilot day is exactly one of them.</summary>
    public static readonly IReadOnlyList<string> DayKinds =
        [WeKnow, Seems, FarmerLed, StepByStep, EnteredByOurTeam, NotKnown, SavedNotConfirmed, NoFarmWork, OnlyPractice, NoEntry];

    /// <summary>The lines in order: the day kinds, then the sums and the per-record counts.</summary>
    public static readonly IReadOnlyList<string> LineKeys =
        [.. DayKinds, SmallTip, OurReminder, WithOurHelp, FarmerLedTotal, PracticeRecords, PhoneTimeMissingOrDoubtful];

    /// <summary>Pilot day 1 is the start day; the India day of <paramref name="countedAtUtc"/> is the last pilot day so far.</summary>
    public static int PilotDay(PilotFarm farm, DateTime countedAtUtc) =>
        Math.Max(0, GetCompanyMisHandler.IstDay(countedAtUtc).DayNumber - farm.StartDay.DayNumber + 1);

    public static PilotDaysDto ForFarm(
        PilotFarm farm,
        PilotWorkRows? work,
        IReadOnlyList<PilotResearchEvent>? events,
        IReadOnlySet<Guid> excludedUserIds,
        DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(farm);
        ArgumentNullException.ThrowIfNull(excludedUserIds);

        var pilotDays = PilotDay(farm, countedAtUtc);
        var reason = work is null ? PilotOverview.WorkRowsNotReadable
            : work.FarmsNotReadable > 0 ? PilotOverview.FarmsNotReadable
            : events is null ? PilotOverview.ResearchEventsNotReadable
            : null;
        if (reason is not null)
        {
            return new PilotDaysDto(pilotDays, reason, LineKeys.Select(k => PilotLine.NotMeasured(k, reason)).ToList(), []);
        }

        var today = GetCompanyMisHandler.IstDay(countedAtUtc);
        var known = events!.Where(e => e.FarmId == farm.FarmId && e.EnteredAtUtc < countedAtUtc).ToList();
        var records = PilotWorkLevels.Records(
                work!.Logs.Where(l => l.FarmId == farm.FarmId).ToList(), [farm], excludedUserIds, known, countedAtUtc)
            .Select(r => (Record: r, Verdict: PilotIndependence.Classify(r, PilotIndependence.Relevant(r, known))))
            .ToList();

        bool IsPilotDay(DateOnly day) => day >= farm.StartDay && day <= today;
        var byPhoneDay = records.Where(x => IsPilotDay(x.Record.PhoneDay)).ToList();
        var dayKinds = byPhoneDay.GroupBy(x => x.Record.PhoneDay).ToDictionary(g => g.Key, g => KindOf(g.ToList()));

        int Days(string kind) => kind == NoEntry
            ? pilotDays - dayKinds.Count + dayKinds.Values.Count(k => k == NoEntry)
            : dayKinds.Values.Count(k => k == kind);
        int LedDays(PilotFarmerLedKind led) => byPhoneDay
            .GroupBy(x => x.Record.PhoneDay)
            .Count(g => dayKinds[g.Key] == FarmerLed
                        && g.Any(x => x.Verdict is { Class: PilotIndependenceClass.FarmerLed } v && v.FarmerLed == led));

        var lines = DayKinds.Select(k => PilotLine.Counted(k, Days(k), pilotDays)).ToList();
        lines.Add(PilotLine.Counted(SmallTip, LedDays(PilotFarmerLedKind.SmallTip), pilotDays));
        lines.Add(PilotLine.Counted(OurReminder, LedDays(PilotFarmerLedKind.OurReminder), pilotDays));
        lines.Add(PilotLine.Counted(WithOurHelp, Days(FarmerLed) + Days(StepByStep) + Days(EnteredByOurTeam), pilotDays));
        lines.Add(PilotLine.Counted(FarmerLedTotal, Days(WeKnow) + Days(Seems) + Days(FarmerLed), pilotDays));
        lines.Add(PilotLine.Counted(PracticeRecords, byPhoneDay.Count(x => x.Record.Practice)));
        lines.Add(PilotLine.Counted(
            PhoneTimeMissingOrDoubtful,
            byPhoneDay.Count(x => !x.Record.Practice && x.Record.PhoneTimeSource != PilotPhoneTimeSource.Phone)));

        // The strip: pilot days 1 to 14, then the latest 14 days; records placed by the day the work was done.
        var first = pilotDays <= StripDays ? farm.StartDay : today.AddDays(1 - StripDays);
        var byWorkDate = records.GroupBy(x => x.Record.WorkDate).ToDictionary(g => g.Key, g => KindOf(g.ToList()));
        var strip = Enumerable.Range(0, StripDays)
            .Select(i => first.AddDays(i))
            .Select(day => new PilotDayCell(
                day,
                day.DayNumber - farm.StartDay.DayNumber + 1,
                day > today ? NotYet : byWorkDate.GetValueOrDefault(day, NoEntry)))
            .ToList();

        return new PilotDaysDto(pilotDays, null, lines, strip);
    }

    private static string KindOf(IReadOnlyList<(PilotRecord Record, PilotIndependenceVerdict? Verdict)> day)
    {
        var classes = day
            .Where(x => x.Verdict is { } v && v.Class != PilotIndependenceClass.Practice)
            .Select(x => x.Verdict!.Class)
            .ToList();
        if (classes.Count > 0)
        {
            return classes.Min() switch
            {
                PilotIndependenceClass.WeKnow => WeKnow,
                PilotIndependenceClass.Seems => Seems,
                PilotIndependenceClass.FarmerLed => FarmerLed,
                PilotIndependenceClass.StepByStep => StepByStep,
                PilotIndependenceClass.EnteredByOurTeam => EnteredByOurTeam,
                _ => NotKnown,
            };
        }

        if (day.Any(x => x.Record.Saved))
        {
            return SavedNotConfirmed;
        }

        if (day.Any(x => x.Record.NoFarmWork))
        {
            return NoFarmWork;
        }

        return day.Any(x => x.Record.Practice) ? OnlyPractice : NoEntry;
    }
}
