# Cloud SQL PostgreSQL 14 → 17 upgrade runbook

Steps for upgrading `therr-db-main-prod-14` (project `therr-app`) to PostgreSQL 17 before **2027-02-01**, when
Cloud SQL starts billing extended support for PostgreSQL 14. The why and the acceptance criteria live in #3522.
Backlog entry: `docs/WORK_IN_PROGRESS.md` → "Cloud SQL PostgreSQL 14 → 17 upgrade".

The version change ships through Terraform (`rili-live/therr-infra-terraform`). SQL steps are manual, as the write
user (`therrAppUser`), in Cloud SQL Studio or `psql` through the proxy. `/prod-db` is read-only and can't run them.

| Phase | When | Writes to prod? | Status |
|---|---|---|---|
| 1. Preflight | before the rehearsal | no | done 2026-12-29 |
| 2. Rehearsal | ~1.5 h | no | done 2026-12-29 |
| 3. Prepare prod | any day before the window | **yes** | done 2026-12-29 |
| 4. Prod upgrade | the window | **yes, ~24 min offline** | done 2026-12-29 |
| 5. Afterwards | after phase 4 | yes | open |

---

## 1. Preflight results (2026-12-29)

- PostGIS and its companions (`postgis`, `postgis_raster`, `postgis_sfcgal`, `postgis_topology`,
  `postgis_tiger_geocoder`, `address_standardizer`, `address_standardizer_data_us`) are at **3.2.5 in all four
  databases**. Nothing else is behind.
- No replication slots and no read replicas.
- Scheduler jobs, America/Chicago: ai-automator `08:00`, habits digest `09:00`, messaging-automator `18:25` and `20:25`.
- **The 2026-12-18 restart (#3392) was Google maintenance, not memory.** The operations list has a `MAINTENANCE`
  operation from 05:26 to 05:35 UTC, and Postgres logged a clean `received fast shutdown request`.

## 2. Rehearsal results (2026-12-29)

Run on a temporary instance restored from the 2026-12-28 backup, since deleted.

| Step | Time |
|---|---|
| Create an instance + restore the backup into it | 11 min + 17 min |
| PostGIS 3.2.5 → 3.5.2, all four databases | 18 s |
| Upgrade 14.25 → 17.12, whole operation | 36 min |
| **Database offline during it** | **~24 min**, starting ~7 min in |
| `ANALYZE`, all four databases | 11 s |

Afterwards, `main.*` and `habits.*` row counts, indexes, constraints and functions all matched. `main.no_area_overlaps`
rejected an overlapping space, accepted a separate one, and `VACUUM (ANALYZE)` and `REINDEX` on `main.spaces` passed.
No service was run against the instance; only SQL was tested.

What it changed in this plan:

1. **PostGIS must be updated before the upgrade.** With 3.2.5, Google's pre-check refuses PostgreSQL 17.
2. **Update to 3.5.2, not the default 3.6.4, and don't run `postgis_extensions_upgrade()`.** It targets 3.6.4, which
   fails on 14 (`must be superuser to create an operator class`) and on 17 (`postgis_topology` needs to edit system
   tables). Both failures roll back cleanly. CI runs `postgis/postgis:17-3.5`, so 3.5.2 is also what we test on.
3. **A plain `gcloud sql instances clone` fails** (`ERROR_SN_SUBNET_CREATION_FAILURE`): the VPC's reserved range
   `google-managed-services-default` no longer existed, so no new private-IP instance could be created. Rollback needs
   one. Fixed the same day by rili-live/therr-infra-terraform#18.

---

## 3. Prepare prod (done 2026-12-29)

The range is restored and a throwaway private-IP instance was created from it (`10.110.0.3`). PostGIS is at 3.5.2 in all
four databases (about 30 seconds, no errors), and the pre-check on prod reports no issues. Repeat 3.3 on the day.

**3.1 Restore the address range.** Merge rili-live/therr-infra-terraform#18 (merging applies it), then prove a
private-IP instance can be created, and delete it:

```bash
gcloud sql instances create therr-db-range-check --project therr-app --database-version=POSTGRES_14 \
  --edition=enterprise --tier=db-f1-micro --zone=us-central1-b --no-backup \
  --network=projects/therr-app/global/networks/default --no-assign-ip
gcloud sql instances delete therr-db-range-check --project therr-app
```

**3.2 Update PostGIS.** In each of `therr_users_service_db`, `therr_maps_service_db`, `therr_messages_service_db` and
`therr_reactions_service_db`:

```sql
ALTER EXTENSION postgis UPDATE TO '3.5.2';
ALTER EXTENSION postgis_raster UPDATE TO '3.5.2';
ALTER EXTENSION postgis_sfcgal UPDATE TO '3.5.2';
ALTER EXTENSION postgis_topology UPDATE TO '3.5.2';
ALTER EXTENSION postgis_tiger_geocoder UPDATE TO '3.5.2';
ALTER EXTENSION address_standardizer UPDATE TO '3.5.2';
ALTER EXTENSION address_standardizer_data_us UPDATE TO '3.5.2';
```

Then open the map and edit a space in the app, and watch Honeycomb for maps-service errors.

**3.3 Pre-check.** Must print `No issues or warnings detected`:

```bash
gcloud sql instances pre-check-major-version-upgrade therr-db-main-prod-14 \
  --target-database-version=POSTGRES_17 --project therr-app
```

---

## 4. Prod upgrade

**Done 2026-12-29**, brought forward from 2027-01-12. Prod runs 17.12. The operation ran 17:19 to 17:57 UTC (38 min); the
database was offline 17:29 to 17:52 UTC, apart from about a minute at 17:50. `ANALYZE` took 9 s. Afterwards app indexes
and constraints matched, the services reported no database errors, and `terraform plan` showed no changes. On-demand
backup from just before: `1798564322243`. The steps below are kept for the next major upgrade.

Target Tue 2027-01-12 ~02:00 Central, fallback Tue 2027-01-26. Allow an hour. Every app feature that needs the database
is down for about 24 minutes, so don't run it in the daytime. It must finish before the 08:00 job.

**Go only if** phase 3 is complete and you can watch Honeycomb for an hour afterwards.

```bash
# 4.1 Backup. Cloud SQL also took its own just before going offline in the rehearsal.
gcloud sql backups create --instance=therr-db-main-prod-14 --project therr-app --description="pre-pg17-upgrade"
```

**4.2 Upgrade.** Mark the draft PR rili-live/therr-infra-terraform#19 ready, check that its plan still shows
`0 to add, 1 to change, 0 to destroy`, and merge it. Merging applies it. Follow the operation:

```bash
gcloud sql operations list --instance=therr-db-main-prod-14 --project therr-app --limit=3
gcloud sql instances describe therr-db-main-prod-14 --project therr-app \
  --format='value(databaseInstalledVersion,state)'
# done when the UPDATE operation is DONE and this prints POSTGRES_17_x  RUNNABLE
```

> `databaseInstalledVersion` shows 17 long before the database is back (state `MAINTENANCE`). And if you run the
> upgrade with `gcloud sql instances patch` instead, it prints `failed … taking longer than expected` after 10 minutes
> while the upgrade carries on. Neither means anything is wrong. Judge by the operation's status.

**4.3 Statistics.** In all four databases, straight away. The upgrade drops planner statistics, so queries are slow
until this runs. `permission denied to analyze "pg_…"` warnings are expected.

```sql
ALTER EXTENSION fuzzystrmatch UPDATE;
ANALYZE;
```

**4.4 Check**

- Honeycomb: gateway and service error rates back to baseline within a few minutes.
- `/prod-db`: `SELECT application_name, state, count(*) FROM pg_stat_activity GROUP BY 1, 2` shows every service.
- A service still logging connection errors: `kubectl rollout restart deployment/<service> -n <namespace>`.
- Create or edit a space in the app.
- After the 08:00 and 09:00 jobs, confirm both succeeded.

**4.5 Rollback.** An in-place upgrade can't be undone. Rolling back means restoring the 4.1 backup to a **new**
PostgreSQL 14 instance (about 28 minutes in the rehearsal, and it needs 3.1) and repointing its seven consumers: the
cloud-sql-proxy sidecars in `k8s/prod/{users,maps,messages,reactions,push-notifications}-service-deployment.yaml` and
`DB_HOST_MAIN_*` on both Cloud Functions. Writes made after the backup are lost.

---

## 5. Afterwards (`therr-infra-terraform`, one change per PR)

- A `maintenance_window`, since the 2026-12-18 restart was maintenance at a time Google chose.
- Consider dropping the `cloudsql.logical_decoding` and `cloudsql.enable_pglogical` flags; nothing in this repo uses them.

---

## Done when

- `gcloud sql instances describe therr-db-main-prod-14 --project therr-app --format='value(databaseVersion)'` prints `POSTGRES_17`.
- PostGIS is at 3.5.2 and `ANALYZE` has run in all four databases.
- `terraform plan` shows no diff for the instance.
- The first Cloud SQL invoice after 2027-02-01 has no extended-support line.
