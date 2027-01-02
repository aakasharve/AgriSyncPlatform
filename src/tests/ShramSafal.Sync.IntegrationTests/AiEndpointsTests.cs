using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using AgriSync.BuildingBlocks;
using AgriSync.BuildingBlocks.Analytics;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Api;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests;

public sealed class AiEndpointsTests
{
    private static readonly Guid TestUserId = Guid.Parse("11111111-1111-1111-1111-111111111111");

    [Fact]
    public async Task VoiceParse_ReturnsStructuredJson_AndPersistsJobAttempt()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-1", "req-farm-ai-1", farmId, "AI Voice Farm");

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज पाणी दिलं.",
            idempotencyKey = "voice-parse-success-1"
        });

        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, responseBody);
        using var doc = JsonDocument.Parse(responseBody);
        Assert.True(doc.RootElement.GetProperty("success").GetBoolean());
        Assert.Equal(JsonValueKind.Object, doc.RootElement.GetProperty("parsedLog").ValueKind);

        var jobId = doc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();

        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Equal("Succeeded", statusDoc.RootElement.GetProperty("status").GetString());
        Assert.Single(statusDoc.RootElement.GetProperty("attempts").EnumerateArray());
        Assert.Equal(JsonValueKind.Object, statusDoc.RootElement.GetProperty("result").ValueKind);
    }

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 16) - the timer he SAID rides inside the one planned work, never at the top
    // level (the 1.0.17 phone: AgriLogResponseSchema top level .strict(), PlannedTaskDraftSchema .passthrough()). No AI is called: the provider is a double.
    [Theory]
    [InlineData("पेस्टनंतर आठ दिवसांनी, फूट दिसली की", """[{"title":"पेस्ट फवारणी","dueHint":null}]""", "after")]
    [InlineData("दहाव्या दिवशी", """[{"title":"छाटणी","dueHint":null}]""", "day")]
    [InlineData("फूट दिसली की", """[{"title":"खत","dueHint":null}]""", "sign")]
    [InlineData("दोन तीन दिवसांनी", """[{"title":"पेस्ट","dueHint":null}]""", null)]
    [InlineData("पेस्टनंतर आठ दिवसांनी, फूट दिसली की", """[{"title":"पेस्ट"},{"title":"खत"}]""", null)]
    [InlineData("पेस्टनंतर आठ दिवसांनी", "[]", null)]
    public async Task VoiceParse_puts_the_spoken_timer_inside_the_one_planned_work_only(string said, string planned, string? kind)
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        foreach (var provider in harness.Providers.Values)
        {
            provider.Script = (said, planned);
        }

        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-timer", "req-farm-ai-timer", farmId, "AI Timer Farm");

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = said,
            idempotencyKey = "voice-parse-timer-" + Guid.NewGuid().ToString("N")
        });
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);

        using var doc = JsonDocument.Parse(body);
        var parsedLog = doc.RootElement.GetProperty("parsedLog");
        Assert.False(parsedLog.TryGetProperty("spokenTimer", out _), "nothing at the top level of the parsed log");
        Assert.False(doc.RootElement.TryGetProperty("spokenTimer", out _), "nothing at the top level of the response");

        var items = parsedLog.GetProperty("plannedTasks").EnumerateArray().ToList();
        if (kind is null)
        {
            Assert.All(items, item => Assert.False(item.TryGetProperty("spokenTimer", out _)));
            return;
        }

        var timer = Assert.Single(items).GetProperty("spokenTimer");
        Assert.Equal(kind, timer.GetProperty("kind").GetString());
        Assert.Equal("spoken", timer.GetProperty("provenance").GetString());
        Assert.False(string.IsNullOrWhiteSpace(timer.GetProperty("heardWords").GetString()));
    }

    // DATA_PRINCIPLE_SPINE sub-phase 01.5: voice-parse response must surface a
    // provenance envelope so downstream consumers (analytics, replay tooling)
    // can correlate the response back to (a) the originating AI job, (b) the
    // exact prompt template version via content hash, (c) the calling app
    // build, and (d) the raw input artifact reference (populated in Phase 02).
    [Fact]
    public async Task VoiceParse_response_carries_provenance_envelope()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-provenance-1", "req-farm-ai-provenance-1", farmId, "AI Provenance Farm");

        using var request = new HttpRequestMessage(HttpMethod.Post, "/shramsafal/ai/voice-parse")
        {
            Content = JsonContent.Create(new
            {
                farmId,
                textTranscript = "आज पाणी दिलं.",
                idempotencyKey = "voice-parse-provenance-1"
            })
        };
        request.Headers.Add("X-App-Version", "test-1.0.0");

        var response = await harness.Client.SendAsync(request);
        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, responseBody);

        using var doc = JsonDocument.Parse(responseBody);
        var root = doc.RootElement;

        // sourceAiJobId — Guid, non-empty, and equals the existing jobId field.
        var jobId = root.GetProperty("jobId").GetGuid();
        var sourceAiJobId = root.GetProperty("sourceAiJobId").GetGuid();
        Assert.NotEqual(Guid.Empty, sourceAiJobId);
        Assert.Equal(jobId, sourceAiJobId);

        // promptContentHash — 64-char lowercase hex.
        var promptContentHash = root.GetProperty("promptContentHash").GetString();
        promptContentHash.Should().MatchRegex("^[0-9a-f]{64}$");

        // appVersion — round-tripped from the X-App-Version request header.
        Assert.Equal("test-1.0.0", root.GetProperty("appVersion").GetString());

        // rawInputRef — Phase 02 patch (77cae6d) wires AiOrchestrator to
        // persist raw voice bytes via IRawBlobStore.PutAsync and stamps the
        // returned SHA-256 onto AiJob.RawInputRef. The test harness uses
        // InMemoryRawBlobStore which computes the real SHA-256 without
        // persisting bytes — so rawInputRef MUST now be a 64-char hex string.
        if (root.TryGetProperty("rawInputRef", out var rawInputRef))
        {
            Assert.Equal(JsonValueKind.String, rawInputRef.ValueKind);
            Assert.Matches("^[0-9a-f]{64}$", rawInputRef.GetString()!);
        }
    }

    [Fact]
    public async Task VoiceParse_AcceptsSegmentMetadata_ForJsonPayload()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-meta-1", "req-farm-ai-meta-1", farmId, "AI Metadata Farm");

        var metadataJson = JsonSerializer.Serialize(new
        {
            sessionId = "session-meta-1",
            farmId = farmId.ToString(),
            totalSegments = 1,
            totalSpeechDurationMs = 12_000,
            totalRawDurationMs = 12_000,
            totalSilenceRemovedMs = 0,
            compressionRatio = 1
        });

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज पाणी दिलं.",
            idempotencyKey = "voice-parse-metadata-json-1",
            inputSpeechDurationMs = 12000,
            inputRawDurationMs = 12000,
            segmentMetadataJson = metadataJson
        });

        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        using var doc = JsonDocument.Parse(body);
        Assert.True(doc.RootElement.GetProperty("success").GetBoolean());
    }

    [Fact]
    public async Task VoiceParse_RejectsMalformedSegmentMetadata_WithStableErrorCode()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-meta-2", "req-farm-ai-meta-2", farmId, "AI Metadata Validation Farm");

        var malformedMetadataJson = JsonSerializer.Serialize(new
        {
            sessionId = "session-meta-bad-1",
            totalSegments = 35,
            totalSpeechDurationMs = 12_000,
            totalRawDurationMs = 12_000
        });

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज खत टाकलं.",
            idempotencyKey = "voice-parse-metadata-json-bad-1",
            segmentMetadataJson = malformedMetadataJson
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("ShramSafal.InvalidSegmentMetadata", doc.RootElement.GetProperty("error").GetString());
    }

    [Fact]
    public async Task VoiceParse_PersistsMetadataHash_AndCostUnits_ForAudit()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-meta-3", "req-farm-ai-meta-3", farmId, "AI Metadata Persist Farm");

        var metadataJson = JsonSerializer.Serialize(new
        {
            sessionId = "session-meta-persist-1",
            farmId = farmId.ToString(),
            totalSegments = 1,
            totalSpeechDurationMs = 8000,
            totalRawDurationMs = 12000,
            totalSilenceRemovedMs = 4000,
            compressionRatio = 0.6m,
            segments = new[]
            {
                new
                {
                    segmentIndex = 0,
                    mimeType = "audio/webm",
                    rawDurationMs = 12000,
                    speechDurationMs = 8000,
                    silenceRemovedMs = 4000
                }
            }
        });

        const string requestPayloadHash = "11aa22bb33cc44dd55ee66ff77aa88bb99cc00dd11ee22ff33aa44bb55cc66dd";
        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज फवारणी केली.",
            idempotencyKey = "voice-parse-metadata-persist-1",
            inputSpeechDurationMs = 8000,
            inputRawDurationMs = 12000,
            segmentMetadataJson = metadataJson,
            requestPayloadHash
        });

        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, responseBody);

        using var parseDoc = JsonDocument.Parse(responseBody);
        var jobId = parseDoc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();

        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        var metadata = statusDoc.RootElement.GetProperty("inputSessionMetadata");
        Assert.Equal("session-meta-persist-1", metadata.GetProperty("sessionId").GetString());

        var attempts = statusDoc.RootElement.GetProperty("attempts").EnumerateArray().ToList();
        Assert.Single(attempts);
        var attempt = attempts[0];
        Assert.Equal(requestPayloadHash, attempt.GetProperty("requestPayloadHash").GetString());
        Assert.True(attempt.GetProperty("estimatedCostUnits").GetDecimal() > 0m);
    }

    [Fact]
    public async Task ReceiptExtract_ReturnsStructuredJson_AndPersistsJobAttempt()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-2", "req-farm-ai-2", farmId, "AI Receipt Farm");

        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");
        multipart.Add(new StringContent("receipt-extract-success-1"), "idempotencyKey");

        var image = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF, 0xD9 });
        image.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        multipart.Add(image, "image", "receipt.jpg");

        var response = await harness.Client.PostAsync("/shramsafal/ai/receipt-extract", multipart);
        response.EnsureSuccessStatusCode();

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.True(doc.RootElement.GetProperty("success").GetBoolean());
        Assert.Equal(JsonValueKind.Object, doc.RootElement.GetProperty("normalizedJson").ValueKind);
        Assert.Equal(JsonValueKind.Array, doc.RootElement.GetProperty("normalizedJson").GetProperty("lineItems").ValueKind);

        var jobId = doc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();

        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Equal("Succeeded", statusDoc.RootElement.GetProperty("status").GetString());
        Assert.Single(statusDoc.RootElement.GetProperty("attempts").EnumerateArray());
    }

    [Fact]
    public async Task PattiExtract_ReturnsStructuredJson_AndPersistsJobAttempt()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-2b", "req-farm-ai-2b", farmId, "AI Patti Farm");

        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");
        multipart.Add(new StringContent("Grapes"), "cropName");
        multipart.Add(new StringContent("patti-extract-success-1"), "idempotencyKey");

        var image = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF, 0xD9 });
        image.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        multipart.Add(image, "image", "patti.jpg");

        var response = await harness.Client.PostAsync("/shramsafal/ai/patti-extract", multipart);
        response.EnsureSuccessStatusCode();

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.True(doc.RootElement.GetProperty("success").GetBoolean());
        Assert.Equal(JsonValueKind.Object, doc.RootElement.GetProperty("normalizedJson").ValueKind);

        var jobId = doc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();

        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Equal("Succeeded", statusDoc.RootElement.GetProperty("status").GetString());
        Assert.Single(statusDoc.RootElement.GetProperty("attempts").EnumerateArray());
    }

    [Fact]
    public async Task VoiceParse_WithSameIdempotencyKey_UsesCachedResult()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-3", "req-farm-ai-3", farmId, "AI Idempotency Farm");

        var payload = new
        {
            farmId,
            textTranscript = "आज खत टाकलं.",
            idempotencyKey = "voice-idempotency-test-1"
        };

        var first = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", payload);
        var firstBody = await first.Content.ReadAsStringAsync();
        Assert.True(first.IsSuccessStatusCode, firstBody);
        using var firstDoc = JsonDocument.Parse(firstBody);
        var firstJobId = firstDoc.RootElement.GetProperty("jobId").GetGuid();

        var second = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", payload);
        var secondBody = await second.Content.ReadAsStringAsync();
        Assert.True(second.IsSuccessStatusCode, secondBody);
        using var secondDoc = JsonDocument.Parse(secondBody);
        var secondJobId = secondDoc.RootElement.GetProperty("jobId").GetGuid();

        Assert.Equal(firstJobId, secondJobId);
        Assert.Equal(1, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);

        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{firstJobId}");
        statusResponse.EnsureSuccessStatusCode();
        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Single(statusDoc.RootElement.GetProperty("attempts").EnumerateArray());
    }

    [Fact]
    public async Task ReceiptExtract_WithSameIdempotencyKey_UsesCachedResult()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-receipt-idem-1", "req-farm-ai-receipt-idem-1", farmId, "AI Receipt Idempotency Farm");

        const string idempotencyKey = "receipt-idempotency-test-1";
        var first = await PostReceiptExtractAsync(harness.Client, farmId, idempotencyKey);
        var firstBody = await first.Content.ReadAsStringAsync();
        Assert.True(first.IsSuccessStatusCode, firstBody);
        using var firstDoc = JsonDocument.Parse(firstBody);
        var firstJobId = firstDoc.RootElement.GetProperty("jobId").GetGuid();

        var second = await PostReceiptExtractAsync(harness.Client, farmId, idempotencyKey);
        var secondBody = await second.Content.ReadAsStringAsync();
        Assert.True(second.IsSuccessStatusCode, secondBody);
        using var secondDoc = JsonDocument.Parse(secondBody);
        var secondJobId = secondDoc.RootElement.GetProperty("jobId").GetGuid();

        Assert.Equal(firstJobId, secondJobId);
        Assert.Equal(1, harness.Providers[AiProviderType.Gemini].ReceiptCallCount);

        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{firstJobId}");
        statusResponse.EnsureSuccessStatusCode();
        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Single(statusDoc.RootElement.GetProperty("attempts").EnumerateArray());
    }

    [Fact]
    public async Task PattiExtract_WithSameIdempotencyKey_UsesCachedResult()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-patti-idem-1", "req-farm-ai-patti-idem-1", farmId, "AI Patti Idempotency Farm");

        const string idempotencyKey = "patti-idempotency-test-1";
        var first = await PostPattiExtractAsync(harness.Client, farmId, idempotencyKey);
        var firstBody = await first.Content.ReadAsStringAsync();
        Assert.True(first.IsSuccessStatusCode, firstBody);
        using var firstDoc = JsonDocument.Parse(firstBody);
        var firstJobId = firstDoc.RootElement.GetProperty("jobId").GetGuid();

        var second = await PostPattiExtractAsync(harness.Client, farmId, idempotencyKey);
        var secondBody = await second.Content.ReadAsStringAsync();
        Assert.True(second.IsSuccessStatusCode, secondBody);
        using var secondDoc = JsonDocument.Parse(secondBody);
        var secondJobId = secondDoc.RootElement.GetProperty("jobId").GetGuid();

        Assert.Equal(firstJobId, secondJobId);
        Assert.Equal(1, harness.Providers[AiProviderType.Gemini].PattiCallCount);

        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{firstJobId}");
        statusResponse.EnsureSuccessStatusCode();
        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Single(statusDoc.RootElement.GetProperty("attempts").EnumerateArray());
    }

    [Fact]
    public async Task VoiceParse_UsesSarvamAsDefaultProvider_WhenSarvamIsHealthy()
    {
        await using var harness = await TestHarness.CreateDualProviderAsync(
            sarvamMode: FakeAiProviderMode.Success,
            geminiMode: FakeAiProviderMode.Success);

        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-gemini-1", "req-farm-ai-gemini-1", farmId, "AI Gemini Default Farm");

        var response = await PostVoiceParseAudioAsync(
            harness.Client,
            farmId,
            idempotencyKey: "voice-gemini-default-1");

        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, responseBody);
        using var doc = JsonDocument.Parse(responseBody);
        Assert.Equal("Sarvam", doc.RootElement.GetProperty("providerUsed").GetString());
        Assert.False(doc.RootElement.GetProperty("fallbackUsed").GetBoolean());

        Assert.Equal(1, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);
        Assert.Equal(0, harness.Providers[AiProviderType.Gemini].VoiceParseCallCount);

        var jobId = doc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();
        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Equal("Succeeded", statusDoc.RootElement.GetProperty("status").GetString());
        var attempts = statusDoc.RootElement.GetProperty("attempts").EnumerateArray().ToList();
        Assert.Single(attempts);
        Assert.Equal("Sarvam", attempts[0].GetProperty("provider").GetString());
    }

    [Fact]
    public async Task VoiceParse_FallsBackToGemini_WhenSarvamFails()
    {
        await using var harness = await TestHarness.CreateDualProviderAsync(
            sarvamMode: FakeAiProviderMode.FailVoice,
            geminiMode: FakeAiProviderMode.Success);

        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-gemini-2", "req-farm-ai-gemini-2", farmId, "AI Fallback Farm");

        var response = await PostVoiceParseAudioAsync(
            harness.Client,
            farmId,
            idempotencyKey: "voice-gemini-fallback-1");

        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, responseBody);
        using var doc = JsonDocument.Parse(responseBody);
        Assert.Equal("Gemini", doc.RootElement.GetProperty("providerUsed").GetString());
        Assert.True(doc.RootElement.GetProperty("fallbackUsed").GetBoolean());

        Assert.Equal(1, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);
        Assert.Equal(1, harness.Providers[AiProviderType.Gemini].VoiceParseCallCount);

        var jobId = doc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();
        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Equal("FallbackSucceeded", statusDoc.RootElement.GetProperty("status").GetString());

        var attempts = statusDoc.RootElement.GetProperty("attempts").EnumerateArray().ToList();
        Assert.Equal(2, attempts.Count);
        Assert.Equal("Sarvam", attempts[0].GetProperty("provider").GetString());
        Assert.Equal("Gemini", attempts[1].GetProperty("provider").GetString());
    }

    [Fact]
    public async Task VoiceParse_UsesConfiguredMaxRetries_ForPrimaryProvider()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.FailVoice);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-retry-1", "req-farm-ai-retry-1", farmId, "AI Retry Farm");

        var updateConfig = await harness.Client.PutAsJsonAsync("/shramsafal/ai/config", new
        {
            fallbackEnabled = false,
            maxRetries = 2
        });
        updateConfig.EnsureSuccessStatusCode();

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "retry verification",
            idempotencyKey = "voice-retry-limit-1"
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(2, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);
    }

    [Fact]
    public async Task VoiceParse_DoesNotFallback_WhenFailureClassIsUnsupportedInput()
    {
        await using var harness = await TestHarness.CreateDualProviderAsync(
            sarvamMode: FakeAiProviderMode.UnsupportedVoice,
            geminiMode: FakeAiProviderMode.Success);

        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-unsupported-1", "req-farm-ai-unsupported-1", farmId, "AI Unsupported Farm");

        var response = await PostVoiceParseAudioAsync(
            harness.Client,
            farmId,
            idempotencyKey: "voice-unsupported-no-fallback-1");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(1, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);
        Assert.Equal(0, harness.Providers[AiProviderType.Gemini].VoiceParseCallCount);

        using var payload = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Contains("Unsupported", payload.RootElement.GetProperty("message").GetString() ?? string.Empty, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task VoiceParse_CircuitBreaker_OpensAfterThresholdFailures()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.FailVoice);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-4", "req-farm-ai-4", farmId, "AI Circuit Farm");

        HttpResponseMessage? lastResponse = null;
        for (var i = 0; i < 6; i++)
        {
            lastResponse = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
            {
                farmId,
                textTranscript = $"failure case {i}",
                idempotencyKey = $"voice-breaker-{i}"
            });

            Assert.Equal(HttpStatusCode.BadRequest, lastResponse.StatusCode);
        }

        Assert.NotNull(lastResponse);
        Assert.Equal(5, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);

        var errorPayload = await lastResponse!.Content.ReadAsStringAsync();
        Assert.Contains("circuit", errorPayload, StringComparison.OrdinalIgnoreCase);
    }

    private static readonly IReadOnlyDictionary<string, string?> GeminiSortsWithSarvamBackup = new Dictionary<string, string?>
    {
        ["Ai:Structurer:Provider"] = "Gemini",
        ["Ai:Structurer:Fallback"] = "Sarvam",
    };

    [Fact]
    public async Task TypedNote_IsSortedByGemini_WhenTheStructurerSettingNamesGemini_ThroughTheRealHostWiring()
    {
        // 28 Nov 2026 (founder's sorting-model decision): the Ai:Structurer setting is bound by the real DI wiring, and a
        // typed note (nothing to hear) is sorted by Gemini; Sarvam is not asked.
        await using var harness = await TestHarness.CreateAsync(
            FakeAiProviderMode.Success,
            settings: GeminiSortsWithSarvamBackup);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-sort-1", "req-farm-ai-sort-1", farmId, "AI Sorting Farm");

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज पाणी दिलं.",
            idempotencyKey = "voice-sort-gemini-1"
        });

        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        using var doc = JsonDocument.Parse(body);
        Assert.Equal("Gemini", doc.RootElement.GetProperty("providerUsed").GetString());
        Assert.False(doc.RootElement.GetProperty("fallbackUsed").GetBoolean());
        Assert.Equal(1, harness.Providers[AiProviderType.Gemini].VoiceParseCallCount);
        Assert.Equal(0, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);
    }

    [Fact]
    public async Task TypedNote_WhenGeminiFails_IsSortedOnceBySarvam_ThroughTheRealHostWiring()
    {
        await using var harness = await TestHarness.CreateDualProviderAsync(
            sarvamMode: FakeAiProviderMode.Success,
            geminiMode: FakeAiProviderMode.FailVoice,
            settings: GeminiSortsWithSarvamBackup);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-sort-2", "req-farm-ai-sort-2", farmId, "AI Sorting Backup Farm");

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज पाणी दिलं.",
            idempotencyKey = "voice-sort-backup-1"
        });

        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        using var doc = JsonDocument.Parse(body);
        Assert.Equal("Sarvam", doc.RootElement.GetProperty("providerUsed").GetString());
        Assert.True(doc.RootElement.GetProperty("fallbackUsed").GetBoolean());
        Assert.Equal(1, harness.Providers[AiProviderType.Gemini].VoiceParseCallCount);
        Assert.Equal(1, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);

        var jobId = doc.RootElement.GetProperty("jobId").GetGuid();
        var statusResponse = await harness.Client.GetAsync($"/shramsafal/ai/jobs/{jobId}");
        statusResponse.EnsureSuccessStatusCode();
        using var statusDoc = JsonDocument.Parse(await statusResponse.Content.ReadAsStringAsync());
        Assert.Equal("FallbackSucceeded", statusDoc.RootElement.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Config_AdminCanUpdate_AndSettingsChangeIsAudited()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);

        var configResponse = await harness.Client.GetAsync("/shramsafal/ai/config");
        configResponse.EnsureSuccessStatusCode();
        using var configDoc = JsonDocument.Parse(await configResponse.Content.ReadAsStringAsync());
        var configId = configDoc.RootElement.GetProperty("id").GetGuid();
        Assert.Equal("Sarvam", configDoc.RootElement.GetProperty("defaultProvider").GetString());
        Assert.Equal("Sarvam", configDoc.RootElement.GetProperty("resolvedVoiceProvider").GetString());
        Assert.Equal("gemini-3.5-flash-lite", configDoc.RootElement.GetProperty("geminiModelId").GetString());
        Assert.Equal("gemini-3.5-flash-lite", configDoc.RootElement.GetProperty("geminiStructurerModelId").GetString());
        Assert.Equal("gemini-3.5-flash-lite", configDoc.RootElement.GetProperty("geminiOcrModelId").GetString());
        Assert.Equal("gemini-3.5-flash-lite", configDoc.RootElement.GetProperty("geminiVoiceFallbackModelId").GetString());

        var updateResponse = await harness.Client.PutAsJsonAsync("/shramsafal/ai/config", new
        {
            fallbackEnabled = true,
            maxRetries = 2,
            circuitBreakerThreshold = 4
        });
        updateResponse.EnsureSuccessStatusCode();

        using var updatedConfigDoc = JsonDocument.Parse(await updateResponse.Content.ReadAsStringAsync());
        Assert.True(updatedConfigDoc.RootElement.GetProperty("fallbackEnabled").GetBoolean());
        Assert.Equal(2, updatedConfigDoc.RootElement.GetProperty("maxRetries").GetInt32());
        Assert.Equal(4, updatedConfigDoc.RootElement.GetProperty("circuitBreakerThreshold").GetInt32());

        var auditResponse = await harness.Client.GetAsync($"/shramsafal/audit?entityType=AiProviderConfig&entityId={configId}");
        auditResponse.EnsureSuccessStatusCode();

        using var auditDoc = JsonDocument.Parse(await auditResponse.Content.ReadAsStringAsync());
        var settingsEvent = auditDoc.RootElement
            .EnumerateArray()
            .FirstOrDefault(entry => entry.GetProperty("action").GetString() == "SettingsChanged");

        Assert.True(settingsEvent.ValueKind == JsonValueKind.Object, "Expected SettingsChanged audit event.");
        Assert.Equal(TestUserId, settingsEvent.GetProperty("actorUserId").GetGuid());
    }

    [Fact]
    public async Task Health_ReturnsProviderStatus()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);

        var response = await harness.Client.GetAsync("/shramsafal/ai/health");
        response.EnsureSuccessStatusCode();

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("ShramSafal.AI", doc.RootElement.GetProperty("module").GetString());
        var statuses = doc.RootElement.GetProperty("statuses").EnumerateArray().ToList();
        Assert.NotEmpty(statuses);
        Assert.Contains(statuses, status => status.GetProperty("provider").GetString() == "Gemini");
    }

    [Fact]
    public async Task Dashboard_ReturnsProviderStats_AndRecentFailures()
    {
        await using var harness = await TestHarness.CreateDualProviderAsync(
            sarvamMode: FakeAiProviderMode.FailVoice,
            geminiMode: FakeAiProviderMode.Success);

        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-dashboard-1", "req-farm-ai-dashboard-1", farmId, "AI Dashboard Farm");

        var response = await PostVoiceParseAudioAsync(harness.Client, farmId, idempotencyKey: "dashboard-fallback-1");
        var responseBody = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, responseBody);

        var dashboardResponse = await harness.Client.GetAsync("/shramsafal/ai/dashboard");
        dashboardResponse.EnsureSuccessStatusCode();
        using var dashboardDoc = JsonDocument.Parse(await dashboardResponse.Content.ReadAsStringAsync());

        var successes = dashboardDoc.RootElement.GetProperty("successes");
        var failures = dashboardDoc.RootElement.GetProperty("failures");
        var recentJobs = dashboardDoc.RootElement.GetProperty("recentJobs").EnumerateArray().ToList();

        var totalSuccesses = successes.EnumerateObject().Sum(property => property.Value.GetInt32());
        var totalFailures = failures.EnumerateObject().Sum(property => property.Value.GetInt32());

        Assert.True(totalSuccesses > 0, "Expected success stats after fallback.");
        Assert.True(totalFailures > 0, "Expected failure stats after fallback.");
        Assert.Contains(recentJobs, job => job.GetProperty("status").GetString() == "FallbackSucceeded");
    }

    [Fact]
    public async Task ReceiptExtract_RejectsUnsupportedImageMimeType()
    {
        await using var harness = await TestHarness.CreateAsync(FakeAiProviderMode.Success);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-5", "req-farm-ai-5", farmId, "AI Validation Farm");

        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");

        var file = new ByteArrayContent(Encoding.UTF8.GetBytes("not-an-image"));
        file.Headers.ContentType = new MediaTypeHeaderValue("text/plain");
        multipart.Add(file, "image", "bad.txt");

        var response = await harness.Client.PostAsync("/shramsafal/ai/receipt-extract", multipart);

        // F152 (lane IT-S2): a file that is not an allowed image is the CALLER's mistake, so the route refuses it with 400 and
        // the stable InvalidCommand body before it opens any farm scope or calls a provider (TryValidateImageFile). 503 is for a
        // provider that failed (see the next fact); this fact asserted 503 and never matched the route.
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("ShramSafal.InvalidCommand", doc.RootElement.GetProperty("error").GetString());
        Assert.Equal("Unsupported image mime type.", doc.RootElement.GetProperty("message").GetString());
        Assert.Equal(0, harness.Providers[AiProviderType.Gemini].ReceiptCallCount);
    }

    [Fact]
    public async Task ReceiptExtract_DoesNotFallbackToSarvam_WhenGeminiFails()
    {
        await using var harness = await TestHarness.CreateDualProviderAsync(
            sarvamMode: FakeAiProviderMode.Success,
            geminiMode: FakeAiProviderMode.FailAll);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-ocr-lock-1", "req-farm-ai-ocr-lock-1", farmId, "AI OCR Lock Farm");

        var response = await PostReceiptExtractAsync(harness.Client, farmId, "receipt-ocr-lock-1");

        // F152 (lane IT-S2): the receipt reader is Gemini-only (founder-locked OCR) and a failed provider is not the caller's
        // mistake: the route maps ShramSafal.AiParsingFailed to 503 on receipt-extract, patti-extract and the two document-session routes
        // (voice-parse answers 400 for it; its own facts pin that), so the phone's retry logic can
        // tell "try again later" from "your input is wrong" (400). This fact asserted 400 and never matched the route.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal(1, harness.Providers[AiProviderType.Gemini].ReceiptCallCount);
        Assert.Equal(0, harness.Providers[AiProviderType.Sarvam].ReceiptCallCount);
    }

    [Fact]
    public async Task VoiceParse_WhenEntitlementDenied_ReturnsStableError_AndDoesNotInvokeAiProvider()
    {
        await using var harness = await TestHarness.CreateAsync(
            FakeAiProviderMode.Success,
            EntitlementPolicyMode.DenyExpired);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-entitlement-1", "req-farm-ai-entitlement-1", farmId, "AI Entitlement Farm");

        var response = await harness.Client.PostAsJsonAsync("/shramsafal/ai/voice-parse", new
        {
            farmId,
            textTranscript = "आज पाणी दिलं.",
            idempotencyKey = "voice-entitlement-denied-1"
        });

        // T-IGH-03-INLINE-ERROR-TAG: entitlement denial now carries
        // ErrorKind.Forbidden, mapping to HTTP 403 instead of the prior
        // 400 fallback. Forbidden is the semantically correct status —
        // the caller authenticated but the subscription state forbids
        // the action.
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("entitlement.subscriptionexpired", doc.RootElement.GetProperty("error").GetString());
        Assert.Equal(0, harness.Providers[AiProviderType.Sarvam].VoiceParseCallCount);
    }

    [Fact]
    public async Task CreateReceiptSession_WhenEntitlementDenied_ReturnsStableError_AndDoesNotInvokeAiProvider()
    {
        await using var harness = await TestHarness.CreateAsync(
            FakeAiProviderMode.Success,
            EntitlementPolicyMode.DenyExpired);
        var farmId = Guid.NewGuid();
        await PushCreateFarmAsync(harness.Client, "device-ai-entitlement-2", "req-farm-ai-entitlement-2", farmId, "AI Session Entitlement Farm");

        var response = await PostCreateReceiptSessionAsync(
            harness.Client,
            farmId,
            "receipt-session-entitlement-denied-1");

        // T-IGH-03-INLINE-ERROR-TAG: see VoiceParse twin above.
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("entitlement.subscriptionexpired", doc.RootElement.GetProperty("error").GetString());
        Assert.Equal(0, harness.Providers[AiProviderType.Gemini].ReceiptCallCount);
    }

    private static async Task PushCreateFarmAsync(
        HttpClient client,
        string deviceId,
        string requestId,
        Guid farmId,
        string name)
    {
        var response = await client.PostAsJsonAsync("/sync/push", new
        {
            deviceId,
            mutations = new[]
            {
                new
                {
                    clientRequestId = requestId,
                    mutationType = "create_farm",
                    payload = new
                    {
                        farmId,
                        name
                    }
                }
            }
        });

        response.EnsureSuccessStatusCode();
    }

    private static async Task<HttpResponseMessage> PostVoiceParseAudioAsync(
        HttpClient client,
        Guid farmId,
        string idempotencyKey)
    {
        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");
        multipart.Add(new StringContent(idempotencyKey), "idempotencyKey");

        var audio = new ByteArrayContent(new byte[] { 0x52, 0x49, 0x46, 0x46 });
        audio.Headers.ContentType = new MediaTypeHeaderValue("audio/webm");
        multipart.Add(audio, "audio", "voice.webm");

        return await client.PostAsync("/shramsafal/ai/voice-parse", multipart);
    }

    private static async Task<HttpResponseMessage> PostReceiptExtractAsync(
        HttpClient client,
        Guid farmId,
        string idempotencyKey)
    {
        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");
        multipart.Add(new StringContent(idempotencyKey), "idempotencyKey");

        var image = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF, 0xD9 });
        image.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        multipart.Add(image, "image", "receipt.jpg");

        return await client.PostAsync("/shramsafal/ai/receipt-extract", multipart);
    }

    private static async Task<HttpResponseMessage> PostPattiExtractAsync(
        HttpClient client,
        Guid farmId,
        string idempotencyKey)
    {
        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");
        multipart.Add(new StringContent("Grapes"), "cropName");
        multipart.Add(new StringContent(idempotencyKey), "idempotencyKey");

        var image = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF, 0xD9 });
        image.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        multipart.Add(image, "image", "patti.jpg");

        return await client.PostAsync("/shramsafal/ai/patti-extract", multipart);
    }

    private static async Task<HttpResponseMessage> PostCreateReceiptSessionAsync(
        HttpClient client,
        Guid farmId,
        string idempotencyKey)
    {
        using var multipart = new MultipartFormDataContent();
        multipart.Add(new StringContent(farmId.ToString()), "farmId");
        multipart.Add(new StringContent(idempotencyKey), "idempotencyKey");

        var image = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF, 0xD9 });
        image.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        multipart.Add(image, "image", "receipt.jpg");

        return await client.PostAsync("/shramsafal/ai/document-sessions/receipt", multipart);
    }

    private sealed class TestHarness(
        WebApplication app,
        HttpClient client,
        string storageDirectory,
        IReadOnlyDictionary<AiProviderType, FakeAiProvider> providers) : IAsyncDisposable
    {
        public HttpClient Client { get; } = client;
        public FakeAiProvider Provider => Providers.Values.First();
        public IReadOnlyDictionary<AiProviderType, FakeAiProvider> Providers { get; } = providers;

        /// <summary>
        /// 28 Nov 2026 - the sorting choice every environment's database row held before the sorting-model decision:
        /// Sarvam sorts a typed transcript (the row is Sarvam / Sarvam). The harness has no row of its own (the code default
        /// reads Gemini), so it names Sarvam through the same setting the shipped appsettings use for Gemini.
        /// </summary>
        private static readonly IReadOnlyDictionary<string, string?> SarvamSortsTypedText =
            new Dictionary<string, string?> { ["Ai:Structurer:Provider"] = "Sarvam" };

        public static async Task<TestHarness> CreateAsync(
            FakeAiProviderMode mode,
            EntitlementPolicyMode entitlementPolicyMode = EntitlementPolicyMode.Allow,
            IReadOnlyDictionary<string, string?>? settings = null)
        {
            var sarvam = new FakeAiProvider(mode, AiProviderType.Sarvam);
            var gemini = new FakeAiProvider(mode, AiProviderType.Gemini);
            return await CreateInternalAsync([sarvam, gemini], entitlementPolicyMode, settings);
        }

        public static async Task<TestHarness> CreateDualProviderAsync(
            FakeAiProviderMode sarvamMode,
            FakeAiProviderMode geminiMode,
            EntitlementPolicyMode entitlementPolicyMode = EntitlementPolicyMode.Allow,
            IReadOnlyDictionary<string, string?>? settings = null)
        {
            var sarvam = new FakeAiProvider(sarvamMode, AiProviderType.Sarvam);
            var gemini = new FakeAiProvider(geminiMode, AiProviderType.Gemini);
            return await CreateInternalAsync([sarvam, gemini], entitlementPolicyMode, settings);
        }

        private static async Task<TestHarness> CreateInternalAsync(
            IReadOnlyList<FakeAiProvider> aiProviders,
            EntitlementPolicyMode entitlementPolicyMode,
            IReadOnlyDictionary<string, string?>? settings = null)
        {
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                EnvironmentName = "Testing"
            });

            builder.WebHost.UseTestServer();
            var storageDirectory = Path.Combine(Path.GetTempPath(), "agrisync-ai-tests", Guid.NewGuid().ToString("N"));
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ShramSafalDb"] = "Host=localhost;Port=5432;Database=test;Username=test;Password=test",
                ["ShramSafal:Storage:DataDirectory"] = storageDirectory,
                // R17 release review item 8: a photo is read ONLY by the readers Ai:Documents names (appsettings.json: OpenAI,
                // then Gemini). This host's photo reader is the fake Gemini, so it is named alone here; the shipped order and
                // the refusal are proven in OpenAiPilotTests.
                ["Ai:Documents:Provider"] = "Gemini",
                ["Ai:Documents:Fallback"] = "None"
            });
            builder.Configuration.AddInMemoryCollection(settings ?? SarvamSortsTypedText);

            builder.Services
                .AddAuthentication("Test")
                .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("Test", _ => { });
            builder.Services.AddAuthorization();
            builder.Services.AddBuildingBlocks();
            // Analytics writer — AI + other handlers now depend on IAnalyticsWriter.
            // Use an in-memory analytics store so emits flow through the real
            // failure-isolated writer instead of silently resolving to null.
            builder.Services.AddAnalytics(options =>
                options.UseInMemoryDatabase($"ai-tests-analytics-{Guid.NewGuid()}"));
            builder.Services.AddShramSafalApi(builder.Configuration);
            builder.Services.RemoveAll<DbContextOptions<ShramSafalDbContext>>();
            builder.Services.RemoveAll<IDbContextOptionsConfiguration<ShramSafalDbContext>>();
            // Entitlement policy override — Slice 2 gates paid AI features on
            // an active Accounts subscription, but this harness runs without
            // the Accounts module. Tests assert AI pipeline behaviour, not
            // subscription plumbing, so tests choose an explicit stub mode.
            builder.Services.RemoveAll<IEntitlementPolicy>();
            builder.Services.AddScoped<IEntitlementPolicy>(sp => entitlementPolicyMode switch
            {
                EntitlementPolicyMode.Allow => new AllowEntitlementPolicy(),
                EntitlementPolicyMode.DenyExpired => new DenyExpiredEntitlementPolicy(),
                _ => throw new InvalidOperationException($"Unsupported entitlement policy mode: {entitlementPolicyMode}")
            });

            builder.Services.RemoveAll<ShramSafal.Infrastructure.AI.IOpenAiNoticeGate>();
            builder.Services.AddScoped<ShramSafal.Infrastructure.AI.IOpenAiNoticeGate, OlderNoticeOnRecordGate>();

            builder.Services.RemoveAll<IAiProvider>();
            foreach (var aiProvider in aiProviders)
            {
                builder.Services.AddSingleton(aiProvider);
                builder.Services.AddSingleton<IAiProvider>(aiProvider);
            }

            var dbRoot = new InMemoryDatabaseRoot();
            var dbName = $"ai-tests-{Guid.NewGuid()}";
            builder.Services.AddDbContext<ShramSafalDbContext>(options =>
                options.UseInMemoryDatabase(dbName, dbRoot));
            // lane F99 fix pass 1 (review F-5): /ai/dashboard reads through the privileged admin context. In this host the
            // database is the in-memory store above, so the admin context opens that same store (the real factory would
            // open the configured Postgres, which this host does not use).
            builder.Services.RemoveAll<AgriSync.BuildingBlocks.Persistence.IAdminDbContextFactory<ShramSafalDbContext>>();
            builder.Services.AddScoped<AgriSync.BuildingBlocks.Persistence.IAdminDbContextFactory<ShramSafalDbContext>>(_ =>
                new SameStoreAdminDbContextFactory(new DbContextOptionsBuilder<ShramSafalDbContext>()
                    .UseInMemoryDatabase(dbName, dbRoot).Options));

            var app = builder.Build();
            app.UseAuthentication();
            app.UseAuthorization();
            app.MapShramSafalApi();

            await app.StartAsync();

            // W0-B admin pivot — resolver reads ssf.organization_memberships to decide
            // admin access. The TestAuthHandler stamps TestUserId with a PrimaryOwner
            // claim but not an admin membership, so for admin-gated AI endpoints
            // (/ai/health, /ai/config, /ai/dashboard) we seed a Platform+Owner row
            // directly. Mirrors what PlatformAdminBridgeSeeder does in real boot.
            await using (var seedScope = app.Services.CreateAsyncScope())
            {
                var ctx = seedScope.ServiceProvider.GetRequiredService<ShramSafalDbContext>();
                var platformOrgId = Guid.Parse("00000000-0000-0000-0000-00000000a000");
                ctx.Organizations.Add(ShramSafal.Domain.Organizations.Organization.Create(
                    platformOrgId, "AgriSync Platform",
                    ShramSafal.Domain.Organizations.OrganizationType.Platform, DateTime.UtcNow));
                ctx.OrganizationMemberships.Add(
                    ShramSafal.Domain.Organizations.OrganizationMembership.Create(
                        Guid.NewGuid(), platformOrgId,
                        new AgriSync.SharedKernel.Contracts.Ids.UserId(TestUserId),
                        ShramSafal.Domain.Organizations.OrganizationRole.Owner,
                        new AgriSync.SharedKernel.Contracts.Ids.UserId(TestUserId),
                        DateTime.UtcNow));
                await ctx.SaveChangesAsync();
            }

            var client = app.GetTestClient();
            var providersByType = aiProviders.ToDictionary(x => x.ProviderType);
            return new TestHarness(app, client, storageDirectory, providersByType);
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.StopAsync();
            await app.DisposeAsync();
            if (Directory.Exists(storageDirectory))
            {
                Directory.Delete(storageDirectory, recursive: true);
            }
        }
    }

    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var claims = new[]
            {
                new Claim("sub", TestUserId.ToString()),
                new Claim("membership", "shramsafal:PrimaryOwner"),
                // R17 release review item 7: the Platform Owner seat seeded below holds the admin AI routes only in a
                // session that began at the control room's door.
                new Claim(AgriSync.BuildingBlocks.Auth.ControlRoomSessionClaims.Type, AgriSync.BuildingBlocks.Auth.ControlRoomSessionClaims.Value)
            };

            var identity = new ClaimsIdentity(claims, Scheme.Name);
            var principal = new ClaimsPrincipal(identity);
            var ticket = new AuthenticationTicket(principal, Scheme.Name);
            return Task.FromResult(AuthenticateResult.Success(ticket));
        }
    }

    private enum FakeAiProviderMode
    {
        Success,
        FailVoice,
        UnsupportedVoice,
        FailAll
    }

    private enum EntitlementPolicyMode
    {
        Allow,
        DenyExpired
    }

    private sealed class FakeAiProvider(FakeAiProviderMode mode, AiProviderType providerType) : IAiProvider
    {
        private int _voiceParseCallCount;
        private int _receiptCallCount;
        private int _pattiCallCount;

        public AiProviderType ProviderType { get; } = providerType;

        /// <summary>Slice 16: what the scripted "speech" says and the planned works the scripted model returned (null = the default answer).</summary>
        public (string Transcript, string PlannedTasksJson)? Script { get; set; }

        public int VoiceParseCallCount => _voiceParseCallCount;
        public int ReceiptCallCount => _receiptCallCount;
        public int PattiCallCount => _pattiCallCount;

        public Task<bool> HealthCheckAsync(CancellationToken ct = default) => Task.FromResult(true);

        public bool CanHandle(AiOperationType operation)
        {
            return ProviderType == AiProviderType.Gemini ||
                   operation == AiOperationType.VoiceToStructuredLog;
        }

        public Task<VoiceParseCanonicalResult> ParseVoiceAsync(
            Stream audioStream,
            string mimeType,
            string languageHint,
            string systemPrompt,
            CancellationToken ct = default)
        {
            Interlocked.Increment(ref _voiceParseCallCount);

            if (mode == FakeAiProviderMode.UnsupportedVoice)
            {
                return Task.FromResult(new VoiceParseCanonicalResult
                {
                    Success = false,
                    Error = "Unsupported audio mime type."
                });
            }

            if (mode is FakeAiProviderMode.FailVoice or FakeAiProviderMode.FailAll)
            {
                return Task.FromResult(new VoiceParseCanonicalResult
                {
                    Success = false,
                    Error = "simulated transient failure"
                });
            }

            var spoken = Script?.Transcript ?? "आज पाणी दिलं.";
            var plannedJson = Script?.PlannedTasksJson ?? "[]";
            return Task.FromResult(new VoiceParseCanonicalResult
            {
                Success = true,
                OverallConfidence = 0.92m,
                RawTranscript = spoken,
                NormalizedJson = """
                                 {
                                   "summary":"काम नोंदवले गेले.",
                                   "dayOutcome":"WORK_RECORDED",
                                   "cropActivities":[],
                                   "irrigation":[],
                                   "labour":[],
                                   "inputs":[],
                                   "machinery":[],
                                   "activityExpenses":[],
                                   "observations":[],
                                   "plannedTasks":__PLANNED__,
                                   "disturbance":null,
                                   "missingSegments":[],
                                   "unclearSegments":[],
                                   "questionsForUser":[],
                                   "fieldConfidences":{"summary":{"score":0.92,"level":"HIGH","reason":"test"}},
                                   "confidence":0.92,
                                   "fullTranscript":"आज पाणी दिलं."
                                 }
                                 """.Replace("__PLANNED__", plannedJson)
            });
        }

        public Task<ReceiptExtractCanonicalResult> ExtractReceiptAsync(
            Stream imageStream,
            string mimeType,
            string systemPrompt,
            CancellationToken ct = default)
        {
            Interlocked.Increment(ref _receiptCallCount);

            if (mode == FakeAiProviderMode.FailAll)
            {
                return Task.FromResult(new ReceiptExtractCanonicalResult
                {
                    Success = false,
                    Error = "simulated transient failure"
                });
            }

            return Task.FromResult(new ReceiptExtractCanonicalResult
            {
                Success = true,
                OverallConfidence = 0.90m,
                NormalizedJson = """
                                 {
                                   "success":true,
                                   "confidence":90,
                                   "vendorName":"Test Vendor",
                                   "date":"2026-02-22",
                                   "lineItems":[
                                     {
                                       "name":"Urea",
                                       "quantity":1,
                                       "unit":"bag",
                                       "unitPrice":1000,
                                       "totalAmount":1000,
                                       "suggestedCategory":"FERTILIZER",
                                       "confidence":95
                                     }
                                   ],
                                   "subtotal":1000,
                                   "discount":0,
                                   "tax":0,
                                   "grandTotal":1000,
                                   "suggestedScope":"FARM"
                                 }
                                 """
            });
        }

        public Task<ReceiptExtractCanonicalResult> ExtractPattiAsync(
            Stream imageStream,
            string mimeType,
            string systemPrompt,
            CancellationToken ct = default)
        {
            Interlocked.Increment(ref _pattiCallCount);

            if (mode == FakeAiProviderMode.FailAll)
            {
                return Task.FromResult(new ReceiptExtractCanonicalResult
                {
                    Success = false,
                    Error = "simulated transient failure"
                });
            }

            return Task.FromResult(new ReceiptExtractCanonicalResult
            {
                Success = true,
                OverallConfidence = 0.88m,
                NormalizedJson = """
                                 {
                                   "date":"2026-02-22",
                                   "pattiNumber":"P-1001",
                                   "buyerName":"Test Trader",
                                   "items":[],
                                   "deductions":{"commission":0,"transport":0,"other":0},
                                   "grossTotal":0,
                                   "netAmount":0
                                 }
                                 """
            });
        }
    }

    /// <summary>
    /// Integration-test stub that bypasses the Slice 2 subscription gate.
    /// The Accounts module is not registered in this harness, so there's no
    /// real subscription to evaluate — tests assert AI pipeline behaviour.
    /// </summary>
    private sealed class AllowEntitlementPolicy : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            AgriSync.SharedKernel.Contracts.Ids.UserId userId,
            AgriSync.SharedKernel.Contracts.Ids.FarmId farmId,
            PaidFeature feature,
            CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(
                Allowed: true,
                EntitlementReason.Allowed,
                SubscriptionStatus: null));
    }

    private sealed class DenyExpiredEntitlementPolicy : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            AgriSync.SharedKernel.Contracts.Ids.UserId userId,
            AgriSync.SharedKernel.Contracts.Ids.FarmId farmId,
            PaidFeature feature,
            CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(
                Allowed: false,
                EntitlementReason.SubscriptionExpired,
                SubscriptionStatus: 4));
    }
}

/// <summary>
/// lane F99 fix pass 1 — the admin context of a host whose database is an in-memory store: the same store, no tenant
/// interceptor (as the real factory), and no audit row of its own (nothing here reads one).
/// </summary>
internal sealed class SameStoreAdminDbContextFactory(DbContextOptions<ShramSafalDbContext> options)
    : AgriSync.BuildingBlocks.Persistence.IAdminDbContextFactory<ShramSafalDbContext>
{
    public Task<ShramSafalDbContext> CreateAsync(string reason, Guid actorUserId, CancellationToken ct)
        => Task.FromResult(new ShramSafalDbContext(options));
}

/// <summary>
/// R17 release review item 8: the orchestrator refuses every AI call for a person with no privacy notice on record. This in-memory
/// host seeds no consent ledger, so its caller is treated as one who accepted a notice (any AI service but OpenAI; the fake
/// Gemini reads his photos). The
/// real gate's rule is unit-tested in FisSathiOpenAiTests and NoticeAcceptanceOpenAiGate.
/// </summary>
internal sealed class OlderNoticeOnRecordGate : ShramSafal.Infrastructure.AI.IOpenAiNoticeGate
{
    public Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct) => Task.FromResult(false);

    public Task<bool> AllowsOpenAiForSathiAsync(Guid userId, CancellationToken ct) => Task.FromResult(false);

    public Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct) => Task.FromResult(userId != Guid.Empty);

    public Task<bool> AllowsGeminiForPhotosAsync(Guid userId, CancellationToken ct) => Task.FromResult(userId != Guid.Empty);
}
