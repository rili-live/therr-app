# Test Accounts (store review & QA)

Google Play review signs in with a real login (`rili.main@gmail.com`) and posts random text to
check that posting works. Before this existed, that text landed in real users' feeds. Test
accounts now get a flag that keeps their content away from real users while the app still works
end to end for the reviewer, and a worker purges what they leave behind.

## How an account becomes a test account

`AccessLevels.TEST_ACCOUNT` (`'user.test.account'`) on `main.users.accessLevels`. Read it only
through `isTestAccount()` from `therr-js-utilities/http`, which accepts either the forwarded
request headers or an access-levels array.

users-service grants it to every email in `TEST_ACCOUNT_EMAILS` (comma-separated, set in
`k8s/prod/users-service-deployment.yaml`). Emails are matched the way sign-up stores them, so
gmail dots and case don't matter. The flag travels in the JWT, so **it takes effect at the
account's next sign-in or token refresh**. A session that was already open keeps posting
publicly until then, and the worker's hide step covers that window.

To flag an account by hand instead:

```sql
UPDATE main.users SET "accessLevels" = "accessLevels" || '["user.test.account"]'::jsonb
WHERE email = '<normalized email>';
```

## What the flag does

The reviewer sees everything they post. Real users see none of it.

| Surface | Behaviour for a test account | Where |
|---|---|---|
| Thoughts (top level, reposts) | Created private | `users-service/src/handlers/thoughts.ts` `createThought` |
| Thought replies on anyone's thread | Hidden from non-test viewers in the details view and in feed reply previews/counts | `ThoughtsStore` `hideTestAccountReplies` |
| Shared habit check-ins | Created private; still reported as shared | `handlers/habitCheckins.ts` `shareCheckin` |
| Moments, spaces, events (create + update, incl. quick reports) | Forced private | `maps-service/src/utilities/keepTestAccountContentPrivate.ts` |
| Forums / groups (incl. group activities) | Forced private | `messages-service/src/handlers/forums.ts` |
| Open pacts | Real users never see a test account's open pact; a test account only sees other test accounts' | `PactsStore.getOpenPacts` |
| Leaderboards (live and weekly snapshot) | Excluded | `UserLeaderboardScoresStore.applyEligibilityFilters`, `LeaderboardPeriodResultsStore.closePeriod` |
| In-app notifications + push via `notifyUserOfUpdate` | Dropped when the recipient is not a test account | `users-service/src/utilities/notifyUserOfUpdate.ts` |
| Likes, direct messages and accepted connections sent over the socket | Same as above: no notification or push to a real user. websocket-service forwards the token's access levels so users-service can tell | `websocket-service/src/utilities/restRequest.ts` |
| Group message pushes | Sent only to other test accounts in the group | `users-service/src/handlers/userGroups.ts` `notifyGroupMembers` |
| User search, people you may know, contact matching, influencer pairings, suggestions after `@` (also in a shared group or pact) | Real users never see a test account. A test account still sees everyone | `UsersStore` `excludeTestAccounts` |

Test accounts can still see and notify **each other**, so a two-device review works.

## Test-user label (`main.users."isTestUser"`)

A separate, lighter thing: a boolean set once at signup so reports can tell test signups from
real users. It **changes no behaviour** and is not the access level above. A Play closed tester is
a real person who should still post publicly and pair with real users.

`createUserHelper` sets it (`users-service/src/utilities/testUserDetection.ts`) when any of these
holds:

| Source | How it is detected |
|---|---|
| Firebase Test Lab device (Google Play's pre-launch report) | The mobile app sends `isTestDevice: true` on `POST /users`, from `isRunningInFirebaseTestLab()` (Android setting `firebase.test.lab = "true"`) |
| Test Lab's Google accounts | Email ends in `@cloudtestlabaccounts.com` (covers Google sign-in on a lab device) |
| Play closed-testing testers | Email is in `PLAY_CLOSED_TESTER_EMAILS` (comma-separated, from the `play-closed-tester-emails` k8s secret), matched the way signup stores emails |

`isTestDevice` is client-reported and unverified, which is acceptable only because the label grants
and withholds nothing. An invite placeholder ignores the inviter's device and goes by its own email.
The "New User Registration" admin email adds `(test account)` to its subject and body.

Reports filter on `NOT "isTestUser"`. Accounts created before the column existed read `false`.

## Cleanup worker

`users-service/src/utilities/testAccountCleanupWorker.ts` runs 2 minutes after boot and then
every 6 hours. Each tick:

1. **Flag**: grants the access level to `TEST_ACCOUNT_EMAILS`.
2. **Hide**: sets everything the flagged accounts posted to private (covers content from before
   they were flagged).
3. **Purge**: only with `TEST_ACCOUNT_CLEANUP_ENABLED=true`. Deletes thoughts, moments, events,
   forums (their messages cascade), forum messages and the direct messages the account *sent*,
   for anything older than `TEST_ACCOUNT_CONTENT_RETENTION_HOURS` (default 48, minimum 1). Also
   deletes its reactions on moments, spaces, events and thoughts, once untouched for that long.
   Spaces are only hidden, never deleted, because other users' moments and incentives can hang
   off them.

The account itself is never deleted, and nor are its habits, pacts or check-ins (only it and
its pact partners can see those). The super admin is never cleaned up, even if flagged. Steps 2
and 3 go to the internal `DELETE /test-account-content` endpoint on maps-service,
messages-service and reactions-service, which refuses any user whose forwarded access levels lack the flag.

Logs: `Test account content cleaned up` (per service, with counts) and `Test account cleanup
failed`.

## Known gaps — #3073

Blocked (2026-12-19): users-service sends no push, email or SMS from a test account to a
non-test user. `sendEmailAndOrPushNotification` drops the send when the actor is a test account
and the recipient is not, which covers pact invites, nudges, join requests, check-in pushes and
connection-request pushes. `dispatchPactInvitation` returns `undeliverableReason: 'testAccount'`
before choosing a channel, and contact invites (`handlers/userConnections.ts`) skip the email and
SMS to people who are not on the app. Test accounts still reach each other.

Blocked (2026-12-22): notifications from likes, direct messages and accepted connections sent over
the socket; group message pushes; the test profile in search and suggestions; reactions, which the worker now purges.

A test account can still reach a real user through these. Each needs a block-or-purge decision:

- **Connection requests**: the pending row still lands in the real user's list (no push)
- **Direct messages**: the message itself is delivered live (no push); purged after the retention window
- **Likes / super-likes**: still add to the count on real content until the worker purges them
- **Space claims, space requests and corrections**: land in the admin queue. Reject anything
  from the review account.
- **Integrated (social-import) moments**: forced public
- **Uploaded media**: never removed from cloud storage

Cross-repo: the messaging automator still emails test accounts like any user. That is harmless,
but it counts them in its own metrics.

## Other leftovers found during the audit

- `SpacesStore.reassign` (account deletion) wrote the space's **primary key** instead of
  `fromUserId`. Spaces owned by a deleted account were never handed to the super admin, and
  deleting an account with two or more spaces failed on a primary-key conflict (by then its
  moments were already gone). Fixed alongside this doc; existing production rows need the
  follow-up check in `WORK_IN_PROGRESS.md`.
- `createForum` stores `isPublic: req.body.isPublic || true`, so a forum can never be created
  private by a normal user. Left as is; a test account's forum is forced private regardless.
