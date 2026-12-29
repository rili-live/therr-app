# Cloud SQL PostgreSQL 14 → 17 upgrade runbook

Step-by-step commands for upgrading `therr-db-main-prod-14` (project `therr-app`) to PostgreSQL 17 before
**2027-02-01**, when Cloud SQL starts billing extended support for PostgreSQL 14. The why, the rollback
reasoning and the acceptance criteria live in #3522; this file is the checklist you run with a terminal
open. Backlog entry: `docs/WORK_IN_PROGRESS.md` → "Cloud SQL PostgreSQL 14 → 17 upgrade".

Everything here is manual and needs the `therr-app` GCP credentials. Nothing in CI runs it.

| Phase | When | Writes to prod? |
|---|---|---|
| 0. Before you start | any time | no |
| 1. Preflight | before the rehearsal | no (read-only) |
| 2. Rehearsal on a clone | ~1–2 h | no (clone only) |
| 3. Go / no-go | right after the rehearsal | no |
| 4. Prod upgrade | a window clear of the scheduler jobs | **yes** |
| 5. Terraform | after phase 4 only | applies on merge |

Already done: local dev and CI run on `postgis/postgis:17-3.5` (PR #3523, merged 2026-12-16).

---

## 0. Before you start

```bash
gcloud auth login
gcloud config set project therr-app
gcloud sql instances describe therr-db-main-prod-14 \
  --format='value(databaseVersion,settings.tier,state)'
# expect: POSTGRES_14  db-f1-micro  RUNNABLE
```

**Scheduler jobs** (`docs/CROSS_REPO_INTEGRATION.md` §4, America/Chicago): ai-automator `08:00`,
habits digest `09:00`, messaging-automator `18:25` and `20:25`. The prod upgrade, extension updates and
`ANALYZE` must all finish between two of these. Confirm the live schedule, since #3522 lists a different
ai-automator time:

```bash
gcloud scheduler jobs list --location=us-central1 --format='table(name,schedule,timeZone,state)'
```

**Consumers of the instance name** (all keep working through an in-place upgrade, but they will see the
restart): the cloud-sql-proxy sidecars in `k8s/prod/{users,maps,messages,reactions,push-notifications}-service-deployment.yaml`,
and `DB_HOST_MAIN_*` on both Cloud Functions in `therr-infra-terraform`.

---

## 1. Preflight (read-only, `/prod-db`)

Run each query against **users, maps, messages and reactions**:

```bash
node scripts/prod-query/index.js --db users --sql "SELECT name, installed_version, default_version FROM pg_available_extensions WHERE installed_version IS NOT NULL AND installed_version <> default_version"
node scripts/prod-query/index.js --db users --sql "SELECT slot_name, plugin, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained_wal FROM pg_replication_slots"
# repeat with --db maps, --db messages, --db reactions
```

`--db messages` and `--db reactions` fail until `scripts/import-spaces/.env` has
`MESSAGES_SERVICE_DATABASE` and `REACTIONS_SERVICE_DATABASE` (the error names the missing variable).
Add them locally; never commit or print that file.

Also confirm there are no read replicas (Terraform defines none):

```bash
gcloud sql instances list --project therr-app --format='table(name,databaseVersion,masterInstanceName)'
```

**What to do with the results** (these are writes, so not through `/prod-db`; use Cloud SQL Studio or
`psql` through the proxy as the write user):

- Extensions listed as behind: `ALTER EXTENSION <name> UPDATE;` on 14, before the upgrade. For the
  PostGIS family, `SELECT postgis_extensions_upgrade();` instead.
- Any replication slot: pg_upgrade does not carry slots across, and an unused slot holds WAL forever.
  Nothing in this repo uses logical replication, so drop unused ones: `SELECT pg_drop_replication_slot('<slot_name>');`

Write the results into #3522 so the rehearsal and the prod run can compare against them.

---

## 2. Rehearsal on a clone

The clone is a full copy of prod data on its own instance. It is billed while it exists, so delete it at
the end (step 2.7).

### 2.1 Why did prod restart on 2026-12-18?

The weekly Honeycomb review (#3392, 2026-12-23) found Postgres restarted at about 05:30–05:34 UTC on
2026-12-18, with about 40 failed gateway requests. Cause unknown: Cloud SQL maintenance, or running out of
memory on `db-f1-micro`. Tell them apart before deciding phase 5:

```bash
# Maintenance or other operations around that time
gcloud sql operations list --instance=therr-db-main-prod-14 --project therr-app --limit=50 \
  --format='table(name,operationType,status,startTime,endTime)'

# Postgres's own log for those minutes; an out-of-memory kill shows as "terminated by signal 9"
gcloud logging read 'resource.type="cloudsql_database"
  AND resource.labels.database_id="therr-app:therr-db-main-prod-14"
  AND timestamp>="2026-12-18T05:20:00Z" AND timestamp<="2026-12-18T05:40:00Z"' \
  --project therr-app --limit=200 --format='value(timestamp,textPayload)'

# Current maintenance settings
gcloud sql instances describe therr-db-main-prod-14 \
  --format='yaml(settings.maintenanceWindow,scheduledMaintenance)'
```

Also look at the instance's memory chart (Cloud SQL → instance → Monitoring → Memory usage) for that hour.

### 2.2 Clone

```bash
time gcloud sql instances clone therr-db-main-prod-14 therr-db-pg17-rehearsal --project therr-app
```

### 2.3 Upgrade the clone, timed

```bash
time gcloud sql instances patch therr-db-pg17-rehearsal --database-version=POSTGRES_17 --project therr-app
gcloud sql instances describe therr-db-pg17-rehearsal --format='value(databaseVersion,state)'
# expect: POSTGRES_17  RUNNABLE
```

Write down the `real` time. It is roughly how long prod will be unavailable in phase 4.

### 2.4 Extensions and statistics

Connect to the clone (`gcloud sql connect therr-db-pg17-rehearsal --user=postgres --database=<db>`,
which allow-lists your IP for a few minutes, or Cloud SQL Studio). In **each of the four databases**:

```sql
SELECT postgis_extensions_upgrade();   -- in databases that have PostGIS (maps and messages at least)

-- anything still behind its default version afterwards:
SELECT name, installed_version, default_version
FROM pg_available_extensions
WHERE installed_version IS NOT NULL AND installed_version <> default_version;
-- then for each row: ALTER EXTENSION <name> UPDATE;

ANALYZE;
```

`ANALYZE` matters: pg_upgrade before 18 does not carry planner statistics across, so queries run on bad
plans until it has run. Time it on the clone, since it is part of the prod window too.

### 2.5 Exercise `main.no_area_overlaps`

The one hand-written SQL function (`therr-services/maps-service/src/store/migrations/20211204165013_main.spaces.js`)
backs a CHECK constraint on `main.spaces` and calls `ST_Relate` and `&&` without a schema prefix.
PostgreSQL 17 runs maintenance under a restricted `search_path`, so prove it still resolves. In the maps
database on the clone:

```sql
-- Re-writing geom re-runs the CHECK, which calls main.no_area_overlaps
UPDATE main.spaces SET geom = geom
WHERE id = (SELECT id FROM main.spaces WHERE geom IS NOT NULL LIMIT 1);

VACUUM (ANALYZE) main.spaces;
```

Both must succeed with no `function st_relate(...) does not exist` or `operator does not exist` error.
For the end-to-end version from #3522, run maps-service locally through
`cloud-sql-proxy therr-app:us-central1:therr-db-pg17-rehearsal` and create, then edit, a space.

### 2.6 Smoke-check the other databases

A quick read in each database on the clone confirms the services' schemas came across:

```sql
SELECT count(*) FROM main.users;          -- users
SELECT count(*) FROM main.spaces;         -- maps
SELECT table_schema, count(*) FROM information_schema.tables
WHERE table_schema NOT IN ('pg_catalog','information_schema') GROUP BY 1;   -- messages, reactions
```

CI has run integration tests on 17 for users-service and maps-service; this clone is the first time the
messages and reactions data meet 17.

### 2.7 Delete the clone

```bash
gcloud sql instances delete therr-db-pg17-rehearsal --project therr-app
```

---

## 3. Go / no-go

Go straight on to phase 4 the same day only if all of these hold:

- [ ] Rehearsal patch, extension updates and `ANALYZE` all succeeded with no errors.
- [ ] Step 2.5 passed.
- [ ] The timed downtime (2.3) plus `ANALYZE` (2.4) fits before the next scheduler job, with an hour spare.
- [ ] Preflight findings (extensions behind, slots) are fixed on prod.
- [ ] You can watch Honeycomb for an hour afterwards.

Otherwise keep the plan's slot: Tue 2027-01-12 ~02:00 Central (fallback Tue 2027-01-26). Either way it is
well before 2027-02-01.

A daytime run means real users hit errors for the length of the restart (about 40 failed requests in the
3-minute restart on 2026-12-18). The ~02:00 slot avoids that; a daytime run trades it for being awake and
fresh.

---

## 4. Prod upgrade

```bash
# 4.1 On-demand backup (the only rollback path)
gcloud sql backups create --instance=therr-db-main-prod-14 --project therr-app \
  --description="pre-pg17-upgrade"
gcloud sql backups list --instance=therr-db-main-prod-14 --project therr-app --limit=3

# 4.2 Upgrade
time gcloud sql instances patch therr-db-main-prod-14 --database-version=POSTGRES_17 --project therr-app
gcloud sql instances describe therr-db-main-prod-14 --format='value(databaseVersion,state)'
# expect: POSTGRES_17  RUNNABLE
```

**4.3** Extensions and `ANALYZE` in all four databases, exactly as in 2.4, as the write user (Cloud SQL
Studio or `psql` through the proxy; `/prod-db` is read-only and cannot run them).

**4.4** Check:

- Honeycomb: error rate on gateway and each service back to its baseline within a few minutes.
- `/prod-db`: `SELECT application_name, state, count(*) FROM pg_stat_activity GROUP BY 1, 2` shows every
  service reconnected.
- A service still logging connection errors: `kubectl rollout restart deployment/<service> -n <namespace>`.
- Create or edit a space in the app (exercises `main.no_area_overlaps` on prod).
- After the next scheduler firing, confirm that job's run succeeded.

**4.5 Rollback.** An in-place major upgrade cannot be undone. Rolling back means restoring the 4.1
backup to a **new** PostgreSQL 14 instance and repointing all seven consumers (phase 0). That cost is why
phases 2 and 3 exist.

---

## 5. Terraform (`therr-infra-terraform`), after phase 4 only

In `production/projects/therr-app/SQLInstance/us-central1/therr-db-main-prod-14.tf`:

- `database_version = "POSTGRES_17"`
- `edition = "ENTERPRISE"`, explicitly, so a plan never tries to move to Enterprise Plus (which has no
  `db-f1-micro`).
- Decided at the rehearsal (2.1), each its own change so a regression points at one cause:
  - a `maintenance_window` (day and hour), if the 2026-12-18 restart was maintenance;
  - the tier (`db-f1-micro` → `db-g1-small`), if it was memory. That is also the #3392 connection-slots
    lever.
- Consider dropping the `cloudsql.logical_decoding` and `cloudsql.enable_pglogical` flags; nothing in this
  repo uses them.

Merging that repo applies it (`terraform-apply.yml`, no manual gate). Merge only once `terraform plan`
shows **no diff** for the version change. Merged before phase 4, it would run the major upgrade at merge
time as the deploy service account, which may lack Cloud SQL admin rights and fail partway through.

---

## Done when

- `gcloud sql instances describe therr-db-main-prod-14 --format='value(databaseVersion)'` prints `POSTGRES_17`.
- Every extension is at its 17 default and `ANALYZE` has run on all four databases.
- The rehearsal clone is deleted.
- The Terraform change is merged with a clean plan.
- The first Cloud SQL invoice after 2027-02-01 has no extended-support line.
