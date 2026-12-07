// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07: a plot's boundary measured in the field)
//
// set_plot_boundary - the measured edge of ONE plot of ONE farm. `boundary` is an OPEN ring (the last corner joins the first),
// 3 to 200 corners. The SERVER measures the area and centre; the phone sends none. The plot's declared area changes only when
// `useAsPlotArea` is true. Who may: whoever may add a plot on this farm. Saving again replaces the active row with the next
// version. A NEW name.
//
// The server also refuses (0,0), a ring that crosses or touches itself, and an area under 0.01 or over 5000 acres.
import { z } from 'zod';
import { ZGuid, ZIsoDate } from './_shared.zod';

export const SetPlotBoundaryPoint = z
    .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracyMeters: z.number().nonnegative().nullable().optional(),
        capturedAtUtc: ZIsoDate.nullable().optional(),
    })
    .strict();

export const SetPlotBoundaryPayload = z
    .object({
        farmId: ZGuid,
        plotId: ZGuid,
        boundary: z.array(SetPlotBoundaryPoint).min(3).max(200),
        source: z.enum(['gps_walk', 'map_drawn']),
        useAsPlotArea: z.boolean().optional(),
    })
    .strict();

export type SetPlotBoundaryPayloadType = z.infer<typeof SetPlotBoundaryPayload>;
