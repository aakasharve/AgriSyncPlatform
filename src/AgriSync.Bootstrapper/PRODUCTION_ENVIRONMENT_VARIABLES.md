# Production Environment Variables

Set these on EC2 or the production process manager. Do not store secrets in git.

## Database

```bash
ConnectionStrings__UserDb="Host=<rds-endpoint>;Port=5432;Database=agrisync;Username=agrisync_app;Password=<strong-password>;Ssl Mode=Require"
ConnectionStrings__ShramSafalDb="Host=<rds-endpoint>;Port=5432;Database=agrisync;Username=agrisync_app;Password=<strong-password>;Ssl Mode=Require"
# R17 (release review A1): boot migrations and --issue-pilot-codes go through this login, as the owner role below. It must be a
# different login from agrisync_app, on the same host/port/database, and a member of agrisync_owner (agrisync_admin is).
ConnectionStrings__ShramSafalDb_Migration="Host=<rds-endpoint>;Port=5432;Database=agrisync;Username=agrisync_admin;Password=<master-password>;Ssl Mode=Require"
# Set in appsettings.Production.json; only override it deliberately. Production refuses to migrate without it.
Migrations__OwnerRole="agrisync_owner"
```

Before the first deploy that carries the R17 binary, run `ops/aws/agent-deploy-lane/move-ownership-to-agrisync-owner.sql` once
(see that folder's README, "Who applies them: the migration role"). Without it the boot refuses before applying anything:
the app schemas' objects still belong to `agrisync_app`.

## Auth

```bash
Jwt__SigningKey="<min-64-char-random-string>"
Jwt__AccessTokenMinutes="15"
```

## SMS / OTP (MSG91) — REQUIRED

The API refuses to start in Production without these (`SmsGatewayStartupGuard`).
**Set them on the box BEFORE deploying a build that contains the guard**, or the
new build will crash on boot.

```bash
# UseDevStub=false is already in appsettings.Production.json; shown for clarity.
Msg91__UseDevStub="false"
Msg91__AuthKey="<MSG91 dashboard -> Settings -> API keys>"
# The MSG91-generated template ID (OTP -> Templates), NOT the DLT template ID.
Msg91__TemplateId="<msg91-template-id>"
# Optional, informational: not sent; MSG91 uses the sender bound to the template.
Msg91__SenderId="<SENDER>"
```

- The DLT template text must use the tagged variable (`{#numeric#}`) and state the
  same validity as the server enforces (5 minutes; `OtpPolicy:OtpExpiryMinutes`
  and `Msg91:OtpExpiryMinutes` both default to 5 — change them together).
- Register the template as **Transactional** (Airtel rejects OTP templates as Service Implicit),
  and include the full entity name in the text.
- MSG91 only accepts calls from whitelisted IPs (error 418 otherwise). Whitelist the
  prod server's outbound IP on the auth key before going live.
- A wrong or unapproved template does not fail loudly: MSG91/DLT may accept the
  request and the SMS is dropped. After setting these, prove delivery with a real
  `start-otp` to a test number and confirm `"provider":"msg91"` and an SMS arrives.

## AI Providers

```bash
Gemini__ApiKey="<key>"
Sarvam__ApiSubscriptionKey="<key>"
```

## Storage

```bash
ShramSafal__Storage__Provider="S3"
ShramSafal__Storage__BucketName="shramsafal-uploads-prod"
AWS_REGION="ap-south-1"
```

## CORS

```bash
Cors__AllowedOrigins__0="https://app.shramsafal.in"
Cors__AllowedOrigins__1="https://shramsafal.in"
Cors__AllowedOrigins__2="https://admin.shramsafal.in"
Cors__AllowedOrigins__3="capacitor://localhost"
Cors__AllowedOrigins__4="https://localhost"
```

This is the same list as `appsettings.Production.json`, in the same order. Do NOT add `http://localhost`: the Android app
runs on `https://localhost` (`androidScheme: 'https'` in `capacitor.config.ts`), so a plain-http origin that is allowed to send
credentials is not needed and only widens who may call the API from a browser (security audit F14).
Settings arrays merge BY INDEX: an index you set here replaces the file's entry at that index, and a shorter list leaves the
file's (and the base `appsettings.json`'s) entries at the higher indexes in place. If the box already sets
`Cors__AllowedOrigins__4="http://localhost"` (an older copy of this page told you to), change it to `https://localhost` or
remove it.

## Runtime

```bash
ASPNETCORE_ENVIRONMENT="Production"
ASPNETCORE_URLS="http://localhost:5000"
BUILD_SHA="<git-sha>"
DEPLOYED_AT="<iso-timestamp>"
ALLOW_PRODUCTION_STARTUP_MIGRATIONS="false"
```

**Never set `ALLOW_E2E_SEED` on the Production process.** It is the Playwright test harness switch: it opens the anonymous
`/__e2e/reset`, `/__e2e/seed` and `/__e2e/fail-pushes` endpoints and lifts every rate limit to 100,000. The API **refuses to
start** in Production when it is `true` (`E2eHarnessStartupGuard`). **Check the box's environment for it BEFORE deploying a build
that contains the guard**, or the new build will crash on boot. Unset, or any value other than `true`, is fine.

Optional — how often the Company MIS views are refreshed (whole minutes, 1 to 1440; `appsettings.json` sets 60). The Control
Room calls a number stale when it is older than twice this. Missing or invalid means 60, with one warning in the log.

```bash
CompanyMis__RefreshIntervalMinutes="60"
```

The refresh itself is done by the database owner role through `mis.refresh_views()`, made by the analytics migration
`20261211100000_AddMisViewRefreshFunction`: run the migrations as the owner (`--migrate-only`) before starting a build that
contains it, or `MisRefreshJob` logs that the function is missing and refreshes nothing.

## Seeding

```bash
SEED_PURVESH_DEMO="false"
CLEAR_PURVESH_DEMO="false"
```

## Observability (OTel)

```bash
# Set this ONLY after the OTLP collector ECS service is running and healthy.
# Until then, leave unset — traces stay in-process and nothing is shipped.
# See aws/otel-collector/README.md for the full deploy flow.
#
# gRPC endpoint (preferred): uses HTTP/2, lower overhead
OTEL_EXPORTER_OTLP_ENDPOINT="http://otel-collector.agrisync.internal:4317"

# Optional: per-environment service name for Grafana/Honeycomb filtering
OTel__ServiceName="agrisync-prod"
```

## App release (the phone's "new version available" card)

Served anonymously at `GET /version/app`. Not secrets. Leave `LatestVersion` empty and phones show
nothing. Set it only AFTER the new version is really downloadable (Play listing live and/or the APK on
shramsafal.in/apk), or farmers are sent to a version they cannot get yet.

```bash
AppRelease__LatestVersion="1.0.18"
# Optional: phones below this see a card they cannot dismiss ("may stop working soon"); the app is never blocked.
AppRelease__MinimumVersion=""
# Defaults live in appsettings.json; override only if the places move. The phone opens only
# play.google.com (for com.agrisync.shramsafal) and https://shramsafal.in — anything else is ignored.
AppRelease__PlayStoreUrl="https://play.google.com/store/apps/details?id=com.agrisync.shramsafal"
AppRelease__ApkUrl="https://shramsafal.in/apk"
```

## Company MIS test accounts (spec company-mis-real-numbers-2026-11-15)

User ids of test accounts, left out of every company number (their farms, their entries, their sign-ups and
their voice jobs). Not a secret, but no values in git: `appsettings.json` carries an empty list and the real ids
live only in the server's environment. User ids only, never phone numbers. Read once at start; an entry that is
not a user id (GUID) stops start-up with a message naming the key and position. Answers report how many are
excluded, never which.

```bash
CompanyMis__ExcludedUserIds__0="<user id of a test account>"
CompanyMis__ExcludedUserIds__1="<user id of another test account>"
```

## Notes

- `secrets/local/credentials.json` is a local-development convenience file only. It must not exist on EC2.
- Override `Serilog__WriteTo__1__Args__path` only if the production log file path needs to move off `/var/log/agrisync/api-.log`.
- Production startup no longer auto-applies pending EF migrations unless `ALLOW_PRODUCTION_STARTUP_MIGRATIONS=true` is set intentionally for a controlled maintenance window.
- Preferred production flow: run database migrations as a separate deployment step, then start the API and validate `/health` plus `/health/ready`.
- Since R17 the migrations that `ALLOW_PRODUCTION_STARTUP_MIGRATIONS=true` lets the boot apply run as `Migrations__OwnerRole` through `ConnectionStrings__ShramSafalDb_Migration` (or a context's own `*_Migration` connection), never as `agrisync_app`; see `Infrastructure/StartupMigrations.cs`.

## Reverse proxy for 10-minute recordings (lane OPS-1, F73; the proxy is not in this repository)

A 10-minute recording takes about 1 to 2.5 minutes to parse and is about 3 MB. Default nginx (60 s, 1 MB) cuts it. Set the timeouts for
`/shramsafal/ai/` and the body limit PER LOCATION, so that the voice limit does not also cap the photo routes (receipt and sale-slip
photos go to `/shramsafal/ai/document-sessions` and are not compressed by the app; Kestrel allows 50 MB):

```
location /shramsafal/ai/ {
    client_max_body_size    10m;     # voice: covers a 10-minute clip with headroom
    proxy_read_timeout      300s;    # twice the slowest measured parse
    proxy_send_timeout      300s;
    send_timeout            300s;
    proxy_request_buffering off;     # stream the upload to Kestrel instead of spooling it on the proxy
}
location ~ ^/shramsafal/ai/(document-sessions/|receipt-extract|patti-extract) {
    client_max_body_size    50m;     # photos: the phone posts receipt and sale-slip photos to document-sessions AND to the direct
                                     # receipt-extract / patti-extract routes; the largest phone photo is not measured yet; Kestrel's own ceiling is 50 MB
    proxy_read_timeout      300s;
    proxy_send_timeout      300s;
    send_timeout            300s;
    proxy_request_buffering off;
}
```

(The regex `location` wins over the `/shramsafal/ai/` prefix for the photo routes.) **nginx refuses a `proxy_pass` that has a URI path inside a regex `location`** ("`proxy_pass` cannot have URI part in location given by regular expression"), and the reload fails. If the existing prefix block says `proxy_pass http://upstream/some/path/;`, do not copy it into the regex block: use `proxy_pass http://upstream;` with no path there (the request URI is passed through unchanged). If an AWS load balancer sits in front, its idle timeout must also be at least 300
seconds (default 60). Verify with a real 10-minute recording and with the largest receipt photo before release.
