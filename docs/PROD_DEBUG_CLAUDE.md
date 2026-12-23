# Production Debugging with Claude — Incident Digest

A minimalist, low-cost way to hand Claude concise context about a production
bug or bad deploy, without standing up new observability infrastructure and
without giving Claude any production credentials.

> **TL;DR** — When something breaks in prod, run
> `_bin/prod-debug/collect-incident.sh` on your machine. It writes a small,
> **redacted** Markdown digest to `.prod-debug/incident-<timestamp>.md`. Point
> Claude at that file: _"Read `.prod-debug/incident-…md` and tell me the likely
> root cause."_ That's the whole loop.

---

## Why this design

We already emit three streams of signal in production; the problem was never a
lack of data, it was that pulling **concise, correlated** context together at
2am is tedious:

| Signal | Where it already lives | Cost |
|--------|------------------------|------|
| App logs (`printLogs` → `console.info` / `console.error`) | Container stdout/stderr → **Google Cloud Logging** (GKE ships it automatically) | Free tier: 50 GiB ingest/mo, ~30-day retention |
| Kubernetes/pod state (restarts, OOMKills, crashloops, rollout events) | Live GKE API via `kubectl` | Free |
| Traces + `error.message`/`error.stack` span attributes | Honeycomb (via `HoneycombSDK` per service) | Free tier |

So the cheapest possible solution is **not** a new pipeline — it's a small,
read-only script that queries what's already there, distills it, redacts it,
and drops a single file you can hand to Claude.

### What it deliberately does NOT do
- No always-on log collector, sidecar, or agent (the commented-out
  `k8s/prod/open-telemetry-collector.yaml` stays commented out — we don't need it).
- No new cloud resources, buckets, dashboards, or paid tiers.
- No webhook, no server, no secrets stored anywhere new.
- No production credentials handed to Claude or to this repo's CI.

The result: **zero added infrastructure cost, zero added runtime overhead on
the cluster** (read-only queries, run on demand by a human), and a tight
security boundary.

### The cluster is not the whole system — use `--cloud-run`

Two Cloud Run functions run outside it (`therr-messaging-automator`, `therr-ai-automator`), on
Cloud Scheduler, and they touch production data directly. A clean cluster digest does **not**
mean a clean system. If the symptom is missing emails/pushes, missing or stale AI-generated
content, or a data anomaly with no matching cluster error, add `--cloud-run` and see
[CROSS_REPO_INTEGRATION.md](./CROSS_REPO_INTEGRATION.md).

```bash
_bin/prod-debug/collect-incident.sh --cloud-run
```

Because these are **scheduled** — `ai-automator` daily at 8am Central, `messaging-automator` twice a
day, the habits digest at 9am Central — the default 30m window will essentially never contain
one of their invocations. So this section does not go quiet on an empty window: per function
it widens to `THERR_CLOUD_RUN_LOOKBACK` (default `30d`, the Cloud Logging `_Default` bucket
retention), reports the **most recent invocation** with its age, and says which scope it used.
"Last ran 3d ago" answers most _"why didn't the digest send?"_ questions on its own, and the
Cloud Scheduler table above it separates _the function broke_ from _nothing invoked it_.

Two signatures worth memorizing:

- **Habits digest hangs ~127s then `ETIMEDOUT`** — the users-service internal LB or its
  NetworkPolicy `ipBlock` is missing/wrong (`k8s/prod/users-service-*.yaml`). Dropped
  packets, not refused; `ECONNREFUSED` means something else.
- **Feeds go empty platform-wide with no 5xx spike** — suspect a future-dated
  `main.thoughts` row breaking a candidate query (the ai-automator writes them ahead of
  `NOW()` on purpose). This mode failed silently for 8 days in July 2026.
- **Digest ran clean and nobody got a push** — it queues rather than sends, so a green
  invocation only proves rows were written. Check `NOTIFICATION_QUEUE_WORKER_ENABLED` on
  users-service and the row statuses in `main."notificationQueue"`: all `pending` means the
  worker is off, climbing `attempts` means the send is failing, `skipped` means the 5/day
  per-user cap with the reason in `lastError`.

---

## Security model

The trust boundary is the key design choice:

- **The operator runs the script with their own existing `gcloud` / `kubectl`
  credentials.** Those never leave your machine. Claude is never given cluster
  or GCP access.
- **Output is redacted before it touches disk.** Every line written to the
  digest passes through a `redact()` filter that masks JWTs, `Bearer`/`Basic`
  tokens, emails, `password`/`secret`/`token`/`*_key` assignments, database
  connection strings, and Stripe/AWS-style secret prefixes (`sk_live`, `whsec`,
  `AKIA`, …). This is defense-in-depth on top of the server-side body redaction
  already done in `reqLogDecorator.ts`.
- **The digest is git-ignored** (`.prod-debug/`) so an incident dump — which
  may still contain residual user context in error strings — is never
  accidentally committed or pushed.
- Because a human runs it and reviews the file before sharing, there is a
  natural checkpoint: you can skim the ~1-page digest before pointing Claude at
  it.

> If you ever want Claude to pull the digest itself (e.g. from a web session),
> do it by giving Claude the **file**, not credentials — copy the redacted
> `.prod-debug/incident-*.md` into the session. Keep production access on the
> human side of the boundary.

---

## Usage

```bash
# Default: last 30 minutes, pod health + events + deployed SHAs + top errors
_bin/prod-debug/collect-incident.sh

# Widen the window (accepts anything gcloud --freshness / kubectl --since take)
_bin/prod-debug/collect-incident.sh 2h

# Crashloop / pod-not-starting: add live current+previous container tails
_bin/prod-debug/collect-incident.sh 15m --live

# Just after a deploy went out: focus on rollout status + history
_bin/prod-debug/collect-incident.sh 1h --deploy

# Missing emails/pushes or stale AI content: ALSO digest the GCP Cloud Run functions.
# Additive — you still get the cluster sections, so you can correlate the two.
_bin/prod-debug/collect-incident.sh --cloud-run

# Narrow it to one function (repeatable as a comma-separated list)
_bin/prod-debug/collect-incident.sh 6h --cloud-run=messaging-automator
```

`--cloud-functions` and `--gcf` are accepted as aliases of `--cloud-run`.

Then, in a Claude session with this repo:

> "Read `.prod-debug/incident-20260723T101500Z.md` and tell me the likely root
> cause and which service/commit to look at."

Because the digest already lists the **deployed image tag per deployment**
(which equals the git SHA of the running build — see `_bin/cicd/deploy.sh`),
Claude can correlate the errors to a specific commit and jump straight into the
relevant service source in this monorepo.

### What's in the digest
1. **Header** — timestamp, window, kube-context, GCP project, which backends were available.
2. **Pod health** — `kubectl get pods -o wide` (restarts, non-Running states).
3. **Deployed images** — SHA per deployment, ready/desired replicas.
4. **Recent cluster events** — filtered to warnings/errors/crashloops/OOM.
5. **Rollout status** (`--deploy` mode) — per-deployment rollout + history.
6. **Top error/warning log lines** — deduplicated and counted, newest-first,
   hard-capped (`THERR_MAX_LOG_LINES`, default 120). Sourced from Cloud Logging
   when `gcloud` is present (history survives pod restarts — important because
   deployments use `strategy: Recreate` with `replicas: 1`, so the crashed pod's
   logs are gone from `kubectl` after a redeploy), else from live `kubectl logs`.
7. **Live tails** (`--live` mode) — current + `--previous` logs for unhealthy pods.
8. **Cloud Run functions** (`--cloud-run` mode) — Cloud Scheduler job state
   (schedule, last attempt, status code), then per function: last invocation
   timestamp + age, the full log of that one invocation in chronological order,
   and deduped errors for the scope used.

### Requirements
- `gcloud` authenticated to the `therr-app` project **and/or** `kubectl`
  pointed at the prod cluster. The script auto-detects both and degrades
  gracefully if only one is present. `jq` is optional (richer Cloud Logging
  parsing) but not required.
- `--cloud-run` needs `gcloud` specifically (there is no `kubectl` fallback for
  something that doesn't run in the cluster) with read access to Cloud Logging
  and Cloud Scheduler in the project.

### Config (env overrides)
| Env var | Default | Meaning |
|---------|---------|---------|
| `THERR_GCP_PROJECT` | `therr-app` | GCP project for Cloud Logging |
| `THERR_GCP_REGION` | `us-central1` | Region for Cloud Scheduler job lookup |
| `THERR_K8S_NAMESPACE` | `default` | Namespace to inspect |
| `THERR_MAX_LOG_LINES` | `120` | Cap on deduped error lines (keeps digest context-sized) |
| `THERR_PROD_DEBUG_DIR` | `.prod-debug` | Output directory (git-ignored) |
| `THERR_CLOUD_RUN_FUNCTIONS` | `ai-automator messaging-automator` | Functions digested by `--cloud-run` |
| `THERR_CLOUD_RUN_LOOKBACK` | `30d` | How far back to hunt for the last invocation when the window is empty |
| `THERR_CLOUD_RUN_TAIL` | `80` | Log lines kept per invocation |

> The functions are Gen-1 (`google_cloudfunctions_function` in
> `therr-infra-terraform`), which log under `resource.type="cloud_function"`.
> The script's filter also matches `cloud_run_revision`, so it keeps working if
> they are migrated to Gen-2 / Cloud Run without an edit here. Gen-1 tags every
> line of a run with the same `labels.execution_id`, which is what lets the
> digest show one invocation start-to-finish; on Gen-2 that label is absent and
> it falls back to the most recent `THERR_CLOUD_RUN_TAIL` lines.

---

## Cost & performance

- **Infra cost added: $0.** Cloud Logging ingest is already happening and sits
  inside the free tier; `kubectl`/`gcloud read` queries are free. Nothing runs
  continuously.
- **Cluster overhead added: none.** All queries are read-only and on demand.
  `getNodeAutoInstrumentations` already disables the noisy `fs` instrumentation
  (`src/tracing.ts`); this design adds no new per-request work.
- **Human overhead: one command.**

---

## Optional next steps (only if the manual loop isn't enough)

These are intentionally **not** built, to keep things minimalist. Adopt only if
the on-demand script proves insufficient:

- **Post-deploy auto-capture.** Add a step at the end of `_bin/cicd/deploy.sh`
  (main branch only) that runs this collector ~2 minutes after `kubectl set
  image` and uploads the redacted digest as a CircleCI build artifact. Turns
  "point Claude at an output" into "the output is already waiting after every
  deploy." Still zero standing infra.
- **Honeycomb enrichment** is no longer needed as a script mode: query Honeycomb
  directly through the claude.ai Honeycomb connector (`mcp__Honeycomb__*` tools),
  and see § Weekly Honeycomb error review below for the recurring version.

Keep the default path — human-run, read-only, redacted, one file — as the
primary flow.

---

## Weekly Honeycomb error review

A scheduled Claude Code task, **Weekly Honeycomb error triage**, runs every
Wednesday at 08:33 America/New_York. It starts a fresh cloud session, reads the
last 7 days of production errors through the Honeycomb connector (team `rili`,
environment `production`), compares them with the week before, and files
**draft** GitHub issues only for red flags. The task's prompt is the source of
truth for the exact thresholds. In summary:

| Filed (red flag) | Skipped (noise) |
|---|---|
| 5xx with a code-bug message (TypeError, SQL `relation/column does not exist`, library misuse such as FCM `Exactly one of topic, token or condition is required`) | Expected client 4xx: `jwt expired` 401 (only after the loop check below), 400 validation, `invalid-password`, 404, 409 |
| DB pool / connection exhaustion (`remaining connection slots are reserved`, connection timeouts), at any count | One-off ECONNRESET / socket hang up / ECONNREFUSED blips |
| Sustained service-to-service ECONNREFUSED / 502 / 503 (crash loop or bad rollout) | FCM `NotRegistered` (stale tokens), SMS region restrictions |
| New message with ≥5 occurrences, or ≥3× growth to ≥20 | A 4xx, unless it is >5× baseline and starts at a deploy marker |
| Anything on auth, check-ins/pacts, notification queue/push, payments, or that hit ≥3 users | |

**`jwt expired` loop check.** Never skip `jwt expired` on its total alone. Every run,
break it down on `therr-api-gateway` by `http.user_agent`, `request.headers.userid` and
path (`http.target` without the query string). Treat it as a red flag when one user sends
more than 1,000 in the week, or the total is ≥3× the week before. A client retrying with
a dead token looks like this, and it drains the user's battery and data. The Android
widget loop (rili-live/therr-app#3627) sat in this bucket for weeks: three phones sent
355k of one week's 358k. Without that loop the normal volume is about 3k/week. File it
under the fingerprint `therr-api-gateway|401|jwt expired` plus the user agent and path,
so a different loop is not taken for #3627.

How the issues look:

- Title `[Draft] <service>: <symptom>`, labels `needs-triage`, `source:honeycomb`,
  `bug`, body per the `/github-issues` template plus an `## Evidence` section
  (counts vs. last week, Honeycomb query and trace links, trimmed stack).
- De-duplicated by a hidden `<!-- honeycomb-fp: service|status|normalized message -->`
  marker. A known open issue gets a weekly count comment instead of a twin; a
  closed one that recurs is filed as `Regression: …`.
- At most 5 new issues per run. The task never changes code, pushes, or closes issues.

**Logging improvements.** Each run also maintains one standing issue,
`[Honeycomb] Telemetry gaps that slow error triage` (rili-live/therr-app#3394,
labels `source:honeycomb` + `enhancement`). The run reads it first and uses any
items that have landed (e.g. grouping by `http.route` once it exists). It ticks
items it can confirm in the schema, and adds any gap that cost it a query or
forced a guess. Fixing items there is the cheapest way to make the review more
precise: route templating, deploy markers with `service.version`, upstream
error attributes on the gateway, and one `user.id` attribute everywhere.

**Triage:** accept a draft by removing `needs-triage` and the `[Draft]` prefix
(and promote it into `docs/WORK_IN_PROGRESS.md` if it earns a tier); otherwise
close it as not planned. A closed draft's fingerprint stops it being re-filed
unless the error recurs after the close date.

**Prerequisite:** the scheduled task must have the Honeycomb connector attached
(claude.ai → scheduled tasks → Weekly Honeycomb error triage). Without it, a run
files nothing and reports that the connector was unavailable.

**First run (2026-12-09, by hand):** filed rili-live/therr-app#3391 (push sends
with no device token), rili-live/therr-app#3392 (Postgres connection slots
exhausted) and rili-live/therr-app#3393 (ECONNREFUSED bursts to single-replica
maps/reactions pods), and opened rili-live/therr-app#3394.
