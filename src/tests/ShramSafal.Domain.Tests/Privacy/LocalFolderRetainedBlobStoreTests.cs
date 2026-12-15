// spec: voice-diary-e2e-2026-05-17 (B.11) - R14 test check G12 (15 Dec 2026)
//
// The PC test server has no cloud bucket, so "keep my voice" answered 500
// ("RetainedBlobStore:BucketName is not configured"). LocalFolderRetainedBlobStore
// keeps the sealed voice bytes as files under RetainedBlobStoreOptions.LocalFolder
// and the metadata rows in ssf.voice_clips_retained, honouring the SAME
// IRetainedBlobStore contract S3RetainedBlobStore honours. TEST SERVER ONLY.
//
// These tests are written from the port contract (IRetainedBlobStore) and the
// cloud store's behaviour, not from the local store's body. NO DATABASE: the
// metadata rows live in an EF Core in-memory store, one per test. Every test gets
// its own fresh temp folder, removed afterwards.

using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using ShramSafal.Application.Privacy.Ports;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Privacy;
using Xunit;
using MsOptions = Microsoft.Extensions.Options.Options;

namespace ShramSafal.Domain.Tests.Privacy;

public sealed class LocalFolderRetainedBlobStoreTests : IDisposable
{
    private static readonly DateTime FixedNow = new(2026, 12, 15, 9, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime FixedRecordedAt = new(2026, 12, 14, 7, 45, 0, DateTimeKind.Utc);

    // Fake 16-byte values written as code: a literal Base64 string trips the commit's secret scan.
    private static readonly string FakeIv = Convert.ToBase64String(new byte[16]);
    private static readonly string FakeAuthTag = Convert.ToBase64String(Enumerable.Repeat((byte)1, 16).ToArray());

    private readonly string _base;
    private readonly string _root;
    private readonly string _dbName = $"lfrbs-{Guid.NewGuid():N}";
    private readonly InMemoryDatabaseRoot _dbRoot = new();
    private readonly List<ShramSafalDbContext> _contexts = new();

    public LocalFolderRetainedBlobStoreTests()
    {
        // The store root sits three levels below the per-test base folder, so
        // a "../.." escape lands inside the base folder where it can be seen
        // and cleaned up, never somewhere shared.
        _base = Path.Combine(Path.GetTempPath(), "agrisync-lfrbs-tests", Guid.NewGuid().ToString("N"));
        _root = Path.Combine(_base, "a", "b", "store");
        Directory.CreateDirectory(_root);
    }

    public void Dispose()
    {
        foreach (var db in _contexts)
        {
            db.Dispose();
        }

        try
        {
            if (Directory.Exists(_base))
            {
                Directory.Delete(_base, recursive: true);
            }
        }
        catch (IOException)
        {
            // Best-effort cleanup of this test's own unique folder.
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    // ---------------------------------------------------------------------
    // 1. Persist then read back by the owner
    // ---------------------------------------------------------------------

    [Fact]
    public async Task Persist_then_GetByIdAsync_by_the_owner_returns_the_exact_bytes_and_the_metadata()
    {
        var owner = Guid.NewGuid();
        var clipId = Guid.NewGuid();
        var bytes = SampleBytes(seed: 1);
        var metadata = Clip(clipId, owner);

        var returned = await NewStore().PersistAsync(metadata, bytes, CancellationToken.None);

        returned.Should().Be(clipId);

        var result = await NewStore().GetByIdAsync(clipId, owner, CancellationToken.None);

        result.Should().NotBeNull();
        result!.ClipId.Should().Be(clipId);
        result.UserId.Should().Be(owner);
        result.RecordedAtUtc.Should().Be(FixedRecordedAt);
        result.S3Key.Should().Be(VoiceClipRetained.BuildS3Key(owner, clipId));
        result.DekId.Should().Be("dek-2026-12-15");
        result.IvBase64.Should().Be(FakeIv);
        result.AuthTagBase64.Should().Be(FakeAuthTag);
        result.DurationSeconds.Should().Be(17);
        result.Language.Should().Be("mr-IN");
        result.CipherBytes.Should().Equal(bytes, "the server never decrypts or transforms the sealed bytes");

        // The bytes live as a file under the configured folder, stored exactly as given.
        var files = FilesUnder(_root);
        files.Should().ContainSingle("one clip is one file under the local folder");
        File.ReadAllBytes(files[0]).Should().Equal(bytes);

        // And the metadata row landed in ssf.voice_clips_retained.
        var row = await NewDb().VoiceClipsRetained.AsNoTracking().SingleAsync();
        row.ClipId.Should().Be(clipId);
        row.UserId.Should().Be(owner);
    }

    // ---------------------------------------------------------------------
    // 2. Idempotent re-persist by the owner
    // ---------------------------------------------------------------------

    [Fact]
    public async Task Persist_twice_by_the_same_owner_and_clip_id_returns_the_same_id_keeps_one_row_and_leaves_the_bytes_unchanged()
    {
        var owner = Guid.NewGuid();
        var clipId = Guid.NewGuid();
        var first = SampleBytes(seed: 2);
        var second = SampleBytes(seed: 99);

        var id1 = await NewStore().PersistAsync(Clip(clipId, owner), first, CancellationToken.None);
        // The phone re-fires the archive call after a flaky network: a fresh
        // metadata object with the same client-minted id, in a fresh scope.
        var id2 = await NewStore().PersistAsync(Clip(clipId, owner), second, CancellationToken.None);

        id1.Should().Be(clipId);
        id2.Should().Be(clipId);

        (await NewDb().VoiceClipsRetained.CountAsync()).Should().Be(1);

        var result = await NewStore().GetByIdAsync(clipId, owner, CancellationToken.None);
        result.Should().NotBeNull();
        result!.CipherBytes.Should().Equal(first, "a repeat persist of a stored clip is a no-op");

        var files = FilesUnder(_root);
        files.Should().ContainSingle();
        File.ReadAllBytes(files[0]).Should().Equal(first);
    }

    // ---------------------------------------------------------------------
    // 3. Same clip id from another account
    // ---------------------------------------------------------------------

    [Fact]
    public async Task Persist_of_a_clip_id_already_held_by_another_owner_throws_RetainedClipIdConflictException()
    {
        var owner = Guid.NewGuid();
        var stranger = Guid.NewGuid();
        var clipId = Guid.NewGuid();
        var ownerBytes = SampleBytes(seed: 3);

        await NewStore().PersistAsync(Clip(clipId, owner), ownerBytes, CancellationToken.None);

        Func<Task> act = () => NewStore().PersistAsync(Clip(clipId, stranger), SampleBytes(seed: 4), CancellationToken.None);

        (await act.Should().ThrowAsync<RetainedClipIdConflictException>())
            .Which.ClipId.Should().Be(clipId);

        // Nothing was acknowledged or stored for the stranger.
        var row = await NewDb().VoiceClipsRetained.AsNoTracking().SingleAsync();
        row.UserId.Should().Be(owner);
        FilesUnder(_root).Should().ContainSingle("no audio is kept for a recording that was refused");

        var ownerView = await NewStore().GetByIdAsync(clipId, owner, CancellationToken.None);
        ownerView.Should().NotBeNull();
        ownerView!.CipherBytes.Should().Equal(ownerBytes);
    }

    // ---------------------------------------------------------------------
    // 4. Read by a non-owner
    // ---------------------------------------------------------------------

    [Fact]
    public async Task GetByIdAsync_by_a_caller_who_is_not_the_owner_returns_null()
    {
        var owner = Guid.NewGuid();
        var other = Guid.NewGuid();
        var clipId = Guid.NewGuid();

        await NewStore().PersistAsync(Clip(clipId, owner), SampleBytes(seed: 5), CancellationToken.None);

        var result = await NewStore().GetByIdAsync(clipId, other, CancellationToken.None);

        result.Should().BeNull();
    }

    // ---------------------------------------------------------------------
    // 5. Whole-user delete
    // ---------------------------------------------------------------------

    [Fact]
    public async Task DeleteRetainedVoiceForUserAsync_removes_the_file_and_the_row_reports_Removed_1_then_Nothing_on_repeat()
    {
        var owner = Guid.NewGuid();
        var clipId = Guid.NewGuid();

        await NewStore().PersistAsync(Clip(clipId, owner), SampleBytes(seed: 6), CancellationToken.None);
        FilesUnder(_root).Should().ContainSingle();

        var outcome = await NewStore().DeleteRetainedVoiceForUserAsync(owner, CancellationToken.None);

        outcome.Should().Be(RetainedVoiceDeletionOutcome.Removed(1));
        outcome.Status.Should().Be(RetainedVoiceDeletionStatus.Deleted);
        outcome.BlobsDeleted.Should().Be(1);
        outcome.MetadataRowsRemoved.Should().Be(1);
        outcome.CanBeReportedAsDeleted.Should().BeTrue();

        FilesUnder(_root).Should().BeEmpty("the audio itself is gone, not only its pointer");
        (await NewDb().VoiceClipsRetained.CountAsync()).Should().Be(0);
        (await NewStore().GetByIdAsync(clipId, owner, CancellationToken.None)).Should().BeNull();

        var again = await NewStore().DeleteRetainedVoiceForUserAsync(owner, CancellationToken.None);

        again.Should().Be(RetainedVoiceDeletionOutcome.Nothing);
        again.Status.Should().Be(RetainedVoiceDeletionStatus.NothingToDelete);
        again.BlobsDeleted.Should().Be(0);
        again.MetadataRowsRemoved.Should().Be(0);
    }

    // ---------------------------------------------------------------------
    // 6. A key that would leave the folder
    // ---------------------------------------------------------------------

    [Theory]
    [InlineData("backslash-dotdot")]
    [InlineData("slash-dotdot")]
    [InlineData("absolute")]
    public async Task Persist_with_a_key_that_would_leave_the_folder_is_refused_and_writes_no_file_and_no_row(string kind)
    {
        var owner = Guid.NewGuid();
        var clipId = Guid.NewGuid();

        // Where each escape would land if it were followed: inside this test's
        // own base folder, never anywhere shared.
        var (key, wouldLandAt) = kind switch
        {
            "backslash-dotdot" => ("..\\..\\escape-backslash.bin", Path.Combine(_base, "a", "escape-backslash.bin")),
            "slash-dotdot" => ("../../escape-slash.bin", Path.Combine(_base, "a", "escape-slash.bin")),
            "absolute" => (Path.Combine(_base, "outside", "escape-absolute.bin"), Path.Combine(_base, "outside", "escape-absolute.bin")),
            _ => throw new ArgumentOutOfRangeException(nameof(kind)),
        };

        var metadata = Clip(clipId, owner, s3Key: key);

        Func<Task> act = () => NewStore().PersistAsync(metadata, SampleBytes(seed: 7), CancellationToken.None);

        await act.Should().ThrowAsync<InvalidOperationException>();

        File.Exists(wouldLandAt).Should().BeFalse("no byte may be written outside the configured folder");
        FilesUnder(_base).Should().BeEmpty("a refused persist writes no file at all");
        (await NewDb().VoiceClipsRetained.CountAsync()).Should().Be(0, "a refused persist lands no row");
    }

    // ---------------------------------------------------------------------
    // 7. Row present, file missing
    // ---------------------------------------------------------------------

    [Fact]
    public async Task GetByIdAsync_returns_null_when_the_row_exists_but_its_file_is_missing()
    {
        var owner = Guid.NewGuid();
        var clipId = Guid.NewGuid();

        await NewStore().PersistAsync(Clip(clipId, owner), SampleBytes(seed: 8), CancellationToken.None);

        var files = FilesUnder(_root);
        files.Should().ContainSingle();
        File.Delete(files[0]);

        (await NewDb().VoiceClipsRetained.CountAsync()).Should().Be(1, "the row is still there");

        var result = await NewStore().GetByIdAsync(clipId, owner, CancellationToken.None);

        result.Should().BeNull();
    }

    // ---------------------------------------------------------------------
    // 8. Empty bytes
    // ---------------------------------------------------------------------

    [Fact]
    public async Task Persist_of_empty_bytes_is_refused_with_ArgumentException_and_stores_nothing()
    {
        var owner = Guid.NewGuid();
        var clipId = Guid.NewGuid();

        Func<Task> act = () => NewStore().PersistAsync(Clip(clipId, owner), Array.Empty<byte>(), CancellationToken.None);

        (await act.Should().ThrowAsync<ArgumentException>())
            .Which.ParamName.Should().Be("cipherBytes");

        FilesUnder(_root).Should().BeEmpty();
        (await NewDb().VoiceClipsRetained.CountAsync()).Should().Be(0);
    }

    // ---------------------------------------------------------------------
    // Construction: the store needs a folder
    // ---------------------------------------------------------------------

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_LocalFolder_is_refused_when_the_store_is_built(string? folder)
    {
        var options = MsOptions.Create(new RetainedBlobStoreOptions { LocalFolder = folder });

        Action act = () => _ = new LocalFolderRetainedBlobStore(options, NewDb());

        act.Should().Throw<InvalidOperationException>()
            .WithMessage("*LocalFolder*");
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    /// <summary>A fresh DbContext over this test's in-memory store (one scope per call, like the API).</summary>
    private ShramSafalDbContext NewDb()
    {
        var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseInMemoryDatabase(_dbName, _dbRoot)
            .Options);
        _contexts.Add(db);
        return db;
    }

    private LocalFolderRetainedBlobStore NewStore() =>
        new(MsOptions.Create(new RetainedBlobStoreOptions { LocalFolder = _root }), NewDb());

    private static VoiceClipRetained Clip(Guid clipId, Guid userId, string? s3Key = null) =>
        VoiceClipRetained.Create(
            clipId: clipId,
            userId: userId,
            recordedAtUtc: FixedRecordedAt,
            s3Key: s3Key ?? VoiceClipRetained.BuildS3Key(userId, clipId),
            dekId: "dek-2026-12-15",
            ivBase64: FakeIv,
            authTagBase64: FakeAuthTag,
            durationSeconds: 17,
            language: "mr-IN",
            consentAuditId: null,
            nowUtc: FixedNow);

    /// <summary>Every byte value 0..255 plus a seeded tail, so any text conversion of the bytes would show.</summary>
    private static byte[] SampleBytes(int seed)
    {
        var tail = new byte[64];
        new Random(seed).NextBytes(tail);
        var all = new byte[256 + tail.Length];
        for (var i = 0; i < 256; i++)
        {
            all[i] = (byte)i;
        }

        tail.CopyTo(all, 256);
        return all;
    }

    private static string[] FilesUnder(string folder) =>
        Directory.Exists(folder)
            ? Directory.GetFiles(folder, "*", SearchOption.AllDirectories)
            : Array.Empty<string>();
}
