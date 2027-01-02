# Therr App Documentation

## Repository Overview

This repository is the **core codebase for Therr App**. It contains the main application code, shared libraries, API gateway, microservices, and mobile/web clients.

### Branching Strategy

Various git branches extend from `general` using the naming convention `niche/<niche-tag-name>-general`. These branches represent **variations of the main/core app (Therr App)** and contain configuration differences that allow for developing, building, and publishing app variations to Google Play and the Apple App Store.

| Branch | Purpose |
|--------|---------|
| `general` | Root branch for shared code inherited by all niche apps |
| `niche/<tag>-general` | Niche app variations (e.g., `niche/HABITS-general`, `niche/TEEM-general`) |
| `stage` | Merging `general` → `stage` triggers CI **build** phase |
| `main` | Merging `stage` → `main` triggers CI **deploy** phase to production |

**Important**: Any root or shared code should be committed to `general`, which feeds upstream to `stage`, then to `main`. Merging to `main` triggers new deployments of:
- API Gateway
- Microservices
- Web app for the main/core app (Therr App for web)

## Project Briefs

This section links to project brief documentation for the core app and each niche sub app. The naming convention for niche app briefs matches the git branch tag name.

### Core App
- [PROJECT_BRIEF.md](./niche-sub-apps/PROJECT_BRIEF.md) - Therr App core product vision and roadmap

### Niche Sub Apps
- [HABITS_PROJECT_BRIEF.md](./niche-sub-apps/HABITS_PROJECT_BRIEF.md) - "Friends With Habits" app variation
- [TEEM_PROJECT_BRIEF.md](./niche-sub-apps/TEEM_PROJECT_BRIEF.md) - Teem app variation
- [PRIORITIZED_PROJECT_BRIEF.md](./niche-sub-apps/PRIORITIZED_PROJECT_BRIEF.md) - "Prioritized" family chore/allowance app (proposed, no code yet)

## Documentation Index

Every document in this directory, grouped by what you'd be doing when you need it.
Keep this complete — anything not listed here is effectively invisible to both new
contributors and coding agents, which is how more than half of these docs previously
went unread.

### Architecture & platform
- [ARCHITECTURE.md](./ARCHITECTURE.md) — system design, service boundaries, data layer
- [CROSS_REPO_INTEGRATION.md](./CROSS_REPO_INTEGRATION.md) — the four sibling repos, the tables the Cloud Functions read directly, the habits digest network path
- [MULTI_BRAND_ARCHITECTURE.md](./MULTI_BRAND_ARCHITECTURE.md) — brand variation system, header flow
- [NICHE_APP_DATABASE_GUIDELINES.md](./NICHE_APP_DATABASE_GUIDELINES.md) — schema isolation, migration patterns
- [NICHE_APP_SETUP_STEPS.md](./NICHE_APP_SETUP_STEPS.md) — creating a new brand variation
- [OFFLINE_FIRST_PLAN.md](./OFFLINE_FIRST_PLAN.md) — offline-first architecture and phased roadmap
- [IOS_BUILDOUT_PLAN.md](./IOS_BUILDOUT_PLAN.md) — getting iOS building again after the RN 0.86.3 upgrade: Therr first, then Friends with Habits, then the App Store. Covers the audit, the 20 tickets (#3209), the build log and the open decisions
- [ALGORITHM_AUDIT.md](./ALGORITHM_AUDIT.md) — content ranking and feed algorithm review

### Working here
- [SECRETS_AND_LOCAL_BOOTSTRAP.md](./SECRETS_AND_LOCAL_BOOTSTRAP.md) — local dev setup and secrets
- [WORK_IN_PROGRESS.md](./WORK_IN_PROGRESS.md) — prioritized backlog + manual operational follow-ups
- [PEER_REVIEW_FOLLOWUP.md](./PEER_REVIEW_FOLLOWUP.md) — deferred items from peer reviews
- [FEATURES.md](./FEATURES.md) — feature list for mobile and web (**update when adding/removing features**)
- [MEMORY_SYSTEM_SETUP.md](./MEMORY_SYSTEM_SETUP.md) — the `context/` memory system
- [CLAUDE_SUBAGENTS.md](./CLAUDE_SUBAGENTS.md) — the `.claude/agents/` subagents (persona walkthrough, drift audit, UI finish gate), when to use each, and their MIT provenance
- [../scripts/github/README.md](../scripts/github/README.md) — the GitHub MCP server behind `/github-issues` and `/work-plan`: setup, why no token is stored, and the `gh` fallback

### Operations & debugging
- [DEPLOY_PIPELINE.md](./DEPLOY_PIPELINE.md) — general → stage → main: what `VERSIONS.txt` records, how the deploy decides per service, and the silent-staleness failures it now refuses
- [PROD_DEBUG_CLAUDE.md](./PROD_DEBUG_CLAUDE.md) — production debugging runbook
- [PG17_UPGRADE_RUNBOOK.md](./PG17_UPGRADE_RUNBOOK.md) — Cloud SQL PostgreSQL 14 → 17 upgrade: rehearsal results, preparing prod, the upgrade through Terraform, and rollback (#3522)
- [APP_CHECK.md](./APP_CHECK.md) — Firebase App Check on the SMS routes: the attested / strict / forged lanes, the Firebase + Play Console setup every Android release needs, and the iOS App Attest revival steps
- [PUSH_NOTIFICATIONS_DEBUGGING.md](./PUSH_NOTIFICATIONS_DEBUGGING.md) — why a push didn't arrive; the diagnostics endpoints, and why a separate Firebase project per brand is usually the wrong fix
- [TEST_ACCOUNTS.md](./TEST_ACCOUNTS.md) — store-review / QA accounts: how one is flagged, what stays hidden from real users, the cleanup worker, and the known gaps (#3073)
- [NOTIFICATION_QUEUE_DESIGN.md](./NOTIFICATION_QUEUE_DESIGN.md) — the deduplicated, schedulable notification queue; what must land before send frequency goes up
- [HABIT_LIFECYCLE_MESSAGING.md](./HABIT_LIFECYCLE_MESSAGING.md) — habit phases and adaptive taper; why "21 days" is a myth, what Lally (2010) actually measured, and the split between push (users-service) and email (messaging automator)
- [niche-sub-apps/habits/HABITS_NOTIFICATION_VARIETY_PLAN.md](./niche-sub-apps/habits/HABITS_NOTIFICATION_VARIETY_PLAN.md) — **accepted, not built** (#3976): the 2027 plan to replace repetitive Friends with Habits reminders with rotating copy, streak checkpoints, an identity journey and a seasonal calendar, gated on a click review every 28 days
- [CLOUDFLARE_CDN.md](./CLOUDFLARE_CDN.md) — CDN configuration
- [AUTOMATION_ROADMAP.md](./AUTOMATION_ROADMAP.md) — cross-repo automation priorities, ranked

### Growth & marketing
- [GROWTH_STRATEGY.md](./GROWTH_STRATEGY.md) — B2B-first funnel; the active growth strategy
- [TARGET_MARKETS.md](./TARGET_MARKETS.md) — consumer and business target markets
- [RETENTION_IDEAS.md](./RETENTION_IDEAS.md) — November 2026 retention brainstorm. Per-idea status: Drops **built**; daily quest, opt-in place passport and weekly recap **intended but deferred**; place-verified pacts and Plan a Hangout **unconfirmed**
- [DROPS.md](./DROPS.md) — Drops: a note or photo left at a place for one friend, opened only by going there (Therr, built 2026-11-21)
- [PAID_ACQUISITION_PLAYBOOK.md](./PAID_ACQUISITION_PLAYBOOK.md) — Google Ads strategy, thresholds and decision log for Friends with Habits (tooling: `scripts/google-ads/`)
- [ADJACENCY_MARKETING.md](./ADJACENCY_MARKETING.md) — "advertise next to what is already cool": trend-adjacent positioning, the adjacency Search campaign and the trend templates for Friends with Habits
- [niche-sub-apps/habits/HABITS_ACQUISITION_PLAN.md](./niche-sub-apps/habits/HABITS_ACQUISITION_PLAN.md) — the near-zero-budget acquisition plan for Friends with Habits: channels ranked by installs per founder-hour, UTM conventions, the founder's weekly routine and four-week kill criteria
- [QR_CODE_MAIL_CAMPAIGN.md](./QR_CODE_MAIL_CAMPAIGN.md) — direct mail campaign
- [PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md](./PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md) — push engagement plan
- [CONTENT_CREATION_FLYWHEEL.md](./CONTENT_CREATION_FLYWHEEL.md) — raising moment supply as input to the B2B funnel

### Content pipeline
- [CONTENT_GUIDES.md](./CONTENT_GUIDES.md) — editorial guides overview
- [CONTENT_GUIDES_ROADMAP.md](./CONTENT_GUIDES_ROADMAP.md) — roadmap
- [CONTENT_LOCALE_FIRST_PLAN.md](./CONTENT_LOCALE_FIRST_PLAN.md) — locale-first generation
- [CONTENT_MOMENT_DRIVEN_PLAN.md](./CONTENT_MOMENT_DRIVEN_PLAN.md) — moment-driven guides
- [CONTENT_HASHTAG_GUIDES_PLAN.md](./CONTENT_HASHTAG_GUIDES_PLAN.md) — hashtag guides
- [CONTENT_WALKABLE_CLUSTERS_PLAN.md](./CONTENT_WALKABLE_CLUSTERS_PLAN.md) — walkable clusters

### Mobile & migrations
- [RN_NEW_ARCHITECTURE_MIGRATION.md](./RN_NEW_ARCHITECTURE_MIGRATION.md) — React Native new architecture
- [PLAID_REWARDS_IMPLEMENTATION.md](./PLAID_REWARDS_IMPLEMENTATION.md) — Plaid rewards integration
- [AR_NAVIGATION_PLAN.md](./AR_NAVIGATION_PLAN.md) — AR "View in AR" marker navigation on ARCore phones and Android XR, incl. Play Store enablement (deprioritized future project)

### Niche app design docs
- [niche-sub-apps/habits/](./niche-sub-apps/habits/) — Friends With Habits design docs (10 documents)

## Cross-repo context

Therr spans five repositories. `therr-app` is the product monorepo; the marketing site,
two GCP Cloud Functions, and the Terraform infrastructure live separately. Both Cloud
Functions query this repository's database directly, so schema changes here can break
them with no CI signal in either repo.

Read [CROSS_REPO_INTEGRATION.md](./CROSS_REPO_INTEGRATION.md) before any migration that
renames or drops a column, before adding a table to `BRAND_SCOPED_TABLES`, and before
touching the users-service internal load balancer or NetworkPolicy in `k8s/prod`.

If a `~/Code/therr-workspace` checkout exists locally, its `CLAUDE.md` and
`docs/CROSS_REPO_ARCHITECTURE.md` add the operational/runbook view across all five repos.