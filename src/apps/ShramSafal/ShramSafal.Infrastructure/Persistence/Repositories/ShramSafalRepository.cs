using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Work;
using ShramSafal.Domain.Attachments;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Inputs;
using ShramSafal.Domain.Labour;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Privacy;
using ShramSafal.Domain.Schedules;
using ShramSafal.Domain.Storage;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

// logger is OPTIONAL (defaulted) so the many direct `new ShramSafalRepository(db)`
// constructions in tests and the backfill runner keep compiling; production DI
// (AddScoped<IShramSafalRepository, ShramSafalRepository>) resolves the registered
// ILogger<T> into the optional parameter, so the Task 8.5 duplicate-identity
// observer below is always armed on the live path. A null logger is a test
// harness's explicit acceptance of silence, not a production state.
internal sealed partial class ShramSafalRepository(
    ShramSafalDbContext db,
    ILogger<ShramSafalRepository>? logger = null) : IShramSafalRepository
{
    public async Task AddFarmAsync(Farm farm, CancellationToken ct = default)
    {
        await db.Farms.AddAsync(farm, ct);
    }

    public async Task AddFarmBoundaryAsync(FarmBoundary boundary, CancellationToken ct = default)
    {
        await db.FarmBoundaries.AddAsync(boundary, ct);
    }

    public async Task<FarmBoundary?> GetActiveFarmBoundaryAsync(Guid farmId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        return await db.FarmBoundaries
            .FirstOrDefaultAsync(boundary => boundary.FarmId == typedFarmId && boundary.IsActive, ct);
    }

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plot boundary measured in the field)
    public async Task AddPlotBoundaryAsync(PlotBoundary boundary, CancellationToken ct = default)
    {
        await db.PlotBoundaries.AddAsync(boundary, ct);
    }

    public async Task<PlotBoundary?> GetActivePlotBoundaryAsync(Guid plotId, CancellationToken ct = default)
    {
        return await db.PlotBoundaries
            .FirstOrDefaultAsync(boundary => boundary.PlotId == plotId && boundary.IsActive, ct);
    }

    public async Task<List<PlotBoundary>> GetPlotBoundariesChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.PlotBoundaries
            .AsNoTracking()
            .Where(b => ids.Contains((Guid)b.FarmId) && b.IsActive && b.CreatedAtUtc > sinceUtc)
            .OrderBy(b => b.CreatedAtUtc)
            .ThenBy(b => b.Id)
            .ToListAsync(ct);
    }

    public async Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        return await db.Farms.FirstOrDefaultAsync(f => f.Id == typedFarmId, ct);
    }

    public async Task AddFarmMembershipAsync(FarmMembership membership, CancellationToken ct = default)
    {
        await db.FarmMemberships.AddAsync(membership, ct);
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — the RELATIONSHIP read: any seat that has not
    // ended (a PendingApproval request included), returned with its Status so the caller decides.
    // It is NOT an access check; the gates below (GetUserRoleForFarmAsync, IsUserMemberOfFarmAsync,
    // GetFarmMembershipForTenantAsync, GetFarmIdsForUserAsync) count Active seats only.
    public async Task<FarmMembership?> GetFarmMembershipAsync(Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        return await db.FarmMemberships
            .AsNoTracking()
            .FirstOrDefaultAsync(
                membership => membership.FarmId == typedFarmId &&
                              membership.UserId == typedUserId &&
                              membership.Status != MembershipStatus.Revoked &&
                              membership.Status != MembershipStatus.Exited,
                ct);
    }

    public async Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        var isDeclaredOwner = await db.Farms
            .AsNoTracking()
            .AnyAsync(f => f.Id == typedFarmId && f.OwnerUserId == typedUserId, ct);
        if (isDeclaredOwner)
        {
            return AppRole.PrimaryOwner;
        }

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, BN-1) — only an ACTIVE seat holds a role on
        // the farm. A PendingApproval request (a typed farm code) carries a placeholder role the
        // owner has not granted, and a Suspended seat is paused: neither may act as that role.
        var membership = await db.FarmMemberships
            .AsNoTracking()
            .Where(x => x.FarmId == typedFarmId && x.UserId == typedUserId
                && x.Status == MembershipStatus.Active)
            .Select(x => (AppRole?)x.Role)
            .FirstOrDefaultAsync(ct);

        return membership;
    }

    // lane 2b (founder D-22 / D-26) — "owner" means the PRIMARY account holder: a सहमालक / कुटुंब
    // label is not an owner tier any more. Its production caller (EnsureIsOwner) guards people and
    // permissions, which are the primary account holder's alone; farm setup asks the edit-farm-setup
    // authority instead.
    public async Task<bool> IsUserOwnerOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var role = await GetUserRoleForFarmAsync(farmId, userId, ct);
        return role is AppRole.PrimaryOwner;
    }

    public async Task AddPlotAsync(Plot plot, CancellationToken ct = default)
    {
        await db.Plots.AddAsync(plot, ct);
    }

    public async Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default)
    {
        return await db.Plots.FirstOrDefaultAsync(p => p.Id == plotId, ct);
    }

    public async Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        return await db.Plots
            .Where(p => p.FarmId == typedFarmId)
            .OrderBy(p => p.Name)
            .ToListAsync(ct);
    }

    public async Task AddCropCycleAsync(CropCycle cropCycle, CancellationToken ct = default)
    {
        await db.CropCycles.AddAsync(cropCycle, ct);
    }

    public async Task<CropCycle?> GetCropCycleByIdAsync(Guid cropCycleId, CancellationToken ct = default)
    {
        return await db.CropCycles.FirstOrDefaultAsync(c => c.Id == cropCycleId, ct);
    }

    public async Task<List<CropCycle>> GetCropCyclesByPlotIdAsync(Guid plotId, CancellationToken ct = default)
    {
        return await db.CropCycles
            .Where(c => c.PlotId == plotId)
            .OrderBy(c => c.StartDate)
            .ToListAsync(ct);
    }

    public async Task AddDailyLogAsync(DailyLog log, CancellationToken ct = default)
    {
        await db.DailyLogs.AddAsync(log, ct);
    }

    public async Task AddWeatherStampAsync(WeatherStamp stamp, CancellationToken ct = default)
    {
        await db.WeatherStamps.AddAsync(stamp, ct);
    }

    public async Task<DailyLog?> GetDailyLogByIdAsync(Guid dailyLogId, CancellationToken ct = default)
    {
        return await WithLiveLinesAsync(
            await db.DailyLogs
                .Include(l => l.Tasks)
                .Include(l => l.VerificationEvents)
                .FirstOrDefaultAsync(l => l.Id == dailyLogId, ct),
            ct);
    }

    // ── spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2, review B1) — LIVE TASK LINES, ONE RULE ──────
    // A task line is never deleted or rewritten; a line a later version of its record's content no longer stands for is
    // SUPERSEDED (TaskLineSupersession, read from the stored versions; insert-only, no UPDATE on ssf.log_tasks). This repository
    // is the ONE place that rule is applied for every reader:
    //   - every method that returns a DailyLog WITH its lines states the record's superseded lines on it (DailyLog.LiveTasks),
    //     so the pull, the answers of create / revise / move, the day score, the practice-reason and job-card checks read live
    //     lines only;
    //   - the two methods that return bare lines (GetExecutedTasksByCropCycleIdAsync, GetLogTasksForFarmSinceAsync) return live
    //     lines only, so compare, the schedule's done-lines, the attention board, compliance and planned-vs-done do too.
    // Cost: nothing for a record that was never revised (content_version = 1); one read of the stored versions for the revised
    // records of the set otherwise.

    private async Task<DailyLog?> WithLiveLinesAsync(DailyLog? log, CancellationToken ct)
    {
        if (log is not null)
        {
            await StateLiveLinesAsync([log], ct);
        }

        return log;
    }

    private async Task<TLogs> WithLiveLinesAsync<TLogs>(TLogs logs, CancellationToken ct)
        where TLogs : IReadOnlyCollection<DailyLog>
    {
        await StateLiveLinesAsync(logs, ct);
        return logs;
    }

    private async Task StateLiveLinesAsync(IReadOnlyCollection<DailyLog> logs, CancellationToken ct)
    {
        var revised = logs.Where(l => l.ContentVersion > 1 && l.Tasks.Count > 0).ToList();
        if (revised.Count == 0)
        {
            return;
        }

        var versions = await StoredDocumentsAsync(revised.Select(l => l.Id).ToList(), ct);
        foreach (var log in revised)
        {
            log.NoteSupersededTasks(
                Application.UseCases.Logs.Content.TaskLineSupersession.SupersededLineIds(
                    log.Id, log.Tasks, versions.GetValueOrDefault(log.Id) ?? []));
        }
    }

    // Round 5 (real-Postgres finding: FarmCompareFix1RealPostgresTests) — compare, the attention board and compliance read bare
    // lines ONCE PER PLOT (GetExecutedTasksByCropCycleIdAsync). Looking up the revised records and their stored versions inside
    // each of those calls cost two more commands per plot, so a farm with many plots paid twice. The lookup is now made ONCE
    // PER FARM per unit of work and remembered here: every per-plot read after the first filters from memory, at no command.
    // Forgotten on every save through this repository, so a unit of work that changes a record never filters by what it knew
    // before the change.
    private readonly Dictionary<Guid, HashSet<Guid>> _supersededLinesOfFarm = [];

    /// <summary>How many times the farm-wide lookup ran in this unit of work (a test pins that it is not once per plot).</summary>
    internal int FarmWideLiveLineLookups { get; private set; }

    /// <summary>Bare lines of ONE farm, live ones only, at the cost of one farm-wide lookup per unit of work.</summary>
    private async Task<List<LogTask>> OnlyLiveLinesOfFarmAsync(FarmId farmId, List<LogTask> tasks, CancellationToken ct)
    {
        if (tasks.Count == 0)
        {
            return tasks;
        }

        var superseded = await SupersededLinesOfFarmAsync(farmId, ct);
        return superseded.Count == 0 ? tasks : tasks.Where(t => !superseded.Contains(t.Id)).ToList();
    }

    private async Task<HashSet<Guid>> SupersededLinesOfFarmAsync(FarmId farmId, CancellationToken ct)
    {
        if (_supersededLinesOfFarm.TryGetValue((Guid)farmId, out var known))
        {
            return known;
        }

        FarmWideLiveLineLookups++;
        var superseded = new HashSet<Guid>();
        // One read: the farm's revised records (content_version > 1). None = nothing can be superseded, and that is all it costs.
        var revised = await db.DailyLogs
            .AsNoTracking()
            .Where(l => l.FarmId == farmId && l.ContentVersion > 1)
            .Select(l => l.Id)
            .ToListAsync(ct);
        if (revised.Count > 0)
        {
            // Two more, still farm-wide: every line of those records (the rule needs all of a record's lines), and their versions.
            var lines = await db.LogTasks.AsNoTracking().Where(t => revised.Contains(t.DailyLogId)).ToListAsync(ct);
            var versions = await StoredDocumentsAsync(revised, ct);
            foreach (var linesOfOneLog in lines.GroupBy(t => t.DailyLogId))
            {
                superseded.UnionWith(
                    Application.UseCases.Logs.Content.TaskLineSupersession.SupersededLineIds(
                        linesOfOneLog.Key, linesOfOneLog, versions.GetValueOrDefault(linesOfOneLog.Key) ?? []));
            }
        }

        _supersededLinesOfFarm[(Guid)farmId] = superseded;
        return superseded;
    }

    /// <summary>Bare lines, live ones only, when the farm is not known to the caller (an unknown crop cycle): looked up per call.</summary>
    private async Task<List<LogTask>> OnlyLiveLinesAsync(List<LogTask> tasks, CancellationToken ct)
    {
        if (tasks.Count == 0)
        {
            return tasks;
        }

        var logIds = tasks.Select(t => t.DailyLogId).Distinct().ToList();
        var revised = await db.DailyLogs
            .AsNoTracking()
            .Where(l => logIds.Contains(l.Id) && l.ContentVersion > 1)
            .Select(l => l.Id)
            .ToListAsync(ct);
        if (revised.Count == 0)
        {
            return tasks;
        }

        var versions = await StoredDocumentsAsync(revised, ct);
        var superseded = new HashSet<Guid>();
        foreach (var linesOfOneLog in tasks.Where(t => revised.Contains(t.DailyLogId)).GroupBy(t => t.DailyLogId))
        {
            superseded.UnionWith(
                Application.UseCases.Logs.Content.TaskLineSupersession.SupersededLineIds(
                    linesOfOneLog.Key, linesOfOneLog, versions.GetValueOrDefault(linesOfOneLog.Key) ?? []));
        }

        return superseded.Count == 0 ? tasks : tasks.Where(t => !superseded.Contains(t.Id)).ToList();
    }

    /// <summary>
    /// Every stored content document of each record, oldest first. Only a row whose <c>farm_id</c> is its record's own farm
    /// counts (doctrine E4, as <see cref="NewestLegitimateContents"/>). Untracked: the rows are append-only.
    /// </summary>
    private async Task<Dictionary<Guid, List<string>>> StoredDocumentsAsync(IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct)
    {
        var ids = dailyLogIds as IList<Guid> ?? dailyLogIds.ToList();
        var rows = await (
                from content in db.DailyLogContents.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking() on content.DailyLogId equals log.Id
                where ids.Contains(content.DailyLogId) && content.FarmId == log.FarmId
                orderby content.ContentVersion
                select new { content.DailyLogId, content.ContentVersion, content.DocumentJson })
            .ToListAsync(ct);
        return rows
            .GroupBy(r => r.DailyLogId)
            .ToDictionary(g => g.Key, g => g.OrderBy(r => r.ContentVersion).Select(r => r.DocumentJson).ToList());
    }

    public async Task<DailyLog?> GetDailyLogForChangeAsync(Guid dailyLogId, CancellationToken ct = default)
    {
        if (db.Database.IsRelational())
        {
            // Hold the row for the rest of this transaction: a second change to this log waits here, and reads the
            // version THIS change leaves behind. RLS still applies (the caller has set the farm scope).
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT 1 FROM ssf.daily_logs WHERE \"Id\" = {dailyLogId} FOR UPDATE", ct);

            // A copy read before the hold may be stale: re-read its columns now (the Include below adds any
            // verification event another writer appended meanwhile — they are append-only).
            var tracked = db.ChangeTracker.Entries<DailyLog>().FirstOrDefault(e => e.Entity.Id == dailyLogId);
            if (tracked is not null)
            {
                await tracked.ReloadAsync(ct);
            }
        }

        return await GetDailyLogByIdAsync(dailyLogId, ct);
    }

    public async Task<DailyLog?> GetDailyLogByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default)
    {
        return await WithLiveLinesAsync(
            await db.DailyLogs
                .Include(l => l.Tasks)
                .Include(l => l.VerificationEvents)
                .FirstOrDefaultAsync(l => l.IdempotencyKey == idempotencyKey, ct),
            ct);
    }

    // spec: dfes-companion-2026-07-11 (wave-1.5) — see IShramSafalRepository for why the
    // predicate is "no verification events at all" and not "reads Draft".
    //
    // TRACKED on purpose (no AsNoTracking, unlike the read-only pull queries): the caller
    // mutates these aggregates and commits them in its own unit of work, exactly as
    // GetDailyLogByIdAsync feeds VerifyLogHandler. VerificationEvents is Included because
    // TrySelfVerifyAsCreator folds it to decide whether the log is still in Draft — an
    // un-Included collection would fold to empty and read Draft for every log, including
    // ones a human had already disputed.
    public async Task<IReadOnlyList<DailyLog>> GetDailyLogsWithNoVerificationHistoryAsync(
        int limit, DateTime? afterCreatedAtUtc, Guid? afterId, CancellationToken ct = default)
    {
        if (limit <= 0)
        {
            return Array.Empty<DailyLog>();
        }

        var query = db.DailyLogs
            .Include(l => l.VerificationEvents)
            .Where(l => !l.VerificationEvents.Any());

        // KEYSET, not OFFSET. The candidate set shrinks underneath the walk (a repaired
        // log gains events and stops being a candidate), so a sliding OFFSET would step
        // over rows that moved up behind it. A (CreatedAtUtc, Id) cursor is stable against
        // that: it names the last row seen rather than a position. Both halves are used
        // together because CreatedAtUtc is not unique — the composite matches the
        // OrderBy/ThenBy below exactly, which is what makes the page boundary total.
        if (afterCreatedAtUtc is { } cursorCreatedAtUtc && afterId is { } cursorId)
        {
            query = query.Where(l =>
                l.CreatedAtUtc > cursorCreatedAtUtc
                || (l.CreatedAtUtc == cursorCreatedAtUtc && l.Id > cursorId));
        }

        return await query
            // Oldest day first: if an operator ever has to read the backfill's audit
            // rows in order, they should tell the farm's story forwards.
            .OrderBy(l => l.CreatedAtUtc)
            .ThenBy(l => l.Id)
            .Take(limit)
            .ToListAsync(ct);
    }

    public async Task AddCostEntryAsync(CostEntry costEntry, CancellationToken ct = default)
    {
        await db.CostEntries.AddAsync(costEntry, ct);
    }

    public async Task<CostEntry?> GetCostEntryByIdAsync(Guid costEntryId, CancellationToken ct = default)
    {
        return await db.CostEntries.FirstOrDefaultAsync(c => c.Id == costEntryId, ct);
    }

    // spec: plr-d10 lane BILL-1 — see IShramSafalRepository: the bill's row held for the rest of the transaction, re-read.
    public async Task<CostEntry?> GetCostEntryForChangeAsync(Guid costEntryId, CancellationToken ct = default)
    {
        if (db.Database.IsRelational())
        {
            // A second change to this bill waits here and reads the version THIS change leaves behind. RLS still applies
            // (the caller has set the farm scope).
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT 1 FROM ssf.cost_entries WHERE \"Id\" = {costEntryId} FOR UPDATE", ct);

            var tracked = db.ChangeTracker.Entries<CostEntry>().FirstOrDefault(e => e.Entity.Id == costEntryId);
            if (tracked is not null)
            {
                await tracked.ReloadAsync(ct);
            }
        }

        return await GetCostEntryByIdAsync(costEntryId, ct);
    }

    // lane BILL-1 fix round 1 (M2) — see IShramSafalRepository: every row held in id order, then re-read.
    public async Task<List<CostEntry>> GetCostEntriesForChangeAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
    {
        var ids = costEntryIds.Distinct().OrderBy(id => id).ToArray();
        if (ids.Length == 0)
        {
            return [];
        }

        if (db.Database.IsRelational())
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT 1 FROM ssf.cost_entries WHERE \"Id\" = ANY({ids}) ORDER BY \"Id\" FOR UPDATE", ct);

            foreach (var tracked in db.ChangeTracker.Entries<CostEntry>().Where(e => ids.Contains(e.Entity.Id)).ToList())
            {
                await tracked.ReloadAsync(ct);
            }
        }

        return await GetCostEntriesByIdsAsync(ids, ct);
    }

    public async Task AddCostEntryApprovalAsync(CostEntryApproval approval, CancellationToken ct = default)
    {
        await db.CostEntryApprovals.AddAsync(approval, ct);
    }

    public async Task<IReadOnlyList<CostEntryApproval>> GetCostEntryApprovalsAsync(
        IReadOnlyCollection<Guid> costEntryIds, CancellationToken ct = default)
    {
        var ids = costEntryIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.CostEntryApprovals
            .AsNoTracking()
            .Where(a => ids.Contains(a.CostEntryId))
            .OrderBy(a => a.ApprovedAtUtc)
            .ToListAsync(ct);
    }

    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2; founders D-92 / D-95) - see IShramSafalRepository. Append-only by
    // privilege: the app role holds SELECT and INSERT on ssf.input_identity_assertions, so there is no update or delete here.
    public async Task AddInputIdentityAssertionAsync(InputIdentityAssertion assertion, CancellationToken ct = default)
    {
        await db.InputIdentityAssertions.AddAsync(assertion, ct);
    }

    public async Task<InputIdentityAssertion?> GetInputIdentityAssertionByClientMutationIdAsync(
        Guid farmId, string clientMutationId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || string.IsNullOrWhiteSpace(clientMutationId))
        {
            return null;
        }

        var farm = new FarmId(farmId);
        return await db.InputIdentityAssertions
            .AsNoTracking()
            .FirstOrDefaultAsync(a => a.FarmId == farm && a.ClientMutationId == clientMutationId, ct);
    }

    public async Task<IReadOnlyList<InputIdentityAssertion>> GetLatestInputIdentityAssertionsForLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        if (dailyLogIds is null || dailyLogIds.Count == 0)
        {
            return [];
        }

        return await NewestLegitimateAssertions(db, dailyLogIds).ToListAsync(ct);
    }

    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT3, founder D-94) - see IShramSafalRepository. Same E4 join as the
    // newest-answer read: an answer counts only when its farm is its record's farm.
    public async Task<IReadOnlyList<InputIdentityAssertion>> GetInputIdentityAssertionsForLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        if (dailyLogIds is null || dailyLogIds.Count == 0)
        {
            return [];
        }

        var ids = dailyLogIds as IList<Guid> ?? dailyLogIds.ToList();
        return await (
                from answer in db.InputIdentityAssertions.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking()
                    on new { LogId = answer.DailyLogId, Farm = answer.FarmId }
                    equals new { LogId = log.Id, Farm = log.FarmId }
                where ids.Contains(answer.DailyLogId)
                orderby answer.AssertedAtUtc, answer.Id
                select answer)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<InputIdentityAssertion>> GetInputIdentityAssertionsGivenBetweenAsync(
        Guid farmId, DateTime fromUtc, DateTime toUtcExclusive, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty)
        {
            return [];
        }

        var farm = new FarmId(farmId);
        return await db.InputIdentityAssertions
            .AsNoTracking()
            .Where(a => a.FarmId == farm && a.AssertedAtUtc >= fromUtc && a.AssertedAtUtc < toUtcExclusive)
            .OrderBy(a => a.AssertedAtUtc)
            .ThenBy(a => a.Id)
            .ToListAsync(ct);
    }

    // spec: plr-d10 lane L8c-1 (founder D-24c) - see IShramSafalRepository.
    public async Task AddPlannedWorkAsync(PlannedWork work, CancellationToken ct = default)
    {
        await db.PlannedWork.AddAsync(work, ct);
    }

    public async Task<bool> TrySavePlannedWorkChangeAsync(CancellationToken ct = default)
    {
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            // Another change to the same row was saved first (xmin moved). Nothing of ours is kept: the tracked copies, and the
            // audit row staged with them, are dropped so no later save in this scope retries them.
            db.ChangeTracker.Clear();
            return false;
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation })
        {
            // Lane REM-1 fix round (review m1): two first-ever settings saves, or two marks of the same person, at once - the second hits the
            // primary key. Same answer as a lost race: nothing of ours is kept, the caller says "this was changed first".
            db.ChangeTracker.Clear();
            return false;
        }
    }

    public async Task<PlannedWork?> GetPlannedWorkByIdAsync(Guid id, CancellationToken ct = default)
    {
        if (id == Guid.Empty)
        {
            return null;
        }

        return await db.PlannedWork.Include(w => w.Plots).FirstOrDefaultAsync(w => w.Id == id, ct);
    }

    public async Task<List<PlannedWork>> GetPlannedWorkChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds).Select(id => new FarmId(id)).ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.PlannedWork
            .AsNoTracking()
            .Include(w => w.Plots)
            .Where(w => ids.Contains(w.FarmId) && w.ModifiedAtUtc > sinceUtc)
            .OrderBy(w => w.ModifiedAtUtc)
            .ThenBy(w => w.Id)
            .ToListAsync(ct);
    }

    public async Task<List<PlannedWork>> GetPlannedWorkLinkingLogAsync(Guid farmId, Guid dailyLogId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || dailyLogId == Guid.Empty)
        {
            return [];
        }

        if (!db.Database.IsRelational())
        {
            var farmKey = new FarmId(farmId);
            return (await db.PlannedWork.Include(w => w.Plots).Where(w => w.FarmId == farmKey).ToListAsync(ct))
                .Where(w => w.Links(dailyLogId))
                .ToList();
        }

        // The linked ids are converted arrays, so the match is made in SQL on the two columns (no index: one farm's rows under
        // its row security), and the tasks are then read tracked with their plot rows.
        var ids = await db.Database
            .SqlQuery<Guid>($"""
                SELECT w.id AS "Value" FROM ssf.planned_work w
                WHERE w.farm_id = {farmId}
                  AND ({dailyLogId} = ANY (w.linked_daily_log_ids)
                       OR EXISTS (SELECT 1 FROM ssf.planned_work_plots p
                                  WHERE p.planned_work_id = w.id AND p.farm_id = {farmId} AND {dailyLogId} = ANY (p.linked_daily_log_ids)))
                """)
            .ToListAsync(ct);
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.PlannedWork.Include(w => w.Plots).Where(w => ids.Contains(w.Id)).ToListAsync(ct);
    }

    public async Task<List<PlannedWork>> GetPlannedWorkBySourceLogAsync(Guid farmId, Guid dailyLogId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || dailyLogId == Guid.Empty)
        {
            return [];
        }

        var farmKey = new FarmId(farmId);
        return await db.PlannedWork.Include(w => w.Plots)
            .Where(w => w.FarmId == farmKey && w.SourceDailyLogId == dailyLogId)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyDictionary<Guid, string>> GetDisplayNamesAsync(IEnumerable<Guid> userIds, CancellationToken ct = default)
    {
        // No public.users directory without a relational provider (the in-memory hosts): no names, never an invented one.
        if (!db.Database.IsRelational())
        {
            return new Dictionary<Guid, string>();
        }

        return (await GetOperatorsByIdsAsync(userIds, ct))
            .Where(o => !string.IsNullOrWhiteSpace(o.DisplayName))
            .GroupBy(o => o.UserId)
            .ToDictionary(g => g.Key, g => g.First().DisplayName);
    }

    public async Task<IReadOnlyDictionary<Guid, ReminderAudiences>> GetReminderAudiencesAsync(
        IEnumerable<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds).Select(id => new FarmId(id)).ToList();
        if (ids.Count == 0)
        {
            return new Dictionary<Guid, ReminderAudiences>();
        }

        var settings = await db.ReminderSettings.AsNoTracking().Where(s => ids.Contains(s.FarmId)).ToListAsync(ct);
        var marks = await db.ReminderAlwaysShow.AsNoTracking().Where(m => ids.Contains(m.FarmId)).ToListAsync(ct);
        var result = new Dictionary<Guid, ReminderAudiences>();
        foreach (var id in ids)
        {
            var row = settings.FirstOrDefault(s => s.FarmId == id);
            var marked = marks.Where(m => m.FarmId == id).Select(m => m.UserId).ToHashSet();
            if (row is not null || marked.Count > 0)
            {
                result[id.Value] = new ReminderAudiences(row ?? ReminderSettings.Defaults(id), marked);
            }
        }

        return result;
    }

    public async Task<ReminderSettings?> GetReminderSettingsForChangeAsync(Guid farmId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty)
        {
            return null;
        }

        var key = new FarmId(farmId);
        return await db.ReminderSettings.FirstOrDefaultAsync(s => s.FarmId == key, ct);
    }

    public async Task AddReminderSettingsAsync(ReminderSettings settings, CancellationToken ct = default) =>
        await db.ReminderSettings.AddAsync(settings, ct);

    public async Task<List<ReminderAlwaysShow>> GetReminderAlwaysShowForChangeAsync(Guid farmId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty)
        {
            return [];
        }

        var key = new FarmId(farmId);
        return await db.ReminderAlwaysShow.Where(m => m.FarmId == key).ToListAsync(ct);
    }

    public async Task AddReminderAlwaysShowAsync(ReminderAlwaysShow mark, CancellationToken ct = default) =>
        await db.ReminderAlwaysShow.AddAsync(mark, ct);

    public void RemoveReminderAlwaysShow(ReminderAlwaysShow mark) => db.ReminderAlwaysShow.Remove(mark);

    public async Task<List<PlannedWork>> GetRemindersOfFarmForChangeAsync(Guid farmId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty)
        {
            return [];
        }

        var key = new FarmId(farmId);
        // A reminder: no assignee, or the maker himself (PlannedWork.IsReminder). Read the farm's rows and filter in memory: the
        // property is computed, one farm holds a few hundred tasks (the same scan GetPlannedWorkLinkingLogAsync makes).
        return (await db.PlannedWork.Include(w => w.Plots).Where(w => w.FarmId == key).ToListAsync(ct))
            .Where(w => w.IsReminder)
            .ToList();
    }

    public async Task<List<PlannedWork>> GetOpenPlannedWorkGivenToAsync(Guid farmId, Guid userId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || userId == Guid.Empty)
        {
            return [];
        }

        var key = new FarmId(farmId);
        // spec: r18-build-plan-2026-12-31 (F9) - the open work that stands on him: a handful of rows (tracked: one may be marked done).
        return await db.PlannedWork
            .Include(w => w.Plots)
            .Where(w => w.FarmId == key
                && w.AssigneeUserId == userId
                && w.Status != PlannedWorkStatus.Done
                && w.Status != PlannedWorkStatus.Cancelled)
            .ToListAsync(ct);
    }

    public async Task<List<InputIdentityAssertion>> GetInputIdentityAssertionsChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds).Select(id => new FarmId(id)).ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.InputIdentityAssertions
            .AsNoTracking()
            .Where(a => ids.Contains(a.FarmId) && a.AssertedAtUtc > sinceUtc)
            .OrderBy(a => a.AssertedAtUtc)
            .ThenBy(a => a.Id)
            .ToListAsync(ct);
    }

    /// <summary>
    /// lane IT2 - the newest answer of each item of these records, the speaker's and the check apart, chosen in SQL. A row
    /// counts only when its <c>farm_id</c> is its record's own farm (doctrine E4: the column is its own, FK checks bypass
    /// RLS), and that test runs BEFORE the newest is picked, so a mismatched row at a later time can never hide the
    /// newest legitimate one. Internal so a test can read the SQL it becomes.
    /// </summary>
    internal static IQueryable<InputIdentityAssertion> NewestLegitimateAssertions(
        ShramSafalDbContext db, IReadOnlyCollection<Guid> dailyLogIds)
    {
        var ids = dailyLogIds as IList<Guid> ?? dailyLogIds.ToList();
        return (
                from answer in db.InputIdentityAssertions.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking()
                    on new { LogId = answer.DailyLogId, Farm = answer.FarmId }
                    equals new { LogId = log.Id, Farm = log.FarmId }
                where ids.Contains(answer.DailyLogId)
                select answer)
            .GroupBy(answer => new { answer.DailyLogId, answer.InputEventId, answer.MixIndex, answer.IsCheck })
            .Select(versions => versions.OrderByDescending(answer => answer.AssertedAtUtc).ThenByDescending(answer => answer.Id).First());
    }

    // spec: pre-launch-repair L2b (R-1) — see IShramSafalRepository.
    public async Task<CostEntry?> FindCostEntryForReplayAsync(Guid costEntryId, CancellationToken ct = default)
    {
        return await db.CostEntries.AsNoTracking().FirstOrDefaultAsync(c => c.Id == costEntryId, ct);
    }

    public async Task<List<CostEntry>> GetCostEntriesByIdsAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
    {
        var ids = costEntryIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.CostEntries
            .Where(entry => ids.Contains(entry.Id))
            .ToListAsync(ct);
    }

    public async Task<List<CostEntry>> GetCostEntriesForDuplicateCheck(
        FarmId farmId,
        Guid? plotId,
        string category,
        DateTime since,
        CancellationToken ct = default)
    {
        return await db.CostEntries
            .Where(entry =>
                entry.FarmId == farmId &&
                entry.PlotId == plotId &&
                entry.CreatedAtUtc >= since)
            .OrderByDescending(entry => entry.CreatedAtUtc)
            .ToListAsync(ct);
    }

    /// <summary>
    /// DATA_PRINCIPLE_SPINE sub-phase 02.5 — returns active rows from
    /// <c>ssf.cost_categories</c> for the pull-sync reference projection.
    /// </summary>
    public async Task<List<CostCategory>> GetCostCategoriesAsync(CancellationToken ct = default)
    {
        return await db.CostCategories
            .AsNoTracking()
            .Where(c => c.IsActive)
            .ToListAsync(ct);
    }

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 1) - one feature-flag row by name (<c>ssf.feature_flags</c> is global and
    /// RLS-exempt, so it reads the same under any tenant context); <c>null</c> when there is no row.
    /// </summary>
    public async Task<FeatureFlag?> GetFeatureFlagAsync(string flagName, CancellationToken ct = default)
    {
        return await db.FeatureFlags
            .AsNoTracking()
            .FirstOrDefaultAsync(f => f.FlagName == flagName, ct);
    }

    public async Task AddFinanceCorrectionAsync(FinanceCorrection correction, CancellationToken ct = default)
    {
        await db.FinanceCorrections.AddAsync(correction, ct);
    }

    public async Task AddDayLedgerAsync(DayLedger dayLedger, CancellationToken ct = default)
    {
        await db.DayLedgers.AddAsync(dayLedger, ct);
    }

    public async Task<DayLedger?> GetDayLedgerByIdAsync(Guid dayLedgerId, CancellationToken ct = default)
    {
        return await db.DayLedgers
            .Include(x => x.Allocations)
            .FirstOrDefaultAsync(x => x.Id == dayLedgerId, ct);
    }

    public async Task<DayLedger?> GetDayLedgerBySourceCostEntryIdAsync(Guid costEntryId, CancellationToken ct = default)
    {
        return await db.DayLedgers
            .Include(x => x.Allocations)
            .FirstOrDefaultAsync(x => x.SourceCostEntryId == costEntryId, ct);
    }

    public async Task<List<DayLedger>> GetDayLedgersForFarm(
        Guid farmId,
        DateOnly from,
        DateOnly to,
        CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);

        return await db.DayLedgers
            .AsNoTracking()
            .Include(x => x.Allocations)
            .Where(x =>
                x.FarmId == typedFarmId &&
                x.LedgerDate >= from &&
                x.LedgerDate <= to)
            .OrderBy(x => x.LedgerDate)
            .ThenBy(x => x.CreatedAtUtc)
            .ToListAsync(ct);
    }

    /// <summary>
    /// DFES (dfes-companion-2026-07-11) — the ONE locked aggregate read. Filters to the
    /// caller's farm (RLS + this Where) and orders by local_date for the Phase-3 fold.
    /// </summary>
    public async Task<IReadOnlyList<ShramSafal.Domain.Dfes.DailyRichnessAggregate>> GetDailyRichnessAggregatesForFarmAsync(
        Guid farmId, CancellationToken ct = default)
    {
        return await db.DailyRichnessAggregates
            .AsNoTracking()
            .Where(x => x.FarmId == farmId)
            .OrderBy(x => x.LocalDate)
            .ToListAsync(ct);
    }

    // ── DFES (dfes-companion-2026-07-11) daily richness derivation ─────────────
    // spec: dfes-companion-2026-07-11 — .Include(l => l.Tasks) so
    // DailyRichnessDerivationService's persisted-work fallback (a log with no
    // usable AI-job JSON root) can see the log's real LogTask rows instead of
    // an empty navigation. Mirrors the existing .Include(l => l.Tasks) pattern
    // already used by GetDailyLogByIdAsync / GetDailyLogsChangedSinceAsync above.
    public async Task<IReadOnlyList<DailyLog>> GetDailyLogsForFarmDateAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        return await WithLiveLinesAsync(
            await db.DailyLogs
                .AsNoTracking()
                .Include(l => l.Tasks)
                .Include(l => l.VerificationEvents) // lane IT3a (D-46): the streak reads each record's confirmation
                .Where(l => l.FarmId == typedFarmId && l.LogDate == localDate)
                .OrderBy(l => l.Id)
                .ToListAsync(ct),
            ct);
    }

    // spec: D-205 (register S4) — see the port: the farm's records over SEVERAL plots that name this one, on these days.
    public async Task<IReadOnlyList<DailyLog>> GetMultiPlotLogsNamingPlotAsync(
        Guid farmId, Guid plotId, IReadOnlyCollection<DateOnly> days, CancellationToken ct = default)
    {
        if (days.Count == 0)
        {
            return [];
        }

        var typedFarmId = new FarmId(farmId);
        var wanted = days.Distinct().ToList();
        return await db.DailyLogs
            .AsNoTracking()
            .Where(l => l.FarmId == typedFarmId
                && l.Scope == DailyLogScope.MultiPlot
                && wanted.Contains(l.LogDate)
                && EF.Property<List<Guid>>(l, "_plotIds").Contains(plotId))
            .OrderBy(l => l.Id)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<Domain.Farms.ObservationEvent>> GetObservationEventsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        if (dailyLogIds.Count == 0)
        {
            return Array.Empty<Domain.Farms.ObservationEvent>();
        }

        return await db.ObservationEvents
            .AsNoTracking()
            .Where(o => dailyLogIds.Contains(o.DailyLogId))
            .ToListAsync(ct);
    }

    // wave-3.5, Ruling 3 — the day's system weather, mirroring the ObservationEvent
    // read above exactly: EXISTS-join child keyed by plain DailyLogId, no-tracking
    // because the scorer only inspects it, empty id set short-circuited so we never
    // emit `IN ()`. ssf.weather_stamps has been written since 20260630040851 and read
    // by nothing until now.
    public async Task<IReadOnlyList<Domain.Farms.WeatherStamp>> GetWeatherStampsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => dailyLogIds.Count == 0
            ? Array.Empty<Domain.Farms.WeatherStamp>()
            : await db.WeatherStamps.AsNoTracking()
                .Where(w => dailyLogIds.Contains(w.DailyLogId)).ToListAsync(ct);

    // ── the rest of the day's PERSISTED spine (task-7, 2026-08-13) ─────────────
    // Same shape as the ObservationEvent read above: EXISTS-join children keyed
    // by plain DailyLogId, read NO-TRACKING because the scorer only inspects
    // them. Empty id set short-circuits so we never emit `IN ()`.

    public async Task<IReadOnlyList<Domain.Farms.IrrigationEntry>> GetIrrigationEntriesForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => dailyLogIds.Count == 0
            ? Array.Empty<Domain.Farms.IrrigationEntry>()
            : await db.IrrigationEntries.AsNoTracking()
                .Where(x => dailyLogIds.Contains(x.DailyLogId)).ToListAsync(ct);

    public async Task<IReadOnlyList<Domain.Farms.MachineryUsage>> GetMachineryUsagesForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => dailyLogIds.Count == 0
            ? Array.Empty<Domain.Farms.MachineryUsage>()
            : await db.MachineryUsages.AsNoTracking()
                .Where(x => dailyLogIds.Contains(x.DailyLogId)).ToListAsync(ct);

    public async Task<IReadOnlyList<Domain.Farms.DisturbanceEvent>> GetDisturbanceEventsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => dailyLogIds.Count == 0
            ? Array.Empty<Domain.Farms.DisturbanceEvent>()
            : await db.DisturbanceEvents.AsNoTracking()
                .Where(x => dailyLogIds.Contains(x.DailyLogId)).ToListAsync(ct);

    public async Task<Domain.Dfes.DailyRichnessAggregate?> GetDailyRichnessAggregateAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
        => await db.DailyRichnessAggregates
            // READ-ONLY. The result is DETACHED — mutating it (ApplyDerivation) and
            // calling SaveChangesAsync emits NO UPDATE, silently and without error.
            // Any read-modify-write caller must use
            // GetDailyRichnessAggregateForUpdateAsync below instead.
            .AsNoTracking()
            .FirstOrDefaultAsync(a => a.FarmId == farmId && a.LocalDate == localDate, ct);

    // FIX (dfes-companion-2026-07-11) — TRACKED twin of the read above, for the
    // recompute read-modify-write path. Identical query, deliberately WITHOUT
    // .AsNoTracking() so ApplyDerivation + SaveChangesAsync actually persists.
    public async Task<Domain.Dfes.DailyRichnessAggregate?> GetDailyRichnessAggregateForUpdateAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
        => await db.DailyRichnessAggregates
            .FirstOrDefaultAsync(a => a.FarmId == farmId && a.LocalDate == localDate, ct);

    public async Task AddDailyRichnessAggregateAsync(
        Domain.Dfes.DailyRichnessAggregate aggregate, CancellationToken ct = default)
    {
        await db.DailyRichnessAggregates.AddAsync(aggregate, ct);
    }

    public void RemoveDailyRichnessAggregate(Domain.Dfes.DailyRichnessAggregate aggregate)
        => db.DailyRichnessAggregates.Remove(aggregate);

    public async Task AddQuestionEventAsync(ShramSafal.Domain.Dfes.QuestionEvent e, CancellationToken ct = default)
        => await db.QuestionEvents.AddAsync(e, ct);

    // wave-4.2 — the two append-only consent ledgers. Staged, never committed here: the
    // handler flushes both in one SaveChanges so a tap can never leave one record behind.
    public async Task AddTermsAcceptanceEventAsync(
        ShramSafal.Domain.Consent.TermsAcceptanceEvent e, CancellationToken ct = default)
        => await db.TermsAcceptanceEvents.AddAsync(e, ct);

    public async Task AddConsentGrantEventAsync(
        ShramSafal.Domain.Consent.ConsentGrantEvent e, CancellationToken ct = default)
        => await db.ConsentGrantEvents.AddAsync(e, ct);

    // B1 (2026-08-27) — the idempotency reads behind LinkConsentGateToUserHandler.
    //
    // NO-TRACKING: the caller needs the existing row's id to hand back, nothing more, and
    // both tables are append-only by privilege so nothing here is ever mutated.
    //
    // Keyed on (user_id, pre_registration_session_id, event_type). The event type is part
    // of the key on purpose: ssf.terms_acceptance_events also holds TERMS_ACCEPTED rows,
    // and a signed-in re-acceptance writes one carrying BOTH a user id and the same
    // session id. Omitting the type would make an in-app re-acceptance look like a
    // completed link and suppress the linking row entirely — the exact orphaning this
    // whole change exists to close, reintroduced through the back door.
    //
    // RLS already restricts these rows to the caller (the linking row has a user_id, so
    // the self policy admits it); the explicit user_id predicate is defence in depth, and
    // it is what makes the query correct if it is ever run under a wider scope.
    //
    // Oldest first: if a race ever produced two, the first one written is the link.
    public async Task<ShramSafal.Domain.Consent.TermsAcceptanceEvent?> FindTermsAcceptanceLinkAsync(
        Guid userId, string preRegistrationSessionId, CancellationToken ct = default)
        => await db.TermsAcceptanceEvents
            .AsNoTracking()
            .Where(e => e.UserId == userId
                && e.PreRegistrationSessionId == preRegistrationSessionId
                && e.EventType == ShramSafal.Domain.Consent.TermsAcceptanceEvent.TermsAcceptanceLinkedEventType)
            .OrderBy(e => e.RecordedAtUtc)
            .FirstOrDefaultAsync(ct);

    // plr-d10 I25 (founder D-13) — the GRANTED notice acceptance that names this person:
    // his newest acceptance of the notice IN FORCE when there is one, otherwise his newest of
    // any version. Preferring the current version means a later tick on an old APK (another
    // phone, older notice) cannot make /consent/me look as if he never accepted the current
    // notice — which would re-ask him. Runs under the caller's RLS identity (the self-only
    // policy); the explicit user_id predicate is defence in depth, as above.
    public async Task<ShramSafal.Domain.Consent.TermsAcceptanceEvent?> GetLatestNoticeAcceptanceAsync(
        Guid userId, CancellationToken ct = default)
    {
        if (userId == Guid.Empty)
        {
            return null;
        }

        var granted = db.TermsAcceptanceEvents
            .AsNoTracking()
            .Where(e => e.UserId == userId
                && e.Status == ShramSafal.Domain.Consent.ConsentRecordStatus.Granted);

        var current = ShramSafal.Domain.Consent.CurrentConsentWording.NoticeVersion;
        return await granted
                .Where(e => e.NoticeVersion == current)
                .OrderByDescending(e => e.RecordedAtUtc)
                .FirstOrDefaultAsync(ct)
            ?? await granted
                .OrderByDescending(e => e.RecordedAtUtc)
                .FirstOrDefaultAsync(ct);
    }

    public async Task<ShramSafal.Domain.Consent.ConsentGrantEvent?> FindConsentGrantLinkAsync(
        Guid userId, string preRegistrationSessionId, CancellationToken ct = default)
        => await db.ConsentGrantEvents
            .AsNoTracking()
            .Where(e => e.UserId == userId
                && e.PreRegistrationSessionId == preRegistrationSessionId
                && e.EventType == ShramSafal.Domain.Consent.ConsentGrantEvent.CoreConsentLinkedEventType)
            .OrderBy(e => e.RecordedAtUtc)
            .FirstOrDefaultAsync(ct);

    public async Task<IReadOnlyList<ShramSafal.Domain.Dfes.QuestionEvent>> GetRecentQuestionEventsForFarmAsync(
        Guid farmId, DateTime sinceUtc, CancellationToken ct = default)
        => await db.QuestionEvents
            .AsNoTracking()
            .Where(q => q.FarmId == farmId && q.CreatedAtUtc >= sinceUtc)
            .OrderByDescending(q => q.CreatedAtUtc)
            .ToListAsync(ct);

    // wave-3.3, Ruling 1 — the idempotency read behind RecordQuestionEventHandler.
    // NO-TRACKING: the caller only needs the existing row's Id to hand back, and the
    // table is append-only by privilege, so nothing here is ever mutated. RLS already
    // scopes the row set to the tenant; the handler membership-checks in addition, so
    // this deliberately keys on (daily_log_id, question_key) only — exactly the columns
    // ux_question_events_log_question constrains, so the read and the index can never
    // disagree about what "already asked" means.
    public async Task<ShramSafal.Domain.Dfes.QuestionEvent?> FindQuestionEventAsync(
        Guid dailyLogId, string questionKey, CancellationToken ct = default)
        => await db.QuestionEvents
            .AsNoTracking()
            .FirstOrDefaultAsync(q => q.DailyLogId == dailyLogId && q.QuestionKey == questionKey, ct);

    // Part 03 B4 — the product-purpose answers of these records (keys "product.purpose:{slot}:{event}"), skips excluded, oldest
    // first. RLS scopes the rows to the tenant; the reader checks each row's farm against its record's (E4).
    public async Task<IReadOnlyList<ShramSafal.Domain.Dfes.QuestionEvent>> GetProductPurposeAnswersForLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        if (dailyLogIds.Count == 0)
        {
            return [];
        }

        var ids = dailyLogIds.Distinct().ToList();
        return await db.QuestionEvents
            .AsNoTracking()
            .Where(q => q.DailyLogId != null && ids.Contains(q.DailyLogId.Value)
                && q.QuestionKey.StartsWith(ShramSafal.Domain.Inputs.ProductPurpose.StoredKeyPrefix)
                && q.Skipped != true)
            .OrderBy(q => q.CreatedAtUtc).ThenBy(q => q.Id)
            .ToListAsync(ct);
    }

    // task-3 (2026-08-14), founder ruling A. question_events carries no local_date, so the
    // day is a half-open UTC window (FarmLocalDay — the SAME rule the handler and the
    // derivation service use; a second one here would credit the wrong day). ShownAtUtc is
    // nullable, and CreatedAtUtc is the fallback the handler also derives from, so the two
    // sides agree row-for-row.
    public async Task<IReadOnlyList<Domain.Dfes.AnsweredGap>> GetAnsweredGapsAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
    {
        var (startUtc, endUtcExclusive) = Domain.Dfes.FarmLocalDay.UtcWindow(localDate);

        var rows = await db.QuestionEvents
            .AsNoTracking()
            .Where(e => e.FarmId == farmId
                        // A skip yields nothing — the contract AnsweredGap's own docstring
                        // states. TryFrom cannot enforce it (it never sees the flag), so the
                        // exclusion lives HERE, at the read, rather than in the question
                        // handler's recompute guard: this way EVERY recompute path honours
                        // it, including the daily-log ones that never look at a command.
                        // A dismissal carrying text is contradictory data the shipped client
                        // cannot produce; if one ever lands, it must still score nothing.
                        && e.Skipped != true
                        && (e.ShownAtUtc ?? e.CreatedAtUtc) >= startUtc
                        && (e.ShownAtUtc ?? e.CreatedAtUtc) < endUtcExclusive)
            .Select(e => new { e.QuestionKey, e.Response })
            .ToListAsync(ct);

        var gaps = new List<Domain.Dfes.AnsweredGap>();
        foreach (var r in rows)
        {
            // TryFrom is the ONLY constructor used here: it enforces the gap-key and
            // non-empty-answer rules and upper-cases the dimension the extractor matches
            // on. Rehydrating an AnsweredGap straight from the column would silently
            // credit nothing (casing) or credit silence.
            if (Domain.Dfes.AnsweredGap.TryFrom(r.QuestionKey, r.Response, localDate, out var gap))
            {
                gaps.Add(gap);
            }
        }

        return gaps;
    }

    public async Task AddAttachmentAsync(Attachment attachment, CancellationToken ct = default)
    {
        await db.Attachments.AddAsync(attachment, ct);
    }

    public async Task<Attachment?> GetAttachmentByIdAsync(Guid attachmentId, CancellationToken ct = default)
    {
        return await db.Attachments.FirstOrDefaultAsync(a => a.Id == attachmentId, ct);
    }

    // See IShramSafalRepository: the photo's row held for the rest of the transaction, re-read.
    public async Task<Attachment?> GetAttachmentForChangeAsync(Guid attachmentId, CancellationToken ct = default)
    {
        if (db.Database.IsRelational())
        {
            // A second upload of this photo waits here and reads it as THIS upload leaves it. RLS still applies (the caller
            // has set the farm scope).
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT 1 FROM ssf.attachments WHERE \"Id\" = {attachmentId} FOR UPDATE", ct);

            // A copy read before the hold may be stale (the authorization gate read it): re-read its columns now.
            var tracked = db.ChangeTracker.Entries<Attachment>().FirstOrDefault(e => e.Entity.Id == attachmentId);
            if (tracked is not null)
            {
                await tracked.ReloadAsync(ct);
                return tracked.State == EntityState.Detached ? null : tracked.Entity;
            }
        }

        return await GetAttachmentByIdAsync(attachmentId, ct);
    }

    public async Task<List<Attachment>> GetAttachmentsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default)
    {
        var normalizedType = entityType.Trim();
        return await db.Attachments
            .AsNoTracking()
            .Where(a => a.LinkedEntityId == entityId && a.LinkedEntityType == normalizedType)
            .OrderBy(a => a.CreatedAtUtc)
            .ToListAsync(ct);
    }

    public async Task AddPriceConfigAsync(PriceConfig config, CancellationToken ct = default)
    {
        await db.PriceConfigs.AddAsync(config, ct);
    }

    public async Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
    {
        await db.AuditEvents.AddAsync(auditEvent, ct);
    }

    public async Task AddScheduleTemplateAsync(ScheduleTemplate template, CancellationToken ct = default)
    {
        await db.ScheduleTemplates.AddAsync(template, ct);
    }

    // spec: plr-d10 lane L8b-1 Task 5 — no Include of Stages: the EF map ignores it (ScheduleTemplateConfiguration), and
    // including it threw before the first row was read, so every clone / edit / publish answered 500.
    // spec: plr-d10 lane SCH-A (Task 1) - the stored stage rows are included (StageRows is a mapped collection; `Stages` is
    // only its ordered projection), so a copy-on-write edit and a clone carry the stages.
    public async Task<ScheduleTemplate?> GetScheduleTemplateByIdAsync(Guid templateId, CancellationToken ct = default) =>
        await db.ScheduleTemplates
            .Include(t => t.Activities)
            .Include(t => t.StageRows)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == templateId, ct);

    // spec: plr-d10 schedule slice 3 (carry-over 1) - the same row WITH its task-format tasks and challenges, so a copy or a next version carries them.
    public async Task<ScheduleTemplate?> GetScheduleTemplateWithTasksByIdAsync(Guid templateId, CancellationToken ct = default) =>
        await db.ScheduleTemplates
            .Include(t => t.Activities)
            .Include(t => t.StageRows)
            .Include(t => t.Tasks)
            .Include(t => t.Challenges)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == templateId, ct);

    // spec: plr-d10 schedule slice 3 - which versions hold a task (one read; the listing does not load the tasks themselves). Under row security: a version
    // whose tasks the reader may not see reads as holding none, which is the answer he may have.
    public async Task<IReadOnlySet<Guid>> GetScheduleTemplateIdsWithTasksAsync(IReadOnlyCollection<Guid> templateIds, CancellationToken ct = default)
    {
        if (templateIds.Count == 0)
        {
            return new HashSet<Guid>();
        }

        var ids = templateIds.Distinct().ToList();
        var found = await db.ScheduleTasks
            .AsNoTracking()
            .Where(t => ids.Contains(t.ScheduleTemplateId))
            .Select(t => t.ScheduleTemplateId)
            .Distinct()
            .ToListAsync(ct);
        return found.ToHashSet();
    }

    public async Task AddScheduleCheckAsync(ScheduleCheck check, CancellationToken ct = default)
    {
        await db.ScheduleChecks.AddAsync(check, ct);
    }

    public async Task<IReadOnlyList<ScheduleCheck>> GetScheduleChecksAsync(
        IReadOnlyCollection<Guid> scheduleTemplateIds, CancellationToken ct = default)
    {
        if (scheduleTemplateIds.Count == 0)
        {
            return [];
        }

        var ids = scheduleTemplateIds.Distinct().ToArray();
        return await db.ScheduleChecks
            .AsNoTracking()
            .Where(c => ids.Contains(c.ScheduleTemplateId))
            .OrderBy(c => c.CheckedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<bool> HasActiveOwnerMembershipAsync(Guid userId, CancellationToken ct = default)
    {
        var typedUserId = new UserId(userId);
        return await db.FarmMemberships
            .AnyAsync(m => m.UserId == typedUserId
                && m.Status == MembershipStatus.Active
                && (int)m.Role >= (int)AppRole.SecondaryOwner, ct);
    }

    public async Task<List<ScheduleTemplate>> GetScheduleLineageAsync(Guid rootTemplateId, CancellationToken ct = default) =>
        await db.ScheduleTemplates
            .Where(t => t.Id == rootTemplateId || t.DerivedFromTemplateId == rootTemplateId)
            .ToListAsync(ct);

    public async Task<List<ScheduleTemplate>> GetScheduleTemplatesAsync(CancellationToken ct = default)
    {
        return await db.ScheduleTemplates
            .AsNoTracking()
            .Include(t => t.Activities)
            .Include(t => t.StageRows)
            .AsSplitQuery()
            .OrderBy(t => t.Name)
            .ThenBy(t => t.Stage)
            .ToListAsync(ct);
    }

    public async Task AddPlannedActivitiesAsync(IEnumerable<PlannedActivity> plannedActivities, CancellationToken ct = default)
    {
        await db.PlannedActivities.AddRangeAsync(plannedActivities, ct);
    }

    public async Task<PlannedActivity?> GetPlannedActivityByIdAsync(Guid id, CancellationToken ct = default) =>
        await db.PlannedActivities.FirstOrDefaultAsync(a => a.Id == id, ct);

    public async Task<List<PlannedActivity>> GetPlannedActivitiesByCropCycleIdAsync(Guid cropCycleId, CancellationToken ct = default)
    {
        return await db.PlannedActivities
            .Where(p => p.CropCycleId == cropCycleId)
            .OrderBy(p => p.PlannedDate)
            .ThenBy(p => p.ActivityName)
            .ToListAsync(ct);
    }

    /// <summary>
    /// Every <see cref="LogTask"/> executed against one crop cycle.
    ///
    /// <para><b>LABOUR_PHASE2 P2.3 (landmine L6).</b> Until Phase 2 every daily
    /// log named a crop cycle, so <c>log.CropCycleId == cropCycleId</c> was the
    /// whole answer. A <c>MultiPlot</c> or <c>Farm</c> scoped log carries
    /// <c>crop_cycle_id IS NULL</c> BY DESIGN — the farmer named no single plot,
    /// so there is no one cycle to name — and the old filter therefore made its
    /// tasks vanish from every consumer of this method:
    /// <c>EvaluateComplianceHandler</c>, <c>ComputePlannedVsExecutedDeltaHandler</c>
    /// and <c>GetAttentionBoardHandler</c>. All three feed CompareEngine, so the
    /// farmer would be told he had failed to do work he had actually done — a
    /// fabricated breach, `P4`, on three surfaces.</para>
    ///
    /// <para><b>How a plot-less log is attributed, and why that is not
    /// over-counting.</b> A plot-less log joins a cycle when all three hold:
    /// it belongs to the same FARM; the cycle's plot is actually covered by it
    /// (<c>Farm</c> covers every plot; <c>MultiPlot</c> covers exactly the plots
    /// in <c>plot_ids</c> — never "all of them"); and its <c>log_date</c> falls
    /// inside the cycle's own window, which is what stops last season's work
    /// being counted as this season's. The cycle id is the time bound for a
    /// plot-scoped log; the cycle's dates are the only honest equivalent when
    /// there is no cycle id. No plot, cycle or sentinel is invented anywhere:
    /// the log is matched by what it already says.</para>
    ///
    /// <para>Quantities are unaffected: <c>CompareEngine</c> de-duplicates
    /// executed activity types before comparing, so including a farm-wide spray
    /// can make a planned spray MATCH, and can never make it count twice
    /// (`P7`).</para>
    /// </summary>
    public async Task<List<LogTask>> GetExecutedTasksByCropCycleIdAsync(Guid cropCycleId, CancellationToken ct = default)
    {
        var cycle = await db.CropCycles
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Id == cropCycleId, ct);

        if (cycle is null)
        {
            // Unknown cycle: nothing to attribute a plot-less log to. Behaviour
            // identical to Labour V1.
            return await OnlyLiveLinesAsync(
                await (
                    from task in db.LogTasks
                    join log in db.DailyLogs on task.DailyLogId equals log.Id
                    where log.CropCycleId == cropCycleId
                    select task)
                    .ToListAsync(ct),
                ct);
        }

        var cycleFarmId = cycle.FarmId;
        var cyclePlotId = cycle.PlotId;
        var cycleStart = cycle.StartDate;
        var cycleEnd = cycle.EndDate;
        // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, founder rule) - work told for the WHOLE FARM while this plot's land
        // was being made ready is not moved onto the plot: a farm-wide record counts here from the crop's day 1 only (none while
        // there is no day 1). A record that NAMES this plot keeps the season's window, preparation included.
        var farmWideFrom = cycle.DayOne ?? DateOnly.MaxValue;

        var executed = await (
            from task in db.LogTasks
            join log in db.DailyLogs on task.DailyLogId equals log.Id
            where
                // (a) the log names this cycle — the Labour V1 predicate, untouched
                log.CropCycleId == cropCycleId
                // (b) the log names no cycle because it names no single plot
                || (log.CropCycleId == null
                    && log.FarmId == cycleFarmId
                    && log.LogDate >= cycleStart
                    && (cycleEnd == null || log.LogDate <= cycleEnd)
                    && ((log.Scope == DailyLogScope.Farm && log.LogDate >= farmWideFrom)
                        || (log.Scope != DailyLogScope.Farm && EF.Property<List<Guid>>(log, "_plotIds").Contains(cyclePlotId))))
            select task)
            .ToListAsync(ct);
        // plr-d10 register G25 (D-204) - a record whose "which plot" is not answered is done on no plot's season yet.
        return await OnlyDecidedPlaceLinesAsync(cycleFarmId, await OnlyLiveLinesOfFarmAsync(cycleFarmId, executed, ct), ct);
    }

    public async Task<List<CostEntry>> GetCostEntriesAsync(DateOnly? fromDate, DateOnly? toDate, CancellationToken ct = default)
    {
        var query = db.CostEntries.AsQueryable();

        if (fromDate is not null)
        {
            query = query.Where(c => c.EntryDate >= fromDate.Value);
        }

        if (toDate is not null)
        {
            query = query.Where(c => c.EntryDate <= toDate.Value);
        }

        return await query
            .OrderBy(c => c.EntryDate)
            .ThenBy(c => c.CreatedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
    {
        var ids = costEntryIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.FinanceCorrections
            .Where(c => ids.Contains(c.CostEntryId))
            .OrderBy(c => c.CorrectedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<Farm>> GetFarmsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.Farms
            .AsNoTracking()
            .Where(f => f.ModifiedAtUtc > sinceUtc)
            .OrderBy(f => f.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<Farm>> GetFarmsChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.Farms
            .AsNoTracking()
            .Where(f => ids.Contains((Guid)f.Id) && f.ModifiedAtUtc > sinceUtc)
            .OrderBy(f => f.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<Plot>> GetPlotsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.Plots
            .AsNoTracking()
            .Where(p => p.ModifiedAtUtc > sinceUtc)
            .OrderBy(p => p.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<Plot>> GetPlotsChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.Plots
            .AsNoTracking()
            .Where(p => ids.Contains((Guid)p.FarmId) && p.ModifiedAtUtc > sinceUtc)
            .OrderBy(p => p.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<CropCycle>> GetCropCyclesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.CropCycles
            .AsNoTracking()
            .Where(c => c.ModifiedAtUtc > sinceUtc)
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<CropCycle>> GetCropCyclesChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.CropCycles
            .AsNoTracking()
            .Where(c => ids.Contains((Guid)c.FarmId) && c.ModifiedAtUtc > sinceUtc)
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<DailyLog>> GetDailyLogsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await WithLiveLinesAsync(
            await db.DailyLogs
                .AsNoTracking()
                .Include(l => l.Tasks)
                .Include(l => l.VerificationEvents)
                .Where(l => l.ModifiedAtUtc > sinceUtc)
                .OrderBy(l => l.ModifiedAtUtc)
                .ToListAsync(ct),
            ct);
    }

    public async Task<List<DailyLog>> GetDailyLogsChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await WithLiveLinesAsync(
            await db.DailyLogs
                .AsNoTracking()
                .Include(l => l.Tasks)
                .Include(l => l.VerificationEvents)
                .Where(l => ids.Contains((Guid)l.FarmId) && l.ModifiedAtUtc > sinceUtc)
                .OrderBy(l => l.ModifiedAtUtc)
                .ToListAsync(ct),
            ct);
    }

    public async Task<List<CostEntry>> GetCostEntriesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.CostEntries
            .AsNoTracking()
            .Where(c => c.ModifiedAtUtc > sinceUtc)
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<CostEntry>> GetCostEntriesChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.CostEntries
            .AsNoTracking()
            .Where(c => ids.Contains((Guid)c.FarmId) && c.ModifiedAtUtc > sinceUtc)
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<FinanceCorrection>> GetFinanceCorrectionsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.FinanceCorrections
            .AsNoTracking()
            .Where(c => c.ModifiedAtUtc > sinceUtc)
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<FinanceCorrection>> GetFinanceCorrectionsChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.FinanceCorrections
            .AsNoTracking()
            .Where(c => c.ModifiedAtUtc > sinceUtc)
            .Where(c => db.CostEntries.Any(entry =>
                entry.Id == c.CostEntryId &&
                ids.Contains((Guid)entry.FarmId)))
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<DayLedger>> GetDayLedgersChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.DayLedgers
            .AsNoTracking()
            .Include(x => x.Allocations)
            .Where(x => x.ModifiedAtUtc > sinceUtc)
            .OrderBy(x => x.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<DayLedger>> GetDayLedgersChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.DayLedgers
            .AsNoTracking()
            .Include(x => x.Allocations)
            .Where(x => ids.Contains((Guid)x.FarmId) && x.ModifiedAtUtc > sinceUtc)
            .OrderBy(x => x.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<PriceConfig>> GetPriceConfigsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.PriceConfigs
            .AsNoTracking()
            .Where(c => c.ModifiedAtUtc > sinceUtc)
            .OrderBy(c => c.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<PlannedActivity>> GetPlannedActivitiesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.PlannedActivities
            .AsNoTracking()
            .Where(a => a.ModifiedAtUtc > sinceUtc)
            .OrderBy(a => a.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<PlannedActivity>> GetPlannedActivitiesChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.PlannedActivities
            .AsNoTracking()
            .Where(a => a.ModifiedAtUtc > sinceUtc)
            .Where(a => db.CropCycles.Any(cycle =>
                cycle.Id == a.CropCycleId &&
                ids.Contains((Guid)cycle.FarmId)))
            .OrderBy(a => a.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<Attachment>> GetAttachmentsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.Attachments
            .AsNoTracking()
            .Where(a =>
                a.CreatedAtUtc > sinceUtc ||
                a.ModifiedAtUtc > sinceUtc ||
                (a.UploadedAtUtc.HasValue && a.UploadedAtUtc.Value > sinceUtc) ||
                (a.FinalizedAtUtc.HasValue && a.FinalizedAtUtc.Value > sinceUtc))
            .OrderBy(a => a.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<Attachment>> GetAttachmentsChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.Attachments
            .AsNoTracking()
            .Where(a =>
                ids.Contains((Guid)a.FarmId) &&
                (a.CreatedAtUtc > sinceUtc ||
                 a.ModifiedAtUtc > sinceUtc ||
                 (a.UploadedAtUtc.HasValue && a.UploadedAtUtc.Value > sinceUtc) ||
                 (a.FinalizedAtUtc.HasValue && a.FinalizedAtUtc.Value > sinceUtc)))
            .OrderBy(a => a.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<AuditEvent>> GetAuditEventsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default)
    {
        return await db.AuditEvents
            .AsNoTracking()
            .Where(a => a.OccurredAtUtc > sinceUtc)
            .OrderBy(a => a.OccurredAtUtc)
            .ToListAsync(ct);
    }

    // §P0.2 — farm-scoped changed-since audit read. The `!a.FarmId.HasValue ||`
    // disjunct that used to lead this predicate was one of the three places the
    // same hole was written (the other two: the pull handler's filter and the
    // p_tenant_audit_events USING clause). It admitted every NULL-farm row —
    // the cross-farm ones — to every caller, whatever farms they asked for.
    // Nothing in production calls this today: the pull no longer reads the
    // ledger. It is kept, and kept tight, so that a future caller that DOES
    // reach for a farm-scoped audit slice gets farm rows and nothing else.
    public async Task<List<AuditEvent>> GetAuditEventsChangedSinceAsync(IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];

        return await db.AuditEvents
            .AsNoTracking()
            .Where(a => a.OccurredAtUtc > sinceUtc)
            .Where(a => a.FarmId.HasValue && ids.Contains(a.FarmId.Value))
            .OrderBy(a => a.OccurredAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<AuditEvent>> GetAuditEventsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default)
    {
        var normalizedEntityType = entityType.Trim();
        return await db.AuditEvents
            .AsNoTracking()
            .Where(a => a.EntityId == entityId && a.EntityType == normalizedEntityType)
            .OrderBy(a => a.OccurredAtUtc)
            .ToListAsync(ct);
    }

    public Task<int> CountAuditEventsByActorAsync(
        Guid farmId, Guid actorUserId, string entityType, string action,
        DateTime fromUtc, DateTime toUtcExclusive, CancellationToken ct = default) =>
        db.AuditEvents
            .AsNoTracking()
            .Where(a =>
                a.FarmId == farmId &&
                (Guid)a.ActorUserId == actorUserId &&
                a.EntityType == entityType &&
                a.Action == action &&
                a.OccurredAtUtc >= fromUtc &&
                a.OccurredAtUtc < toUtcExclusive)
            .CountAsync(ct);

    public async Task<IReadOnlyList<AuditEvent>> GetAuditEventsForFarmByActionsAsync(
        Guid farmId, IReadOnlyCollection<string> actions, CancellationToken ct = default) =>
        actions.Count == 0
            ? []
            : await db.AuditEvents
                .AsNoTracking()
                .Where(a => a.FarmId == farmId && actions.Contains(a.Action))
                .ToListAsync(ct);

    // spec: plr-d10 register G69 — narrowed in SQL: only this farm's rows of this action that name the id leave the database
    // (the farm and the action are found by ix_audit_events_farm_id_action).
    public async Task<IReadOnlyList<AuditEvent>> GetAuditEventsForFarmByActionNamingAsync(
        Guid farmId, string action, Guid mentioned, CancellationToken ct = default)
    {
        var named = mentioned.ToString("D");
        return await db.AuditEvents
            .AsNoTracking()
            .Where(a => a.FarmId == farmId && a.Action == action && a.Payload.Contains(named))
            .ToListAsync(ct);
    }

    // spec: plr-d10 register G37 — narrowed in SQL: only this farm's money corrections that named another entry.
    public async Task<IReadOnlyList<AuditEvent>> GetSamePurchaseMarkRowsAsync(Guid farmId, CancellationToken ct = default) =>
        await db.AuditEvents
            .AsNoTracking()
            .Where(a => a.FarmId == farmId && a.EntityType == "CostEntry" && a.Action == "Corrected"
                && a.Payload.Contains("duplicateOfCostEntryId"))
            .ToListAsync(ct);

    public async Task<IReadOnlyList<AuditEvent>> GetAuditEventsForFarmByActionsAsync(
        Guid farmId, IReadOnlyCollection<string> actions, DateTime sinceUtc, int limit, CancellationToken ct = default) =>
        actions.Count == 0 || limit <= 0
            ? []
            : await db.AuditEvents
                .AsNoTracking()
                .Where(a => a.FarmId == farmId && actions.Contains(a.Action) && a.OccurredAtUtc >= sinceUtc)
                .OrderByDescending(a => a.OccurredAtUtc)
                .Take(limit)
                .ToListAsync(ct);

    public async Task<List<AuditEvent>> GetAuditEventsForFarmAsync(
        Guid farmId,
        DateOnly from,
        DateOnly to,
        int limit,
        int offset,
        CancellationToken ct = default)
    {
        var fromUtc = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var toExclusiveUtc = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        return await db.AuditEvents
            .AsNoTracking()
            .Where(a =>
                a.FarmId == farmId &&
                a.OccurredAtUtc >= fromUtc &&
                a.OccurredAtUtc < toExclusiveUtc)
            .OrderByDescending(a => a.OccurredAtUtc)
            .Skip(Math.Max(0, offset))
            .Take(Math.Clamp(limit, 1, 1000))
            .ToListAsync(ct);
    }

    public async Task<List<Guid>> GetFarmIdsForUserAsync(Guid userId, CancellationToken ct = default)
    {
        var ownedFarmIds = await db.Farms
            .AsNoTracking()
            .Where(f => (Guid)f.OwnerUserId == userId)
            .Select(f => (Guid)f.Id)
            .ToListAsync(ct);

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, BN-1) — the farms whose DATA this person
        // may pull: owned, or an ACTIVE seat. A typed-code join request (PendingApproval) must
        // download nothing of the farm until the owner approves it.
        var membershipFarmIds = await db.FarmMemberships
            .AsNoTracking()
            .Where(m => (Guid)m.UserId == userId && m.Status == MembershipStatus.Active)
            .Select(m => (Guid)m.FarmId)
            .ToListAsync(ct);

        return ownedFarmIds
            .Concat(membershipFarmIds)
            .Distinct()
            .ToList();
    }

    public async Task<List<MyFarmProjection>> GetMyFarmsAsync(Guid userId, CancellationToken ct = default)
    {
        // /shramsafal/farms/mine is skip-listed in TenantTransactionMiddleware →
        // admin-elevated → the interceptor injects NO GUC AND the middleware opens
        // NO transaction. RlsIdentityScope (the ONE shared helper) opens the
        // transaction that `set_config(..., is_local: true)` needs — Postgres scopes
        // the setting to the current transaction — and sets `agrisync.user_id`
        // through a PARAMETERISED call. The interceptor is in admin no-op mode here,
        // so it does not rewrite these commands: the helper's GUC is authoritative.
        var (farms, memberships) = await RlsIdentityScope.RunAsUserAsync(
            db,
            userId,
            async token =>
            {
                // RLS (p_user_select_farms) filters to the caller's owned +
                // active-member farms — no WHERE needed.
                var scopedFarms = await db.Farms.AsNoTracking().ToListAsync(token);

                var scopedMemberships = await db.FarmMemberships
                    .AsNoTracking()
                    .Where(m => (Guid)m.UserId == userId
                        && m.Status != MembershipStatus.Revoked && m.Status != MembershipStatus.Exited)
                    .ToListAsync(token);

                return (scopedFarms, scopedMemberships);
            },
            ct);

        var seatByFarm = memberships
            .GroupBy(m => (Guid)m.FarmId)
            .ToDictionary(g => g.Key, g => g.First());

        return farms.Select(f =>
        {
            var farmId = (Guid)f.Id;
            var isRegistrant = (Guid)f.OwnerUserId == userId;
            seatByFarm.TryGetValue(farmId, out var seat);
            AppRole? role = seat is not null
                ? seat.Role
                : (isRegistrant ? AppRole.PrimaryOwner : (AppRole?)null);
            // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — this list is "not ended", so it can
            // hold a PendingApproval request; the status says so (the registrant always has
            // access, whatever his own seat row says — the same shortcut every gate applies).
            var status = isRegistrant || seat is null ? MembershipStatus.Active : seat.Status;
            // spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — a paused person is told WHY (the
            // owner's written reason); no other status carries one to the person.
            var reason = status == MembershipStatus.Suspended ? seat?.StatusReason : null;
            // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V1-A) — a waiting request says when it
            // was made (its own GrantedAtUtc, as the owner's team list shows it), for the joiner's 2-day "own farm" offer.
            var requestedAt = status == MembershipStatus.PendingApproval ? seat?.GrantedAtUtc : null;
            return new MyFarmProjection(farmId, f.Name, f.FarmCode, (Guid)f.OwnerAccountId, role, status, reason, requestedAt);
        }).ToList();
    }

    public async Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(
        IEnumerable<Guid> userIds,
        CancellationToken ct = default)
    {
        var ids = userIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (ids.Count == 0)
        {
            return [];
        }

        if (!db.Database.IsRelational())
        {
            return ids
                .Select(id => new SyncOperatorDto(id, $"Operator {id:N}"[..17], "WORKER"))
                .OrderBy(op => op.DisplayName, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        // Task 24 (spec: 2026-08-28-labour-v2-release-1) — ONE batched round
        // trip for all ids, not one SqlQueryRaw per id. This method's own
        // SIGNATURE already looked batched (a list of ids in, one list out);
        // the per-id `foreach` below it was the audit's "one separate
        // database round trip per person simply to resolve display names" —
        // hidden a layer under GetLabourDataHandler (whose own per-person
        // loop makes zero repository calls) and under PullSyncChangesHandler,
        // which calls this SAME method on every sync pull. `= ANY(@ids)`
        // mirrors UserDirectoryService.GetDisplayNamesAsync's established
        // pattern for a batched cross-schema (public.*) read from this
        // DbContext.
        //
        // RLS is unaffected: public.users carries no policy (global
        // directory), and public.memberships' `p_user_memberships` policy
        // (`user_id = current_setting('agrisync.user_id')`) is evaluated PER
        // ROW by Postgres regardless of whether the driving id list has one
        // id or many — batching the ids does not change which rows the LEFT
        // JOIN (or the policy guarding it) can see. No `limit 1` is needed
        // here (unlike the old per-id query): `IX_memberships_user_id_app_id`
        // is a UNIQUE index on (user_id, app_id) WHERE is_revoked = false, so
        // the join can never produce more than one membership row per user.
        // spec: plr-d10 pilot lane IDENT (S3) - and the two names of his own identity card (public.user_identity_profiles). ONLY name_mr and
        // name_en: his Farmer ID, village, taluka, district and PIN are his alone (CTO ruling on founder question 1 = A), and an architecture
        // test pins that this reader selects nothing else of that table. A person who never saved a card has no row: both stay null.
        var rows = await db.Database
            .SqlQueryRaw<OperatorDirectoryRow>(
                """
                select
                    u."Id" as "UserId",
                    u.display_name as "DisplayName",
                    case lower(coalesce(m.role, 'worker'))
                        when 'primaryowner' then 'PRIMARY_OWNER'
                        when 'secondaryowner' then 'SECONDARY_OWNER'
                        when 'mukadam' then 'MUKADAM'
                        else 'WORKER'
                    end as "Role",
                    idp.name_mr as "NameMr",
                    idp.name_en as "NameEn"
                from public.users u
                left join public.memberships m
                    on m.user_id = u."Id"
                    and m.app_id = 'shramsafal'
                    and m.is_revoked = false
                left join public.user_identity_profiles idp
                    on idp.user_id = u."Id"
                where u."Id" = ANY(@ids)
                """,
                new Npgsql.NpgsqlParameter("ids", ids.ToArray()))
            .ToListAsync(ct);

        return rows
            .Select(row => new SyncOperatorDto(row.UserId, row.DisplayName, row.Role, row.NameMr, row.NameEn))
            .OrderBy(op => op.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    public async Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        var isOwner = await db.Farms
            .AsNoTracking()
            .AnyAsync(f => f.Id == typedFarmId && f.OwnerUserId == typedUserId, ct);
        if (isOwner)
        {
            return true;
        }

        // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, BN-1) — a member is an ACTIVE seat. A
        // PendingApproval request or a Suspended seat is a relationship, not access.
        return await db.FarmMemberships
            .AsNoTracking()
            .AnyAsync(
                membership => membership.FarmId == typedFarmId &&
                              membership.UserId == typedUserId &&
                              membership.Status == MembershipStatus.Active,
                ct);
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, BN-1) — the ACCESS gate (push, REST farm
    // scope, the pipeline's EnsureIsFarmMember): owner, or an ACTIVE seat.
    public Task<(bool IsMember, Guid OwnerAccountId)> GetFarmMembershipForTenantAsync(
        Guid farmId,
        Guid userId,
        CancellationToken ct = default)
        => ReadFarmMembershipForTenantAsync(farmId, userId, activeOnly: true, ct);

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — the RELATIONSHIP read: owner, or any seat
    // that has not ended. Only the self-exit scope uses it, so a person can always withdraw a
    // pending request or leave a paused seat (see the port).
    public Task<(bool IsMember, Guid OwnerAccountId)> GetFarmMembershipRelationshipForTenantAsync(
        Guid farmId,
        Guid userId,
        CancellationToken ct = default)
        => ReadFarmMembershipForTenantAsync(farmId, userId, activeOnly: false, ct);

    private async Task<(bool IsMember, Guid OwnerAccountId)> ReadFarmMembershipForTenantAsync(
        Guid farmId,
        Guid userId,
        bool activeOnly,
        CancellationToken ct)
    {
        // DATA_PRINCIPLE_SPINE 03.2 — Owner shortcut first so a farm's
        // declared OwnerUserId resolves to its OwnerAccountId in one
        // round-trip even when the membership row is absent (matches the
        // semantic of IsUserMemberOfFarmAsync above).
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        var ownerHit = await db.Farms
            .AsNoTracking()
            .Where(f => f.Id == typedFarmId && f.OwnerUserId == typedUserId)
            .Select(f => (Guid?)f.OwnerAccountId.Value)
            .FirstOrDefaultAsync(ct);
        if (ownerHit is Guid ownerAccount)
        {
            return (true, ownerAccount);
        }

        // owner_account_id was added to ssf.farm_memberships by migration
        // 20260516120000_AddOwnerAccountIdToFarmMemberships but is not on
        // the FarmMembership domain entity (kept stable for that migration
        // per its own rationale comment). Read it via raw SQL.
        // Status enum: 1=PendingOtpClaim, 2=PendingApproval, 3=Active,
        // 4=Suspended, 5=Revoked, 6=Exited (see MembershipStatus enum).
        // Two fixed statements, never a spliced predicate.
        var membershipOwner = activeOnly
            ? await db.Database
                .SqlQueryRaw<Guid?>(
                    """
                    SELECT owner_account_id AS "Value"
                    FROM ssf.farm_memberships
                    WHERE farm_id = {0}
                      AND user_id = {1}
                      AND status = 3
                    LIMIT 1
                    """,
                    farmId,
                    userId)
                .FirstOrDefaultAsync(ct)
            : await db.Database
                .SqlQueryRaw<Guid?>(
                    """
                    SELECT owner_account_id AS "Value"
                    FROM ssf.farm_memberships
                    WHERE farm_id = {0}
                      AND user_id = {1}
                      AND status NOT IN (5, 6)
                    LIMIT 1
                    """,
                    farmId,
                    userId)
                .FirstOrDefaultAsync(ct);

        return membershipOwner is Guid mappedOwner
            ? (true, mappedOwner)
            : (false, Guid.Empty);
    }

    public async Task<(bool IsActiveMember, Guid OwnerAccountId)> GetActiveFarmMembershipForTenantAsync(
        Guid farmId,
        Guid userId,
        CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || userId == Guid.Empty)
        {
            return (false, Guid.Empty);
        }

        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        // The farm row is the single source of the owner account. A farm the caller
        // cannot see under RLS (or that does not exist) yields null -> not a member.
        var farm = await db.Farms
            .AsNoTracking()
            .Where(f => f.Id == typedFarmId)
            .Select(f => new { OwnerUserId = f.OwnerUserId, OwnerAccountId = f.OwnerAccountId.Value })
            .FirstOrDefaultAsync(ct);
        if (farm is null || farm.OwnerAccountId == Guid.Empty)
        {
            return (false, Guid.Empty);
        }

        if (farm.OwnerUserId == typedUserId)
        {
            return (true, farm.OwnerAccountId);
        }

        var isActive = await db.FarmMemberships
            .AsNoTracking()
            .AnyAsync(
                m => m.FarmId == typedFarmId &&
                     m.UserId == typedUserId &&
                     m.Status == MembershipStatus.Active,
                ct);

        return isActive ? (true, farm.OwnerAccountId) : (false, Guid.Empty);
    }

    public async Task<int> CountActivePrimaryOwnersAsync(Guid farmId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);

        var membershipOwners = await db.FarmMemberships
            .AsNoTracking()
            .CountAsync(m => m.FarmId == typedFarmId
                && m.Status == MembershipStatus.Active
                && m.Role == AppRole.PrimaryOwner, ct);

        // Fallback for seeded farms: the declared Farm.OwnerUserId also
        // counts as a PrimaryOwner, even if no explicit membership row
        // exists. This mirrors the fallback in GetUserRoleForFarmAsync.
        if (membershipOwners == 0)
        {
            var hasDeclaredOwner = await db.Farms
                .AsNoTracking()
                .AnyAsync(f => f.Id == typedFarmId, ct);
            return hasDeclaredOwner ? 1 : 0;
        }

        return membershipOwners;
    }

    // --- Schedule domain (Phase 3) -----------------------------------------------------

    public async Task AddCropScheduleTemplateAsync(CropScheduleTemplate template, CancellationToken ct = default)
    {
        await db.CropScheduleTemplates.AddAsync(template, ct);
    }

    public async Task<CropScheduleTemplate?> GetCropScheduleTemplateByIdAsync(
        ScheduleTemplateId templateId,
        CancellationToken ct = default)
    {
        return await db.CropScheduleTemplates
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == templateId.Value, ct);
    }

    public async Task<List<CropScheduleTemplate>> GetCropScheduleTemplatesForCropAsync(
        string cropKey,
        string? regionCode,
        CancellationToken ct = default)
    {
        var normalizedCrop = cropKey.Trim().ToLowerInvariant();
        var normalizedRegion = string.IsNullOrWhiteSpace(regionCode)
            ? null
            : regionCode.Trim().ToLowerInvariant();

        return await db.CropScheduleTemplates
            .AsNoTracking()
            .Where(t => t.CropKey == normalizedCrop
                        && (normalizedRegion == null || t.RegionCode == normalizedRegion)
                        && t.IsPublished)
            .OrderBy(t => t.TemplateKey)
            .ToListAsync(ct);
    }

    public async Task AddScheduleSubscriptionAsync(ScheduleSubscription subscription, CancellationToken ct = default)
    {
        await db.ScheduleSubscriptions.AddAsync(subscription, ct);
    }

    public async Task<ScheduleSubscription?> GetScheduleSubscriptionByIdAsync(
        ScheduleSubscriptionId subscriptionId,
        CancellationToken ct = default)
    {
        return await db.ScheduleSubscriptions
            .FirstOrDefaultAsync(s => s.Id == subscriptionId.Value, ct);
    }

    public async Task<List<ScheduleSubscription>> GetActiveScheduleSubscriptionsAsync(
        Guid plotId,
        Guid cropCycleId,
        CancellationToken ct = default)
    {
        // spec: plr-d10 lane L8b-3 - keyed on the plot-season (plot, crop cycle), NOT on crop_key: crop_key is the cycle's crop name,
        // so one cycle has one key except after a crop rename, and a followed schedule must not drop out of sight then.
        // TRACKED (as the single read it replaces was, lane L8b-1): migrate / abandon / complete change a row's state and save it. Read
        // untracked, the state change was never written.
        return await db.ScheduleSubscriptions
            .Where(s => s.PlotId == plotId
                        && s.CropCycleId == cropCycleId
                        && s.State == ScheduleSubscriptionState.Active)
            .OrderBy(s => s.Slot == null)
            .ThenBy(s => s.Slot)
            .ThenBy(s => s.AdoptedAtUtc)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);
    }

    public async Task<List<ScheduleSubscription>> GetActiveScheduleSubscriptionsOfFarmsAsync(
        IEnumerable<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds).Select(id => new FarmId(id)).ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.ScheduleSubscriptions
            .AsNoTracking()
            .Where(s => ids.Contains(s.FarmId) && s.State == ScheduleSubscriptionState.Active)
            .ToListAsync(ct);
    }

    public async Task<List<ScheduleSubscription>> GetScheduleSubscriptionsChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds).Select(id => new FarmId(id)).ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        // spec: plr-d10 lane L8b-2 - a row has two clocks: when it was adopted and when its state last changed (migrated,
        // abandoned, completed). Either one after the cursor sends it. UNTRACKED: the pull only reads.
        return await db.ScheduleSubscriptions
            .AsNoTracking()
            .Where(s => ids.Contains(s.FarmId)
                        && (s.AdoptedAtUtc > sinceUtc || (s.StateChangedAtUtc != null && s.StateChangedAtUtc > sinceUtc)))
            .OrderBy(s => s.AdoptedAtUtc)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);
    }

    public async Task<List<CropCycle>> GetCropCyclesOfFarmsByIdsAsync(
        IEnumerable<Guid> farmIds, IReadOnlyCollection<Guid> cropCycleIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0 || cropCycleIds.Count == 0)
        {
            return [];
        }

        var wanted = cropCycleIds.ToList();
        return await db.CropCycles
            .AsNoTracking()
            .Where(c => ids.Contains((Guid)c.FarmId) && wanted.Contains(c.Id))
            .ToListAsync(ct);
    }

    public async Task AddScheduleMigrationEventAsync(ScheduleMigrationEvent migrationEvent, CancellationToken ct = default)
    {
        await db.ScheduleMigrationEvents.AddAsync(migrationEvent, ct);
    }

    public async Task SaveChangesAsync(CancellationToken ct = default)
    {
        _supersededLinesOfFarm.Clear(); // a save may have revised a record: the farm-wide live-line lookup is made afresh
        _openPlaceLogsOfFarm.Clear(); // and may have answered or moved one whose place was open
        await db.SaveChangesAsync(ct);
    }

    public async Task<bool> TrySaveNewMembershipAsync(CancellationToken ct = default)
    {
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (IsUniqueViolationOn(ex, "ix_farm_memberships_farm_user_nonterminal"))
        {
            // Lost the double-tap race. Discard everything this unit staged (membership + audit)
            // so a later SaveChanges cannot replay the doomed INSERTs.
            foreach (var entry in db.ChangeTracker.Entries()
                         .Where(e => e.State == EntityState.Added).ToList())
            {
                entry.State = EntityState.Detached;
            }

            return false;
        }
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — see IShramSafalRepository.
    public async Task<Farm?> GetFarmByJoinCodeAsync(string normalizedFarmCode, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(normalizedFarmCode))
        {
            return null;
        }

        return await db.Farms
            .AsNoTracking()
            .FirstOrDefaultAsync(f => f.FarmCode == normalizedFarmCode, ct);
    }

    /// <summary>
    /// spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — where <see cref="EnsureFarmCodeAsync"/> and
    /// <see cref="SaveNewFarmAsync"/> draw a code from. Always <see cref="FarmCode.New"/> in
    /// production; internal and settable ONLY so a real-Postgres test can force the rare collision
    /// with another farm's code and prove the redraw really runs inside the request transaction
    /// (<c>JoinByCodeRealPostgresTests</c>). Nothing outside tests sets it.
    /// </summary>
    internal Func<string> DrawFarmCode { get; set; } = FarmCode.New;

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — see IShramSafalRepository.
    public async Task<string> EnsureFarmCodeAsync(Farm farm, DateTime utcNow, CancellationToken ct = default)
    {
        if (!string.IsNullOrWhiteSpace(farm.FarmCode))
        {
            return farm.FarmCode;
        }

        // A farm handed in un-tracked would take the code in memory and never write it — the
        // blank QR code again, now with a success behind it. Attach before changing it.
        if (db.Entry(farm).State == EntityState.Detached)
        {
            db.Farms.Attach(farm);
        }

        // Drawn again on the rare collision with another farm's code (FarmCodeAssignment).
        await FarmCodeAssignment.SaveWithFreshFarmCodeAsync(db, farm, utcNow, DrawFarmCode, ct);
        return farm.FarmCode!;
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1, M3) — see IShramSafalRepository. The farm was
    // added through this repository (AddFarmAsync), so it is tracked as Added on this context.
    public Task SaveNewFarmAsync(Farm farm, DateTime utcNow, CancellationToken ct = default)
        => FarmCodeAssignment.SaveWithFreshFarmCodeAsync(db, farm, utcNow, DrawFarmCode, ct);

    internal static bool IsUniqueViolationOn(DbUpdateException ex, string constraintName)
    {
        for (Exception? inner = ex; inner is not null; inner = inner.InnerException)
        {
            if (inner.GetType().Name != "PostgresException")
            {
                continue;
            }

            var sqlState = inner.GetType().GetProperty("SqlState")?.GetValue(inner) as string;
            var constraint = inner.GetType().GetProperty("ConstraintName")?.GetValue(inner) as string;
            if (string.Equals(sqlState, "23505", StringComparison.Ordinal)
                && string.Equals(constraint, constraintName, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    // --- CEI Phase 1 §4.4 -----------------------------------------------------------------

    public async Task<int> GetDisputedLogCountForPlotAsync(Guid plotId, CancellationToken ct = default)
    {
        // spec: D-205 (register S4) — a record over several plots (plot_id NULL by design) is disputed on EACH of their cards.
        var logs = await db.DailyLogs
            .Where(l => l.PlotId == plotId
                || (l.Scope == DailyLogScope.MultiPlot && EF.Property<List<Guid>>(l, "_plotIds").Contains(plotId)))
            .Include(l => l.VerificationEvents)
            .ToListAsync(ct);

        var disputed = logs.Where(l => l.CurrentVerificationStatus == VerificationStatus.Disputed).ToList();

        // plr-d10 register G25 (D-204) - a dispute on a record whose "which plot" is not answered is on no plot's card yet.
        var undecided = new HashSet<Guid>();
        foreach (var farm in disputed.Select(l => l.FarmId).Distinct().ToList())
        {
            undecided.UnionWith(await OpenPlaceLogsOfFarmAsync(farm, ct));
        }

        return disputed.Count(l => !undecided.Contains(l.Id));
    }

    // --- CEI Phase 3 §4.6 -----------------------------------------------------------------

    public async Task<List<DailyLog>> GetDailyLogsByFarmAsync(FarmId farmId, CancellationToken ct = default)
    {
        return await db.DailyLogs
            .Where(l => l.FarmId == farmId)
            .Include(l => l.VerificationEvents)
            .OrderBy(l => l.LogDate)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<DailyLog>> GetDailyLogsBySourceAiJobAsync(FarmId farmId, Guid aiJobId, CancellationToken ct = default) =>
        await db.DailyLogs
            .AsNoTracking()
            .Where(l => l.FarmId == farmId && l.SourceAiJobId == aiJobId)
            .ToListAsync(ct);

    public async Task<IReadOnlyList<DailyLog>> GetDailyLogsForFarmByIdsAsync(FarmId farmId, IReadOnlyCollection<Guid> ids, CancellationToken ct = default)
    {
        if (ids.Count == 0) return [];
        return await db.DailyLogs
            .AsNoTracking()
            .Where(l => l.FarmId == farmId && ids.Contains(l.Id))
            .Include(l => l.VerificationEvents)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<DailyLog>> GetDailyLogsWithTasksForFarmByIdsAsync(FarmId farmId, IReadOnlyCollection<Guid> ids, CancellationToken ct = default)
    {
        if (ids.Count == 0) return [];
        return await WithLiveLinesAsync(
            await db.DailyLogs
                .AsNoTracking()
                .Where(l => l.FarmId == farmId && ids.Contains(l.Id))
                .Include(l => l.Tasks)
                .Include(l => l.VerificationEvents)
                .ToListAsync(ct),
            ct);
    }

    public async Task<List<PlannedActivity>> GetPlannedActivitiesForFarmSinceAsync(FarmId farmId, DateOnly sinceDate, CancellationToken ct = default)
    {
        // Get all crop cycle IDs for the farm first, then query planned activities
        var cropCycleIds = await db.CropCycles
            .Where(c => c.FarmId == farmId)
            .Select(c => c.Id)
            .ToListAsync(ct);

        if (cropCycleIds.Count == 0) return [];

        return await db.PlannedActivities
            .Where(a => cropCycleIds.Contains(a.CropCycleId) && a.PlannedDate >= sinceDate && a.RemovedAtUtc == null)
            .ToListAsync(ct);
    }

    public async Task<List<LogTask>> GetLogTasksForFarmSinceAsync(FarmId farmId, DateOnly sinceDate, CancellationToken ct = default)
    {
        return await OnlyLiveLinesOfFarmAsync(
            farmId,
            await (
                from task in db.LogTasks
                join log in db.DailyLogs on task.DailyLogId equals log.Id
                where log.FarmId == farmId && log.LogDate >= sinceDate
                select task
            ).ToListAsync(ct),
            ct);
    }

    public async Task<List<Guid>> GetAllActiveFarmIdsAsync(CancellationToken ct = default)
    {
        return await db.FarmMemberships
            .Where(m => m.Status == MembershipStatus.Active)
            .Select(m => (Guid)m.FarmId)
            .Distinct()
            .ToListAsync(ct);
    }

    // --- CEI Phase 4 §4.8 (Work Trust Ledger) ------------------------------------------

    public async Task AddJobCardAsync(JobCard jobCard, CancellationToken ct = default)
    {
        await db.JobCards.AddAsync(jobCard, ct);
    }

    public async Task<JobCard?> GetJobCardByIdAsync(Guid jobCardId, CancellationToken ct = default)
    {
        return await db.JobCards.FindAsync([jobCardId], ct);
    }

    public async Task<List<JobCard>> GetJobCardsByLinkedDailyLogIdAsync(Guid dailyLogId, CancellationToken ct = default)
    {
        return await db.JobCards
            .Where(j => j.LinkedDailyLogId == dailyLogId)
            .ToListAsync(ct);
    }

    public async Task<JobCard?> GetJobCardByLinkedDailyLogIdAsync(Guid dailyLogId, CancellationToken ct = default)
    {
        return await db.JobCards
            .FirstOrDefaultAsync(j => j.LinkedDailyLogId == dailyLogId, ct);
    }

    public async Task<List<JobCard>> GetJobCardsForFarmAsync(
        FarmId farmId, JobCardStatus? statusFilter, CancellationToken ct = default)
    {
        var query = db.JobCards.Where(j => j.FarmId == farmId);
        if (statusFilter.HasValue)
            query = query.Where(j => j.Status == statusFilter.Value);
        return await query.OrderByDescending(j => j.CreatedAtUtc).ToListAsync(ct);
    }

    public async Task<List<JobCard>> GetJobCardsForWorkerAsync(
        UserId workerUserId, CancellationToken ct = default)
    {
        return await db.JobCards
            .Where(j => j.AssignedWorkerUserId == workerUserId)
            .OrderByDescending(j => j.PlannedDate)
            .ToListAsync(ct);
    }

    public async Task<List<JobCard>> GetJobCardsChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var farmIdSet = farmIds.Select(id => new FarmId(id)).ToHashSet();
        return await db.JobCards
            .Where(j => farmIdSet.Contains(j.FarmId) && j.ModifiedAtUtc > sinceUtc)
            .ToListAsync(ct);
    }

    public Task<WorkerMetricsDto> GetWorkerMetricsAsync(
        UserId workerUserId, IReadOnlyCollection<Guid> scopedFarmIds, DateTime since30d, CancellationToken ct = default)
    {
        // For now return zeroed metrics — ReliabilityScore computation from DB queries
        // is deferred to a dedicated read-model in a future phase.
        //
        // spec: dfes-companion-2026-07-11 (wave-4.4) — WHEN YOU BUILD THAT READ-MODEL:
        // scopedFarmIds is not advisory, and it is no longer nullable precisely so that
        // "every farm this worker has ever worked" cannot be expressed by omission. It is
        // the set of farms the caller was PERMITTED (WorkerRecordAccess.PermittedFarmIds),
        // and a query here must filter on it. An empty set means no farms, never "all".
        //
        // Note also what these zeros mean for tier 3: nothing in this method is derived
        // from anything, so ReliabilityScore is not a real number today. Do not let it
        // become a portable reputation until it is.
        //
        // spec: plr-d10 lane PRV fix pass 1 (M4) — and LogCount30d (or any count built here) must count only
        // the records the CALLER may see (RecordVisibility / RecordAudienceRule): a count over a record kept
        // from him tells him it exists. Today nothing is counted, so nothing leaks.
        return Task.FromResult(new WorkerMetricsDto(0, 0, 0, 0, 0, 0, 0));
    }

    // --- Labour Management read-model (Task 1.2, spec: 2026-07-13-labour-attendance-approval-design) ---

    public async Task<List<FarmMembership>> GetFarmMembershipsAsync(FarmId farmId, CancellationToken ct = default)
    {
        return await db.FarmMemberships
            .AsNoTracking()
            .Where(m => m.FarmId == farmId)
            .OrderBy(m => m.GrantedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<List<(CostEntry CostEntry, Guid? AssignedWorkerUserId)>> GetLabourPayoutCostEntriesWithJobCardAsync(
        FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default)
    {
        // Decision 3a (2026-07-19, spec: 2026-07-13-labour-attendance-approval-design):
        // दिलं = ALL labour money paid out, not just job-card settlements.
        // "labour" on the wire is exactly the two CostCategoryId codes
        // labour_payout + labour_misc (CostCategory.ts / _shared.zod.ts) — the
        // same pair the frontend's mapCategory() buckets into "Labour" for the
        // finance page. Widening this filter (rather than adding a second
        // query) keeps ONE derivation for both categories.
        //
        // Task 9 (spec: 2026-08-28-labour-v2-release-1) — the date window. Both
        // bounds are INCLUSIVE and either may be null (unbounded), so the
        // all-time window emits exactly the predicate this method carried
        // before the window existed. Pushed to SQL rather than filtered in the
        // handler because (farm_id, entry_date) is already indexed and a
        // "today" view must not drag years of rows into memory to discard them.
        // RLS is unchanged and still the outer gate: the ambient per-request
        // transaction's agrisync.farm_id GUC scopes ss.cost_entries exactly as
        // it does for every sibling read here — the farm_id predicate below is
        // the same defence-in-depth filter the original carried, not the
        // tenant boundary.
        var entries = await db.CostEntries
            .Where(c => c.FarmId == farmId && (c.CategoryId == "labour_payout" || c.CategoryId == "labour_misc"))
            .Where(c => (fromDate == null || c.EntryDate >= fromDate.Value)
                && (toDateInclusive == null || c.EntryDate <= toDateInclusive.Value))
            .OrderBy(c => c.EntryDate)
            .ToListAsync(ct);

        if (entries.Count == 0)
        {
            return [];
        }

        var jobCardIds = entries
            .Where(e => e.JobCardId.HasValue)
            .Select(e => e.JobCardId!.Value)
            .Distinct()
            .ToList();

        var workerByJobCardId = jobCardIds.Count == 0
            ? []
            : await db.JobCards
                .Where(j => jobCardIds.Contains(j.Id))
                .Select(j => new { j.Id, j.AssignedWorkerUserId })
                .ToDictionaryAsync(
                    x => x.Id,
                    x => x.AssignedWorkerUserId.HasValue ? (Guid?)x.AssignedWorkerUserId.Value.Value : null,
                    ct);

        return entries
            .Select(e => (
                e,
                e.JobCardId.HasValue && workerByJobCardId.TryGetValue(e.JobCardId.Value, out var w) ? w : null))
            .ToList();
    }

    /// <summary>
    /// Task 9 (spec: 2026-08-28-labour-v2-release-1) — replaces
    /// <c>GetLabourAssignmentsForFarmSinceAsync</c>. Same join, same tenant
    /// scoping (the ambient transaction's <c>agrisync.farm_id</c> GUC gates
    /// BOTH <c>ss.labour_assignments</c> and <c>ss.daily_logs</c>; the
    /// <c>log.FarmId</c> predicate is the same defence-in-depth filter the
    /// original carried). The only change is that the date bound is now a
    /// two-sided, optional window instead of an open-ended
    /// <c>&gt;= weekStart</c>.
    /// </summary>
    public async Task<List<LabourAssignment>> GetLabourAssignmentsForFarmInWindowAsync(
        FarmId farmId, DateOnly? fromDate, DateOnly? toDateInclusive, CancellationToken ct = default)
    {
        return await (
            from la in db.LabourAssignments
            join log in db.DailyLogs on la.DailyLogId equals log.Id
            where log.FarmId == farmId
                && (fromDate == null || log.LogDate >= fromDate.Value)
                && (toDateInclusive == null || log.LogDate <= toDateInclusive.Value)
            select la)
            .ToListAsync(ct);
    }

    // --- Field Operator identity (Task 11, spec: 2026-07-13-labour-attendance-approval-design) ---

    public async Task AddFieldOperatorAsync(FieldOperator o, CancellationToken ct = default)
    {
        await db.FieldOperators.AddAsync(o, ct);
    }

    public async Task<bool> TryAddFieldOperatorAsync(FieldOperator o, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(o);

        await db.FieldOperators.AddAsync(o, ct);

        // A duplicate id must not abort the surrounding (tenant) transaction: the follow-up
        // lookup and the response still need it. Absorb the conflict with a SAVEPOINT — it
        // needs no row visibility, unlike ON CONFLICT (see InsertIgnoringDuplicateAsync).
        var transaction = db.Database.CurrentTransaction;
        string? savepoint = null;
        if (transaction is not null)
        {
            savepoint = "sp_field_operator_" + Guid.NewGuid().ToString("N");
            await transaction.CreateSavepointAsync(savepoint, ct);
        }

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            db.Entry(o).State = EntityState.Detached;
            if (transaction is not null && savepoint is not null)
            {
                await RollBackQuietlyAsync(transaction, savepoint);
            }

            return false;
        }

        if (transaction is not null && savepoint is not null)
        {
            try
            {
                await transaction.ReleaseSavepointAsync(savepoint, ct);
            }
            catch (PostgresException)
            {
                // Housekeeping only; the savepoint is discarded at COMMIT.
            }
        }

        return true;
    }

    public async Task<bool> TryAddErasureRequestAsync(
        ErasureRequest request, AuditEvent requestedAudit, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(requestedAudit);

        await db.ErasureRequests.AddAsync(request, ct);
        await db.AuditEvents.AddAsync(requestedAudit, ct);

        // A refused insert would abort the surrounding request transaction, and the caller still has to read the
        // winning request and write an audit row. A SAVEPOINT absorbs the refusal (same pattern as TryAddFieldOperatorAsync).
        var transaction = db.Database.CurrentTransaction;
        string? savepoint = null;
        if (transaction is not null)
        {
            savepoint = "sp_erasure_request_" + Guid.NewGuid().ToString("N");
            await transaction.CreateSavepointAsync(savepoint, ct);
        }

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueViolationOn(ex, "ux_erasure_requests_one_waiting_per_person"))
        {
            db.Entry(request).State = EntityState.Detached;
            db.Entry(requestedAudit).State = EntityState.Detached;
            if (transaction is not null && savepoint is not null)
            {
                await RollBackQuietlyAsync(transaction, savepoint);
            }

            return false;
        }

        if (transaction is not null && savepoint is not null)
        {
            try
            {
                await transaction.ReleaseSavepointAsync(savepoint, ct);
            }
            catch (PostgresException)
            {
                // Housekeeping only; the savepoint is discarded at COMMIT.
            }
        }

        return true;
    }

    public async Task<FieldOperator?> GetFieldOperatorByIdAsync(Guid id, CancellationToken ct = default)
    {
        return await db.FieldOperators.FindAsync([id], ct);
    }

    public async Task<LabourAssignment?> GetLabourAssignmentByIdAsync(Guid id, CancellationToken ct = default)
    {
        return await db.LabourAssignments.FindAsync([id], ct);
    }

    public async Task<LabourAssignment?> GetLabourAssignmentForChangeAsync(Guid id, CancellationToken ct = default)
    {
        // A tracked copy read before the caller's row hold may be stale: re-read its columns now (FindAsync alone would
        // hand back the cached instance with the old values).
        var tracked = db.ChangeTracker.Entries<LabourAssignment>().FirstOrDefault(e => e.Entity.Id == id);
        if (tracked is not null && db.Database.IsRelational())
        {
            await tracked.ReloadAsync(ct);
            return tracked.State == EntityState.Detached ? null : tracked.Entity;
        }

        return await db.LabourAssignments.FindAsync([id], ct);
    }

    public async Task<IReadOnlyList<FieldOperator>> GetFieldOperatorsForFarmAsync(FarmId farmId, CancellationToken ct = default)
    {
        return await db.FieldOperators
            .AsNoTracking()
            .Where(o => o.OriginatingFarmId == farmId)
            .OrderBy(o => o.CreatedAtUtc)
            .ToListAsync(ct);
    }

    /// <summary>
    /// "ON CONFLICT DO NOTHING" semantics for the (FieldOperator,
    /// LabourAssignment) attribution row — same shape as
    /// <see cref="UpsertTranscriptHistoryAsync"/> above: attempt the INSERT
    /// directly (the unique index <c>ux_field_operator_work_rows_operator_assignment</c>
    /// is the source of truth, so no pre-check query), commit immediately so
    /// the caller learns the real outcome before returning to the farmer, and
    /// on a unique-violation race detach the losing entity and report `false`.
    /// `false` is a SUCCESS outcome to the caller (Task 11.5 — attach is
    /// idempotent by intent), never re-thrown as an error.
    /// </summary>
    public async Task<bool> TryAddFieldOperatorWorkRowAsync(FieldOperatorWorkRow r, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(r);

        try
        {
            await db.FieldOperatorWorkRows.AddAsync(r, ct);
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            db.Entry(r).State = EntityState.Detached;
            return false;
        }
    }

    // --- Labour review & correction (Task 12b, spec: 2026-07-13-labour-attendance-approval-design) ---

    public async Task AddLabourCorrectionAsync(LabourCorrection c, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(c);
        await db.LabourCorrections.AddAsync(c, ct);
    }

    // ── spec: plr-d10 (lane F1) — what Sathi understood ─────────────────────────────────────
    public async Task AddDailyLogContentAsync(DailyLogContent content, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(content);
        await db.DailyLogContents.AddAsync(content, ct);
    }

    // spec: plr-d10 lane L8b-1 fix round 1 (review M1) — see IShramSafalRepository.TrySaveScheduleCopyAsync.
    public async Task<bool> TrySaveScheduleCopyAsync(CancellationToken ct = default) =>
        await TrySaveNewScheduleAsync(ct) == ScheduleCopySave.Saved;

    // spec: plr-d10 lane SCH-OWN - see IShramSafalRepository.TrySaveNewScheduleAsync. A SAVEPOINT inside an ambient transaction (a sync push, the
    // REST scope's transaction): Postgres aborts a transaction on a unique violation, and the caller goes on to answer the phone.
    public async Task<ScheduleCopySave> TrySaveNewScheduleAsync(CancellationToken ct = default)
    {
        var transaction = db.Database.IsRelational() ? db.Database.CurrentTransaction : null;
        const string savepoint = "ssf_schedule_copy";
        if (transaction is not null)
        {
            await transaction.CreateSavepointAsync(savepoint, ct);
        }

        try
        {
            await db.SaveChangesAsync(ct);
            if (transaction is not null)
            {
                await transaction.ReleaseSavepointAsync(savepoint, ct);
            }

            return ScheduleCopySave.Saved;
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            // spec: plr-d10 lane SCH-OWN-c (R-c4) - the own-copy index is keyed per PERSON (ix_schedule_templates_derived_owner); SOWN-a's per-farm name is gone.
            var copyExists = IsUniqueViolationOn(ex, "ix_schedule_templates_derived_version")
                || IsUniqueViolationOn(ex, "ix_schedule_templates_derived_owner");
            // The ids this unit tried to add: after the refusal the database is asked about THEM (never about the primary key's name, which an
            // older script may have given another name - F219).
            var addedIds = db.ChangeTracker.Entries<ScheduleTemplate>()
                .Where(e => e.State == EntityState.Added)
                .Select(e => e.Entity.Id)
                .ToList();
            if (transaction is not null)
            {
                await transaction.RollbackToSavepointAsync(savepoint, ct);
            }

            // A copy of this source (and version, or farm) is already kept, or the id is taken. Discard everything this unit staged (the copy,
            // its tasks, its audit row) so a later SaveChanges cannot replay the doomed INSERTs; the caller answers 409.
            foreach (var entry in db.ChangeTracker.Entries()
                         .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                         .ToList())
            {
                entry.State = EntityState.Detached;
            }

            if (copyExists)
            {
                return ScheduleCopySave.CopyExists;
            }

            // Any other unique violation: if a row already holds one of the ids, the id is taken; if none does, it is some other fault and is not hidden.
            if (addedIds.Count > 0 && await db.ScheduleTemplates.AsNoTracking().AnyAsync(t => addedIds.Contains(t.Id), ct))
            {
                return ScheduleCopySave.IdTaken;
            }

            throw;
        }
    }

    // spec: plr-d10 lane L8b-3 (Open point 7) - see IShramSafalRepository.TrySaveScheduleSubscriptionAsync.
    public async Task<ScheduleSubscriptionSave> TrySaveScheduleSubscriptionAsync(CancellationToken ct = default)
    {
        // Inside a sync mutation the save runs in the mutation's transaction, and Postgres aborts a transaction on a unique violation:
        // a SAVEPOINT lets the caller re-read after a lost race (the same way TryAddRecordMoneyAsync does). Without an ambient
        // transaction (REST) the save is its own, and a refusal leaves nothing behind either.
        var transaction = db.Database.IsRelational() ? db.Database.CurrentTransaction : null;
        const string savepoint = "ssf_schedule_subscription";
        if (transaction is not null)
        {
            await transaction.CreateSavepointAsync(savepoint, ct);
        }

        try
        {
            await db.SaveChangesAsync(ct);
            if (transaction is not null)
            {
                await transaction.ReleaseSavepointAsync(savepoint, ct);
            }

            return ScheduleSubscriptionSave.Saved;
        }
        catch (DbUpdateException ex) when (IsUniqueViolationOn(ex, "ux_sched_sub_active_slot") || IsUniqueViolationOn(ex, "ux_sched_sub_active_template"))
        {
            var outcome = IsUniqueViolationOn(ex, "ux_sched_sub_active_slot")
                ? ScheduleSubscriptionSave.PlaceTaken
                : ScheduleSubscriptionSave.TemplateAlreadyFollowed;
            if (transaction is not null)
            {
                await transaction.RollbackToSavepointAsync(savepoint, ct);
            }

            // Discard everything this unit staged (the subscription, its audit rows, a switch's ended row and event) so a later
            // SaveChanges cannot replay the doomed writes; the caller re-reads or answers.
            foreach (var entry in db.ChangeTracker.Entries()
                         .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                         .ToList())
            {
                entry.State = EntityState.Detached;
            }

            return outcome;
        }
    }

    public async Task<bool> TrySaveContentRevisionAsync(CancellationToken ct = default)
    {
        _supersededLinesOfFarm.Clear(); // this save IS a revision: the farm-wide live-line lookup is made afresh
        _openPlaceLogsOfFarm.Clear();
        try
        {
            // L2b round 2 (review M2) - a planner edit of one of the record's reminders that lands at the same moment must
            // never fail his correction. The correction is the truth being saved; what this unit meant to do to that task (a
            // spoken re-date, a resend stamp) is let go, said in the log, and the save is made again without it. The task
            // keeps what the other edit gave it; at most one let-go per task this unit touched.
            for (var letGo = 0; ; letGo++)
            {
                try
                {
                    await db.SaveChangesAsync(ct);
                    return true;
                }
                catch (DbUpdateConcurrencyException raced) when (letGo < MaxRacedPlannedWork && LetGoOfRacedPlannedWork(raced))
                {
                }
            }
        }
        catch (DbUpdateException ex) when (IsUniqueViolationOn(ex, "ux_daily_log_contents_log_version"))
        {
            // Lost the race for this record version. Discard everything this unit staged (the content
            // row, the log's new version, task lines, events, audit rows) so the caller can re-read
            // the record and apply the edit on top; nothing of the doomed attempt can be replayed.
            foreach (var entry in db.ChangeTracker.Entries()
                         .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
                         .ToList())
            {
                entry.State = EntityState.Detached;
            }

            return false;
        }
    }

    /// <summary>How many raced reminders one content revision lets go of before the conflict is thrown as before.</summary>
    private const int MaxRacedPlannedWork = 20;

    /// <summary>
    /// L2b round 2 (review M2) - the save of a content revision lost a race on planned work ONLY (another change to the same
    /// task was saved first). Drops what this unit staged for those tasks - the task, its plot rows and the planned-work audit
    /// rows staged for it (a re-date that did not happen must not be claimed in the ledger) - and says so. <c>false</c> when
    /// the conflict is on anything else: that is not this rule's to swallow.
    /// </summary>
    private bool LetGoOfRacedPlannedWork(DbUpdateConcurrencyException raced)
    {
        var entities = raced.Entries.Select(e => e.Entity).ToList();
        if (entities.Count == 0 || entities.Any(e => e is not PlannedWork and not PlannedWorkPlot))
        {
            return false;
        }

        var ids = entities.Select(e => e is PlannedWork work ? work.Id : ((PlannedWorkPlot)e).PlannedWorkId).ToHashSet();
        foreach (var entry in db.ChangeTracker.Entries().ToList())
        {
            var mine = entry.Entity switch
            {
                PlannedWork work => ids.Contains(work.Id),
                PlannedWorkPlot plot => ids.Contains(plot.PlannedWorkId),
                AuditEvent audit => entry.State == EntityState.Added
                    && audit.EntityType == Domain.RecordPrivacy.RecordKinds.PlannedWork
                    && ids.Contains(audit.EntityId),
                _ => false,
            };
            if (mine)
            {
                entry.State = EntityState.Detached;
            }
        }

        logger?.LogWarning(
            "A content revision raced another change to planned work {PlannedWorkIds}: the correction is saved, this revision's change to those tasks (a spoken re-date) is skipped.",
            string.Join(", ", ids));
        System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("planned_work.spoken.redate_skipped_race"));
        return true;
    }

    public async Task<bool> TryAddRecordMoneyAsync(CostEntry entry, AuditEvent created, CancellationToken ct = default)
    {
        // A SAVEPOINT on the ambient (sync) transaction, so a clash rolls back only this entry and the edit it belongs to
        // still commits. Without an ambient transaction the save is its own, and a clash leaves nothing behind either.
        var transaction = db.Database.IsRelational() ? db.Database.CurrentTransaction : null;
        const string savepoint = "ssf_record_money";
        if (transaction is not null)
        {
            await transaction.CreateSavepointAsync(savepoint, ct);
        }

        await db.CostEntries.AddAsync(entry, ct);
        await db.AuditEvents.AddAsync(created, ct);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (IsUniqueViolationOn(ex, "cost_entries_pkey") || IsUniqueViolationOn(ex, "PK_cost_entries"))
        {
            if (transaction is not null)
            {
                await transaction.RollbackToSavepointAsync(savepoint, ct);
            }

            db.Entry(entry).State = EntityState.Detached;
            db.Entry(created).State = EntityState.Detached;
            logger?.LogWarning(
                "Record money {CostEntryId} was not made: another money entry already uses its id.", entry.Id);
            return false;
        }
    }

    public async Task<IReadOnlyList<DailyLogContent>> GetDailyLogContentVersionsAsync(Guid dailyLogId, CancellationToken ct = default)
    {
        // AsNoTracking: rows are never updated by the app, only appended.
        return await db.DailyLogContents
            .AsNoTracking()
            .Where(c => c.DailyLogId == dailyLogId)
            .OrderBy(c => c.ContentVersion)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<Domain.Farms.ObservationEvent>> GetObservationEventsForChangeAsync(
        Guid dailyLogId, CancellationToken ct = default)
    {
        // TRACKED: the caller changes their plot in the same unit of work.
        return await db.ObservationEvents
            .Where(o => o.DailyLogId == dailyLogId)
            .ToListAsync(ct);
    }

    public async Task<DailyLogContent?> GetCurrentDailyLogContentAsync(Guid dailyLogId, CancellationToken ct = default)
    {
        // AsNoTracking: rows are never updated by the app, only appended.
        return await db.DailyLogContents
            .AsNoTracking()
            .Where(c => c.DailyLogId == dailyLogId)
            .OrderByDescending(c => c.ContentVersion)
            .FirstOrDefaultAsync(ct);
    }

    public async Task<IReadOnlyList<DailyLogContent>> GetCurrentDailyLogContentsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        if (dailyLogIds is null || dailyLogIds.Count == 0)
        {
            return [];
        }

        return await NewestLegitimateContents(db, dailyLogIds).ToListAsync(ct);
    }

    /// <summary>
    /// spec: plr-d10 (lane F1, review S4 / N5 / S8) — the newest LEGITIMATE content row of each
    /// log, chosen in SQL. Legitimate = its <c>farm_id</c> is its log's own <c>farm_id</c>
    /// (doctrine E4: the column is its own, FK checks bypass RLS, and a member of two farms passes
    /// the read policy for both), and that test runs BEFORE the newest version is picked, so a
    /// mismatched row at a higher version falls away and the newest legitimate row is served —
    /// it can never empty the log. Newest = one row per log (<c>ROW_NUMBER() OVER (PARTITION BY
    /// daily_log_id ORDER BY content_version DESC)</c>), so the pull no longer loads every version.
    /// Internal so a real-Postgres test can read the SQL it becomes.
    /// </summary>
    internal static IQueryable<DailyLogContent> NewestLegitimateContents(
        ShramSafalDbContext db, IReadOnlyCollection<Guid> dailyLogIds)
    {
        var ids = dailyLogIds as IList<Guid> ?? dailyLogIds.ToList();
        return (
                from content in db.DailyLogContents.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking()
                    on new { LogId = content.DailyLogId, Farm = content.FarmId }
                    equals new { LogId = log.Id, Farm = log.FarmId }
                where ids.Contains(content.DailyLogId)
                select content)
            .GroupBy(content => content.DailyLogId)
            .Select(versions => versions.OrderByDescending(content => content.ContentVersion).First());
    }

    public async Task<IReadOnlyList<FieldOperatorWorkRow>> GetFieldOperatorWorkRowsForAssignmentAsync(
        Guid labourAssignmentId, CancellationToken ct = default)
    {
        // TRACKED (no AsNoTracking): the caller removes rows from this set in
        // the same unit of work, so EF must already be tracking them.
        return await db.FieldOperatorWorkRows
            .Where(r => r.LabourAssignmentId == labourAssignmentId)
            .OrderBy(r => r.CreatedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<AttendanceMark>> GetAttendanceMarksForFarmInWindowAsync(
        FarmId farmId, DateOnly? from, DateOnly? toInclusive, CancellationToken ct = default)
    {
        // AsNoTracking: the register is a read model. Amending a mark goes
        // through GetAttendanceMarkAsync below, which tracks.
        var q = db.AttendanceMarks.AsNoTracking().Where(m => m.FarmId == farmId);

        if (from is { } f)
        {
            q = q.Where(m => m.WorkDate >= f);
        }

        if (toInclusive is { } t)
        {
            q = q.Where(m => m.WorkDate <= t);
        }

        return await q.OrderBy(m => m.WorkDate).ThenBy(m => m.FieldOperatorId).ToListAsync(ct);
    }

    public async Task<AttendanceMark?> GetAttendanceMarkAsync(
        FarmId farmId, Guid fieldOperatorId, DateOnly workDate, CancellationToken ct = default)
    {
        // TRACKED: the caller amends what it finds, in the same unit of work.
        return await db.AttendanceMarks.SingleOrDefaultAsync(
            m => m.FarmId == farmId && m.FieldOperatorId == fieldOperatorId && m.WorkDate == workDate,
            ct);
    }

    public async Task AddAttendanceMarkAsync(AttendanceMark mark, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(mark);
        await db.AttendanceMarks.AddAsync(mark, ct);
    }

    public async Task<IReadOnlyList<AttendanceEngagementFact>> GetAttendanceEngagementFactsAsync(
        FarmId farmId, Guid fieldOperatorId, DateOnly workDate, CancellationToken ct = default)
    {
        // Projection-only, AsNoTracking — the same discipline as
        // GetLabourAssignmentOwnerLogIdsAsync (IShramSafalRepository.cs:705-715):
        // this read exists so RecordAttendanceMarkHandler can refuse the
        // contradiction BEFORE anything is staged, and name it. The explicit
        // farm Where is mandatory: p_user_select_* policies are PERMISSIVE and
        // OR past the tenant policy (Phase 0, UNKNOWN 5).
        return await (
            from row in db.FieldOperatorWorkRows.AsNoTracking()
            join a in db.LabourAssignments.AsNoTracking() on row.LabourAssignmentId equals a.Id
            join log in db.DailyLogs.AsNoTracking() on a.DailyLogId equals log.Id
            where row.FieldOperatorId == fieldOperatorId
                  && log.FarmId == farmId
                  && log.LogDate == workDate
            select new AttendanceEngagementFact(a.Id, a.Task, a.Shift, log.Id)
        ).ToListAsync(ct);
    }

    public async Task AddAttendanceMarkCorrectionAsync(
        AttendanceMarkCorrection correction, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(correction);
        // Staged only — the caller commits it with the amendment it explains,
        // so the change can never land without its record (same contract as
        // AddLabourCorrectionAsync / RemoveFieldOperatorWorkRowAsync).
        await db.AttendanceMarkCorrections.AddAsync(correction, ct);
    }

    public async Task<List<AttendanceMark>> GetAttendanceMarksChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0) return [];
        return await db.AttendanceMarks
            .AsNoTracking()
            .Where(m => ids.Contains((Guid)m.FarmId) && m.ModifiedAtUtc > sinceUtc)
            .OrderBy(m => m.ModifiedAtUtc)
            .ToListAsync(ct);
    }

    public Task RemoveFieldOperatorWorkRowAsync(FieldOperatorWorkRow r, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(r);
        db.FieldOperatorWorkRows.Remove(r);
        return Task.CompletedTask;
    }

    public async Task AddFieldOperatorWorkRowAsync(FieldOperatorWorkRow r, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(r);
        await db.FieldOperatorWorkRows.AddAsync(r, ct);
    }

    // --- Labour read-back on /sync/pull (LABOUR_PHASE2 Phase 3) ---------------

    public async Task<IReadOnlyList<LabourAssignment>> GetLabourAssignmentsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        if (dailyLogIds is null || dailyLogIds.Count == 0)
        {
            return [];
        }

        // AsNoTracking: a pull is a pure read, and tracking hundreds of engagements
        // would put them in the same ChangeTracker the push path saves through.
        var ids = dailyLogIds as IList<Guid> ?? dailyLogIds.ToList();
        return await db.LabourAssignments
            .AsNoTracking()
            .Where(a => ids.Contains(a.DailyLogId))
            .OrderBy(a => a.CreatedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<FieldOperatorWorkRow>> GetFieldOperatorWorkRowsForAssignmentsAsync(
        IReadOnlyCollection<Guid> labourAssignmentIds, CancellationToken ct = default)
    {
        if (labourAssignmentIds is null || labourAssignmentIds.Count == 0)
        {
            return [];
        }

        var ids = labourAssignmentIds as IList<Guid> ?? labourAssignmentIds.ToList();
        return await db.FieldOperatorWorkRows
            .AsNoTracking()
            .Where(r => ids.Contains(r.LabourAssignmentId))
            .OrderBy(r => r.CreatedAtUtc)
            .ToListAsync(ct);
    }

    // --- Labour capability (LABOUR_PHASE2 Phase 5, migration ②) ------------

    /// <summary>
    /// Projected to a bare <c>bool</c> on purpose: this runs on the hot path of
    /// five governed actions and never needs the entity. It is also reached
    /// ONLY for roles that do not already carry the capability
    /// (<c>LabourManagementGate</c> short-circuits owner-tier and Mukadam), so
    /// in practice it is one extra round trip on the rarest branch.
    /// <para>The status filter matches <see cref="GetUserRoleForFarmAsync"/>
    /// exactly (Active only since spec plr-d7-m1-multiuser-2026-10-26 step 1), so
    /// the grant and the role can never disagree about whether the membership
    /// counts.</para>
    /// </summary>
    public async Task<bool> GetLabourManagementGrantAsync(
        Guid farmId, Guid userId, DateTime nowUtc, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        return await db.FarmMemberships
            .AsNoTracking()
            .AnyAsync(m => m.FarmId == typedFarmId
                && m.UserId == typedUserId
                && m.Status == MembershipStatus.Active
                && m.CanManageLabourRecords
                && (m.LabourGrantExpiresAtUtc == null || m.LabourGrantExpiresAtUtc > nowUtc), ct);
    }

    /// <summary>
    /// TRACKED, deliberately — the grant/revoke handler mutates what this
    /// returns and relies on <c>SaveChangesAsync</c> to persist it. The sibling
    /// <see cref="GetFarmMembershipAsync"/> is <c>AsNoTracking()</c> and would
    /// throw the mutation away in silence.
    /// </summary>
    public async Task<FarmMembership?> GetTrackedFarmMembershipAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        return await db.FarmMemberships
            .FirstOrDefaultAsync(m => m.FarmId == typedFarmId
                && m.UserId == typedUserId
                && m.Status != MembershipStatus.Revoked
                && m.Status != MembershipStatus.Exited, ct);
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — see the port. The lock is a plain row lock
    // on the one live seat (ix_farm_memberships_farm_user_nonterminal allows one), held by the
    // request transaction TenantTransactionMiddleware opened. Under READ COMMITTED the tracked
    // read below is a NEW statement, so a request that waited at the lock reads the row as the
    // first request committed it. The RLS policies the read already passes (p_tenant_farm_memberships
    // under the caller's farm scope) are the ones FOR UPDATE checks. No lock under a non-relational
    // provider (EF InMemory: no FORCE-RLS, no raw SQL, no concurrency).
    public async Task<FarmMembership?> GetTrackedFarmMembershipForUpdateAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        if (db.Database.IsRelational())
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                SELECT 1 FROM ssf.farm_memberships
                WHERE farm_id = {farmId} AND user_id = {userId} AND status NOT IN (5, 6)
                FOR UPDATE
                """,
                ct);
        }

        return await GetTrackedFarmMembershipAsync(farmId, userId, ct);
    }

    /// <summary>
    /// TRACKED and status-blind — the exit write path. See the port docs: every
    /// other membership read here filters the terminal statuses out, which makes
    /// <c>ExitMembershipHandler</c>'s already-exited branch unreachable and turns
    /// a retried exit into "you are not a member of this farm".
    /// <para>The ordering is load-bearing, not cosmetic: a (farm, user) pair may
    /// hold one live row plus any number of terminal ones (leave, rejoin by QR,
    /// leave again). Live first, then most-recently-modified, so the row this
    /// returns never depends on scan order.</para>
    /// </summary>
    public async Task<FarmMembership?> GetTrackedFarmMembershipIncludingTerminalAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        return await db.FarmMemberships
            .Where(m => m.FarmId == typedFarmId && m.UserId == typedUserId)
            .OrderBy(m => m.Status == MembershipStatus.Revoked
                || m.Status == MembershipStatus.Exited ? 1 : 0)
            .ThenByDescending(m => m.ModifiedAtUtc)
            .FirstOrDefaultAsync(ct);
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — see the port. The registrant first (the
    // same shortcut every gate applies), then the ONE live seat (any status: the policy refuses a
    // waiting or paused one itself, so it can tell "paused" from "never a member" if it ever needs
    // to). Read under whatever farm scope the caller already established.
    public async Task<ShramSafal.Application.Services.FarmAccess?> GetFarmAccessForUserAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        var isRegistrant = await db.Farms
            .AsNoTracking()
            .AnyAsync(f => f.Id == typedFarmId && f.OwnerUserId == typedUserId, ct);
        if (isRegistrant)
        {
            return new ShramSafal.Application.Services.FarmAccess(
                AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, StoredPermissions: null);
        }

        var seat = await db.FarmMemberships
            .AsNoTracking()
            .Where(m => m.FarmId == typedFarmId && m.UserId == typedUserId
                && m.Status != MembershipStatus.Revoked && m.Status != MembershipStatus.Exited)
            .Select(m => new
            {
                m.Role,
                m.Status,
                m.Permissions,
                m.CanManageLabourRecords,
                m.LabourGrantExpiresAtUtc,
                m.AuthorityExpiresAtJson,
                m.GrantedAtUtc,
                m.AccessChangedAtUtc,
                m.PlotScope,
                ScopePlotIds = EF.Property<List<Guid>>(m, "_scopePlotIds"),
                WorkKinds = EF.Property<List<string>?>(m, "_allowedWorkKinds"),
                m.WorkKindsChangedAtUtc,
                // spec: farmer-experiments-fis-2026-11-30 (D-208) - प्रयोग switched on for this seat.
                m.MayStartExperiments,
                // spec: r18-build-plan-2026-12-31 (F1, F6) - the three seat rights as stored (null = the role's default).
                m.SeesScheduleRight,
                m.SeesExperimentsRight,
                m.RecordsObservationsRight,
            })
            .FirstOrDefaultAsync(ct);

        // lane 2b — the whole stored decision (bits, the labour grant and every end), so the policy
        // evaluates each authority at the caller's clock; nothing is pre-decided here.
        // lane MU-3 — when what the seat may read last changed: the later of its creation and its
        // last access change (the pull re-sends the farm to a phone whose cursor is older).
        return seat is null
            ? null
            : new ShramSafal.Application.Services.FarmAccess(
                seat.Role,
                seat.Status,
                IsRegistrant: false,
                seat.Permissions,
                seat.CanManageLabourRecords,
                seat.LabourGrantExpiresAtUtc,
                seat.AuthorityExpiresAtJson,
                seat.AccessChangedAtUtc is { } changed && changed > seat.GrantedAtUtc
                    ? changed
                    : seat.GrantedAtUtc,
                // spec: plr-d10 lane MU-4 — which plots the seat covers.
                seat.PlotScope,
                seat.ScopePlotIds,
                // pilot lane PERM — the kinds of work he may record (null = every kind) and when they last changed.
                seat.WorkKinds,
                seat.WorkKindsChangedAtUtc,
                seat.MayStartExperiments,
                seat.SeesScheduleRight,
                seat.SeesExperimentsRight,
                seat.RecordsObservationsRight);
    }

    // lane MU-3 fix 1 (F12) — see the port: two queries for any number of farms (registrant farms, then
    // the live seats), exactly the answers GetFarmAccessForUserAsync gives one by one.
    public async Task<IReadOnlyDictionary<Guid, ShramSafal.Application.Services.FarmAccess?>> GetFarmAccessesForUserAsync(
        Guid userId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = farmIds.Where(id => id != Guid.Empty).Distinct().ToList();
        var result = ids.ToDictionary(id => id, _ => (ShramSafal.Application.Services.FarmAccess?)null);
        if (ids.Count == 0)
        {
            return result;
        }

        var typedUserId = new UserId(userId);
        var typedIds = ids.Select(id => new FarmId(id)).ToList();
        var registered = await db.Farms
            .AsNoTracking()
            .Where(f => typedIds.Contains(f.Id) && f.OwnerUserId == typedUserId)
            .Select(f => f.Id)
            .ToListAsync(ct);
        foreach (var farmId in registered)
        {
            result[(Guid)farmId] = new ShramSafal.Application.Services.FarmAccess(
                AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, StoredPermissions: null);
        }

        var seats = await db.FarmMemberships
            .AsNoTracking()
            .Where(m => typedIds.Contains(m.FarmId) && m.UserId == typedUserId
                && m.Status != MembershipStatus.Revoked && m.Status != MembershipStatus.Exited)
            .Select(m => new
            {
                m.FarmId,
                m.Role,
                m.Status,
                m.Permissions,
                m.CanManageLabourRecords,
                m.LabourGrantExpiresAtUtc,
                m.AuthorityExpiresAtJson,
                m.GrantedAtUtc,
                m.AccessChangedAtUtc,
                m.PlotScope,
                ScopePlotIds = EF.Property<List<Guid>>(m, "_scopePlotIds"),
                WorkKinds = EF.Property<List<string>?>(m, "_allowedWorkKinds"),
                m.WorkKindsChangedAtUtc,
                // spec: farmer-experiments-fis-2026-11-30 (D-208) - प्रयोग switched on for this seat.
                m.MayStartExperiments,
                // spec: r18-build-plan-2026-12-31 (F1, F6) - the three seat rights as stored (null = the role's default).
                m.SeesScheduleRight,
                m.SeesExperimentsRight,
                m.RecordsObservationsRight,
            })
            .ToListAsync(ct);
        foreach (var seat in seats)
        {
            var farmId = (Guid)seat.FarmId;
            if (result[farmId] is { IsRegistrant: true })
            {
                continue;
            }

            result[farmId] = new ShramSafal.Application.Services.FarmAccess(
                seat.Role,
                seat.Status,
                IsRegistrant: false,
                seat.Permissions,
                seat.CanManageLabourRecords,
                seat.LabourGrantExpiresAtUtc,
                seat.AuthorityExpiresAtJson,
                seat.AccessChangedAtUtc is { } changed && changed > seat.GrantedAtUtc ? changed : seat.GrantedAtUtc,
                // spec: plr-d10 lane MU-4 — which plots the seat covers.
                seat.PlotScope,
                seat.ScopePlotIds,
                // pilot lane PERM — the kinds of work he may record (null = every kind) and when they last changed.
                seat.WorkKinds,
                seat.WorkKindsChangedAtUtc,
                seat.MayStartExperiments,
                seat.SeesScheduleRight,
                seat.SeesExperimentsRight,
                seat.RecordsObservationsRight);
        }

        return result;
    }

    // lane MU-3 fix 1 (F12) — see the port: one query, the three columns only.
    public async Task<IReadOnlyDictionary<Guid, ShramSafal.Application.Services.RecordMaker>> GetRecordMakersAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        var ids = dailyLogIds.Where(id => id != Guid.Empty).Distinct().ToList();
        if (ids.Count == 0)
        {
            return new Dictionary<Guid, ShramSafal.Application.Services.RecordMaker>();
        }

        var rows = await db.DailyLogs
            .AsNoTracking()
            .Where(l => ids.Contains(l.Id))
            .Select(l => new { l.Id, l.FarmId, l.OperatorUserId })
            .ToListAsync(ct);
        return rows.ToDictionary(
            r => r.Id,
            r => new ShramSafal.Application.Services.RecordMaker(r.Id, (Guid)r.FarmId, (Guid)r.OperatorUserId));
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 2, SEC-2) — see the port. Newest ended seat by its
    // last change (an exit or a removal is the row's last write).
    public async Task<FarmMembership?> GetLatestEndedFarmMembershipAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        return await db.FarmMemberships
            .AsNoTracking()
            .Where(m => m.FarmId == typedFarmId && m.UserId == typedUserId
                && (m.Status == MembershipStatus.Revoked || m.Status == MembershipStatus.Exited))
            .OrderByDescending(m => m.ModifiedAtUtc)
            .FirstOrDefaultAsync(ct);
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 2, SEC-2) — see the port. Every seat, oldest first,
    // read under whatever farm scope the caller already established (the QR claim: the token's farm).
    public async Task<IReadOnlyList<FarmMembership>> GetFarmMembershipHistoryAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);

        return await db.FarmMemberships
            .AsNoTracking()
            .Where(m => m.FarmId == typedFarmId && m.UserId == typedUserId)
            .OrderBy(m => m.GrantedAtUtc)
            .ToListAsync(ct);
    }

    // spec: plr-d7-m1-multiuser-2026-10-26 (step 2, M-7) — see the port. Only the last four digits
    // leave the database (right(phone, 4)); public.users carries no RLS policy (global directory),
    // the same cross-schema read GetOperatorsByIdsAsync makes on every pull.
    public async Task<IReadOnlyDictionary<Guid, string>> GetPhoneLast4ByIdsAsync(
        IEnumerable<Guid> userIds, CancellationToken ct = default)
    {
        var ids = userIds.Where(id => id != Guid.Empty).Distinct().ToArray();

        // No public.users directory without a relational provider (the in-memory test hosts):
        // no phone tail, never an invented one — the same guard as GetOperatorsByIdsAsync.
        if (ids.Length == 0 || !db.Database.IsRelational())
        {
            return new Dictionary<Guid, string>();
        }

        var rows = await db.Database
            .SqlQueryRaw<PhoneTailRow>(
                """
                select u."Id" as "UserId", right(u.phone, 4) as "PhoneLast4"
                from public.users u
                where u."Id" = ANY(@ids) and length(u.phone) >= 4
                """,
                new Npgsql.NpgsqlParameter("ids", ids))
            .ToListAsync(ct);

        return rows.ToDictionary(r => r.UserId, r => r.PhoneLast4);
    }

    private sealed class PhoneTailRow
    {
        public Guid UserId { get; set; }
        public string PhoneLast4 { get; set; } = string.Empty;
    }
    // --- spec: dfes-companion-2026-07-11 (wave-4.4) — founder model, 2026-08-17 -------
    // The farms this user OWNS, kept apart from the farms he merely belongs to.
    // GetFarmIdsForUserAsync unions the two; the founder's ruling that "an owner with two
    // farms of his own may see his own worker's record across both" needs the owned half
    // on its own, or a mukadam on two farms would inherit the same widening.
    public async Task<List<Guid>> GetOwnedFarmIdsForUserAsync(
        Guid userId, CancellationToken ct = default)
        => await db.Farms
            .AsNoTracking()
            .Where(f => (Guid)f.OwnerUserId == userId)
            .Select(f => (Guid)f.Id)
            .ToListAsync(ct);

    // TIER 2 — a farm's own word about a worker.
    //
    // There is no ssf table for these yet and no endpoint that writes one, so the honest
    // answer is nothing at all. Empty here means SILENCE: the farm has said nothing. It
    // must never be rendered as a zero, an empty star row, or "not yet rated" — writing a
    // statement is optional and an owner may never write one.
    //
    // When the table lands, query it here. The tier boundary, the attribution and the
    // consent gate around this read are already built and tested against this seam.
    public Task<IReadOnlyList<WorkerStatement>> GetWorkerStatementsAsync(
        UserId workerUserId, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<WorkerStatement>>([]);

    // --- spec: dfes-companion-2026-07-11 (wave-4.4) — founder ruling A, 2026-08-17 ----
    // Stated here rather than inherited silently from the port's default, because this
    // is the file someone edits when they build the cross-farm worker feature and this
    // is the answer that must stop them.
    //
    // There is NO grant surface for WORKER_RECORD_PORTABILITY: no screen asks a worker
    // for it, no endpoint records it, and ssf.consent_grant_events has never held a row
    // carrying that purpose code. So the honest answer is false, and returning false
    // keeps every identifiable cross-farm read refused.
    //
    // Do not satisfy this by reading the FARMER's consent row. The farm owner is not the
    // data principal for his worker's reputation; ruling A is explicit that the consent
    // required at portability is the worker's own.
    public Task<bool> HasWorkerRecordPortabilityConsentAsync(
        UserId workerUserId, CancellationToken ct = default)
        => Task.FromResult(false);

    // --- DATA_PRINCIPLE_SPINE sub-phase 02.3 (warm-tier transcripts) ------
    public Task AddTranscriptAsync(Transcript transcript, CancellationToken ct = default)
    {
        db.Transcripts.Add(transcript);
        return Task.CompletedTask;
    }

    // --- DATA_PRINCIPLE_SPINE 02-patch (cold-storage wiring) --------------
    /// <summary>
    /// Upsert by SHA-256 — increment ref-count on a repeat sighting, insert a
    /// fresh row (RefCount=1) on first sighting. SaveChanges is invoked
    /// directly so the index row is durable BEFORE the caller stamps the
    /// SHA-256 onto an <see cref="AiJob.RawInputRef"/>. Both DbContext-bound
    /// repositories (this one and <c>AiJobRepository</c>) share the same
    /// scoped <c>ShramSafalDbContext</c>, so this flushes any pending
    /// orchestrator writes too — which is fine: the orchestrator does the
    /// upsert call BEFORE it adds the AiJob to the tracker, so nothing else
    /// is in flight at this point.
    /// </summary>
    /// <remarks>
    /// <para>
    /// <b>§P0.9 addendum — the subject linkage.</b> After the index row is
    /// durable, <c>(sha256, subjectUserId)</c> is recorded in
    /// <c>ssf.raw_blob_subjects</c>. That table is the only user→audio pointer
    /// that outlives a DPDP erasure, which deletes
    /// <c>ai_jobs WHERE user_id = X</c> and with it the former sole link
    /// (<c>ai_jobs.raw_input_ref</c>).
    /// </para>
    /// <para>
    /// <b>Why the linkage is NOT conditional on the ref-count increment.</b>
    /// The two answer different questions and are deliberately decoupled:
    /// <c>ref_count</c> counts persist events for a blob, the linkage counts
    /// DISTINCT subjects of it. Gating the insert on "was this a first
    /// sighting" would mean the SECOND farmer to upload an identical clip is
    /// never linked — precisely the many-to-many case this table exists for.
    /// </para>
    /// <para>
    /// <b>A null subject writes no row.</b> Absence means unknown. No
    /// placeholder, no <see cref="Guid.Empty"/>, no minted GUID.
    /// </para>
    /// <para>
    /// <b>Why neither write uses <c>ON CONFLICT</c>, despite that being the
    /// obvious idiom.</b> MEASURED on this schema as <c>agrisync_app</c>, with
    /// a committed <c>raw_blob_index</c> row that the tenant's RLS policy hides:
    /// plain <c>INSERT</c> → <c>23505</c>; <c>ON CONFLICT … DO NOTHING</c> →
    /// <c>ERROR: new row violates row-level security policy</c>;
    /// <c>ON CONFLICT … DO UPDATE</c> → same error; bare <c>UPDATE</c> →
    /// <c>UPDATE 0</c>, no error. <c>ON CONFLICT</c> needs the conflicting row
    /// to be policy-visible, and under <c>p_tenant_raw_blob_index</c> —
    /// an EXISTS-join to <c>ssf.ai_jobs</c> keyed on <c>agrisync.farm_id</c> —
    /// another farm's row is not. So the conflict is absorbed with a SAVEPOINT
    /// instead, which needs no visibility at all.
    /// </para>
    /// </remarks>
    public async Task UpsertRawBlobIndexAsync(RawBlobRef blobRef, Guid? subjectUserId, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(blobRef);

        await UpsertBlobIndexRowAsync(blobRef, ct);

        // Flush any tracked work the caller had pending, preserving the
        // durability contract this method has always advertised. A no-op in
        // practice — the orchestrator upserts BEFORE adding the AiJob — but
        // free, and removing it would be a silent behaviour change for any
        // future caller that does have state in flight.
        await db.SaveChangesAsync(ct);

        // The index row is now durable, so the FK on the linkage row resolves.
        // (FK checks bypass RLS by design, so this holds even when the index
        // row belongs to a different tenant and is invisible here.)
        if (subjectUserId is not { } userId || userId == Guid.Empty)
        {
            return;
        }

        await InsertIgnoringDuplicateAsync(
            @"INSERT INTO ssf.raw_blob_subjects (sha256, user_id, first_seen_utc)
              VALUES ({0}, {1}, {2});",
            [blobRef.Sha256, userId, DateTime.UtcNow],
            ct);
    }

    /// <summary>
    /// §P0.9 — create-or-increment the <c>ssf.raw_blob_index</c> row without
    /// ever throwing, so the subject linkage that follows it always gets to run.
    ///
    /// <para>
    /// <b>The bug this replaces.</b> The previous EF read-then-write was
    /// <c>FirstOrDefaultAsync</c> → <c>Add</c> or <c>IncrementRefCount</c>. That
    /// read is RLS-filtered. When farmer B uploads bytes identical to farmer A's
    /// earlier clip, B cannot see A's index row, so EF took the INSERT branch
    /// and Postgres raised <c>23505</c>;
    /// <c>AiOrchestrator.TryPersistRawBlobAsync</c> swallowed it, and B got no
    /// linkage row and no <c>ai_jobs.raw_input_ref</c>. The flagship
    /// many-to-many case — the entire reason this is a join table — produced
    /// nothing in production. Two users uploading identical bytes concurrently
    /// hit the same shape.
    /// </para>
    ///
    /// <para>
    /// <b>UPDATE first, then INSERT.</b> The UPDATE is the atomic form of the
    /// old increment (it also fixes the read-modify-write lost-update race the
    /// EF version had). It affects 0 rows when the row is absent OR hidden —
    /// neither is an error. Only then do we try to create it.
    /// </para>
    ///
    /// <para>
    /// <b>Known, deliberate limitation.</b> When the row exists but is hidden
    /// from this tenant, <c>ref_count</c> is NOT incremented — the UPDATE
    /// matched nothing and the INSERT hit a duplicate. That undercount is a
    /// property of <c>p_tenant_raw_blob_index</c>, not of this method, and
    /// fixing it means changing that policy (out of scope for §P0.9). It is
    /// strictly better than the previous behaviour, where the same case threw
    /// and cost us the subject linkage as well as the increment.
    /// </para>
    /// </summary>
    private async Task UpsertBlobIndexRowAsync(RawBlobRef blobRef, CancellationToken ct)
    {
        var incremented = await db.Database.ExecuteSqlRawAsync(
            "UPDATE ssf.raw_blob_index SET ref_count = ref_count + 1 WHERE sha256 = {0};",
            [blobRef.Sha256],
            ct);

        if (incremented > 0)
        {
            return;
        }

        // First sighting (or a sighting of a row this tenant cannot see). The
        // domain factory still governs the initial state — RefCount=1 and the
        // FirstSeenUtc stamp come from RawBlobIndexEntry.New, not from SQL.
        var entry = RawBlobIndexEntry.New(blobRef);

        await InsertIgnoringDuplicateAsync(
            @"INSERT INTO ssf.raw_blob_index
                  (sha256, s3_key, content_type, size_bytes, first_seen_utc, ref_count)
              VALUES ({0}, {1}, {2}, {3}, {4}, {5});",
            [entry.Sha256, entry.S3Key, entry.ContentType, entry.SizeBytes, entry.FirstSeenUtc, entry.RefCount],
            ct);
    }

    /// <summary>
    /// Run an INSERT, treating a unique violation as success (the row is
    /// already there — possibly invisible to this tenant under RLS).
    ///
    /// <para>
    /// The SAVEPOINT is load-bearing, not defensive. In Postgres a failed
    /// statement poisons the whole transaction — every later command answers
    /// <c>25P02 current transaction is aborted</c> — and these writes run inside
    /// the per-request transaction <c>TenantTransactionMiddleware</c> opened. So
    /// catching <c>23505</c> without a savepoint would convert one duplicate
    /// blob into a failure of the entire request. Rolling back to the savepoint
    /// discards only the failed INSERT.
    /// </para>
    ///
    /// <para>
    /// With no ambient transaction each statement is its own implicit
    /// transaction, so a failure is already contained and no savepoint is
    /// needed — hence the null check rather than an assumption.
    /// </para>
    ///
    /// <para>
    /// <b>Every exit path settles the savepoint</b> — released on success,
    /// rolled back on ANY failure, not only on <c>23505</c>. An earlier version
    /// rolled back solely inside the unique-violation filter, so a different
    /// SQLSTATE (a <c>42501</c> permission denial, say — reachable on this very
    /// table before the GRANT landed) escaped with the savepoint unsettled and
    /// left the outer request transaction aborted: exactly the <c>25P02</c> this
    /// helper exists to prevent, on the path where it matters most. Non-duplicate
    /// failures are still rethrown; the rollback only keeps the caller's
    /// transaction usable enough to report them.
    /// </para>
    /// </summary>
    private async Task InsertIgnoringDuplicateAsync(string sql, object[] parameters, CancellationToken ct)
    {
        var transaction = db.Database.CurrentTransaction;

        if (transaction is null)
        {
            // Implicit per-statement transaction — a failure is already
            // contained, so there is nothing to protect the caller from.
            try
            {
                await db.Database.ExecuteSqlRawAsync(sql, parameters, ct);
            }
            catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
            {
                // Row already exists (possibly invisible to this tenant).
            }

            return;
        }

        var savepoint = "sp_blob_upsert_" + Guid.NewGuid().ToString("N");
        await transaction.CreateSavepointAsync(savepoint, ct);

        try
        {
            await db.Database.ExecuteSqlRawAsync(sql, parameters, ct);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            // Row already exists (possibly invisible to this tenant). Discard
            // only the failed INSERT and carry on.
            await RollBackQuietlyAsync(transaction, savepoint);
            return;
        }
        catch
        {
            // Anything else is a real error the caller must see — but leave the
            // outer transaction usable rather than poisoned on the way out.
            await RollBackQuietlyAsync(transaction, savepoint);
            throw;
        }

        // Success: release, so savepoints do not accumulate across the many
        // blobs a single request can persist.
        try
        {
            await transaction.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (PostgresException)
        {
            // Releasing is housekeeping. If the provider or server declines it,
            // the savepoint is discarded at COMMIT anyway; failing the caller's
            // write over it would be strictly worse.
        }
    }

    /// <summary>
    /// Roll back to <paramref name="savepoint"/> without letting a secondary
    /// failure mask the primary one. If the connection is already broken the
    /// rollback cannot succeed and there is nothing left to protect.
    ///
    /// <para>
    /// Deliberately NOT passed the caller's <c>CancellationToken</c>: this runs
    /// on the failure path, and cancellation is one of the ways we get here. A
    /// cancelled token would abort the cleanup that exists precisely to leave
    /// the transaction usable.
    /// </para>
    /// </summary>
    private static async Task RollBackQuietlyAsync(
        Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction,
        string savepoint)
    {
        try
        {
            await transaction.RollbackToSavepointAsync(savepoint, CancellationToken.None);
        }
        catch (Exception)
        {
            // Swallowed deliberately: the caller is already handling or
            // rethrowing a more informative exception.
        }
    }

    // --- SARVAM_PRIMARY_VOICE_PIPELINE Task 2.10 (transcript idempotency) ---
    // The unique key on ssf.transcript_history is
    // (audio_content_hash, transcript_provider, transcript_model_version,
    // transcript_mode). See TranscriptHistoryConfiguration.cs for the EF
    // mapping. The lookup hits the unique index
    // ux_transcript_history_audio_provider_model_mode by name.

    public async Task<TranscriptHistory?> GetTranscriptHistoryAsync(
        string audioContentHash,
        string transcriptProvider,
        string transcriptModelVersion,
        string transcriptMode,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(audioContentHash) ||
            string.IsNullOrWhiteSpace(transcriptProvider) ||
            string.IsNullOrWhiteSpace(transcriptModelVersion) ||
            string.IsNullOrWhiteSpace(transcriptMode))
        {
            return null;
        }

        return await db.TranscriptHistories
            .AsNoTracking()
            .FirstOrDefaultAsync(
                h => h.AudioContentHash == audioContentHash &&
                     h.TranscriptProvider == transcriptProvider &&
                     h.TranscriptModelVersion == transcriptModelVersion &&
                     h.TranscriptMode == transcriptMode,
                ct);
    }

    /// <summary>
    /// "ON CONFLICT DO NOTHING" semantics. We pre-check the unique tuple
    /// inside the same DbContext to avoid the UPDATE landmine on a tracked
    /// entity collision; SaveChanges is invoked directly so the row is
    /// durable before the caller returns the transcript to the user. If a
    /// concurrent writer beat us to it (race window), the duplicate-key
    /// INSERT path raises a Postgres unique-violation which we catch +
    /// swallow — the loser's transcript text is presumed equivalent because
    /// the same audio + same (provider, model, mode) deterministically
    /// produces the same text.
    /// </summary>
    public async Task UpsertTranscriptHistoryAsync(TranscriptHistory history, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(history);

        // First-line check: if the row already exists, no-op. AsNoTracking
        // keeps the EF identity map clean so a later GET in the same scope
        // re-reads from DB if needed.
        var existing = await db.TranscriptHistories
            .AsNoTracking()
            .AnyAsync(
                h => h.AudioContentHash == history.AudioContentHash &&
                     h.TranscriptProvider == history.TranscriptProvider &&
                     h.TranscriptModelVersion == history.TranscriptModelVersion &&
                     h.TranscriptMode == history.TranscriptMode,
                ct);

        if (existing)
        {
            return;
        }

        try
        {
            await db.TranscriptHistories.AddAsync(history, ct);
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            // Race window between the pre-check and the SaveChanges: a
            // concurrent writer landed the same row. Detach our copy so
            // EF stops tracking it and the next SaveChanges in this scope
            // doesn't re-attempt the INSERT.
            db.Entry(history).State = EntityState.Detached;
        }
    }

    private static bool IsUniqueViolation(DbUpdateException ex)
    {
        // Npgsql surfaces unique-violation as SQLSTATE 23505 inside an
        // inner PostgresException. We avoid a hard reference to
        // Npgsql.PostgresException so the production assembly's reference
        // surface stays unchanged; instead, we sniff the SqlState property
        // via reflection-safe Exception.Data and the inner-exception
        // message. The defensive check is intentional — losing the race
        // and silently swallowing is the correct behavior per the
        // ON CONFLICT DO NOTHING semantics in the port contract.
        for (Exception? inner = ex; inner is not null; inner = inner.InnerException)
        {
            if (inner.GetType().Name == "PostgresException")
            {
                var sqlStateProp = inner.GetType().GetProperty("SqlState");
                if (sqlStateProp?.GetValue(inner) is string sqlState &&
                    string.Equals(sqlState, "23505", StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }

    // ── DATA_PRINCIPLE_SPINE sub-phase 06.1 / 06.2 (consent domain) ──────
    // spec: data-principle-spine-2026-05-05/06.2

    /// <summary>
    /// Fetch the live consent row for <paramref name="userId"/> or null
    /// when the user has never toggled any consent (first-time
    /// interaction). The <c>ssf.user_consent_state</c> PK is
    /// <c>user_id</c>; <see cref="DbSet{TEntity}.FindAsync"/> hits the
    /// identity map first so a within-request re-read is free.
    /// </summary>
    public async Task<UserConsentState?> GetUserConsentStateAsync(Guid userId, CancellationToken ct = default)
    {
        if (userId == Guid.Empty)
        {
            return null;
        }

        return await db.UserConsentStates.FirstOrDefaultAsync(s => s.UserId == userId, ct);
    }

    public async Task AddUserConsentStateAsync(UserConsentState state, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(state);
        await db.UserConsentStates.AddAsync(state, ct);
    }

    /// <summary>
    /// Replace the live consent row. The factory pattern on
    /// <see cref="UserConsentState"/> returns a NEW instance on every
    /// update; the handler hands us that new instance and we
    /// reattach + mark modified. Pre-existing rows that the handler
    /// already loaded through this same context get their tracked entry
    /// updated via <see cref="DbContext.Entry"/>.
    /// </summary>
    public async Task UpdateUserConsentStateAsync(UserConsentState state, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(state);

        // The handler loads the existing row, computes the diff, then
        // hands us a new value instance. Reuse the tracked entity
        // when present so EF emits an UPDATE; otherwise, attach and
        // mark Modified so EF still emits an UPDATE (not an INSERT —
        // the row exists in DB).
        var tracked = await db.UserConsentStates
            .FirstOrDefaultAsync(s => s.UserId == state.UserId, ct);

        if (tracked is null)
        {
            db.UserConsentStates.Attach(state);
            db.Entry(state).State = EntityState.Modified;
            return;
        }

        // Overwrite the tracked entity's scalar values from the new
        // instance — CurrentValues.SetValues copies every mapped
        // property by name without invalidating the tracking entry.
        db.Entry(tracked).CurrentValues.SetValues(state);
    }

    public async Task AddConsentAuditEntryAsync(ConsentAuditEntry entry, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(entry);
        await db.ConsentAuditEntries.AddAsync(entry, ct);
    }

    public async Task<DateTime?> GetFullHistoryCurrentGrantStartUtcAsync(Guid userId, CancellationToken ct = default)
    {
        if (userId == Guid.Empty)
        {
            return null;
        }

        var rows = await db.ConsentAuditEntries
            .AsNoTracking()
            .Where(e => e.UserId == userId)
            .OrderBy(e => e.OccurredAtUtc).ThenBy(e => e.Id)
            .Select(e => new { e.OccurredAtUtc, e.NewStateJson })
            .ToListAsync(ct);

        return FullHistoryGrantWindow.CurrentGrantStart(rows.Select(r => (r.OccurredAtUtc, r.NewStateJson)));
    }

    // ── DATA_PRINCIPLE_SPINE sub-phase 10.2 / 10.4 (PII review queue) ────
    // spec: data-principle-spine-2026-05-05/10.2

    public async Task AddPiiReviewQueueEntryAsync(
        ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry entry,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(entry);
        await db.PiiReviewQueueEntries.AddAsync(entry, ct);
    }

    public async Task<ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry?> GetPiiReviewQueueEntryAsync(
        Guid entryId,
        CancellationToken ct = default)
    {
        if (entryId == Guid.Empty)
        {
            return null;
        }

        return await db.PiiReviewQueueEntries.FirstOrDefaultAsync(e => e.Id == entryId, ct);
    }

    public async Task<IReadOnlyList<ShramSafal.Domain.Privacy.Pii.PiiReviewQueueEntry>> ListPiiReviewQueueAsync(
        ShramSafal.Domain.Privacy.Pii.PiiReviewStatus status,
        int limit,
        CancellationToken ct = default)
    {
        var clamped = limit <= 0 ? 50 : Math.Min(limit, 200);
        return await db.PiiReviewQueueEntries
            .Where(e => e.Status == status)
            .OrderBy(e => e.OccurredAtUtc)
            .Take(clamped)
            .ToListAsync(ct);
    }

    // ── DATA_PRINCIPLE_SPINE sub-phase 08.1 (DPDP rights surface) ────────
    // spec: data-principle-spine-2026-05-05/08.1

    public async Task AddErasureRequestAsync(ErasureRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        await db.ErasureRequests.AddAsync(request, ct);
    }

    public async Task AddExportRequestAsync(ExportRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        await db.ExportRequests.AddAsync(request, ct);
    }

    public async Task AddBreachIncidentAsync(BreachIncident incident, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(incident);
        await db.BreachIncidents.AddAsync(incident, ct);
    }

    public async Task<List<ErasureRequest>> GetErasureRequestsForUserAsync(Guid userId, CancellationToken ct = default)
    {
        if (userId == Guid.Empty)
        {
            return new List<ErasureRequest>();
        }
        return await db.ErasureRequests
            .Where(r => r.RequestedByUserId == userId || r.OnBehalfOfUserId == userId)
            .OrderByDescending(r => r.RequestedAtUtc)
            .Take(50)
            .ToListAsync(ct);
    }

    // spec: plr-d10 lane F99 fix pass 2 (review N-1) — one waiting request per person (the one whose data it is:
    // ErasureRequest.TargetUserId = OnBehalfOfUserId ?? RequestedByUserId, spelled out so EF can translate it).
    public async Task<ErasureRequest?> GetWaitingErasureRequestForAsync(Guid targetUserId, CancellationToken ct = default)
        => targetUserId == Guid.Empty
            ? null
            : await db.ErasureRequests.AsNoTracking()
                .Where(r => r.Status == ErasureStatus.Requested
                    && (r.OnBehalfOfUserId == targetUserId || (r.OnBehalfOfUserId == null && r.RequestedByUserId == targetUserId)))
                .OrderBy(r => r.RequestedAtUtc)
                .FirstOrDefaultAsync(ct);

    public async Task<int> CancelOtherWaitingErasureRequestsForAsync(
        Guid targetUserId, Guid exceptRequestId, DateTime nowUtc, CancellationToken ct = default)
        => await db.ErasureRequests
            .Where(r => r.Id != exceptRequestId
                && r.Status == ErasureStatus.Requested
                && (r.OnBehalfOfUserId == targetUserId || (r.OnBehalfOfUserId == null && r.RequestedByUserId == targetUserId)))
            .ExecuteUpdateAsync(s => s
                .SetProperty(r => r.Status, ErasureStatus.Cancelled)
                .SetProperty(r => r.CompletedAtUtc, nowUtc), ct);

    // spec: plr-d10 lane F99 fix pass 1, item 11 (founder D-71) — read one request; cancel one that still waits.
    public async Task<ErasureRequest?> GetErasureRequestByIdAsync(Guid requestId, CancellationToken ct = default)
        => requestId == Guid.Empty
            ? null
            : await db.ErasureRequests.AsNoTracking().FirstOrDefaultAsync(r => r.Id == requestId, ct);

    public async Task<bool> TryCancelErasureRequestAsync(Guid requestId, DateTime nowUtc, CancellationToken ct = default)
    {
        // The same guard as the worker's claim (status still Requested): whichever UPDATE lands first wins, the other
        // changes nothing — a request is never both cancelled and erased.
        var changed = await db.ErasureRequests
            .Where(r => r.Id == requestId && r.Status == ErasureStatus.Requested)
            .ExecuteUpdateAsync(s => s
                .SetProperty(r => r.Status, ErasureStatus.Cancelled)
                .SetProperty(r => r.CompletedAtUtc, nowUtc), ct);
        return changed == 1;
    }

    public async Task<List<ExportRequest>> GetExportRequestsForUserAsync(Guid userId, CancellationToken ct = default)
    {
        if (userId == Guid.Empty)
        {
            return new List<ExportRequest>();
        }
        return await db.ExportRequests
            .Where(r => r.RequestedByUserId == userId || r.OnBehalfOfUserId == userId)
            .OrderByDescending(r => r.RequestedAtUtc)
            .Take(50)
            .ToListAsync(ct);
    }

    // ── AI Intelligence Plan WP-2b (Track B typed ledger writers) ────────
    // spec: ai-intelligence-plan-2026-06-25
    // Confirm-time derivation (LedgerDerivationService) stages these rows on
    // the DbSet; the caller's existing SaveChangesAsync commits them in the
    // same unit of work as the DailyLog (mirrors AddWeatherStampAsync at
    // L137). No SaveChanges here.

    public async Task AddFarmOperationAsync(FarmOperation op, CancellationToken ct = default)
    {
        await db.FarmOperations.AddAsync(op, ct);
    }

    public async Task AddApplicationInputItemAsync(ApplicationInputItem item, CancellationToken ct = default)
    {
        await db.ApplicationInputItems.AddAsync(item, ct);
    }

    public async Task AddIrrigationEntryAsync(IrrigationEntry e, CancellationToken ct = default)
    {
        await db.IrrigationEntries.AddAsync(e, ct);
    }

    public async Task AddLabourAssignmentAsync(LabourAssignment a, CancellationToken ct = default)
    {
        await db.LabourAssignments.AddAsync(a, ct);
    }

    // Read side of the client-minted labour PK. Runs under whatever tenant GUCs
    // the caller established: ssf.labour_assignments carries TWO permissive
    // policies -- p_tenant_labour_assignments (ALL) joins daily_logs on
    // agrisync.farm_id, and p_user_select_labour_assignments (r) makes a row
    // visible on any farm the caller owns or is an active member of. On
    // /sync/push both are established before the handler runs, so the visible set
    // is every farm this caller belongs to -- exactly the scope in which a client
    // can collide with its OWN ids. An id held by an unrelated account stays
    // invisible and still reaches the PK; that residue is named in the handler and
    // PushSyncBatchHandler's DbUpdateException catch remains its backstop.
    //
    // AsNoTracking + projection is REQUIRED, not stylistic: tracking a row whose
    // PK the caller is about to Add throws InvalidOperationException from the
    // change tracker, which is not a DbUpdateException and would 500 the batch.
    public async Task<IReadOnlyDictionary<Guid, Guid>> GetLabourAssignmentOwnerLogIdsAsync(
        IReadOnlyCollection<Guid> labourAssignmentIds, CancellationToken ct = default)
    {
        if (labourAssignmentIds.Count == 0)
        {
            return new Dictionary<Guid, Guid>();
        }

        var ids = labourAssignmentIds.Distinct().ToArray();

        var rows = await db.LabourAssignments
            .AsNoTracking()
            .Where(a => ids.Contains(a.Id))
            .Select(a => new { a.Id, a.DailyLogId })
            .ToListAsync(ct);

        return rows.ToDictionary(r => r.Id, r => r.DailyLogId);
    }

    public async Task AddMachineryUsageAsync(MachineryUsage m, CancellationToken ct = default)
    {
        await db.MachineryUsages.AddAsync(m, ct);
    }

    public async Task AddObservationEventAsync(ObservationEvent o, CancellationToken ct = default)
    {
        await db.ObservationEvents.AddAsync(o, ct);
    }

    public async Task AddDisturbanceEventAsync(DisturbanceEvent d, CancellationToken ct = default)
    {
        await db.DisturbanceEvents.AddAsync(d, ct);
    }

    /// <summary>
    /// Labour V2 R1 Task 8.5 — dedup lookup for the derivation's disturbance
    /// branch. The event carries no farm or date of its own (EXISTS-join child),
    /// so the (farm, log-day, reason) identity resolves through the parent
    /// <c>daily_logs</c> row — the same join shape the RLS policies use.
    /// AsNoTracking: existence decides a SKIP; nothing returned here is ever
    /// mutated (contrast <see cref="GetFarmOperationByKeyAsync"/>, whose result
    /// is tracked because supersession mutates it). Ordered oldest-first so a
    /// day that already holds duplicates answers deterministically.
    ///
    /// <para><b>The named observer (B001 ruling).</b> This lookup-before-write is
    /// not DB-enforced, so two DEVICES pushing the same identity in overlapping
    /// READ-COMMITTED transactions can both miss it and both commit — the
    /// documented residual (see the derivation-site comment in
    /// <c>LedgerDerivationService</c>). Per this repo's law that a tolerated
    /// failure must name its landing place, the landing place is HERE: the query
    /// already materializes the identity's live matches, so more than one match
    /// is NOTICED and logged as a warning — farm, day, count, and reason LENGTH
    /// only (the reason is the farmer's free text and may be sensitive) — making
    /// a raced duplicate visible at the next same-day derivation instead of
    /// never. A DB-enforced unique (trigger or keyed child) is the Phase 6
    /// hardening if field data ever shows this warning.</para>
    /// </summary>
    public async Task<DisturbanceEvent?> GetDisturbanceEventForFarmDayAsync(
        Guid farmId, DateOnly logDate, string reason, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            return null;
        }

        var typedFarmId = new FarmId(farmId);
        // Materialized (not FirstOrDefault) so the duplicate-identity observer
        // sees the true live count. Bounded tightly by the identity filter —
        // one farm-day-reason holds one row, or a raced handful, never a table.
        var matches = await db.DisturbanceEvents
            .AsNoTracking()
            .Where(e => e.Reason == reason && db.DailyLogs.Any(
                l => l.Id == e.DailyLogId && l.FarmId == typedFarmId && l.LogDate == logDate))
            .OrderBy(e => e.CreatedAtUtc)
            .ThenBy(e => e.Id)
            .ToListAsync(ct);

        if (matches.Count > 1)
        {
            logger?.LogWarning(
                "Duplicate live DisturbanceEvents for one derived identity: {DuplicateCount} rows for farm {FarmId} on {LogDate} " +
                "(reason length {ReasonLength}). Cross-device overlapping pushes can race the Task 8.5 farm-day dedup lookup " +
                "(documented residual); a DB-enforced unique is the Phase 6 hardening if this recurs.",
                matches.Count, farmId, logDate, reason.Length);
        }

        return matches.FirstOrDefault();
    }

    /// <summary>
    /// Supersession lookup — the CURRENT-version FarmOperation whose
    /// DerivedEventKey matches, or null. <c>DerivedEventKey</c> is mapped as a
    /// WHOLE-PROPERTY value converter (FarmOperationConfiguration L28-30), so we
    /// must compare the whole value object — EF Core cannot translate member
    /// access (<c>.Value</c>) on a value-converted property (it throws
    /// InvalidOperationException at query time). Constructing the key and
    /// comparing <c>o.DerivedEventKey == key</c> translates to
    /// <c>WHERE derived_event_key = @key</c>.
    /// </summary>
    public async Task<FarmOperation?> GetFarmOperationByKeyAsync(string derivedEventKey, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(derivedEventKey))
        {
            return null;
        }

        var key = new DerivedEventKey(derivedEventKey);
        return await db.FarmOperations
            .FirstOrDefaultAsync(o => o.DerivedEventKey == key && o.IsCurrentVersion, ct);
    }

    /// <summary>
    /// Lane L2 (audit D4) — the current operations derived from one record. TRACKED (a revision marks them superseded), oldest
    /// first so the order of the writes is the same on every run.
    /// </summary>
    public async Task<IReadOnlyList<FarmOperation>> GetCurrentFarmOperationsForDailyLogAsync(Guid dailyLogId, CancellationToken ct = default)
        => await db.FarmOperations
            .Where(o => o.SourceDailyLogId == dailyLogId && o.IsCurrentVersion)
            .OrderBy(o => o.CreatedAtUtc)
            .ThenBy(o => o.Id)
            .ToListAsync(ct);

    /// <summary>
    /// Lane L2 (audit D4; doctrine P1) — the same isolation <c>CreateDailyLogHandler.PersistSideCarAsync</c> gives the typed-ledger
    /// derivation of a create, for the re-derivation after a revision. Postgres aborts the WHOLE transaction on any failed
    /// statement, so catching alone would not save the correction that shares it: on the sync path the work runs inside a
    /// SAVEPOINT of the ambient transaction and a failure rolls back to it; with no ambient transaction the work gets its own.
    /// On failure the typed rows this work tracked are forgotten (they are no longer what the database holds); the record, its
    /// content version, its task lines and its audit rows were saved before this ran and stay tracked and untouched.
    /// </summary>
    public async Task<Exception?> RunTypedLedgerRederivationAsync(Func<CancellationToken, Task> work, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(work);

        var relational = db.Database.IsRelational();
        var ambient = relational ? db.Database.CurrentTransaction : null;
        const string savepoint = "ssf_revision_typed_ledger";
        // What was already waiting to be saved when the work began is NOT the work's (the caller has flushed its own change
        // before calling, so this is normally empty); only what the work itself stages is forgotten when it fails.
        var pendingBefore = db.ChangeTracker.Entries()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .Select(e => e.Entity)
            .ToHashSet(ReferenceEqualityComparer.Instance);

        if (ambient is not null)
        {
            await ambient.CreateSavepointAsync(savepoint, ct);
            try
            {
                await work(ct);
                await db.SaveChangesAsync(ct);
                await ambient.ReleaseSavepointAsync(savepoint, ct);
                return null;
            }
            catch (Exception ex)
            {
                await ambient.RollbackToSavepointAsync(savepoint, ct);
                ForgetTheWork(pendingBefore);
                return ex;
            }
        }

        if (relational)
        {
            await using var own = await db.Database.BeginTransactionAsync(ct);
            try
            {
                await work(ct);
                await db.SaveChangesAsync(ct);
                await own.CommitAsync(ct);
                return null;
            }
            catch (Exception ex)
            {
                await own.RollbackAsync(ct);
                ForgetTheWork(pendingBefore);
                return ex;
            }
        }

        try
        {
            await work(ct);
            await db.SaveChangesAsync(ct);
            return null;
        }
        catch (Exception ex)
        {
            ForgetTheWork(pendingBefore);
            return ex;
        }
    }

    /// <summary>
    /// After a rolled-back re-derivation: detaches every tracked typed-ledger row, whatever its state (none of them is what the
    /// database holds any more), and everything else the work staged and did not get to save (its "derived" mark above all: a
    /// mark that outlived its rows would say a version was derived when it was not).
    /// </summary>
    private void ForgetTheWork(HashSet<object> pendingBefore)
    {
        foreach (var entry in db.ChangeTracker.Entries()
                     .Where(e => e.Entity is FarmOperation or ApplicationInputItem or IrrigationEntry or MachineryUsage
                             or ObservationEvent or DisturbanceEvent
                         || (e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted
                             && !pendingBefore.Contains(e.Entity)))
                     .ToList())
        {
            entry.State = EntityState.Detached;
        }
    }

    // ── spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205) — each plot's own context ──────

    /// <summary>
    /// The per-plot rows of these records. Only a row whose <c>farm_id</c> is its record's own farm counts (doctrine E4, as
    /// <see cref="StoredDocumentsAsync"/>). Untracked: a row is never edited, only replaced. Row security applies.
    /// </summary>
    public async Task<IReadOnlyList<DailyLogPlotEntry>> GetPlotEntriesForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(dailyLogIds);
        if (dailyLogIds.Count == 0)
        {
            return [];
        }

        var ids = dailyLogIds as IList<Guid> ?? dailyLogIds.ToList();
        return await (
                from entry in db.DailyLogPlotEntries.AsNoTracking()
                join log in db.DailyLogs.AsNoTracking() on entry.DailyLogId equals log.Id
                where ids.Contains(entry.DailyLogId) && entry.FarmId == log.FarmId
                select entry)
            .ToListAsync(ct);
    }

    /// <summary>
    /// The records over several plots of this farm: all of them, those naming <paramref name="plotId"/>, or those dated in the range
    /// (a missing end is open). Oldest first. Row security applies.
    /// </summary>
    public async Task<IReadOnlyList<Guid>> GetSharedDailyLogIdsAsync(
        Guid farmId, Guid? plotId, DateOnly? from, DateOnly? to, CancellationToken ct = default)
    {
        var typedFarmId = new FarmId(farmId);
        var shared = db.DailyLogs.AsNoTracking()
            .Where(l => l.FarmId == typedFarmId && l.Scope == DailyLogScope.MultiPlot);
        if (plotId is { } plot)
        {
            shared = shared.Where(l => EF.Property<List<Guid>>(l, "_plotIds").Contains(plot));
        }

        if (from is { } first)
        {
            shared = shared.Where(l => l.LogDate >= first);
        }

        if (to is { } last)
        {
            shared = shared.Where(l => l.LogDate <= last);
        }

        return await shared.OrderBy(l => l.LogDate).ThenBy(l => l.Id).Select(l => l.Id).ToListAsync(ct);
    }

    /// <summary>Replaces one record's rows. Called inside <see cref="RunPlotEntryDerivationAsync"/>, which saves the new rows.</summary>
    public async Task ReplacePlotEntriesAsync(
        Guid dailyLogId, IReadOnlyList<DailyLogPlotEntry> entries, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(entries);
        var held = await db.DailyLogPlotEntries.Where(e => e.DailyLogId == dailyLogId).ToListAsync(ct);
        if (held.Count > 0)
        {
            // Deleted FIRST, in its own statement: the new rows take the same (record, plot) places.
            db.DailyLogPlotEntries.RemoveRange(held);
            await db.SaveChangesAsync(ct);
        }

        await db.DailyLogPlotEntries.AddRangeAsync(entries, ct);
    }

    /// <summary>
    /// Doctrine P1 — the isolation of <see cref="RunTypedLedgerRederivationAsync"/>, for the per-plot rows: a SAVEPOINT of the
    /// ambient transaction (or the work's own transaction), so that a failure here can never undo or block the record it
    /// describes. What the caller staged and had not yet saved is saved FIRST, outside the work: its failure is the caller's.
    /// </summary>
    public async Task<Exception?> RunPlotEntryDerivationAsync(Func<CancellationToken, Task> work, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(work);
        await db.SaveChangesAsync(ct);

        var relational = db.Database.IsRelational();
        var ambient = relational ? db.Database.CurrentTransaction : null;
        const string savepoint = "ssf_daily_log_plot_entries";

        if (ambient is not null)
        {
            await ambient.CreateSavepointAsync(savepoint, ct);
            try
            {
                await work(ct);
                await db.SaveChangesAsync(ct);
                await ambient.ReleaseSavepointAsync(savepoint, ct);
                return null;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                await ambient.RollbackToSavepointAsync(savepoint, CancellationToken.None);
                ForgetThePlotEntryWork();
                return ex;
            }
        }

        if (relational)
        {
            await using var own = await db.Database.BeginTransactionAsync(ct);
            try
            {
                await work(ct);
                await db.SaveChangesAsync(ct);
                await own.CommitAsync(ct);
                return null;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                await own.RollbackAsync(CancellationToken.None);
                ForgetThePlotEntryWork();
                return ex;
            }
        }

        try
        {
            await work(ct);
            await db.SaveChangesAsync(ct);
            return null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            ForgetThePlotEntryWork();
            return ex;
        }
    }

    /// <summary>
    /// After a rolled-back derivation: forgets the rows it tracked (none is what the database holds), and takes back the
    /// record's moved clock WITHOUT letting go of the record, which was saved before the work ran and which the caller may
    /// still change.
    /// </summary>
    private void ForgetThePlotEntryWork()
    {
        foreach (var entry in db.ChangeTracker.Entries<DailyLogPlotEntry>().ToList())
        {
            entry.State = EntityState.Detached;
        }

        foreach (var entry in db.ChangeTracker.Entries<DailyLog>().Where(e => e.State == EntityState.Modified).ToList())
        {
            var modified = entry.Property(log => log.ModifiedAtUtc);
            modified.CurrentValue = modified.OriginalValue;
            modified.IsModified = false;
        }
    }

    /// <summary>
    /// RoutineMemory upsert lookup — filter on farm_id + plot_id (nullable) +
    /// operation_type. PlotId null matches farm-wide patterns.
    /// </summary>
    public async Task<RoutinePattern?> GetRoutinePatternAsync(Guid farmId, Guid? plotId, string operationType, CancellationToken ct = default)
    {
        var normalizedOp = (operationType ?? string.Empty).Trim();

        return await db.RoutinePatterns
            .FirstOrDefaultAsync(
                p => p.FarmId == farmId && p.PlotId == plotId && p.OperationType == normalizedOp,
                ct);
    }

    public async Task AddRoutinePatternAsync(RoutinePattern p, CancellationToken ct = default)
    {
        await db.RoutinePatterns.AddAsync(p, ct);
    }

    // ── spec: plr-d10 lane PRV (founder D-26) — who may see one record ─────────────────────────────────────────

    public async Task<IReadOnlyList<Application.Services.RestrictedRecord>> GetRestrictedRecordsAsync(
        IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0)
        {
            return [];
        }

        // Rare by nature (a record the holder narrowed): two bounded reads, no children loaded.
        var logs = await db.DailyLogs
            .AsNoTracking()
            .Where(l => ids.Contains((Guid)l.FarmId) && l.Audience != Domain.RecordPrivacy.RecordAudience.Team)
            .ToListAsync(ct);
        var costs = await db.CostEntries
            .AsNoTracking()
            .Where(c => ids.Contains((Guid)c.FarmId) && c.Audience != Domain.RecordPrivacy.RecordAudience.Team)
            .ToListAsync(ct);
        var recordIds = logs.Select(l => l.Id).Concat(costs.Select(c => c.Id)).ToList();
        var chosen = recordIds.Count == 0
            ? []
            : await db.RecordAudienceMembers
                .AsNoTracking()
                .Where(m => recordIds.Contains(m.RecordId))
                .ToListAsync(ct);
        IReadOnlyCollection<Guid> PeopleOf(string kind, Guid id, Guid farmId) =>
            chosen.Where(m => m.RecordKind == kind && m.RecordId == id && m.FarmId == farmId).Select(m => m.UserId).ToHashSet();

        // spec: plr-d10 lane PRV fix pass 1 (L7) — said through the normal logger, not only a trace event: a narrowed money
        // record whose bill-photo list cannot be read keeps every bill photo of its farm from readers outside its audience.
        foreach (var unreadable in costs.Where(c => Application.Services.RestrictedRecord.BillPhotoIdsUnreadable(c.ClientAttachmentIdsJson)))
        {
            logger?.LogWarning(
                "Record privacy: money record {CostEntryId} on farm {FarmId} has a bill-photo list that cannot be read; every bill photo of that farm is kept from readers outside its audience (fail closed).",
                unreadable.Id, (Guid)unreadable.FarmId);
        }

        return logs
            .Select(l => Application.Services.RestrictedRecord.Of(l, PeopleOf(Domain.RecordPrivacy.RecordKinds.DailyLog, l.Id, (Guid)l.FarmId)))
            .Concat(costs.Select(c => Application.Services.RestrictedRecord.Of(c, PeopleOf(Domain.RecordPrivacy.RecordKinds.CostEntry, c.Id, (Guid)c.FarmId))))
            .ToList();
    }

    // spec: plr-d10 lane MU-4 — see the port: two untracked projections, no children, every record of the farms asked.
    public async Task<IReadOnlyList<Application.Services.RecordPlace>> GetRecordPlacesAsync(
        IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0)
        {
            return [];
        }

        var logs = await db.DailyLogs
            .AsNoTracking()
            .Where(l => ids.Contains((Guid)l.FarmId))
            .Select(l => new
            {
                l.Id,
                l.FarmId,
                l.OperatorUserId,
                l.LogDate,
                l.CreatedAtUtc,
                l.Scope,
                l.PlotId,
                PlotIds = EF.Property<List<Guid>>(l, "_plotIds"),
                l.SourceAiJobId,
            })
            .ToListAsync(ct);
        var costs = await db.CostEntries
            .AsNoTracking()
            .Where(c => ids.Contains((Guid)c.FarmId))
            .Select(c => new
            {
                c.Id,
                c.FarmId,
                c.CreatedByUserId,
                c.EntryDate,
                c.CreatedAtUtc,
                c.PlotId,
                c.SourceAiJobId,
                c.ClientAttachmentIdsJson,
            })
            .ToListAsync(ct);

        return logs
            .Select(l => Application.Services.RecordPlace.OfLog(
                l.Id, (Guid)l.FarmId, (Guid)l.OperatorUserId, l.LogDate, l.CreatedAtUtc, l.Scope, l.PlotId, l.PlotIds, l.SourceAiJobId))
            .Concat(costs.Select(c => Application.Services.RecordPlace.OfCost(
                c.Id, (Guid)c.FarmId, (Guid)c.CreatedByUserId, c.EntryDate, c.CreatedAtUtc, c.PlotId, c.SourceAiJobId,
                c.ClientAttachmentIdsJson)))
            .ToList();
    }

    // spec: plr-d10 lane MU-4 — see the port: one bounded read of his live seats (a superset; the rule decides).
    public async Task<IReadOnlyList<Guid>> GetFarmsMaybeReadByPlaceAsync(
        Guid userId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0 || userId == Guid.Empty)
        {
            return [];
        }

        var typedUserId = new UserId(userId);
        var typedIds = ids.Select(id => new FarmId(id)).ToList();
        var farms = await db.FarmMemberships
            .AsNoTracking()
            .Where(m => typedIds.Contains(m.FarmId) && m.UserId == typedUserId
                && m.Status != MembershipStatus.Revoked && m.Status != MembershipStatus.Exited
                && (m.PlotScope != MembershipPlotScope.AllPlots || m.Role == AppRole.Worker))
            .Select(m => m.FarmId)
            .ToListAsync(ct);
        return farms.Select(f => (Guid)f).Distinct().ToList();
    }

    // spec: plr-d10 pilot lane PERM — see the port: one bounded read of the farms' switch, under the caller's scope.
    public async Task<IReadOnlySet<Guid>> GetFarmsWithMoneyPrivateAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0)
        {
            return new HashSet<Guid>();
        }

        var typedIds = ids.Select(id => new FarmId(id)).ToList();
        var on = await db.Farms
            .AsNoTracking()
            .Where(f => typedIds.Contains(f.Id) && f.MoneyPrivateToHolder)
            .Select(f => f.Id)
            .ToListAsync(ct);
        return on.Select(f => (Guid)f).ToHashSet();
    }

    // spec: plr-d10 (test app register G15) — see the port: one bounded read of the farms' switch, under the caller's scope.
    public async Task<IReadOnlySet<Guid>> GetFarmsAskingPacketPhotoAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0)
        {
            return new HashSet<Guid>();
        }

        var typedIds = ids.Select(id => new FarmId(id)).ToList();
        var on = await db.Farms
            .AsNoTracking()
            .Where(f => typedIds.Contains(f.Id) && f.AskPacketPhotoEveryTime)
            .Select(f => f.Id)
            .ToListAsync(ct);
        return on.Select(f => (Guid)f).ToHashSet();
    }

    // spec: plr-d10 pilot lane PERM (S3) — see the port. Under the pull's user scope a member reads only his OWN seat
    // (p_user_select_memberships), so the farm's other seats are read inside that farm's tenant scope, opened ONLY after the reader is
    // proved its registrant or an Active seat under his own scope (RlsIdentityScope.RunAsFarmAsync, the one sanctioned mechanism). The caller
    // asks it as the pull's LAST read: the farm scope it opens lives until the request's transaction ends, and the reader is a member there.
    public async Task<IReadOnlyList<FarmMembership>> GetLiveSeatsOfFarmForMemberAsync(
        Guid farmId, Guid readerUserId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || readerUserId == Guid.Empty)
        {
            return [];
        }

        var typedFarmId = new FarmId(farmId);
        var typedReader = new UserId(readerUserId);
        var farm = await db.Farms
            .AsNoTracking()
            .Where(f => f.Id == typedFarmId)
            .Select(f => new { f.OwnerUserId, f.OwnerAccountId })
            .FirstOrDefaultAsync(ct);
        if (farm is null || farm.OwnerAccountId.Value == Guid.Empty)
        {
            return [];
        }

        var isMember = farm.OwnerUserId == typedReader
            || await db.FarmMemberships
                .AsNoTracking()
                .AnyAsync(m => m.FarmId == typedFarmId && m.UserId == typedReader && m.Status == MembershipStatus.Active, ct);
        if (!isMember)
        {
            return [];
        }

        return await RlsIdentityScope.RunAsFarmAsync<IReadOnlyList<FarmMembership>>(
            db,
            farmId,
            farm.OwnerAccountId.Value,
            readerUserId,
            async token => await db.FarmMemberships
                .AsNoTracking()
                .Where(m => m.FarmId == typedFarmId && m.Status == MembershipStatus.Active)
                .OrderBy(m => m.GrantedAtUtc)
                .ToListAsync(token),
            ct);
    }

    // spec: plr-d10 pilot lane PERM (S1) — see the port: one bounded read of his live seat on this farm (ix_farm_memberships_farm_user_nonterminal).
    public async Task<bool> HasWorkKindLimitAsync(Guid farmId, Guid userId, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty || userId == Guid.Empty)
        {
            return false;
        }

        var typedFarmId = new FarmId(farmId);
        var typedUserId = new UserId(userId);
        return await db.FarmMemberships
            .AsNoTracking()
            .AnyAsync(m => m.FarmId == typedFarmId && m.UserId == typedUserId
                && m.Status != MembershipStatus.Revoked && m.Status != MembershipStatus.Exited
                && EF.Property<List<string>?>(m, "_allowedWorkKinds") != null, ct);
    }

    // spec: plr-d10 pilot lane PERM — see the port: ids only, on ix (farm_id, log_date).
    public async Task<IReadOnlyList<Guid>> GetMoneyPrivateLogIdsForFarmDateAsync(Guid farmId, DateOnly logDate, CancellationToken ct = default)
    {
        if (farmId == Guid.Empty)
        {
            return [];
        }

        var typedFarmId = new FarmId(farmId);
        return await db.DailyLogs
            .AsNoTracking()
            .Where(l => l.FarmId == typedFarmId && l.LogDate == logDate && l.MoneyAudience != null)
            .Select(l => l.Id)
            .ToListAsync(ct);
    }

    // spec: plr-d10 lane MU-4 — see the port: one untracked projection.
    public async Task<Application.Services.RecordPlace?> GetRecordPlaceAsync(
        string recordKind, Guid recordId, CancellationToken ct = default)
    {
        if (recordKind == Domain.RecordPrivacy.RecordKinds.DailyLog)
        {
            var l = await db.DailyLogs
                .AsNoTracking()
                .Where(x => x.Id == recordId)
                .Select(x => new
                {
                    x.Id,
                    x.FarmId,
                    x.OperatorUserId,
                    x.LogDate,
                    x.CreatedAtUtc,
                    x.Scope,
                    x.PlotId,
                    PlotIds = EF.Property<List<Guid>>(x, "_plotIds"),
                    x.SourceAiJobId,
                })
                .FirstOrDefaultAsync(ct);
            return l is null
                ? null
                : Application.Services.RecordPlace.OfLog(
                    l.Id, (Guid)l.FarmId, (Guid)l.OperatorUserId, l.LogDate, l.CreatedAtUtc, l.Scope, l.PlotId, l.PlotIds, l.SourceAiJobId);
        }

        if (recordKind == Domain.RecordPrivacy.RecordKinds.CostEntry)
        {
            var c = await db.CostEntries
                .AsNoTracking()
                .Where(x => x.Id == recordId)
                .Select(x => new
                {
                    x.Id,
                    x.FarmId,
                    x.CreatedByUserId,
                    x.EntryDate,
                    x.CreatedAtUtc,
                    x.PlotId,
                    x.SourceAiJobId,
                    x.ClientAttachmentIdsJson,
                })
                .FirstOrDefaultAsync(ct);
            return c is null
                ? null
                : Application.Services.RecordPlace.OfCost(
                    c.Id, (Guid)c.FarmId, (Guid)c.CreatedByUserId, c.EntryDate, c.CreatedAtUtc, c.PlotId, c.SourceAiJobId,
                    c.ClientAttachmentIdsJson);
        }

        return null;
    }

    public async Task<IReadOnlyList<Guid>> GetRecordAudienceUserIdsAsync(string recordKind, Guid recordId, CancellationToken ct = default) =>
        await db.RecordAudienceMembers
            .AsNoTracking()
            .Where(m => m.RecordKind == recordKind && m.RecordId == recordId)
            .Select(m => m.UserId)
            .ToListAsync(ct);

    public async Task<Application.Services.RecordAudienceHead?> GetRecordAudienceHeadAsync(
        string recordKind, Guid recordId, CancellationToken ct = default)
    {
        if (recordKind == Domain.RecordPrivacy.RecordKinds.DailyLog)
        {
            var log = await db.DailyLogs
                .AsNoTracking()
                .Where(l => l.Id == recordId)
                .Select(l => new { l.Id, l.FarmId, l.Audience, l.OperatorUserId })
                .FirstOrDefaultAsync(ct);
            return log is null
                ? null
                : new Application.Services.RecordAudienceHead(recordKind, log.Id, (Guid)log.FarmId, log.Audience, log.OperatorUserId.Value);
        }

        if (recordKind == Domain.RecordPrivacy.RecordKinds.CostEntry)
        {
            var entry = await db.CostEntries
                .AsNoTracking()
                .Where(c => c.Id == recordId)
                .Select(c => new { c.Id, c.FarmId, c.Audience, c.CreatedByUserId })
                .FirstOrDefaultAsync(ct);
            return entry is null
                ? null
                : new Application.Services.RecordAudienceHead(recordKind, entry.Id, (Guid)entry.FarmId, entry.Audience, entry.CreatedByUserId.Value);
        }

        return null;
    }

    public async Task ReplaceRecordAudienceMembersAsync(
        Guid farmId, string recordKind, Guid recordId, IReadOnlyCollection<Guid> userIds, DateTime atUtc, CancellationToken ct = default)
    {
        // Only the difference is written: a person who stays chosen keeps his row (no delete + insert of one key).
        var wanted = userIds.Where(id => id != Guid.Empty).ToHashSet();
        var current = await db.RecordAudienceMembers
            .Where(m => m.RecordKind == recordKind && m.RecordId == recordId)
            .ToListAsync(ct);
        db.RecordAudienceMembers.RemoveRange(current.Where(m => !wanted.Contains(m.UserId) || m.FarmId != farmId));
        var kept = current.Where(m => wanted.Contains(m.UserId) && m.FarmId == farmId).Select(m => m.UserId).ToHashSet();
        foreach (var userId in wanted.Where(id => !kept.Contains(id)))
        {
            await db.RecordAudienceMembers.AddAsync(
                new Domain.RecordPrivacy.RecordAudienceMember(Guid.NewGuid(), farmId, recordKind, recordId, userId, atUtc), ct);
        }
    }

    public async Task<IReadOnlyList<Attachment>> GetAttachmentsForEntitiesAsync(
        IReadOnlyCollection<Guid> entityIds, string entityType, CancellationToken ct = default)
    {
        var ids = entityIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return [];
        }

        var normalizedType = entityType.Trim();
        return await db.Attachments
            .AsNoTracking()
            .Where(a => ids.Contains(a.LinkedEntityId) && a.LinkedEntityType == normalizedType)
            .ToListAsync(ct);
    }

    public async Task<IReadOnlyList<Attachment>> GetAttachmentsByIdsAsync(
        IReadOnlyCollection<Guid> attachmentIds, CancellationToken ct = default)
    {
        var ids = attachmentIds.Distinct().ToList();
        return ids.Count == 0
            ? []
            : await db.Attachments.AsNoTracking().Where(a => ids.Contains(a.Id)).ToListAsync(ct);
    }

    public async Task<IReadOnlyList<DayLedger>> GetDayLedgersBySourceCostEntryIdsAsync(
        IReadOnlyCollection<Guid> costEntryIds, CancellationToken ct = default)
    {
        var ids = costEntryIds.Distinct().ToList();
        return ids.Count == 0
            ? []
            : await db.DayLedgers
                .AsNoTracking()
                .Include(x => x.Allocations)
                .Where(x => ids.Contains(x.SourceCostEntryId))
                .ToListAsync(ct);
    }

    // ── spec: plr-d10 lane RATE-1 part A (founder D-72) — each farm's own price and rate list ─────────────────────────
    // Rows are only ever appended (the app role holds SELECT + INSERT on ssf.farm_rates), so every read is AsNoTracking.

    public async Task<bool> TryAddFarmRateAsync(FarmRate rate, AuditEvent created, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(rate);
        ArgumentNullException.ThrowIfNull(created);

        // A SAVEPOINT on the ambient transaction (the push's per-mutation one, or the request's), so a clash rolls back only
        // this version and the caller can look again — the shape of TryAddRecordMoneyAsync above.
        var transaction = db.Database.IsRelational() ? db.Database.CurrentTransaction : null;
        const string savepoint = "ssf_farm_rate";
        if (transaction is not null)
        {
            await transaction.CreateSavepointAsync(savepoint, ct);
        }

        await db.FarmRates.AddAsync(rate, ct);
        await db.AuditEvents.AddAsync(created, ct);
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (IsUniqueViolationOn(ex, "PK_farm_rates") || IsUniqueViolationOn(ex, "ux_farm_rates_line_version"))
        {
            if (transaction is not null)
            {
                await transaction.RollbackToSavepointAsync(savepoint, ct);
            }

            db.Entry(rate).State = EntityState.Detached;
            db.Entry(created).State = EntityState.Detached;
            logger?.LogWarning(
                "Farm rate {FarmRateId} (line {RateLineId}, version {Version}) was not saved: its id or version is already taken.",
                rate.Id, rate.RateLineId, rate.Version);
            return false;
        }
    }

    public async Task<IReadOnlyList<FarmRate>> GetFarmRateLineAsync(Guid rateLineId, CancellationToken ct = default) =>
        await db.FarmRates
            .AsNoTracking()
            .Where(r => r.RateLineId == rateLineId)
            .OrderBy(r => r.Version)
            .ToListAsync(ct);

    public async Task<FarmRate?> GetFarmRateByIdAsync(Guid farmRateId, CancellationToken ct = default) =>
        await db.FarmRates.AsNoTracking().FirstOrDefaultAsync(r => r.Id == farmRateId, ct);

    public async Task<IReadOnlyList<FarmRate>> GetFarmRatesForFarmAsync(Guid farmId, CancellationToken ct = default)
    {
        var farm = new FarmId(farmId);
        return await db.FarmRates
            .AsNoTracking()
            .Where(r => r.FarmId == farm)
            .OrderBy(r => r.RateLineId)
            .ThenBy(r => r.Version)
            .ToListAsync(ct);
    }

    public async Task<List<FarmRate>> GetFarmRatesChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var ids = NormalizeFarmIds(farmIds);
        if (ids.Count == 0)
        {
            return [];
        }

        return await db.FarmRates
            .AsNoTracking()
            .Where(r => ids.Contains((Guid)r.FarmId) && r.CreatedAtUtc > sinceUtc)
            .OrderBy(r => r.CreatedAtUtc)
            .ToListAsync(ct);
    }

    public async Task<PriceConfig?> GetPriceConfigByIdAsync(Guid priceConfigId, CancellationToken ct = default) =>
        await db.PriceConfigs.AsNoTracking().FirstOrDefaultAsync(c => c.Id == priceConfigId, ct);

    public async Task<IReadOnlyList<PriceConfig>> GetPriceConfigsAsync(CancellationToken ct = default) =>
        await db.PriceConfigs
            .AsNoTracking()
            .OrderBy(c => c.ItemName)
            .ThenBy(c => c.Version)
            .ToListAsync(ct);

    private static List<Guid> NormalizeFarmIds(IEnumerable<Guid> farmIds)
    {
        return farmIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
    }

    private sealed class OperatorDirectoryRow
    {
        public Guid UserId { get; set; }
        public string DisplayName { get; set; } = string.Empty;
        public string Role { get; set; } = "WORKER";

        // spec: plr-d10 pilot lane IDENT (S3) - the two names of his own identity card; nothing else of it.
        public string? NameMr { get; set; }
        public string? NameEn { get; set; }
    }
}
