// spec: D-205 (register S4, first slice; audit A6, A7, A8) - the "shared by N plots" mark and the record's weather on the wire
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class SharedRecordOnTheWireTests
{
    private static readonly Guid Farm = Guid.Parse("5b000000-0000-4000-8000-0000000000f1");
    private static readonly Guid PlotA = Guid.Parse("5b000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotB = Guid.Parse("5b000000-0000-4000-8000-0000000000a2");
    private static readonly Guid PlotC = Guid.Parse("5b000000-0000-4000-8000-0000000000a3");
    private static readonly Guid Maker = Guid.Parse("5b000000-0000-4000-8000-000000000001");
    private static readonly Guid Reader = Guid.Parse("5b000000-0000-4000-8000-000000000002");
    private static readonly DateOnly Day = new(2026, 12, 4);

    // 06:00 UTC = 11:30 IST on the record's day.
    private static readonly DateTime Noon = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);
    private static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web);

    // ── one record, shared by N plots ────────────────────────────────────────

    [Fact]
    public void A_record_over_three_plots_is_one_record_that_says_it_is_shared_by_three()
    {
        var log = Shared();

        var dto = log.ToDto();
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(dto, Wire));

        dto.PlotIds.Should().Equal(PlotA, PlotB, PlotC);
        dto.PlotId.Should().BeNull("no plot is picked for it");
        document.RootElement.GetProperty("sharedPlotCount").GetInt32().Should().Be(3);
        log.SharedPlotCount().Should().Be(3);
        new[] { PlotA, PlotB, PlotC }.Should().OnlyContain(plot => log.NamesPlot(plot));
        log.NamesPlot(Guid.NewGuid()).Should().BeFalse();
        log.NamesPlot(Guid.Empty).Should().BeFalse();
    }

    [Fact]
    public void A_record_of_one_plot_or_of_the_whole_farm_carries_neither_new_key()
    {
        var one = DailyLog.Create(Guid.NewGuid(), new FarmId(Farm), PlotA, Guid.NewGuid(), new UserId(Maker), Day, null, null, Noon);
        var farm = DailyLog.CreateForFarm(Guid.NewGuid(), new FarmId(Farm), new UserId(Maker), Day, null, null, Noon);

        foreach (var log in new[] { one, farm })
        {
            var json = JsonSerializer.Serialize(log.ToDto(), Wire);

            json.Should().NotContain("sharedPlotCount").And.NotContain("weatherStamp", "an older phone's bytes are unchanged");
        }

        one.NamesPlot(PlotA).Should().BeTrue();
        farm.NamesPlot(PlotA).Should().BeFalse("a farm-wide record names no plot");
        farm.SharedPlotCount().Should().BeNull();
    }

    [Fact]
    public void A_seat_on_one_of_the_plots_still_reads_it_as_shared_by_three()
    {
        var scope = FarmReadScope.Of(
            Farm,
            new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney,
                PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: [PlotA]),
            Noon);

        var seen = ReadScopeProjection.Record(Shared().ToDto(), scope, Reader);

        seen.PlotIds.Should().Equal(PlotA);
        seen.SharedPlotCount.Should().Be(3, "what he reads is the whole record's, not all of it done on his plot");
    }

    // ── the record's weather ─────────────────────────────────────────────────

    [Fact]
    public void The_weather_of_the_records_own_day_goes_down_under_the_phones_names()
    {
        var log = Shared();
        var stamp = Stamp(log, Noon, alertsJson: "[\"Heat Wave\"]");

        var dto = log.ToDto(weather: RecordWeather.For(log, [stamp]));
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(dto, Wire));
        var weather = document.RootElement.GetProperty("weatherStamp");

        weather.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo(
            "id", "timestampLocal", "timestampProvider", "provider", "tempC", "humidity", "windKph", "precipMm", "cloudCoverPct",
            "conditionText", "iconCode", "rainProbNext6h", "windGustKph", "soilMoistureVolumetric0To10", "uvIndex", "alerts");
        weather.GetProperty("provider").GetString().Should().Be("tomorrow.io");
        weather.GetProperty("tempC").GetDecimal().Should().Be(31.5m);
        weather.GetProperty("soilMoistureVolumetric0To10").GetDecimal().Should().Be(22m);
        weather.GetProperty("alerts")[0].GetString().Should().Be("Heat Wave");
    }

    [Fact]
    public void A_reading_stored_for_several_plots_or_under_one_of_them_names_no_plot()
    {
        var log = Shared();

        RecordWeather.For(log, [Stamp(log, Noon)])!.PlotId.Should().BeNull();
        RecordWeather.For(log, [Stamp(log, Noon, plot: PlotA)])!.PlotId.Should().BeNull("the farm's reading is not plot A's");
    }

    [Fact]
    public void A_single_plot_records_reading_keeps_its_plot()
    {
        var log = DailyLog.Create(Guid.NewGuid(), new FarmId(Farm), PlotA, Guid.NewGuid(), new UserId(Maker), Day, null, null, Noon);

        RecordWeather.For(log, [Stamp(log, Noon, plot: PlotA)])!.PlotId.Should().Be(PlotA);
        RecordWeather.For(log, [Stamp(log, Noon, plot: PlotB)])!.PlotId.Should().BeNull();
    }

    [Fact]
    public void Weather_of_another_day_is_never_sent_as_the_records_own()
    {
        var log = Shared();

        // Work of three days ago, filled in today: the phone stamped the weather of the moment of filling.
        RecordWeather.For(log, [Stamp(log, Noon.AddDays(3))]).Should().BeNull();
        // The farm's day, not the UTC date: 20:00 UTC the evening before is already the record's day in India.
        RecordWeather.For(log, [Stamp(log, new DateTime(2026, 12, 3, 20, 0, 0, DateTimeKind.Utc))]).Should().NotBeNull();
        RecordWeather.For(log, [Stamp(log, new DateTime(2026, 12, 4, 19, 0, 0, DateTimeKind.Utc))]).Should().BeNull();
    }

    [Fact]
    public void A_made_up_or_unrecognised_reading_and_another_records_reading_are_not_sent()
    {
        var log = Shared();

        RecordWeather.For(log, [Stamp(log, Noon, WeatherProvider.Mock)]).Should().BeNull();
        RecordWeather.For(log, [Stamp(Shared(), Noon)]).Should().BeNull();
        RecordWeather.For(log, []).Should().BeNull();
    }

    [Fact]
    public void Of_two_good_readings_the_one_stored_last_is_sent()
    {
        var log = Shared();
        var first = Stamp(log, Noon, createdAt: Noon);
        var later = Stamp(log, Noon.AddHours(1), WeatherProvider.OpenWeather, createdAt: Noon.AddHours(1));

        var sent = RecordWeather.For(log, [later, first])!;

        sent.Id.Should().Be(later.Id);
        sent.Provider.Should().Be("open_weather");
        sent.Alerts.Should().BeNull();
    }

    // ── harness ──────────────────────────────────────────────────────────────

    private static DailyLog Shared() => DailyLog.CreateForMultiPlot(
        Guid.NewGuid(), new FarmId(Farm), [PlotA, PlotB, PlotC], new UserId(Maker), Day, null, null, Noon);

    private static WeatherStamp Stamp(
        DailyLog log, DateTime observedUtc, WeatherProvider provider = WeatherProvider.TomorrowIo, Guid? plot = null,
        string? alertsJson = null, DateTime? createdAt = null) =>
        WeatherStamp.Create(
            Guid.NewGuid(), log.Id, plot, observedUtc, observedUtc, provider, 31.5m, 40m, 7m, 0m, 20m, "Clear", "1000", 5m,
            12m, 22m, 6m, alertsJson, createdAt ?? observedUtc);
}
