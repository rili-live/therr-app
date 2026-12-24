# Therr App Architecture

## Overview

Therr App is a TypeScript/Node.js monorepo powering a location-based social platform. The architecture consists of:
- **6 microservices** handling specific domains (users, maps, messages, reactions, push-notifications, websocket)
- **1 API gateway** routing all external traffic and handling cross-cutting concerns
- **3 shared libraries** (therr-react, therr-js-utilities, therr-styles)
- **2 web clients** (main site, dashboard)
- **1 React Native mobile app**

**Deployment**: Google Kubernetes Engine via CircleCI pipelines
**Philosophy**: API Gateway pattern with service isolation, optimized for solo developer efficiency and security.

**Not all clients are in this repo.** Two GCP Cloud Functions (`therr-messaging-automator`,
`therr-ai-automator`) connect to this platform's Postgres directly, and one of them also calls
users-service over the VPC through an internal load balancer. They are outside the gateway and
outside every CI gate here — see [CROSS_REPO_INTEGRATION.md](./CROSS_REPO_INTEGRATION.md).

---

## Monorepo Structure

```
therr-app/
├── therr-api-gateway/        # Public API entry point
├── therr-services/           # Backend microservices
│   ├── users-service/
│   ├── maps-service/
│   ├── messages-service/
│   ├── reactions-service/
│   ├── push-notifications-service/
│   ├── websocket-service/
│   └── _template/            # Template for new services
├── therr-public-library/     # Shared code
│   ├── therr-react/          # React components, Redux, API services
│   ├── therr-js-utilities/   # Isomorphic utilities, constants
│   └── therr-styles/         # SCSS styles
├── therr-client-web/         # Main web app (www.therr.app)
├── therr-client-web-dashboard/  # Admin dashboard
├── TherrMobile/              # React Native app (iOS/Android)
├── _bin/                     # Build and deployment scripts
├── k8s/                      # Kubernetes manifests (prod/, test/)
└── global-config.js          # Environment-specific configuration
```

### Design Decision: Root-Level Dependencies

Most npm dependencies are defined in the root `package.json` rather than in individual packages.

- **Rationale**: Reduces duplication, ensures consistent versions, simplifies management for solo developer
- **Works Well**: Fast installs, no version conflicts between packages
- **Trade-off**: Implicit coupling between packages; consider migrating to Lerna/Nx workspaces if team grows

---

## Request Flow Architecture

### API Gateway Pattern

All external traffic enters through `therr-api-gateway`, which handles:
- JWT authentication and user context extraction
- Rate limiting (Redis-backed)
- CORS and security headers
- Request validation
- Proxying to internal microservices

```
┌──────────┐     ┌─────────────────┐     ┌────────────────┐     ┌──────────┐
│  Client  │────>│   API Gateway   │────>│  Microservice  │────>│ Database │
│(Mobile/  │     │                 │     │                │     │(Postgres)│
│  Web)    │     │ - authenticate  │     │ - handlers     │     └──────────┘
└──────────┘     │ - rateLimit     │     │ - store        │
                 │ - proxy request │     │ - routes       │
                 └─────────────────┘     └────────────────┘
```

**Key File**: [therr-api-gateway/src/middleware/handleServiceRequest.ts](therr-api-gateway/src/middleware/handleServiceRequest.ts)

- **Rationale**: Single point for security concerns; services stay focused on business logic
- **Works Well**: Clean separation, consistent auth across all endpoints
- **Trade-off**: Gateway is a single point of failure (mitigated by Kubernetes replicas)

### Authentication & Header Propagation

JWT tokens are verified in [therr-api-gateway/src/middleware/authenticate.ts](therr-api-gateway/src/middleware/authenticate.ts). User context is extracted and propagated to services via headers:

| Header | Purpose |
|--------|---------|
| `x-userid` | Authenticated user ID |
| `x-username` | Username |
| `x-user-access-levels` | JSON array of permission levels |
| `x-organizations` | JSON object of org memberships |
| `x-brand-variation` | App brand (THERR, etc.) |
| `x-platform` | Client platform (mobile/web) |
| `x-localecode` | User's locale |

Services trust these headers since they're only accessible within the internal Kubernetes network.

### Rate Limiting

Redis-backed rate limiting with two tiers:
- **Generic**: 1000 requests/minute per IP (all endpoints)
- **Endpoint-specific**: Configurable per route (e.g., login attempts, registration)

**Key File**: [therr-api-gateway/src/middleware/rateLimiters.ts](therr-api-gateway/src/middleware/rateLimiters.ts)

---

## Microservices

| Service | Port | Database | Responsibilities |
|---------|------|----------|------------------|
| **users-service** | 7771 | `therr_dev_users` | Accounts, profiles, connections, notifications, achievements |
| **maps-service** | 7773 | `therr_dev_maps` | Moments, spaces, events, location queries (PostGIS) |
| **messages-service** | 7772 | `therr_dev_messages` | Direct messaging |
| **reactions-service** | 7774 | `therr_dev_reactions` | Likes, comments, content engagement |
| **push-notifications-service** | 7775 | — | Firebase Cloud Messaging delivery |
| **websocket-service** | 7743 | — | Real-time Socket.IO connections |

### Service Internal Structure

Each service follows a consistent pattern:
```
src/
├── index.ts          # Express app setup
├── routes/           # Express routers
├── handlers/         # Request handlers (business logic)
├── store/            # Data access layer
│   ├── connection.ts # DB connection pools
│   ├── *Store.ts     # Entity-specific queries
│   └── migrations/   # Knex migrations
├── middleware/       # Service-specific middleware
└── utilities/        # Helper functions
```

### Design Decision: Database-per-Service

Each service owns its database, enforcing clear boundaries.

- **Rationale**: Service autonomy, independent deployments, clear data ownership
- **Works Well**: Clean boundaries, can scale databases independently
- **Trade-off**: Cross-service data requires HTTP calls (no joins across services)

---

## Data Layer

### PostgreSQL with Read/Write Separation

Each service maintains separate connection pools for reads and writes:

```typescript
// Pattern from therr-services/users-service/src/store/connection.ts
const read: Pool = new Pool({
    host: config.db.read.host,
    max: config.db.pool.readMax,               // DB_POOL_READ_MAX — see the budget below
    application_name: 'users-service:read',    // names the connection in pg_stat_activity
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
});

const write: Pool = new Pool({
    host: config.db.write.host,
    max: config.db.pool.writeMax,              // DB_POOL_WRITE_MAX
    application_name: 'users-service:write',
    // ... same pool config
});
```

**Key File**: [therr-services/users-service/src/store/connection.ts](therr-services/users-service/src/store/connection.ts)

- **Rationale**: Enables read replicas for scaling without code changes
- **Works Well**: Architecture is ready for scale when needed
- Uses **Knex.js** for migrations; raw SQL queries (not ORM) for flexibility

> **The services are not the only writers.** Two Cloud Functions in sibling repos open their
> own Knex pools against this same database — `therr-ai-automator` authors `main.thoughts`
> and `main.thoughtReactions` (with intentionally future-dated `createdAt`), and
> `therr-messaging-automator` reads users, notifications, achievements, moments, and spaces.
> Migrations must be expand/contract. See [CROSS_REPO_INTEGRATION.md](./CROSS_REPO_INTEGRATION.md) §2.

### Postgres connection budget

Production runs every service database on **one** Cloud SQL instance, `therr-db-main-prod-14`
(`db-f1-micro`, no `max_connections` flag, so the default of about **25**). Three of those slots are
reserved for superusers, which leaves **about 22** for everything else. Read and write pools both reach
that same instance through each pod's cloud-sql-proxy sidecar, so read and write slots come from the
same budget.

When the database is full it **refuses** a new connection (`remaining connection slots are reserved
for non-replication superuser connections`), and the query fails with a 500. When a *pool* is full,
the query waits in the service for up to `connectionTimeoutMillis` (5s) for a free client. Read pools
are sized so that, together, they can't fill the database. **Write pools are sized for bursts instead,
and added up they exceed the budget on purpose** (see the rules below). The numbers are each service's
`config.ts` default. `DB_POOL_READ_MAX` / `DB_POOL_WRITE_MAX` on the deployment override them without a
code change:

| Consumer | read | write | Max connections |
|---|---|---|---|
| users-service | 4 | 6 | 10 |
| maps-service | 3 | 4 | 7 |
| messages-service | 2 | 3 | 5 |
| reactions-service | 2 | 3 | 5 |
| **Services at `replicas: 1`** | **11** | **16** | **27**, against ~22 usable |

Rules for changing it:

- **Pools open connections lazily** and close idle ones after 30s, so the table is a ceiling, not a
  steady-state count.
- **Why the writes are oversubscribed.** A write that waits behind a full pool for 5s fails just like
  one the database refuses, and write bursts (check-in spikes, purchases, the hourly morning pass) hit
  one service at a time far more often than all four at once. So each write pool gets room for its own
  bursts, and the instance's limit is the shared backstop. The cost: if every service bursts at once
  while the automators or a migration hold slots, the database refuses connections again
  (`remaining connection slots…`). Read pools still fit, so reads alone can never cause that.
- **Replicas multiply pools.** A second maps-service replica adds up to 7 connections. During a rollout
  (`RollingUpdate`, `maxSurge: 1`) the old and new pods briefly hold pools side by side; the old pod's
  pools are mostly idle by then, and idle clients close after 30s.
- **users-service's write pool must stay at 3 or more.** The hourly morning pass holds one write
  client for its whole run (session advisory lock), and several stores take a second one for a
  `BEGIN … COMMIT` transaction. messages-service and reactions-service take no transaction clients, so
  their write pools only set how many writes run at once.
- **The automators are not sized at all.** Both use `pg`'s default `max: 10` per pool, and
  `therr-messaging-automator` creates read and write pools for three databases. A scheduler firing that
  opens several of them can take most of the database by itself. Sizing them belongs in those repos.
- **To raise the ceiling**, change the instance in `therr-infra-terraform`
  (`production/projects/therr-app/SQLInstance/us-central1/therr-db-main-prod-14.tf`): `db-g1-small`
  defaults to about 50, and a 1-vCPU custom tier to about 100. Then raise the env overrides to match.

To see who holds the slots during an incident, run this through `scripts/prod-query`:
`SELECT application_name, usename, state, count(*) FROM pg_stat_activity GROUP BY 1, 2, 3 ORDER BY 4 DESC;`.
The services name themselves `<service>:read` / `<service>:write`. Any other name, or an empty one, is
an automator, a migration or a human session.

### Redis Strategy

Two Redis instances serve different purposes:

| Instance | Config Vars | Purpose |
|----------|-------------|---------|
| **Generic** | `REDIS_GENERIC_HOST/PORT` | Critical operations: rate limiting |
| **Ephemeral** | `REDIS_EPHEMERAL_HOST/PORT` | Non-critical: caching, can be cleared |

- **Rationale**: Ephemeral cache can be flushed without affecting rate limiting
- **Works Well**: Clear importance hierarchy for data persistence

Common caching patterns:
- Exchange rates: 5-minute TTL
- Area details (moments/events/spaces): 300-second TTL, read and filled by signed-out callers only, because the answer depends on who asks
- User location data: 20-minute TTL with geo-indexing

---

## Real-Time Communication

### WebSocket Architecture

`websocket-service` handles all real-time connections using Socket.IO with Redis adapter for horizontal scaling:

```
┌─────────┐     ┌──────────────────┐     ┌───────┐
│ Client  │────>│ websocket-service│<───>│ Redis │ (pub/sub adapter)
│         │     │   (Socket.IO)    │     │       │
└─────────┘     └──────────────────┘     └───────┘
                         │
                         v
                 ┌───────────────┐
                 │ Other Services│ (via HTTP)
                 └───────────────┘
```

- Client path: `/socketio`
- Events follow Redux middleware pattern (`SOCKET_MIDDLEWARE_ACTION`)
- Session data stored in Redis for user presence tracking

**Key File**: [therr-services/websocket-service/src/index.ts](therr-services/websocket-service/src/index.ts)

---

## Shared Libraries

### Build Dependency Chain

```
therr-styles ──────────────────────────────────────────┐
      │                                                 │
      v                                                 v
therr-js-utilities ───────────────────────> [All Services]
      │
      v
therr-react ───────────────> [Web Clients, Mobile App]
```

| Library | Purpose | Key Exports |
|---------|---------|-------------|
| **therr-js-utilities** | Isomorphic utilities | Constants (AccessLevels, SocketActionTypes), HTTP helpers, location utils |
| **therr-react** | Shared React code | Components, Redux state/actions, API service classes |
| **therr-styles** | Design system | SCSS variables, mixins, compiled CSS |

### Design Decision: Compiled Libraries via TypeScript Paths

Libraries compile to `lib/` directories and are imported via TypeScript path aliases:

```json
// tsconfig.json in clients
"paths": {
  "therr-react/*": ["../therr-public-library/therr-react/lib/*"],
  "therr-js-utilities/*": ["../therr-public-library/therr-js-utilities/lib/*"]
}
```

- **Rationale**: Code sharing between web and mobile without npm publish step
- **Works Well**: Fast iteration, single source of truth
- **Trade-off**: Webpack configs are complex; Metro config for React Native requires extra setup

---

## Build System

### Smart Rebuild Scripts

The `_bin/` directory contains scripts for efficient builds:

| Script | Purpose |
|--------|---------|
| `apply-to-all.sh` | Run command across all packages in dependency order |
| `apply-to-changed.sh` | Rebuild only packages changed since target branch |
| `prep.sh` | Ensure correct npm version via nvm |

**Key File**: [_bin/apply-to-changed.sh](_bin/apply-to-changed.sh)

`apply-to-changed.sh` detects changes via git diff and handles dependency cascades:
- If `global-config.js` changes → rebuild everything
- If `therr-js-utilities` changes → rebuild therr-react and all consumers
- If a service changes → rebuild only that service

### Design Decision: Custom Scripts over Monorepo Tools

- **Rationale**: Simple, predictable, no additional tooling overhead
- **Works Well**: CI/CD efficiency, developers understand exactly what runs
- **Trade-off**: Manual maintenance of dependency arrays in scripts

### Common Commands

```bash
npm run build:all       # Full rebuild of everything
npm run build:changed   # Smart rebuild (CI uses this)
npm run install:all     # Install deps across all packages
npm run dev             # Start individual service (from service dir)
```

---

## Deployment

### CircleCI Pipeline

```
┌─────────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│ docker_build_base   │────>│ test_libraries  │────>│ docker_build_   │
│ _image              │     │                 │     │ test_publish    │
└─────────────────────┘     └─────────────────┘     └─────────────────┘
                                                            │
                                                            v (main branch)
                                                    ┌─────────────────┐
                                                    │     deploy      │
                                                    │   (to GKE)      │
                                                    └─────────────────┘
```

### Kubernetes Architecture

Manifests in `k8s/prod/` (the only deployed environment):
- Each service: Deployment + ClusterIP Service
- API Gateway: Deployment + LoadBalancer Service
- Ingress: nginx with cert-manager for TLS
- Two Redis deployments (generic + ephemeral)

Internal service discovery: `{service-name}-cluster-ip-service:{port}`

### Ordered rollouts

Deploys roll in three waves, not one shot: **backing stores + internal services
→ API gateway → public web app**. `_bin/cicd/deploy.sh` walks the plan in
[`_bin/lib/rollout-waves.sh`](../_bin/lib/rollout-waves.sh), waiting on each
wave's `kubectl rollout status` before starting the next, and aborting the deploy
on the first failed wave.

The only rule shaping the plan is **skew direction**. Every Deployment is
`replicas: 1` with `maxUnavailable: 0`, so ordering is not needed to keep
anything *available* — it controls which version-skew window is open during the
deploy. Old-client→new-backend is safe under the same expand/contract discipline
the migrations follow; new-client→old-backend is what breaks users, so the
browser bundle flips dead last and the gateway leads it.
`assert_rollout_waves` pins those last two waves by name.

> **History.** Until the cluster move this was a *seven*-wave plan enforcing a
> second rule — at most one surge Pod per node pool per wave — because each
> rolling Deployment transiently needs two Pods and the old two-node cluster had
> no headroom for ten of them at once. That is the 2026-08-12 incident: four
> Deployments hard-pinned to the preemptible pool stuck in `FailedScheduling` on
> Insufficient memory, while three surge Pods on the main-pool node starved each
> other's Node boots past their startup probes. The new cluster's nodes absorb
> the full surge footprint, so the packing rule and the six intermediate drain
> waits are gone. If the cluster is ever shrunk again, that constraint comes back.

Adding a service means placing it in a wave — wave 1 unless it serves browsers
directly. `assert_rollout_waves` fails the deploy if any
`k8s/prod/*-deployment.yaml` is not claimed by exactly one wave. Check the plan
locally with `npm run k8s:check-waves`.

Knobs: `DEPLOY_ROLLOUT_TIMEOUT` (default `360s`, per Deployment) and
`DEPLOY_DRAIN_TIMEOUT` (per wave — default `0`, i.e. the deploy no longer waits
for superseded Pods to finish terminating between waves; set it to a positive
number of seconds to restore that gate).

**Key Files**: [_bin/cicd/deploy.sh](../_bin/cicd/deploy.sh),
[_bin/lib/rollout-waves.sh](../_bin/lib/rollout-waves.sh)

---

## Niche App Strategy

The codebase supports multiple "brand variations" from the same source:

- **Header**: `x-brand-variation` identifies the app brand
- **Constants**: `BrandVariations` enum in therr-js-utilities
- **Feature Flags**: Services can customize behavior per brand

### Branch Strategy

- `general` branch: Shared code for all niche apps
- `niche/APP-general`: App-specific customizations (e.g., `niche/TEEM-general`, `niche/HABITS-general`)

### Database Schema Isolation

Brand-specific features use isolated PostgreSQL schemas to prevent breaking changes:

```
main schema (core features)
├── users                 # User accounts, profiles
├── userConnections       # Social connections
├── notifications         # In-app notifications
└── ...

habits schema (HABITS app features)
├── habit_goals           # Habit templates
├── pacts                 # Accountability partnerships
├── pact_members          # Membership with stats
├── habit_checkins        # Daily completions
├── streaks               # Streak tracking
├── streak_history        # Event log
├── proofs                # Media verification
└── pact_activities       # Activity feed
```

This pattern allows niche features to be deployed without affecting core app functionality.

**Documentation**:
- [docs/MULTI_BRAND_ARCHITECTURE.md](MULTI_BRAND_ARCHITECTURE.md) - Brand variation system details
- [docs/NICHE_APP_DATABASE_GUIDELINES.md](NICHE_APP_DATABASE_GUIDELINES.md) - Schema isolation patterns
- [docs/NICHE_APP_SETUP_STEPS.md](NICHE_APP_SETUP_STEPS.md) - Setting up a new niche app

---

## Known Technical Debt

| Area | Issue | Priority | Notes |
|------|-------|----------|-------|
| **Dependencies** | Most deps in root package.json creates coupling | Medium | Consider Lerna/Nx if team grows |
| **React/Webpack** | Stale versions (especially React) | Low | Feature delivery takes priority |
| **Local Dev** | No docker-compose for services | Medium | Each service started via `npm run dev` |
| **API Docs** | No OpenAPI/Swagger specs | Low | Would help external integrations |
| **Testing** | Integration tests incomplete | Medium | CI has placeholder step |
| **Error Handling** | Inconsistent error formats across services | Low | Should standardize error codes |
| **Type Safety** | Socket event payloads lack strict typing | Low | Add typed event interfaces |

---

## Quick Reference

### Port Assignments

| Port | Service |
|------|---------|
| 7770 | API Gateway |
| 7771 | Users Service |
| 7772 | Messages Service |
| 7773 | Maps Service |
| 7774 | Reactions Service |
| 7775 | Push Notifications Service |
| 7743 | WebSocket Service |
| 7070 | Web Client |
| 7071 | Dashboard Client |

### Key Files for Common Tasks

| Task | File |
|------|------|
| Add API endpoint | `therr-api-gateway/src/services/{service}/router.ts` |
| Add service handler | `therr-services/{service}/src/handlers/` |
| Database migration | `therr-services/{service}/src/store/migrations/` |
| Shared constants | `therr-public-library/therr-js-utilities/src/constants/` |
| Shared components | `therr-public-library/therr-react/src/components/` |
| Environment config | `global-config.js`, `.env.template` |
| CI/CD pipeline | `.circleci/config.yml` (iOS compile check: `.github/workflows/ios-compile.yml`) |
| K8s manifests | `k8s/prod/` |

### Adding a New Service

1. Copy `therr-services/_template/` to `therr-services/{new-service}/`
2. Update `package.json` with name and port
3. Add to `_bin/apply-to-changed.sh` package arrays
4. Add route in `therr-api-gateway/src/routes/index.ts`
5. Create K8s manifests in `k8s/prod/`
6. Add service URL to `global-config.js`

---

## Offline-First Architecture

The client apps (mobile + web) implement an offline-first strategy to remain usable during network outages and API deploys. This is a **client-side only** concern — no backend changes are required.

### Layers

1. **Network detection** — A shared `network` Redux slice tracks connectivity state. Mobile uses `@react-native-community/netinfo`; web uses `window` `online`/`offline` events.
2. **State persistence** — `redux-persist` caches `user`, `content`, `notifications`, and `userConnections` slices to AsyncStorage (mobile) or localStorage (web). On app launch, persisted state is rehydrated before rendering.
3. **Stale-while-revalidate** — Read actions return persisted Redux state immediately, then fetch fresh data in the background. Network failures are silently swallowed for reads.
4. **Graceful failure** — Axios interceptors catch network errors on GET requests and resolve with empty data instead of throwing.
5. **Offline indicator** — A yellow `!` badge appears on the header logo on both platforms when the device is offline; tapping the logo opens a connection-status modal with a refresh action.

### Data Flow (Read Path)

```
App Launch → redux-persist rehydrates cached state → UI renders cached data
         → Action creator fires API request in background
         → Success: Redux state updated, UI re-renders with fresh data
         → Network error: Swallowed silently, cached data stays visible
```

### Key Files

| Purpose | Path |
|---------|------|
| Network Redux slice | `therr-react/src/redux/reducers/network.ts` |
| Cache helpers | `therr-react/src/utilities/cacheHelpers.ts` |
| Mobile network service | `TherrMobile/main/utilities/networkService.ts` |
| Web network service | `therr-client-web/src/services/networkService.ts` |
| Full roadmap | `docs/OFFLINE_FIRST_PLAN.md` |
