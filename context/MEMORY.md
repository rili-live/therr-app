<!-- Cap: 2,500 chars. Agent maintains via memory-write instructions. -->
# Working Memory

## Active Threads
- (2026-12-09) Play listing refreshed + hi-IN/ko-KR published 2026-12-09; by-country read due 2027-01-06. Ads copy
  still says "no waitlist" — run /ad-creative.
- (2026-11-11) Paused ads: bottleneck is invite->join + wk-2 retention, not traffic (205 accounts, 39 ever checked
  in, paired wk-4 0/22). Google Ads YAMLs PAUSED 2026-11-25 (2d7c9b85b); Leapd/Meta pause still unconfirmed.
- (2026-12-08) After the next Habits build, confirm Crashlytics drops for PhoneNumberInput getValue-null
  (53d22425b) and the findShadowNodeByTag SIGSEGV (02aa3b97e).

## Environment Notes
- Prod DB: use the prod-db skill (scripts/prod-query, read-only); never hand-roll pg scripts.

## Pending Decisions
- (decided 2026-11-26) Open-pact handoff: prefer an active partner as host, else oldest requester; host must be
  active in 7d (requesting counts); former creator + partners get a push. Open: sign-of-life misses app opens.
