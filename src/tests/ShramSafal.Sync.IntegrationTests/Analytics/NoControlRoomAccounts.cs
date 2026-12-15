// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14)
using System;
using System.Threading;
using System.Threading.Tasks;
using ShramSafal.Application.Ports;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// The account directory for the pilot reads that name the founder (the Platform Owner seat): the scratch database holds no user
/// accounts, so no account is found and the founder is named as the People page names an account with no name, "Founder".
/// </summary>
internal sealed class NoControlRoomAccounts : IControlRoomPhoneDirectory
{
    public static readonly NoControlRoomAccounts Instance = new();

    public Task<ControlRoomAccount?> FindByPhoneAsync(string tenDigits, CancellationToken ct) => Task.FromResult<ControlRoomAccount?>(null);

    public Task<ControlRoomAccount?> FindByUserAsync(Guid userId, CancellationToken ct) => Task.FromResult<ControlRoomAccount?>(null);
}
