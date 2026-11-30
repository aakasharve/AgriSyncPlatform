namespace User.Application.UseCases.Auth.StartOtp;

/// <summary>
/// In-app test of 30 Nov (fault 10): what the phone is told about asking for another code must be what the policy will really do.
/// The policy (<see cref="OtpPolicyOptions"/>) has no minimum gap between two codes: it is a count in a rolling short window and a
/// count in a rolling long window. So the truthful wait is 0 while both counts have room, and otherwise the time until the oldest
/// code that fills a window leaves it. This type only READS the policy; it never changes what is allowed.
/// </summary>
public static class OtpResendHint
{
    /// <summary>
    /// The least the phone is told to wait before it offers "send again" (CTO ruling, L2b round 2, review M1). An SMS is slow
    /// to arrive in a village; a button offered at once invites three quick taps, and three codes in fifteen minutes lock the
    /// farmer out for the rest of them. This is PACING inside the policy, not a statement about it: the phone shows the button
    /// after this long, and the server still issues a code asked for earlier whenever the policy has room.
    /// </summary>
    public const int MinimumHintSeconds = 60;

    /// <summary>
    /// What the phone is told: the real wait under the policy (<see cref="SecondsUntilNextAllowed"/>), and never less than
    /// <see cref="MinimumHintSeconds"/>. So the hint is 60 while the policy has room, and the true, longer wait once a window
    /// is full - never a number the policy would contradict by refusing after it.
    /// </summary>
    public static int HintSeconds(IEnumerable<DateTime> issuedAtUtc, DateTime nowUtc, OtpPolicyOptions policy) =>
        Math.Max(MinimumHintSeconds, SecondsUntilNextAllowed(issuedAtUtc, nowUtc, policy));

    /// <summary>
    /// Whole seconds from <paramref name="nowUtc"/> until <see cref="StartOtpHandler"/> would issue another code to this phone.
    /// </summary>
    /// <param name="issuedAtUtc">When each code of this phone was issued, INCLUDING the one just issued. Any order; times outside the windows are ignored.</param>
    public static int SecondsUntilNextAllowed(IEnumerable<DateTime> issuedAtUtc, DateTime nowUtc, OtpPolicyOptions policy)
    {
        ArgumentNullException.ThrowIfNull(issuedAtUtc);
        ArgumentNullException.ThrowIfNull(policy);

        var issued = issuedAtUtc.Where(t => t <= nowUtc).OrderByDescending(t => t).ToList();
        return Math.Max(
            Wait(issued, nowUtc, policy.ShortWindow, policy.MaxShortWindowRequests),
            Wait(issued, nowUtc, policy.LongWindow, policy.MaxLongWindowRequests));
    }

    /// <summary>
    /// The handler refuses while <c>max</c> or more codes were issued at or after <c>now - window</c>. The next code is therefore
    /// allowed once the <c>max</c>-th most recent one is OLDER than the window: strictly after <c>thatTime + window</c>.
    /// </summary>
    private static int Wait(List<DateTime> issuedNewestFirst, DateTime nowUtc, TimeSpan window, int max)
    {
        if (max < 1)
        {
            // A policy that allows none never lets a code out; the window's whole length is the least untrue number.
            return Seconds(window);
        }

        var windowStart = nowUtc - window;
        var inWindow = issuedNewestFirst.Where(t => t >= windowStart).ToList();
        if (inWindow.Count < max)
        {
            return 0;
        }

        return Seconds(inWindow[max - 1] + window - nowUtc);
    }

    /// <summary>The first whole second strictly after <paramref name="wait"/> has passed (the boundary itself is still refused).</summary>
    private static int Seconds(TimeSpan wait) =>
        wait < TimeSpan.Zero ? 0 : (int)Math.Min(int.MaxValue, Math.Floor(wait.TotalSeconds) + 1);
}
