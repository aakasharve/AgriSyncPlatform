// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1; doctrine P4)
namespace ShramSafal.Domain.Farms;

/// <summary>One corner of a plot's edge, as the phone read or drew it. Accuracy and time are absent when it had none.</summary>
public sealed record PlotBoundaryPoint(
    double Lat,
    double Lng,
    double? AccuracyMeters = null,
    DateTime? CapturedAtUtc = null);

/// <summary>Why a ring of points cannot be a plot boundary.</summary>
public enum PlotBoundaryFault
{
    None = 0,
    PointCount = 1,
    Position = 2,
    SelfCrossing = 3,
    Area = 4
}

/// <summary>What the SERVER measured from the ring. The phone's own number is never taken.</summary>
public sealed record PlotBoundaryMeasurement(
    IReadOnlyList<PlotBoundaryPoint> Ring,
    decimal AreaAcres,
    double CentreLat,
    double CentreLng);

/// <summary>
/// The one rule for a plot's edge. The ring is OPEN (the last point joins the first). A point that repeats the one before
/// it (or a last point that repeats the first) is one corner, not two. The area is the area on a sphere of radius
/// <see cref="EarthRadiusMetres"/>; the crossing test and the centre use a flat local drawing of the same ring, which at
/// field size differs from the sphere by far less than a phone's position error.
/// </summary>
public static class PlotBoundaryGeometry
{
    public const int MinPoints = 3;
    public const int MaxPoints = 200;
    public const double EarthRadiusMetres = 6_378_137d;
    public const double SquareMetresPerAcre = 4_046.8564224d;
    public const double MinAreaAcres = 0.01d;
    public const double MaxAreaAcres = 5_000d;

    // Radians squared: about 4 cm2 on the ground. Below it three points are on one line.
    private const double OnTheLine = 1e-17;

    public static PlotBoundaryFault Measure(
        IReadOnlyList<PlotBoundaryPoint>? points,
        out PlotBoundaryMeasurement? measurement)
    {
        measurement = null;
        if (points is null || points.Count < MinPoints || points.Count > MaxPoints)
        {
            return PlotBoundaryFault.PointCount;
        }

        if (points.Any(point => point is null || !IsRealPosition(point)))
        {
            return PlotBoundaryFault.Position;
        }

        var ring = OpenRing(points);
        if (ring.Count < MinPoints)
        {
            return PlotBoundaryFault.PointCount;
        }

        var flat = Flatten(ring);
        if (CrossesItself(flat))
        {
            return PlotBoundaryFault.SelfCrossing;
        }

        var areaAcres = SphericalAreaSquareMetres(ring) / SquareMetresPerAcre;
        if (areaAcres < MinAreaAcres || areaAcres > MaxAreaAcres)
        {
            return PlotBoundaryFault.Area;
        }

        var (centreLat, centreLng) = Centre(ring[0], flat);
        measurement = new PlotBoundaryMeasurement(
            ring,
            Math.Round((decimal)areaAcres, 4, MidpointRounding.AwayFromZero),
            Math.Round(centreLat, 7),
            Math.Round(centreLng, 7));
        return PlotBoundaryFault.None;
    }

    // (0,0) is what a phone with no fix reports; it is in the sea off Africa, never a field.
    private static bool IsRealPosition(PlotBoundaryPoint point) =>
        double.IsFinite(point.Lat) && double.IsFinite(point.Lng)
        && point.Lat is >= -90 and <= 90
        && point.Lng is >= -180 and <= 180
        && !(point.Lat == 0 && point.Lng == 0)
        && (point.AccuracyMeters is not { } accuracy || (double.IsFinite(accuracy) && accuracy >= 0));

    private static List<PlotBoundaryPoint> OpenRing(IReadOnlyList<PlotBoundaryPoint> points)
    {
        var ring = new List<PlotBoundaryPoint>(points.Count);
        foreach (var point in points)
        {
            if (ring.Count == 0 || !SamePlace(ring[^1], point))
            {
                ring.Add(point);
            }
        }

        while (ring.Count > 1 && SamePlace(ring[0], ring[^1]))
        {
            ring.RemoveAt(ring.Count - 1);
        }

        return ring;
    }

    private static bool SamePlace(PlotBoundaryPoint a, PlotBoundaryPoint b) => a.Lat == b.Lat && a.Lng == b.Lng;

    private static (double X, double Y)[] Flatten(List<PlotBoundaryPoint> ring)
    {
        var origin = ring[0];
        var shrink = Math.Cos(Radians(origin.Lat));
        return ring
            .Select(point => (
                X: Radians(WrapDegrees(point.Lng - origin.Lng)) * shrink,
                Y: Radians(point.Lat - origin.Lat)))
            .ToArray();
    }

    // Every pair of edges. Two edges that do not share a corner may not even touch; two that do share one may not run back
    // over each other.
    private static bool CrossesItself((double X, double Y)[] ring)
    {
        var count = ring.Length;
        for (var i = 0; i < count; i++)
        {
            var a = ring[i];
            var b = ring[(i + 1) % count];
            if (RunsBack(b, a, ring[(i + 2) % count]))
            {
                return true;
            }

            for (var j = i + 2; j < count; j++)
            {
                if (i == 0 && j == count - 1)
                {
                    continue;
                }

                if (Touch(a, b, ring[j], ring[(j + 1) % count]))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static bool RunsBack((double X, double Y) corner, (double X, double Y) from, (double X, double Y) to) =>
        Side(corner, from, to) == 0
        && ((from.X - corner.X) * (to.X - corner.X)) + ((from.Y - corner.Y) * (to.Y - corner.Y)) > 0;

    private static bool Touch((double X, double Y) a, (double X, double Y) b, (double X, double Y) c, (double X, double Y) d)
    {
        var c1 = Side(a, b, c);
        var d1 = Side(a, b, d);
        var a1 = Side(c, d, a);
        var b1 = Side(c, d, b);
        return (c1 * d1 < 0 && a1 * b1 < 0)
            || (c1 == 0 && Between(a, b, c))
            || (d1 == 0 && Between(a, b, d))
            || (a1 == 0 && Between(c, d, a))
            || (b1 == 0 && Between(c, d, b));
    }

    private static int Side((double X, double Y) a, (double X, double Y) b, (double X, double Y) p)
    {
        var cross = ((b.X - a.X) * (p.Y - a.Y)) - ((b.Y - a.Y) * (p.X - a.X));
        return Math.Abs(cross) <= OnTheLine ? 0 : Math.Sign(cross);
    }

    // Only asked of a point already on the line through a and b.
    private static bool Between((double X, double Y) a, (double X, double Y) b, (double X, double Y) p) =>
        p.X >= Math.Min(a.X, b.X) && p.X <= Math.Max(a.X, b.X)
        && p.Y >= Math.Min(a.Y, b.Y) && p.Y <= Math.Max(a.Y, b.Y);

    // The sum of the signed triangles each edge makes with the pole.
    private static double SphericalAreaSquareMetres(List<PlotBoundaryPoint> ring)
    {
        var total = 0d;
        var previousTan = HalfColatitudeTan(ring[^1].Lat);
        var previousLng = Radians(ring[^1].Lng);
        foreach (var point in ring)
        {
            var tan = HalfColatitudeTan(point.Lat);
            var lng = Radians(point.Lng);
            var t = tan * previousTan;
            var delta = lng - previousLng;
            total += 2 * Math.Atan2(t * Math.Sin(delta), 1 + (t * Math.Cos(delta)));
            previousTan = tan;
            previousLng = lng;
        }

        return Math.Abs(total) * EarthRadiusMetres * EarthRadiusMetres;
    }

    private static double HalfColatitudeTan(double latDegrees) => Math.Tan(((Math.PI / 2) - Radians(latDegrees)) / 2);

    // The centre of the enclosed ground (not the average of the corners, which leans to where he walked slowly).
    private static (double Lat, double Lng) Centre(PlotBoundaryPoint origin, (double X, double Y)[] ring)
    {
        var twiceArea = 0d;
        var x = 0d;
        var y = 0d;
        for (var i = 0; i < ring.Length; i++)
        {
            var a = ring[i];
            var b = ring[(i + 1) % ring.Length];
            var cross = (a.X * b.Y) - (b.X * a.Y);
            twiceArea += cross;
            x += (a.X + b.X) * cross;
            y += (a.Y + b.Y) * cross;
        }

        var lat = origin.Lat + Degrees(y / (3 * twiceArea));
        var lng = origin.Lng + Degrees(x / (3 * twiceArea) / Math.Cos(Radians(origin.Lat)));
        return (lat, WrapDegrees(lng));
    }

    private static double WrapDegrees(double degrees) => degrees switch
    {
        > 180 => degrees - 360,
        < -180 => degrees + 360,
        _ => degrees
    };

    private static double Radians(double degrees) => degrees * Math.PI / 180;

    private static double Degrees(double radians) => radians * 180 / Math.PI;
}
