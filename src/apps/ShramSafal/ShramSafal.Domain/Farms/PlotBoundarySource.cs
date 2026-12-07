// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1)
namespace ShramSafal.Domain.Farms;

/// <summary>How the ring was made: walked with the phone's position, or drawn on a map.</summary>
public enum PlotBoundarySource
{
    GpsWalk = 0,
    MapDrawn = 1
}

/// <summary>The words the sync contract uses for <see cref="PlotBoundarySource"/>.</summary>
public static class PlotBoundarySourceNames
{
    public const string GpsWalk = "gps_walk";
    public const string MapDrawn = "map_drawn";

    public static bool TryParse(string? name, out PlotBoundarySource source)
    {
        source = name == MapDrawn ? PlotBoundarySource.MapDrawn : PlotBoundarySource.GpsWalk;
        return name is GpsWalk or MapDrawn;
    }

    public static string NameOf(PlotBoundarySource source) =>
        source == PlotBoundarySource.MapDrawn ? MapDrawn : GpsWalk;
}
