// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1; doctrine P4)
//
// The rule for a plot's edge: what is refused, and what the server measures. The expected areas are worked out here from the
// sphere formula for a latitude/longitude rectangle, not from the code under test.
using FluentAssertions;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Farms;

public sealed class PlotBoundaryGeometryTests
{
    private const double Radius = 6_378_137d;
    private const double Acre = 4_046.8564224d;
    private const double South = 19.99;
    private const double West = 73.78;

    private static PlotBoundaryPoint P(double lat, double lng) => new(lat, lng);

    private static PlotBoundaryPoint[] Box(double south, double west, double height, double width) =>
    [
        P(south, west), P(south, west + width), P(south + height, west + width), P(south + height, west),
    ];

    private static double BoxAcres(double south, double height, double width) =>
        Radius * Radius * (Math.Sin(Rad(south + height)) - Math.Sin(Rad(south))) * Rad(width) / Acre;

    private static double Rad(double degrees) => degrees * Math.PI / 180;

    // A square with sides of this many metres, near Nashik.
    private static PlotBoundaryPoint[] Square(double metres)
    {
        var height = metres / Radius * 180 / Math.PI;
        return Box(South, West, height, height / Math.Cos(Rad(South)));
    }

    private static PlotBoundaryMeasurement Measured(params PlotBoundaryPoint[] ring)
    {
        PlotBoundaryGeometry.Measure(ring, out var measurement).Should().Be(PlotBoundaryFault.None);
        return measurement!;
    }

    private static PlotBoundaryFault FaultOf(params PlotBoundaryPoint[] ring)
    {
        var fault = PlotBoundaryGeometry.Measure(ring, out var measurement);
        measurement.Should().BeNull();
        return fault;
    }

    [Fact]
    public void Area_and_centre_of_a_field_are_the_spheres_own()
    {
        var measured = Measured(Box(South, West, 0.001, 0.001));

        ((double)measured.AreaAcres).Should().BeApproximately(BoxAcres(South, 0.001, 0.001), 0.0002);
        measured.AreaAcres.Should().BeInRange(2.87m, 2.89m, "about 105 m by 111 m");
        measured.CentreLat.Should().BeApproximately(South + 0.0005, 1e-6);
        measured.CentreLng.Should().BeApproximately(West + 0.0005, 1e-6);
        measured.Ring.Should().HaveCount(4);
    }

    [Theory]
    [InlineData(-33.9, 18.4)]
    [InlineData(51.5, -0.1)]
    [InlineData(0.5, 179.9995)]
    public void The_same_holds_south_of_the_equator_west_of_Greenwich_and_across_the_date_line(double south, double west)
    {
        PlotBoundaryPoint At(double lat, double lng) => P(lat, lng > 180 ? lng - 360 : lng);

        var measured = Measured(At(south, west), At(south, west + 0.001), At(south + 0.001, west + 0.001), At(south + 0.001, west));

        ((double)measured.AreaAcres).Should().BeApproximately(BoxAcres(south, 0.001, 0.001), 0.0002);
        measured.CentreLng.Should().BeInRange(-180, 180);
    }

    [Fact]
    public void Walking_the_other_way_round_or_closing_the_ring_or_marking_a_corner_twice_measures_the_same()
    {
        var box = Box(South, West, 0.001, 0.001);
        var expected = Measured(box);

        Measured(box.Reverse().ToArray()).AreaAcres.Should().Be(expected.AreaAcres);

        var closed = Measured([.. box, box[0]]);
        closed.AreaAcres.Should().Be(expected.AreaAcres);
        closed.Ring.Should().Equal(box, "the ring is kept open");

        var twice = Measured(box[0], box[1], box[1], box[2], box[3], box[3], box[0]);
        twice.Ring.Should().Equal(box);
    }

    [Fact]
    public void More_points_along_one_side_move_neither_the_area_nor_the_centre()
    {
        var box = Box(South, West, 0.001, 0.001);
        var crowded = new List<PlotBoundaryPoint> { box[0] };
        crowded.AddRange(Enumerable.Range(1, 9).Select(i => P(South, West + (0.0001 * i))));
        crowded.AddRange([box[1], box[2], box[3]]);

        var measured = Measured([.. crowded]);

        measured.AreaAcres.Should().BeApproximately(Measured(box).AreaAcres, 0.001m);
        measured.CentreLat.Should().BeApproximately(South + 0.0005, 1e-6, "the centre of the ground, not the average of the corners");
        measured.CentreLng.Should().BeApproximately(West + 0.0005, 1e-6);
    }

    [Fact]
    public void A_field_with_a_bite_out_of_it_is_accepted_and_measured()
    {
        var measured = Measured(
            P(South, West), P(South, West + 0.002), P(South + 0.001, West + 0.002),
            P(South + 0.001, West + 0.001), P(South + 0.002, West + 0.001), P(South + 0.002, West));

        ((double)measured.AreaAcres).Should().BeApproximately(3 * BoxAcres(South, 0.001, 0.001), 0.002);
    }

    [Fact]
    public void Fewer_than_three_corners_or_more_than_two_hundred_is_refused()
    {
        var box = Box(South, West, 0.001, 0.001);
        PlotBoundaryGeometry.Measure(null, out _).Should().Be(PlotBoundaryFault.PointCount);
        FaultOf(box[0], box[1]).Should().Be(PlotBoundaryFault.PointCount);
        FaultOf(box[0], box[1], box[1], box[0]).Should().Be(PlotBoundaryFault.PointCount, "two places are not a field");

        PlotBoundaryPoint[] Circle(int corners) => Enumerable.Range(0, corners)
            .Select(i => 2 * Math.PI * i / corners)
            .Select(a => P(South + (0.001 * Math.Sin(a)), West + (0.001 * Math.Cos(a))))
            .ToArray();
        Measured(Circle(200)).Ring.Should().HaveCount(200);
        FaultOf(Circle(201)).Should().Be(PlotBoundaryFault.PointCount);
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(90.1, 73.78)]
    [InlineData(-90.1, 73.78)]
    [InlineData(19.99, 180.1)]
    [InlineData(19.99, -180.1)]
    [InlineData(double.NaN, 73.78)]
    [InlineData(19.99, double.PositiveInfinity)]
    public void A_position_that_is_not_on_the_earth_or_is_the_no_fix_answer_is_refused(double lat, double lng)
    {
        var box = Box(South, West, 0.001, 0.001);

        FaultOf(box[0], box[1], box[2], P(lat, lng)).Should().Be(PlotBoundaryFault.Position);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(double.NaN)]
    public void An_impossible_accuracy_is_refused(double accuracy)
    {
        var box = Box(South, West, 0.001, 0.001);

        FaultOf(box[0], box[1], box[2] with { AccuracyMeters = accuracy }).Should().Be(PlotBoundaryFault.Position);
    }

    [Fact]
    public void A_line_that_crosses_touches_or_runs_back_over_itself_is_refused()
    {
        var box = Box(South, West, 0.001, 0.001);

        FaultOf(box[0], box[2], box[1], box[3]).Should().Be(PlotBoundaryFault.SelfCrossing, "a bow tie");
        FaultOf(box[0], box[1], box[2], box[3], P(South, West + 0.0005)).Should().Be(PlotBoundaryFault.SelfCrossing, "a corner on another side");
        FaultOf(box[0], box[1], P(South, West + 0.0005), box[3]).Should().Be(PlotBoundaryFault.SelfCrossing, "back along the same side");
        FaultOf(
            P(South, West), P(South + 0.001, West + 0.001), P(South + 0.002, West), P(South + 0.002, West + 0.002),
            P(South + 0.001, West + 0.001), P(South, West + 0.002))
            .Should().Be(PlotBoundaryFault.SelfCrossing, "two fields joined at one corner");
    }

    [Fact]
    public void Under_a_hundredth_of_an_acre_or_over_five_thousand_acres_is_refused()
    {
        // 0.01 acre is 40.47 m2.
        Measured(Square(6.5)).AreaAcres.Should().BeGreaterThanOrEqualTo(0.01m);
        FaultOf(Square(6.2)).Should().Be(PlotBoundaryFault.Area);

        // 5000 acres is a square of about 4498 m.
        Measured(Square(4_480)).AreaAcres.Should().BeLessThanOrEqualTo(5000m);
        FaultOf(Square(4_520)).Should().Be(PlotBoundaryFault.Area);
    }

    [Fact]
    public void The_saved_row_keeps_each_corner_with_what_the_phone_knew_about_it()
    {
        var at = new DateTime(2026, 12, 7, 6, 30, 15, DateTimeKind.Utc);
        var box = Box(South, West, 0.001, 0.001);
        box[0] = box[0] with { AccuracyMeters = 4.5, CapturedAtUtc = at };

        var row = PlotBoundary.Create(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new(Guid.NewGuid()),
            Guid.NewGuid(),
            Measured(box),
            PlotBoundarySource.GpsWalk,
            version: 1,
            createdByUserId: new(Guid.NewGuid()),
            createdAtUtc: at);

        row.IsActive.Should().BeTrue();
        row.ReadPoints().Should().Equal(box);
        row.ReadPoints()[0].CapturedAtUtc!.Value.Kind.Should().Be(DateTimeKind.Utc);

        row.Archive(at.AddDays(1));
        row.IsActive.Should().BeFalse();
        row.ArchivedAtUtc.Should().Be(at.AddDays(1));
    }
}
