using System.Diagnostics;
using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using AgriSync.Bootstrapper.Configuration;
using AgriSync.Bootstrapper.Middleware;
using AgriSync.BuildingBlocks;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Auth.DeviceCheck;
using Amazon;
using Amazon.KeyManagementService;
using Amazon.S3;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Options;
using Serilog;
using Serilog.Context;
using Accounts.Api;
using AgriSync.Bootstrapper;
using AgriSync.Bootstrapper.Composition;
using AgriSync.Bootstrapper.Endpoints;
using Analytics.Application;
using ShramSafal.Api;
using ShramSafal.Api.Endpoints;
using ShramSafal.Application.Storage;
using ShramSafal.Infrastructure.Storage;
using User.Api;
using User.Infrastructure.Persistence;

Log.Logger = new LoggerConfiguration()
    .WriteTo.Console()
    .CreateBootstrapLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);
    builder.Configuration
        .AddJsonFile("secrets/local/credentials.json", optional: true, reloadOnChange: true)
        .AddEnvironmentVariables()
        // Secrets Manager registers LAST so its values win when
        // USE_SECRETS_MANAGER=true. Default off — laptop-dev path
        // (env vars + appsettings) keeps working unchanged. See
        // AgriSync.Bootstrapper/Configuration/SecretsManagerConfigurationExtensions.cs.
        .AddAgriSyncSecretsManager();
    builder.WebHost.ConfigureKestrel(options =>
    {
        options.Limits.MaxRequestBodySize = 50L * 1024L * 1024L;
    });

    builder.Host.UseSerilog((context, services, loggerConfiguration) =>
    {
        loggerConfiguration
            .ReadFrom.Configuration(context.Configuration)
            .ReadFrom.Services(services)
            .Enrich.FromLogContext();
    });
    builder.Services.Configure<HostOptions>(options =>
    {
        options.ShutdownTimeout = TimeSpan.FromSeconds(30);
    });

    builder.Services.AddBuildingBlocks();
    // T-IGH-03-OBSERVABILITY-OTEL: traces + metrics with W3C
    // Trace Context propagation, ASP.NET Core / HttpClient / EF Core /
    // Npgsql auto-instrumentation, and an OTLP exporter pointed at
    // OTel:Endpoint (defaults to http://localhost:4317 for local
    // Jaeger). See AgriSync.Bootstrapper.Composition.OpenTelemetryConfig.
    builder.Services.AddAgriSyncObservability(builder.Configuration);
    builder.Services.AddExceptionHandler<GlobalExceptionHandler>();
    builder.Services.AddProblemDetails();
    builder.Services.AddEndpointsApiExplorer();
    // E2E CI runs the whole Playwright suite against one backend from a single
    // IP, so the per-IP fixed-window auth/ai limits (10/30 per minute) trip and
    // login starts returning 429 mid-suite. When the E2E harness is enabled
    // (ALLOW_E2E_SEED=true — never set in prod), relax the limits so the suite
    // does not self-throttle. Prod (flag absent) keeps the secure 10/30 limits.
    //
    // spec: D-184 / audit F09 — Production no longer relies on nobody setting the flag: it REFUSES TO START with it set
    // (the flag opens the anonymous /__e2e reset, seed and fail-pushes doors and lifts the limits to 100,000). Same pattern
    // as SmsGatewayStartupGuard below; asked here, before the limiter is registered and before any service is built.
    E2eHarnessStartupGuard.EnsureSafeForEnvironment(
        builder.Environment.IsProduction(),
        Environment.GetEnvironmentVariable(E2eTestEndpoints.EnvFlag));
    var e2eHarnessEnabled = E2eTestEndpoints.IsEnabled();
    // The "auth" / "ai" / "join" policies (and the relaxation above) live in
    // Composition/RateLimitingConfig so a test host can register exactly these and
    // prove the 429 (spec: plr-d7-m1-multiuser-2026-10-26, step 1).
    builder.Services.AddAgriSyncRateLimiting(e2eHarnessEnabled);

    if (builder.Environment.IsDevelopment())
    {
        builder.Services.AddSwaggerGen();
    }

    var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
    if (allowedOrigins.Length == 0)
    {
        throw new InvalidOperationException("Cors:AllowedOrigins must contain at least one configured origin.");
    }

    builder.Services.AddOutputCache(opts => opts.AddAdminOutputCachePolicies());

    builder.Services.AddCors(options =>
    {
        options.AddPolicy("AllowFrontend", policy =>
        {
            policy.WithOrigins(allowedOrigins)
                .WithHeaders(
                    "Content-Type",
                    "Authorization",
                    "X-Request-Id",
                    "X-Device-Id",
                    "X-App-Version",
                    "traceparent",
                    "tracestate",
                    "baggage",
                    // W0-B — admin-web sends this to select the active org when the
                    // user has multiple memberships (428 Ambiguous response path).
                    "X-Active-Org-Id",
                    // LB-1 — native Android clients send this to select the dual-shape
                    // auth response that includes the refresh token in the body (Keystore
                    // storage). Must be in the CORS allow-list so browser preflight passes
                    // even if the web client ever sets it for diagnostics.
                    "X-Client-Platform",
                    // The phone revalidates what it holds with a conditional GET (the input library, the schedule
                    // pictures). A browser or WebView refuses that request in preflight unless the header is listed here,
                    // so without it the phone keeps the first copy it ever got and never learns of a newer one.
                    "If-None-Match")
                // spec: D-184 / audit F13 — PATCH was missing: LabourEndpoints already serves `PATCH field-operators/{id}`, and a
                // browser or WebView refuses a PATCH in preflight unless the method is listed here, so the day a rename screen
                // calls it the request would be blocked before it reached the server.
                .WithMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                // spec: voice-instant-phase-a-2026-11-23 (Task 0) - the voice-parse answer carries a Server-Timing header (where
                // the server's time went). A browser or WebView hides every response header that is not on this list from the
                // page's code, so without it the phone could never read the numbers it exists to report.
                .WithExposedHeaders("Server-Timing")
                .AllowCredentials();
        });
    });

    // DATA_PRINCIPLE_SPINE 03.2 — TenantContext (per-request claim holder)
    // + TenantConnectionInterceptor (stamps every ShramSafalDbContext
    // command with set_config('agrisync.farm_id', ..., true) /
    // set_config('agrisync.owner_account_id', ..., true)). MUST be
    // registered BEFORE AddShramSafalApi so the (sp, options) =>
    // overload inside ShramSafal.Infrastructure.DependencyInjection
    // can resolve the interceptor at DbContext-options build time.
    // Both Scoped — the interceptor closes over the per-request
    // TenantContext, so do NOT switch ShramSafalDbContext to
    // AddDbContextPool (pooled contexts would smear tenant claims
    // across requests).
    builder.Services.AddScoped<AgriSync.BuildingBlocks.Persistence.TenantContext>();
    builder.Services.AddScoped<AgriSync.BuildingBlocks.Persistence.TenantConnectionInterceptor>();

    // DATA_PRINCIPLE_SPINE 04.2 — IpHasher (salted SHA-256 of caller IP for
    // the audit_events.ip_hash column). Singleton because the salt is fixed
    // for the process lifetime; rotated yearly via deploy. Dev placeholder
    // lives in appsettings.Development.json; production salt is provisioned
    // via AWS SecretsManager (agrisync/audit/ip_salt) and merged into
    // IConfiguration by AddAgriSyncSecretsManager() above. Fail-fast on
    // missing config so a misconfigured prod env never silently writes
    // "sha256:unknown" for every row.
    builder.Services.AddSingleton(sp =>
    {
        var saltB64 = builder.Configuration["Audit:IpHashSalt"]
            ?? throw new InvalidOperationException(
                "Audit:IpHashSalt not configured (set via AWS SecretsManager 'agrisync/audit/ip_salt' in prod, appsettings.Development.json in dev).");
        return new AgriSync.BuildingBlocks.Audit.IpHasher(Convert.FromBase64String(saltB64));
    });

    // Production must not boot on the dev SMS stub: it logs the OTP and reports
    // success, so no farmer would ever get a code. Fails before DI is built.
    User.Infrastructure.Otp.SmsGatewayStartupGuard.EnsureSafeForEnvironment(
        builder.Environment.IsProduction(),
        builder.Configuration.GetSection(User.Infrastructure.Otp.Msg91Options.SectionName)
            .Get<User.Infrastructure.Otp.Msg91Options>() ?? new User.Infrastructure.Otp.Msg91Options());

    // spec: trusted-control-room-2026-11-20 (CR-3 fix wave S-A3): outside Development and Testing the API never signs with
    // a missing key or a key committed in this repository's appsettings files (public, so anyone could mint any token).
    AgriSync.BuildingBlocks.Auth.Jwt.JwtSigningKeyStartupGuard.EnsureSafeForEnvironment(
        builder.Environment.EnvironmentName,
        builder.Configuration[$"{AgriSync.BuildingBlocks.Auth.Jwt.JwtOptions.SectionName}:SigningKey"]);

    builder.Services.AddUserApi(builder.Configuration);
    builder.Services.AddShramSafalApi(builder.Configuration);
    // spec: plr-d10 lane WID — a worker's one-time code goes by REAL SMS only once its own DLT template is approved
    // (founder, with D-52) and ShramSafal:WorkerPhoneCode:SmsEnabled is set; until then the module's default stands
    // (Production: switched off and says so; elsewhere: the dev stub). Registered after the module so it wins.
    if (builder.Configuration.GetValue<bool>(ShramSafal.Infrastructure.Identity.WorkerPhoneCodeSms.EnabledKey))
    {
        builder.Services.AddScoped<ShramSafal.Application.Ports.External.IWorkerPhoneCodeSender>(sp =>
            new AgriSync.Bootstrapper.Adapters.WorkerPhoneCodeSmsBridge(
                sp.GetRequiredService<User.Application.Ports.External.ISmsSender>(),
                builder.Configuration[ShramSafal.Infrastructure.Identity.WorkerPhoneCodeSms.TemplateIdKey] ?? string.Empty));
    }
    builder.Services.AddAccountsModule(builder.Configuration);
    // DWC v2 §2.4 — analytics ingest handler + validator. Writer
    // (IAnalyticsWriter) is registered by AddAnalytics(...) below.
    builder.Services.AddAnalyticsApplication();

    // spine-02.1 Delta 1: IAmazonS3 hoisted from ShramSafal.Infrastructure.DependencyInjection
    // to an unconditional top-level registration so the cold-tier S3RawBlobStore
    // (new in sub-phase 02.1) and the existing S3AttachmentStorageService share
    // ONE IAmazonS3 instance. Region is read from ShramSafal:Storage:Region —
    // the single-region invariant (ap-south-1) covers both adapters in Phase 02.
    builder.Services.AddSingleton<IAmazonS3>(sp =>
    {
        var storageOptions = sp.GetRequiredService<IOptions<ShramSafal.Infrastructure.Storage.StorageOptions>>().Value;
        var regionName = string.IsNullOrWhiteSpace(storageOptions.Region) ? "ap-south-1" : storageOptions.Region.Trim();
        return new AmazonS3Client(new AmazonS3Config
        {
            RegionEndpoint = RegionEndpoint.GetBySystemName(regionName),

            // voice-rawblob-resilient-2026-06-10 — code-level checksum disable
            // (root-fix attempt for the AWSSDK.S3 v4 PutObject SignatureDoesNotMatch
            // seen on prod for the cold-tier raw-blob PUT). AWSSDK v4 defaults to
            // WHEN_SUPPORTED, which prepends an aws-chunked CRC32 checksum trailer to
            // the PUT body; when the SigV4 signature and that trailer disagree S3
            // rejects with SignatureDoesNotMatch. Pinning both to WHEN_REQUIRED
            // suppresses the trailer for requests that don't mandate a checksum,
            // matching the pre-v4 (and `aws s3api put-object`) behavior that succeeds
            // from the same instance role. The env var
            // AWS_REQUEST_CHECKSUM_CALCULATION=when_required did NOT take on prod, so
            // this code-level setting is the authoritative attempt. Enum members are
            // SCREAMING_SNAKE_CASE in AWSSDK.Core v4 (verified by compile probe:
            // WHEN_SUPPORTED / WHEN_REQUIRED), not the PascalCase the SDK docs imply.
            RequestChecksumCalculation = Amazon.Runtime.RequestChecksumCalculation.WHEN_REQUIRED,
            ResponseChecksumValidation = Amazon.Runtime.ResponseChecksumValidation.WHEN_REQUIRED,
        });
    });
    // spine-02.1: cold-tier raw-blob store (content-addressed S3 keys).
    builder.Services.AddOptions<RawBlobStoreOptions>()
        .Bind(builder.Configuration.GetSection("RawBlobStore"));
    builder.Services.AddScoped<IRawBlobStore, S3RawBlobStore>();

    // Voice Diary ship (voice-diary-e2e-2026-05-17 §B.14) —
    // retained-tier voice-clip blob store. Options bound parallel to
    // RawBlobStore; production sets BucketName via env var override
    // (RetainedBlobStore__BucketName) at Kiro deploy. Dev leaves
    // BucketName empty — the adapter no-ops the S3 path so handlers
    // can still exercise the metadata flow against Postgres.
    builder.Services.AddOptions<ShramSafal.Infrastructure.Privacy.RetainedBlobStoreOptions>()
        .Bind(builder.Configuration.GetSection("RetainedBlobStore"));

    // DATA_PRINCIPLE_SPINE 05.2 — KMS-backed tenant DEK service.
    // TenantDekOptions binds from the "TenantDek" config section
    // (TenantDek:MasterKeyId is the ap-south-1 CMK alias, e.g.
    // alias/agrisync-tenant-dek-cmk). The IpHasher precedent (Phase 04)
    // taught us to never fail-fast on missing prod-only secrets in dev/CI
    // (commits e2bbeed + 629bc56 burned twice), so when MasterKeyId is
    // null/empty in non-Production we register a NullTenantDekService stub
    // that throws on use. Production env MUST set TenantDek:MasterKeyId.
    builder.Services.AddOptions<AgriSync.BuildingBlocks.Security.TenantDekOptions>()
        .Bind(builder.Configuration.GetSection("TenantDek"));
    builder.Services.AddSingleton<IAmazonKeyManagementService>(sp =>
    {
        // Single region pin — see Phase 05.4 RegionGuard. AWS:Region drives
        // both the S3 client (already registered above with ShramSafal:
        // Storage:Region) and KMS; keeping a separate config key lets ops
        // override per-service if region pinning ever needs a transition.
        var regionName = builder.Configuration["AWS:Region"];
        if (string.IsNullOrWhiteSpace(regionName))
        {
            regionName = "ap-south-1";
        }

        return new AmazonKeyManagementServiceClient(new AmazonKeyManagementServiceConfig
        {
            RegionEndpoint = RegionEndpoint.GetBySystemName(regionName.Trim())
        });
    });

    // R14 C1: one startup choice, pinned by TenantDekServiceChoiceTests.
    // Production -> KmsTenantDekService always (unchanged: with no master key
    // it throws at its first use). Outside Production: a master key -> KMS;
    // else a 32-byte TenantDek:LocalTestKeyBase64 -> the TEST-ONLY local key
    // service (PC test stack); else the NullTenantDekService stub as before.
    var tenantDekMasterKeyId = builder.Configuration["TenantDek:MasterKeyId"];
    var tenantDekLocalTestKey = builder.Configuration["TenantDek:LocalTestKeyBase64"];
    var tenantDekKind = AgriSync.BuildingBlocks.Security.TenantDekServiceChoice.Choose(
        builder.Environment.EnvironmentName,
        tenantDekMasterKeyId,
        tenantDekLocalTestKey);
    switch (tenantDekKind)
    {
        case AgriSync.BuildingBlocks.Security.TenantDekServiceKind.LocalTest:
            Log.Warning(
                "TenantDek: TEST-ONLY LocalTestTenantDekService registered in {Environment} "
                + "(no TenantDek:MasterKeyId; TenantDek:LocalTestKeyBase64 is set). "
                + "Voice keys are wrapped with the local test key, not AWS KMS. "
                + "This service is never chosen in Production.",
                builder.Environment.EnvironmentName);
            builder.Services.AddScoped<AgriSync.BuildingBlocks.Security.ITenantDekService,
                AgriSync.BuildingBlocks.Security.LocalTestTenantDekService>();
            break;

        case AgriSync.BuildingBlocks.Security.TenantDekServiceKind.Null:
            // Dev/CI fallback (mirrors Phase 04 IpHasher recovery pattern).
            // NullTenantDekService throws NotSupportedException on use so any
            // dev codepath that accidentally exercises the DEK port surfaces
            // a loud failure without bringing down the whole API.
            if (!string.IsNullOrWhiteSpace(tenantDekLocalTestKey))
            {
                // The value is a key: only its shape is reported, never the value.
                Log.Warning(
                    "TenantDek:LocalTestKeyBase64 is set in {Environment} but is not "
                    + "a Base64 encoding of exactly 32 bytes; it is ignored.",
                    builder.Environment.EnvironmentName);
            }

            Log.Warning(
                "TenantDek:MasterKeyId is not configured in {Environment}. "
                + "Registering NullTenantDekService stub — any call to the tenant "
                + "DEK endpoints will throw NotSupportedException. Production MUST "
                + "set TenantDek:MasterKeyId via AWS SecretsManager.",
                builder.Environment.EnvironmentName);
            builder.Services.AddScoped<AgriSync.BuildingBlocks.Security.ITenantDekService,
                AgriSync.BuildingBlocks.Security.NullTenantDekService>();
            break;

        default:
            if (!string.IsNullOrWhiteSpace(tenantDekLocalTestKey))
            {
                Log.Warning(
                    "TenantDek:LocalTestKeyBase64 is set in {Environment} and is ignored: "
                    + "the KMS key service is registered here.",
                    builder.Environment.EnvironmentName);
            }

            builder.Services.AddScoped<AgriSync.BuildingBlocks.Security.ITenantDekService,
                AgriSync.BuildingBlocks.Security.KmsTenantDekService>();
            break;
    }

    // DATA_PRINCIPLE_SPINE 06.3 — HS256 consent token service (OQ-2
    // verdict: Microsoft.IdentityModel.Tokens / JsonWebTokenHandler;
    // OQ-3 verdict: env-var override + null adapter switch).
    // Same Production-vs-dev/CI switch pattern as KmsTenantDekService
    // vs NullTenantDekService above. Production reads HS256 secrets
    // from AWS Secrets Manager under 'agrisync/consent/hs256/{kid}';
    // dev/CI reads Consent:Hs256Secret (>=32 UTF8 bytes); null
    // resolver throws on use when neither is available.
    builder.Services.AddOptions<AgriSync.BuildingBlocks.Consent.ConsentSigningOptions>()
        .Bind(builder.Configuration.GetSection(AgriSync.BuildingBlocks.Consent.ConsentSigningOptions.SectionName));
    builder.Services.AddSingleton<Amazon.SecretsManager.IAmazonSecretsManager>(sp =>
    {
        // Same region resolution as the KMS client above (single
        // ap-south-1 pin; AWS:Region drives both).
        var regionName = builder.Configuration["AWS:Region"];
        if (string.IsNullOrWhiteSpace(regionName))
        {
            regionName = "ap-south-1";
        }

        return new Amazon.SecretsManager.AmazonSecretsManagerClient(
            new Amazon.SecretsManager.AmazonSecretsManagerConfig
            {
                RegionEndpoint = RegionEndpoint.GetBySystemName(regionName.Trim()),
            });
    });

    var consentHs256Secret = builder.Configuration["Consent:Hs256Secret"];
    if (builder.Environment.IsProduction())
    {
        builder.Services.AddSingleton<AgriSync.BuildingBlocks.Consent.IConsentSigningKeyResolver,
            AgriSync.BuildingBlocks.Consent.AwsSecretsManagerConsentSigningKeyResolver>();
    }
    else if (!string.IsNullOrWhiteSpace(consentHs256Secret))
    {
        builder.Services.AddSingleton<AgriSync.BuildingBlocks.Consent.IConsentSigningKeyResolver,
            AgriSync.BuildingBlocks.Consent.EnvVarConsentSigningKeyResolver>();
    }
    else
    {
        Log.Warning(
            "Consent:Hs256Secret missing in {Environment}; registering "
            + "NullConsentSigningKeyResolver. Any consent token operation will throw "
            + "InvalidOperationException. Set Consent:Hs256Secret in "
            + "appsettings.Development.json (>=32 UTF8 bytes) or run with AWS "
            + "credentials in Production.",
            builder.Environment.EnvironmentName);
        builder.Services.AddSingleton<AgriSync.BuildingBlocks.Consent.IConsentSigningKeyResolver,
            AgriSync.BuildingBlocks.Consent.NullConsentSigningKeyResolver>();
    }
    builder.Services.AddSingleton<AgriSync.BuildingBlocks.Consent.IConsentTokenService,
        AgriSync.BuildingBlocks.Consent.Hs256ConsentTokenService>();

    // MeContext composition adapters — the only place in the backend that
    // reads across app DbContexts. Swapped for projection readers later.
    builder.Services.AddScoped<User.Application.Ports.IAccountsSnapshotReader,
        AgriSync.Bootstrapper.Adapters.AccountsSnapshotReader>();
    builder.Services.AddScoped<User.Application.Ports.IFarmMembershipSnapshotReader,
        AgriSync.Bootstrapper.Adapters.FarmMembershipSnapshotReader>();
    builder.Services.AddScoped<User.Application.Ports.IAffiliationSnapshotReader,
        AgriSync.Bootstrapper.Adapters.AffiliationSnapshotReader>();
    // spec: plr-d10 lane MU-2 — the waiting personal invitations /me/context lists (ShramSafal's own reader).
    builder.Services.AddScoped<User.Application.Ports.IMeInvitationSnapshotReader,
        AgriSync.Bootstrapper.Adapters.MeInvitationSnapshotReader>();
    // spec: plr-d10 pilot lane IDENT (S3) — his own face for his identity card (ShramSafal's ssf.pictures, read under his own user scope).
    builder.Services.AddScoped<User.Application.Ports.IMePictureSnapshotReader,
        AgriSync.Bootstrapper.Adapters.MePictureSnapshotReader>();
    // spec: plr-d10 R14 B5-server — POST /user/auth/consent-check reads the person's own consent ledger row (ssf.consent_grant_events)
    // under his own RLS identity, resolved by the server from the number. Reads only; writes nothing.
    builder.Services.AddScoped<User.Application.Ports.IConsentOnFileReader,
        AgriSync.Bootstrapper.Adapters.ConsentOnFileReader>();
    // spec: plr-d10 pilot lane NO-TRIAL — /me/context's plan alerts follow Pilot:TrialEnforcementEnabled (off = none).
    builder.Services.AddSingleton<User.Application.Ports.ITrialEnforcementReader,
        AgriSync.Bootstrapper.Adapters.PilotTrialEnforcementReader>();

    // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A5) — the control room reads User accounts only through the host.
    builder.Services.AddScoped<ShramSafal.Application.Ports.IControlRoomPhoneDirectory,
        AgriSync.Bootstrapper.Adapters.ControlRoomPhoneDirectory>();
    // spec: trusted-control-room-2026-11-20 (CR-3 fix wave S-A4) — removing a person ends their console sessions, which
    // live in the User module; registered after the module so it replaces the module's loud fallback.
    builder.Services.AddScoped<ShramSafal.Application.Ports.IControlRoomDoorSessions,
        AgriSync.Bootstrapper.Adapters.ControlRoomDoorSessions>();
    // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A6, AM2) — the console door never texts inside the request:
    // an approved number's code goes into this bounded queue and the background sender sends it after the answer.
    builder.Services.AddSingleton<AgriSync.Bootstrapper.Infrastructure.ControlRoomCodeQueue>();
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Infrastructure.ControlRoomCodeSender>();

    var analyticsConnection =
        builder.Configuration.GetConnectionString("AnalyticsDb")
        ?? builder.Configuration.GetConnectionString("UserDb")
        ?? throw new InvalidOperationException(
            "Connection string 'AnalyticsDb' (or fallback 'UserDb') must be configured for the analytics event rail.");
    builder.Services.AddAnalytics(options =>
    {
        options.UseNpgsql(analyticsConnection, npgsql =>
        {
            // Migrations live in the Bootstrapper (which already references Npgsql)
            // so AgriSync.BuildingBlocks can stay provider-neutral.
            npgsql.MigrationsAssembly(typeof(Program).Assembly.FullName);
            npgsql.MigrationsHistoryTable(
                tableName: "__analytics_migrations_history",
                schema: AnalyticsDbContext.SchemaName);
            npgsql.EnableRetryOnFailure(
                maxRetryCount: 5,
                maxRetryDelay: TimeSpan.FromSeconds(10),
                errorCodesToAdd: null);
        });
    });
    // T-IGH-03-OUTBOX-WIRING: dispatcher + publisher.
    // ShramSafalDbContext owns the ssf.outbox_messages table (the
    // DomainEventToOutboxInterceptor adds rows there atomically with
    // each aggregate write). OutboxDbContext is a read-only view over
    // the same table used by OutboxDispatcher to poll pending messages.
    var outboxConnection =
        builder.Configuration.GetConnectionString("ShramSafalDb")
        ?? builder.Configuration.GetConnectionString("UserDb")
        ?? throw new InvalidOperationException(
            "Connection string 'ShramSafalDb' is required for the outbox dispatcher.");
    builder.Services.AddDbContext<AgriSync.BuildingBlocks.Persistence.Outbox.OutboxDbContext>(options =>
        options.UseNpgsql(outboxConnection, npgsql =>
        {
            npgsql.EnableRetryOnFailure(
                maxRetryCount: 5,
                maxRetryDelay: TimeSpan.FromSeconds(10),
                errorCodesToAdd: null);
        }));
    builder.Services.AddSingleton<TimeProvider>(TimeProvider.System);
    // T-IGH-03-OUTBOX-WIRING: registry MUST be scoped (not singleton)
    // so its captured IServiceProvider is the dispatcher's per-cycle
    // scope, not the root container. Resolving an
    // IDomainEventHandler<T> with scoped DbContext dependencies from
    // the root provider would either throw at runtime or hand back a
    // root-resolved DbContext that outlives the dispatcher cycle.
    builder.Services.AddScoped<AgriSync.BuildingBlocks.Persistence.Outbox.IDomainEventHandlerRegistry,
        AgriSync.BuildingBlocks.Persistence.Outbox.DiDomainEventHandlerRegistry>();
    builder.Services.AddScoped<AgriSync.BuildingBlocks.Persistence.Outbox.IOutboxPublisher,
        AgriSync.BuildingBlocks.Persistence.Outbox.InProcessOutboxPublisher>();
    builder.Services.AddHostedService<AgriSync.BuildingBlocks.Persistence.Outbox.OutboxDispatcher>();
    // T-IGH-03-OUTBOX-WIRING shared-DB invariant: warns at startup if
    // OutboxDbContext doesn't share host+port+database with the
    // writing DbContexts. Cross-schema-writes from User+Accounts into
    // ssf.outbox_messages only work when all four contexts target the
    // same physical Postgres database; a future deploy that splits
    // them would silently break event delivery.
    builder.Services.AddHostedService<AgriSync.BuildingBlocks.Persistence.Outbox.OutboxConnectionInvariantChecker>();

    builder.Services.AddHostedService<AgriSync.Bootstrapper.Migrations.BackfillFarmOwnerAccounts>();
    // spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — every farm without a code gets one (the
    // owner's QR sheet showed a blank code). After the account backfill above, which assigns
    // codes to the farms it attaches; idempotent by data, never fatal — see the class doc.
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Migrations.BackfillFarmCodes>();
    // spec: dfes-companion-2026-07-11 (wave-1.5) — closes the days a pilot farmer recorded
    // before the server learned to self-attest an owner's own log. Those logs have no
    // verification history at all, so every pull reports them Draft and no screen in the
    // product can clear them (the review inbox lists only logs created by someone else).
    // Idempotent by data, never fatal — see the class doc.
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Migrations.BackfillOwnerAttestations>();
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.MisRefreshJob>();
    // Analytics partition time-bomb fix (CTO debt #1): the initial migration
    // created only current+next month partitions and deferred ongoing
    // provisioning to a hosted job that was never built. Without this, all
    // analytics inserts silently fail (23514, swallowed by AnalyticsWriter)
    // once "now" passes the last pre-created partition. This job provisions
    // N+3 months ahead and alarms (Error log) if the current/next is missing.
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.PartitionMaintenanceJob>();
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.AlertDispatcherJob>();
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.SubscriptionReconciliationJob>();
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.WorkerRetentionJob>();

    // Spec 2026-09-04-independent-db-verification (Task 5.1/5.2), founder ruling
    // 2026-09-05. Ships the sync-rejection counter to CloudWatch as
    // ShramSafal/Api -> MutationRejected: "ShramSafal tried to save a farmer
    // action and the system rejected it".
    //
    // WHY IT MATTERS: /sync/push answers HTTP 200 whether or not the mutations
    // inside it were applied, so a release can pass /health and /version while
    // farmers cannot save attendance, work logs or corrections. Until now nothing
    // in src/ called PutMetricData at all, so the deploy gate's error-rate check
    // queried a metric that had never existed, got an empty set, and scored it
    // GREEN.
    //
    // NO SEPARATE FEATURE FLAG, on purpose. This project has already shipped a
    // capability that sat switched off in production and was never noticed; a
    // second switch to forget is exactly that failure mode. It follows the
    // environment instead. AGRISYNC_PUBLISH_METRICS=true force-enables it
    // elsewhere (staging rehearsal); dev and test stay quiet because they have no
    // AWS credentials and a publish failure would only be log noise.
    var publishMetrics =
        builder.Environment.IsProduction()
        || string.Equals(
            Environment.GetEnvironmentVariable("AGRISYNC_PUBLISH_METRICS"),
            "true",
            StringComparison.OrdinalIgnoreCase);

    if (publishMetrics)
    {
        builder.Services.AddSingleton(_ =>
            new AgriSync.Bootstrapper.Observability.MutationRejectedMetricCollector(
                builder.Environment.EnvironmentName));
        builder.Services.AddSingleton<Amazon.CloudWatch.IAmazonCloudWatch>(
            _ => new Amazon.CloudWatch.AmazonCloudWatchClient());
        builder.Services.AddSingleton<AgriSync.Bootstrapper.Observability.IMetricSink,
            AgriSync.Bootstrapper.Observability.CloudWatchMetricSink>();
        builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.MutationRejectedMetricPublisher>();
    }
    // CEI §4.5 — daily sweep at 02:00 UTC that transitions past-due TestInstance rows to Overdue
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.TestOverdueSweeper>();
    // CEI Phase 3 §4.6 — nightly compliance evaluation sweep at 03:00 UTC
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.ComplianceEvaluatorSweeper>();
    // DATA_PRINCIPLE_SPINE 08.2 / 08.3 / 08.4 — DPDP rights surface
    // workers. ErasureWorker drains ssf.erasure_requests (DS-017
    // 5-rule ANONYMIZE); ExportWorker drains ssf.export_requests
    // (assembles per-user ZIP per OQ-3 manifest); RetentionSweepWorker
    // fires at 03:00 IST daily to age out export_artifacts > 7d and
    // audit_read_telemetry > 30d.
    builder.Services.AddHostedService<ShramSafal.Infrastructure.Privacy.ErasureWorker>();
    builder.Services.AddHostedService<ShramSafal.Infrastructure.Privacy.ExportWorker>();
    builder.Services.AddHostedService<AgriSync.Bootstrapper.Jobs.RetentionSweepWorker>();
    // Voice Diary ship (voice-diary-e2e-2026-05-17 §B.14) — REPLACES
    // the Phase 08.7 throwing stub (PendingRetainedBlobStore) with the
    // real S3-backed adapter now that ssf.voice_clips_retained ships
    // in the same envelope. Lifetime switched from Singleton (the
    // stub was stateless) to Scoped because S3RetainedBlobStore takes
    // a Scoped ShramSafalDbContext + the HTTP-bound IAmazonS3 client
    // — mirrors the S3RawBlobStore registration above. ErasureWorker
    // no longer needs to catch NotImplementedException; the real
    // adapter deletes rows + S3 objects atomically and is idempotent
    // on a re-run.
    //
    // 15 Dec 2026 (R14 test check G12): the PC test server has no cloud
    // bucket and must never use the live one, so "keep my voice" answered
    // 500 there. When RetainedBlobStore:LocalFolder is set (TEST SERVER
    // ONLY) the bytes go to files under that folder instead; otherwise the
    // S3 adapter is registered exactly as before. Both set = ambiguous
    // storage: refuse to start rather than guess which store holds a
    // farmer's voice.
    var retainedLocalFolder = builder.Configuration["RetainedBlobStore:LocalFolder"];
    var retainedBucketName = builder.Configuration["RetainedBlobStore:BucketName"];
    if (!string.IsNullOrWhiteSpace(retainedLocalFolder)
        && !string.IsNullOrWhiteSpace(retainedBucketName))
    {
        throw new InvalidOperationException(
            "Ambiguous retained voice storage: both RetainedBlobStore:LocalFolder and "
            + "RetainedBlobStore:BucketName are set. LocalFolder is for the test server only "
            + "and must never be set together with a bucket. Clear one of them.");
    }

    if (!string.IsNullOrWhiteSpace(retainedLocalFolder))
    {
        builder.Services.AddScoped<
            ShramSafal.Application.Privacy.Ports.IRetainedBlobStore,
            ShramSafal.Infrastructure.Privacy.LocalFolderRetainedBlobStore>();
    }
    else
    {
        builder.Services.AddScoped<
            ShramSafal.Application.Privacy.Ports.IRetainedBlobStore,
            ShramSafal.Infrastructure.Privacy.S3RetainedBlobStore>();
    }
    // Voice Diary ship (voice-diary-e2e-2026-05-17 §B.3) — Phase 06.2's
    // long-promised consent enforcer. Reads UserConsentState via
    // IShramSafalRepository.GetUserConsentStateAsync and emits a
    // ConsentAuditEntry on deny. ParseVoiceInputHandler + the new
    // PersistVoiceClipRetainedHandler depend on it.
    builder.Services.AddScoped<
        ShramSafal.Application.Privacy.Ports.IConsentEnforcer,
        ShramSafal.Infrastructure.Privacy.ConsentEnforcer>();
    builder.Services.AddScoped<AgriSync.Bootstrapper.Jobs.IWorkerRetentionReader,
        AgriSync.Bootstrapper.Infrastructure.WorkerRetentionReader>();
    builder.Services.AddTransient<AgriSync.Bootstrapper.Infrastructure.PurveshDemoSeeder>();
    builder.Services.AddTransient<AgriSync.Bootstrapper.Infrastructure.BlankTestUserSeeder>();
    builder.Services.AddTransient<AgriSync.Bootstrapper.Infrastructure.PlatformAdminBridgeSeeder>();
    // TestFixtures: prod ships everything OFF + empty allowlist (appsettings.json) AND TestFixtureService
    // hard-blocks in Production regardless. Dev defaults (appsettings.Development.json) list the exact
    // deterministic seeder owner-account ids only (exact-match, never pattern). Spec: test-fixture-service-runtime-2026-06-06.
    builder.Services.AddOptions<AgriSync.Bootstrapper.Infrastructure.TestFixtureOptions>()
        .Bind(builder.Configuration.GetSection(AgriSync.Bootstrapper.Infrastructure.TestFixtureOptions.SectionName));
    builder.Services.AddTransient<AgriSync.Bootstrapper.Infrastructure.TestFixtureService>();
    builder.Services.AddTransient<ShramSafal.Infrastructure.Persistence.Seeding.TestProtocolSeed>();
    // Lane UPD-1 (D-53) — the newest app version the phone announces (AppRelease:*; config/env only).
    builder.Services.AddAppReleaseOptions(builder.Configuration);

    // Sub-plan 05 Task 2: Playwright E2E control plane. Registered only when the
    // ALLOW_E2E_SEED env flag is set to "true". The toggle singleton is also
    // gated on the same flag so production never sees the type in DI.
    // Sub-plan 05 Task 2a (T-IGH-05-FAIL-PUSHES-WIRING): also re-registers
    // IE2eFailPushesProbe as an adapter over E2eFailPushesToggle. This
    // registration happens AFTER AddShramSafalApi registered the no-op default,
    // so it wins via IServiceCollection last-registration-wins semantics.
    if (AgriSync.Bootstrapper.Endpoints.E2eTestEndpoints.IsEnabled())
    {
        builder.Services.AddSingleton<AgriSync.Bootstrapper.Endpoints.E2eFailPushesToggle>();
        builder.Services.AddSingleton<ShramSafal.Application.Abstractions.Sync.IE2eFailPushesProbe>(sp =>
            new AgriSync.Bootstrapper.Endpoints.E2eFailPushesProbeAdapter(
                sp.GetRequiredService<AgriSync.Bootstrapper.Endpoints.E2eFailPushesToggle>()));
        // T-IGH-05-ADMIN-TWO-ORGS-SEEDER: admin_two_orgs fixture seeder.
        builder.Services.AddTransient<AgriSync.Bootstrapper.Endpoints.E2eFixtureSeeder>();
    }

    QuestPDF.Settings.License = QuestPDF.Infrastructure.LicenseType.Community;

    var app = builder.Build();

    // DATA_PRINCIPLE_SPINE 05.4 — RegionGuard. Verify AWS:Region is
    // ap-south-1 (Mumbai) before any AWS client is invoked. Per OQ-3
    // verdict: warn-on-missing (dev/CI), throw-on-mismatch (any non-
    // ap-south-1 value fails the boot). The check runs AFTER
    // builder.Build() so a host-resolved ILogger is available.
    // RegionGuard is a static class so it cannot be a generic
    // type-argument on ILogger<T>; we create one via ILoggerFactory
    // with the type's full name as the category string.
    AgriSync.BuildingBlocks.Security.RegionGuard.AssertApSouth1(
        app.Configuration,
        app.Services
            .GetRequiredService<ILoggerFactory>()
            .CreateLogger(typeof(AgriSync.BuildingBlocks.Security.RegionGuard).FullName!));

    // spec: plr-d10 pilot lane NO-TRIAL — say once, at start, whether the trial / access-extension time limit is enforced.
    PilotModeStartupLog.Write(
        app.Services.GetRequiredService<IOptions<ShramSafal.Application.Ports.PilotOptions>>().Value,
        app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("AgriSync.Pilot"));

    // The client IP every per-IP rate limit keys on. One definition, shared with the rate-limit
    // tests (spec: plr-d7-m1-multiuser-2026-10-26, step 1 — SEC-1); unchanged behaviour.
    app.UseForwardedHeaders(RateLimitingConfig.CreateForwardedHeadersOptions());
    app.Use(async (context, next) =>
    {
        var traceId = Activity.Current?.TraceId.ToString() ?? context.TraceIdentifier;
        var spanId = Activity.Current?.SpanId.ToString() ?? string.Empty;

        context.Response.Headers["X-Correlation-Id"] = context.TraceIdentifier;

        using (LogContext.PushProperty("CorrelationId", context.TraceIdentifier))
        using (LogContext.PushProperty("TraceId", traceId))
        using (LogContext.PushProperty("SpanId", spanId))
        {
            await next();
        }
    });
    app.UseSerilogRequestLogging(options =>
    {
        options.EnrichDiagnosticContext = (diagnosticContext, httpContext) =>
        {
            diagnosticContext.Set("CorrelationId", httpContext.TraceIdentifier);
            diagnosticContext.Set("TraceId", Activity.Current?.TraceId.ToString() ?? httpContext.TraceIdentifier);
            diagnosticContext.Set("SpanId", Activity.Current?.SpanId.ToString() ?? string.Empty);
            diagnosticContext.Set("ClientIp", httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown");
        };
    });
    app.UseExceptionHandler();
    if (!app.Environment.IsDevelopment())
    {
        app.UseHttpsRedirection();
    }

    app.UseCors("AllowFrontend");
    app.UseOutputCache();

    if (app.Environment.IsDevelopment())
    {
        ConfigureDevelopmentSwagger(app);
        // HARDENING: verified — these endpoints are unreachable in Production
        MapDevelopmentOnlyTestEndpoints(app);
    }

    // DATA_PRINCIPLE_SPINE 04.3a — AuditContextMiddleware stamps
    // HttpContext.Items["audit.device_id"] (from X-Device-Id header,
    // defaults to "unknown") and HttpContext.Items["audit.ip_hash"]
    // (salted SHA-256 of ctx.Connection.RemoteIpAddress via IpHasher).
    // MUST sit AFTER UseRouting (auto-inserted by minimal API) and
    // BEFORE UseAuthentication so unauthenticated audit rows
    // (denied admin attempts, 401 paths) still carry forensic
    // provenance. Consumers (04.3b handler sweep) read via
    // HttpContext.AuditClaims() — that wiring lands next phase.
    app.UseMiddleware<AgriSync.BuildingBlocks.Audit.AuditContextMiddleware>();
    app.UseAuthentication();
    app.UseRateLimiter();
    // spec: plr-d10-redesign-real-integration-2026-10-25 — lane NP-1 (founder D-56). A phone that has not answered the
    // one-time "is this your account?" question holds a token marked device_check=pending: every route that is not
    // anonymous refuses it with 403 auth.device_unconfirmed (sync pull, REST reads, writes, logout-all), and an
    // anonymous route runs for nobody. MUST sit after authentication (it reads the principal) and before authorization
    // (so the refusal carries its own code).
    app.UseDeviceCheckGate();
    app.UseAuthorization();
    // DATA_PRINCIPLE_SPINE 03.2 — TenantTransactionMiddleware wraps every
    // business request in a single DbContext transaction so the
    // TenantConnectionInterceptor's set_config(..., true) GUC writes
    // (Postgres scopes those to the current transaction) propagate across
    // every command in the request. MUST sit AFTER UseAuthorization so
    // the downstream pipeline (handlers + IAuthorizationEnforcer) can
    // read claims, and BEFORE RequestObservabilityMiddleware so the
    // request scope only opens its DB transaction once.
    app.UseMiddleware<AgriSync.BuildingBlocks.Persistence.TenantTransactionMiddleware>();
    // Ops observability — placed after auth so FarmId claim is available in middleware
    app.UseMiddleware<AgriSync.Bootstrapper.Middleware.RequestObservabilityMiddleware>();
    // spec: control-room-app-versions-2026-11-12 (ADR 0028) — notes, at most once per person, app version and UTC day,
    // that a signed-in person used the app on a version. After authentication (it reads the principal) and after the
    // device-check gate and authorization (a request they refuse never reaches it). It never changes a response.
    app.UseMiddleware<AgriSync.Bootstrapper.Middleware.AppSeenMiddleware>();

    app.MapGet("/health", () =>
    {
        return Results.Ok(new
        {
            status = "healthy",
            service = "AgriSync"
        });
    })
    .WithName("GetBootstrapperHealth")
    .WithTags("System")
    .AllowAnonymous();

    app.MapGet("/health/ready", async (
        UserDbContext userDb,
        ShramSafal.Infrastructure.Persistence.ShramSafalDbContext ssfDb,
        AgriSync.BuildingBlocks.Persistence.TenantContext tenantContext,
        ILoggerFactory loggerFactory,
        CancellationToken ct) =>
    {
        try
        {
            // DATA_PRINCIPLE_SPINE 03.2: CanConnectAsync issues a real DbCommand
            // that goes through TenantConnectionInterceptor, which fail-closes
            // when no claim is set. Health checks have no tenant; elevate.
            tenantContext.ElevateToAdminCrossTenant();
            var userDbReady = await userDb.Database.CanConnectAsync(ct);
            var shramSafalDbReady = await ssfDb.Database.CanConnectAsync(ct);
            var ready = userDbReady && shramSafalDbReady;

            return ready
                ? Results.Ok(new
                {
                    status = "ready",
                    service = "AgriSync",
                    checks = new
                    {
                        userDb = "connected",
                        shramSafalDb = "connected"
                    }
                })
                : Results.Json(new
                {
                    status = "not_ready",
                    service = "AgriSync",
                    checks = new
                    {
                        userDb = userDbReady ? "connected" : "disconnected",
                        shramSafalDb = shramSafalDbReady ? "connected" : "disconnected"
                    }
                }, statusCode: StatusCodes.Status503ServiceUnavailable);
        }
        catch (Exception ex)
        {
            loggerFactory
                .CreateLogger("AgriSync.Bootstrapper.Readiness")
                .LogError(ex, "Readiness check failed while probing database connectivity.");

            return Results.Json(
                new { status = "not_ready", service = "AgriSync", checks = new { userDb = "error", shramSafalDb = "error" } },
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }
    })
    .WithName("GetBootstrapperReadiness")
    .WithTags("System")
    .AllowAnonymous();

    app.MapGet("/version", () => Results.Ok(new
    {
        service = "AgriSync",
        version = typeof(Program).Assembly.GetName().Version?.ToString() ?? "0.0.0",
        buildSha = Environment.GetEnvironmentVariable("BUILD_SHA") ?? "unknown",
        deployedAt = Environment.GetEnvironmentVariable("DEPLOYED_AT") ?? "unknown",
        environment = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? "unknown"
    }))
    .WithName("GetVersion")
    .WithTags("System")
    .AllowAnonymous();

    // Lane UPD-1 (D-53, P11) — GET /version/app: the newest phone-app version, anonymous, no database.
    app.MapAppRelease();

    // T-IGH-05-PROMETHEUS-EXPORTER: /metrics scraping endpoint (anonymous, same
    // posture as /health). The Prometheus exporter is registered in
    // AddAgriSyncObservability via WithMetrics(...).AddPrometheusExporter().
    // Production hardening (IP allowlist / VPC-internal binding) is a follow-up.
    app.MapPrometheusEndpoint();

    // Ops Phase 1 — client error telemetry (no auth, rate-limited by IP, size-capped): ClientErrorTelemetryEndpoints.cs
    app.MapClientErrorTelemetry();

    app.MapUserApi();
    app.MapShramSafalApi();
    app.MapAccountsModuleEndpoints();
    app.MapFirstFarmBootstrapEndpoints();
    // spec R-11 (b) — admin-only grant / list of server-managed pilot access extensions.
    app.MapAccessExtensionAdminEndpoints();
    // spec: trusted-control-room-2026-11-20 (plan CR-3, Task A6) — the console door: send-code and check-code.
    app.MapControlRoomSignInEndpoints();

    // agrisync-prompt-ops Phase 1 — env-gated test/staging endpoint
    // (POST /api/ai/eval-parse). Internally returns early in Production
    // and when ALLOW_EVAL_PARSE != "true" — see AiEvalEndpoints.
    app.MapAiEvalEndpoints(app.Environment, app.Configuration);

    // DWC v2 §2.4 — closure-loop telemetry ingest. Mounted at the root
    // (POST /analytics/ingest) for the mobile-web AnalyticsEventBus to
    // POST batches; vocabulary-validated against EventVocabulary.
    app.MapAnalyticsIngest();
    // /user/auth/me/context now lives in User.Api (mapped by MapUserApi above).

    // DWC v2 §3.8 — admin Daily Work Closure dashboard. Mapped at the
    // root (not under /shramsafal) per the plan's external route
    // contract; the admin-web client targets /admin/farmer-health/*.
    app.MapAdminFarmerHealth();

    // Sub-plan 05 Task 2: maps /__e2e/* only if ALLOW_E2E_SEED=true.
    app.MapE2eEndpoints();

    // spec: plr-d10 lane F99 fix pass 2 (review N-3) - `--list-routes <file>`: every route this host serves, read from
    // its own endpoint data sources AFTER all the mapping above, then exit without serving (no hosted service, no port,
    // no database). The server route table the phone's path test reads is checked against this, so a mapping removed
    // here leaves the table.
    if (args.Contains(AgriSync.Bootstrapper.Infrastructure.RouteTableCommand.Flag, StringComparer.Ordinal))
    {
        return AgriSync.Bootstrapper.Infrastructure.RouteTableCommand.Write(app, args, Console.Out);
    }

    // Step 0c (spec 2026-09-04-independent-db-verification; founder ruling
    // 2026-09-05). READ-ONLY migration census, then exit without serving.
    //
    // WHY IT MUST BE THIS BINARY AND NOT A FILE COUNT. Migration files on disk
    // are NOT the same set EF can enumerate: a file with no [Migration]
    // attribute is invisible to EF, and this project already carries three
    // mutually inconsistent numbers (107 files at 7f5de637, 102 at the deployed
    // SHA, 101 applied rows). Counting files would reproduce that confusion.
    // GetPendingMigrationsAsync is EF's own enumeration and is authoritative.
    //
    // Applying nothing is the point: this runs BEFORE any migration authority
    // exists, so the declared set can be proven before the gate is ever opened.
    //
    // spec: 2026-08-25-prod-cutover-waves (demo-seed-v3) — ONE-SHOT re-seed of the
    // demo farm's content (`--reseed-purvesh-demo [--dry-run]`). Same shape as
    // --list-migrations / --migrate-only: it returns before app.Run(), so no hosted
    // service starts, and it never migrates (it refuses on pending migrations). It
    // reads no environment flag — CLEAR_PURVESH_DEMO / SEED_PURVESH_DEMO stay the
    // dev-only startup path. See PurveshDemoReseedCommand for its exit codes.
    if (args.Contains(AgriSync.Bootstrapper.Infrastructure.PurveshDemoReseedCommand.Flag, StringComparer.Ordinal))
    {
        return await AgriSync.Bootstrapper.Infrastructure.PurveshDemoReseedCommand.RunAsync(
            app.Services, args, Console.Out, DateTime.UtcNow, CancellationToken.None);
    }

    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT1c, Task 3) - the intake of a new input-library source
    // (`--input-library-intake status|load|decide|publish|discard`), run by a human in the shape of the re-seed above:
    // it returns before app.Run(), applies no migration, starts no hosted service, and writes only through the admin
    // (migration) connection, since the library tables deny the app role every write. See InputLibraryIntakeCommand.
    if (args.Contains(AgriSync.Bootstrapper.Infrastructure.InputLibraryIntakeCommand.Flag, StringComparer.Ordinal))
    {
        return await AgriSync.Bootstrapper.Infrastructure.InputLibraryIntakeCommand.RunAsync(
            app.Services, args, Console.Out, DateTime.UtcNow, CancellationToken.None);
    }

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane A1) - issue pilot codes
    // (`--issue-pilot-codes <count> --batch <label> --out <new file>`), run by a human in the shape of the re-seed above: it
    // returns before app.Run(), applies no migration, starts no hosted service, writes only through the owner (migration)
    // connection, and puts the plain codes in the --out file and nowhere else. See PilotCodeIssueCommand.
    if (args.Contains(AgriSync.Bootstrapper.Infrastructure.PilotCodeIssueCommand.Flag, StringComparer.Ordinal))
    {
        return await AgriSync.Bootstrapper.Infrastructure.PilotCodeIssueCommand.RunAsync(
            app.Services, args, Console.Out, DateTime.UtcNow, CancellationToken.None);
    }

    if (args.Contains("--list-migrations", StringComparer.Ordinal))
    {
        await ListMigrationsAndExitAsync(app);
        return 0;
    }

    // The bounded migration executor (spec 2026-09-04-independent-db-verification;
    // founder ruling 2026-09-05: "rehearsal and production must use the same
    // migration mechanism").
    //
    // This calls the IDENTICAL InitializeApplicationDataAsync the serving path
    // calls, so the rehearsal clone and production are migrated by the same code,
    // the same phase order and the same targeted migrator. Only the connection
    // string differs.
    //
    // Returning before app.Run() is the whole trick: AddHostedService instances
    // start with Run(), so nothing registered — alert dispatch, MIS refresh,
    // partition maintenance, retention sweeps — ever fires. Booting the full API
    // against a throwaway clone to migrate it would have run all of them against a
    // scratch database, with real outbound effects.
    //
    // The ALLOW_PRODUCTION_STARTUP_MIGRATIONS gate still applies: it is checked
    // inside ApplyStartupMigrationsIfAllowedAsync, not here. This mode grants no
    // authority it would not otherwise have.
    if (args.Contains("--migrate-only", StringComparer.Ordinal))
    {
        Log.Information(
            "--migrate-only: applying migrations via the standard startup path, then exiting "
            + "without serving. No hosted services will start.");
        await InitializeApplicationDataAsync(app);
        Log.Information("--migrate-only: complete.");
        return 0;
    }

    await InitializeApplicationDataAsync(app);

    app.Run();
}
catch (Exception ex)
{
    Log.Fatal(ex, "AgriSync.Bootstrapper failed to start.");
    // Task 0.1 (spec: dfes-companion-2026-07-11 wave-0.1) — a fatal
    // startup exception (e.g. a migration that throws on boot, the
    // proven production migration lane per deploy 23222cdc) must NOT
    // exit 0. Falling off the end of this catch previously let the
    // process report a clean shutdown to systemd while the schema was
    // left half-applied and the API was down. Return non-zero so the
    // OS-level exit code reflects the failure.
    return 1;
}
finally
{
    Log.CloseAndFlush();
}

return 0;

static void ConfigureDevelopmentSwagger(WebApplication app)
{
    app.Use(async (context, next) =>
    {
        if (context.Request.Path.Equals("/swagger", StringComparison.OrdinalIgnoreCase))
        {
            context.Response.Redirect("/swagger/index.html", permanent: false);
            return;
        }

        if (context.Request.Path.Equals("/swagger/index.html", StringComparison.OrdinalIgnoreCase)
            && (context.Request.Query.ContainsKey("url") || context.Request.Query.ContainsKey("configUrl")))
        {
            context.Response.Redirect("/swagger/index.html", permanent: false);
            return;
        }

        if (context.Request.Path.Equals("/swagger/swagger-config", StringComparison.OrdinalIgnoreCase))
        {
            context.Request.Path = "/swagger/v1/swagger.json";
        }

        if (context.Request.Path.StartsWithSegments("/swagger", StringComparison.OrdinalIgnoreCase))
        {
            context.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
            context.Response.Headers.Pragma = "no-cache";
            context.Response.Headers.Expires = "0";
        }

        await next();
    });

    app.Use(async (ctx, next) =>
    {
        var path = ctx.Request.Path.Value;
        if (path is null || !path.EndsWith("swagger.json", StringComparison.OrdinalIgnoreCase))
        {
            await next();
            return;
        }

        var original = ctx.Response.Body;
        using var buffer = new MemoryStream();
        ctx.Response.Body = buffer;

        await next();

        buffer.Position = 0;
        var json = await new StreamReader(buffer).ReadToEndAsync();
        json = json.Replace("\"3.0.4\"", "\"3.0.3\"");

        ctx.Response.Body = original;
        ctx.Response.ContentLength = Encoding.UTF8.GetByteCount(json);
        await ctx.Response.WriteAsync(json);
    });

    app.UseSwagger();
    app.UseSwaggerUI(options =>
    {
        options.SwaggerEndpoint("/swagger/v1/swagger.json", "AgriSync API v1");
    });
}

static void MapDevelopmentOnlyTestEndpoints(WebApplication app)
{
    app.MapGet("/test/db", async (UserDbContext db, AgriSync.BuildingBlocks.Persistence.TenantContext tenantContext) =>
    {
        var result = new Dictionary<string, object>();
        try
        {
            // DATA_PRINCIPLE_SPINE 03.2 — dev test endpoint elevates to admin
            // before any DB hit (no tenant claim exists at this path).
            tenantContext.ElevateToAdminCrossTenant();
            var canConnect = await db.Database.CanConnectAsync();
            result["canConnect"] = canConnect;

            if (!canConnect)
            {
                result["status"] = "disconnected";
                return Results.Json(result, statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            var version = await db.Database.SqlQueryRaw<string>("SELECT version() AS \"Value\"").FirstOrDefaultAsync();
            result["postgresVersion"] = version ?? "unknown";
            var currentDatabase = await db.Database.SqlQueryRaw<string>("SELECT current_database() AS \"Value\"").FirstOrDefaultAsync();
            result["database"] = currentDatabase ?? "unknown";

            var userCount = await db.Users.CountAsync();
            result["userCount"] = userCount;

            var connString = db.Database.GetConnectionString()!;
            using var conn = new Npgsql.NpgsqlConnection(connString);
            await conn.OpenAsync();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;";
            var tables = new List<string>();
            await using (var reader = await cmd.ExecuteReaderAsync())
            {
                while (await reader.ReadAsync())
                {
                    tables.Add(reader.GetString(0));
                }
            }

            result["tables"] = tables;

            var usrTables = new List<string>();
            await using (var usrCmd = conn.CreateCommand())
            {
                usrCmd.CommandText = "SELECT table_name FROM information_schema.tables WHERE table_schema = 'usr' ORDER BY table_name;";
                await using var usrReader = await usrCmd.ExecuteReaderAsync();
                while (await usrReader.ReadAsync())
                {
                    usrTables.Add(usrReader.GetString(0));
                }
            }

            result["usrTables"] = usrTables;
            result["schemaChecked"] = "public";
            result["status"] = "connected";
            return Results.Ok(result);
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Development database connectivity test failed.");
            result["status"] = "error";
            result["message"] = "Database connectivity check failed";
            return Results.Json(result, statusCode: StatusCodes.Status500InternalServerError);
        }
    })
    .WithName("TestDatabaseConnectivity")
    .WithTags("System")
    .AllowAnonymous();

    app.MapPost("/test/db/init", async (User.Infrastructure.Persistence.UserDbContext userDb, ShramSafal.Infrastructure.Persistence.ShramSafalDbContext ssfDb, bool reset = false) =>
    {
        try
        {
            bool userDeleted = false;
            bool ssfDeleted = false;

            if (reset)
            {
                userDeleted = await userDb.Database.EnsureDeletedAsync();
                var sameConnection = string.Equals(
                    userDb.Database.GetConnectionString(),
                    ssfDb.Database.GetConnectionString(),
                    StringComparison.OrdinalIgnoreCase);

                if (!sameConnection)
                {
                    ssfDeleted = await ssfDb.Database.EnsureDeletedAsync();
                }
            }

            var userCreated = await EnsureContextTablesCreatedAsync(userDb, "public", "users");
            var ssfCreated = await EnsureContextTablesCreatedAsync(ssfDb, "ssf", "farms");
            return Results.Ok(new
            {
                status = "ok",
                resetPerformed = reset,
                userDatabaseDeleted = userDeleted,
                ssfDatabaseDeleted = ssfDeleted,
                userSchemaCreated = userCreated,
                ssfSchemaCreated = ssfCreated,
                message = "Database schemas initialized successfully"
            });
        }
        catch (Exception ex)
        {
            Log.Error(ex, "Development database initialization endpoint failed.");
            return Results.Json(new
            {
                status = "error",
                message = "Database schema initialization failed"
            }, statusCode: StatusCodes.Status500InternalServerError);
        }
    })
    .WithName("InitDatabaseSchema")
    .WithTags("System")
    .AllowAnonymous();

}

static async Task InitializeApplicationDataAsync(WebApplication app)
{
    using var scope = app.Services.CreateScope();
    var services = scope.ServiceProvider;
    var logger = services.GetRequiredService<ILoggerFactory>().CreateLogger("AgriSync.Bootstrapper.Startup");
    // DATA_PRINCIPLE_SPINE 03.2 R6 mitigation — startup scope opens migrations,
    // schema bootstrap and seed paths against ShramSafalDbContext. The
    // TenantConnectionInterceptor is fail-closed (throws if no tenant claim
    // and not admin) so we must elevate to admin before the first command.
    // TODO 03.5: elevate to admin scope via IAdminDbContextFactory.
    services.GetRequiredService<AgriSync.BuildingBlocks.Persistence.TenantContext>()
        .ElevateToAdminCrossTenant();
    try
    {
        var userContext = services.GetRequiredService<User.Infrastructure.Persistence.UserDbContext>();
        var accountsContext = services.GetRequiredService<Accounts.Infrastructure.Persistence.AccountsDbContext>();
        var ssfContext = services.GetRequiredService<ShramSafal.Infrastructure.Persistence.ShramSafalDbContext>();
        var analyticsContext = services.GetRequiredService<AnalyticsDbContext>();

        var userSchemaCreated = app.Environment.IsDevelopment()
            ? await EnsureContextTablesCreatedAsync(userContext, "public", "users")
            : await ApplyStartupMigrationsIfAllowedAsync(app, userContext, "UserDbContext");
        // Accounts schema must exist before ShramSafal migrations run, because
        // ssf.subscription_projections is a view over accounts.subscriptions
        // (see 20260418170936_AddSubscriptionProjection).
        var accountsSchemaCreated = app.Environment.IsDevelopment()
            ? await EnsureContextTablesCreatedAsync(accountsContext, "accounts", "subscriptions")
            : await ApplyStartupMigrationsIfAllowedAsync(app, accountsContext, "AccountsDbContext");
        // Four-way ordering resolution: two independent circular dependencies
        // require splitting both SSF and Analytics into two phases each.
        //   (1) SSF Phase A: up to AlterCostEntriesAddJobCardId (20260421).
        //       Creates ssf.daily_logs, ssf.verification_events, ssf.job_cards
        //       — all tables that Analytics Phase 1 matviews join.
        //   (2) Analytics Phase 1: up to RestoreBuckets234Matviews (20260502).
        //       Creates analytics.events and the original production matviews.
        //       Must complete before SSF Phase B because AddAdminScopeHealthView
        //       joins analytics.events.
        //   (3) SSF Phase B: all remaining SSF migrations. Includes:
        //       - AddAdminScopeHealthView (20260422): joins analytics.events ✓ (exists after step 2)
        //       - WtlV0Entities (20260504): creates ssf.workers for DWC matviews.
        //   (4) Analytics Phase 2: DwcV2Matviews (20260505) onward.
        //       Joins ssf.workers ✓ (exists after step 3).
        // MIS rail — analytics events are append-only.
        const string ssfPhaseATarget = "20260421075311_AlterCostEntriesAddJobCardId";
        const string analyticsPhase1Target = "20260502020000_RestoreBuckets234Matviews";
        var ssfPhaseACreated = app.Environment.IsDevelopment()
            ? await EnsureContextTablesCreatedAsync(ssfContext, "ssf", "farms")
            : await ApplyStartupMigrationsIfAllowedAsync(app, ssfContext, "ShramSafalDbContext (Phase A)", ssfPhaseATarget);
        // Analytics Phase 1: creates analytics.events + pre-DWC matviews.
        var analyticsPhase1Created = app.Environment.IsDevelopment()
            ? await EnsureContextTablesCreatedAsync(analyticsContext, "analytics", "events")
            : await ApplyStartupMigrationsIfAllowedAsync(app, analyticsContext, "AnalyticsDbContext (Phase 1)", analyticsPhase1Target);
        // SSF Phase B: AddAdminScopeHealthView + WtlV0Entities (ssf.workers).
        var ssfPhaseBCreated = app.Environment.IsDevelopment()
            ? false
            : await ApplyStartupMigrationsIfAllowedAsync(app, ssfContext, "ShramSafalDbContext (Phase B)");
        // Analytics Phase 2: DwcV2Matviews — references ssf.workers ✓.
        var analyticsPhase2Created = app.Environment.IsDevelopment()
            ? false
            : await ApplyStartupMigrationsIfAllowedAsync(app, analyticsContext, "AnalyticsDbContext (Phase 2)");
        var analyticsSchemaCreated = analyticsPhase1Created || analyticsPhase2Created;
        var ssfSchemaCreated = ssfPhaseACreated || ssfPhaseBCreated;

        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane IDENT, S2) - the government village list. The migration AddLgdPlaceList
        // loads it; this checks it on every boot (and loads it once where the tables were made without the migration). A list whose counts do
        // not match THROWS here, outside any non-fatal catch: the boot must not swallow it (doctrine F3).
        logger.LogInformation("{PlaceList}", await User.Infrastructure.Places.LgdPlaceListLoader.EnsureLoadedAsync(userContext, CancellationToken.None));

        var seedBlankTestUser = app.Environment.IsDevelopment() || string.Equals(
            Environment.GetEnvironmentVariable("SEED_BLANK_TEST_USER"),
            "true",
            StringComparison.OrdinalIgnoreCase);
        if (seedBlankTestUser)
        {
            var blankSeeder = services.GetRequiredService<AgriSync.Bootstrapper.Infrastructure.BlankTestUserSeeder>();
            await blankSeeder.SeedAsync();
        }

        // W0-B admin auth pivot bridge — ensure every userId in Admins[] config
        // has a Platform+Owner membership row, so the EntitlementResolver can
        // recognise them after JwtTokenIssuer stops stamping shramsafal:admin.
        // Runs on every boot (idempotent). Safe no-op when Admins[] is empty.
        try
        {
            var bridge = services.GetRequiredService<AgriSync.Bootstrapper.Infrastructure.PlatformAdminBridgeSeeder>();
            await bridge.EnsureAsync();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "PlatformAdminBridgeSeeder failed — admin login may require manual intervention.");
        }

        // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT1c, Task 2) - hand the server's matcher the PUBLISHED input
        // library, so it matches against the library the phones download. Any failure leaves the embedded seed in use; the
        // host never fails to start over it. Runs after migrations (the tables exist) and before anything reads the matcher.
        try
        {
            logger.LogInformation("{InputLibrary}", await ShramSafal.Infrastructure.Persistence.InputLibrary.InputLibraryPublishedCopyLoader.TryPlaceAsync(ssfContext, CancellationToken.None));
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Input library: the published copy was not placed; the embedded seed stays in use.");
        }

        // CEI §4.5 Phase 3 — default Grapes test protocols (idempotent).
        var seedTestProtocolsV1 = string.Equals(
            Environment.GetEnvironmentVariable("SEED_TEST_PROTOCOLS_V1"),
            "true",
            StringComparison.OrdinalIgnoreCase);
        if (seedTestProtocolsV1)
        {
            var protocolSeeder = services.GetRequiredService<ShramSafal.Infrastructure.Persistence.Seeding.TestProtocolSeed>();
            var added = await protocolSeeder.SeedAsync(DateTime.UtcNow);
            Log.Information("Test-protocol seeding completed. New rows added: {Added}", added);
        }

        var clearPurveshDemo = string.Equals(
            Environment.GetEnvironmentVariable("CLEAR_PURVESH_DEMO"),
            "true",
            StringComparison.OrdinalIgnoreCase);
        var seedPurveshDemo = string.Equals(
            Environment.GetEnvironmentVariable("SEED_PURVESH_DEMO"),
            "true",
            StringComparison.OrdinalIgnoreCase);

        if ((clearPurveshDemo || seedPurveshDemo) && app.Environment.IsProduction())
        {
            // spec: 2026-08-25-prod-cutover-waves — never in Production. The demo farm's
            // deterministic id IS the real production demo farm, so a restart (or a
            // --migrate-only run) with either flag would delete or rebuild it. The seeder
            // itself refuses in Production too (PurveshDemoSeeder.RefuseInProduction); this
            // skips before it is even resolved, and names the flag — never its value.
            var flagNames = string.Join(
                " and ",
                new[] { (clearPurveshDemo, "CLEAR_PURVESH_DEMO"), (seedPurveshDemo, "SEED_PURVESH_DEMO") }
                    .Where(flag => flag.Item1)
                    .Select(flag => flag.Item2));
            logger.LogWarning(
                "{Flags} is set but ignored in Production: the startup demo clear/seed never runs there. "
                + "Use the one-shot `--reseed-purvesh-demo` command (with --dry-run first) instead.",
                flagNames);
        }
        else if (clearPurveshDemo || seedPurveshDemo)
        {
            // Non-fatal startup data-seeding (spec: auth-rework-testuser-otp-first-2026-06-03).
            // A data-seeder failure must NEVER crash the host. Schema migrations above stay
            // FATAL (outside this catch); only DATA seeding is made non-fatal here. This is the
            // safety net that prevents any seed bug (e.g. an RLS WITH CHECK rejection) from
            // crash-looping prod the way SEED_PURVESH_DEMO did in deploy e4d9a72b.
            try
            {
                var purveshSeeder = services.GetRequiredService<AgriSync.Bootstrapper.Infrastructure.PurveshDemoSeeder>();

                if (clearPurveshDemo)
                {
                    var clearResult = await purveshSeeder.ClearPurveshDemoAsync();
                    Log.Information("Purvesh demo clear result: {Result}", clearResult);
                }

                if (seedPurveshDemo)
                {
                    var seedResult = await purveshSeeder.SeedPurveshDemoAsync();
                    Log.Information("Purvesh demo seed result: {Result}", seedResult);
                }
            }
            catch (Exception purveshSeedEx)
            {
                logger.LogError(purveshSeedEx,
                    "Purvesh demo seeding failed; continuing startup (data seeding is non-fatal).");
            }
        }

        Log.Information(
            "Database initialization completed. Environment: {Environment}, UserSchemaChanged: {UserSchemaChanged}, AccountsSchemaChanged: {AccountsSchemaChanged}, SsfSchemaChanged: {SsfSchemaChanged}, AnalyticsSchemaChanged: {AnalyticsSchemaChanged}, clearPurvesh: {ClearPurveshDemo}, seedPurvesh: {SeedPurveshDemo}",
            app.Environment.EnvironmentName,
            userSchemaCreated,
            accountsSchemaCreated,
            ssfSchemaCreated,
            analyticsSchemaCreated,
            clearPurveshDemo,
            seedPurveshDemo);

        // DATA_PRINCIPLE_SPINE 05.5 — DPA gap warning. After migrations
        // applied, query ssf.dpa_registry for IsActive=false rows and
        // surface the pending vendors as a single LogWarning. The PRO
        // path lists three rows by default (AWS, Google_Gemini, Sarvam
        // — all PENDING_LEGAL_UPLOAD per OQ-4 seed). The TRY/CATCH
        // defends against the DpaRecords table not yet existing in
        // ephemeral test contexts that bypass migrations (test harnesses
        // call EnsureCreatedAsync without applying every migration).
        try
        {
            var pendingVendors = await ssfContext.DpaRecords
                .Where(d => !d.IsActive)
                .Select(d => d.VendorName)
                .ToListAsync();
            if (pendingVendors.Count > 0)
            {
                logger.LogWarning(
                    "DPA pending for: {Vendors}. DPDP §8(2) compliance gap.",
                    string.Join(", ", pendingVendors));
            }
        }
        catch (Exception dpaEx)
        {
            logger.LogDebug(
                dpaEx,
                "DPA gap-warning query skipped (dpa_registry table may not yet exist in this environment).");
        }
    }
    catch (Exception ex)
    {
        logger.LogCritical(ex, "Application initialization failed. Shutting down.");
        if (!app.Environment.IsDevelopment())
        {
            throw;
        }

        logger.LogWarning("Continuing despite init failure because environment is Development.");
    }
}

/// <summary>
/// Step 0c — the pre-apply migration census. Prints, per context, the applied
/// and pending migration IDs as JSON on stdout and returns. Applies nothing.
///
/// <para>
/// <b>Founder ruling 2026-09-05:</b> a production migration is no longer approved
/// by a number like "5 migrations". It is approved by five specific identities.
/// This is the step that produces those identities, before any migration
/// authority exists — <c>ALLOW_PRODUCTION_STARTUP_MIGRATIONS</c> is never read
/// here, and no gate is opened.
/// </para>
///
/// <para>
/// <b>Why the application binary rather than a script counting files.</b> EF only
/// enumerates a migration class that carries the <c>[Migration]</c> attribute, so
/// a file on disk is not necessarily a migration. This project already holds
/// three mutually inconsistent numbers — 107 files at <c>7f5de637</c>, 102 at the
/// deployed SHA, 101 applied rows — and an earlier deploy nearly failed on a
/// count that was off by one AFTER production had already changed.
/// <c>GetPendingMigrationsAsync</c> is EF's own answer and is the authoritative
/// one.
/// </para>
///
/// <para>
/// Counts in the output are informational. The ID lists are authoritative.
/// </para>
/// </summary>
static async Task ListMigrationsAndExitAsync(WebApplication app)
{
    using var scope = app.Services.CreateScope();
    var services = scope.ServiceProvider;

    // Same elevation InitializeApplicationDataAsync performs: the tenant
    // interceptor is fail-closed and would otherwise refuse these reads.
    services.GetRequiredService<AgriSync.BuildingBlocks.Persistence.TenantContext>()
        .ElevateToAdminCrossTenant();

    var contexts = new (string Name, string Schema, DbContext Context)[]
    {
        ("UserDbContext", "public",
            services.GetRequiredService<User.Infrastructure.Persistence.UserDbContext>()),
        ("AccountsDbContext", "accounts",
            services.GetRequiredService<Accounts.Infrastructure.Persistence.AccountsDbContext>()),
        ("ShramSafalDbContext", "ssf",
            services.GetRequiredService<ShramSafal.Infrastructure.Persistence.ShramSafalDbContext>()),
        ("AnalyticsDbContext", "analytics",
            services.GetRequiredService<AnalyticsDbContext>())
    };

    var report = new Dictionary<string, object>();

    foreach (var (name, schema, context) in contexts)
    {
        var applied = (await context.Database.GetAppliedMigrationsAsync()).OrderBy(m => m, StringComparer.Ordinal).ToArray();
        var pending = (await context.Database.GetPendingMigrationsAsync()).OrderBy(m => m, StringComparer.Ordinal).ToArray();

        report[name] = new Dictionary<string, object>
        {
            ["schema"] = schema,
            ["applied"] = applied,
            ["pending"] = pending,
            ["appliedCount"] = applied.Length,
            ["pendingCount"] = pending.Length
        };
    }

    // Fenced so a caller can extract the payload even if Serilog interleaves
    // startup lines on the same stream.
    Console.WriteLine("---BEGIN-MIGRATION-CENSUS---");
    Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(
        new Dictionary<string, object>
        {
            ["generatedAtUtc"] = DateTime.UtcNow.ToString("O"),
            ["environment"] = app.Environment.EnvironmentName,
            ["contexts"] = report
        },
        new System.Text.Json.JsonSerializerOptions { WriteIndented = true }));
    Console.WriteLine("---END-MIGRATION-CENSUS---");
}

static async Task<bool> ApplyStartupMigrationsIfAllowedAsync(WebApplication app, DbContext context, string contextName, string? targetMigration = null)
{
    var pending = (await context.Database.GetPendingMigrationsAsync()).ToArray();
    if (pending.Length == 0)
    {
        Log.Information("No pending migrations for {ContextName}.", contextName);
        return false;
    }

    // When a target is supplied, only migrations up to and including the target
    // are in-scope for this phase. Remaining pending migrations are applied by
    // a later phase.
    var inScope = targetMigration is null
        ? pending
        : pending.TakeWhile(m => true).ToArray(); // placeholder — replaced below

    if (targetMigration is not null)
    {
        var targetIndex = Array.IndexOf(pending, targetMigration);
        if (targetIndex < 0)
        {
            // Target already applied (or not pending) — nothing to do in this phase.
            Log.Information(
                "Target migration {Target} for {ContextName} is not pending — Phase already applied or skipped.",
                targetMigration,
                contextName);
            return false;
        }
        inScope = pending.Take(targetIndex + 1).ToArray();
    }

    var allowProductionStartupMigrations =
        !app.Environment.IsProduction() ||
        string.Equals(
            Environment.GetEnvironmentVariable("ALLOW_PRODUCTION_STARTUP_MIGRATIONS"),
            "true",
            StringComparison.OrdinalIgnoreCase);

    if (!allowProductionStartupMigrations)
    {
        throw new InvalidOperationException(
            $"Pending migrations detected for {contextName}. Apply them in a deployment step before starting Production.");
    }

    Log.Information(
        "Applying {MigrationCount} pending migrations for {ContextName} (target: {Target}): {Migrations}",
        inScope.Length,
        contextName,
        targetMigration ?? "<latest>",
        inScope);

    if (targetMigration is null)
    {
        await context.Database.MigrateAsync();
    }
    else
    {
        var migrator = context.Database.GetService<IMigrator>();
        await migrator.MigrateAsync(targetMigration);
    }

    return true;
}

static async Task<bool> EnsureContextTablesCreatedAsync(DbContext context, string schema, string tableName)
{
    var databaseCreator = context.GetService<IRelationalDatabaseCreator>();

    if (!await databaseCreator.ExistsAsync())
    {
        await databaseCreator.CreateAsync();
    }

    var tableExists = await context.Database
        .SqlQueryRaw<bool>(
            "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = {0} AND table_name = {1}) AS \"Value\"",
            schema,
            tableName)
        .FirstAsync();

    if (tableExists)
    {
        return false;
    }

    await databaseCreator.CreateTablesAsync();
    return true;
}
