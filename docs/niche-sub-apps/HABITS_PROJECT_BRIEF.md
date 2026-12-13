# Friends with Habits - PROJECT BRIEF & DEVELOPMENT CONTEXT

**Last Updated:** 2026-04-22  
**Project Status:** Active Development — Primary Consumer Focus (Phase 1 Complete / Phase 2 In Progress); Android MVP prep in flight on `niche/HABITS-general`  
**Developer:** Solo founder with full-time job and family commitments

---

## EXECUTIVE SUMMARY

**What We're Building:**  
Friends with Habits is an accountability-based habit tracker where users MUST invite friends to create "pacts" together. The mandatory social mechanic creates viral growth without marketing spend.

**Why This Project Exists:**  
Friends with Habits is a niche variant of Therr App built on the same monorepo infrastructure. It repurposes 60% of the existing social infrastructure to enter a lower-competition market with built-in viral mechanics. Authorization uses the same API and database, allowing users to authenticate to either app interchangeably. Friends with Habits is the primary consumer-facing app in the Therr, Inc. family.

**April 2026 Strategic Direction:**  
Core Therr App is pursuing a B2B-first strategy (local business directory → email outreach → paid subscriptions). Friends with Habits is the primary consumer-focused niche app and will receive active development on the `niche/HABITS-general` branch. The niche branch is being rebased and development will accelerate.

**Therr Family of Apps:**
These niche apps are a branch and/or child app of Therr App. The general idea is for a niche app to inherit the core foundations of Therr with unique, niche branding, content filtering specific to that branding, and some simple customizations that are controlled by feature flags.

**Core Innovation:**  
Unlike traditional habit trackers, where partners are an afterthought, Friends with Habits is built around accountability pacts: inviting someone is the first thing the app asks you to do, and every surface leads with partner progress. That is the organic growth loop.

> **Revised August 2026 — the invite requirement became a visible threshold.**
> Pacts still need a partner and always will. What changed is habits tracked
> *alone*: they used to unlock on a single invite sent, which no UI ever
> mentioned, so the requirement read as an unexplained wall rather than as
> something to earn. Solo tracking now unlocks at **three distinct people
> invited** (`HABITS_SOLO_UNLOCK_INVITE_COUNT`, env-overridable), and every
> surface that can refuse it shows the progress toward it instead.
>
> Raising the bar while making it visible is the trade: three invites is more
> asked of the user than one, but a target they can watch themselves approach is
> a reason to invite the next friend, where an invisible one-invite toll was
> only a reason to leave. Invites *sent* count, in any state, so a friend who
> never installs the app cannot strand the inviter — and the count is of people,
> not invitations, so inviting one friend to three pacts unlocks nothing.

---

## PROJECT CONSTRAINTS (CRITICAL)

### Developer Constraints
- **Time:** 10-15 hours/week (evenings only - maintainer has separate full-time job + growing family)
- **Sales:** Zero sales ability/experience, no time for outreach or networking
- **Marketing:** No budget, no social media expertise
- **Team:** Solo developer (no cofounders, no employees)

### Technical Constraints
- **Existing Codebase:** Built on Therr App mono repo (React Native, Node.js, Typescript) [https://github.com/rili-live/therr-app]
- **Development Speed:** Relying heavily on Claude Code for AI-assisted development
- **Timeline:** 8-12 weeks to MVP launch
- **Resources:** Bootstrapped, minimal external costs

### Success Requirements
- **Must be monetizable within 3-6 months**
- **Must grow organically without paid marketing**
- **Must leverage existing technical infrastructure**
- **Must not require ongoing sales effort**

---

## MARKET OPPORTUNITY

### Market Size
- Global habit tracking market: **$11.4B (2024) → $43.9B (2034)**
- CAGR: **14.4% annually**
- US market: **$5.4B (2024) → $20.8B (2034)**
- 65% of users actively monitor routines
- 48% increase in adult engagement over past year

### The Accountability Gap
- **95% success rate** with accountability partner
- **10% success rate** without accountability partner
- Current habit trackers are primarily solo experiences
- No dominant player in mandatory-social habit tracking

### Competition Analysis
**Existing Players (All Solo-Focused):**
- Streaks, Habitify, Productive, Done, Way of Life, Pact
- None enforce social accountability
- All allow users to work alone

**Why We'll Win:**
- First-mover in mandatory accountability space
- Viral growth built into product (not optional)
- Leveraging proven $11B+ market
- Lower customer acquisition cost (near $0)

---

## PRODUCT VISION

### Core Concept
"The habit tracker that actually works because your friends hold you accountable. Create pacts/bonds with friends, track together, and face real consequences if you break your streak."

### The Viral Loop (Zero Marketing Required)
1. User downloads app
2. **Cannot create habits alone** - MUST invite friend to create first "pact/bond"
3. Friend receives invite → installs app
4. Both users active → habits stick → success posts to feed
5. User wants another habit → creates new pact → invites another friend
6. Friends see pact updates → FOMO → download app
7. **Exponential growth (viral coefficient >1.0)**

### Key Differentiator
Making social accountability **MANDATORY, not optional**. This is uncomfortable but necessary for viral growth. Users can't skip it - the app doesn't work without partners.

### Naming: habit vs pact (decided 2026-12-12, #3447)
A **habit** is the thing you track. A **pact** is a habit shared with friends. Copy follows that
rule everywhere a user starts something:

- Entry points on a list of habits say **New habit** / **Create a habit** (es "Nuevo hábito", fr-CA
  "Nouvelle habitude"), even though they open the pact invite wizard: the wizard creates the habit
  first and invites second.
- Only surfaces that are about pacts (the Pacts view, sent invites, pact status) say **pact**.
- Add a new key for habit wording rather than rewording a shared `pages.pacts.*` key, and never
  rename an analytics event to match copy.

---

## PRODUCT FEATURES

### MVP (Weeks 3-6) - FREE TIER
- ✅ Track **3 active habits** at a time, and start up to 5 new ones per rolling 30 days (revised 2026-09 — see the notes below)
- ✅ Invite friends to be accountability partners (REQUIRED to get started)
- ✅ Track habits on your own — unlocked by inviting 3 friends, shown as progress
- ✅ Daily check-in system with photo/note proof
- ✅ Journal — day-grouped feed of check-ins, achievements, milestones and notes
- ✅ Activity feed showing partner progress
- ✅ Push notifications when partner completes/misses
- ✅ Basic streak tracking
- ✅ Weekly summary email

> **The free-tier limit changed from "1 active pact" to "5 active habits" in
> August 2026.** Capping pacts penalised the exact behaviour the app exists to
> encourage: a user with one habit and four accountability partners hit the
> limit, while a user with five solo habits and no friends did not. The limit
> now counts habits tracked, which is also the number a user can see on their
> own dashboard. Archiving a habit frees a slot and loses nothing.
>
> **Lowered to 3 active habits, plus a start window, in September 2026.** Five
> was more than most people ever tracked at once, so almost nobody met the cap
> and almost nobody saw the offer. And because only *active* habits counted, a
> user could archive one and start another indefinitely. The cap is now 3
> active habits **and** at most 5 habits *started* in any rolling 30 days
> (env-tunable: `HABITS_FREE_HABIT_LIMIT`, `HABITS_FREE_HABIT_STARTS_PER_WINDOW`,
> `HABITS_FREE_HABIT_START_WINDOW_DAYS`). Archiving still frees a slot and is
> never a trap — restoring an old habit is not a new start — but the slot
> cannot be cycled through. Existing free users over 3 keep what they have and
> simply cannot add until they archive down.

### FOUNDER PASS ($19.99 once, sold until 2027-01-31)
One payment, premium forever. Sold through Google Play Billing and granted as
`AccessLevels.HABITS_LIFETIME`. Lifts the habit cap and every current and
future premium gate. See `habits/HABITS_PAYMENT_WORKFLOW.md`.

### PLUS ($24.99/yr default with a 7-day trial, or $3.99/mo — decided 2026-11-29)
Built and verified server-side; awaiting the Play subscription product. Ships with
unlimited habits and starts plus **Streak Shield** (5 freezes, weekly refill, 48 h
repair). The list below is the longer-term wishlist — none of it is built, and none
of it may be sold until it is. Decision record: `habits/HABITS_PAYMENT_WORKFLOW.md`.
- ✅ **Unlimited active habits and pacts**
- ✅ Custom consequences with auto-enforcement
- ✅ Video proof of habit completion
- ✅ Advanced analytics and insights
- ✅ Create public community challenges
- ✅ Integration with Apple Health/Google Fit
- ✅ Custom habit templates
- ✅ Priority support

### Phase 2 Features (Post-Launch)
- 'Friends with Habits' tournaments and competitions
- Charity stakes: a missed week donates a pledged amount to charity. Not "winners split pot", which is real-money gambling under Play policy. See `docs/WORK_IN_PROGRESS.md` § 2.8
- Corporate wellness programs ($99-199/month per company)
- Habit coaches marketplace
- Custom branded white-label versions
- API for third-party integrations

---

## TECHNICAL FOUNDATION

### Existing Infrastructure (From Therr App)
**What We Already Have (60% Built):**
- ✅ User authentication & profiles
- ✅ Social infrastructure (friends, feeds, connections)
- ✅ Rewards/points systems (repurpose for streaks)
- ✅ Check-in mechanisms (repurpose for habit check-ins)
- ✅ Push notifications and reminders
- ✅ Real-time updates and activity feeds
- ✅ Image/media upload capabilities
- ✅ Group functionality (repurpose for pacts)

**What Needs to Change:**
- ✅ Disable location/map features with config/feature flags
- ❌ Simplify social feed to pact-specific updates
- ✅ Add habit templates and tracking logic
- ➕ Build consequence enforcement system
- ✅ Create referral/invite mandatory flow (PactOnboardingGuard)
- ➕ Add payment processing for premium tier

### Technology Stack
- **Frontend:** React Native (cross-platform mobile)
- **Backend:** Node.js
- **Database:** Postgres
- **Authentication:** OAuth, Google/Apple SSO
- **Payments:** In-app purchases (iOS App Store, Google Play, Stripe)
- **Notifications:** Firebase Cloud Messaging push notification service
- **Development:** Claude Code for AI-assisted development with CircleCI deployment pipeline

---

## EXECUTION ROADMAP

> **Note (April 2026):** The original 12-week timeline (Jan 6 → March 24, 2025) has passed.
> Phase 1 foundation work is complete. The roadmap below reflects the current backlog
> with phases restructured around available side-project time (~10-15 hrs/week).

### Phase 1: Foundation ✅ COMPLETE
**Goal:** Prepare codebase for rapid AI-assisted development

- [x] Make mono repo fully Claude Code compatible
- [x] Add regression tests across the repo to keep core api, base app, and sub-apps aligned
  - [x] Implement regression tests for main functionality of users-service
  - [x] Implement regression tests for main functionality of messages-service
  - [x] Implement regression tests for main functionality of reactions-service
  - [x] Implement regression tests for main functionality of push-notifications-service
  - [x] Implement regression tests for main functionality of websocket-service
  - [x] Implement regression tests for main functionality of therr-api-gateway-service
  - [x] Implement regression tests for main functionality of TherrMobile React Native codebase
- [ ] Upgrade dependencies to latest stable versions
  - [x] Fix peer dependency conflicts (ts-node upgraded to 10.x, react-chartist overrides added)
  - [x] Update dev dependencies within major versions (babel 7.28, typescript 5.9, eslint plugins, typings)
  - [x] Update stylelint to 16.x with SCSS config
  - [x] Resolve linting errors from updated packages
  - [x] Update React 18.2 to 18.3 (minor, safe to do)
  - [ ] Evaluate React 19 upgrade (major - requires refactoring, defer until stability)
  - [ ] Update react-router-dom from 6.3 to 6.x latest (within major version)
  - [ ] Update Redux Toolkit from 1.9 to 2.x (major - requires migration, plan separately)
  - [ ] Replace deprecated react-chartist with modern charting library (recharts or react-chartjs-2)
  - [x] Update webpack from 5.x to latest 5.x (safe within major)
  - [x] Audit and address remaining npm vulnerabilities
- [x] Set up modular feature flag system for TherrMobile (utilizing TherrMobile/env-config.js)
  - [x] Define FeatureFlags enum, types, and brand-specific configs in therr-js-utilities (created `constants/enums/FeatureFlags.ts` with flag names like `ENABLE_MAP`, `ENABLE_AREAS`, `ENABLE_GROUPS`, etc.)
  - [x] Centralize brand variation and create FeatureFlagContext (moved hardcoded `BrandVariations.THERR` from Layout.tsx, socket-io-middleware.ts, and interceptors.ts to `TherrMobile/main/config/brandConfig.ts`; created `FeatureFlagContext.tsx` with Provider and `useFeatureFlags` hook)
  - [x] Integrate FeatureFlagProvider into TherrMobile App root (wrapped app in App.tsx, initialization before Layout renders)
  - [x] Add feature flag support to route configuration and navigation filtering (extended `ExtendedRouteOptions` in routes/index.tsx with `requiredFeatures` array; updated Layout.tsx route filtering to hide routes when required features are disabled)
  - [x] Create FeatureGate component and update MainButtonMenu (built `<FeatureGate feature={...}>` component for conditional UI rendering with AND/OR logic; updated MainButtonMenu.tsx to hide/show nav buttons based on flags with dynamic width calculation)
  - [x] Define HABITS-specific feature flag configuration (disable: Map, Location, Moments, Spaces, Events, generic social feed; enable: Pacts, Invites, Streaks, Consequences, Proof uploads, mandatory invite flow)
  - [ ] Add AsyncStorage persistence for runtime flag overrides (implement flag override storage for A/B testing per Phase 5 requirements; create merge logic in FeatureFlagProvider to combine defaults with overrides)
  - [ ] Add premium feature flags for HABITS monetization (define `PREMIUM_VIDEO_PROOF`, `PREMIUM_ANALYTICS`, `PREMIUM_CUSTOM_CONSEQUENCES`, `PREMIUM_HEALTH_INTEGRATIONS`, `PREMIUM_UNLIMITED_PACTS`; integrate with user subscription status from Redux)
  - [ ] Add feature flag developer tools for debug mode (create dev-only Settings screen or modal to toggle flags at runtime when `__DEV__` is true; persist overrides to AsyncStorage for testing)
- [ ] Document existing Therr features to repurpose
  - [ ] Document User Authentication & Profiles repurposing (review `users-service/src/handlers/auth.ts`, `users-service/src/handlers/users.ts`, `TherrMobile/main/routes/Login/`, `TherrMobile/main/routes/Register/`; document OAuth flows, profile fields, JWT handling; identify fields to hide/disable for HABITS; deliverable: add HABITS_AUTH_REPURPOSING.md to docs/)
  - [ ] Document Social Connections repurposing for Pacts (review `users-service/src/handlers/userConnections.ts`, `UserConnectionsStore.ts`, `TherrMobile/main/routes/Connect/`, `TherrMobile/main/routes/Invite/`; document connection request flow, database schema; propose `pacts` table schema extending connections; deliverable: add HABITS_PACTS_SCHEMA.md to docs/)
  - [ ] Document Rewards/Points system repurposing for Streaks (review `users-service/src/handlers/rewards.ts`, `userAchievements.ts`, `therr-js-utilities/constants/achievements`; document TherrCoin/AchievementTier mechanics; propose streak-based achievements; deliverable: add HABITS_STREAKS_DESIGN.md to docs/)
  - [ ] Document Check-in mechanism repurposing for Habit Check-ins (review `maps-service/src/handlers/moments.ts`, `MomentsStore.ts`, `reactions-service/src/handlers/momentReactions.ts`; document moments schema and media handling; propose `habit_checkins` table removing geo requirements; deliverable: add HABITS_CHECKINS_DESIGN.md to docs/)
  - [ ] Document Push Notifications repurposing for Habit Reminders (review `push-notifications-service/src/handlers/`, `TherrMobile/main/utilities/pushNotifications.ts`, `therr-js-utilities/constants/enums/PushNotifications.ts`; document FCM setup and notification types; propose habit-specific notification types; deliverable: add HABITS_NOTIFICATIONS_DESIGN.md to docs/) — **engagement-feature priority order covered in `docs/PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md`; habit apps get the largest lift from soft opt-in, send-time personalization, and streak-aware copy**
  - [ ] Document Real-time Updates repurposing for Pact Activity Feed (review `websocket-service/src/handlers/`, `TherrMobile/main/socket-io-middleware.ts`, `TherrMobile/main/routes/Activities/`; document Socket.IO rooms and events; propose pact-specific real-time events; deliverable: add HABITS_REALTIME_DESIGN.md to docs/)
  - [ ] Document Media Upload repurposing for Proof Uploads (review `maps-service/src/handlers/helpers/createMediaUrls.ts`, `MediaStore.ts`, AWS S3 integration; document signed URL flow and media types; propose proof upload requirements; deliverable: add HABITS_MEDIA_DESIGN.md to docs/)
  - [ ] Document Groups repurposing for Pact Management (review `users-service/src/handlers/userGroups.ts`, `UserGroupsStore.ts`, `TherrMobile/main/routes/Groups/`; document group roles, membership, and notifications; propose pact-specific adaptations; deliverable: add HABITS_GROUPS_DESIGN.md to docs/)
- [ ] Consider viability and value of implementing React Native Paper to accelerate UI development and maintenance

**Deliverable:** Clean, documented codebase ready for new features

---

### Phase 2: Core Pact Features — IN PROGRESS
**Goal:** Build minimum viable product

- [ ] Streamline user authentication & onboarding
- [x] Build "Create Pact" flow with **mandatory invite** (backend + mobile screens + PactOnboardingGuard)
- [x] Implement daily check-in mechanism (backend + CheckinButton + HabitDetail screen)
- [ ] Add photo/note proof upload (database ready, needs UI integration)
- [x] Create pact activity feed (PactsList, PactDetail, PactCard components)
- [x] Build push notification system for partner activity (socket types + notification types added)
- [x] Add basic streak tracking (StreaksStore + StreakWidget + streak helpers)

**Deliverable:** Two users can create pacts, invite each other, check in daily, see partner activity

---

### Phase 3: Viral Mechanics — PENDING
**Goal:** Build growth engine into the product

- [ ] Referral invite system (cannot be skipped)
- [ ] Shareable pact templates with unique links
- [ ] Social proof elements (success stories, leaderboard)
- [x] Android home-screen widget v1: weekly friends rank, XP, daily streak, today's check-ins, top 3 (read-only, app-pushed snapshot)
- [x] Android home-screen widget v2: live reload — background refresh every 30 min via WorkManager + headless JS, refresh on habits pushes, tap-to-refresh with an "updated N ago" label. Next: iOS WidgetKit, one-tap check-in
- [x] Android home-screen widget: Friends / Everyone board toggle, last pick remembered
- [ ] "Challenge a Friend" with pre-filled invites
- [ ] Weekly email summaries with share buttons
- [ ] Friend activity notifications to create FOMO
- [ ] Public pact directory (opt-in)

**Deliverable:** Every user action encourages friend invites

---

### Phase 4: Monetization — IN PROGRESS
**Goal:** Implement freemium model and revenue generation

- [x] Freemium paywall (5 habits free; 402 with paywall metadata past that)
- [x] Founder "free for life" unlock — $20 once, first 5,000 accounts
- [x] In-app purchase flow (Android / Google Play Billing, server-verified)
- [ ] iOS in-app purchase (StoreKit verification)
- [ ] Refund handling via Play Real-Time Developer Notifications
- [ ] Premium analytics dashboard
- [ ] Video proof uploads (premium feature)
- [ ] Custom consequences builder
- [ ] Apple Health / Google Fit integration
- [ ] Recurring subscription management

**Deliverable:** Revenue-generating premium tier

---

### Phase 5: Polish & Testing — PENDING
**Goal:** Optimize user experience and prepare for launch

- [ ] Optimize onboarding flow (reduce friction) — audit and P0 fixes landed 2026-09-30 (phone + interests stages removed from onboarding, onboarding dead end fixed, sign-in link on Landing); remaining P1/P2 redesign in [`habits/ONBOARDING_FRICTION_AUDIT.md`](habits/ONBOARDING_FRICTION_AUDIT.md)
- [ ] A/B test invite messaging
- [ ] Bug fixes and performance optimization
- [ ] Create app store assets (screenshots, video, description)
- [ ] Beta testing with 50-100 users
- [ ] Gather feedback and iterate

**Deliverable:** Polished app ready for public launch

---

### Phase 6: Launch — PENDING
**Goal:** Get first 500-1,000 users organically

- [ ] Submit to App Store & Google Play Store
- [ ] Product Hunt launch
- [ ] Post in Reddit communities (r/productivity, r/fitness, r/habittracking)
- [ ] Reach out to micro-influencers in fitness/productivity
- [ ] Personal network outreach
- [ ] Monitor metrics and iterate

**Deliverable:** 500-1,000 users with viral loop active

---

## REVENUE MODEL & PROJECTIONS

### Monetization Strategy
**Primary:** Freemium subscription — Plus, $24.99/yr or $3.99/mo (see `habits/HABITS_PAYMENT_WORKFLOW.md`)
**Secondary (Year 2+):** Corporate wellness, white-label, affiliate partnerships

### Conservative Growth Projections
- **Month 3:** 500 users (Product Hunt + initial network)
- **Month 6:** 5,000 users (viral coefficient 1.3x)
- **Month 9:** 20,000 users
- **Month 12:** 50,000 users

### Revenue Projections (Month 12)
- **Users:** 50,000
- **Premium Conversion:** 15% (industry standard: 10-30%)
- **Premium Subscribers:** 7,500
- **Price:** ~$2.08/mo blended (annual $24.99 default; $3.99 monthly) — the original $6.99 projection is superseded
- **Monthly Recurring Revenue:** ~**$15,600** at 7,500 subscribers
- **Annual Revenue:** ~**$187,000**

### Year 2 Revenue Streams
- Corporate wellness: $99-199/month per company
- White-label versions: $500-2,000/month per org
- In-app purchases: $5,000-10,000/month
- Affiliate partnerships: Commission-based
- **Potential Year 2 Revenue:** $750K - $1M+

---

## SUCCESS METRICS

### Development Phase (Weeks 1-8)
- Code deployment velocity
- Feature completion rate
- Beta user engagement (DAU/MAU ratio)
- Invite acceptance rate
- Pact completion rate

### Launch Phase (Weeks 9-12)
- Daily Active Users (DAU)
- **Viral coefficient (invites per user) - TARGET: >1.0**
- Pact completion rate (should be >70%)
- Premium conversion rate
- Day 1, 7, 30 retention rates

### Growth Phase (Months 3-12)
- Monthly user growth rate
- **Customer Acquisition Cost (should be near $0)**
- Lifetime Value (LTV)
- Churn rate (<5% monthly target)
- Revenue growth month-over-month

---

## CRITICAL SUCCESS FACTORS

### What Makes This Different from Therr Social
| Therr Social (Failed) | Friends with Habits (Will Succeed) |
|---|---|
| Need critical mass first | Works with 2 people |
| Competes with Instagram/Facebook | No direct competitor |
| Users can use alone | MUST invite friend |
| Hard to monetize (ads) | Clear premium value |
| Marketing intensive | Self-perpetuating |
| Ghost town problem | Small groups thrive |

### Non-Negotiable Design Principles
1. **Mandatory Invites:** Users CANNOT create pacts without inviting friends
2. **Simple First:** Start with core habit tracking, add complexity later
3. **Social Proof:** Show success stories, leaderboards, community wins
4. **Friction Reduction:** Make inviting friends as easy as possible
5. **Premium Value:** Free tier must work well, premium must be compelling

---

## RISK MITIGATION

### Risk 1: Users Don't Invite Friends
**Mitigation:** Make it literally impossible to use app without inviting at least 1 friend. Test messaging in beta to find what resonates.

### Risk 2: Low Premium Conversion
**Mitigation:** Start with generous free tier, introduce premium features users already want (unlimited pacts, video proof, analytics).

### Risk 3: Habit Completion Fatigue
**Mitigation:** Allow flexible pact terms (3x/week instead of daily), focus on small micro-habits, gamify with rewards.

### Risk 4: App Store Rejection
**Mitigation:** Ensure compliance with guidelines, no cash gambling in v1, clear terms of service, privacy policy.

### Risk 5: Technical Debt from Pivot
**Mitigation:** Weeks 1-2 dedicated to cleaning codebase, removing unused features, proper documentation.

---

## DEVELOPMENT PHILOSOPHY

### Working with Claude Code
- **Provide clear context:** Always reference this brief
- **Modular development:** Build features in isolated, testable components
- **Documentation first:** Document before coding
- **Feature flags:** Everything should be toggleable via config
- **Mobile-first:** Design for smallest screens first
- **Performance:** Keep app fast and responsive

### Code Quality Standards
- Follow React Native best practices
- Write self-documenting code with clear variable names
- Add comments for complex logic
- Test on both iOS and Android regularly
- Keep dependencies minimal and up-to-date
- Use TypeScript where possible

---

## NEXT STEPS FOR CLAUDE CODE SESSIONS

When starting development work with Claude Code, reference this brief and:

1. **Immediate:** Rebase `niche/HABITS-general` branch from `general` to pull in all revitalization work
2. **Phase 2:** Build core pact creation and check-in features
3. **Phase 3:** Implement viral referral mechanics (mandatory invite flow)
4. **Phase 4:** Add premium features and payment processing (Plus: $24.99/yr or $3.99/mo)
5. **Phase 5:** Polish UI/UX and optimize onboarding
6. **Phase 6:** Submit to App Store (iOS developer account needed) and update Google Play listing

---

## QUESTIONS TO ASK CLAUDE CODE

When working with Claude Code on this project, always start sessions by asking:

- "Have you reviewed the 'Friends with Habits' project brief?"
- "What phase are we currently in?"
- "What are the specific tasks for this phase?"
- "How does this feature fit into the viral growth strategy?"
- "Will this work on both iOS and Android?"
- "Does this follow our mobile-first, performance-focused approach?"

---

## KEY MANTRAS

**Remember These Always:**

1. **"No pact without a partner"** - Social accountability is mandatory
2. **"Every feature should encourage sharing"** - Viral growth is built-in
3. **"Ship fast, iterate faster"** - 8-12 weeks to launch
4. **"Free tier works, premium tier delights"** - Clear value distinction
5. **"Growth > perfection"** - Get to market, learn, improve

---

## FINAL NOTES

This project represents a strategic pivot from a failed location-based social app to a viral habit tracker with proven market demand. Success depends on:

- **Ruthless focus** on accountability mechanic
- **Mandatory social** features (not optional)
- **Rapid development** with Claude Code
- **Zero marketing spend** through viral mechanics
- **Clear monetization** via freemium subscriptions

The technology is 60% built. The market is proven. The viral mechanic is sound. Now it's about execution.

**Timeline:** Active development on `niche/HABITS-general` branch (April 2026 onwards). Branch will be rebased from `general` before continuing feature work.

---

**Document Version:** 2.0  
**Status:** Active Development — Primary Consumer Focus  
**Next Action:** Rebase `niche/HABITS-general` branch, then continue Phase 2 (Core Pact Features)
