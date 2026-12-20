<!-- Cap: 2,500 chars. Agent maintains via memory-write instructions. -->
# Working Memory

## Active Threads
- (2026-12-19) Ads paused since 2026-11-25 (Google Ads YAMLs, 2d7c9b85b); bottleneck is invite->join +
  wk-2 retention, not traffic. Still unconfirmed: Leapd/Meta pause.
- (2026-12-09) Play listing refreshed + hi-IN/ko-KR published 2026-12-09; by-country read due 2027-01-06. Ads copy
  still says "no waitlist" — run /ad-creative.
- (2026-12-08) After the next Habits build, confirm Crashlytics drops for PhoneNumberInput getValue-null
  (53d22425b) and the findShadowNodeByTag SIGSEGV (02aa3b97e).

## Environment Notes
- Prod DB: use the prod-db skill (scripts/prod-query, read-only); never hand-roll pg scripts.
- (2026-12-11) Local Mac bash is 3.2: Claude Code refuses long one-liners (loops, arrays, nested $(...)).
  Put multi-step shell in a scratchpad script, or use python3/jq.
- (2026-12-19) Cloud session: after `npm ci --ignore-scripts`, run `npm rebuild bcrypt`, or users-service
  tests fail with MODULE_NOT_FOUND.

## Pending Decisions
