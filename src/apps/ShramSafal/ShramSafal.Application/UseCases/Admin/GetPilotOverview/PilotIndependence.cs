// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T6, D-213 and D-214)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// The class of one confirmed real-work record (plan v2 §3, Q1 + Q2). The order is the order a DAY takes its best class in:
/// a lower value is better (we know &gt; seems &gt; farmer-led &gt; step-by-step &gt; entered by our team &gt; not known);
/// <see cref="Practice"/> is left out of every level and a day shows it only when it has nothing else.
/// </summary>
public enum PilotIndependenceClass
{
    /// <summary>Strict: alone, with a trigger that is not our team, and evidence the team saw it or the farmer told us.</summary>
    WeKnow = 1,

    /// <summary>The same answers with evidence inferred or not given, or no relevant event at all (no help recorded is not proof).</summary>
    Seems = 2,

    /// <summary>A small tip, our team's reminder (trigger or assistance): farmer-led, never strict.</summary>
    FarmerLed = 3,

    /// <summary>Step-by-step guidance: assisted.</summary>
    StepByStep = 4,

    /// <summary>Our team completed the entry: proxy.</summary>
    EnteredByOurTeam = 5,

    /// <summary>"Don't know", unknown help, or relevant events that disagree. Never counted as on their own, never as a "no".</summary>
    NotKnown = 6,

    /// <summary>A sample-plot record or the one record a demo names: left out of everything.</summary>
    Practice = 7,
}

/// <summary>How a farmer-led record was led (the line it is shown on).</summary>
public enum PilotFarmerLedKind
{
    /// <summary>"with a small tip".</summary>
    SmallTip = 1,

    /// <summary>"after our reminder" (trigger <c>our_reminder</c> or assistance <c>team_reminded</c>).</summary>
    OurReminder = 2,
}

/// <summary>
/// One record's class, with the two lines kept apart: <see cref="AppReminder"/> (a relevant event says the app's own reminder
/// started it; compatible with independence) and <see cref="FamilyOrMukadam"/> (family or the mukadam started it; not our team).
/// <see cref="FarmerLed"/> is set only when <see cref="Class"/> is <see cref="PilotIndependenceClass.FarmerLed"/>.
/// </summary>
public sealed record PilotIndependenceVerdict(
    PilotIndependenceClass Class,
    PilotFarmerLedKind? FarmerLed,
    bool AppReminder,
    bool FamilyOrMukadam);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §3, frozen 11 Dec; Task T6). Who helped with ONE record, from the research
/// events that are relevant to it. Only help with that interaction takes a record out; mere contact never does (the founder's
/// example: a 10 AM interview visit does not touch a 7 PM entry made alone). The withdrawn rules ("no contact that day or the day
/// before", "any team help takes the day out") are not here. Pure functions; T7 adds the days up.
/// </summary>
public static class PilotIndependence
{
    /// <summary>An event with a time reaches a record whose time is LESS than this far away (60 minutes is already too far).</summary>
    public static readonly TimeSpan RelevantWithin = TimeSpan.FromMinutes(60);

    /// <summary>
    /// The events relevant to <paramref name="record"/> (§3, D-213), from <paramref name="events"/> as known at the counting
    /// instant (the caller passes only events entered before it). An event a later correction replaced no longer speaks; its
    /// correction does. Only an event ABOUT A USE, on the record's farm, can be relevant, and then only when:
    /// <list type="number">
    /// <item>it names this record (an event that names another record is never relevant to this one); or</item>
    /// <item>it names no record and gives the interaction's time, within <see cref="RelevantWithin"/> of the record's time (the
    /// phone time; the server receipt when the phone time is missing or doubtful); or</item>
    /// <item>it gives neither a record nor a time, and its work day is the record's work date (the closest its answer allows).</item>
    /// </list>
    /// An event that is not about a use (a sign-in call, an interview visit, a demo) is never relevant.
    /// </summary>
    public static IReadOnlyList<PilotResearchEvent> Relevant(PilotRecord record, IReadOnlyList<PilotResearchEvent> events)
    {
        ArgumentNullException.ThrowIfNull(record);
        ArgumentNullException.ThrowIfNull(events);

        var replaced = events.Where(e => e.ReplacesEventId is not null).Select(e => e.ReplacesEventId!.Value).ToHashSet();
        var recordTime = record.PhoneTimeSource == PilotPhoneTimeSource.Phone && record.PhoneTimeUtc is { } phone
            ? phone
            : record.ServerReceiptUtc;

        return events.Where(e =>
        {
            if (replaced.Contains(e.Id) || e.FarmId != record.FarmId || !e.AboutUse)
            {
                return false;
            }

            if (e.RecordId is { } named)
            {
                return named == record.RecordId;
            }

            if (e.InteractionAtUtc is { } at)
            {
                return (at - recordTime).Duration() < RelevantWithin;
            }

            return e.WorkDay == record.WorkDate;
        }).ToList();
    }

    /// <summary>
    /// The class of <paramref name="record"/> given the events relevant to it (from <see cref="Relevant"/>); first match wins
    /// (§3): practice; entered by our team; step-by-step; farmer-led; not known; we know; seems. Null when the record is neither
    /// practice nor confirmed real work: only a confirmed real-work record has a class.
    /// </summary>
    public static PilotIndependenceVerdict? Classify(PilotRecord record, IReadOnlyList<PilotResearchEvent> relevantEvents)
    {
        ArgumentNullException.ThrowIfNull(record);
        ArgumentNullException.ThrowIfNull(relevantEvents);

        if (record.Practice)
        {
            return new PilotIndependenceVerdict(PilotIndependenceClass.Practice, null, false, false);
        }

        if (!record.Saved || !record.Confirmed)
        {
            return null;
        }

        var uses = relevantEvents.Where(e => e.AboutUse).ToList();
        var appReminder = uses.Any(e => e.Trigger == PilotTrigger.AppReminder);
        var familyOrMukadam = uses.Any(e => e.Trigger == PilotTrigger.FamilyOrMukadam);
        PilotIndependenceVerdict Verdict(PilotIndependenceClass cls, PilotFarmerLedKind? led = null) =>
            new(cls, led, appReminder, familyOrMukadam);

        if (uses.Count == 0)
        {
            return Verdict(PilotIndependenceClass.Seems);
        }

        if (uses.Any(e => e.Assistance == PilotAssistance.TeamCompleted))
        {
            return Verdict(PilotIndependenceClass.EnteredByOurTeam);
        }

        if (uses.Any(e => e.Assistance == PilotAssistance.StepByStep))
        {
            return Verdict(PilotIndependenceClass.StepByStep);
        }

        if (uses.Any(e => e.Assistance == PilotAssistance.SmallTip))
        {
            return Verdict(PilotIndependenceClass.FarmerLed, PilotFarmerLedKind.SmallTip);
        }

        if (uses.Any(e => e.Assistance == PilotAssistance.TeamReminded || e.Trigger == PilotTrigger.OurReminder))
        {
            return Verdict(PilotIndependenceClass.FarmerLed, PilotFarmerLedKind.OurReminder);
        }

        // Every event left says "alone" (or "unknown"). "Don't know", unknown help, or two of them naming different triggers:
        // nobody can say who started it, so it is not known (P4: never a "yes", never a "no").
        if (uses.Any(e => e.Assistance != PilotAssistance.Alone || e.Trigger is null or PilotTrigger.DontKnow)
            || uses.Select(e => e.Trigger).Distinct().Count() > 1)
        {
            return Verdict(PilotIndependenceClass.NotKnown);
        }

        return uses.Any(e => e.Evidence is PilotEvidence.Observed or PilotEvidence.FarmerReport)
            ? Verdict(PilotIndependenceClass.WeKnow)
            : Verdict(PilotIndependenceClass.Seems);
    }
}
