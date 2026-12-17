// spec: voice-diary-e2e-2026-05-17 (B.11) — local-folder twin of S3RetainedBlobStore.
//
// 15 Dec 2026 (R14 test check G12): the PC test server has no cloud bucket
// and must never write to the live one, so POST /shramsafal/voice-diary/persist
// answered 500 ("RetainedBlobStore:BucketName is not configured") and
// "keep my voice" could never work there. This adapter keeps the retained
// ciphertext as files under RetainedBlobStore:LocalFolder instead.
//
// TEST SERVER ONLY. Production keeps S3RetainedBlobStore; the Bootstrapper
// registers this class only when LocalFolder is set and refuses to start when
// LocalFolder and BucketName are both set.
//
// Behaviour mirrors S3RetainedBlobStore method by method (same metadata rows
// in ssf.voice_clips_retained, same owner checks, same outcomes); only the
// byte store differs. File path = LocalFolder + the S3 key with '/' turned
// into the OS separator. The server NEVER decrypts: bytes are stored exactly
// as given (Phase 05.6 envelope-encryption invariant).

using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Privacy.Ports;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Privacy;

public sealed class LocalFolderRetainedBlobStore : IRetainedBlobStore
{
    private readonly ShramSafalDbContext _db;
    private readonly string _rootFullPath;
    private readonly string _rootWithSeparator;

    public LocalFolderRetainedBlobStore(
        IOptions<RetainedBlobStoreOptions> opt,
        ShramSafalDbContext db)
    {
        ArgumentNullException.ThrowIfNull(opt);
        _db = db;

        var folder = opt.Value.LocalFolder;
        if (string.IsNullOrWhiteSpace(folder))
        {
            throw new InvalidOperationException(
                "RetainedBlobStore:LocalFolder is not configured. The local-folder retained "
                + "voice store is for the test server only and needs a folder to write into.");
        }

        _rootFullPath = Path.GetFullPath(folder.Trim());
        _rootWithSeparator = Path.EndsInDirectorySeparator(_rootFullPath)
            ? _rootFullPath
            : _rootFullPath + Path.DirectorySeparatorChar;
    }

    /// <summary>
    /// Same contract as <see cref="S3RetainedBlobStore.DeleteRetainedVoiceForUserAsync"/>:
    /// whole-user purge for DPDP §12 erasure and account closure. Files are
    /// deleted BEFORE the rows (a crash leaves a retryable orphan row, never
    /// an orphan file no row can find).
    /// </summary>
    public async Task<RetainedVoiceDeletionOutcome> DeleteRetainedVoiceForUserAsync(
        Guid userId,
        CancellationToken ct)
    {
        if (userId == Guid.Empty)
        {
            return RetainedVoiceDeletionOutcome.Nothing;
        }

        var rows = await _db.VoiceClipsRetained
            .Where(c => c.UserId == userId)
            .ToListAsync(ct)
            .ConfigureAwait(false);

        if (rows.Count == 0)
        {
            return RetainedVoiceDeletionOutcome.Nothing;
        }

        // Resolve every path first so a bad key refuses the whole purge
        // before any file is touched.
        var paths = rows.Select(r => ResolveBlobPath(r.S3Key)).ToList();

        foreach (var path in paths)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                // File.Delete is a no-op when the file is already gone.
                File.Delete(path);
            }
            catch (DirectoryNotFoundException)
            {
                // Already gone (folder never created or removed) — fine,
                // same as S3 NotFound on a re-run.
            }
        }

        _db.VoiceClipsRetained.RemoveRange(rows);
        await _db.SaveChangesAsync(ct).ConfigureAwait(false);
        return RetainedVoiceDeletionOutcome.Removed(rows.Count);
    }

    public async Task<Guid> PersistAsync(
        VoiceClipRetained metadata,
        byte[] cipherBytes,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(metadata);
        ArgumentNullException.ThrowIfNull(cipherBytes);

        if (cipherBytes.Length == 0)
        {
            throw new ArgumentException("cipherBytes is empty", nameof(cipherBytes));
        }

        var path = ResolveBlobPath(metadata.S3Key);

        // Idempotency: same client-supplied clipId for the same owner is a
        // no-op; another owner's clipId is a conflict, never a "success".
        var existing = await _db.VoiceClipsRetained
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.ClipId == metadata.ClipId, ct)
            .ConfigureAwait(false);
        if (existing is not null)
        {
            if (existing.UserId != metadata.UserId)
            {
                throw new RetainedClipIdConflictException(metadata.ClipId);
            }

            return existing.ClipId;
        }

        // Exists-then-write short-circuit (mirrors S3 HEAD-then-PUT): a
        // previous run that wrote the file but crashed before the row insert
        // keeps its file; we still insert the row below.
        if (!File.Exists(path))
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var tmp = path + ".tmp";
            try
            {
                await File.WriteAllBytesAsync(tmp, cipherBytes, ct).ConfigureAwait(false);
                File.Move(tmp, path, overwrite: true);
            }
            catch
            {
                TryDelete(tmp);
                throw;
            }
        }

        await _db.VoiceClipsRetained.AddAsync(metadata, ct).ConfigureAwait(false);
        await _db.SaveChangesAsync(ct).ConfigureAwait(false);

        return metadata.ClipId;
    }

    public async Task<RetainedClipResult?> GetByIdAsync(
        Guid clipId,
        Guid callerUserId,
        CancellationToken ct)
    {
        if (clipId == Guid.Empty || callerUserId == Guid.Empty)
        {
            return null;
        }

        // App-layer ownership filter, identical to S3RetainedBlobStore.
        var row = await _db.VoiceClipsRetained
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.ClipId == clipId && c.UserId == callerUserId, ct)
            .ConfigureAwait(false);

        if (row is null)
        {
            return null;
        }

        var path = ResolveBlobPath(row.S3Key);

        byte[] cipher;
        try
        {
            cipher = await File.ReadAllBytesAsync(path, ct).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            // Row points at a missing file — "no clip found", not a 500
            // (same as S3 NotFound).
            return null;
        }

        return new RetainedClipResult(
            ClipId: row.ClipId,
            UserId: row.UserId,
            RecordedAtUtc: row.RecordedAtUtc,
            S3Key: row.S3Key,
            DekId: row.DekId,
            IvBase64: row.IvBase64,
            AuthTagBase64: row.AuthTagBase64,
            DurationSeconds: row.DurationSeconds,
            Language: row.Language,
            CipherBytes: cipher);
    }

    public async Task<IReadOnlyList<VoiceClipRetainedListItem>> GetByRangeAsync(
        Guid userId,
        DateOnly from,
        DateOnly to,
        CancellationToken ct)
    {
        if (userId == Guid.Empty)
        {
            return Array.Empty<VoiceClipRetainedListItem>();
        }

        if (to < from)
        {
            return Array.Empty<VoiceClipRetainedListItem>();
        }

        var fromUtc = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        // Inclusive on `to` — end-of-day exclusive ceiling.
        var toUtc = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        var rows = await _db.VoiceClipsRetained
            .AsNoTracking()
            .Where(c => c.UserId == userId
                        && c.RecordedAtUtc >= fromUtc
                        && c.RecordedAtUtc < toUtc)
            .OrderByDescending(c => c.RecordedAtUtc)
            .Select(c => new VoiceClipRetainedListItem(
                c.ClipId,
                c.RecordedAtUtc,
                c.DurationSeconds,
                c.Language,
                c.S3Key))
            .ToListAsync(ct)
            .ConfigureAwait(false);

        return rows;
    }

    /// <summary>
    /// LocalFolder + key (with both '/' and '\' read as the OS separator, on
    /// every OS). Refuses any key whose resolved full path is not strictly
    /// inside the LocalFolder (e.g. "..", a rooted path, or a drive-relative
    /// path). On Linux '\' is an ordinary file-name character, so without the
    /// second replace "..\..\x" would be written inside the folder under that
    /// literal name instead of being refused as it is on Windows.
    /// </summary>
    private string ResolveBlobPath(string s3Key)
    {
        if (string.IsNullOrWhiteSpace(s3Key))
        {
            throw new InvalidOperationException("Retained clip key is empty.");
        }

        var relative = s3Key
            .Replace('\\', Path.DirectorySeparatorChar)
            .Replace('/', Path.DirectorySeparatorChar);
        var full = Path.GetFullPath(Path.Combine(_rootFullPath, relative));

        var comparison = OperatingSystem.IsWindows()
            ? StringComparison.OrdinalIgnoreCase
            : StringComparison.Ordinal;
        if (!full.StartsWith(_rootWithSeparator, comparison))
        {
            throw new InvalidOperationException(
                "Retained clip key resolves outside RetainedBlobStore:LocalFolder; refused.");
        }

        return full;
    }

    private static void TryDelete(string path)
    {
        try
        {
            File.Delete(path);
        }
        catch (IOException)
        {
            // Best effort: a stray .tmp is overwritten by the next attempt.
        }
        catch (UnauthorizedAccessException)
        {
            // Same.
        }
    }
}
