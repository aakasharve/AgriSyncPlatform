// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T21)
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Application.Ports;

/// <summary>
/// Hands over the parts (partitions) of <c>analytics.events</c> as the system catalogue lists them
/// (<c>pg_catalog.pg_inherits</c>, <c>pg_class</c>, the bound from <c>pg_get_expr(relpartbound)</c>), on the analytics
/// connection. Reads only: the control room never creates a part (that is the owner role's work). Every rule lives in
/// <see cref="PilotEventStore"/>; the reader decides nothing and catches nothing (a failed read escapes, never "recording").
/// </summary>
public interface IPilotEventStoreReader
{
    Task<IReadOnlyList<PilotEventPart>> ReadPartsAsync(CancellationToken ct = default);
}

/// <summary>
/// One part of <c>analytics.events</c>: its name, its bound as the catalogue states it, and the bound's two instants when
/// they are timestamps (<see cref="FromUtc"/> inclusive, <see cref="ToUtc"/> exclusive; null when the bound says
/// <c>MINVALUE</c>, <c>MAXVALUE</c> or <c>DEFAULT</c>, which <see cref="Bound"/> then shows).
/// </summary>
public sealed record PilotEventPart(string Name, string Bound, DateTime? FromUtc, DateTime? ToUtc);
