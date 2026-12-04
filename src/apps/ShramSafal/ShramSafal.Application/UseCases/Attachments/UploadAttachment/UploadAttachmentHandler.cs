using System.Globalization;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.Attachments;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;

namespace ShramSafal.Application.UseCases.Attachments.UploadAttachment;

public sealed class UploadAttachmentHandler(
    IShramSafalRepository repository,
    IAttachmentStorageService storageService,
    IClock clock)
    : IHandler<UploadAttachmentCommand, AttachmentDto>
{
    public async Task<Result<AttachmentDto>> HandleAsync(UploadAttachmentCommand command, CancellationToken ct = default)
    {
        if (command.AttachmentId == Guid.Empty || command.UploadedByUserId == Guid.Empty || command.FileStream is null)
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.InvalidCommand);
        }

        // Held for the rest of the transaction: two uploads of one pending photo run one after the other, and the second
        // reads it Finalized below before it writes a byte (review B003, 4 Dec 2026).
        var attachment = await repository.GetAttachmentForChangeAsync(command.AttachmentId, ct);
        if (attachment is null)
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.AttachmentNotFound);
        }

        var canWriteFarm = await repository.IsUserMemberOfFarmAsync(attachment.FarmId, command.UploadedByUserId, ct);
        if (!canWriteFarm)
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.Forbidden);
        }

        if (attachment.Status == AttachmentStatus.Finalized)
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.AttachmentAlreadyFinalized);
        }

        if (!string.IsNullOrWhiteSpace(command.UploadedMimeType) &&
            !string.Equals(
                NormalizeMimeType(command.UploadedMimeType),
                NormalizeMimeType(attachment.MimeType),
                StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure<AttachmentDto>(ShramSafalErrors.InvalidCommand);
        }

        // Stage A0 / A3 — the ledger records the actor's role ON THIS FARM; see
        // UpdateFarmBoundaryHandler for the full reasoning. The farm comes from the
        // STORED attachment, never from the command: an uploader must not be able to
        // name a farm they are not acting on. Null is unreachable — the
        // IsUserMemberOfFarmAsync gate above used the same predicate on the same farm.
        var resolvedActorRole = await repository.GetUserRoleForFarmAsync(
            attachment.FarmId, command.UploadedByUserId, ct);

        var nowUtc = clock.UtcNow;
        var relativePath = BuildRelativePath(attachment, nowUtc, command.ClientFileName);
        var bytesWritten = await storageService.SaveAsync(relativePath, command.FileStream, attachment.MimeType, ct);
        attachment.MarkUploaded(relativePath, bytesWritten, nowUtc);
        attachment.FinalizeUpload(nowUtc);

        // DATA_PRINCIPLE_SPINE sub-phase 04.3b — migrate from AuditEvent.Create
        // (sentinel provenance) to AuditEventFactory.Create with the real
        // X-Device-Id / IP hash / X-App-Version sourced from the endpoint's
        // AuditContextAccessor.
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "Attachment",
                entityId: attachment.Id,
                action: "UploadedAndFinalized",
                actorUserId: command.UploadedByUserId,
                actorRole: resolvedActorRole?.ToString().ToLowerInvariant() ?? "unknown",
                payload: new
                {
                    attachment.Id,
                    attachment.LinkedEntityId,
                    attachment.LinkedEntityType,
                    attachment.FileName,
                    attachment.MimeType,
                    attachment.LocalPath,
                    attachment.SizeBytes,
                    attachment.Status
                },
                farmId: (Guid)attachment.FarmId,
                clientCommandId: command.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(command.ClientAppVersion)
                    ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                    : command.ClientAppVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);

        await repository.SaveChangesAsync(ct);
        return Result.Success(attachment.ToDto());
    }

    private static string BuildRelativePath(Domain.Attachments.Attachment attachment, DateTime nowUtc, string? clientFileName)
    {
        var year = nowUtc.ToString("yyyy", CultureInfo.InvariantCulture);
        var month = nowUtc.ToString("MM", CultureInfo.InvariantCulture);
        var farmSegment = ((Guid)attachment.FarmId).ToString("N", CultureInfo.InvariantCulture);
        var attachmentSegment = attachment.Id.ToString("N", CultureInfo.InvariantCulture);
        var safeName = ResolveSafeFileName(attachment.Id, attachment.FileName, attachment.MimeType, clientFileName);
        return $"attachments/{farmSegment}/{year}/{month}/{attachmentSegment}/{safeName}";
    }

    private static string ResolveSafeFileName(Guid attachmentId, string fileName, string mimeType, string? clientFileName)
    {
        var extension = ResolveExtension(fileName, mimeType, clientFileName);
        return $"{attachmentId:N}{extension}";
    }

    private static string ResolveExtension(string fileName, string mimeType, string? clientFileName)
    {
        var extension = Path.GetExtension(clientFileName);
        if (string.IsNullOrWhiteSpace(extension))
        {
            extension = Path.GetExtension(fileName);
        }

        if (!string.IsNullOrWhiteSpace(extension) && extension.Length <= 12)
        {
            return extension.ToLowerInvariant();
        }

        return mimeType switch
        {
            "image/jpeg" => ".jpg",
            "image/png" => ".png",
            "image/webp" => ".webp",
            "application/pdf" => ".pdf",
            _ => string.Empty
        };
    }

    private static string NormalizeMimeType(string? mimeType)
    {
        if (string.IsNullOrWhiteSpace(mimeType))
        {
            return string.Empty;
        }

        var normalized = mimeType.Trim().ToLowerInvariant();
        var separator = normalized.IndexOf(';');
        return separator > 0 ? normalized[..separator] : normalized;
    }
}
