// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c, lane C)
// The experiment aggregate of शेतीतील प्रयोग: version 1 is locked at confirm (a replayed confirm makes no second version; a different one is a
// conflict), later changes are new versions on a fresh base, a close is idempotent on its own id, an observation keeps its author and his words, a
// reading is its own row (one per observation), and a work-log observation is never reviewed at record. Every refusal is asserted by its CODE.
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Experiments;

public sealed class ExperimentDomainTests
{
    private static readonly FarmId Farm = new(Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
    private static readonly Guid Plot = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    private static readonly UserId Owner = new(Guid.Parse("11111111-1111-4111-8111-111111111111"));
    private static readonly UserId Mukadam = new(Guid.Parse("22222222-2222-4222-8222-222222222222"));
    private static readonly DateTime T0 = new(2026, 12, 1, 2, 30, 0, DateTimeKind.Utc);
    private static readonly AiStamp Stamp = new("fis-draft.v1", new string('a', 64), "gemini-3.5-flash-lite");
    private const string Idea = "मला असं वाटतं की सोयाबीन आंबवून द्राक्षाला दिलं, तर मण्यांचं वजन वाढेल.";

    private static ExperimentProtocol Protocol(string title = "आंबवलेल्या सोयाबीनचा परिणाम") =>
        ExperimentProtocol.Create($$"""{"protocolSchema":1,"title":"{{title}}"}""").Value!;

    private static Experiment NewExperiment(Guid? id = null)
    {
        var created = Experiment.Create(id ?? Guid.NewGuid(), Farm, Plot, null, Idea, IdeaMode.Voice, StartKind.Now, Owner, T0);
        created.IsSuccess.Should().BeTrue();
        return created.Value!;
    }

    private static Experiment Running()
    {
        var e = NewExperiment();
        e.Confirm(Guid.NewGuid(), Protocol(), new DateOnly(2026, 12, 1), remindersOn: true, Stamp, Owner, T0.AddMinutes(5)).IsSuccess.Should().BeTrue();
        return e;
    }

    private static ExperimentObservation Observe(Experiment e, UserId by, string said = "दोन्ही भागांतून शंभर-शंभर मणी तोलले.") =>
        ExperimentObservation.Record(
            Guid.NewGuid(), e, planItemId: "p1", dayNumber: 0, said, SaidMode.Voice, Outcome.Base, followUpJson: null, by,
            recordedAtUtc: T0.AddHours(1), serverAtUtc: T0.AddHours(1).AddSeconds(3), ExperimentObservationSource.Farmer, dailyLogId: null,
            reviewedAtRecord: true).Value!;

    [Fact]
    public void Create_keeps_the_idea_words_verbatim_and_starts_as_an_idea()
    {
        var e = NewExperiment();

        e.IdeaText.Should().Be(Idea);
        e.Status.Should().Be(ExperimentStatus.Idea);
        e.CurrentVersionNo.Should().Be(0);
        e.CreatedBy.Should().Be(Owner);
        e.Versions.Should().BeEmpty();
    }

    [Fact]
    public void Create_refuses_an_empty_idea_and_one_over_2000_characters()
    {
        Experiment.Create(Guid.NewGuid(), Farm, Plot, null, "  ", IdeaMode.Typed, StartKind.Now, Owner, T0).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentInvalid("x").Code);
        Experiment.Create(Guid.NewGuid(), Farm, Plot, null, new string('क', 2001), IdeaMode.Typed, StartKind.Now, Owner, T0).IsFailure
            .Should().BeTrue();
    }

    [Fact]
    public void Confirm_locks_version_1_and_second_confirm_with_other_id_is_conflict()
    {
        var e = NewExperiment();
        var v1 = Guid.NewGuid();

        var first = e.Confirm(v1, Protocol(), new DateOnly(2026, 12, 1), true, Stamp, Owner, T0.AddMinutes(5));

        first.IsSuccess.Should().BeTrue();
        first.Value!.Id.Should().Be(v1);
        first.Value.VersionNo.Should().Be(1);
        first.Value.Kind.Should().Be(ExperimentVersionKind.Confirm);
        first.Value.CreatedBy.Should().Be(Owner);
        e.Status.Should().Be(ExperimentStatus.Running);
        e.CurrentVersionNo.Should().Be(1);
        e.StartDate.Should().Be(new DateOnly(2026, 12, 1));

        var other = e.Confirm(Guid.NewGuid(), Protocol("दुसरं"), new DateOnly(2026, 12, 2), false, Stamp, Owner, T0.AddMinutes(6));

        other.IsFailure.Should().BeTrue();
        other.Error.Code.Should().Be(ShramSafalErrors.ExperimentConflict.Code);
        e.Versions.Should().ContainSingle();
        e.StartDate.Should().Be(new DateOnly(2026, 12, 1));
    }

    [Fact]
    public void Confirm_same_version_id_again_is_success_no_new_version()
    {
        var e = NewExperiment();
        var v1 = Guid.NewGuid();
        var first = e.Confirm(v1, Protocol(), new DateOnly(2026, 12, 1), true, Stamp, Owner, T0.AddMinutes(5)).Value!;

        var replay = e.Confirm(v1, Protocol(), new DateOnly(2026, 12, 1), true, Stamp, Owner, T0.AddMinutes(9));

        replay.IsSuccess.Should().BeTrue();
        replay.Value.Should().BeSameAs(first);
        e.Versions.Should().ContainSingle();
        e.CurrentVersionNo.Should().Be(1);
    }

    [Fact]
    public void NewVersion_on_stale_base_is_refused()
    {
        var e = Running();

        var v2 = e.NewVersion(Guid.NewGuid(), baseVersionNo: 1, ExperimentVersionKind.PlanChange, Protocol("v2"), changeNote: "दिवस १४ ऐवजी १५", saidText: null,
            stamp: null, Owner, T0.AddDays(1));
        v2.IsSuccess.Should().BeTrue();
        v2.Value!.VersionNo.Should().Be(2);
        v2.Value.ChangeNote.Should().Be("दिवस १४ ऐवजी १५");

        var stale = e.NewVersion(Guid.NewGuid(), baseVersionNo: 1, ExperimentVersionKind.PlanChange, Protocol("v2b"), null, null, null, Owner, T0.AddDays(1));
        stale.Error.Code.Should().Be(ShramSafalErrors.ExperimentVersionStale.Code);

        var replay = e.NewVersion(v2.Value.Id, baseVersionNo: 1, ExperimentVersionKind.PlanChange, Protocol("v2"), null, null, null, Owner, T0.AddDays(2));
        replay.IsSuccess.Should().BeTrue();
        replay.Value.Should().BeSameAs(v2.Value);

        var v3 = e.NewVersion(Guid.NewGuid(), baseVersionNo: 2, ExperimentVersionKind.Objective, Protocol("v3"), null, "मण्यांचा गोडवा पण वाढतो का?", null, Owner, T0.AddDays(3));
        v3.Value!.VersionNo.Should().Be(3);
        e.Versions.Select(v => v.VersionNo).Should().Equal(1, 2, 3);
        e.Versions[0].ProtocolJson.Should().Contain("आंबवलेल्या सोयाबीनचा परिणाम", "version 1 is never changed by a later version");
    }

    [Fact]
    public void NewVersion_before_confirm_is_refused()
    {
        var e = NewExperiment();

        e.NewVersion(Guid.NewGuid(), 0, ExperimentVersionKind.PlanChange, Protocol(), null, null, null, Owner, T0).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentNotRunning.Code);
    }

    [Fact]
    public void Close_same_closeId_is_noop_other_closeId_is_NotRunning_and_observation_on_closed_is_refused()
    {
        var e = Running();
        var closeId = Guid.NewGuid();

        e.Close(closeId, CloseKind.Done, "मणी थोडे जड झाले.", InputMode.Voice, Outcome.Up, Owner, T0.AddDays(30)).IsSuccess.Should().BeTrue();
        e.Status.Should().Be(ExperimentStatus.Done);
        e.Conclusion.Should().Be("मणी थोडे जड झाले.");
        e.ClosedBy.Should().Be(Owner);

        e.Close(closeId, CloseKind.Done, "मणी थोडे जड झाले.", InputMode.Voice, Outcome.Up, Owner, T0.AddDays(31)).IsSuccess.Should().BeTrue();
        e.ClosedAtUtc.Should().Be(T0.AddDays(30), "the replay changes nothing");

        e.Close(Guid.NewGuid(), CloseKind.Stopped, "थांबवला", InputMode.Typed, Outcome.Same, Owner, T0.AddDays(32)).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentNotRunning.Code);
        e.Status.Should().Be(ExperimentStatus.Done);

        ExperimentObservation.Record(Guid.NewGuid(), e, null, 31, "उशिरा", SaidMode.Typed, null, null, Mukadam, T0.AddDays(31), T0.AddDays(31),
            ExperimentObservationSource.Farmer, null, false).Error.Code.Should().Be(ShramSafalErrors.ExperimentNotRunning.Code);
    }

    [Fact]
    public void Close_refuses_base_as_the_final_outcome_and_an_idea_that_never_ran()
    {
        Running().Close(Guid.NewGuid(), CloseKind.Done, "शेवट", InputMode.Typed, Outcome.Base, Owner, T0.AddDays(3)).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentInvalid("x").Code);
        NewExperiment().Close(Guid.NewGuid(), CloseKind.Stopped, "शेवट", InputMode.Typed, Outcome.Same, Owner, T0).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentNotRunning.Code);
    }

    [Fact]
    public void Observation_keeps_author_and_said_words_verbatim()
    {
        var e = Running();
        const string said = "  आज प्रयोगाच्या ओळीत शंभर मण्यांचं वजन तीनशे अठ्ठेचाळीस ग्रॅम आलं.  ";

        var o = Observe(e, Mukadam, said);

        o.Said.Should().Be(said);
        o.ByUserId.Should().Be(Mukadam);
        o.ExperimentId.Should().Be(e.Id);
        o.FarmId.Should().Be(Farm);
        o.PlotId.Should().Be(Plot);
        o.Source.Should().Be(ExperimentObservationSource.Farmer);
        o.ReviewedAtRecord.Should().BeTrue();
        o.Outcome.Should().Be(Outcome.Base);
    }

    [Fact]
    public void Observation_refuses_empty_words_unless_photo_only_and_a_day_over_400()
    {
        var e = Running();

        ExperimentObservation.Record(Guid.NewGuid(), e, null, 3, "", SaidMode.Voice, null, null, Owner, T0, T0, ExperimentObservationSource.Farmer, null, false)
            .Error.Code.Should().Be(ShramSafalErrors.ExperimentInvalid("x").Code);
        ExperimentObservation.Record(Guid.NewGuid(), e, null, 3, "", SaidMode.PhotoOnly, null, null, Owner, T0, T0, ExperimentObservationSource.Farmer, null, false)
            .IsSuccess.Should().BeTrue();
        ExperimentObservation.Record(Guid.NewGuid(), e, null, 401, "दिवस", SaidMode.Typed, null, null, Owner, T0, T0, ExperimentObservationSource.Farmer, null, false)
            .IsFailure.Should().BeTrue();
    }

    [Fact]
    public void Reading_is_a_separate_row_and_only_one_per_observation()
    {
        var e = Running();
        var o = ExperimentObservation.Record(Guid.NewGuid(), e, "p4", 14, "आज वजन तीनशे अठ्ठेचाळीस ग्रॅम आलं.", SaidMode.Voice, null, null, Mukadam,
            T0.AddDays(14), T0.AddDays(14), ExperimentObservationSource.Farmer, null, reviewedAtRecord: false).Value!;
        var content = new ReadingContent(
            MeasurementsJson: """[{"label":"प्रयोगाचा भाग","value":"तीनशे अठ्ठेचाळीस ग्रॅम","number":348,"unit":"ग्रॅम","part":"trial"}]""",
            MeasurementCount: 1, Seen: null, SathiLine: "प्रयोगाच्या भागाचं वजन नोंदलं.", FollowUpJson: null);
        var readingId = Guid.NewGuid();

        var reading = ExperimentObservationReading.Create(readingId, o, existing: null, content, Stamp, T0.AddDays(15));

        reading.IsSuccess.Should().BeTrue();
        reading.Value!.Id.Should().Be(readingId);
        reading.Value.ObservationId.Should().Be(o.Id);
        reading.Value.FarmId.Should().Be(Farm);
        reading.Value.MeasurementsJson.Should().Contain("तीनशे अठ्ठेचाळीस ग्रॅम");
        reading.Value.SathiLine.Should().Be("प्रयोगाच्या भागाचं वजन नोंदलं.");
        reading.Value.Stamp.Should().Be(Stamp);
        o.Said.Should().Be("आज वजन तीनशे अठ्ठेचाळीस ग्रॅम आलं.", "the reading never changes his words");

        ExperimentObservationReading.Create(readingId, o, existing: reading.Value, content, Stamp, T0.AddDays(16)).Value
            .Should().BeSameAs(reading.Value, "the same reading id again is the same row");
        ExperimentObservationReading.Create(Guid.NewGuid(), o, existing: reading.Value, content, Stamp, T0.AddDays(16)).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentConflict.Code);
    }

    [Fact]
    public void Work_log_observation_is_never_reviewed_at_record()
    {
        var e = Running();
        var log = Guid.NewGuid();

        ExperimentObservation.Record(Guid.NewGuid(), e, null, 5, "चार ओळींना आंबवलेल्या सोयाबीनचं पाणी दिलं.", SaidMode.Voice, null, null, Mukadam,
            T0.AddDays(5), T0.AddDays(5), ExperimentObservationSource.WorkLog, log, reviewedAtRecord: true).Error.Code
            .Should().Be(ShramSafalErrors.ExperimentInvalid("x").Code);
        ExperimentObservation.Record(Guid.NewGuid(), e, null, 5, "पाणी दिलं.", SaidMode.Voice, null, null, Mukadam,
            T0.AddDays(5), T0.AddDays(5), ExperimentObservationSource.WorkLog, dailyLogId: null, reviewedAtRecord: false).IsFailure
            .Should().BeTrue("a work-log observation names its log");

        var fed = ExperimentObservation.Record(Guid.NewGuid(), e, null, 5, "पाणी दिलं.", SaidMode.Voice, null, null, Mukadam,
            T0.AddDays(5), T0.AddDays(5), ExperimentObservationSource.WorkLog, log, reviewedAtRecord: false);
        fed.IsSuccess.Should().BeTrue();
        fed.Value!.DailyLogId.Should().Be(log);
        fed.Value.ReviewedAtRecord.Should().BeFalse();
    }

    [Fact]
    public void Review_is_its_own_row_with_its_author()
    {
        var e = Running();
        var o = Observe(e, Mukadam);
        var reviewId = Guid.NewGuid();

        var review = ExperimentObservationReview.Create(reviewId, o, ReviewDecision.Keep, Outcome.Up, Owner, T0.AddDays(2));

        review.IsSuccess.Should().BeTrue();
        review.Value!.Id.Should().Be(reviewId);
        review.Value.ObservationId.Should().Be(o.Id);
        review.Value.ExperimentId.Should().Be(e.Id);
        review.Value.ByUserId.Should().Be(Owner);
        ExperimentObservationReview.Create(Guid.NewGuid(), o, ReviewDecision.Keep, Outcome.Base, Owner, T0.AddDays(2)).IsSuccess
            .Should().BeTrue("base is a valid outcome for a day-0 observation");
    }

    [Fact]
    public void Log_link_says_what_the_feed_found()
    {
        var e = Running();
        var log = Guid.NewGuid();
        var obs = Guid.NewGuid();

        ExperimentLogLink.Create(Guid.NewGuid(), e, log, FeedOutcome.Observation, obs, Stamp, T0).Value!.ObservationId.Should().Be(obs);
        ExperimentLogLink.Create(Guid.NewGuid(), e, log, FeedOutcome.Nothing, null, Stamp, T0).Value!.ObservationId.Should().BeNull();
        ExperimentLogLink.Create(Guid.NewGuid(), e, log, FeedOutcome.Observation, null, Stamp, T0).IsFailure.Should().BeTrue();
        ExperimentLogLink.Create(Guid.NewGuid(), e, log, FeedOutcome.Nothing, obs, Stamp, T0).IsFailure.Should().BeTrue();
    }

    [Fact]
    public void Answer_keeps_his_words_apart_from_the_question()
    {
        var e = NewExperiment();
        var a = ExperimentAnswer.Create(Guid.NewGuid(), e, "origin", """{"key":"origin","text":"ही कल्पना कुठून आली?"}""", QuestionSource.Bank,
            promptVersion: null, promptHash: null, "शेजारच्या गावात एकाने केलेलं पाहिलं.", AnswerMode.Voice, fromKey: null, Owner, T0, T0);

        a.IsSuccess.Should().BeTrue();
        a.Value!.AnswerText.Should().Be("शेजारच्या गावात एकाने केलेलं पाहिलं.");
        a.Value.QuestionJson.Should().Contain("ही कल्पना कुठून आली?");
        a.Value.ByUserId.Should().Be(Owner);
    }

    [Fact]
    public void FarmAccess_defaults_to_may_not_start()
    {
        new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, false, null).MayStartExperiments.Should().BeFalse();
    }
}
