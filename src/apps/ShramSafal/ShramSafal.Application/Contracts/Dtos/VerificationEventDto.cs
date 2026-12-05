using System.Text.Json.Serialization;

namespace ShramSafal.Application.Contracts.Dtos;

public sealed record VerificationEventDto(
    Guid Id,
    string Status,
    string? Reason,
    Guid VerifiedByUserId,
    DateTime OccurredAtUtc,
    // spec: plr-d10 (test app register G27; founder D-44 §3, D-149 part 5) — ADDITIVE, last, and written only when the event
    // holds them (an owner's confirmation does; every other event, and every older one, is byte-for-byte what it was).
    // The record version that was confirmed, and how: "heard" (he played the original voice) or "read".
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    int? ConfirmedLogVersion = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    string? ReviewBasis = null);
