using ShramSafal.Application.Ports;
using ShramSafal.Domain.Consent;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026) - may this person's words or photos be sent to
/// OpenAI? Only after they accepted a privacy notice that names it. A server released before the app, or an older app,
/// therefore keeps using the companies the person was told about (doctrine P11: nothing is refused, they are just sorted
/// by the next one in the order). No gate wired means "no".
/// </summary>
internal interface IOpenAiNoticeGate
{
    Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct);

    /// <summary>प्रयोग साथी: only after a notice that says OpenAI answers there. An earlier one that named it for sorting does not count.</summary>
    Task<bool> AllowsOpenAiForSathiAsync(Guid userId, CancellationToken ct);
}

/// <summary>Reads the person's own acceptance record (their row only: row level security on <c>agrisync.user_id</c>).</summary>
internal sealed class NoticeAcceptanceOpenAiGate(IShramSafalRepository repository) : IOpenAiNoticeGate
{
    public async Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct)
    {
        var acceptance = await repository.GetLatestNoticeAcceptanceAsync(userId, ct);
        return CurrentConsentWording.NamesOpenAi(acceptance?.NoticeVersion);
    }

    public async Task<bool> AllowsOpenAiForSathiAsync(Guid userId, CancellationToken ct)
    {
        var acceptance = await repository.GetLatestNoticeAcceptanceAsync(userId, ct);
        return CurrentConsentWording.NamesOpenAiForSathi(acceptance?.NoticeVersion);
    }
}
