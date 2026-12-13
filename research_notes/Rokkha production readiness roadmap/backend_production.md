# Backend production hardening for Rokkha (FastAPI + MongoDB Atlas, small budget)

Research date: 2026-11-17. Prices move often in 2026 (Fly.io raised RAM prices on 1 Oct 2026, Hetzner raised prices in April and June 2026, AWS closed App Runner to new customers). Check each provider's pricing page before buying.

Note on sourcing: about 25 searches and fetches. Primary sources fetched: Render pricing.md, Fly.io pricing-update, MongoDB Free-cluster limits, GitHub Actions schedule docs, Cloudflare rate-limiting and Turnstile plan tables, Cloudflare Cache Rules, the FastAPI server-workers page, Sentry's FastAPI integration page and the OWASP API Top 10 2023. Other figures come from search snippets of vendor or third-party pages and are marked where they disagree.

## Hosting: no cold starts, ~500 MB RAM, close to Bangladesh

### Takeaway
Render's $7 Starter (512 MB) is too tight: memory already peaks at 426 MB, so one more worker or a model reload would cause an out-of-memory crash. Render Standard ($25, 2 GB) is the simple fix that needs no migration. If the team will move hosts, the cheapest always-on options with a Singapore region are Koyeb Eco (about $1.61 for 512 MB, or more for 1 GB), Fly.io (about $6–9 for 1 GB) and a Hetzner or DigitalOcean VPS running Docker. Do not use AWS App Runner: it is closed to new customers.

### Cited Findings
- **Render (official):** Free costs $0 for 512 MB. Starter costs $7/mo for 512 MB and 0.5 CPU. Standard costs $25/mo for 2 GB and 1 CPU. The next tier is $85 for 4 GB. The Hobby workspace is $0 plus compute and includes 5 GB of bandwidth; Pro is $25/mo plus compute and includes 25 GB. Extra bandwidth is $0.15/GB. Cron jobs bill per minute, from $0.00016/min for 512 MB. Hobby gets single-service previews only; Pro and above get full-stack preview environments. — [Render pricing.md](https://render.com/pricing.md)
- A third-party review describes a Render "plan change on 1 August [2026]" and a "20x bandwidth cut". The official pricing.md I fetched does not mention it, so this is unverified. — [jwatte.com review](https://jwatte.com/blog/render-com-platform-review.md); [Render compute plans update](https://render.com/docs/compute-plans-update.md) (not fetched)
- **Fly.io (from 1 Oct 2026):** shared-cpu-1x with 256 MB costs $2.19/mo, shared-cpu-2x with 512 MB costs $4.39/mo and shared-cpu-4x with 1 GB costs $8.78/mo. Extra RAM is $6/GB/mo. Stopped machines cost $0.15/GB of rootfs. Singapore is listed as a region, but the page gives no regional multiplier. — [Fly.io pricing update](https://fly.io/pricing-update/); [Fly.io pricing docs](https://fly.io/docs/about/pricing/)
- **Railway:** Hobby costs $5/mo and includes $5 of usage. RAM is $10/GB/mo ($0.000231/GB/min). I found no Singapore-specific rate. — [Railway docs, plans](https://docs.railway.com/pricing/plans); [Railway pricing](https://railway.com/pricing)
- **Koyeb:** Eco instances are available in Singapore. eNano (0.1 vCPU, 512 MB) costs about $1.61/mo, billed per second, according to Koyeb's Singapore launch post. One third-party page lists Eco Nano as 256 MB, which conflicts. — [Koyeb Singapore GA (dev.to/koyeb)](https://dev.to/koyeb/singapore-ga-deploy-apps-ai-workloads-and-databases-in-seconds-2e95); [Koyeb pricing](https://koyeb.com/pricing)
- **DigitalOcean App Platform:** A 512 MB / 1 vCPU container (basic-xxs) is $5/mo according to an older community table. I could not confirm current figures on the official page. SGP is a listed App Platform region in older announcements. — [DO community](https://digitalocean.com/community/questions/app-platform-instance_size_slug-options); [DO App Platform pricing docs](https://docs.digitalocean.com/products/app-platform/details/pricing)
- **Google Cloud Run with min instances:** Idle minimum instances are billed at a reduced CPU rate plus full memory under request-based billing. The search summary's estimate, using us-central1 rates, is about $9.72/mo for 1 vCPU and 512 MiB always on. I could not confirm asia-southeast1 rates. — [Cloud Run pricing](https://cloud.google.com/run/pricing); [Cloud Run billing settings](https://docs.cloud.google.com/run/docs/configuring/cpu-allocation)
- **AWS App Runner:** Closed to new customers from 30 April 2026. AWS points users to ECS Express Mode instead. — [AWS App Runner availability change](https://docs.aws.amazon.com/ja_jp/apprunner/latest/dg/apprunner-availability-change.html)
- **Hetzner:** Prices rose on 1 April 2026 and again on 15 June 2026, including Singapore. CAX11 in the EU went from €4.49 to €5.99. CX22 was replaced by CX23 (2 vCPU, 4 GB, about €5.49 in the EU). Singapore is reported as 40–67% dearer than the EU. Sources conflict on whether Cost-Optimized CX and CAX plans could be ordered in September and October 2026. — [Hetzner price adjustment](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/); [bitdoze](https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/); [agentdeals](https://agentdeals.dev/hetzner-pricing-2026)

### Inferences
- Ranking for Rokkha:
  1. **Render Standard, $25/mo.** Zero migration effort and 4x the memory headroom. Exactly at the stated budget ceiling.
  2. **Fly.io with 1 GB in Singapore, about $9/mo.** Needs a Dockerfile and `fly.toml` with `auto_stop_machines = false` and `min_machines_running = 1`.
  3. **Koyeb Eco in Singapore.** Cheapest, but 0.1 vCPU is likely too slow for Shapely and XGBoost inference. A larger Eco size would be needed. I did not fetch the larger-size prices.
  4. **Hetzner VPS with Docker and Caddy behind Cloudflare.** The most RAM per dollar, but the team owns OS patching, TLS, deploys and restarts.
- Singapore is the closest common PaaS region to Dhaka. Most PaaS free tiers default to US or EU regions, which adds latency. I found no measured Dhaka-to-region latency figures; see Gaps.
- An always-on paid instance removes the need for "keep-alive" pingers, which are a workaround for the free-tier sleep.

### Gaps
- No measured Dhaka-to-Singapore or Dhaka-to-Mumbai RTT data was found. Typical figures are often quoted as roughly 40–70 ms to Singapore, but that is unverified.
- No official region multiplier for Fly.io sin or bom.
- No official current Singapore prices for Hetzner, DigitalOcean App Platform or Cloud Run asia-southeast1.
- Whether Render offers Singapore was not confirmed from the fetched page. Render's docs list a Singapore region, but I did not fetch that page.

## Running FastAPI in production (workers, memory, health, shutdown, logging)

### Takeaway
Use a single Uvicorn process, or at most 2 workers, on small instances. Each worker is a separate process that loads its own copy of the XGBoost and Shapely data, so memory multiplies. Add structured JSON logs with a request-ID middleware, a cheap `/healthz` liveness check and a `/readyz` check that pings Mongo, and enable proxy headers so Uvicorn trusts Cloudflare and Render.

### Cited Findings
- FastAPI documents `fastapi run --workers 4` and `uvicorn main:app --workers 4`. It lists memory as a deployment concept you must manage yourself. In containers or Kubernetes it recommends one Uvicorn process per container and letting the platform handle replication and restarts. The page does not mention Gunicorn. — [FastAPI: Server Workers](https://fastapi.tiangolo.com/deployment/server-workers/)

### Inferences
- With 426 MB peak in one process, 2 workers would need about 850 MB or more. On 512 MB, stay at 1 worker. On 2 GB (Render Standard), 2–3 workers fit.
- Load models once in the lifespan handler, not per request.
- Gunicorn with `UvicornWorker` is no longer needed because Uvicorn's `--workers` has its own process manager. Gunicorn's `--preload` can share some read-only pages copy-on-write, but Python reference counting erodes that sharing. This is unverified in this research.
- Run with `--proxy-headers --forwarded-allow-ips='*'`, or Render's proxy IPs, so client IPs and schemes are correct. Keep reading `CF-Connecting-IP` for rate limits only if the origin accepts traffic from Cloudflare alone. Otherwise the header can be spoofed by calling the onrender.com URL directly. Lock this down with Cloudflare Authenticated Origin Pulls, or by checking Cloudflare IP ranges.
- Graceful shutdown: Uvicorn handles SIGTERM, and `--timeout-graceful-shutdown 20` lets in-flight requests finish. Close the Mongo client in the lifespan shutdown.
- Logging: `structlog` or `python-json-logger`, plus `asgi-correlation-id` middleware to add `X-Request-ID` and propagate it into logs and Sentry.

### Gaps
- I did not fetch the Uvicorn settings docs for the exact graceful-shutdown and proxy-header flag semantics, or the Render health-check docs.

## Observability: errors, uptime, metrics, cron dead-man switch

### Takeaway
A free stack covers this: Sentry Developer (5k errors/mo, 1 user), Better Stack or UptimeRobot for uptime, healthchecks.io for the daily data job, and optionally Grafana Cloud Free for logs and metrics through OpenTelemetry.

### Cited Findings
- **Sentry setup:** `pip install sentry-sdk`. The FastAPI integration turns on automatically when fastapi is installed. It captures unhandled exceptions and 5xx responses; `failed_request_status_codes` defaults to all 5xx codes. It scrubs Authorization headers. The example uses `traces_sample_rate=1.0`, and Sentry advises lowering it in production. — [Sentry FastAPI docs](https://docs.sentry.io/platforms/python/integrations/fastapi/)
- **Sentry pricing:** The Developer plan is free with 5,000 errors/mo and 1 user. Team costs $26/mo (annual) with 50k errors. — [Sentry pricing](https://sentry.io/pricing/); [last9 breakdown](https://last9.io/blog/sentry-pricing/)
- **Grafana Cloud Free:** 10k active metric series and 50 GB of logs per month, plus 50 GB each of traces and profiles, all with 14-day retention. No card needed. Up to 3 users. — [Grafana Cloud pricing](https://grafana.com/products/cloud/pricing/); [last9](https://last9.io/blog/grafana-cloud-pricing/)
- **healthchecks.io:** The free Hobbyist plan has 20 checks. Supporter is $5/mo with the same limits; the 100-check plan is $20/mo. — [Better Stack vs Healthchecks.io](https://betterstack.com/community/comparisons/better-stack-vs-healthchecks-io/); [freetier.co](https://freetier.co/compare/better-stack-vs-healthchecksio)
- **UptimeRobot free:** 50 monitors at 5-minute intervals. Whether commercial use is allowed is disputed between sources. **Better Stack free:** 10 monitors or heartbeats, 3-minute checks. — [productcompass](https://www.productcompass.pm/p/free-uptime-monitoring); [host-tracker](https://www.host-tracker.com/blog/uptimerobot-alternative)
- **Atlas Free alerts and metrics:** Only Connections, Logical Size, Network and Opscounter are available. No Performance Advisor, no Real-Time Performance Panel and no log download. — [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)

### Inferences
- Wire the daily GitHub Actions job to ping `https://hc-ping.com/<uuid>/start` at the beginning, `<uuid>` on success and `<uuid>/fail` on failure. Set a schedule grace period of a few hours, because GitHub cron runs late. This catches both failures and runs GitHub silently dropped.
- Enable Sentry on the frontend (Next.js) as well, but watch the 5k-errors-per-month cap. Use `before_send` to drop expected 4xx errors.
- Add Sentry Crons or healthchecks.io for the job, and a Better Stack monitor on `/readyz`. If Render stays on Free, a monitor also wakes the app; that is a side effect, not a fix.

### Gaps
- I did not verify the exact Sentry Developer plan limits for spans/traces or Sentry Crons monitor counts.

## Rate limiting and abuse protection

### Takeaway
Cloudflare Free gives only one rate-limit rule (per IP, 10-second window, path match). Use it on `/auth/*` or SOS, and do the rest in-app with slowapi or limits backed by Upstash Redis (free: 500k commands/mo). Add Cloudflare Turnstile (free, unlimited) to registration, login after failures, password reset and SOS.

### Cited Findings
- **Cloudflare rate-limiting rules on Free:** 1 rule. Counting is by IP only, the period is 10 seconds and the mitigation timeout is 10 seconds. Expressions can match only Path and Verified Bot. No custom counting expression. — [Cloudflare rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/)
- **Turnstile Free:** Up to 20 widgets, 10 hostnames per widget, unlimited challenges, $0. — [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/)
- **Upstash Redis free:** 256 MB, 500k commands/mo and 10 GB bandwidth. Pay-as-you-go is $0.20 per 100k commands. Older sources say 10k commands per day, which appears outdated. — [Upstash billing](https://upstash.com/docs/redis/overall/billing); [activepieces summary](https://www.activepieces.com/blog/upstash-pricing-2026-redis-vector-and-qstash-costs.md)
- OWASP API4:2023 (Unrestricted Resource Consumption) and API6:2023 (Unrestricted Access to Sensitive Business Flows) are the categories this addresses. — [OWASP API Top 10 2023](https://api-security.owasp.org/editions/2023/en/0x11-t10)

### Inferences
- **Suggested in-app limits:**
  - Global default: about 120 requests/min per IP.
  - Auth: about 10/min per IP plus a per-account lockout (already in place).
  - Registration: about 5/hour per IP plus Turnstile.
  - Heavy geospatial or ML endpoints: tighter limits.
- With a single instance, slowapi's in-memory storage works without Redis. Redis only matters once there are multiple workers or instances, because in-memory counters are per process.
- **Turnstile on SOS:** an emergency flow must not be blocked by a failed challenge. Consider soft-fail: accept the request, but flag or deprioritise it when the Turnstile token is missing or invalid.
- Turnstile tokens must be verified server-side through `https://challenges.cloudflare.com/turnstile/v0/siteverify`. This comes from general knowledge; the plans page did not cover it.

### Gaps
- I did not confirm whether Cloudflare Free WAF custom rules (count and fields) could block direct-to-origin bypass, or the current slowapi maintenance status.

## Auth hardening: cookies vs localStorage, CSRF, reset/verification email, ASVS/API Top 10, passkeys

### Takeaway
An httpOnly cookie only works reliably if the API lives on the same site as the frontend. Safari blocks third-party cookies outright, and `SameSite=None` does not get around that. So either put the API at `api.<yourdomain>` with the frontend on `<yourdomain>` (both on Cloudflare), or keep bearer tokens but shorten their life and reduce XSS risk with a CSP. Add password reset and email verification through Brevo (300/day free) or Resend (3k/mo, 100/day).

### Cited Findings
- Safari's ITP blocks all third-party cookies by default, with no exceptions other than the Storage Access API. — [WebKit: Full Third-Party Cookie Blocking](https://webkit.org/?p=10218)
- `SameSite=None; Secure` is not an ITP workaround. Safari 26.2+ supports partitioned cookies (CHIPS). — [cookie-script guide](https://cookie-script.com/guides/safari-ios-cross-domain-consent-cookie-debugging/amp)
- MDN on third-party cookies. — [MDN third-party cookies](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/third-party_cookies)
- **Email free tiers:**
  - Resend: 3,000/mo with a 100/day cap.
  - Brevo: 300/day.
  - Postmark: 100/mo.
  - Amazon SES: about $0.10 per 1k. Sources conflict on whether new accounts still get a free tier after July 2026.
  
  [makerkit](https://makerkit.dev/blog/saas/best-transactional-email-provider-saas); [agentdeals](https://agentdeals.dev/email-comparison-2026)
- The OWASP API Top 10 2023 categories most relevant here:
  - API1 BOLA, for user-owned reports and SOS records.
  - API2 Broken Authentication.
  - API3 property-level authorization, to prevent mass assignment through Pydantic models.
  - API4 resource consumption.
  - API5 function-level authorization, for admin routes.
  - API6 business flows (SOS, registration).
  - API8 misconfiguration.
  - API9 inventory: exposed `/docs`, old versions and debug routes.
  
  [OWASP API Top 10 2023](https://api-security.owasp.org/editions/2023/en/0x11-t10)

### Inferences
- **Option A, recommended if the team owns a domain.**
  - Serve the frontend at `rokkha.xyz` and the API at `api.rokkha.xyz`. Vercel custom domain is free, and a Render custom domain plus a Cloudflare proxied CNAME is free.
  - Set the session cookie with `HttpOnly; Secure; SameSite=Lax; Domain=api...`, or a host-only cookie.
  - Requests are same-site, so the cookie is sent.
  - CSRF: SameSite=Lax blocks cross-site POSTs. Also check the `Origin` header against an allowlist, or use a double-submit token.
  - CORS: `allow_credentials=True` with an explicit origin list, never `*`.
- **Option B, staying on `*.vercel.app` and `*.onrender.com`.** These are on the Public Suffix List, so they are different sites and cookies would be third-party and blocked in Safari. Keep bearer tokens, but:
  - Set a strict CSP on the frontend.
  - Use short token TTLs, for example 24h, with sliding renewal.
  - Revoke tokens on password change.
  - Never render untrusted HTML.
  
  The PSL status of vercel.app and onrender.com is from general knowledge and was not verified here.
- **Password reset:** a single-use random token stored hashed, with a 30–60 minute TTL index. The response is the same whether or not the email exists. Revoke all sessions after a reset. Rate-limit by IP and by email.
- **Email verification:** a hashed token with a 24h TTL. Limit what unverified accounts can do, but not SOS.
- **Passkeys (WebAuthn):** `py_webauthn` exists. Treat it as a nice-to-have after reset and verification are in place.
- **ASVS:** I did not fetch ASVS 5.0. The relevant chapters are authentication, session management and access control.

### Gaps
- OWASP ASVS 5.0 chapter specifics, and NIST 800-63B password rules (for example, check passwords against breached lists such as HIBP k-anonymity), were not fetched.

## CI/CD

### Takeaway
A single GitHub Actions workflow is free on public repos and gets 2,000 min/mo on private Free plans; that allowance comes from general knowledge and is unverified here. It should run ruff, mypy (optional), pytest against a `mongo:8` service container, and pip-audit. Turn on Dependabot. Make Render auto-deploy wait for CI to pass ("After CI checks pass").

### Cited Findings
- The Atlas Free tier runs MongoDB 8.0, so CI should test against `mongo:8.0` to match. — [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)
- Render Pro and above include full-stack preview environments; Hobby gets single-service previews only. — [Render pricing.md](https://render.com/pricing.md)

### Inferences
- Skeleton: `services: mongo: image: mongo:8.0, ports: [27017:27017]`, then `uv sync` or `pip install -r`, then `ruff check`, `ruff format --check`, `pytest -q -n auto` (pytest-xdist), then `pip-audit -r requirements.txt`.
- Branch protection on `main` should require this check.
- Staging: a second Render service on the free plan, pointing at a separate Atlas Free project (one Free cluster per project), auto-deploying from a `staging` branch. Cost: $0.
- Docs URLs to cite, not fetched in this session: [GitHub service containers](https://docs.github.com/en/actions/use-cases-and-examples/using-containerized-services/about-service-containers), [pip-audit](https://github.com/pypa/pip-audit), [Dependabot](https://docs.github.com/en/code-security/dependabot), [Render deploy on CI checks](https://render.com/docs/deploys).

### Gaps
- I did not fetch Render's "auto-deploy after CI checks pass" docs or the current GitHub Actions minute allowances.

## MongoDB Atlas: backups, limits, indexes, pooling, TTL

### Takeaway
The Free tier is capped at 0.5 GB of storage, 100 ops/sec, 500 connections and 10 GB in and out per rolling 7 days. Atlas docs disagree on whether Free-tier snapshots exist. Regardless, run your own daily `mongodump --gzip --archive` to Cloudflare R2 from a scheduled job, and test a restore every month.

### Cited Findings
- **Free cluster limits:**
  - 0.5 GB of storage, including indexes.
  - 100 operations per second; above that, throttling plus a 1-second cooldown.
  - 500 connections maximum.
  - 10 GB in and 10 GB out per rolling 7 days.
  - 32 MB in-memory sort limit, and no `allowDiskUse`.
  - 100 databases and 500 collections.
  - Paused after 30 days with zero connections.
  - No Performance Advisor.
  - mongodump and mongorestore cannot target `admin`, and `--oplog` is unsupported.
  
  [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)
- **Backups, where the docs conflict:** the limits page says "You can enable backups on Free clusters… Atlas takes a daily snapshot and retains up to four snapshots." The backup page says "Atlas backups are not available for Free clusters… use mongodump." — [limits page](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/); [Back Up Your Cluster](https://mongodb.com/docs/atlas/backup-cluster)
- **Flex:** backups are always on, with daily snapshots that can be restored to Flex or M10+. A secondary source says there are no on-demand snapshots and no point-in-time restore. M2 and M5 were migrated to Flex. — [Atlas backup docs](https://www.mongodb.com/docs/atlas/backup-restore-cluster.md); [Manning, MongoDB in Action ch. 21](https://www.manning.com/preview/mongodb-in-action-third-edition/chapter-21)

### Inferences
- **Backup job:** a GitHub Action, or a Render cron at about $0.00016/min, that runs `mongodump --uri "$ATLAS_URI" --gzip --archive=rokkha-$(date +%F).gz`, then uploads with `rclone` or `aws s3 cp --endpoint-url` to R2, then pings healthchecks.io. R2 free storage is about 10 GB according to general knowledge, unverified here. Set a lifecycle rule to keep 30 daily and 12 monthly copies. Encrypt with `age` before upload.
- **Restore drill:** monthly, `mongorestore --nsFrom/--nsTo` into a scratch Atlas project, then run smoke tests.
- **Indexes:** `explain()` every query used by the 53 endpoints; Performance Advisor is unavailable on Free. Create indexes from code at startup using `create_indexes`, which is idempotent. Keep `2dsphere` indexes for geo queries. Watch index size against the 0.5 GB cap.
- **TTL indexes:** sessions (already in place), reset and verification tokens, raw logs and old forecast snapshots. This keeps the database under 0.5 GB.
- **Pooling:** one `AsyncMongoClient` per process created in the lifespan handler, with `maxPoolSize` around 20–50 per worker. That stays well within 500 connections, and PyMongo pools by default.
- **Upgrade trigger:** consider Flex or M10 when storage passes about 400 MB or you hit the ops/sec throttling. I did not fetch current Flex and M10 prices.

### Gaps
- I could not resolve the Free-tier backup contradiction; check the Atlas UI. No current Flex or M10 prices were fetched.

## Scheduling: replacing the delayed GitHub cron

### Takeaway
GitHub officially warns that schedules are delayed under load, especially at the top of the hour, and that some runs may be dropped. Either move the cron off minute 0, trigger the same workflow from an external scheduler via `workflow_dispatch`, or use a Render Cron Job (cents per month) or Upstash QStash (free tier).

### Cited Findings
- GitHub docs: "The schedule event can be delayed during periods of high loads… High load times include the start of every hour. If the load is sufficiently high enough, some queued jobs may be dropped." The shortest interval is 5 minutes. Schedules are disabled after 60 days without activity in public repos. — [GitHub: Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- Anecdotal reports describe delays of 8–14 hours for low-activity repos. — [GitHub community discussion](https://github.com/orgs/community/discussions/185355); [runhooks](https://runhooks.app/blog/github-actions-scheduled-workflows-unreliable/)
- **Render Cron Jobs:** billed per minute; the smallest size is $0.00016/min. — [Render pricing.md](https://render.com/pricing.md)
- **QStash free:** about 1,000 messages/day; pay-as-you-go is $1 per 100k. — [QStash pricing](https://upstash.com/qstash/pricing)

### Inferences
- **Lowest-effort fix:** keep the GitHub workflow, add `workflow_dispatch`, and have cron-job.org (free) or QStash POST to `https://api.github.com/repos/<o>/<r>/actions/workflows/<file>/dispatches` with a fine-grained PAT that has `actions:write`. Keep the GitHub cron at a minute like `:23` as a backup, and make the job idempotent per date.
- **Render cron:** a 10-minute run costs well under $0.10/month, but it shares the 512 MB constraint, and pushing commits back to the repo needs a deploy key.
- Pair whichever option you choose with a healthchecks.io dead-man switch.

### Gaps
- I did not verify cron-job.org's current terms or Google Cloud Scheduler's free allowance (3 jobs free, from general knowledge).

## API design: versioning, OpenAPI, caching, pagination

### Takeaway
Forecast and map responses are the same for every user and change daily, which makes them ideal for HTTP caching. Send `Cache-Control: public, max-age=300, s-maxage=3600` and an `ETag`, then add a Cloudflare Cache Rule (10 allowed on Free) to cache those JSON paths at the edge. That cuts origin load and cold-start pain.

### Cited Findings
- Cloudflare Cache Rules are available on Free (10 rules). They can change cache eligibility and TTL. — [Cloudflare Cache Rules](https://developers.cloudflare.com/cache/how-to/cache-rules/)
- OWASP API9:2023 (improper inventory management) warns about deprecated versions and exposed debug endpoints. — [OWASP API Top 10 2023](https://api-security.owasp.org/editions/2023/en/0x11-t10)

### Inferences
- **Caching:** Cloudflare does not cache JSON by default; it caches by file extension (general knowledge, not confirmed in the fetched page). A Cache Rule matching `/forecast*` or `/risk*` with "Eligible for cache" plus "Respect origin TTL" is needed. Never cache authenticated paths: bypass on an `Authorization` header or session cookie. After the daily data update, purge the cache through the API (`purge_cache` by prefix or everything).
- **ETag:** a hash of the forecast version and date. Return 304 on `If-None-Match`. Starlette has no built-in ETag for JSON, so add a small middleware.
- **Versioning:** mount the routers under `/v1`, keeping the unversioned aliases for the existing frontend for now. Set the OpenAPI `version`.
- **Docs exposure:** in production, either disable `/docs` and `/redoc` or put them behind auth. Keep `openapi.json` available for frontend type generation, for example `openapi-typescript`.
- **Pagination:** cursor-based (`?after=<_id>&limit=50`, maximum 100) on list endpoints such as reports, SOS history and admin lists. Enforce a maximum `limit`, which also covers API4.
- **Security headers:** recently added (commit f828d2a). Also confirm HSTS through Cloudflare.

### Gaps
- Cloudflare's default cacheable extension list and Cache Rules behaviour for JSON were not confirmed from the fetched page.

---

## Prioritized checklist, with costs (synthesis for the report writer)

**P0, do first (about $0–25/mo):**
1. Move off Render Free. Upgrade to Render Standard 2 GB ($25), or Fly.io sin with 1 GB (about $9).
2. Add Sentry (free) and a Better Stack or UptimeRobot monitor on `/readyz` (free).
3. Add a healthchecks.io dead-man switch on the daily job (free).
4. Run a daily mongodump to R2 and do a restore drill (about $0).
5. Add GitHub Actions CI (pytest with a mongo:8 service, ruff, pip-audit) plus Dependabot, and gate Render deploys on CI (free).

**P1:**

6. Global in-app rate limiting with slowapi, using the single Cloudflare rule for `/auth/*`.
7. Turnstile on registration and reset, with soft-fail on SOS.
8. Lock the origin to Cloudflare so `CF-Connecting-IP` cannot be spoofed.
9. Password reset and email verification through Brevo or Resend (free).
10. Trigger the daily job externally, via cron-job.org or QStash, to the workflow's dispatch endpoint.

**P2:**

11. A custom domain with the API at `api.` and the frontend at the apex, moving to httpOnly SameSite=Lax cookies with CSRF Origin checks.
12. Cloudflare edge caching plus ETag for forecasts.
13. `/v1` versioning, pagination caps, and production `/docs` locked down.
14. A staging environment: a Render free service plus a separate Atlas Free project.
15. JSON logs with request IDs, and optionally Grafana Cloud Free.
16. Passkeys.
