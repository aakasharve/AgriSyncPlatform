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

    /// <summary>
    /// 2 Jan 2027: may Google Gemini read this person's bill or sale-slip photo when OpenAI cannot? Only after a notice that says so
    /// (<see cref="CurrentConsentWording.NamesGeminiForPhotos"/>). Photos only: nothing asks this for his voice or his words.
    /// </summary>
    Task<bool> AllowsGeminiForPhotosAsync(Guid userId, CancellationToken ct);

    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 8) - may ANY AI service receive this person's
    /// voice, words or photo (Sarvam hears the voice; Sarvam, Gemini or OpenAI sort the words; OpenAI reads a photo)? Only after
    /// he accepted a privacy notice on this account. ANY version counts: every notice the app has ever shown (from
    /// <c>notice-2026-08-17.5</c> on) names speech processing by a service provider, and an older phone can only show its own
    /// older notice (doctrine P11), so asking for the newest one here would switch voice off on every installed phone. No
    /// acceptance on record means no: nothing is sent anywhere.
    /// </summary>
    Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct);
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

    public async Task<bool> AllowsGeminiForPhotosAsync(Guid userId, CancellationToken ct)
    {
        var acceptance = await repository.GetLatestNoticeAcceptanceAsync(userId, ct);
        return CurrentConsentWording.NamesGeminiForPhotos(acceptance?.NoticeVersion);
    }

    public async Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct)
    {
        if (userId == Guid.Empty)
        {
            return false;
        }

        // Granted acceptances only (the repository filters on Status == Granted), of any notice version.
        var acceptance = await repository.GetLatestNoticeAcceptanceAsync(userId, ct);
        return !string.IsNullOrWhiteSpace(acceptance?.NoticeVersion);
    }
}
