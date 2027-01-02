# Work In Progress — TODO Backlog & Manual Steps

**Last Updated:** 2026-09-22 (groomed: duplicates merged, completed items deleted,
`general` ↔ `niche/HABITS-general` reconciled)
**Audience:** Developers and coding agents
**Status:** Living document — update when TODOs are resolved or added

> This is the canonical backlog of cross-cutting code TODOs and the operational
> follow-ups required after deploys. It is **not** a feature roadmap — see
> `docs/niche-sub-apps/PROJECT_BRIEF.md`, `docs/GROWTH_STRATEGY.md`, and the
> per-niche project briefs for product direction. The backlog below is sorted
> by **business value** (Tier 1 = revenue-blocking; Tier 5 = nice-to-have),
> and items within each tier are roughly ranked by **impact × effort**.
>
> **Related trackers:**
>
> - **GitHub issues** (`rili-live/therr-app`) — the *inbox* half of this backlog.
>   Work found mid-session that is out of scope for what is being built right then
>   is deferred into an issue by `/github-issues defer`, in one command. `/work-plan`
>   reads this file **and** the open issues, and de-dupes them. See
>   § The two halves of this backlog below for the cross-link convention.
> - `docs/PEER_REVIEW_FOLLOWUP.md` — narrower scope: items deferred during
>   `general → stage` peer reviews (e.g., shared-store unification, shadow→
>   enforce flips, mobile tsc baseline payoff). Use that file when the work
>   originated from a specific review's residue; use this file for
>   long-standing code TODOs and for post-deploy manual steps.
> - `therr-workspace/docs/MARKETING_ATTRIBUTION_PLAN.md` — **cross-repo**
>   (therr-app + therr-landing + GA4 config). Phased plan to make the B2B funnel
>   measurable: UTM tagging and capture, a real `purchase` event, claim-funnel
>   instrumentation, GA4 property consolidation, then the Google Analytics MCP.
>   Audited 2026-08-07; it is the concrete build-out of `docs/AUTOMATION_ROADMAP.md`
>   #7. Its Phase 2 is the same missing post-checkout hop as § 1.5 below — build
>   the two together.

---

## How to use this document

- **Coding agents:** When you start a session, scan **§ Manual Operational
  Follow-ups** for unchecked items and offer to help the user complete them.
  When you fix a TODO, remove it from this file in the same commit.
  When skills (`/quality-peer-review`, `/quality-peer-review-niche`,
  `/seo-audit`, etc.) discover a manual step required after a code deploy,
  append it to **§ Manual Operational Follow-ups** with a checkbox.
  When you find work mid-session that is real but **out of scope for what you
  are building right now**, do not widen the task and do not leave it in the
  transcript — defer it with `/github-issues defer` and keep going. One command,
  one line back. `/work-plan` picks it up next session.
- **Developers:** Use this as the prioritized backlog when you have spare
  time. Tier 1 items are the only ones that should pre-empt active feature
  work on the current niche/general branch.
- **Plausibility:** Dead-code, debug-print and duplicate TODOs have been removed.
  Everything below was confirmed plausible against the current codebase in the
  2026-09-22 grooming pass; entries older than that carry their own dates, and a
  date is not a re-verification.

---

## The two halves of this backlog

This file and the repo's **GitHub issues** are one list, split by how work
arrives:

| | This file | GitHub issues |
|---|---|---|
| **Holds** | Long-standing code TODOs, tiered by business value, plus the post-deploy steps a human must run | Work deferred out of a session, and anything that needs to be visible or assignable to someone outside one |
| **Ordered by** | Tier 1 → 5 | Not ordered. `/work-plan` assigns a provisional tier when it picks one up |
| **Written by** | A person or agent curating the backlog | `/github-issues defer`, in one command, mid-task |
| **Read by** | `/work-plan`, and anyone with spare time | `/work-plan`, and collaborators |

They are joined by a **`(#number)` suffix on the heading** of any section that
has an issue — see § 2.6.7 and § 2.6.8 for the live examples. The issue's own
`## Backlog` line names the section back. Both directions, always, or
`/work-plan` proposes the same job twice under two names.

Three consequences worth stating outright, because each is the opposite of what
you would guess:

- **A deferred issue does not need an entry here.** An issue is a complete
  record; `/work-plan` reads it directly. Requiring both would make deferral cost
  two writes and grow this file every time anyone notices anything. An issue gets
  promoted into a tier when it earns one, not on the way in.
- **Most entries here do not need an issue.** File one when someone outside the
  session needs to see the work.
- **Manual Operational Follow-ups never become issues.** They are a checklist for
  whoever holds the credentials, and their value is that they are short and in one
  place.

To reconcile the two after a drifting stretch: `/github-issues sync`.

---

# Manual Operational Follow-ups

Items that require human action — typically post-deploy, or external system
configuration that code alone cannot complete. **Coding agents should
proactively encourage the user to check off open items at the start of each
session.** Skills with `Manual Steps Required After Deploying` output should
append new items here rather than only printing them once.

## Blocked connections, deactivated API keys, phone lookup (added 2027-01-01, #3972, #3901, #3955)

- [ ] (2027-01-01) After users-service and api-gateway deploy, with two connected throwaway accounts A and B, A's profile private: A blocks B. B sees A's profile as a stranger does, without last name or badges. After A unblocks B, both are back. Installed apps need no update.
- [ ] (2027-01-01) On the same deploy, with a throwaway account that has an API key: deactivate the account and wait 5 minutes, because the gateway remembers a key that long. A request with the key answers 401. Sign in again, and the same key works.

## Notification click reviews (added 2026-12-31, docs/niche-sub-apps/habits/HABITS_NOTIFICATION_VARIETY_PLAN.md) (#3976)

The plan switches nothing on until the review before it is recorded in its § 7. Until the queue keeps sent
rows for longer than 30 days (#3977), a review that is more than a day or two late loses data for good.

- [ ] (2026-12-31) On an Android phone with Friends with Habits, tap the New Year push. Then check that its `main."notificationQueue"` row (dedupe key `seasonal:new-year:…`) has an `openedAt`. Nobody has confirmed that this kind of push records taps. If it doesn't, the reviews undercount it.
- [ ] (due 2027-01-25) **Baseline review, real users only.** Run `npm run db:query -- --file docs/niche-sub-apps/habits/queries/notification_review.sql`, fill in the first row of § 7, and add the two switched-off counts from § 6.
- [ ] (due 2027-02-22) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-03-22) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-04-19) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-05-17) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-06-14) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-07-12) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-08-09) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-09-06) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-10-04) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-11-01) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-11-29) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.
- [ ] (due 2027-12-27) Click review: same steps, new row in § 7, with a keep, rewrite, retire or "not enough data" decision for each series.

## Badges on a friend's profile (added 2026-12-31, #3965)

- [ ] (2026-12-31) After users-service **and** api-gateway deploy (both halves are needed), with two connected throwaway accounts in Friends with Habits: make one profile private and give it at least one badge. The other account sees that badge on the profile's Achievements tab. Disconnect them: the badge is gone. Then, on a public profile with a badge for a habit to break ("First Day Free" after one check-in), a stranger sees the other badges but not that one. No app release is needed.

## The phone step of a new profile (added 2026-12-31, #3957, #3958)

- [ ] (2026-12-31) After the client-web deploy: on therr.com, sign up with a throwaway account and enter a real US or Canadian number on the profile form. The page asks for the code from the text message (it used to move on to Explore before that). With a second account, leave the number empty: the profile is saved and Explore opens without an error.
- [ ] (2026-12-31) **On an Android device or emulator, and an iPhone or simulator if one is at hand, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic with the real phone library, but nobody has tapped through it. (a) Both apps, phone sign-up: enter a valid number, tap Send code, then Change number: the number is still in the field, readable in the light and dark themes. (b) Same place: pick another country with the flag. The field keeps only the new dialing code and Send code turns gray. (c) Therr only (Friends with Habits has no phone step in its profile flow): on the phone step of a new profile, enter a valid non-US number, go back one step and return: the number and its flag are still there, and Verify uses that number.

## Refused Google and Apple sign-ins (added 2026-12-31, #3883)

- [ ] (2026-12-31) After the client-web deploy: open the therr.com login page, choose the Google account, and block the request to `/users-service/auth` in the browser's developer tools. A red message says there is a connection error, and the Google button is back.
- [ ] (2026-12-31) **On an Android device or emulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, not the look. The message for a Google or Apple account without a verified e-mail is long for a toast, which cuts off after three lines. The two forms also keep it on screen; the first sign-up screen has only the toast, for four seconds. In a debug build, make `buildSSOUserDetails` answer `null` and tap Continue with Google on the sign-in and sign-up screens, in es and fr-ca: the whole text can be read, in light and dark. Then restore the function.

## Per-visitor rate limits (added 2026-12-24, docs/CLOUDFLARE_CDN.md → Real Client IP, #3674)

- [ ] (2026-12-24) After the api-gateway deploy: in Honeycomb (`therr-api-gateway`), check that `request.ip` shows visitors' addresses and `request.peerIp` shows Cloudflare's. If both still show Cloudflare's, the ingress is dropping `CF-Connecting-IP`.

## Deleting an account keeps shared habits (added 2026-12-25, #3728)

- [ ] (2026-12-25) After users-service deploys: with two throwaway production accounts, create a pact, accept it and check in on both. Delete the account that created the pact. The other account still shows the habit, its check-in and its streak, and the pact has no error when opened. Check that the migration `20261225000001_habits.handedOverAt` ran: until it does, the referral progress screen fails.

## Leaving a pact or challenge that passed to you (added 2026-12-25, #3730)

- [ ] (2026-12-25) After users-service and push-notifications-service deploy: with three throwaway accounts, A starts a pact and a challenge on the same habit and B, then C, join both. Delete A. B gets "You host this pact now" and "You host this challenge now", and C gets "Your pact has a new host". B abandons the pact: it goes on, and C reads "Your pact partner left".
- [ ] (2026-12-25) **On a device or simulator, before approving a Friends with Habits release that carries this (`/quality-peer-review-niche`), and after users-service deploys.** Unit tests cover the logic, but nobody has tapped through it. Continue with B and C above: (a) B opens the challenge and sees "Leave challenge" above "End challenge", both readable without running into each other or the tab bar, in the light and dark themes and with large text; (b) Leave asks "Leave this challenge?" and returns to the previous screen, and C now sees "End challenge" only; (c) someone who started a challenge still sees only "End challenge".

## Feeds for Google Play's test devices (added 2026-12-25)

- [ ] (2026-12-25) After the api-gateway deploy and the next Play upload of either app: in Honeycomb (`therr-api-gateway`), count status 400 on `/v1/reactions-service` where `validation.parameters` = `x-userid`. It should be 0. It was 179 in the last hours of 2026-12-24, nearly all from Google Play's test devices.

## Handing a pact to another member, and warning a quiet host (added 2026-12-28, #3871, #3872)

- [ ] (2026-12-28) After users-service, api-gateway and push-notifications-service deploy: check that the migrations `20261228000001_habits.pacts.hostWarnedAt` and `20261228000002_habits.pact_members.invitedByUserId` ran. Until the second does, handing over a pact fails (nobody has the button yet). The digest's pact invite reminders, inviter prompts and invite e-mails also fail and are logged, and go out on the next run after it (#3918). Until the first does, the daily digest logs "failed to read the open pacts that may soon pass on" and sends no warnings; the join-request emails still go out.
- [ ] (2026-12-28) Same deploy (#3906): a pact that passes on before `20261228000002` has run doesn't keep its former host's invites, so run the migrations promptly. The same goes for pacts that passed on before this deploy: who hosted them was never stored, so nothing can put those right.
- [ ] (2026-12-28) A week after the deploy: in the digest's `joinRequestEmails` counters, `warningErrors` is 0. `pactsWarned` can stay 0 for a while, because it needs an open pact with someone waiting on a host quiet for 5 days.
- [ ] (2026-12-28) With the Friends with Habits release that has "Hand over pact", on a device with three throwaway accounts: A starts a pact, B and C join. A hands it to B. The dialog says when each was last active. A stays in the pact, now as a member. B gets a push naming A, and C one naming B. Tapping either opens the pact, and B can now remove C.
- [ ] (2026-12-28) When the Friends with Habits release with "Hand over" has been live for a few weeks: add handing the pact over to the warning email's ways to keep it running (`emails.pactJoinRequest.warningHowToKeep`, three locales). It was left out because older apps have no such button.

## Photos on private posts (added 2026-12-22, #2840)

- [ ] (2026-12-22) After the next Friends with Habits release: post a goal set to private with a photo, then open it
      from the Journal. The photo shows on the post. Repeat with a public goal.

## Details cache serves signed-out callers only (added 2026-12-24)

- [ ] (2026-12-24) After api-gateway deploys: open one of your own private moments in the Therr app, then open its link in a private browser window within 5 minutes. The signed-out page must not show the moment.

## Live connection notifications (added 2026-12-25, #3724)

- [ ] (2026-12-25) After users-service and websocket-service deploy, with two accounts in the same app: open the notification list on both, send a request from A and accept it on B. "… accepted your connection request" appears on A without a refresh, once, in A's language.

## Leaving a pact that grew from two people (added 2026-12-25)

- [ ] (2026-12-25) After users-service and push-notifications-service deploy, with three accounts in Friends with Habits: start a pact between two, add the third and let them accept, then tap Abandon Pact as the first partner. The pact is still running for the other two. Then end it as the creator: the third account gets "Your group pact ended".
- [ ] (2026-12-25) After users-service deploys, and before posting the January challenge (#3279): join a challenge from its link with an account that has no pact with its creator, then open Friends with Habits. The habit is on the dashboard and under My Habits, and can be checked in.

## Inviting a friend to a habit you already track, at the free limit (added 2026-12-25)

- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this (`/quality-peer-review-niche`), and after users-service deploys.** Unit tests cover the logic, but nobody has tapped through it. With a free account that tracks 3 habits: open one of them, invite a friend to it, and pick a connection. The review step shows no "free limit" notice, Send creates the pact, and the paywall doesn't open. Then start a fourth habit from the wizard: the notice and the paywall still show. Until both are out, Send opens the paywall as before; only "Invite with a link" starts working with the server alone.

## A push tapped while the same kind of screen is open (added 2026-12-25, #3745)

- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. With an account in two pacts, A and B, and a second account to trigger the pushes: (a) open A, put the app in the background and tap a push about B: B loads, and Back returns to where you were before A; (b) open A's chat, type without sending and tap a chat push from B: B's name and messages show, the box is empty, and a message you send lands in B; (c) open A and tap a push about A: it refreshes in place, without a blank screen; (d) follow "continued as" on a renewed pact, and renew one: the next cycle opens with no "Pact not found"; (e) repeat (a) with two habits, and with two challenges.

## Habits screens that open before their data (added 2026-12-29, #3945, #3946, #3948)

- [ ] (2026-12-29) **On an Android device or emulator, before approving a Friends with Habits release that carries this (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has looked at the loaders or the "Try again" screens. Use a slow network (the emulator's "EDGE" profile) and clear the app's data before (a) and (b), so nothing is stored. (a) Sign in, close the app and tap a check-in push: the chameleon shows, then the habit, with its name in the header and never "Habit not found"; (b) tap a pact invite push: "Loading your pacts…" shows, then the invite, never "No pacts yet"; (c) open the Journal on an account with entries: the loader stays until they arrive, never "Nothing here yet"; (d) repeat (a), (b) and (c) in airplane mode, in light and dark theme: the message and "Try again" are readable, and the button loads the screen once you are back online; (e) tap "Pause" on a streak push after clearing data: the pause dialog opens on the habit.

## A message push tapped while another conversation is open (added 2026-12-25, #3748)

- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. With one test account signed in, and two others to send messages: (a) open the chat with A, type without sending and tap a push from B: B's name and messages show, the box is empty, and a message you send reaches B and not A; (b) with a half-typed message to A, tap a push from A: the text is still there; (c) in Therr, repeat (a) with two groups, and check that Back leaves the chat instead of returning to the first group, and that new messages in the second group arrive live; (d) with the keyboard open when you tap the push, the message box still sits above the keyboard afterwards; (e) in Therr, open a group from a push, tap a member, tap Message, and go back twice: the group's name is still in the header and new messages arrive live.
- [ ] (2026-12-25, PR #3762) **On an Android device or emulator, before approving a Friends with Habits release that carries this (`/quality-peer-review-niche`).** Screens are frozen once two others are on top. (a) Dashboard → a pact → its chat → back twice: the dashboard's refresh spinner stops. (b) Open a habit, go two screens deeper and come back, then flip a notification switch: the spinner turns back into the switch. (c) Do the same with a pact, then abandon it: the screen closes.

## A push or link opened while another post is on screen (added 2026-12-25, #3752)

- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. (a) Open a thought, type a reply without sending, put the app in the background and tap a push about another thought: the second one shows with its own replies, and the box is empty; (b) in Therr, open a moment, then a link to another moment from outside the app: the second one's photo, text and header title show; repeat with an event and a space; (c) tap a push about the item already on screen: it stays as it is, with no blank screen; (d) like a moment and an event from their own screens: the screen doesn't reload; (e) delete your own thought: you still leave the screen.
- [ ] (2026-12-25, #3763) **On an Android device or emulator, before approving a Friends with Habits release that carries this (`/quality-peer-review-niche`).** Open Add members, the pact wizard, the first check-in and a badge, go two screens deeper where the screen allows it, and come back: loading spinners stop, and the wizard still lists the people found in your contacts.

## A post or reply that fails to send (added 2026-12-25, #3764)

- [ ] (2026-12-25) **On an Android device or emulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. (a) Open a thought, type a reply, turn on airplane mode and tap Send: the keyboard closes, the error is readable, and the text is still in the box; turn airplane mode off and tap Send: the reply shows once and the box is empty; (b) post a new thought (a goal in Friends with Habits) in airplane mode: an error shows and Post works again without editing the text; (c) in Therr, do the same with a moment and an event that have a photo: "Image Upload Failed" shows, the form keeps the photo and text, and it posts once you are back online; (d) repeat (c) without a photo, and from the second step where you pick a nearby space.

## Pressing a tagged @username (added 2026-12-25, #3754)

- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. In a direct message, a group chat and a thought: (a) press `@Name` typed with a capital: the profile opens; (b) press a tag for a name nobody has: "User Not Found" shows, also with the keyboard open, readable in the light and dark themes; (c) press a tag in airplane mode: a connection error shows, not "User Not Found"; (d) a long-press that starts on a tag in a direct message still opens the reactions.
- [ ] (2026-12-26) **On a device or simulator, before approving a Friends with Habits release that carries #3755 (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. In pact chat, on your own message, a partner's message and a check-in note that each hold `@Name` and a web address: (a) press the tag: the profile opens, and Back returns to the chat; (b) press the web address: the browser opens; (c) hold the tag, then the address: the reactions open, and nothing else happens on release; (d) both are readable in the light and dark themes and with large text. Then open a habit, tap a day whose note holds a tag, and press it: the sheet closes and the profile opens. With a name nobody has, "User Not Found" shows above the sheet, which stays open. Also hold a tag in a direct message, in either app: the reactions open.
- [x] (2026-12-25) Before users-service deploys, count usernames the new rules affect (`prod-db` skill, main.users): `SELECT count(*) FILTER (WHERE "userName" <> lower("userName")) AS mixed_case, count(*) FILTER (WHERE lower("userName") !~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$') AS untaggable FROM main.users;`. Profile and tag lookups now search in lowercase, so a mixed-case name would stop being found: lowercase those rows first. If there are any, first list names that differ only in case (`SELECT lower("userName"), count(*) FROM main.users GROUP BY 1 HAVING count(*) > 1;`): lowercasing both fails on the unique index, so decide per person. People whose name has a misplaced period (#3780) or a character like a hyphen or a space (#3781) keep it, but can't be tagged until they change it, and `@a..b` still tags `a`. _(Counted 2026-12-26: of 2,934 usernames none has a capital and none differ only in case, so nothing to lowercase. 140 can't be tagged and keep their name.)_
- [ ] (2026-12-25) When `general` is merged into `niche/HABITS-general`: keep `mentionedUserNotFound` under `alertTitles` and `alertMessages` in all three mobile dictionaries. They conflict because the niche copies are indented differently, and the parity check passes when all three lose a key.

## Being told you were tagged in a chat (added 2026-12-26, #3761)

- [ ] (2026-12-26) **Deploy push-notifications-service, users-service and websocket-service, in any order.** Until all three run the new version, a tagged member gets the usual chat push.
- [ ] (2026-12-26) **On an Android phone or emulator and an iPhone or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`), and after the deploy above.** Unit tests cover the logic, but nobody has tapped through it. With accounts A, B and C: (a) in a group chat A tags B: B gets one push, "A mentioned you in <group>", C gets the usual one, and B's push opens the group's chat, with the app open, in the background and closed; (b) B's in-app row says the same, with the names and "mentioned you" highlighted in English, Spanish and French, and opens the chat; (c) B mutes the group and A tags B again: nothing arrives; (d) in Friends with Habits, A sends B two pact messages without a tag, then one with: two pushes, and the second says "A mentioned you: …" and opens the pact chat (it comes about 15 minutes after the first, because queued pushes are spaced; B must not open the chat before then); (e) the same with the chat open on B's phone: no push.

## Being told you were tagged (added 2026-12-26, #3760)

- [ ] (2026-12-26) **Deploy push-notifications-service before or together with users-service.** An older push service doesn't know the new type, so the push is lost. The in-app notification is saved either way. Then, with two throwaway accounts, tag one from the other in a public post: one push and one in-app notification arrive.
- [ ] (2026-12-26) **On an Android phone or emulator and an iPhone or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`), and after the deploy above.** Unit tests cover the logic, but nobody has tapped through it. With accounts A and B: (a) A tags B in a public post: B's push opens that post, with the app open, in the background and closed; (b) A replies to someone else's public post and tags B: the push and the in-app row open the post that was answered; (c) A tags B in a private post: B gets nothing; (d) the in-app row reads "A mentioned you in a post", with the name and "mentioned you" highlighted, in English, Spanish and French; (e) in Settings, Manage Email Settings, "Push Preferences" is below the e-mail switches and readable in the light and dark themes and with large text. Turn mentions off, save, leave and come back: it is still off, and A's next tag gives B the in-app row but no push.
- [ ] (2026-12-26) When `general` is merged into `niche/HABITS-general`: `ManageNotifications.tsx` and the three mobile dictionaries conflict, because Friends with Habits already has a "Push Preferences" section. Keep one section and one `pageHeaderPushSettings`, and put the mentions switch in that section, outside anything that only shows for habits.

## Suggestions while typing @ (added 2026-12-26, #3758)

- [ ] (2026-12-26) **Deploy api-gateway and users-service before releasing a mobile build with this change.** Until then the app asks a route that isn't there, and no list opens.
- [ ] (2026-12-26) **On an Android phone or emulator and an iPhone or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`), and after the deploy above.** Unit tests cover the logic, but nobody has tapped through it, and the cursor and the keyboard can't be checked without a device. In a new post, a reply, a repost with a comment, a direct message and a group chat, with the keyboard open: (a) type `@`: the list opens and the keyboard doesn't cover it; (b) one tap on a row inserts the name, the keyboard stays open, and what you type next lands after the space; (c) put the cursor in the middle of a sentence, type `@` and two letters, and pick someone: the rest of the sentence is still there, and the cursor is behind the name; (d) type an e-mail address: no list; (e) in the group, only members are listed; (f) in airplane mode no list opens, and typing and sending work as before; (g) the rows are readable in the light and dark themes and with large text, and TalkBack or VoiceOver reads "Tag" and the name. (h) on an iPhone, pick someone in a direct message and in a reply and send at once: the box is empty, and typing starts at the beginning. In the new post and repost boxes, also check on a small phone that the text box and at least one row show above the keyboard.
- [ ] (2026-12-28) **On a device or simulator, before approving a Friends with Habits release that carries pact chat suggestions (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. (a) In pact chat with the keyboard open, type `@`: only the pact's active members are listed, a private one too, the keyboard doesn't cover the list, and picking someone and sending works. (b) Open the profile of a private person you aren't connected to: `@username` with "Profile is Private" under it. Open a public profile and a connection's: the real name, without that label. (c) Pact details show `@username` under each member's name.

## Blocking and reporting someone (added 2026-12-26)

- [ ] (2026-12-26) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`), and after users-service deploys.** Unit tests cover the logic, but nobody has tapped through it. With two throwaway accounts: (a) report the other one: "User Report Sent" appears and the profile stays open; (b) block them: "User Blocked" appears and the profile closes, to the map feed in Therr and to the previous screen in Friends with Habits; (c) in airplane mode, both show an error and the profile stays open, with the button usable again.

## Blocked people in group chat (added 2026-12-28, #3856)

- [ ] (2026-12-28) **Deploy websocket-service before a mobile release that carries this.** Live group messages name their sender only from that deploy on. Until then a blocked person's new message still shows, and is gone once the chat is opened again.
- [ ] (2026-12-28) **On a device or simulator, before approving a Therr mobile release that carries this (`/quality-peer-review`), and after that deploy.** Unit tests cover the logic, but nobody has seen the chat with someone blocked. With three throwaway accounts A, B and C in one group: (a) A blocks B, then B's earlier messages are gone from A's group chat and C's are still there; (b) with A's chat open, B and C each send a message, and A sees only C's; (c) with more than a page of messages from B on top, A's chat still loads C's older ones; (d) A unblocks B, and B's messages are back; (e) C sees everything throughout, and a live message shows the right name and opens the right profile when pressed. The group page on therr.com should do the same for (a), (b), (c) and (d); there (c) is when B wrote the newest 50 or more messages (#3919).

## Blocked people in the "Your Groups" list (added 2027-01-01, #3896)

- [ ] (2027-01-01) After messages-service deploys, with three throwaway accounts A, B and C in one group: C writes, then B writes, then A blocks B. A's "Your Groups" shows C's message, and B's doesn't count as unread. After A unblocks B, B's message and the count are back. Installed apps need no update.

## Unblocking someone (added 2026-12-28, #3790)

- [ ] (2026-12-28) **Deploy users-service and api-gateway before a mobile release that carries this.** Without the new routes, Settings → Blocked People shows "We couldn't load this list". `npm run gateway-routes:check` says whether they are on `main`.
- [ ] (2026-12-28) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`), and after that deploy.** Unit tests cover the logic, but nobody has seen the new screen. With two throwaway accounts, block one from its profile. Then: (a) Settings → Privacy Settings shows "Blocked People", and the list shows that person with an Unblock button, readable in the light, dark and retro themes, with large text, in Spanish and French, and with a long name; (b) Unblock shows a toast and removes the row, and "Nobody is blocked" appears; (c) their direct messages and posts are visible again after a refresh; (d) in airplane mode the screen offers Retry, and a failed Unblock keeps the row; (e) the last row is not hidden behind the bottom menu.

## Your own message bubbles (added 2026-12-26, #3786)

- [ ] (2026-12-26) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** A unit test checks the contrast of both brands' colors, but nobody has looked at it on a screen. Send a direct message that holds `@Name` and a web address, and have the other person send one too. In the light and dark themes, and retro in Therr (Friends with Habits doesn't offer it): (a) the text, the tag, the address and the time are readable in both bubbles; (b) the tag and the address are bold and underlined, in the same color as the text; (c) in Friends with Habits, check the same in pact chat. The dark theme matters most there: your own text is now white on plum.

## Requests that never get an answer (added 2026-12-25, #3770)

- [ ] (2026-12-25) **On an Android device or emulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** An API request now fails after 25 seconds without an answer (`REQUEST_TIMEOUT_MS` in `TherrMobile/main/interceptors.ts`); one that has to wait for a token refresh can take longer. Unit tests run it on React Native's own fetch classes, but nobody has tried it on a phone. Against a local stack: (a) freeze the gateway so connections open and nothing answers (`kill -STOP <gateway pid>`; `kill -CONT` to resume), then post a thought: after about 25 seconds an error shows, the text is still there, and Post works again once the gateway runs; (b) the same on Forgot Password and on the first two onboarding steps: each shows "Connection error"; (c) with the gateway frozen, open a screen that was loaded before: its content stays; (d) with the gateway running and the emulator network set to EDGE, sync contacts (load a few thousand test contacts first, a handful proves nothing) and open the map: both still finish.

## Saving a journal entry again (added 2026-12-26, #3818, #3819)

- [ ] (2026-12-26) **On a device or emulator, before approving a mobile release that carries this (`/quality-peer-review-niche`), and after users-service deploys with its migrations.** Low risk: no layout changes. Unit tests cover the logic, but nobody has tapped through it. In Friends with Habits, against a local stack: (a) write a journal entry, let the request reach users-service but not its answer (for example, `kill -STOP <gateway pid>` right after tapping Save, wait for the error after about 25 seconds, then `kill -CONT`), change a word and tap Save again: the journal lists the entry once, with the new text, also after a pull to refresh; (b) add a photo to a check-in and stop users-service before tapping Save: the error says the check-in couldn't be saved, not the photo. In airplane mode, it says the photo couldn't be uploaded.

## Onboarding when the connection fails (added 2026-12-25, #3774)

- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. (a) In Therr, sign up, turn on airplane mode before the interests load, and go to that step: it says they couldn't be loaded, with Retry and "Skip for now", readable in the light and dark themes; Retry back online shows the list, and Skip goes to the picture step; (b) in both apps, on the picture step, let the photo upload and then stop the gateway so that saving it fails: "Photo Not Saved" shows and the preview goes back to the old picture; (c) in Therr, with an account that has chosen interests, open the app in airplane mode and go to the feed: it stays there and doesn't open Content Settings.
- [ ] (2026-12-25) When `general` is merged into `niche/HABITS-general`: in `CreateProfile/index.tsx`, `onSkipInterests` must call `this.advanceFrom('interests')` instead of setting the `picture` stage. It merges without a conflict, so check it in `/quality-peer-review-niche`. Then: Finish your profile → Interests in airplane mode → Skip returns to the checklist.

## A pact invite sent twice (added 2026-12-25, #3773)

- [ ] (2026-12-25) After users-service deploys, with two test accounts in Friends with Habits: invite the second to a new habit, then send the same `POST /v1/users-service/habits/pacts/bulk-invite` body again within 5 minutes (for example with curl). The answer is a 200 with the first pact's id, and the second account has one invite, one push and one notification. Then invite a third account to the same habit: that makes a new pact.

## Photo uploads that storage refuses (added 2026-12-25, #3767, #3768)

- [ ] (2026-12-25) **On an Android device or emulator (and an iPhone if one is at hand), before approving a mobile release that carries this, Therr (`/quality-peer-review`) or Friends with Habits (`/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. A photo upload now fails unless storage accepts it, so check that good ones still pass: (a) in Therr, post a moment with a photo as public, then one as private: both show their photo; (b) the same for an event, a space, a new group and a drop, and change your profile picture; (c) in Friends with Habits, add a photo to a check-in: it saves and the photo shows; (d) in airplane mode, save a group with a photo: "Image Upload Failed" shows and the button stops spinning; (e) on a slow connection, tap Next on a moment with a photo and pick a nearby space at once: Submit stays off until the draft is saved, then posts one moment; (f) reply to a thought while online: the reply shows once and the box is empty.

## Saving a check-in with a photo again (added 2026-12-27, #3820)

- [ ] (2026-12-27) **On a device or emulator, before approving a mobile release that carries this (`/quality-peer-review-niche`).** Low risk: no layout changes. Unit tests cover the logic, but nobody has tapped through it. In Friends with Habits, against a local stack: add a photo to a check-in and stop users-service before tapping Save, so an error shows. Start it again and tap Save. The check-in saves with its photo, and the maps-service log shows one signed upload URL for the two tries. Then repeat it, but swap the photo between the tries: the new photo is the one saved.

## A pact ends for someone who archived the habit (added 2026-12-26, #3742)

- [ ] (2026-12-26) After users-service deploys, the next time a pact ends whose member archived the habit in its last week: both members get "pact ended" with Renew, not "Cycle N started". Read-only check in production: `habits.pacts` has no row whose `"renewedFromPactId"` is that pact.

## Renewing a pact on an archived habit (added 2026-12-25, #3739)

- [ ] (2026-12-25) After users-service deploys, with a test account in Friends with Habits: archive a habit whose pact has ended, then tap Renew on that pact. With a free slot, the habit is back on the dashboard. At the free limit, no pact is created: installed builds show a message about the limit, and builds with #3743 open the upgrade screen.
- [ ] (2026-12-25, #3743) **On a device or simulator, before approving a mobile release that carries this (`/quality-peer-review-niche`), and after users-service deploys.** Unit tests cover the logic, but nobody has tapped through it. With a free account that tracks 3 habits and has a pact on a fourth, archived habit: (a) once the pact has ended, tap Renew on the dashboard, on the pact and on the push: each opens the upgrade screen, and closing it leaves you on the dashboard or the pact; (b) tap Start New Cycle on the "pact ends soon" push: after closing the upgrade screen, the pact shows Renew next to Abandon Pact, and it works after archiving another habit; (c) tap Accept on the push of an invite to a new habit: the upgrade screen, then the pact with Accept still there. Repeat (b) with the app closed.

## Missed days a pact covered, and changed targets (added 2026-12-26, #3803, #3802, #3805)

- [ ] (2026-12-26, #3803) After users-service deploys, with a pact of three on a daily habit: let one member with a running streak and no freezes left skip a day on which the other two check in. The day after, that member's habit card still shows the streak, and checking in continues it.
- [ ] (2026-12-26, #3802) In the same deploy: in the morning, US time (the change is stamped with the UTC date), change a pact habit to daily and don't check in that day. The next morning the partner gets no "missed a day" push. Skip the next day too, and the partner gets one.
- [ ] (2026-12-27, #3802) After users-service deploys, with two test accounts in a pact on a daily habit: pause the habit on one and don't check in. The next morning the other gets no "missed a day" push. Resume, skip a day without pausing, and the push comes the morning after.
- [ ] (2026-12-26, #3805) After users-service deploys, with a test account that has no freezes left and a 3x per week habit with a running streak: check in only once in a week. From the next Monday the habit's card shows no running streak, and checking in starts at 1. Before the deploy the card kept the old number until that check-in.
- [ ] (2026-12-28, #3843) After users-service deploys, with two test accounts in a pact on a daily habit: let one with a running streak and no freezes left skip a whole day. The day after, the other account sees 0 for that member on the pact card and on the pact's screen, the same as that member's own habit card. Installed apps need no update.
- [ ] (2026-12-27, #3815) After users-service deploys, with a pact of three on a daily habit, and no missed day before: check in on two accounts before the third account's evening. The third gets no "last chance" push that evening, and its streak doesn't show as at risk. The next day its streak still stands. In the queue, that push is skipped with the reason `streak-not-at-stake`.
- [ ] (2026-12-27, #3807) In the same deploy, with a test account that has a running daily streak and exactly one freeze: skip a day. The next morning's reminder must not say a freeze has your back.
- [ ] (2026-12-27, #3833) The day after users-service deploys: the `Habits daily digest completed` log line carries `nudgesLeftToHourlyPass`, and it is above 0 if anyone in East Asia or Australia had a reminder due. Those users each have one `checkin-nudge:<their date>` row in `main."notificationQueue"`, created around 04:00 their time. No row at all means the hourly pass didn't reach them. To roll back, set `HABIT_HOURLY_MORNING_PASS_ENABLED=false`.
- [ ] (2026-12-28, #3835) From the second day after users-service deploys: in the `Hourly morning pass complete` log lines, `hourlyMorningPass.dayTwoQueued` is above 0 on a day after someone in East Asia or Australia with a device made their first check-in. Each has one `retention:day-two` row in `habits.onboarding_messages`, and their `checkin-nudge:<date>` row in `main."notificationQueue"` carries `messageVariant: day-two` for the day after that check-in. With few new people there, 0 for days is normal: count the first check-ins before calling it broken.
- [ ] (2026-12-28, #3837) In the same deploy: `hourlyMorningPass.dayTwoEmailed` in the `Hourly morning pass complete` log lines is above 0 on a day after someone in Japan, Korea, eastern Australia or New Zealand without a device made their first check-in. Their `retention:day-two` row in `habits.onboarding_messages` has the channel `email` and was created between 08:00 and 10:00 their time. As above, count the first check-ins before calling a 0 broken.
- [ ] (2027-01-02, #3839) After users-service deploys, for a week: find `Error sending email` in the users-service logs. For each one that came from a Habits digest or hourly pass and that SES refused (throttled, paused, rejected), the run counts it under `errors`, not `emailed`, and the person's e-mail arrives on the next run if the message is still due then. `error.httpStatusCode` on the line is 4xx for a refusal. Not tried again: the solo-week reminder, and a "Day 2" refused in the daily run or at 09:00, because the next run is on day three. No such lines means SES refused nothing, which is fine. `failed to give back the claim of a refused email` should never appear.
- [ ] (2026-12-28, #3845) In the same deploy, with two test accounts in a pact on a daily habit: deactivate one (Settings, manage account) and don't check in on either. The next day the deactivated account gets no push or e-mail, and the other gets no "missed a day" push about it. Anything already queued for it shows in `main."notificationQueue"` as `skipped` with `lastError` `account-deactivated`. Sign in again on the deactivated account: it is active, and reminders start again (#3849). Repeat with an account that signs in by text message; that one needs the api-gateway deploy too.
- [ ] (2026-12-28, #3850) In the same deploy, with two test accounts: deactivate one, then invite it to a pact and nudge it from the other. It gets no push, e-mail or text message, and the nudge says it couldn't reach them. Sign in again on the deactivated account: the invitation is in the app.
- [ ] (2026-12-29, #3922) After users-service deploys, count the duplicate achievement rows left from before the fix, with the `prod-db` skill: `SELECT "brandVariation", COUNT(*) FROM (SELECT "userId", "brandVariation", "achievementId" FROM main."userAchievements" GROUP BY 1, 2, 3 HAVING COUNT(*) > 1) d GROUP BY 1`. New ones can't form from overlapping awards, but old ones stay: the spare row can show as unfinished forever, or be claimed a second time. If there are any, merge them, then add a unique index on (`userId`, `brandVariation`, `achievementId`), built `CONCURRENTLY`. If there are none, only the index is left.
- [ ] (2026-12-29, #3859) After users-service deploys, with a test account that has a fixed-weekday habit with one freeze and a daily habit with none, both on running streaks: miss the weekday habit on a day you do the daily one, then the next day, when only the daily one is due, do nothing. The day after, the overall streak is 0 and the weekday habit still shows its streak and its freeze. Checking in on it uses the freeze and the streak goes on.
- [ ] (2026-12-29, #3880) After users-service and api-gateway deploy, with one test account signed in to Therr and to Friends with Habits: deactivate it in one app. Both apps ask you to sign in at their next request. Signing in again on either makes the account active. Installed apps do this too; the new wording and the immediate sign-out need an app release. Accounts deactivated before this deploy are signed out at their next token refresh, within 7 days.
- [ ] (2026-12-28, #3893, #3885) **Before approving the Friends with Habits release that carries this** (`/quality-peer-review-niche`), look at two screens on an emulator or a phone, in light and dark. Tests cover the logic, not the look. (1) Weekly recap, for a week with a rest day and a missed day: the rest day is a grey dash with no ring, the missed day an empty ring, and TalkBack reads "rest day". (2) Pacts, "Waiting on friends": nudge someone who can't be reached. The message gives no reason, and the button on that row changes from "Send Nudge" to "Invite Someone Else" and fits in en-us, es and fr-ca.
- [ ] (2026-12-29, #3898) **Before approving the Friends with Habits release that carries this** (`/quality-peer-review-niche`), open this week's recap on an emulator or a phone before checking in, in light and dark, on a day after a missed one (from last week's recap, tap "Later week"). Tests cover the logic, not the look. Today has a ring in the brand colour, yesterday the faint ring of a missed day, and TalkBack reads "today, not checked in yet" for today. After a check-in and a refresh, today is filled.
- [ ] (2026-12-28) After users-service deploys, sign in with an existing account through Google (Android and therr.com), Apple (iOS) and Facebook (dashboard). Each opens the same account as before, and no second account is created.
- [ ] (2026-12-28, #3882) In the same deploy: sign in to the dashboard with a Facebook account and decline the e-mail permission. The message says Facebook didn't share a verified e-mail address, not that the username or password is wrong.
- [ ] (2026-12-28) In the same deploy (users-service and api-gateway), with a throwaway Google address: sign up by e-mail and password, don't use the link in the e-mail, then sign in with Google. You get in, and the password no longer works. Sign in with Google again on a second device: the first one stays signed in.
- [ ] (2026-12-28, #3832) After users-service deploys, with a pact of three on a daily habit: on its last day, let two members check in and the third, with a running streak and no freezes left, skip. After the pact has ended or continued as a new cycle, the third member's card still shows the streak, and checking in continues it.
- [ ] (2026-12-28, #3830) In the same deploy, with two test accounts in a 7-day pact on a daily habit: pause the habit for two days on one and check in on the rest. Its completion rate on the pact reads 100%, and the partner's is unchanged.
- [ ] (2026-12-28, #3736) In the same deploy, with a 5x per week habit that has a running streak and no pause in the last 7 days: archive it on a Monday, restore it on Friday and check in until Sunday. On Monday the streak goes on, and no freeze is used.

## First week of a weekly habit (added 2026-12-25)

- [ ] (2026-12-25) **Deploy users-service before Monday 2027-01-04.** January 1 is a Friday, so everyone who starts a "5x per week" habit that day has a three-day first week. Until the deploy, their check-in on January 4 spends a freeze or resets the streak even if they did all three days. To check: start a 5x per week habit late in a week, check in every day left, then check in on Monday. The streak goes on and no freeze is used.
- [ ] (2026-12-26, #3736) In the same deploy, for the same date: a 5x per week pact created before January 1 and accepted on it, and a habit whose streak had ended, restored on it. To check: create such a pact early in a week and have the partner accept late in it, then check in every day left as the creator, and again on Monday. The streak goes on, no freeze is used, and no push that week says the streak is at risk.
- [ ] (2026-12-26, #3797) After push-notifications-service and users-service deploy: on a habit with a running streak, change the target to 5x per week in the middle of a week. For the rest of that week no push says the streak is at risk, and the habit's card has no red outline in the evening.
- [ ] (2026-12-26, #3799) After users-service deploys: pause a 5x per week habit with a running streak and resume it in the middle of a week. For the rest of that week no push says the streak is at risk, and the habit's card has no red outline in the evening. Then change a habit with a running streak to daily: the same holds for that day, and the next day's reminder names the streak again.
- [ ] (2026-12-26, #3797) **On a device or simulator, before approving a mobile release that carries this (`/quality-peer-review-niche`).** Low risk: one line of text is left out. With a 5x per week habit whose streak began on Friday, and another habit checked in, open Done on Saturday. The card with the habits still open shows no "4 sessions left with 2 days in the week", and has no empty gap where that line was.

## Undoing a check-in (added 2026-12-25, #3732)

- [ ] (2026-12-25) After users-service deploys, in Friends with Habits on a phone: check in on a habit with a streak, tap Undo under Done, and the habit's streak goes back down by one. Check in again: the habit's streak and the daily streak both count today, and no second milestone push arrives.
- [ ] (2026-12-25) After users-service deploys and its migrations have run, with two accounts in one pact: check in on both, then undo one within 5 minutes. The pact's shared streak goes back down by one. Then check in on a paused habit and undo it: the habit is paused again.

## Names on challenge pages (added 2026-12-25)

- [ ] (2026-12-25) After users-service and client-web deploy: make a test account's profile private, join a challenge with it, and open the challenge link in a private browser window. The board shows its username and not its first name, and `/c/<token>/card.png` shows the board, not the generic brand picture. A card already cached can stay old for about an hour, and one already unfurled in a chat app stays as it was.

## Connection requests between people who already have a row (added 2026-12-25, #3715)

- [ ] (2026-12-25) **Right after users-service deploys, repair pending requests stored backwards.** Before this change, a request to someone whose own contact sync had suggested you kept the suggestion's direction. The person who was asked can no longer accept such a row, because only `acceptingUserId` may accept. Count them on `main` in the users database first, then swap `requestingUserId` and `acceptingUserId` on exactly those rows:
      `SELECT c.id FROM main."userConnections" c WHERE c."requestStatus" = 'pending' AND NOT c."isConnectionBroken" AND c."requestingUserId" = (SELECT n."userId" FROM main.notifications n WHERE n."associationId" = c.id AND n.type = 'CONNECTION_REQUEST_RECEIVED' ORDER BY n."createdAt" DESC LIMIT 1);`
      Zero rows means there is nothing to do. Until it is done, those people see their Accept or Decline as saved in the app, but it is refused.
- [ ] (2026-12-25) After the same deploy, with two test accounts: sync contacts on account A so it finds B, then send A a request from B. A sees Accept on B's profile, B sees "Request Pending". A accepts, and B (not A) gets the "You're Connected!" push.

## Answering a connection request on the web (added 2026-12-25, #3718, #3719)

- [ ] (2026-12-25) After client-web, the dashboard and users-service deploy, with two test accounts: send a request from B to A, then sign in as A on therr.com and tap Accept in the notifications menu. After a reload the request is still accepted, and "Break the Ice" shows progress for both A and B. Repeat with Deny on the dashboard. The buttons have unit tests only and have not been clicked in a browser against a server.

## Refused answers to a connection request (added 2026-12-25, #3721)

- [ ] (2026-12-25) **Deploy users-service (#3715, #3719) and websocket-service before releasing a mobile build with this change.** The app now saves an answer over HTTP and then sends the socket event marked `isSaved`. The websocket-service on `main` ignores that mark and saves a second time, and the users-service on `main` sends the "accepted" push and email on every save, so each answer would send them twice (and credit an accept twice).
- [ ] (2026-12-25) **On a device or simulator, before approving a mobile release that carries this (`/quality-peer-review`, `/quality-peer-review-niche`).** Unit tests cover the logic, but nobody has tapped through it. With two test accounts: (a) accept and decline from Notifications: the buttons go away after a short wait and stay away after a refresh; (b) in airplane mode, Accept leaves the buttons and shows "Your answer wasn't saved"; (c) remove a connection from a profile: the dialog closes, then the app leaves the profile; (d) tap **Accept on the push notification itself**: the app opens the sender's profile, connected. Before this change (d) saved the answer and then threw, so the profile never opened.

## Private items in search and on public pages (added 2026-12-24)

- [ ] (2026-12-24) After maps-service deploys: in the Therr app, save one moment set to Friends Only and one as a draft, near a city that has a page on therr.com. Signed out, neither shows on that city's page. Signed in as someone who is not a connection, neither shows on the map. Your own map still shows both.
- [ ] (2026-12-24) After the same deploy: post an event that is not public in a group with a second member. The member sees it on the group page and can open it (it used to answer "not activated"). Signed out, the group page doesn't list it.
- [ ] (2026-12-24) After the same deploy, wait an hour for the events sitemap to refresh, then check that no private event or draft is listed (`main.events`, `"isPublic" = false OR "isDraft"`). In Search Console, request removal of any event page that was listed but is private.

## Joining groups (added 2026-12-24)

- [ ] (2026-12-24) After api-gateway deploys: join four groups in a row from Discover in the Therr app. The fourth join succeeds (it used to be refused until the next day). Installed apps get this without an update.
- [ ] (2026-12-24) **For the reviewer of the next Therr app release (`/quality-peer-review`, `/quality-peer-review-niche`): the changed Join button has unit tests only and has not been seen on a screen.** Before approving, on a simulator or phone: tap Join on a Discover row and check that the button stops spinning and the row shows as joined. Then turn on airplane mode, tap Join on another row, and check that a "Couldn't Join Group" message shows and Join can be tapped again. Repeat the airplane-mode join from the menu inside a group.

## Invites from private profiles (added 2026-12-24)

- [ ] (2026-12-24) After client-web deploys: set a test account's profile to private, then open `https://habits.therr.com/invite/<user>` and `https://habits.therr.com/u/<user>` signed out, on a phone-width screen. The invite headline names the username. The profile page says it is private and its "Make a pact" link opens that invite.

## Account deletion removes uploaded photos (added 2026-12-22, #3603)

- [ ] **Before the first iOS submission:** merge rili-live/therr-infra-terraform#17, which removes the 2-year retention policy from `therr-public-user-data` and `therr-private-user-data` (merging applies it). Until then Cloud Storage refuses to delete a younger object whatever the permissions, photos on deleted drops included. Confirmed on the live buckets 2026-12-22: active, not locked, and a 7-day soft delete still allows recovery. Then confirm with `gcloud storage buckets describe gs://therr-public-user-data --format='yaml(retention_policy)'`.
- [x] (2026-12-22) The production storage credentials can list and delete: the secret holds `therr-cloud-storage`, which has `roles/storage.objectAdmin`.
- [ ] After users-service, maps-service and messages-service deploy, delete a throwaway production account that has a profile photo and a moment photo. Check that `gcloud storage ls 'gs://therr-public-user-data/<userId>/**'` finds nothing, and that users-service logs no `Failed to delete user media` or `Failed to list user media`.
- [ ] After users-service deploys with the #3625 fix: run `npx ts-node scripts/erase-orphaned-thoughts` with the production credentials. It only reports, by running the cleanup and rolling it back. If every listed id is a deleted account and none is a bot, run it again with `--apply`. **Save the output:** afterwards it is the only list of those ids, and their photos in cloud storage sit under `<id>/`. Then delete a throwaway account whose post has a reply from someone else, and check on a phone that the thread shows "Deleted account" and the reply.

## Open-pact approval held for capacity (2026-12-18)

- [ ] After users-service and push-notifications-service deploy: on a handset with Friends with Habits, approve a join request from a free account at its habit limit. Check the requester gets the "You're approved — one step left" push in the Habits app (not Therr), sees the pact under invites, gets the paywall on Accept, and joins with the same Accept after archiving a habit. Check the creator sees the requester as invited.
- [ ] After the niche/HABITS-general mobile change ships: the creator sees the "We let {name} know" info toast instead of "{name} joined your pact", and `habits_paywall_view` arrives with `source=open-pact-approved`.
- [ ] After users-service deploys with the #3555 fix: invite a free account at its habit limit directly to an open pact it has also asked to join, then approve its request. Check no hold is created (`SELECT status FROM habits.pact_join_requests WHERE id = '<request>'` is `approved`, not `awaiting_capacity`) and that the requester's Accept still uses the invite's guest seat.

## Cloud SQL PostgreSQL 14 → 17 upgrade (#3522)

Prod was upgraded to 17.12 on 2026-12-29. Results: [`docs/PG17_UPGRADE_RUNBOOK.md`](PG17_UPGRADE_RUNBOOK.md) §4.

- [ ] **In the app:** edit a space, and open a chat and send a message. Neither was tested on 17 through the app.
- [ ] **Add a `maintenance_window`** in `therr-infra-terraform` (runbook §5). Google picked the time of the 2026-12-18 restart (#3392).
- [ ] **After 2027-02-01:** check the first Cloud SQL invoice has no extended-support line, then close #3522.

## Test-user label at signup (added 2026-12-14, docs/TEST_ACCOUNTS.md → Test-user label)

- [ ] **Create the `play-closed-tester-emails` secret** (key `PLAYCLOSEDTESTEREMAILS`, comma-separated
  emails copied from the Play Console closed-testing tester list) in the prod cluster. Until it exists,
  `PLAY_CLOSED_TESTER_EMAILS` is unset and closed testers are not labelled; Test Lab devices and
  `@cloudtestlabaccounts.com` still are. Keep it in step when testers are added.
- [ ] **After the users-service deploy, confirm the `20261214000001_main.users.isTestUser` migration ran**
  (`/prod-db`: `SELECT count(*) FILTER (WHERE "isTestUser") FROM main.users`). A labelled signup between
  rollout and migration fails, since the INSERT names the column; real users' INSERTs do not.
- [ ] **After the first Play pre-launch report on a build carrying `isTestDevice`**, check the "New User
  Registration (test account)" admin emails arrived and that the new rows read `"isTestUser" = true`.
  Then filter reports on `NOT "isTestUser"`. Accounts from before this change are not backfilled.

## Instant check-in, live streaks, email deep links (added 2026-12-01, #3282 #3285 #3286, PRs #3317 #3318)

- [ ] Deploy order: users-service (#3317) before the Friends with Habits build carrying #3318. The app's offline queue replays check-ins, and only a server with the atomic first-completion claim (#3284) makes a replay that races the original credit once.
- [ ] Handset check on a debug build (#3282 acceptance): with the cache warm, tap-to-toast p50 under 200 ms. Then airplane mode → check in → the row shows done with the "Saved on this phone" note → back online → "Offline check-ins synced", and the server has exactly one row for that habit and day (`/prod-db` on a test account: `habits.habit_checkins`). Cold start in airplane mode should show every tracked habit with its check-in button, not "No habits yet".
- [ ] Email returns by campaign (#3286): once the build with `email_open_app` is live, read the event in GA4 by `utm_campaign` (comeback, first-checkin, day-two, fresh-start, first-habit-nudge) for the first two weeks, against the `emailed` counters in the digest log. Also confirm on a phone without the app that a retention email's button lands on the Play listing, and on a desktop that it opens the habit in the web app.
- [ ] Live streaks (#3285): after the users-service deploy, open a lapsed test account's dashboard and confirm a streak past its freezes reads 0 (no "12-day streak" card), and that the next digest log shows no `streak-at-risk` row for it.

## Learned reminder times (added 2026-12-16, docs/FEATURES.md → Local-time reminders, #3155)

- [ ] **On hold (decided 2027-01-02): leave this off until the notification copy test (#3976) has a verdict.** After the users-service deploy that carries `utilities/checkinTimeProfile.ts`, set `HABIT_LEARNED_REMINDER_TIME_ENABLED=true` on the users-service deployment (k8s/prod). It deploys dark. `HABIT_LEARNED_REMINDER_TIME_ROLLOUT_PERCENT` defaults to 50, so half the users (a stable sha256 bucket) are the control group. Rollback: set it back to `false`; the next run schedules everyone on the defaults.
- [ ] The day after: the `Habits digest complete` and `Hourly morning pass complete` log lines carry `learnedReminderTime` counters. `remindersEveningLearned` should be non-zero, and `learnedProfileReadFailed` should stay 0. A non-zero `learnedProfileReadFailed` means everyone fell back to the defaults.
- [ ] **3–4 week read-out (design doc §8).** Treatment vs control: share of nudged user-days with ≥1 check-in that local day; freshness-gate suppression of the morning slot; last chance → check-in within 2 h; and the guardrail, users turning off `settingsPushHabitReminders`. Record on #3155. Any rise in turn-offs in treatment is a stop signal.

## Hourly morning pass (added 2026-11-29, docs/FEATURES.md → Local-time reminders, #3155)

- [x] After the users-service deploy that carries `handlers/helpers/hourlyMorningPass.ts`, set `HABIT_HOURLY_MORNING_PASS_ENABLED=true` on the users-service deployment (k8s/prod). _(On 2026-12-01 via PR #3335, in `k8s/prod/users-service-deployment.yaml`.)_ It deploys dark. Every pod may run the tick: `pg_try_advisory_lock(8155001)` lets one do the work. It queues and never sends, so nothing is delivered unless `NOTIFICATION_QUEUE_WORKER_ENABLED=true` too.
- [ ] The hour after turning it on, check the `Hourly morning pass complete` log line: `hourlyMorningPass.usersInWindow` should be non-zero in the hours that cover India (22:00–23:00 UTC), the UK (04:00 UTC) and Germany (03:00 UTC), and `morningQueued` should track it less the users who already checked in or are left to the daily run (`leftToDailyRun`). Since #3833 a tick also reads the 05:00 hour east of UTC, so users it already reached an hour earlier show up under `deduped`. All zeros all day with users in those zones means their `settingsTimezone` is unset: see #3291, which now saves it at check-in.
- [ ] **7-day read, due 2026-12-08 (flag turned on 2026-12-01).** Compare, for users whose `settingsTimezone` is outside the Americas, the share of users with an active habit who complete a check-in on a given local day, and the comeback/return rate of users lapsed 3+ days, for the 7 days before vs. the 7 days after. Use `/prod-db` (`habits.habit_checkins."localDate"` joined to `main.users."settingsTimezone"`). Also confirm morning rows now land near 08:00 local: `main."notificationQueue"` rows with `"dedupeKey" LIKE 'checkin-nudge:%'`, `"scheduledFor"` converted to each user's zone. Record the numbers here and on #3155. A flat or worse return rate means the 08:00 slot was not the problem, which is the case for Phase 1a (learned times).
- [ ] Rollback: `HABIT_HOURLY_MORNING_PASS_ENABLED=false`. The daily run goes back to UTC-dated keys at once and covers everyone, as before.

## Activation and the core loop (added 2026-11-29, Kickoff 1: #3267, #3259, #3273, #3271, #3272)

- [ ] After the users-service deploy, confirm migration `20261130000001_habits.user_habits.soloGraceInviteSharedAt.js` ran (`habits.user_habits."soloGraceInviteSharedAt"` exists). Additive, nullable; neither automator reads `habits.user_habits`.
- [ ] Deploy order: push-notifications-service before (or with) users-service. The digest starts queueing `habits-solo-grace-ending` and `pact-auto-continued` on its first run after users-service deploys; a push service without those types drops them as unsendable. Both are display pushes, so installed Friends with Habits builds render them with no app release.
- [ ] Handset check on Friends with Habits: a test account with a grace habit 6.5 days old and no invite receives "Your … streak's solo week ends tomorrow" in the **Habits** app (or the email, with no device). An ended two-member pact where both checked in that week receives "… pact: cycle 2 started" for both members, and the pact shows as active with both members.
- [ ] **Read-out, #3267 (baseline now, re-read 2026-12-14):** share of grace users who check in on days 8–14 of their grace habit. prod-db: `SELECT count(DISTINCT uh."userId") FILTER (WHERE EXISTS (SELECT 1 FROM habits.habit_checkins c WHERE c."userId" = uh."userId" AND c."habitGoalId" = uh."habitGoalId" AND c.status = 'completed' AND COALESCE(c."localDate", c."scheduledDate") BETWEEN (uh."soloGraceStartedAt"::date + 7) AND (uh."soloGraceStartedAt"::date + 13)))::float / NULLIF(count(DISTINCT uh."userId"), 0) AS share_checking_in_d8_14, count(DISTINCT uh."userId") AS grace_users FROM habits.user_habits uh WHERE uh."soloGraceStartedAt" < now() - interval '14 days'` — split by `soloGraceStartedAt` before / after the deploy date.
- [ ] **Read-out, #3273 / #3259 (re-read 2026-12-14):** share of new Habits accounts connected to someone within 24 h of signing up. prod-db: `SELECT date_trunc('week', u."createdAt") AS wk, count(*) AS new_accounts, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM main."userConnections" uc WHERE uc."requestStatus" = 'complete' AND NOT uc."isConnectionBroken" AND u.id IN (uc."requestingUserId", uc."acceptingUserId") AND uc."createdAt" <= u."createdAt" + interval '24 hours')) AS connected_24h FROM main.users u WHERE u."brandVariations" @> '[{"brand":"habits"}]' AND u."createdAt" > now() - interval '8 weeks' GROUP BY 1 ORDER BY 1`. The SSO half is live with the backend deploy; the `/invite/<username>` deep link needs a Friends with Habits build.
- [ ] **Read-out, #3271 (re-read 2027-01-05, one full cycle after deploy):** renewals per expired pact (`SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM habits.pacts n WHERE n."renewedFromPactId" = p.id))::float / NULLIF(count(*), 0) FROM habits.pacts p WHERE p.status = 'expired' AND p."endDate" > '<deploy date>'`) — was 0 of 19 — and paired users' day 31–37 check-in rate.
- [ ] **Read-out, #3272:** run `npm run report:retention -- --env-file <path>` and confirm section 7's latest complete week equals a hand-run prod-db count: `SELECT count(DISTINCT c."userId") FROM habits.habit_checkins c WHERE c.status = 'completed' AND date_trunc('week', COALESCE(c."localDate", c."scheduledDate")) = date_trunc('week', CURRENT_DATE - 7)` (restricted to the report's cohort). The audit could not run this: no prod credentials in the session.

## Brand truth and the invite (added 2026-11-29, #3268 #3270 #3278 #3279 #3280 #3281)

- [ ] (2026-11-29, #3278) **Check the study link before merging.** The habits landing's "Why it works" paragraph cites Matthews (2015) at `https://www.dominican.edu/sites/default/files/2020-02/gailmatthews-harvard-goals-researchsummary.pdf`. The session couldn't reach dominican.edu, so it is unverified. If it 404s, replace the link in `views/habits/landing.hbs` (`.why-source`) with the study's current home.
- [ ] (2026-11-29, #3280) **Get es-MX and fr-CA sign-off** on the rewritten landing (`habitsLocales/es`, `fr-ca`: French moved from *vous* to *tu*), the invite page copy (`invite` keys), sign-up, sign-in, email and phone verification and sign-out (`auth` keys), the French challenge guides (`habitsChallengeLocales/fr-ca`, moved to *tu* on 2026-12-22), and the habits push copy, against `docs/niche-sub-apps/habits/HABITS_BRAND_GLOSSARY.md`. Record names and dates at the bottom of the glossary.
- [ ] (2026-11-29, #3268) **After the client-web deploy, check the localized invite and its link preview.** Open `https://habits.therr.com/es/invite/<a real username>?habit=Correr`: it should render in Spanish and say "<name> quiere hacer Correr contigo". `/og/es/invite/<username>?lang=es&habit=Correr` should return a 1200x630 PNG. Paste the invite link into WhatsApp and check the preview shows the card. The app's new share text (on `niche/HABITS-general`) adds `?habit=` and `?lang=` to the link, so this full check needs that release.
- [ ] (by 2026-12-26, #3279) **Create the public January challenge and post its link.** In the app, from the founder account, start a 30-day challenge on a broad template (e.g. "Two-minute start" or "Hit 10,000 steps") titled for January. A challenge holds 50 people (`maxMembers`, set by the database default): after that the page says it is full and nobody else can join, so use one challenge per community or raise the limit first. Share `https://habits.therr.com/c/<token>?utm_source=<community>&utm_medium=organic&utm_campaign=new_year_2027` in each community post, one `utm_source` per channel. In Spanish communities add `&lang=es` (French: `&lang=fr`): it sets the page and the link preview, but only once the 2026-12-23 change that localizes `/c/<token>` is on production. After Jan 21, read joins from `habits.challenge_members` for that challenge. The landing page's New Year line turns itself on Dec 26 and off after Jan 15 (`isHabitsNewYearSeason`), so there is nothing to revert. The Dec 31 push is #3296 (see below).
- [ ] (deploy by 2026-12-29, #3296) **Ship the New Year pact push to production before the Dec 30 14:00 UTC digest run.** It is `general`-only (`therr-js-utilities` enum, push-notifications-service, users-service) and needs no app release. Deploy push-notifications-service before or with users-service: rows queued for a type the push service doesn't know are dropped as unsendable. Then run `./_bin/push-debug.sh --user <a test habits user> --token <jwt> --brand habits --production-path` with type `habits-new-year-pact` and check that the title and body render with the year. After the Dec 30 run, read `onboardingNurture.newYearPact` in the digest response or logs: `queued` should be about the number of reachable users, `capped` should be false, and `errors` should be 0. To stop it, set `HABIT_NEW_YEAR_PACT_ENABLED=false` on users-service.
- [ ] (2026-12-31, #3296) **Handset check:** with a test account on a device, confirm the push arrives in the Friends with Habits app (not Therr) on the morning of Dec 31, and that tapping it opens the app.
- [ ] (2026-12-26, #3279) **Play Console promotional content:** check whether Store presence → Promotional content is offered for `com.therr.habits`. If it is, add a "New year, new pact" card for Dec 26 – Jan 15, with no outcome claims.
- [ ] (2027-01-22, #3279) Compare weekly engaged users for Jan 1–21 with the December weeks.
- [ ] (4 weeks after the release that ships the new share text, #3268 / #3281) Read invite→accept against the ~22% baseline (18 of 83), and read `habits.referral_rewards` grants and the share of friend-brought signups.

## Recap, pledge verdict and invite sender (added 2027-01-01, #3915, #3847, #3928)

- [ ] (2027-01-01) Run the users-service migration `20270102000001` with the deploy (the pipeline does this). Until it has run, sharing and claiming links work, but the invite reminder digests fail, so check that it ran before the next 14:00 UTC digest.
- [ ] (2027-01-04) After the first Monday digest on this build, compare `pledgeMissesRecorded` with the Monday before. A few more misses are expected: members who stopped a habit with a freeze left were excused every week until now. The rest of #3847 works the other way: a reset for the week before no longer counts, and the week a weekly target began in is `pledgeVerdictsNotJudged`. If that change is in the same deploy, compare that counter too.

## Pact buddies (added 2026-11-29, docs/FEATURES.md → Pact buddies)

- [ ] After the users-service deploy, confirm migration `20261129000001_habits.pact_buddy_requests.js` ran (`habits.pact_buddy_requests` exists with the partial unique index `pact_buddy_requests_one_searching_per_habit`). New table, read by neither automator.
- [ ] Deploy order: backend first. The Friends with Habits build that offers "Find me a pact buddy" calls `POST /habits/pacts/buddies`; on a server without it the call 404s and the wizard shows its error toast.
- [ ] Handset check on Friends with Habits with two test accounts: account A picks a template habit (e.g. Read) → "Find me a pact buddy" → lands on its pending pact with the "Looking for a pact buddy" card. Account B does the same habit → is seated in A's pact (toast names A). Confirm A's push reads "You've got a pact buddy", lands in the **Habits** app, and its tap opens the pact. Then cancel a wait from the card and confirm the pact stays.
- [x] **Play listing paste (Friends with Habits):** the full descriptions in `TherrMobile/fastlane/metadata/android/*/full_description.txt` on `niche/HABITS-general` gained a "No one to invite?" section (pact buddies + open pacts) and no longer say the first habit needs an invite. Nothing uploads them — paste each locale into Play Console → Grow → Store presence → Main store listing once the build with the buddy option is live, not before (the listing would describe a button installed builds lack). Title and short description are unchanged on purpose: they carry the positioning the Google Ads campaigns test. **Done 2026-12-09:** superseded by the refreshed listing below, published that day.
- [x] (2026-12-09, /aso-listing) **Paste the refreshed Friends with Habits Play listing, plus the new Hindi and Korean translations.** Supersedes the "Play listing paste" item above: the same files on `niche/HABITS-general` (3029507df) also drop "no waitlist", give the free tier's real limits (3 active habits, a monthly cap on new starts), date the Founder Pass to 2027-01-31 instead of "the first 5,000 accounts", and drop the USD price, since en-US is shown worldwide. Paste `en-US` → Play Console → Grow users → Store presence → Main store listing, and `es-419`, `fr-CA` as translations. Add **`hi-IN` and `ko-KR`** as new translations (Manage translations → Add your own), with title, short and full description from their folders. Before pasting: have someone fluent read hi-IN and ko-KR (machine-authored), and confirm Play has local INR/KRW prices for the Founder Pass, because both listings say you pay in rupees or won. Without translated screenshots, Play shows the en-US screenshots for those languages, which is fine. Record the publish date here. The 28-day before/after read uses `play_acquisition` listing conversion split by country (IN, KR, MX), not the global figure. On 2027-02-01, take the Founder Pass section out of all five locales. **Published 2026-12-09** (all five locales).
- [ ] (2026-12-09, /aso-listing) **Follow through on the 2026-12-09 Friends with Habits listing publish.** (a) If not already done, have someone fluent read the live hi-IN and ko-KR copy, and confirm Play Console has INR and KRW prices for the Founder Pass, since both listings say you pay in rupees or won. (b) On or after 2027-01-06, compare `play_acquisition` listing conversion for the 28 days before and after 2026-12-09, split by country (IN, KR, MX, US). The New Year rise in habit-app installs falls in the 'after' window, so a global rise doesn't show the listing worked. Look for IN and KR moving relative to the US. (c) On 2027-02-01, remove the Founder Pass section from all five locales in `TherrMobile/fastlane/metadata/android/*/full_description.txt` on `niche/HABITS-general` and paste again.
- [ ] (2026-12-22, #3587) **Paste the Friends with Habits listing again: proof is optional.** After #3590 merges, paste the full description for all five locales, and the ko-KR short description, from `TherrMobile/fastlane/metadata/android/` on `niche/HABITS-general` into Play Console → Main store listing. The live listing still says each check-in has a photo or note. The new hi-IN and ko-KR lines are machine-written, so have them read along with part (a) above. This edit lands inside the 28-day window that part (b) measures.
- [ ] **Version bump for the buddy build:** `changelogs/76.txt` (3 locales) is written, but `build.gradle` on `niche/HABITS-general` is still 1.34.0 (75), which is already on `niche/HABITS-main`. Bump to 76 when cutting the release (`/mobile-release-preflight`).
- [ ] Watch the `Pact buddies matched` / `Pact buddy slot expired` logs for the first two weeks (prod-db: `SELECT status, COUNT(*) FROM habits.pact_buddy_requests GROUP BY 1`). A pile of `searching` rows on distinct habits means waiters are not being paired, which is the case for a digest pass that offers them an open pact on the same habit or a nudge to invite a friend — not built.

## Drops (added 2026-11-21, docs/DROPS.md, docs/FEATURES.md → Drops)

- [ ] After the users-service deploy, confirm migration `20261121000001_main.drops.js` ran (`main.drops` exists). New table, read by neither automator.
- [ ] Confirm the users-service pod has `IMAGE_KIT_URL_PRIVATE` (added to `k8s/prod/users-service-deployment.yaml`). Without it an opened drop's photo comes back with `mediaUrl: null` — the drop still opens, the picture just never shows.
- [x] (2026-12-22) The users-service storage credentials can delete objects in `therr-private-user-data`. The bucket's retention policy still blocks it until rili-live/therr-infra-terraform#17 is merged; see § Account deletion removes uploaded photos.
- [ ] Mirror `main.drops` into therr-messaging-automator's `src/store/brandScoped.ts` (CLAUDE.md § Sibling Repos rule 2), even though it does not read the table today.
- [ ] On `niche/TEEM-general`, set `ENABLE_DROPS: false` in that brand's feature-flag overrides when `general` is next merged down — `general`'s env-config turns it on. (HABITS done 2026-11-24 in the general merge-down, ab9aae5b3.)
- [ ] On two Therr handsets that are connected to each other: leave a drop with a photo, confirm the recipient's `dropReceived` push lands in the **Therr** app and its tap opens the drop locked, walk to the spot and open it, and confirm the sender's `dropOpened` push and that "Let them know" unticked sends nothing. Check the screens in light, dark and retro themes.
- [ ] Decide whether the immediate `dropOpened` push is acceptable or should be deferred to the next morning (DROPS.md § Privacy decisions — the brainstorm proposed day-level receipts).

## Leaderboard leagues (added 2026-11-20, docs/FEATURES.md → Leaderboard leagues, #3055)

- [ ] After the users-service deploy, confirm migration `20261120000001_main.userLeaderboardLeagues.js` ran (`main."userLeaderboardLeagues"` exists). New table, read by neither automator.
- [ ] Leagues ship **off**. Turn them on per brand with `LEADERBOARD_LEAGUES_BRANDS` on users-service (`k8s/prod/users-service-deployment.yaml`) only once that brand's mobile build renders them: Therr with the next general release, Friends with Habits once the niche/HABITS-general build with the league UI is on Play. Older builds keep working (they ask for the global board), but their rank pushes would already be league-relative.
- [ ] The first Monday after flipping, read the `Leaderboard period closed with leagues` log (`leaderboard.participants`, `.promoted`, `.demoted`) or `... without leagues: below the activation threshold`, and check `main."userLeaderboardLeagues"` gained one row per participant.
- [ ] Mirror `main.userLeaderboardLeagues` into therr-messaging-automator's `src/store/brandScoped.ts` (CLAUDE.md § Sibling Repos rule 2), even though it does not read the table today.
- [ ] On a device, check the league header, ladder and arrows in light, dark and retro themes for both brands — the league colours are fixed per league and need to read on every theme.
- [ ] (2026-11-24) Same device pass for the **promotion and demotion lines** across the My League board, and the rank-bar line under it ("You're below the demotion line…") for a user past the first page — green/red on all three themes. Mobile-only, ships with the next build of each brand.
- [ ] (2026-11-24) **`leaderboardDemotionRisk` push** — Habits-only, sent by the habits digest on its Friday–Sunday runs to users under their league's demotion line who have not checked in yet that local day (`handlers/helpers/demotionRiskDigest.ts`). Inert until leagues are active for habits (the bullets above). Reuses the `LEADERBOARD_RANK_MILESTONE` intent action, so no manifest change or build is needed — but confirm on a Habits handset that it lands in the Habits app and the tap opens the leaderboard. Queued, so it needs `NOTIFICATION_QUEUE_WORKER_ENABLED=true`. Kill switch: `LEADERBOARD_DEMOTION_NUDGES_ENABLED=false` on users-service.
- [ ] (2026-11-24) Read the first Friday's `demotionRisk` counters on the "Habits daily digest completed" span after leagues go live. `demotionSkippedCheckedIn` high relative to `demotionCandidates` is good news (the at-risk users already show up); a large `demotionSkippedQuietHours` means the 9am-Chicago firing misses a large share of the zone.

## Groups: Discover ranking, reports, inbox (added 2026-11-19, docs/FEATURES.md → Group reports, #3230)

- [ ] After the messages-service deploy, confirm migrations `20261119000001_main.forumReadStates_forumReports.js` and `20261119000002_main.forumReports.countsTowardHide.js` ran (both tables exist in the messages database, and `main."forumReports"` has `countsTowardHide`). Until it does, Discover is unfiltered by reports and Your Groups has no previews or unread counts — by design, not an outage.
- [ ] Decide who reviews group reports and how often. There is no dashboard view yet: reports surface as warn-level `Forums: group reported` log entries (with `forum.reporterCount`, `forum.countingReporterCount` and `forum.isHiddenFromDiscover`) and as rows in `main.forumReports`. The moment a group is hidden from everyone also logs `Forums: group hidden from Discover by reports` — create a log-based alert on that message so a hide (wrongful or not) is seen the same day. To restore a wrongly hidden group, delete its rows there; to remove a bad one, archive the forum.
- [ ] Report the known scam listing ("Big Daddy Games — Earn 10000rs per day") from three real accounts at least 7 days old (newer accounts' reports do not count toward hiding), or archive it, once this ships. Ranking alone pushes it down but does not remove it.
- [ ] On a device, check the Your Groups inbox and chat bubbles in light, dark and retro themes, including a long message, a long group name next to the time, and a 99+ badge.

## Friends with Habits web app (added 2026-11-13, docs/FEATURES.md → Web app)

- [ ] After the client-web deploy carrying `/app`, sign in at `https://habits.therr.com/login` on a real iPhone (Safari) with a test account that has at least one active habit: confirm it lands on `/app`, the habit list loads, and one check-in tap turns the row green and shows up in the Android app. Then accept a pact invitation and withdraw an open-pact request, which are the first `PUT` and `DELETE` calls made from this origin (`https://habits.therr.com` is already in the gateway's `URI_WHITELIST`, and the `cors` defaults allow both methods, so this is a confirmation, not an expected failure).
- [ ] Same deploy: load `https://habits.therr.com/habits/app.js` and confirm it answers 200 with JavaScript (it is copied from `src/_static` by the app webpack build). A 404 there leaves `/app` as an empty shell with no error on screen.
- [ ] In GA4, mark `habit_checkin_complete` with `surface = web_app` as distinguishable from the mobile event (register `surface` as an event-scoped custom dimension if it is not one already), so web check-ins can be read separately when judging whether this reduced onboarding friction.
- [ ] The Play listing and Google Ads copy still describe the product as Android-only (`habits-llms.txt` now names the web app, #3290). Decide whether to mention the web app there (`/aso-listing`, `/ad-creative`).

## Habit companion chameleon (added 2026-11-07, docs/FEATURES.md → Habit companion)

- [ ] **On-device look at the companion card on Friends with Habits**, light and dark theme, once a
  build carrying it ships: Achievements screen, top card. Confirm the pixel art is crisp (no hairline
  seams between pixels — it is snapped to whole device pixels because react-native-svg has no
  `crispEdges`), the idle bob/egg wobble runs and stops with *Remove animations* on, and a tap hops
  it through green → teal → gold → purple.
- [ ] **Handset check of the stage-up celebration** once #3185 (niche) ships: on a test account still at
  the egg, earn a first achievement (create a pact), then foreground the app or open Achievements. Expect
  one "Your egg hatched!" screen after any streak/placement screen; Continue, foreground again, and it must
  not repeat. An account that already had achievements before the update must NOT get a celebration on
  first launch (that launch records the baseline).
- [ ] **(2026-11-23) Look at stages 6-10 on device, light and dark theme** (Trailblazer, Wing Sprout, Sky
  Strider, Dragonkin, Habit Legend). They were reviewed only as a browser render of the grids. Check that the
  teal crest, the wings and the gold horns/halo stay legible on the dark surface, and that the wing and halo
  look right while the chameleon bobs (they are drawn on the creature layer, so they move with it). No
  account can reach stage 6 before 120 days, so preview them by setting `stageId` on a dev build.

## Open-pact announcement & XP (added 2026-11-13, docs/FEATURES.md → Open pacts)

- [ ] **After the users-service deploy, confirm the migration ran:**
  `SELECT column_name FROM information_schema.columns WHERE table_schema = 'habits' AND table_name = 'pacts' AND column_name = 'firstOpenedAt'`.
  Until it has, opening a pact still works but announces nothing and pays no opening XP (the claim
  fails and is logged as `Failed to announce an opened pact`).
- [ ] **Handset check of `openPactAvailable` on Friends with Habits:** on a test account tracking a
  habit with no pact, have a second test account create an open pact on the same habit. Confirm a
  queued `open-pact-available:<date>` row for the first account, then that the push lands in the Habits
  app (not Therr) with the habit named in title and body. Needs `NOTIFICATION_QUEUE_WORKER_ENABLED=true`.
- [ ] **Read the effect after two weeks:** open-pact creations, join requests and approvals per week
  before vs after, and the `Open pact announced` log's queued/candidates ratio (prod-db +
  `main."notificationQueue"` rows of type `open-pact-available`). If announcements drive no requests,
  turn them off with `HABIT_OPEN_PACT_ANNOUNCEMENTS_ENABLED=false`.

## Habit pause (added 2026-11-07, docs/FEATURES.md → Pausing a habit)

- [ ] **After the users-service deploy carrying `habits.habit_pauses`, confirm the migration ran:**
  `SELECT to_regclass('habits.habit_pauses')`. Until it has, pause/resume answer 500, the daily
  streak evaluation fails for everyone (the cadence read joins the table), and every check-in after
  a missed day answers 500 too (`loadExcusedDatesForHabit` deliberately does not catch — seen locally
  by /quality-peer-review on 2026-11-07 against a DB without the migration).
- [ ] **Handset check of `habitPauseReminder` on Friends with Habits** once a build with the pause UI
  ships: pause a habit on a test account, then `UPDATE main."notificationQueue" SET "scheduledFor" = now()`
  for its `habit-pause-reminder:<pauseId>:7` row. Confirm it lands in the Habits app (not Therr) and that a
  tap opens that habit. Then resume and confirm the `:14` row is skipped with `pause-ended`. Needs
  `NOTIFICATION_QUEUE_WORKER_ENABLED=true`.

## Acquisition plan (added 2026-10-29, docs/niche-sub-apps/habits/HABITS_ACQUISITION_PLAN.md)

Four-week test, 2026-11-02 → 2026-11-29. The recurring weekly steps are the plan's § The weekly
routine; only the one-off and dated steps are listed here.

- [ ] **Before the first community post, confirm Friends with Habits 1.25.0 (66) is on the Play
  production track.** It carries the challenge screens and the referral card. A `/c/` link opened
  in an older build lands on the dashboard.
- [ ] **Create the November public challenge in the app** (template `noSpendDay`, starts
  2026-11-02), and write its tagged link once, using the plan's § UTM conventions:
  `https://habits.therr.com/c/<token>?utm_source=<site>&utm_medium=community&utm_campaign=challenge-2026-11-no-spend&utm_content=<community>`.
- [ ] **After the users-service deploy carrying the referral catch-up grant, check
  `SELECT COUNT(*) FROM habits.referral_rewards`.** Two users already qualify. Each gets the grant
  (and the `habitsReferralRewardEarned` push) the next time their app reads referral progress
  (My Habits, the paywall, or the partner-pick step after the next mobile release). If either has
  stopped opening the app, nothing grants it. Decide by hand whether that's acceptable.
- [ ] **After the web deploy carrying the store-link page-type campaigns, check that they arrive.**
  Within a week, GA4 property `267810693` → new users by `firstUserCampaignName` should show
  `web-landing` (and `web-invite` once an invitee installs through the web page), and
  `main."userAcquisition"."utmCampaign"` should start holding `web-*` values.
- [ ] **Run `/aso-listing` and start a Play Console store listing experiment** (short description
  + first screenshot, the adjacency angle). One-off, ~3 h, `niche/HABITS-general`. Leave the
  current listing as the control.
- [ ] **Submit the Product Hunt launch on a chosen date.** It's the plan's single biggest one-off.
  Don't pay for featured placements anywhere.
- [ ] **GA4 admin: register `page_slug`, `page_locale`, `template_key` and `duration_days`** (the
  same step as § Challenge guides below; listed again because the plan reads guide traffic by them).
- [ ] **2026-11-30: read the four-week result against each channel's kill criterion** and append
  a dated row to the plan's decision log. If there are ≤ 2 referral grants by then, set
  `HABITS_REFERRAL_REWARD_FRIEND_COUNT=2` on users-service and read it again four weeks later.

## Pact chat (added 2026-10-29, docs/niche-sub-apps/habits/HABITS_PACT_CHAT_DESIGN.md)

- [ ] **Run the users-service migration after the deploy** (`20261028000001_habits.pact_chat.js`:
  `habits.pact_messages`, `habits.pact_chat_reactions`, `habits.pact_members."chatLastReadAt"`).
  Additive, and neither automator reads them. Until it runs, the chat endpoints answer 500, and the
  pact list and detail responses simply have no `unreadMessageCount`. The pact list never fails.
- [ ] **Release the mobile half to Play** (`niche/HABITS-general` → `-main`, `/niche-android-release`).
  The release has to ship before chat is visible to anyone. A `pactMessage` push can only follow a
  message, so no push goes out until a build with the chat screen is installed.
- [ ] **Handset check, once a build with chat is installed on two phones:** send a message from one
  phone while the other has the app closed. About 90 s later the other phone should show a heads-up
  "{habit} pact — {name}: {text}" notification, on the Reminders channel, in Friends with Habits
  (not Therr). Tapping it should open the chat. Then, with the chat open on the second phone, send
  another message. It should appear within ~10 s and produce no push. The queue row reads
  `skipped` / `already-read`:
  `SELECT status, "lastError", "dedupeKey" FROM main."notificationQueue" WHERE type = 'pact-message' ORDER BY "createdAt" DESC LIMIT 20;`
- [ ] **Read the result after 6–8 weeks** with `npm run report:retention` (PR #3153) plus the
  chatted-vs-not cohort query in the design doc's "Reading the result". The baseline before chat:
  paired users average 3.6 check-in days, and 0 were still checking in after week 4. Also watch the
  GA4 events `pact_chat_open` and `pact_message_send` (property 267810693).
- [ ] **Look at reported messages weekly while volume is low:**
  `SELECT id, "pactId", "userId", "reportedAt", jsonb_array_length("reportedByUserIds") FROM habits.pact_messages WHERE "reportedAt" IS NOT NULL ORDER BY "reportedAt" DESC;`
  No admin UI exists yet. A reported author also gets the reporter appended to `main.users."wasReportedBy"`.

## Metrics data integrity: Test Lab devices, `/invite/null`, retention report (added 2026-10-29)

- [ ] **After the next Friends with Habits release reaches Play, check that pre-launch devices stopped
  reporting.** GA4 `267810693`, stream "Friends with Habits", release day ±1, dimension `deviceModel`:
  `OnePlus8Pro` and `sdk_gphone*` should show ~0 `screen_view` / `profile_create_start` on the new
  version (October baseline: 66 `first_open`s across release days). `first_open` and `session_start`
  are logged natively before JS runs, so a few may still appear; if they keep arriving at the old
  rate, the follow-up is to defer collection natively (`firebase.json` →
  `analytics_auto_collection_enabled: false`, then enable from JS) — but verify on a device first
  that `first_open` still fires for a real install when collection is enabled late, because it is
  the key event imported into Google Ads.
- [ ] **Update the GA4 "Real Users" Explore segment** to exclude `deviceModel` *contains* `sdk_gphone`
  (not just the exact names), matching `SYNTHETIC_DEVICE_MODEL_SUBSTRINGS` in
  `scripts/google-ads/therr_ads/ga4.py`. `sdk_gphone16k_arm64` was getting through.
- [ ] **After the web deploy, open `https://habits.therr.com/invite`, `/invite/` and `/invite/null`**
  signed out: each should render "You have been invited to Friends with Habits" with the Play button
  (not plain-text "Not found"). On `www.therr.com/invite` the Join button should go to `/register`
  with no `invite-code`. Then watch GA4 `549794383` (host `habits.therr.com`) page path
  `/invite/null` — it should stop growing once the next app release is installed. This read-out is
  all that was left of #3048 (closed 2026-12-19); it should read zero two weeks after the release.
- [ ] **Decide #3033** (returning SSO users with no username get `EMAIL_VERIFIED` and skip the
  username stage). It is the root cause of `/invite/null`: 47 of 209 habits accounts have no
  username, 25 of them carry both `user.verified.email.missing.props` and `user.verified.email`.
  The link is now safe either way; fixing the grant adds a username step to their next sign-in.
- [ ] **Run `npm run report:retention` weekly** (`scripts/retention-report/README.md`) and paste the
  output into the session log, so retention changes from the P1 sessions are read against the
  2026-10-29 baseline rather than recomputed by hand.

## Habits push 502s — dead device tokens (added 2026-10-28) (#3064)

Cause and evidence: `docs/PUSH_NOTIFICATIONS_DEBUGGING.md` § Dead tokens. Fix lands in two deploys of
users-service: `e9685447a` (already on `general`) and the queue-worker PR that followed it.

- [ ] **Promote `general → stage → main` so users-service ships both fixes.** Until it does, every
  NotRegistered clear still fails on the NOT NULL violation and ~23 users keep 502ing daily. Nothing
  else is needed — no migration, no env var. Dead registrations clear themselves on the first send
  after deploy.
- [ ] **24h after the deploy, confirm the 502 share has fallen** (before: ~35/day failed vs ~25/day
  sent, 2026-10-20 → 10-28):
  ```sql
  SELECT date_trunc('day', "updatedAt")::date AS d, status,
         split_part(coalesce("lastError", ''), ':', 1) AS reason, count(*)
  FROM main."notificationQueue"
  WHERE "brandVariation" = 'habits' AND "updatedAt" > now() - interval '7 days'
    AND status IN ('sent', 'failed', 'skipped')
  GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;
  ```
  Expect a one-day spike of `skipped / device-token-not-registered` (the backlog of dead tokens
  clearing), then `skipped / no-device-token` for those users, and `failed` near zero. Any `failed`
  row left now reads `push 502 messaging/<code>: …` — a code other than a token code is a new problem,
  not this one.
- [ ] **Check the push-service logs no longer show `Failed to clear invalid FCM device token`:**
  `gcloud logging read 'resource.labels.container_name="server-push-notifications" "Failed to clear"' --freshness=1d --limit=5`.
- [ ] **Re-read the reachability number** once it settles: habits users with a habits device token
  was 86 of 205 on 2026-10-28 and will drop by roughly the ~23 dead installs. That lower number is the
  true push audience; anything planned on "86 reachable" should use it.

## Challenges & founder referral reward (added 2026-10-23, § 2.7 #2988)

- [ ] **Run the users-service migration after the deploy** (`20261023000001`: `habits.challenges`,
  `habits.challenge_members`, `habits.referral_rewards`). All additive; neither automator reads them.
  Until it runs, `/c/:token` 404s and the check-in's reward evaluation logs an error and grants
  nothing (the check-in itself is unaffected). Same deploy also carries `20261027000001` (three
  indexes on `main.invites` / `main.users` for the referral lookups that run on every check-in) —
  plain `CREATE INDEX`, so it briefly blocks writes to `main.users` while it builds.
- [ ] **Smoke-test a share link once deployed:** create a challenge via `POST /habits/challenges`
  (no mobile UI yet), open `https://habits.therr.com/c/<token>` signed out, and paste the link into
  iMessage or Slack. The unfurl should show the standings card, not the generic brand image. If it
  shows the generic image, the card route is falling back — check the client pod logs for a resvg
  or font load error.
- [ ] **Confirm the two new display pushes render on a Habits handset** (`challengeJoined`,
  `habitsReferralRewardEarned`). Neither has a click action. Both go through the
  queue, so they need `NOTIFICATION_QUEUE_WORKER_ENABLED=true` like the rest.
- [ ] **(2026-12-22) Check the challenge hand-offs on a handset**, once the server and web half is deployed
  and the Habits build that reads it is on Play. (1) Have a second account join a challenge you
  created, then tap the push: it opens that challenge, not My Habits. (2) On a phone without the app,
  open `habits.therr.com/c/<token>`, tap "Get the app", install from that Play page and sign up: the
  app lands on that challenge. (3) Tap the body, not the button, of a streak nudge that offers "Pause":
  the habit opens with the pause prompt.
- [ ] **Watch the first referral grants** — `Granted the founder unlock as a referral reward` in the
  users-service logs, and `SELECT * FROM habits.referral_rewards`. Spot-check `qualifyingUserIds` for
  obviously fake accounts in the first few. Kill switch: `HABITS_REFERRAL_REWARD_ENABLED=false`;
  thresholds: `HABITS_REFERRAL_REWARD_FRIEND_COUNT` (3), `HABITS_REFERRAL_REWARD_ACTIVE_DAYS` (3).
  Set them on users-service; the gateway and web never read them.
- [ ] **Release the mobile half to Play** (`niche/HABITS-general` → `-main`, `/niche-android-release`).
  Until it ships, challenge links open the installed app and land on the dashboard, and nothing in
  the app mentions the referral offer. After it ships, open a `/c/` link on a handset with the app
  installed, signed in and signed out, and confirm both land on the challenge.
- [ ] **Consider announcing the referral offer outside the app** — a line in the `habitsFounderOffer`
  push copy and the therr-messaging-automator `introHabits` email. In-app it shows on My Habits and
  the paywall.


- [ ] **Match Twilio's Messaging Geo Permissions to the code tiers** in
  `therr-public-library/therr-js-utilities/src/sms-destination-policy.ts` — enable exactly
  `DEFAULT_SMS_ALLOWED_REGIONS` + `DEFAULT_SMS_EXTENDED_REGIONS`, nothing else (in particular not the
  Global satellite/international-network group, Caribbean or Pacific island nations, or Twilio's
  "High Risk" countries). A text needs both to allow it; the console is the second lock.
- [ ] **After deploy, watch for `SMS sender flagged` and `Extended-tier SMS budget exhausted`** in the
  gateway logs (`_bin/prod-debug/collect-incident.sh`). The first is an attack being absorbed; the
  second, if it recurs without an attack, means the extended cap (`TWILIO_SMS_EXTENDED_HOURLY_CAP`,
  default 10/hour) is too tight for real demand.
- [ ] **Remove the live SMS env overrides once `fix/sms-app-check` is deployed.** On 2026-10-21 the
  narrowed tiers were applied by hand with `kubectl set env` (`TWILIO_SMS_ALLOWED_REGIONS`,
  `TWILIO_SMS_EXTENDED_REGIONS=US`, `TWILIO_SMS_EXTENDED_HOURLY_CAP=3`, `TWILIO_SMS_GLOBAL_HOURLY_CAP=20`
  on the gateway; `TWILIO_SMS_ALLOWED_REGIONS` on users-service). Client-side `kubectl apply` keeps env
  entries absent from the manifest, so they outlive every deploy and would silently override the next
  change to the code defaults. Once the code defaults match, drop them:
  `kubectl set env deployment/api-gateway-service-deployment TWILIO_SMS_ALLOWED_REGIONS- TWILIO_SMS_EXTENDED_REGIONS- TWILIO_SMS_EXTENDED_HOURLY_CAP-`
  and `kubectl set env deployment/users-service-deployment TWILIO_SMS_ALLOWED_REGIONS-`. Keep
  `TWILIO_SMS_GLOBAL_HOURLY_CAP=20` only if it is meant to stay — then put it in the manifest instead.

## Retention messaging at the drop-off points (added 2026-10-29)

- [ ] **Read the first digest response after the deploy** — `retention` in the digest's counters
  (automator logs, or the users-service `Habits daily digest completed` span). Expect
  `nudgesBackedOff` around 20–40 (677 pushes, ~22 a day, went to real users 3+ days lapsed in the 30 days to 2026-10-29) and `comeback.queued +
  comeback.emailed` far smaller. `profileReadFailed: true` means the history read failed and the run
  fell back to nudging everyone. Kill switches: `HABIT_LAPSE_BACKOFF_ENABLED=false`,
  `HABIT_RETENTION_MESSAGES_ENABLED=false`; tunables `HABIT_LAPSE_BACKOFF_DAYS` (3),
  `HABIT_COMEBACK_LADDER_DAYS` (3,7,14).
- [ ] **Register `message_variant` as a GA4 event-scoped custom dimension** on property 267810693
  (event `push_open`) once the mobile build carrying it ships, or the parameter is collected but
  not reportable. `tier` on `habits_daily_bonus_reveal` should already be registered — check that
  `comeback` shows up.
- [ ] **Release the mobile half to Play** (`niche/HABITS-general`: comeback bonus title,
  `message_variant` on `push_open`). The server half works on installed builds without it — the
  comeback reveal just reads "Bonus" instead of "Welcome-back bonus".
- [ ] **Handset check:** on a Habits test account, renew a pact from the `pactExpiring` push's
  "Start New Cycle" button with 1–3 days left (needs a pact near its end — shorten one's `endDate` on
  a test account), and confirm the toast and that the old pact shows as ended. Then have the partner
  tap Renew on the same pact and confirm their seat goes active.
- [ ] **After 2–3 weeks, read the measurement queries** in `docs/HABIT_LIFECYCLE_MESSAGING.md`
  § Retention at the drop-off points → Measuring it. Day-two and first-checkin conversion
  (check-in within 48h) is the number that matters; if comeback rungs show 0 check-ins after 30+
  sends, shorten the ladder (`HABIT_COMEBACK_LADDER_DAYS=3,7`).
- [ ] **therr-messaging-automator overlap:** its `habits-milestone-emails` job can send a comeback
  email for an *established* habit that lapsed (`habits.habit_phases`). If both are enabled, an
  established user who lapses could get the automator's email and this ladder's message in the same
  week. Rare at today's numbers; check before enabling that job.

## App Check for verification texts (added 2026-10-21, docs/APP_CHECK.md) (#3675)

Full checklist and rationale in `docs/APP_CHECK.md`. The console steps must be done **before** the
first App Check build reaches users, or every token is rejected and everyone lands in the strict lane.

- [x] **Firebase console → App Check → Apps:** register `app.therrmobile` and `com.therr.habits` with
  the **Play Integrity** provider. Leave **enforcement off** for every Firebase product (Auth,
  Firestore, …) — enforcing Firebase Auth would break sign-in on every build that predates App Check.
  Done for both apps 2026-10-21.
- [x] **Firebase console → Project settings → each Android app:** add the SHA-256 of the **Play app
  signing key** (Play Console → Test and release → App integrity → App signing).
  Done for both apps 2026-10-21.
- [x] **Play Console → App integrity → Play Integrity API** for both apps (Therr already had it; Friends
  with Habits enabled 2026-10-21). If a new build still attests as `unattested`, first confirm both
  are linked to the `therr-app` Cloud project specifically, and that the API is enabled there.
- [ ] (2026-12-24, /work-plan) **Find out why no build sends a token.** All 31 texts the apps asked for since 2026-10-25 were
  `unattested` / `missing`, so only US and Canadian numbers get a code. #3675 lists the console checks, and
  the choice of what to do until it works.
- [ ] (2026-12-24, /work-plan) **After the api-gateway deploys,** count `Verification SMS refused for its region`
  by `sms.refusedBy`. `strict-lane` is the people App Check is costing us. 429s on `/v1/phone/verify` should
  drop too: 4 of the 10 signed-in people refused for their region in the two weeks to 2026-12-24 got one next.
- [ ] (2026-12-24, /work-plan) **After the next release of each app,** read `appCheck.clientError` on the same
  spans. It holds the reason the app had no token.
- [ ] **After the release reaches users,** read the gateway's `Sending verification SMS` spans by
  `appCheck.attestation`: attested on new builds, unattested only on old ones. A new-build send that is
  unattested means a console step above is missing. `SMS request with a forged App Check token` should
  be scripts only.
- [ ] **Once almost all active Android sign-ups are attested,** set `SMS_APP_CHECK_MODE=enforce` in
  both k8s manifests (or narrow the strict lane further) and redeploy.

## Twilio API keys (added 2026-10-21, after the SMS-pumping incident)

- [ ] **Create one Twilio API key per service** (Console → Account → API keys & tokens →
  Standard key) named `api-gateway-prod` and `users-service-prod`. The secret is shown once.
- [ ] **Create the k8s secrets and restart.** The deployments reference them as optional, so
  until they exist each service keeps using the Auth Token. For `<svc>` = `api-gateway` and
  `users-service`, with that service's own key:
  `kubectl create secret generic twilio-api-key-sid-<svc> --from-literal=TWILIOAPIKEYSID=SK…` and
  `kubectl create secret generic twilio-api-key-secret-<svc> --from-literal=TWILIOAPIKEYSECRET=…`, then
  `kubectl rollout restart deployment/api-gateway-service-deployment deployment/users-service-deployment`.
- [ ] **Confirm the switch:** the gateway and users-service logs say `Twilio client authenticating
  with api-key` (a warning instead means the pair is incomplete or the SID isn't an `SK…`). The
  gateway logs it at startup; users-service builds its client lazily, so it logs only on its first
  SMS send (a connection or pact invite) — no line right after the restart is not a failure.
- [ ] **Then remove the Auth Token fallback** from both `src/api/twilio.ts`, drop the
  `TWILIO_AUTH_TOKEN` env entries and delete the `twilio-auth-token` secret.

## Adjacency marketing (added 2026-10-19, docs/ADJACENCY_MARKETING.md)

- [ ] **After the deploy, confirm the eight trend templates exist in prod.** Migration
  `20261019000001_habits.habit_goals.seedTrendTemplates` inserts them only when the
  SUPER_ADMIN_ID row exists: `SELECT "templateKey" FROM habits.habit_goals WHERE id >=
  'b0000044-de00-4000-a000-000000000044' AND "isTemplate"` should return 8 rows. The landing
  page's "Popular pacts" chips promise all eight.
- [ ] **Before applying `habits-web-adjacent.yaml`, wait for a readable result from the
  category web arm**, then `./therrads campaign apply campaigns/habits-web-adjacent.yaml
  --confirm` (creates it PAUSED) and resume it. Both need an explicit go-ahead, because they spend money.
- [ ] **Play listing (`niche/HABITS-general`, `/aso-listing`):** test the "bring the challenge
  you're already doing" angle in the short description and first screenshot.

## Challenge guides on habits.therr.com (added 2026-10-24, docs/ADJACENCY_MARKETING.md § 4)

- [ ] **After the deploy, resubmit `https://habits.therr.com/sitemap.xml` in Search Console**, then
  URL-inspect and request indexing for the three hubs (`/challenges`, `/es/retos`, `/fr/defis`)
  and `/challenges/30-day-no-spend`. The guides are new URLs on a host with almost no inbound links.
- [ ] **GA4 admin: register `page_slug`, `page_locale`, `template_key` and `duration_days` as
  event-scoped custom dimensions.** The guides' `register_start`, `store_click`,
  `challenge_tracker_tick` / `_print` and `/register`'s `sign_up` carry them; until they are
  registered, reports cannot break those events down by guide.
- [ ] **4–8 weeks after the deploy, read the Search Console queries** listed in
  `docs/ADJACENCY_MARKETING.md` → "The guides (play 4)", and the Pages report for duplicate-canonical
  flags on the 60/90-day guides.
- [ ] **Decide on the "challenges running now" strip** (proposal in the same doc, § 4): it needs an
  opt-in `habits.challenges."isListed"` flag, so it's a schema and privacy decision.
- [ ] **Have a fluent speaker read the Spanish and French guides** (`src/habitsChallengeLocales/es`,
  `fr-ca`). They were written directly rather than machine-translated, but nobody fluent has
  reviewed them. Spanish uses Mexican vocabulary (es_MX), and French is Canadian with *tu* (moved from *vous* on 2026-12-22, #3280).

## Push open tracking (added 2026-10-16)

- [x] **Run the users-service migration after the deploy** _(Verified applied in prod 2026-10-16: the stage → main deploy (CircleCI 20510, main `09e81f34b`) ran it; `run-migrations.sh --verify-only` reports users-service caught up.)_ (`20261016000001`: `main.notificationQueue."openedAt"` /
  `"openAction"`). Additive and nullable; neither automator reads this table. Until it runs, every
  `POST /users/notifications/push-opens` answers 500 and the worker is unaffected.
- [ ] **On a Habits handset with a build carrying `pushOpenTracking.ts`, tap a queued push and confirm its row gets
  `openedAt`.** Check one data-only type (`streakAtRisk` / `dailyHabitReminder`) and one Android display type
  (`habitComeback`, `morningMotivation`) — the second is the unverified path in
  `docs/NOTIFICATION_QUEUE_DESIGN.md` → "Open tracking". Until the mobile release ships, `openedAt` stays NULL
  everywhere and reads as a 0% open rate, not as a broken pipe.

## Engagement outage hardening (added 2026-10-13)

From 2026-10-08 22:49 UTC to 10-12 20:48 UTC users-service ran the 10-08 code without its two
migrations, after five deploys in a row failed on ProgressDeadlineExceeded. The solo-grace read
failed closed, so no new Friends with Habits user could start a habit; the weekly board fell
20 → 14 → 1. Fixed on `general` by `fix(deploy): boot at most two Deployments of a wave at a time`
and `fix(push): clear dead device tokens for the recipient, not the sender`.

- [x] **Upgrade cert-manager before the TLS certificates expire on 2026-11-18.** _(Done 2026-10-13:
  v1.9.0 → v1.21.2 one minor at a time, Helm revision 13. Duplicate ingress-shim Certificates removed
  (`5a7750421`), stuck challenges cleared, `therr-network-tls` / `therr-network-rewrites-tls` reissued
  at 14:50 UTC with notAfter 2027-01-11, served by the origin ingress, and the stale `_acme-challenge`
  TXT records deleted.)_ Cause: v1.9.0 built the DNS-01 cleanup URL from each record's `zone_id`, which
  Cloudflare stopped returning in early 2025 (cert-manager #7540, fixed in v1.17.1). How to check a
  renewal against the origin rather than Cloudflare's edge cert: `k8s/prod/values/cert-manager-values.yaml`.
- [ ] **After the push fix deploys, confirm dead tokens clear.** On 2026-10-13, 11 habits users had
  failed every queued push daily on FCM NotRegistered (502), some since July. Expect their next rows
  to settle `skipped / no-device-token` and the habits queue's daily `failed` count to drop from
  ~20 to near zero: `SELECT "scheduledFor"::date, status, COUNT(*) FROM main."notificationQueue"
  WHERE "brandVariation" = 'habits' GROUP BY 1, 2 ORDER BY 1 DESC`.
- [x] **Decide whether the deploy should apply migrations a serving pod is missing.** _(Decided yes
  2026-10-13: `run-migrations.sh`'s verify pass now applies them in a Ready pod during the deploy step
  and logs `Applied migrations that serving code was missing: …`; `--verify-only` still applies
  nothing. Tests: `_bin/lib/tests/run-migrations-heal.test.js`.)_ It had printed "users-service is
  running code with 2 unapplied migration(s)" on three deploys (10-08, 10-10 ×2) and skipped them as
  out of scope because the rollout that carried them missed its deadline.
- [x] **Watch the first deploy after the heal lands for `Applied migrations that serving code was
  missing`.** _(Done 2026-10-13: the first deploy carrying it, CircleCI job 20156 for e1c154b, printed
  no heal and verified all four schemas caught up.)_ Any occurrence means an earlier step left a
  service ahead of its schema; find out which.
- [ ] **Read the 2026-10-19 weekly board.** Signups from 10-08..11 that never started a habit have all
  had the onboarding first-habit nudge (verified 10-13). If the board is still under ~10, the cause is
  the funnel, not the outage.

## Daily bonus (added 2026-10-11)

- [x] **Run the users-service migration after the deploy** _(Verified applied in prod `knex_migrations` 2026-10-13: batch 94, 2026-10-12 20:47 UTC.)_ (`20261011000001`: the `habits.daily_bonuses`
  ledger). Additive; nothing outside users-service reads it. Until it runs, the bonus fails closed
  inside the check-in (logged as "Daily bonus failed", the check-in still succeeds) and nobody is paid
  it — which also means running it late loses nothing but those days' bonuses.
- [ ] **Ship the habits build carrying the chameleon reveal** (`niche/HABITS-general`). The XP is paid
  on deploy regardless; until the build ships, users get it without seeing it. Kill switch:
  `HABIT_DAILY_BONUS_ENABLED=false`.
- [ ] **After two weeks, read the `Daily bonus awarded` spans** (`dailyBonus.rarity`/`bonusXp`)
  against the weekly board. The odds in `utilities/dailyBonus.ts` are a first guess sized to one
  check-in's XP; if the bonus moves the weekly board more than check-ins do, lower them.

## Test account isolation & cleanup (added 2026-10-08, docs/TEST_ACCOUNTS.md)

- [ ] **After deploy, have the Play review account (`rili.main@gmail.com`) sign out and back in**
  (or wait for its token to refresh). The flag rides in the JWT, so until then its new posts are
  still created public, and only the 6-hourly hide step catches them.
- [ ] **Confirm `rili.main@gmail.com` holds nothing worth keeping before turning on deletion.**
  If it's also used as a real company account, give Play a dedicated login instead and swap the
  email in `TEST_ACCOUNT_EMAILS`. Then read the first `Test account content cleaned up` logs
  (hide-only) and set `TEST_ACCOUNT_CLEANUP_ENABLED="true"` in
  `k8s/prod/users-service-deployment.yaml`. Deletion is permanent, and it covers the account's
  reactions too (#3073). Deploy reactions-service with or before users-service, or its cleanup call
  logs a 404 every tick until it catches up.
- [ ] **Check production for the `SpacesStore.reassign` damage** (fixed in the same change). It
  wrote the space's primary key, so look for `SELECT id, "fromUserId" FROM main.spaces WHERE id =
  '568bf5d2-8595-4fd6-95da-32cc318618d3'` (a space whose id became the super admin's user id) and
  for spaces whose `fromUserId` no longer exists in `main.users` (deletions that failed partway).
- [ ] **Update the Play Console app-access instructions** to say posts from the review account
  are visible only to that account, so a reviewer doesn't report "my post isn't in the public feed".

## Leaderboard rank-lost push (added 2026-10-07)

- [ ] **Confirm one `leaderboardRankLost` push lands in the Habits app on a handset and opens the
  leaderboard.** It borrows the `LEADERBOARD_RANK_MILESTONE` intent action and channel bucket, so no
  build is needed — but that reuse is exactly the kind of thing only a device can prove. Easiest
  repro: two test accounts on a quiet board, push one past the other at #3. It is queued, so it only
  sends where `NOTIFICATION_QUEUE_WORKER_ENABLED=true`.
- [x] **Run the users-service migration after the deploy** _(Verified applied in prod `knex_migrations` 2026-10-13: batch 93, 2026-10-07 22:07 UTC.)_ (`20261007000001_main.users.settingsPushLeaderboardAlerts`,
  additive, default true — neither automator reads `main.users` settings, so no cross-repo change).
  Until it runs, both leaderboard nudge queries fail on the missing column: rank-lost logs and sends
  nothing, the podium pass reports `podiumErrors: 1`.
- [ ] **Read the first Sunday's `podiumWithinReach` counters** on the "Habits daily digest completed"
  span. `podiumPassRan: true` with `podiumCandidates: 0` is normal on a sparse board; a high
  `podiumNudgesSkippedQuietHours` means the 9am-Chicago firing is too late for a large share of users.
- [ ] **Ship the habits build carrying the "Leaderboard alerts" switch** (niche/HABITS-general). Until it
  does, the column can only be changed by API, so every user is opted in.

## First-habit solo grace (added 2026-10-08, #3010)

- [x] **Run the users-service migration after the deploy** _(Verified applied in prod `knex_migrations` 2026-10-13: batch 94, 2026-10-12 20:47 UTC — four days late, see the engagement outage section.)_ (`20261008000001`: `habits.user_habits."soloGraceStartedAt"` plus a partial unique index). Additive; neither automator reads the column. Until it runs, every solo start that relies on the grace fails closed with 403 `solo-locked`, i.e. the old behaviour.
- [ ] **Ship the mobile first-session flow** (`niche/HABITS-general`) to make the grace reachable from onboarding. Server-side it is live on deploy: an installed build already shows "track solo" whenever `canCreateSolo` is true.

## Pact invite reminder (added 2026-10-08, #3062)

- [ ] **Watch `pactInviteReminders` in the first digest runs.** Logged as a JSON string on the
  "Habits daily digest completed" span. The first run picks up every invite 1–14 days old (11
  invites, 6 invitees on 2026-10-08), so expect one burst of `remindersQueued` and then a trickle;
  later runs should show the same invites under `remindersDeduped`. `reminderErrors > 0` with nothing
  queued means the pass is failing. Kill switch: `HABIT_PACT_INVITE_REMINDERS_ENABLED=false`.
- [ ] **On a handset with the Habits app, confirm a pact invitation push names the inviter and the
  habit, and that its Accept action accepts the pact** (lands on PactDetail with the "Pact accepted"
  toast) rather than opening the pending tab. Both the inline invite and the queued reminder now carry
  `pactId`/`habitName`; before this, neither did, and nothing server-side can see the difference.

## Onboarding nurture (added 2026-10-08, #3011)

- [x] **Run the users-service migration after the deploy** _(Verified applied in prod `knex_migrations` 2026-10-13: batch 94, 2026-10-12 20:47 UTC.)_ (`20261008000002`: the `habits.onboarding_messages` ledger). Until it runs, every claim fails and the pass sends nothing, so the order is safe either way.
- [ ] **Watch `onboardingNurture` in the first digest runs.** It is logged as a JSON string on the "Habits daily digest completed" span, with one counter set per message. On 2026-10-08 the reads matched 8 no-habit accounts, 8 unanswered seats for the inviter prompt, 0 emailed seats, and 6 founder candidates before the entitlement filter. `errors > 0` with nothing queued or emailed means a message is failing. Kill switch: `HABIT_ONBOARDING_NURTURE_ENABLED=false`.
- [ ] **On a Habits handset, confirm the three new display pushes render** (`habitsFirstHabitNudge`, `pactInviteUnclaimed`, `habitsFounderOffer`). They have no click action, so the tap only opens the app. Nothing server-side can see a push that fails to render.
- [ ] **therr-messaging-automator: rewrite `introHabits` to lead with the first habit.** It is the welcome email #3011 asked for, and it already reaches every opted-in Habits user, but its copy asks for a friend first ("Pick a habit… invite a friend or two"). The change is in the sibling repo, `src/locales/*.ts`.

## Join-request email (added 2026-11-07, docs/FEATURES.md → Open pacts)

- [ ] **Run the users-service migrations after the deploy** (`20261107000002`: adds
  `habits.pact_join_requests."emailReminderSentAt"`). Confirm with
  `SELECT column_name FROM information_schema.columns WHERE table_schema = 'habits' AND table_name = 'pact_join_requests' AND column_name = 'emailReminderSentAt'`.
  Until it has, the pass fails every run (`joinRequestEmails.emailErrors = 1`) and sends nothing; the rest
  of the digest is unaffected. Additive; neither automator reads this table.
- [ ] **Watch `joinRequestEmails` in the first digest runs.** It is logged as a JSON string on the "Habits
  daily digest completed" span. The first run emails about every request 1–7 days old, so expect a small
  one-off bump, then roughly one email per unanswered request. `emailErrors > 0` with nothing emailed
  means the pass is failing. Kill switch: `HABIT_JOIN_REQUEST_EMAILS_ENABLED=false`.
- [ ] **Read one join-request email in a real inbox** (single-request and multi-request copy, light and
  dark): open a pact on a test account, ask to join from another, then wait for (or trigger) the next
  digest after 24h.

## Open pacts (added 2026-10-05)

- [x] **Run the users-service migrations after the deploy** _(Verified applied in prod `knex_migrations` 2026-10-13: batch 92, 2026-10-05 17:17 UTC.)_ (`20261005000001`–`03`: `pacts.isOpen` /
  `openSuggestionSentAt`, `habit_goals.sourceTemplateKey` with its English-name backfill,
  `habits.pact_join_requests`). All additive, so neither automator is affected.
- [ ] **Watch `openPactSuggestions` in the first digest runs.** It is logged as a JSON string on the
  "Habits daily digest completed" span. Expect `suggestionsNoOpenMatch` to dominate until a few pacts
  are opened; `suggestionErrors > 0` with nothing queued or emailed means the pass is failing. Kill
  switch: `HABIT_OPEN_PACT_SUGGESTIONS_ENABLED=false`.
- [ ] **Confirm one `pactJoinRequested` push lands in the Habits app on a handset.** All three new
  types are display pushes with no click action, so they render on installed builds; the tap only
  opens the app. Routing it to the pact is the mobile half on `niche/HABITS-general`.
- [ ] **(2026-11-23) Watch `openPactHandoffs` in the first digest runs after the users-service deploy.** Logged as a
  JSON string on the "Habits daily digest completed" span. The first run will hand off every open pact whose
  creator has been quiet a week with someone waiting, and expire every request over 14 days old — expect a
  one-time spike in `pactsHandedOff` and `requestsExpired`, then a trickle. `handoffErrors > 0` means a pact
  was partly moved: search the logs for "failed to let a requester into a handed-off pact". Each handoff logs
  "open pact handed to a new host" with both user ids. Kill switch: `HABIT_OPEN_PACT_HANDOFF_ENABLED=false`
  (expiry keeps running; it only frees requesters' slots). Needs the push-notifications-service deploy too,
  or the new host's push falls back to the ordinary "X let you into their pact" copy — and so do the former
  creator's and existing partners' notices (`handoffFormerCreator` / `handoffPartner`, added 2026-11-26),
  which would then wrongly tell them "You're in!". Ship push-notifications-service with or before users-service.

## Authenticated image pulls (added 2026-09-20)

- [ ] **After the next `stage → main` deploy, confirm the three wedged services actually
  moved.** The 2026-09-20 deploy left `messages-service`, `websocket-service` and
  `maps-service` in `ImagePullBackOff` (Docker Hub anonymous pull rate limit — see
  `docs/DEPLOY_PIPELINE.md` → "Image pulls are authenticated"); their Deployments hold the
  new tag while the old Pod serves. The next deploy adds `imagePullSecrets` to every
  manifest, so all ten Deployments roll. Check the plan table shows no `WEDGED` warning
  afterwards and `kubectl get pods -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.spec.imagePullSecrets[*].name}{"\n"}{end}'`
  lists `dockerhub-pull-credentials` on every service Pod. If a Pod is still
  `ImagePullBackOff` *with* the secret, the account itself is capped — see the next item.
- [ ] **Give the cluster a read-only Docker Hub token.** `deploy.sh` currently writes the
  CI login (`DOCKERHUB_USER` / `DOCKERHUB_PASSWORD`, which can push) into the
  `dockerhub-pull-credentials` Secret. Create a read-only personal access token on the
  `therrapp` account, set it as the `DOCKERHUB_PULL_TOKEN` CircleCI project env var, and the
  next deploy swaps the Secret over. Also worth checking the account's plan: a free
  authenticated account is capped at 100 pulls/hour, which a full ten-Deployment roll plus
  node replacements can approach.

## Space claim queue repair (added 2026-09-19)

The prod repair itself ran 2026-09-19 14:42 UTC (`repair-space-claims`: 25 consumer
"Request a Space" rows released back to unclaimed inventory, the Pappadeaux claim recorded,
272 `geomCenter` values backfilled; no ownership moved). One follow-up survives it.

- [ ] **Reconcile any other claim-request emails against the queue.** Claims on spaces that
  already existed on the map wrote nothing before #2927; each exists only as an admin email.
  For every such email, `scripts/import-spaces/debug-space-claim --user-id <id> --title <name>`
  finds the space, and `repair-space-claims --claim <spaceId>:<userId>` (or
  `approve-space-claim`) records it. Section 7 of the audit SQL shows weekly volume to compare
  against the inbox.

## Coach waitlist demand test (added 2026-09-30) (#3049, #3053)

- [ ] **Import `coach_waitlist_submit` into Google Ads, or confirm it already is.** Ads → Goals →
  Conversions → Import → Google Analytics 4, property 549794383.
  `campaigns/habits-coaches-web.yaml` bids toward this conversion and has nothing to optimise
  without it. The GA4 side is done (checked 2026-12-17): key event marked, property linked to Ads
  account 7604290203, and `coaching_type`, `client_count` and `monthly_budget` registered.
- [ ] **Resume `FwH-Coaches-US-Search-2026Q4` only after the conversion import.**
  `./therrads campaign apply campaigns/habits-coaches-web.yaml --confirm`, review in the Ads
  UI, then `campaign resume`. It is created PAUSED at $15/day.
- [ ] **Decide on the coach view after ~$450 or ~30 days.** Build it if roughly ten coaches
  joined and most answered `20-40` or `40-plus` for monthly budget:
  `SELECT email, "coachesWaitlistDetails", "createdAt" FROM main."emailMarketingSubscribers"
  WHERE "isSubscribedToCoachesWaitlist" ORDER BY "createdAt" DESC;`
  Reply to each coach by hand as they arrive. The admin inboxes get an email per signup.

## iOS buildout (added 2026-11-17, docs/IOS_BUILDOUT_PLAN.md) (#3209)

The plan for getting the iOS app building again, Therr first on `general` and then Friends with
Habits on `niche/HABITS-general`, lives in `docs/IOS_BUILDOUT_PLAN.md`. Its 20 tickets are
sub-issues of #3209 (IOS-01 → IOS-20, #3210–#3229). The code work is tracked there. Only the
steps that need a person holding credentials are listed here. Five older iOS bullets in this
file now point at the ticket that closes them. Run `/ios-buildout` to continue the work;
`/work-plan` treats #3209 as one candidate and defers to that skill.

- [ ] **Renew the Apple Developer Program membership for team `22AN4MZ6H5` once both apps are
  ready to ship.** It lapsed; the team still exists (checked 2026-12-14). Friends with Habits is
  the reason to renew. After renewing, check whether App Store listing `id1569988763` survived.
  On-device testing, real push, App Attest, TestFlight and the store all wait on it. → IOS-17 (#3226)
- [ ] **Re-test denied permissions on one Android phone** (added 2026-12-22, #3409; the iPhone
  simulator half passed 2026-12-23 in both apps). Deny the camera, then add a photo to a moment: choosing an existing photo
  must work with no camera prompt, and the camera must show a message that opens Settings. Do the
  same with contacts (Connect → sync) and location (the map's recenter button, and adding a moment).
- [ ] **Back up the Therr iOS Firebase plist in the password manager**
  (`_bin/firebase/therr/GoogleService-Info.plist`, gitignored, so it exists only on the
  machines it was copied to). Add `_bin/firebase/habits/GoogleService-Info.plist` to the vault
  and the password manager once IOS-11 (#3220) registers the Habits iOS app.

## iOS demand tracking (added 2026-09-14) (#3049) (#3542)

- [ ] **Read the waitlist before committing to an iOS build.** The addresses are in
  `main."emailMarketingSubscribers"` with `"isSubscribedToIosWaitlist" = true`;
  `"brandVariation"` says which landing page the person came from.

  ```sql
  SELECT "brandVariation", count(*), min("createdAt"), max("createdAt")
    FROM main."emailMarketingSubscribers"
   WHERE "isSubscribedToIosWaitlist" = true
   GROUP BY 1 ORDER BY 2 DESC;
  ```

  Signups are a subset of demand, not a measure of it: the email is optional in both dialogs
  on purpose. The demand number is the click. GA4's `ios_interest_click` is **not** it: from
  2026-09-14 to 2026-12-17 GA4 had a click for only 1 of the 5 waitlist signups (#3542). Since
  #3542 both dialogs also record every opening in `main."iosInterestClicks"` (users-service, no
  personal data), so read clicks there and treat GA4 as the lower bound:

  ```sql
  SELECT "brandVariation", location, date_trunc('day', "createdAt")::date AS day, count(*)
    FROM main."iosInterestClicks"
   GROUP BY 1, 2, 3 ORDER BY 3 DESC, 1, 2;
  ```
- [ ] **Decide what to do about the App Store badges on the other ~12 web pages.** Only the
  two landing pages were changed. `Login`, `ViewSpace`, `ViewEvent`, `ListSpaces`, `Forum`,
  `ViewGroup`, `CityPulse`, `InviteLanding`, `InviteLinkLanding`, `UnderConstruction` and
  `Register`'s redirect still link `apps.apple.com/us/app/therr/id1569988763`, as does
  `getAppStoreUrl()` in `therr-js-utilities/constants/brandAppStores.ts` and the
  `apple-itunes-app` meta tag in `views/index.hbs`. If that listing is genuinely gone, the fix
  is to drop the `appStoreId` from `THERR_APP_STORE` and let the existing
  `appStoreUrl === undefined` branches hide the badge — the shared constant already models
  "this brand has no iOS build". Left alone here because it is a larger change than the two
  landing pages that were asked for.

## Daily streak & celebrations (added 2026-09-13)

- [ ] **Point a scheduler at `POST /habits/daily-streak/evaluate-all`, or leave it to
  the digest.** The pass that finalizes each user's local yesterday (and closes the elapsed
  leaderboard period) already runs inside the daily habits digest, so no new scheduler job is
  strictly required. An hourly Cloud Scheduler firing at the internal
  `POST /v1/habits/daily-streak/evaluate-all` would tighten it: users in zones far from the
  digest's `America/Chicago` firing currently wait until the next digest for the *scheduled*
  half. It is idempotent, so extra firings cost only queries. Decide, then check this off.
- [ ] **Set `DAILY_STREAK_BONUS_XP` if 5 is wrong.** Per day the daily streak is upheld by a
  real check-in (frozen days earn nothing). Server-side env var, default 5; `0` disables the
  bonus without a deploy.
- [ ] **Watch the first `localDate` backfill.** Migration
  `20260913000002_habits.habit_checkins.localDate.backfill.js` rewrites every legacy check-in's
  local day from `createdAt` + the user's timezone. It only touches NULL rows, so it is
  re-runnable — but confirm the row count matches the table's size and that no cohort landed on
  the `America/Chicago` fallback branch en masse (that branch is for check-ins whose user row is
  gone).
- [ ] **Confirm the first celebration reaches a real device.** The gate is server-side
  (`lastCelebratedDate`), so a client that fails to POST `/daily-streak/me/celebrated` will
  re-show the same day's screen on the next foreground. Verify one full loop on a device before
  the release goes wide.

## Push notification UAT (added 2026-08-31)

- [ ] **Configure the `post_deploy_uat` CircleCI job.** It ships disabled: with no
  credentials set it explains why it could not run and passes, so it is currently
  a no-op gate. Set `UAT_SUPER_ADMIN_EMAIL` and `UAT_SUPER_ADMIN_PASSWORD` as
  CircleCI project env vars for an account with SUPER_ADMIN access, and
  `UAT_BRAND` to the brand that account logs in under (the gateway rejects a JWT
  whose brand claim disagrees with `x-brand-variation`, so one job invocation
  covers one brand). Optionally set `UAT_USER_ID` to an account with a registered
  device — without it, a credential/project mismatch and an expired APNS auth key
  are both uncovered, since each needs a real device token to detect. Details:
  docs/PUSH_NOTIFICATIONS_DEBUGGING.md § Post-deploy UAT.

- [ ] **Decide whether to add a second `post_deploy_uat` invocation for HABITS.**
  Requires a habits-brand SUPER_ADMIN login. Habits is the active consumer bet and
  is the brand whose push routing has actually broken before, so it is arguably
  the one worth covering first.

## Habits pact renewal (added 2026-09-03)

- [ ] **Clean up the duplicate pending renewals already in production.** The
  re-commit duplicate bug (§ 2.6.3) is fixed going forward, but rows it already
  created carry no `renewedFromPactId`, so nothing links or hides them — an
  affected user still sees their duplicates until they are dealt with. They are
  identifiable as several `pending` pacts by the same `creatorUserId` on the same
  `habitGoalId`, created within seconds of each other:

  ```sql
  SELECT "creatorUserId", "habitGoalId", count(*), min("createdAt"), max("createdAt")
    FROM habits.pacts
   WHERE status = 'pending' AND "renewedFromPactId" IS NULL
   GROUP BY 1, 2 HAVING count(*) > 1
   ORDER BY 3 DESC;
  ```

  Abandon all but the newest of each group (`UPDATE habits.pacts SET status =
  'abandoned', "endReason" = 'mutual' WHERE id IN (…)`) rather than deleting
  them, so any `pact_members` and activity rows stay resolvable. Deliberately
  **not** done in the migration: which of a set of same-second pacts the user
  meant to keep is a judgement about their data, not a schema change, and a
  migration that guessed wrong would be unreviewable after the fact.

- [ ] **Check whether any affected user is left with no live cycle.** Abandoning
  the extras above is safe, but a user whose *only* remaining renewal was one of
  the abandoned rows ends up with a habit and no pact. The predecessor becomes
  re-committable again on its own (an `abandoned` successor un-supersedes it, by
  design), so the fix is to confirm the ended cycle reappears in their list
  rather than to hand-create a pact for them.

## Analytics & traffic (added 2026-08-24, from the GA4 review) (#3047, #3051, #3052)

- [ ] **Cut off the headless-Chrome crawler polluting the consolidated property.**
  1,010 of 1,156 sessions (87%) in Consolidated Domains (`549794383`) over the 60
  days to 23 Aug were Singapore desktop at 2.1% engagement and ~17s duration.
  Signature: Chrome/Windows at screen resolution **1280x1200** (799 sessions) and
  **800x600** (207), walking `/spaces/*` two-to-three sessions per URL across 969
  distinct landing pages — a JS-executing sitemap crawler from a cloud region, not
  an audience. It is not on the IAB list, so GA4's built-in bot exclusion misses it.
  > **A GA4 data filter cannot do this.** Data filters only support Developer and
  > Internal traffic; there is no country, resolution, or user-agent filter. The two
  > mechanisms that actually work are (a) block it at the edge — a Cloudflare or k8s
  > ingress rule on the source ASN/user-agent, which removes the load as well as the
  > analytics noise, and (b) pull the source IPs out of the ingress access logs, add
  > them under Admin -> Data streams -> Configure tag settings -> Define internal
  > traffic, then enable the Internal Traffic data filter to Exclude.
  Do this **before** the old GA4 properties are retired, or the consolidated
  property's only history is a baseline inflated roughly 8x.
  > Still open, re-measured 2026-09-03: **2,616 of 3,052 sessions (86%)** over the 30
  > days to 2 Sep, Singapore/Chrome/desktop, 28 engaged sessions (1.1%). It is confined
  > to `www.therr.com` — `habits.therr.com` reads clean at 130 sessions / ~15s
  > engagement — so paid-campaign reporting works around it via
  > `scripts/google-ads/settings.yaml` → `ga4.web_hostname`. That is a workaround for
  > one report, not a fix: the property's own totals stay inflated until this is blocked.
> **Standing correction, not a task: the habits app funnel excludes a synthetic device
> farm.** GA4 property `267810693` ("Friends with Habits") reported 136 new users for
> 6 Aug – 8 Sep 2026 against Play's 20 device installs; 66 of the 136 sit on four
> models (`OnePlus8Pro` 45, `sdk_gphone64_arm64` 9, `sdk_gphone_arm64` 6,
> `Android SDK built for arm64` 6), the `OnePlus8Pro` rows spread evenly across all
> twelve historical app versions at one session each. Not the `__DEV__` gate
> (`setAnalyticsCollectionEnabled(getAnalytics(), !__DEV__)` has been in `App.tsx`
> since 2023), and not filterable in GA4 — only Developer and Internal traffic are.
> Exclusion is therefore query-time, and retroactive: `SYNTHETIC_DEVICE_MODELS` in
> `scripts/google-ads/therr_ads/ga4.py` (applied to `fetch_app_funnel` by default and
> recorded in every report's `notes`), plus a **"Real Users"** segment on the GA4
> Explore funnel. Sanity check when reading either: `first_open` is **70**, not 136,
> for 6 Aug – 8 Sep. **Identified 2026-10-28:** the farm is Google Play's pre-launch report
> (Firebase Test Lab) — the rows land on each release day, on that release's version. Emulators
> are now matched by substring (`sdk_gphone*`, after `sdk_gphone16k_arm64` slipped past the
> exact list), and `TherrMobile/main/utilities/analyticsCollection.ts` turns analytics off when
> Test Lab's `firebase.test.lab` setting is set. The `surface` custom dimension is registered and reporting
> (`web` / `habits` / `landing` / `dashboard`), verified 2026-09-03.

- [ ] **Re-submit the habits sitemap to Search Console.** `habits.therr.com/sitemap.xml`
  grew from 3 URLs to 3 + `/blog` + one per cross-post, and later gained `/login`,
  `/verify-account`, `/emails/unsubscribe` and `/claim-pact/:token` as SSR routes — all
  four are `noindex` or transient, so the call is whether the generator should emit them
  at all, not whether to index them. This subdomain has almost no inbound links, so the
  sitemap is most of how those pages get discovered. While here, confirm
  `https://habits.therr.com/.well-known/assetlinks.json` still returns the
  `com.therr.habits` file and re-run the Play Console "App links" check — App Links
  verification fails silently if that host ever serves the default `app.therrmobile` one.
  (Supersedes three narrower 2026-05/08 entries for the same submission.)
- [ ] **Verify `therr-for-business` (property `351769800`) is tagged.** It returned
  zero rows for every window checked on 2026-08-24 — either not deployed or not
  collecting. The B2B funnel is Priority 1 in `docs/GROWTH_STRATEGY.md`, and it is
  currently unmeasured.

## Habits push pipeline (added 2026-08-29, from a production log + queue analysis)

The two P0 defects found in this analysis are **fixed on `general`** (FCM `data`
coercion in `createMessage`, and send-outcome reporting through
`predictAndSendNotification` -> `POST /notifications/send`), with regression
coverage in
`push-notifications-service/tests/unit/api/fcmDataPayload.test.ts`. What is left
here is what code cannot close.

- [ ] **Verify delivery in production once the fix reaches `main`.** The bug was
  invisible for ~3 weeks because the queue recorded `sent` for pushes that never
  left the process, so a green deploy is not evidence. After rollout, confirm the
  digest window (14:00 UTC) shows `Push successfully sent` and **not** `Push not
  sent` / `data must only contain string values`, and that a real handset receives
  one:
  ```
  gcloud logging read 'resource.type="k8s_container"
    resource.labels.container_name="server-push-notifications"
    ("Push successfully sent" OR "Push not sent")' --freshness=1d --limit=20
  ```
  Baseline before the fix: 77 `data must only contain string values` vs 19
  successful sends in 30 days, and 0 `failed` rows in `main."notificationQueue"`.
- [ ] **Ship the mobile release before promoting the `dailyHabitReminder` change.**
  It moved from an OS-rendered display notification to data-only so Notifee can
  render its "Check In" action button — the display path cannot carry one. The
  consequence is that the Android channel now comes from the client's
  `getAndroidChannelFromClickActionId` rather than the `channelId` the backend
  names, so `DAILY_HABIT_REMINDER` must be in `REMINDER_ACTION_KEYS`
  (`TherrMobile/main/constants/index.tsx`, on `niche/HABITS-general`) before this
  reaches production. On an app that predates that release the reminder posts on
  the DEFAULT-importance "General" channel: it still arrives, with no heads-up
  banner. Verify on a handset after both halves are out.
  **`eveningCheckIn` (the new "last chance" nudge) moved the same way and rides
  the same release** — `EVENING_CHECK_IN` is already in `REMINDER_ACTION_KEYS`
  and in the manifest, so it adds no new ordering constraint, but it inherits
  this one. Check both types on the handset in the same pass.
- [ ] **Watch `checkinNudgesRolledUp` in the first digest runs after deploy.**
  New counter: candidates recorded minus rows queued. It is the direct evidence
  the burst is gone — `streakAtRiskSent + dailyRemindersSent` now counts *users*
  notified, and this counts the pushes they are no longer getting. A persistent
  zero on a population that tracks multiple habits means the accumulator is not
  being fed. Watch `daily cap reached` fall at the same time, and watch for
  `spaced:` values in `notificationQueue."lastError"` — those are deferrals, not
  failures, and should clear within the hour.
> **Do not move the digest off 14:00 UTC.** Recorded here because it reads like an
> obvious improvement and is not. The digest no longer treats its own firing time as
> the delivery time — it reads each user's `settingsTimezone` and queues rows with an
> explicit `scheduledFor`, so the morning nudge lands in the user's local morning and
> the `eveningCheckIn` "last chance" nudge in their local evening. Moving the Cloud
> Scheduler job would only change which users' *decisions* get made late in their own
> day, and 14:00 UTC = 09:00 CDT is also the fallback delivery time for a user whose
> timezone is still unknown, so changing it would silently move their reminders.

- [ ] **Watch `usersWithoutTimezone` fall over the weeks after the mobile release.**
  It counts digest recipients with no usable `main.users.settingsTimezone`, who
  fall back to `America/Chicago` and therefore keep exactly the delivery time they
  had before. It starts at ~100% and should decline as installs update, because
  the value is only written by `registerDeviceForFCM` on the push path. **A flat
  line is the signal that the mobile half never shipped** — nothing else reports
  it, and every user on the fallback is a user this feature did nothing for.
- [ ] **Watch the first week of `lastChanceSent` against `streakAtRiskSent`.** The
  evening nudge is the only change here that *raises* send volume, so treat the
  first week as the real baseline. `lastChanceSent` can never exceed
  `streakAtRiskSent` (a live streak is required), and the gap is accounted for by
  `lastChanceNotScheduled` + `lastChanceSkippedNoStreak` +
  `lastChanceMutedByPreference` — all three are pushes withheld on purpose. The
  number that says the anti-spam side is working is **not** in the response: count
  `already-checked-in` in `main."notificationQueue"."lastError"`, which is the
  send-time gate dropping evening rows for users who checked in during the day.
  Expect it to be a large fraction of `lastChanceSent`; a persistent zero means
  the gate is not firing and users are being nagged after they have already done
  the thing. Kill switch is `HABIT_LAST_CHANCE_REMINDERS_ENABLED=false` on
  users-service — no deploy needed.
## Standing items (always re-verify after a deploy that touches the area)

- [ ] **Submit / re-submit sitemap to Google Search Console** after any change
  that adds, removes, or restructures SSR routes (`therr-client-web/src/server-client.tsx`,
  `therr-client-web/src/sitemap.ts`). See `docs/GROWTH_STRATEGY.md` Priority 1.
- [ ] **Re-verify `/.well-known/` responses** after any change to the static
  middleware in either web server (`therr-client-web/src/server-client.tsx`,
  `therr-client-web-dashboard/src/server-client.tsx`). `express-static-gzip@3`
  bundles its own `serve-static`/`send`, whose `dotfiles` default is `'ignore'`,
  so any dot-directory path that stops being explicitly routed falls out of the
  static middleware into the SSR catch-all and answers **HTTP 200 with an HTML
  page** — no 404, no alert, and Android App Links verification silently stops
  passing. Confirm every claimed host returns `application/json`:
  `for h in therr.com www.therr.com habits.therr.com www.habits.therr.com dashboard.therr.com; do curl -s -o /dev/null -w "$h %{http_code} %{content_type}\n" https://$h/.well-known/assetlinks.json; done`
- [ ] **Verify Stripe webhook signature secret** is set in production env after
  a webhook handler change (`therr-services/users-service/src/api/stripe.ts`).
  Mismatched secrets silently 401 — no error is surfaced to the user.
- [ ] **Warm up AWS SES sender reputation** before scaling unclaimed-space
  email batches. Stay ≤ 50/day for the first week; monitor bounce rate < 5%
  in the AWS SES dashboard. See `docs/GROWTH_STRATEGY.md` Email Deliverability.
- [ ] **Confirm Firebase / FCM credentials match the brand variation being
  deployed** (`therr-services/push-notifications-service/src/api/firebaseAdmin.ts`).
  Per-brand Firebase apps are loaded by env var; a stale value will silently
  send pushes from the wrong project. Verify without guessing:
  `GET /v1/push-notifications-service/notifications/diagnostics` (SUPER_ADMIN)
  reports the resolved project id and apns topic per brand — see
  `docs/PUSH_NOTIFICATIONS_DEBUGGING.md`.
- [ ] **Run unconsumed migrations** on each service after any change under
  `therr-services/<service>/src/migrations/**` lands on `main`.
  **Now automated for `main` deploys** via `_bin/cicd/run-migrations.sh`
  (invoked from `_bin/cicd/deploy.sh`): it runs `npm run migrations:run` inside
  the freshly rolled-out pod for each of the five migration-owning services
  whose `src/store/migrations` changed. Still run manually when the opt-out
  (`RUN_MIGRATIONS_ON_DEPLOY=false`) is set, for stage/non-`main` DBs, or to
  apply a migration ahead of its image. Command per service:
  `npm run migrations:run` (verify per-service `package.json`).
- [ ] **Invalidate CDN cache for assets** (`docs/CLOUDFLARE_CDN.md`) after any
  change to global CSS, brand assets, or favicons.
- [ ] **Add any new web origin to `URI_WHITELIST`** in
  `k8s/prod/api-gateway-service-deployment.yaml` in the same change that adds it
  to `k8s/prod/ingress-service.yaml`. Production CORS is enforced
  (`therr-api-gateway/src/index.ts` uses `cors(corsOptions)` gated on
  `URI_WHITELIST`), and a missing origin surfaces only as a preflight with no
  `Access-Control-Allow-Origin` — which reads like a frontend bug, not a config
  one. This exact gap broke `dashboard.therr.com` login in July 2026. After
  applying, confirm the env is live on the running pod rather than just in the
  image: `kubectl set env deployment/api-gateway-service --list | grep URI_WHITELIST`.
  Mobile is unaffected (it sends no Origin header).
- [ ] **Verify users-service reaches the ephemeral Redis after deploy.**
  `REDIS_EPHEMERAL_HOST`/`REDIS_EPHEMERAL_PORT` were missing from
  `k8s/prod/users-service-deployment.yaml` while `src/store/redisClient.ts`
  read them. `Number(undefined)` is `NaN`, so ioredis rejected the socket
  outright rather than falling back to a default — production logs
  `RangeError [ERR_SOCKET_BAD_PORT]` on every boot and the client never
  connects, so cross-app handoff codes and the thought-distributor gate have
  never worked in production. Confirm the pod logs `users-service connected to
  ephemeral Redis` (and no `REDIS_EPHEMERAL_CONNECTION_ERROR`), then exercise
  one handoff.

## Marketing attribution (docs plan: `therr-workspace/docs/MARKETING_ATTRIBUTION_PLAN.md`)

Phases 1–4 have shipped in code. These are the steps code cannot do — external
console configuration, and one verification that gates a payments change.

The plan → Stripe product mapping was verified 2026-08-12 and
`isStripeCheckoutSessionsEnabled` is `true` in every env block, so Checkout Sessions serve
**production** buyers and the legacy Payment Links remain only as the in-code fallback when
session creation fails. That is what arms the first item below.

- [ ] **Run one live-mode purchase per plan now that the flag is on.** Confirm the amount,
  the 14-day trial, and that `/payment-complete/:sessionId` grants the right access level for
  basic, advanced and pro. The flag is armed in production, so a wrong price or a missed
  grant now affects real customers rather than falling back to a Payment Link.
- [ ] **Add `stripe.com` to the GA4 referral exclusion list** (Admin → Data Streams → the
  stream → Configure tag settings → List unwanted referrals). Checkout redirects off-site
  and back, so without this the return is attributed to `stripe.com / referral` and the
  `purchase` event is severed from the campaign that produced it — which defeats the point
  of moving off Payment Links.
- [ ] **Configure cross-domain measurement in GA4 admin** for therr.app, therr.com,
  business.therr.com, dashboard.therr.com, habits.therr.com (Admin → Data Streams →
  Configure tag settings → Configure your domains). The tag-side `linker` config is now
  deployed on all surfaces, but it only decorates outbound links — the receiving property
  honours `_gl` only when the admin list includes the domain.
- [ ] **Mirror the consolidated GA4 measurement id into `therr-landing`.** The property exists
  and `global-config.js` → `googleAnalyticsKeyUnified` is set to `G-R7CY0Z1ZRM` in all three
  env blocks, so this repo's clients already dual-report. Still owed: the commented block in
  `therr-landing/index.html` (a sibling repo — no CI here covers it), or the landing page
  keeps reporting into the old property alone. GA4 cannot backfill across properties, so
  leave the old properties running for at least a month before retiring them.
- [ ] **Set up the Google Analytics MCP** and run the loop —
  `therr-landing/.claude/commands/marketing-loop.md` has the analysis; the plan doc's
  Phase 5 has the three setup commands. Client-side config, not a repo artifact.

## Pending campaign / outreach actions

- [ ] **Run the first unclaimed-space email batch** (`scripts/import-spaces/send-unclaimed-emails`,
  start with `--city chicago --limit 50`). 90-day validation milestone — see
  `docs/GROWTH_STRATEGY.md`.
- [ ] **Register Apple Developer account and submit iOS build** —
  removes the iOS gap from the B2B pitch. → now IOS-17 (#3226) and IOS-20 (#3229), § iOS buildout.
- [ ] **Run OSM import for Chicago/LA at scale** to populate email inventory.
- [ ] **Run `source-emails-websites` overnight cron for highest-density city**
  to populate `businessEmail` before the next batch.

## Paid acquisition — Friends with Habits (added 2026-08-28)

Tooling is built (`scripts/google-ads/`) and both campaign specs validate. These
are the steps code cannot do. Strategy, thresholds and the decision log live in
`docs/PAID_ACQUISITION_PLAYBOOK.md`.

> **Read the GA4 baseline before spending.** 5 Jun – 2 Sep 2026, organic, from the
> "Friends with Habits" Android stream on property `267810693`: **182 installs → 75
> started a profile (41%) → 14 verified a phone (7.7%) → 2 sent an invite (1.1%)**,
> with a 26% uninstall rate. Paid traffic is colder than that. The PRODUCT question
> is therefore already substantially answered, and the instrumentation and
> onboarding items below are what a campaign is waiting on — not the credentials.

> **Credentials are done and are not the blocker.** Google Ads API access at Basic level
> was granted 2026-09-14 (note for next time: access levels moved out of the Ads UI API
> Center into Cloud Console → APIs & Services → Google Ads API, on the project owning the
> OAuth client), the Desktop-app OAuth client is created and `./therrads auth check`
> reaches 4 accounts, and `settings.yaml` → `customer_id: "7604290203"` /
> `config.yaml` → `login_customer_id: "3076709152"` are both set and reachable. Reads and
> `campaign apply --validate-only` succeed live.

- [ ] **Set the Cloud project's OAuth consent screen to "In production".** While
  it is in *Testing*, Google expires the refresh token after 7 days with no
  warning and no distinguishing error — this is the cause of "it worked last
  week" for every tool built on this API.
> **Conversion setup re-read live on 2026-10-09.** Done since 2026-09-14: habits
> `First open` (`7586156155`) is ENABLED and primary, `phone_verify_success`
> (`7586157256`) ENABLED as secondary; property `549794383` is Ads-linked and
> `Consolidated Domains (web) sign_up` (`7825267363`) is ENABLED and primary, with
> `coach_waitlist_submit` (`7825267372`) beside it. `FwH-App-US-Installs-2026Q3` (campaign id
> `24331885080`) went live the same day; the three legacy Therr campaigns in the
> account are PAUSED and already past their end dates.

- [ ] **Read the App campaign on 2026-10-20**, the day after its 2026-10-19 end date:
  `./therrads analyze --days 7` (covers 10-13 to 10-19, the post-PRESENCE week), then
  check `main."userAcquisition"` for `utmCampaign = 'fwh-app-us-installs-2026q3'` (the
  referrer item below). Switched to PRESENCE location targeting 2026-10-12, which
  restarted learning. Day-3 read (2026-10-09 to 11, before the fix): 6 installs at
  $4.49 each, 9 paid first opens → 3 profile starts → 0 sign-ups, 3 uninstalls.
- [ ] **Fix the coach Short (`_1vXPuQiVHk`) and attach it.** Its 0:08–0:10 end card is a
  blank white box (needs the app name + official Play badge), and its "coach" line
  promises a feature the app does not have. Upload the fixed cut as a new unlisted video,
  replace the URL in `campaigns/habits-app-install.yaml`, attach it in the Ads UI.
- [ ] **Link Google Ads to the Play Console** (Play Console -> Settings ->
  Google Ads links). No longer blocking — the App campaign optimises on the
  Firebase `First open` action — but there is no `GOOGLE_PLAY_DOWNLOAD`
  conversion for `com.therr.habits` without it, so Play-reported installs are
  invisible to Ads.
- [ ] **Import the rest of the habits key events into Google Ads.** Already
  imported (HIDDEN, which is right for run 1): `habit_pact_create`,
  `habit_pact_accept`, `habit_checkin_complete`, `habits_founder_unlock_purchase`.
  Still to import from property `267810693`: `habit_invite_sent`, `habit_solo_start`,
  `habits_premium_subscription_purchase`, all marked as key events in GA4 on
  2026-12-17. `habits_paywall_view` is left out on purpose: it is a view, not an
  outcome. Needed before run 2 switches bidding to `OPTIMIZE_IN_APP_CONVERSIONS_*`.
- [ ] **Set `settings.yaml` -> `product_db.enabled: true`** against the READ
  replica once credentials are sourced. Ads and GA4 alone cannot answer whether
  paid users activate or pay; that join lives only in our own database.

### Code work this unblocks

Both mobile prerequisites shipped on `niche/HABITS-general` 2026-09-03 in versionCode
35 / 1.5.0: the six GA4 activation/purchase events (all on server-confirmed paths,
`habits_founder_unlock_purchase` carrying `value`/`currency` so it imports as a value
conversion), and the Play Install Referrer wiring (first-party `InstallReferrerModule.kt`,
parsed in `main/utilities/installReferrer.ts`, attached in both register paths, no
backend change needed — it refuses to treat Play's own
`utm_source=google-play&utm_medium=organic` placeholder as a campaign).

- [ ] **Confirm the install-referrer attribution once a real paid click lands.** It is
  unverifiable until then. The first thing to check after the campaign starts serving is
  whether a `main."userAcquisition"` row appears with
  `utmCampaign = 'fwh-app-us-installs-2026q3'`.

## Skill-generated items (auto-appended)

- [ ] (2026-12-22, /work-plan #3013) After the client-web deploy, open `https://habits.therr.com/invite/<a test account's username>`
  on an iPhone, tap **Join on the web**, and register with a `+test` address. After verifying and signing in, check that
  the two accounts are connected (`main."userConnections"`, `requestStatus = 'complete'`). The browser half is unit-tested;
  the whole trip has not been run.
- [x] (2026-11-30, plus-launch #3275) **Create the Plus subscription in Play Console** _(Done 2026-12-08:
  the founder created and activated both base plans and the trial offer. Before that,
  `habits.subscription_purchases` held 0 rows, so no subscription had ever been verified in prod.)_
  Product `habits_premium_monthly` on `com.therr.habits` with two base plans:
  `annual` at **$24.99** (auto-renewing, yearly) carrying a **7-day free-trial offer tagged `trial`**
  (eligibility: new customers), and `monthly` at **$3.99**. The base plan ids must be exactly `annual`
  and `monthly`: `listPlusPlans` drops any base plan it does not know, without an error.
- [ ] (2026-12-08, plus-launch #3275) **Set MXN and CAD explicitly on every Habits product and
  reprice the Founder Pass.** Split out of the item above, because only the product, base plans and
  offer were confirmed. Starting points: MX$49/mo, MX$299/yr, Founder Pass ~MX$199. Reprice
  `habits_lifetime_founder` to **$19.99**. Set these by hand rather than letting Play auto-convert.
- [x] (2026-12-08, plus-launch #3274) **Confirm the Play Console side of RTDN.** _(Confirmed 2026-12-08: the founder cancelled a real Plus trial (GPA.3393-5865-5730-52288) in the Play Store, and its row read `SUBSCRIPTION_STATE_CANCELED` within a minute, hours before the 14:00 UTC digest could have changed it. That purchase was not a test purchase. It expires 2026-12-15; check that `HABITS_PREMIUM` is gone from that account then.)_ The item below
  proves the server half (the endpoint answers 401). It does not prove that Monetization setup →
  Real-time developer notifications names the Terraform topic. Set it there, press **Send test
  notification**, and look for `Handled a Play billing notification` with `rtdn.kind: testNotification`
  in the users-service logs. Until then, a cancellation or refund is revoked only by the daily digest pass.
- [x] (2026-11-30, plus-launch #3274) **Wire Play RTDN.** _(Done 2026-12-01: #3326 put both env vars on prod users-service; the endpoint now answers an unauthenticated POST with 401, not 503.)_ In therr-infra-terraform (write the change,
  review, then apply): a Pub/Sub topic, `google-play-developer-notifications@system.gserviceaccount.com`
  as Publisher on it, and a **push** subscription to
  `https://api.therr.com/v1/users-service/habits/billing/rtdn` with OIDC auth as a dedicated service
  account and an explicit audience. Set `HABITS_RTDN_AUDIENCE` (that audience) and
  `HABITS_RTDN_SERVICE_ACCOUNT_EMAIL` (that account) on prod users-service. Then Play Console →
  Monetization setup → Real-time developer notifications → the topic → **Send test notification**;
  users-service logs `Handled a Play billing notification` with `rtdn.kind: testNotification`. Until
  then the endpoint answers 503 and the daily digest pass is the only revocation path (≤ ~1 day lag).
- [x] (2026-11-30, plus-launch #3274) **Grant the Play service account "Manage orders and
  subscriptions"** _(2026-12-01: already granted, no change needed.)_ (needed for `voidedpurchases.list`; it already has "View financial data"). Without
  it the digest's voided pass logs `Habits voided-purchase pass failed` and refunds are not revoked.
- [x] (2026-11-30, plus-launch #3274/#3276/#3277) **Confirm the two users-service migrations ran**: _(Confirmed in prod 2026-12-01.)_
  `20261129000002_habits.subscription_purchases.basePlanId` and `20261129000003_habits.streaks.shieldRefilledAt`
  (`\d habits.subscription_purchases` shows `basePlanId`/`offerId`; `\d habits.streaks` shows
  `shieldRefilledAt`). Without the second, a Plus check-in's refill write fails and is logged, not fatal.
- [ ] (2026-11-30, plus-launch #3274) **License-tester run on the internal track**: subscribe to
  `monthly` (5-minute test renewals), cancel, and confirm `HABITS_PREMIUM` is gone within one
  renewal cycle (RTDN) or by the next digest; buy `annual` and confirm the row records
  `basePlanId = 'annual'` and a 201; refund a test founder purchase and confirm `HABITS_LIFETIME`
  is removed by the next digest. Check the digest response's `billingReconcile` counters.
  Test from a **new, non-admin** app account. `SUPER_ADMIN` counts as entitled
  (`hasHabitsPremiumEntitlement`), so an admin account sees the subscribed card and no buy button.
  The test also checks the "Manage subscription" link on the subscribed card and in Settings: it
  should open Play's subscription page for `habits_premium_monthly`.
  Before the run, add the Google account **the Play Store has selected on the phone** under License
  testing. The first purchase (2026-12-08) used a different Play account, so it was a real 7-day
  trial (`isTest = false`) and did not show under the account the founder checked. On a test purchase
  the Play sheet shows "Test card, always approves".

> Skills (`/quality-peer-review`, `/quality-peer-review-niche`, `/seo-audit`,
> `/security-review`, `/db-migration-scaffold`) append items to this section
> when their report identifies a step that must run after deploy. Format:
> `[ ] (YYYY-MM-DD, /<skill-name>) <action> — <why>`

<!-- skill-followups:start -->
- [ ] (2026-12-23, /work-plan #3009) **On a handset, before the Friends with Habits release that carries the link invite:**
  start a new habit, choose "Invite a friend with a link", and send the link to a phone with a second test account. The
  second account opens it and is in the pact without typing a code, and GA4 DebugView shows `habit_pact_accept` with
  `source: claim-link`. Then share again from the pact screen: it is a new link, because the first was claimed. Only unit
  tests cover this so far. Four weeks after the release, compare `habit_invite_sent` with `via: link` against it.
- [ ] (2026-12-25, /work-plan) **Two weeks after the gateway and users-service deploy, check that the new ownership checks
  refuse nobody they should not.** In Honeycomb (`therr-api-gateway`, last 14 days), count people with a 404 on
  `/v1/users-service/users/notifications/*`, and on POST to `/habits/checkins`, `/habits/pacts`, `/habits/user-habits` and
  `/habits/journal`. Each should be about 0. Also look for 400s with the message "Invalid request path": no app sends one.
- [ ] (2026-12-24, /work-plan #3666) **In the review of the next Therr release and the next Friends with Habits release,
  check on a phone or simulator that these screens are current after you come back to them:** Achievements,
  Groups, Drops and My Drafts, plus My QR Codes in Therr and Journal in Friends with Habits. They now load once when they open instead of twice. Open
  each one, change something on a screen it leads to (join a group, open a drop, delete a draft), and go back: the change
  shows. In Drops, switch to "You Left" first, then do the same.
- [ ] (2026-12-24, /work-plan, PR #3667) **In the review of the next Friends with Habits release, check on a phone or
  simulator that the dashboard is current after you come back to it.** It now loads once when it opens instead of twice.
  Open a habit, check in there and go back: the dashboard shows it as done. Do the same after opening the app from a push
  that lands on another screen. Two weeks after the release, compare dashboard loads in Honeycomb (`therr-api-gateway`,
  `span.kind = server`, target containing `leaderboards?scope=league&period=week&limit=1`) with distinct person and
  3-second buckets. In the 14 days to 12-24 it was 2,241 loads in 1,675 buckets; the two should be close to equal.
- [ ] (2026-12-23, /work-plan #3393) **After maps-service and the gateway deploy, open My QR Codes in the app and check
  that your events load.** Until then, opening that screen restarts maps-service for everyone (about 35 seconds of
  errors). A week later, search the service logs for `UNCAUGHT_ROUTE:ERROR`: each one is a request that used to restart
  its service, and the error line above it says what to fix.
- [ ] (2026-12-23, /work-plan) **On an Android phone running the next Therr release, check that background location
  survives a new login token.** Turn on background location, wait until the token expires (a day without "remember me"),
  open the app, then close it. Uploads should go on. Two weeks after the release, count
  `POST …/location/process-user-background-location` by status in Honeycomb (`therr-api-gateway`): about 6,000 of 7,000
  were a 401 in the 30 days to 12-23. Phones where the app stays closed past the token's life still fail.
- [ ] (2026-12-23, /work-plan #3394) After the services and both web servers deploy, check in Honeycomb that no new
  span has a credential in its URL: over the last hour, `http.target` contains `token=` should return only values with
  `XXREDACTEDXX`, and `user.deviceToken` should have stopped being written. Check `request.query` for `"code":` and
  `"token":` the same way.
- [ ] (2026-12-23, /work-plan) **Two weeks after the gateway deploys, check that profile saves are no longer refused at the
  gateway.** In Honeycomb (`therr-api-gateway`, last 14 days), count the people with a 400 on
  `PUT /v1/users-service/users/<id>` and no `error.message` (the gateway refused it, not users-service). It was 9 of 133
  people in 30 days. `validation.parameters` on those spans now names the refused fields, so any that are left say why.
- [ ] (2026-12-23, /work-plan) **After users-service deploys and the next Friends with Habits release, decline a pact
  invite.** Under "All pacts" the pact shows as an ended row with no Accept or Decline. Then invite two people to one
  pact and decline as the first: the second can still accept. Two weeks after the release, check in Honeycomb
  (`therr-api-gateway`) that `PUT …/habits/pacts/*/accept` answers no more 400s from the new version.
- [ ] (2026-12-23, /work-plan #3378) **Two weeks after the gateway and users-service deploy, check that logout stopped
  answering 400.** In Honeycomb (`therr-api-gateway`, last 14 days), count the people with a 400 on
  `POST /v1/users-service/auth/logout`. It was 11 of 48 active app users; the target is 0. If some remain, the missing
  username was not the only cause. Do this before turning on `REFRESH_TOKEN_REVOCATION_ENFORCED`.
- [ ] (2026-12-23, /work-plan #3632) **On 2027-01-19, check that contact lookups are no longer refused.** Needs the
  gateway deployed by 2027-01-04. In Honeycomb (`therr-api-gateway`, last 14 days), count the people with a 429 on
  `find-people` against everyone who used it. It was 7 of 10; the target is 1 of 10 or fewer. If it has not moved, look
  at the general per-IP limiter, or at syncs the app starts by itself.
- [ ] (2026-12-23, /work-plan #3633) **After the gateway deploys and the next Friends with Habits release, invite a phone
  contact from an unverified account.** The "Verify Your Phone" dialog shows and the contact stays "Invite". Verify, go
  back and invite again straight away: it is accepted. On 2027-02-02, check in Honeycomb how many people refused with a
  403 on `multi-invite` later sent one (it was 0 of 5; the target is 2 of 5).
- [ ] (2026-12-23, /work-plan #2990) **First charity pledge read-out, then again after 6-8 weeks of pledges.** Run
  `npm run report:retention -- --env-file <path>` (a local script, no deploy) and read sections 12 and 13. Post them on
  #2990. Section 13 says "Skipped" until `20261222000001_habits.pledge_misses` has run. The rule in § 2.8 is to stop at
  Phase A if pledged habits do not keep people longer, so #2991 waits on this. With under about 20 `d30_eligible`
  pledged habits, treat the numbers as too small to decide on. The SQL was checked on a hand-counted local fixture,
  not on production.
- [ ] (2026-12-22, /work-plan #2990) **After users-service deploys, confirm missed pledge weeks are recorded.**
  `20261222000001_habits.pledge_misses` runs with the deploy. After the next Monday digest, the
  `pledgeVerdicts` attribute on the digest's completion log should show `pledgeMissesRecorded` equal to
  `pledgeMissesQueued` plus `pledgeMissesMutedByPreference`, with `pledgeErrors` at 0. Do not cut a Habits release with the miss card before this is on `main`.
- [ ] (2026-12-23, /work-plan #3009) **After users-service and the gateway deploy, claim one pact share link.**
  `20261223000001_habits.pact_link_seats` runs with the deploy. With a test account's pact, call
  `POST /users-service/habits/pacts/<id>/link-seat`, open the returned `/claim-pact/<token>` link in the app as a
  second test account, and check that account is an active member and a third one gets "already used". Do not ship the
  wizard's share button on this route before it is on `main`.
- [ ] (2026-12-22, /work-plan #2990) **Try the missed-pledge card on a handset before the Habits release that carries
  it (#3615).** For an account with an unanswered `habits.pledge_misses` row: tap the push (it opens the pact), tap
  the donate button (the charity's page opens), tap "Done, I gave" (the card goes away), then check that the
  partner's phone shows the "Gave ..." line. Only unit tests cover this so far.
- [ ] (2026-12-22, /work-plan #3009) **After client-web deploys and a Friends with Habits release carries the app
  half, install from an invite.** On an Android phone that has never had the app, open
  `https://habits.therr.com/invite/<a test account's username>`, tap the Google Play button, install and open the
  app from Play. It should open sign-up with the invite code filled in, and the new account should be connected to
  the inviter. Install referrers only exist for a real Play install, so a sideloaded build cannot show this. Ship
  the app release first if you can: an older app saves the whole referrer, including a magic link's token, in
  `main."userAcquisition"."referrer"`; the new one leaves those tokens out.
- [ ] (2026-12-22, /work-plan) **After websocket-service deploys, check direct messages on two
  handsets with Friends with Habits.** (a) Both open the thread from the pact's message button and
  send: each message appears on the other phone without leaving the screen. (b) With both
  apps open, open the thread from the list of online connections, force-close the other phone's app,
  then send without leaving the thread: the closed phone gets the push. Pushes are limited to one per sender every 20 minutes, so wait that out after (a), or use
  a different sender.
- [ ] (2026-12-23, /work-plan #3009) **After client-web deploys, accept a pact link in a browser.** With a test
  account that has a pending pact invitation, open its `/claim-pact/<token>` link signed out, tap "Accept it on the
  web" and sign in: the web app should say the pact has started and list the habit. Once the link seats in #3618 are
  live, repeat with a new account through "Create your account", on an iPhone if you can.
- [ ] (2026-12-21, /work-plan, #3015) **Mark the onboarding events as GA4 key events, then read the
  corrected funnel once.** In property `267810693` → Admin → Key events, mark `sign_up_complete`,
  `onboarding_complete` and `phone_verify_code_success`, and check `habit_pact_accept` is marked.
  `phone_verify_success` fires when the code is *sent*, so unmark it unless an Ads conversion still
  needs it. Then, with `product_db.enabled: true`, run `./therrads report product --days 90` and
  post the invited, accepted and unlock numbers on #3015, then close it. No deploy is needed.
- [ ] (2026-12-19, /work-plan, #3542) **After the iOS-click logging deploys, confirm it records.**
  The users-service migration `20261219000001_main.iosInterestClicks.js` creates the table on deploy.
  Then: (1) open the iOS dialog once on habits.therr.com and once on www.therr.com, one of them with
  `googletagmanager.com` blocked, and check both rows appear (`SELECT * FROM main."iosInterestClicks"
  ORDER BY "createdAt" DESC LIMIT 5;` via `/prod-db`); (2) in a browser with no blocker, confirm the
  www.therr.com click reaches GA4 property `549794383` in DebugView (the code path reads correctly;
  it has never recorded an event there). After four weeks, compare the table against GA4 by host and
  note the gap on #3542.
- [ ] (2026-12-19, /work-plan, #3160) **After users-service deploys and the niche/HABITS-general build
  carrying the pact-chat photo ships, check partner proof photos on two handsets.** Confirm the
  migration ran: `SELECT count(*) FILTER (WHERE "isVisibleToPact") FROM habits.proofs` (0 before the
  app ships). Then, in a pact, check in with a photo from the new build (the screen should say "Your
  pact partners will see this photo"), wait about a minute for moderation, and open pact chat on the
  partner's phone: the photo shows on the check-in card. A photo uploaded before the change, or from an
  older build, must still show only the "Photo proof" marker.
- [ ] (2026-12-17, /work-plan, #3529) **After the comparison pages deploy, submit them to Google
  Search Console and re-check them.** Request indexing for `https://habits.therr.com/vs/habitshare`,
  `/vs/habitica`, `/es/vs/habitshare`, `/es/vs/habitica`, `/fr/vs/habitshare` and `/fr/vs/habitica`
  (URL Inspection → Request indexing), and resubmit `https://habits.therr.com/sitemap.xml`. Check one
  page in the Rich Results Test (FAQ + breadcrumb should be valid). On or after 2027-01-28, compare the
  HabitShare/Habitica queries (habitshare, habit share app, habitica alternative) against the
  2026-12-16 baseline in #3529 (all page 3 or lower, 0 clicks). Every ~3 months, re-check each
  competitor cell against that app's store listing; when you do, update the date in the
  `ui.footnote` of `therr-client-web/src/habitsCompareLocales/*/dictionary.json` and
  `HABITS_COMPARE_PAGES_UPDATED` together. The Founder Pass wording turns itself off after
  2027-01-31 (`isFounderPassOnSale`), so nothing needs editing on Feb 1.
- [ ] (2026-09-29, /work-plan) **Run the users-service migration
  `20260929000001_habits.pact_members.pledge`, then watch `pledgeVerdicts` in the digest
  log.** Adds the nullable `pledge` jsonb that charity pledges (§ 2.8 Phase A, #2990) live
  in. Until it runs, `PUT /habits/pacts/:id/pledge` 500s and the digest's pledge pass logs
  one error per run and queues nothing. Nothing calls either before the mobile half ships,
  so the order is forgiving, but run it with this deploy. After that, the digest span's
  `pledgeVerdicts` JSON should read `pledgeMembersEvaluated: 0` until the first pledge exists.
  Once members have pledged, `pledgeVerdictsCovered` is the check that matters: it counts
  weeks a streak freeze saved, and every one of those must stay silent. A `pledgeMissed`
  push that follows a `streakFreezeUsed` for the same week is a bug in
  `utilities/pledgeVerdict.ts`. Kill switch: `HABIT_PLEDGE_VERDICTS_ENABLED=false`.
- [ ] (2026-09-29, /work-plan) **Open each charity's donation link on a handset before the
  pledge picker ships.** `PLEDGE_CHARITIES` in `therr-js-utilities/constants/habitPledges.ts`
  holds seven `donateUrl`s. From curl, every one returned 200, a redirect or a bot-block
  403, so none looked dead, but none has been opened in a real browser. The miss card links
  out to these, and a dead link is where the pledge gets honoured.
- [ ] (2026-09-29, /work-plan) **Do not cut a Habits release that carries the pledge picker
  until users-service is on `main` and `20260929000001_habits.pact_members.pledge` has run.**
  The picker (`PledgeCard` on `PactDetail`, `niche/HABITS-general`) calls
  `PUT /habits/pacts/:id/pledge`. That endpoint is on `stage`, not `main`, as of this entry. On
  a production API without it, "Save pledge" fails with a toast. Nothing breaks, but it is the
  first thing a user pledging would see. Once both are live, pledge on a real pact from a
  handset and confirm the partner sees it on their member row.
- [ ] (2026-09-05, /work-plan) **Watch `remindersMutedByPreference` and
  `lastChanceMutedByPreference` leave 0 once BOTH halves of the push toggles are out.**
  The two counters have been structurally pinned at 0, not merely unused: the digest has
  read `settingsPushHabitReminders` / `settingsPushStreakAlerts` for weeks, but until this
  deploy no code path could write either column. The toggles are on
  `niche/HABITS-general` (`c45a0bc5`) and the write half is on `general` — order does not
  matter, but **both** are required, and neither reports its absence. A user on the old
  server sees a success toast and keeps every reminder; a user on the old app has a server
  that would accept a value nothing sends. First non-zero value is the only evidence the
  pair is wired. No migration and no env var — both columns already exist and default to
  `true`.
- [ ] (2026-09-05, /work-plan) **Re-check the `PACT_ENDED` channel on an install that
  already created it.** Android locks a notification channel's importance at first
  creation, so moving `PACT_ENDED` into `REMINDER_ACTION_KEYS` only reaches devices that
  had not yet posted on `reminders`. Existing habits installs already created that channel
  the first time a daily reminder arrived, so they pick up the change for free — but an
  install that somehow created `default` first keeps the silent behaviour until the user
  clears app data. Worth one handset check alongside the ended-pact renewal test below
  rather than a code change.
- [ ] (2026-09-05, /work-plan) **`LEADERBOARD_RANK_MILESTONE` is unbucketed on the Therr
  build.** Surfaced by `check-push-wiring.js` once its false positives were cleared. The
  key is in `REWARD_ACTION_KEYS` on `niche/HABITS-general` but not on `general`, so the
  Therr app renders the rank-milestone push at DEFAULT importance. Deliberately left alone
  here: it is a Therr-side product call about whether a leaderboard move should interrupt,
  and it is outside the habits batch that found it. The deeper issue it points at is that
  the HABITS channel buckets live only on the niche branch, so `general`'s copy of
  `getAndroidChannelFromClickActionId` is permanently a subset.
- [ ] (2026-09-05, /work-plan) **Run the two new migrations after this reaches `main`.**
  maps-service `20260905000000_main.medias_gin_indexes` and users-service
  `20260905000001_main.thoughts.medias` — automated by `_bin/cicd/run-migrations.sh` on `main`
  deploys, so this is a verification step unless `RUN_MIGRATIONS_ON_DEPLOY=false` is set.
  The GIN indexes are the one worth watching: `createMediaUrls` now runs a `medias @> …`
  containment probe for any private path the caller does not own, and without the indexes
  that is a sequential scan on `main.moments` on every nearby-feed render carrying another
  user's private image. Build them before or with the maps-service rollout, not after.
- [ ] (2026-09-05, /work-plan) **Watch for private media disappearing from the nearby feed
  and map after the maps-service deploy.** `POST /media/signed-urls` now omits paths the
  caller neither owns nor can justify with a moment/space/event, where it previously
  resolved anything. The intended blast radius is zero — every path a client holds came
  from a content row — but a resolution path nobody remembered would show up as a missing
  image with **no error on either side**, the same silent shape as the bug being fixed.
  Check `NearbyWrapper` / `TherrMapView` render private area images, and `MyDrafts` renders
  a user's own.
- [ ] (2026-09-11) **Verify check-in sharing and proof moderation after the users-service
  env fix rolls.** Confirmed 2026-09-11: `k8s/prod/users-service-deployment.yaml` had none of
  `MAPS_SERVICE_GOOGLE_CREDENTIALS_BASE64`, `BUCKET_PUBLIC_USER_DATA`,
  `BUCKET_PRIVATE_USER_DATA`, `SIGHTENGINE_API_KEY`, `SIGHTENGINE_API_SECRET` — only
  maps-service did. So `POST /habits/checkins/:id/share` threw on `storage.bucket('')` (the
  "we couldn't share this check-in" toast) and `moderateProofs` failed closed, flagging every
  proof. The manifest now mirrors maps-service. After `stage → main`: (1) share a check-in
  with a photo and confirm a 201 and the post at the top of the author's Feed; (2) check
  `habits.proofs` rows written after the roll reach `'auto_verified'`, not `'flagged'` and not a
  lingering `'pending'` (what a check that cannot run leaves since 2026-12-24);
  (3) decide what to do with the proofs flagged before the fix — they were rejected for lack
  of credentials, not for content, so a one-off re-moderation of
  `verificationStatus = 'flagged' AND "moderationFlags"->>'provider' = 'sightengine'` rows
  created before the roll is the honest correction.
- [ ] (2026-09-05, /work-plan) **Thought images start appearing for posts made from the
  already-installed app.** `ThoughtsStore.create` accepts the legacy `media` field, so
  installs that predate the `EditThought` change stop losing photos as soon as users-service
  rolls — no app release required. Historical posts stay imageless: their uploads are
  orphaned objects with no row pointing at them (see § 2.6.7 "Still open").
- [ ] (2026-09-01, /work-plan) **Confirm on a handset that the ended-pact push renews.** This
  is link 5 and nothing server-side reports it. Let a HABITS pact pass its `endDate`, run the
  digest, then on a real device confirm: the notification arrives, shows **two** buttons
  ("Start New Cycle" and "View"), and the first produces a new pact carrying the old streak.
  The streak carrying across is the load-bearing part — a renewal that reset it would turn the
  app's strongest mechanic into its worst failure mode, on a day the user did nothing wrong.
- [ ] (2026-09-01, /work-plan) **Watch `pactEndedSent` against `pactsExpired` in the first runs
  after deploy.** Unlike its sibling counters this is not a daily figure — its dedupe key holds
  no date, so each pact contributes exactly once, ever. It should track `pactsExpired` ×
  members-per-pact. `pactsExpired > 0` with `pactEndedSent === 0` means the announcement is
  failing while the sweep succeeds; the two are caught separately for exactly that reason, and
  the failure logs `Habits digest: failed to announce ended pact`. Note the digest still fires
  at 14:00 UTC (09:00 CDT), so this push lands in the morning — and that is deliberate, not
  a scheduling bug to fix; see the "do not move the digest off 14:00 UTC" note under
  § Habits push pipeline.
- [x] (2026-08-15, habits-production-readiness) **Create the Google Play in-app product before
  the paywall can work.** _(Done: the Founder Pass is live, per HABITS_PAYMENT_WORKFLOW.md. The
  Plus subscription was created on 2026-12-08, and Play exposes subscription products only after an
  artifact declaring `com.android.vending.BILLING` is on a track. Its $19.99 reprice is tracked in
  the 2026-12-08 MXN/CAD item.)_ Product id `habits_lifetime_founder` on `com.therr.habits`, one-time
  **non-consumable**, $20 USD, active. In-app products do not resolve until the app is published
  on a track, so this must happen on the same release that ships the paywall. If the id differs
  from the default, set `HABITS_LIFETIME_PRODUCT_ID` to match — the server validates the id on
  every verification and will reject a token bought under a different SKU.
  **Prerequisite:** Play Console hides the "In-app products" section entirely until a track has an
  uploaded artifact declaring `com.android.vending.BILLING`. Every `com.therr.habits` build up to
  versionCode 23 predates `react-native-iap`, so the first upload that unlocks the section is the
  one built from the manifest change in `TherrMobile/android/app/src/main/AndroidManifest.xml` —
  bump `versionCode` past whatever is already on the track, `npm run build:release`, and upload to
  internal testing before trying to create the product.
- [x] (2026-08-15, habits-production-readiness) **Create a Play Console service account and set
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` + `GOOGLE_PLAY_PACKAGE_NAME` in the prod users-service
  secrets.** _(Done: both are wired in `k8s/prod/users-service-deployment.yaml`. On 2026-12-01 the
  RTDN endpoint answered 401 rather than 503, which it does only when `isGooglePlayConfigured()` is true.)_ The account needs "View financial data, orders, and cancellation survey responses"
  — that is the permission `purchases.products.get` checks. The value may be raw JSON or base64.
  Until it is set, `GET /habits/lifetime` reports `isStoreConfigured: false` and the client hides
  the CTA, so the failure mode is a missing offer rather than a broken purchase.
- [ ] (2026-08-15, habits-production-readiness) **Re-answer the Play Data Safety form for
  `com.therr.habits`.** _(2026-12-08: the new answers are written up in
  `docs/niche-sub-apps/HABITS_PLAY_LISTING.md` on `niche/HABITS-general`. What remains is
  pasting them into Play Console → App content → Data safety.)_ Purchase history is now collected
  (the server stores order id, product, base plan and price for every verified purchase), and Play
  Billing changes the old "No" answer, which assumed there was no payment path. Payment card details
  stay with Google and are not collected by the app.
- [ ] (2026-08-15, habits-production-readiness) **Add license testers in Play Console** before
  QAing the purchase flow — a test purchase comes back with `purchaseType: 0` (`1` is promo, `2` is
  rewarded) and is the only way to exercise verification end to end without spending real money.
- [x] (2026-08-15, habits-production-readiness) **Unset `HABITS_FREE_PACT_LIMIT` on the prod
  users-service** after this deploy. _(Done: no k8s/prod manifest sets it.)_ Nothing reads it any more; the cap is now
  `HABITS_FREE_HABIT_LIMIT` (default 5, on habits tracked rather than pacts created). Harmless if
  left, but it will mislead the next person who greps for it.
- [x] (2026-08-15, habits-production-readiness) **Run the three new migrations** on users-service
  _(Done: Knex applies migrations in filename order, and the later `20261129*` users-service
  migrations were confirmed in prod on 2026-12-01.)_
  (`20260815000001` user_habits, `20260815000002` lifetime_purchases, `20260815000003`
  journal_entries). The first backfills `habits.user_habits` from existing streaks and active pact
  memberships — verify it produced rows before the mobile release ships, or every existing user
  sees an empty dashboard and can re-add habits past the cap:
  `SELECT count(*) FROM habits.user_habits;`
- [x] (2026-08-15 / 2026-09-07, habits-production-readiness) (#3274 — code landed 2026-11-30, see the 2026-11-30 entries below) _(Done 2026-12-01: the RTDN consumer and the
  daily reconcile are live. The Play Console topic check is tracked in the 2026-12-08 item.)_ **Nothing consumes Play's
  Real-Time Developer Notifications, so no entitlement is ever revoked.** One gap, both
  products, and **one Pub/Sub consumer serves both** — merged here from two entries that
  described the same missing subscriber. A refunded or charged-back founder buyer keeps
  `HABITS_LIFETIME` indefinitely; a subscriber whose renewal fails past the grace period, or
  who cancels and lets the period end, keeps `HABITS_PREMIUM`. The storage for both already
  exists (`habits.lifetime_purchases.status` / `LifetimePurchasesStore.setStatus`, and
  `habits.subscription_purchases.status` / `.expiryTime` / `SubscriptionPurchasesStore.setStatus`);
  the client verify path only ever writes an *entitling* state, so the downgrade has no
  producer at all. Until the subscriber lands, revocations are manual: null out the access
  level on the user and set the row's `status`.
- [x] (2026-09-07, premium-6-99-monthly) (#3275 — superseded on price by the 2026-11-30 Plus entry below: create it with `annual` + `monthly` base plans, not $6.99) _(Done 2026-12-08 as Plus; see that entry.)_ **Create the Google Play subscription product before the
  premium tier can sell.** Product id `habits_premium_monthly` on `com.therr.habits`, a
  **subscription** with a monthly base plan at $6.99 USD, active. Like the founder in-app product,
  it does not resolve until the app is published on a track that declares
  `com.android.vending.BILLING`, so it ships on a release, not before one. If the id differs from
  the default, set `HABITS_PREMIUM_PRODUCT_ID` on the prod users-service — the server validates the
  id on every verification (and checks it against the subscription's line items) and rejects a
  token bought under a different SKU. No extra credentials are needed: the same
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` / `GOOGLE_PLAY_PACKAGE_NAME` the founder unlock uses also
  authorizes `purchases.subscriptionsv2.get` and the subscriptions acknowledge; until they are set,
  `GET /habits/premium` reports `isStoreConfigured: false` and the client hides the CTA.
- [x] (2026-09-07, premium-6-99-monthly) **Run the new migration** on users-service
  (`20260907000001_habits.subscription_purchases`). _(Done: on 2026-12-08 a read of the table
  in prod returned 0 rows rather than a missing-relation error.)_ Creates `habits.subscription_purchases`; it
  backfills nothing, so it is safe to run any time before the mobile release ships.
- [ ] (2026-08-14, /work-plan) **Password change from web and dashboard starts working
  after this api-gateway deploy — it has been returning 400.** `PUT /users-service/users/change-password`
  was registered after `PUT /users/:id`, so express matched the param route and
  `updateUserValidation`'s leading `param('id').exists().isUUID(4)` rejected the literal
  segment `change-password` before the proxy ran. Both surfaces reach it through
  `therr-react`'s `UsersService`, so nobody could change a password from the web; the error
  reads as a client payload problem, which is why it survived. Confirm one real password
  change end to end after deploy. Note the request never reached users-service, so there is
  no bad data to repair — but if support tickets exist for "the password form is broken",
  this is them.
- [ ] (2026-08-14, /work-plan) **api-gateway now refuses to boot if a route is shadowed.**
  `assertNoShadowedRoutes` (`src/utilities/routeOrdering.ts`) runs after the router mounts
  in `src/index.ts` and throws, so a bad route ordering crash-loops the pod rather than
  serving a broken chain. The same check runs in CI over the real router
  (`tests/unit/utilities/routeOrdering.test.ts`), so this should never be how you find out —
  but if api-gateway ever crash-loops right after a deploy that added a route, read the
  boot log: the error names both the unreachable route and the one claiming it, and the fix
  is to register the literal route before its `:param` sibling.
- [ ] (2026-08-14, /work-plan) Seven previously-shadowed routes now run their own middleware
  chain for the first time — expected, no action unless something regresses. They already
  proxied to the right downstream path (`handleServiceRequest` forwards `req.url` verbatim),
  so this changes only which gateway middleware they pass through:
  `GET /users/notifications` and `GET /users/organizations` no longer run `GET /users/:id`'s
  `authenticateOptional`; the four `social-sync/oauth2-*` callbacks no longer run
  `/social-sync/:userId`'s chain; `GET /forums/categories` no longer runs
  `GET /forums/:forumId`'s. Watch for auth-shaped 401s on those six read paths after deploy.
- [ ] (2026-08-12, /work-plan) **Subscription upgrades now require the Stripe billing email to
  match the account — watch for legitimate purchases that stop upgrading.** `register`, `login`
  and `activateUserSubscription` all grant a plan's access level only when the Checkout
  Session's billing email normalizes to the claiming account's email. Previously
  `activateUserSubscription` granted to whoever presented the session id, so a customer who
  paid Stripe with a *different* address than their Therr account (a personal card on a work
  account, or vice versa) was upgraded then and will not be now. They fail closed and silently:
  the response still 200s with `isAccessLevelUpdated: false`. The signal is the warn span
  `Checkout session billing email does not match the account claiming it` — if it fires for
  real customers rather than probes, the fix is an explicit "link this purchase" confirmation,
  not widening the match. Note the subscription webhook has always keyed off the same billing
  email, so those customers were already relying on manual rectification.
- [ ] (2026-08-12, /work-plan) **Free-trial signups will start upgrading on the redirect
  instead of on the webhook — expected, watch the volume.** `activateUserSubscription` gated on
  `payment_status === 'paid'`, which a trial-only Checkout Session never satisfies
  (`no_payment_required`), so trials were upgraded solely by `customer.subscription.*`. Both
  paths now grant, and both are idempotent (the levels are unioned, not replaced), so a double
  grant is a no-op. If trial conversions look like they jumped, this is why — the upgrade was
  always meant to happen, it just used to depend on the webhook arriving.
- [ ] (2026-08-12, /work-plan) Optional one-off audit for accounts damaged by the
  `getUserByEmail` bug fixed in this batch: an `activateUserSubscription` call with no
  `x-userid` used a lookup that omits `accessLevels`, so the update **replaced** the account's
  levels with just the subscription level. Symptom is an account holding a
  `DASHBOARD_SUBSCRIBER_*` level and nothing else — login rejects it for lacking
  `EMAIL_VERIFIED`, which reads to the user as "my password stopped working" right after
  paying. Query: `SELECT id, email, "accessLevels" FROM main.users WHERE "accessLevels"::text
  LIKE '%DASHBOARD_SUBSCRIBER%' AND "accessLevels"::text NOT LIKE '%EMAIL_VERIFIED%';` Repair
  by re-adding the missing levels; the fix only stops new occurrences.
- [ ] (2026-08-12, /work-plan) **After the reactions-service deploy, confirm event RSVP still
  persists.** Reaction write columns are now allow-listed
  (`reactions-service/src/utilities/pickReactionWriteFields.ts`) instead of spread from
  `req.body`, so any client field not on a list is silently dropped. `attendingCount` is the one
  that would not have been found by reading the validators — mobile's ViewEvent attending modal
  sends it on `POST /event-reactions/:eventId`, and the gateway's
  `createOrUpdateEventReactionValidation` does not declare it. It **is** on the event allow-list,
  but it is the field to check by hand: set an RSVP with a guest count on a real device and
  confirm `main."eventReactions"."attendingCount"` holds the value after a reload. If any other
  undeclared field turns out to be in use, its symptom is the same — the write 200s and the value
  quietly does not persist, with nothing in the logs. No migration, no env var.
- [ ] (2026-08-12, /work-plan) Optional one-off audit of rows written before the allow-list, all
  of which were client-settable: `SELECT count(*) FROM main."thoughtReactions" WHERE
  "relevanceScore" IS NOT NULL AND "algorithmKey" IS NULL;` — a scored row with no algorithm
  recorded cannot have come from the distributor, which always sends the two together. Also
  `SELECT count(*) FROM main."momentReactions" WHERE "contentLatitude" IS NOT NULL;` (same for
  `spaceReactions` / `eventReactions`): nothing in the monorepo has ever written those columns, so
  any non-zero result is client-supplied geo. Expect zero on both. The allow-list only stops new
  writes; it does not repair history.
- [ ] (2026-08-12, /work-plan) **TherrCoin rewards start being awarded after this deploy —
  expected, watch the balances.** `updateUserCoins` passed
  `userSearchResults[0] + req.body.settingsTherrCoinTotal` to the store: the whole user row
  rather than the column, so the value stringified to `"[object Object]<delta>"`, failed
  `UsersStore.updateUser`'s `settingsTherrCoinTotal > 0` guard, and **no reaction has ever
  awarded a coin through this path**. It now passes the delta the store expects. Volume is
  bounded by `getReactionValuation` and still gated on `settingsPushBackground`, but the
  baseline is zero, so treat the first days as the real baseline rather than a regression.
  Note negative valuations remain dropped by that same store-side `> 0` guard — deliberately
  left alone, since fixing it would start applying penalties that have never applied. No
  migration, no env var; the route (`PUT /users/:id/coins`) is internal-only and unchanged.
- [ ] (2026-08-12, /work-plan) After the users-service deploy, watch for users landing in a
  re-verify-phone state they did not expect. A profile save that changes `phoneNumber` now
  revokes `MOBILE_VERIFIED`, which gates bulk `multi-invite` at the gateway. This is correct
  — the level attested to the *old* number — and the recovery routes now exist (tappable
  toast, profile checklist, `therr.com/verify-phone` deep link, `/verify-phone` on web). The
  caveat that remains is version skew: **the already-deployed app has none of them**, so an
  existing install that hits this sees only the old dead-end toast. Until a mobile release
  ships, the web route is the only recovery path for those users — worth knowing before
  answering a support ticket. Verify after deploy that `/verify-phone` renders for a signed-in
  user whose profile is already complete (it is gated `ANY` on EMAIL_VERIFIED /
  EMAIL_VERIFIED_MISSING_PROPERTIES precisely so that user is not bounced to `/create-profile`).
- [ ] (2026-08-12, /work-plan) Smoke-test `habits.therr.com/verify-phone` after the web deploy,
  end to end on a real handset: sign in, request a code, enter it, then confirm
  `main."users"` shows the new number **and** `MOBILE_VERIFIED` in `accessLevels` for that row.
  New `habits/verify-phone.hbs` — the habits-subdomain counterpart of the React
  `/verify-phone` route, since that host short-circuits React SSR and hard-404s anything
  outside its allowlist. Two things are worth watching specifically. (1) It calls
  `POST /phone/verify` then `POST /phone/validate-code` and makes **no** follow-up write —
  `validate-code` already persists the number and grants MOBILE_VERIFIED server-side via
  `PUT /users/:id/verify-phone`, so a second write would be redundant here (the React routes
  still make one, but only to refresh their Redux store). (2) It reads `therrUser` from
  storage in the **flat** shape `habits/login.hbs` writes and `store.tsx` wraps in `details`;
  a change to either side breaks the session handoff silently, showing the signed-out state
  to a signed-in user. `habits/login.hbs` also gained `?returnTo=` support (same-origin
  relative paths only) so the signed-out state can round-trip back here.
- [ ] (2026-08-12, /work-plan) Optional one-off audit: `SELECT count(*) FROM main."users" u
  WHERE u."billingEmail" IS NOT NULL AND EXISTS (SELECT 1 FROM main."users" o WHERE o.id <>
  u.id AND (o.email = u."billingEmail" OR o."billingEmail" = u."billingEmail"));` The new
  guard only stops *new* claims. Any pre-existing row where one account's `billingEmail`
  matches another account's login email is currently able to capture that other user's Stripe
  checkout attribution (`payments.ts` resolves via `getUserByEmail(billingEmail)`) and
  receives their billing mail. Expect zero — no client has ever sent the field — but it is
  cheap to confirm rather than assume.
- [ ] (2026-08-11, /work-plan) **Deploy order for the account-deletion fan-out: messages-service
  and websocket-service before users-service.** users-service now issues
  `DELETE /delete-user-data` to both, and neither endpoint existed before this change. If
  users-service rolls out first, every account deletion in the window logs
  `Failed to delete user data` with `service.name` of the lagging service and leaves that
  service's rows behind — the user row is already gone by then, so there is nothing to retry
  from afterwards. The fan-out is `allSettled`, so this degrades rather than 500s, which is
  exactly why it needs watching rather than alerting. No migration and no new env var:
  `baseWebsocketServiceRoute` is derived in `global-config.js` from the existing
  `websocket-service-cluster-ip-service` (port 7743), which is already deployed.
- [ ] (2026-08-11, /work-plan) After the deploy, confirm one real account deletion end to end:
  the response is still 200, and `main."notifications"`, `main."notificationQueue"`,
  `main."directMessages"`, `main."forumMessages"` hold zero rows for that user id **under every
  brand**, while `main."forums"` they authored now show `authorId` = the environment's
  `SUPER_ADMIN_ID` rather than having disappeared. The brand half is the part worth checking by
  hand — these deletes are intentionally unscoped, and a regression that re-scopes them would
  look correct for a single-brand test user.
- [ ] (2026-08-06) **Play Console + privacy policy steps for the Friends with Habits contacts rejection — the code fix alone will not clear it.** Version code 20 was rejected under the User Data policy ("uploading users' Contact List information to https://api.therr.com/ without an adequate disclosure"). The in-app prominent disclosure is fixed in the app (`PermissionPrimerModal` + `permissions.primer.contacts.*`), but Google re-reviews the console declarations alongside the APK, and all three of these must agree with what the app now says: (1) **Data safety form** for `com.therr.habits` — declare Contacts → *Contacts* as both *collected* and *transferred off device*, purpose "App functionality"/"Account management", not "processed ephemerally" (the invite path persists invitee email/phone in `main.invites` past the request); (2) **Privacy policy** at `https://www.therr.app/privacy-policy.html` must name contact-list collection, the upload, and the retention split the in-app text now promises (non-matching contacts discarded, explicitly-invited contacts retained) — the app links to this URL directly from the disclosure, so a policy that omits contacts contradicts the disclosure the reviewer is reading; (3) in the **appeal/resubmission note**, point the reviewer at the exact screen — Connect tab → "Sync Your Contacts?", and onboarding → "Find your friends" — since the disclosure is behind a tap and reviewers have previously missed it. Do not resubmit as version code 20; the branch is already on 21 / `0.4.9`.
- [ ] (2026-08-04) **Finish credential sharing now that `/.well-known/assetlinks.json` actually serves.** The `delegate_permission/common.get_login_creds` relation is live on `therr.com`/`www.therr.com` (`app.therrmobile`) and `dashboard.therr.com`, and the web login form now sends `autocomplete="username"` / `"current-password"` so Chrome has a credential worth sharing. Three gaps remain, each a decision rather than an oversight: (1) `assetlinks.habits.json` still declares only `handle_all_urls`, so Friends with Habits (`com.therr.habits`) gets App Links but no credential sharing — add the relation there if HABITS should share credentials with `habits.therr.com`. (2) `get_login_creds` is Android-only; the iOS equivalent is shared web credentials, which needs `webcredentials:therr.com` in `TherrMobile/ios/Therr/Therr{Debug,Release}.entitlements` (currently `applinks:therr.com` only) **and** a `webcredentials: { apps: ['22AN4MZ6H5.com.therr.mobile.Therr'] }` block alongside `applinks` in the `appLinksJson` object in `therr-client-web/src/server-client.tsx`. (3) That same AASA is served at `/apple-app-site-association` but its `/.well-known/` twin is still commented out one line below — Apple's CDN fetches the `.well-known` path, which now works, so uncomment it. Verify on-device after deploy: save a password on the website, then confirm Android offers it in the app — that is the only end-to-end proof the association resolved.
- [ ] (2026-08-10, notification-queue) **Update `therr-messaging-automator` now that the
  digest dedups.** Sibling repo, separate PR. `src/api/habitsDigest.ts` still documents the
  endpoint as having "NO internal dedup" and treats an `ECONNABORTED` timeout as
  `dispatched-pending` explicitly to avoid a retry that would double-send. Both are now
  false: a retry conflicts on the UNIQUE (brandVariation, userId, dedupeKey) constraint.
  Fix the comments, and consider retrying on timeout. Also add `deduped` to
  `IHabitsDigestCounters` — the existing `*Sent` fields kept their names for compatibility
  but now count rows *queued*, and `deduped` is the only field that distinguishes a second
  run of the day from a quiet one.
- [ ] (2026-08-08, notification-queue) **Most push preferences are still not honored
  server-side — fix before raising send frequency further.** `settingsPushMarketing`,
  `settingsPushBackground`, `settingsPushInvites`, `settingsPushLikes`,
  and `settingsPushTopics` are real columns, settable through the
  API and carried by `therr-react`, and `sendEmailAndOrPushNotification` reads none of them
  (it checks only `isUnclaimed`). `TherrMobile/main/routes/Settings/ManageNotifications.tsx`
  has a push toggle for mentions only (#3760). So a user's sole control over most push types is the OS
  switch, which is all-or-nothing.
  **Closed for the two habits columns only, and that pair is the template for the rest:**
  the digest reads `settingsPushHabitReminders` (both daily slots) and
  `settingsPushStreakAlerts` (the evening escalation only) and counts each suppression — the
  first server-side reading of any push preference column — and both halves of the write
  path are now in (toggles on `niche/HABITS-general` `c45a0bc5`, and the two allow-lists in
  `handlers/users.ts` / `UsersStore.updateUser` that had silently dropped them, guarded on
  `!= null` rather than truthiness so an explicit `false` is the only value that mutes).
  The five columns above still have no server-side reader at all.
- [ ] (2026-08-26, habits-daily-notifications) **Watch the first week of daily-reminder
  volume, then decide on `morningMotivation` / `eveningCheckIn`.** `dailyHabitReminder`
  now has a producer: the digest's reminder pass walks `habits.user_habits` and queues one
  reminder per due, un-checked-in habit (`habitsDigest.ts`). Two things to confirm on real
  data before adding more reminder types. First, `habitsEvaluated` in the digest response
  should be far larger than `pactsEvaluated` — if it is not, `user_habits` is under-populated
  and the pass is reaching fewer people than it looks like. Second, watch how often the
  worker reports `daily cap reached`: the cap is 5/user/day across all types, and the
  reminder is the first producer with a row for nearly every active user, so it is the first
  thing that can crowd out a timely notification. Kill switch is
  `HABIT_DAILY_REMINDERS_ENABLED=false`. Third, `habitsCapped` in the response must stay
  `false`: it goes `true` the run the habit read comes back at `DIGEST_MAX_HABITS` (2000),
  and because that query orders `startedAt ASC` the habits that fall off the end belong to
  the newest users — the cohort this pass exists to retain. Raise the limit or page the
  query when it flips; the run also logs a warn-level span.
- [ ] (2026-08-07, push-notifications-debug) **Four HABITS notification types still have no
  sender.** `morningMotivation`, `streakBroken`, `newPersonalRecord` and `pactCompleted`
  have copy in all three locales, Android channel routing, per-brand
  intent actions and test coverage — and nothing in this repo ever calls them. They are not
  scheduled on-device either (`sendTriggerNotification` is used only by Moments/Events).
  `dailyHabitReminder` was wired by the digest's reminder pass, and `eveningCheckIn` is now
  the evening "last chance" nudge — reused rather than replaced by a new type precisely
  because a new type is inert until a fresh Android build ships from `niche/HABITS-general`.
  For the rest, decide per type: wire a trigger, schedule locally via Notifee, or delete the
  dead copy. `morningMotivation` is the one to think hardest about — the digest's morning
  slot already occupies its moment, so a second morning push would need to say something the
  streak nudge does not. Verify with:
  `grep -rn "Types.morningMotivation" --include=*.ts therr-services/ | grep -v push-notifications-service`

- [ ] (2026-08-07, push-notifications-debug) **Verify the iOS APNS-topic fix on a real
  Habits handset after this deploys.** `apns-topic` for HABITS/TEEM was
  `com.therr.mobile.habits` / `com.therr.mobile.Teem` — bundle ids no Xcode target
  builds — so APNS silently dropped every *data-only* push to an iOS Habits install
  (streakAtRisk, partnerCheckedIn, all 21 pact/partner types) while FCM reported
  success and the service logged "Push successfully sent". Display-type pushes
  (dailyHabitReminder, morningMotivation, eveningCheckIn, streakBroken, pactDeclined)
  set no apns block and were unaffected, as was all of Android. Now addressed to
  `com.therr.mobile.Therr`, which is what an iOS Habits build actually is.
  Confirm with `./_bin/push-debug.sh --user <id> --brand habits --device-token <t> --send`
  and a `pact-invitation` — run it against **production**, since APNS drops a wrong topic
  silently and only a real device test closes this out. (Merged with the 2026-08-09 entry
  that asked for the same `push-debug.sh` run once the push-diagnostics endpoints deployed;
  those endpoints are live, so this is one verification, not two.) If Habits later ships its
  own iOS target, change `iosApnsTopic` in the same commit — the pbxproj-reading test in
  `brandRouting.test.ts` will fail until you do. → Device verification is IOS-09 (#3218); the
  Habits bundle id and topic switch are IOS-11 (#3220) and IOS-12 (#3221), § iOS buildout.
- [ ] (2026-08-03, /quality-peer-review) **Habits partner push volume will rise after this deploy — expected, watch it anyway.** `createCheckin` now resolves the active pacts backing a check-in's habit goal (`PactsStore.getActiveByUserAndHabitGoal`) instead of relying on a `pactId` no client has ever sent. Three code paths behind the old `if (pactId)` guard were dead and go live at once: the `partnerCheckedIn` push, mid-pact Wing Person achievement credit, and writes to `habit_checkins.pactId`. A per-pact mute already applies to the push (`shouldMuteNotifs` / `celebratePartnerCheckins`, honored via `selectPactPartnerIds({ onlyCelebrating: true })`) and recipients are deduplicated across pacts, so the ceiling is one push per check-in per active pact-mate — but nobody has ever received one, so treat the first days' volume as the real baseline rather than a regression. No migration, no env var.
- [ ] (2026-08-03, /quality-peer-review) Optional one-off backfill of `habits.habit_checkins."pactId"`. Every check-in row written before the deploy above has a NULL `pactId`, so `GET /pacts/:pactId/checkins` stays empty for all historical activity even though new check-ins populate it. `HabitCheckinsStore.createOrUpdate` backfills the column on conflict, so a row self-heals only if that user re-submits the same (habitGoalId, scheduledDate). A backfill would set `pactId` from the earliest-started active pact on each row's `habitGoalId` for that user — the same attribution rule the handler uses. Purely cosmetic for pact history views; derived progress stats do not read this column (see `utilities/pactMemberStats`), so nothing is blocked on it.
- [ ] (2026-08-03, /quality-peer-review) Web/mobile users carry one stale `user.userInView` through the first load after the persistConfig transform deploys. `stripUserInView` drops the key on the way *into* storage only — the outbound transform is deliberately identity (`persistConfig.test.ts`: "rehydrates whatever is in storage without alteration") — so a blob already in localStorage/AsyncStorage rehydrates its old `userInView` once, and is clean from the next persist write onward. This is the same one-launch window the `version` bump in the 2026-08-02 entry above would close for every persisted slice at once; decide the two together rather than adding an outbound strip just for this key.
- [ ] (2026-08-02, /quality-peer-review) Confirm the Friends with Habits Play listing (`com.therr.habits`) resolves for a signed-out, non-tester browser before this web deploy goes public. The habits landing page CTA changed from a disabled "Coming soon" placeholder to a live link at `play.google.com/store/apps/details?id=com.therr.habits`, and an *open* testing track only serves that URL to accounts that joined via the opt-in link — a closed track returns "item not found". If the track is still closed, the landing page's only CTA dead-ends. Same URL is now used by `landing.hbs`, `verify-account.hbs`, `invite.hbs` and `ClaimPactLanding.tsx`, so one check covers all four. Purge any CDN/edge cache for `/habits` after deploying, since the previous HTML said "Internal testing in progress".
- [ ] (2026-08-02, /quality-peer-review) Mobile follow-up (must land on `niche/HABITS-general` / `TherrMobile`, not `general`): the profile response now reports `isNotConnected: true` for PENDING/DENIED/BLOCKED rows, where it previously reported `false`. In the **already-deployed** app `UserDisplayHeader.getActionableOptions` sent that case to the "connected" branch and left `remove-connection-request` in the overflow menu, which was the only way to withdraw a pending request; it now falls to the pending branch, and `pending-connection-request` is commented out of `actionMenuOptions`, so the menu shows neither. Uncomment that option (or add a cancel action) and wire it to the withdraw path. The server change is correct and should not be reverted — but the deployed app cannot be force-updated, so the gap persists until a mobile release ships.
- [ ] (2026-08-02, /quality-peer-review) Decide whether to bump `version` in `therr-public-library/therr-react/src/redux/persistConfig.ts` (currently `1`). `purgeOnLogoutMiddleware` now clears persisted state on logout in web as well as mobile, but only on a *future* logout — browsers and installs that already hold a previous account's `content` / `userConnections` / `notifications` keep them until that account signs out again. A version bump with no migrate function makes redux-persist discard the old payload for everyone on next load, which is the only way to clear the existing leak. Note this is shared config: bumping it purges mobile too, costing one cold feed/notification fetch per user.
- [ ] (2026-08-01, /quality-peer-review; re-measured 2026-09-22) **iOS has fallen many
  releases behind Android — bump and submit.** `TherrMobile/android/app/build.gradle` is at
  `versionName 3.17.6` / `versionCode 459`; `TherrMobile/ios/Therr.xcodeproj/project.pbxproj`
  is at `MARKETING_VERSION = 1.71.0` / `CURRENT_PROJECT_VERSION = 213`, one submission since
  the 3.9.0 cycle. iOS uses a **separate** version scheme, so this is a bump-and-submit step,
  not a value to copy across. Supersedes the per-release iOS entries for 3.9.0 / 3.12.1 /
  3.12.4, which were each the same instruction against a stale number. Also outstanding and
  not fixed by a bump: `/mobile-release-preflight` and a signed iOS build are the gate on the
  RN 0.86.3 upgrade (see the 2026-08-31 entry below), so run that before submitting.
  → now IOS-18 (#3227), § iOS buildout.
- [ ] (2026-07-22, retention work) Schedule the HABITS daily partner-activity digest via
  `therr-messaging-automator` — implementation plan in
  `docs/niche-sub-apps/habits/AUTOMATOR_HABITS_PLAN.md` (**on `niche/HABITS-general` only** —
  that path does not resolve on `general`; Phase 1: task-dispatch trigger in
  the Cloud Function + a new daily Cloud Scheduler job in `therr-infra-terraform` with body
  `{"task":"habits-daily-digest"}`). The users-service route
  (`users-service:7771/habits/pacts/digest/run-daily`, headers `x-brand-variation: habits`
  and `x-localecode: en-us`) is deliberately **not** exposed through the API gateway. Two
  earlier entries proposed this — one via the automator, one as a bare k8s CronJob — and are
  merged here; the automator is the right home, since it already holds the SES templates and
  the unsubscribe-token path. Note the "more than one run per day duplicates pushes" warning
  both carried is **no longer true**: the digest dedups through
  `main."notificationQueue"`'s UNIQUE (brandVariation, userId, dedupeKey) constraint, so a
  retry or an extra firing is safe. The real constraint is the firing *time* — see the
  "do not move the digest off 14:00 UTC" note under § Habits push pipeline.
- [ ] (2026-07-28, dwelling-location-notifications) Run `20260728000001_main.userLocations.dwelling` on production users-service (`npm run migrations:run`). Adds `distinctDayCount` (NOT NULL, default 1) and `lastVisitedAt` (NOT NULL, default now()) to `main.userLocations`, plus a `(userId, distinctDayCount)` index, and backfills both from existing `createdAt`/`updatedAt`/`visitCount`. Additive and defaulted, so applying it ahead of the image is safe; if the image ships first, `GET /users-locations/:userId/dwellings` errors on the unknown columns and `POST /users-locations/:userId` fails on the new upsert clause — which would break background location processing. **Run this migration before or with the users-service deploy.**
- [ ] (2026-07-21, bot-personas) Run the `005_bot_users.js` seed on production users-service (`npm run seeds:run` from `therr-services/users-service`) — creates 10 persona-matched bot accounts (isBot=true) for therr-ai-automator content generation. Idempotent (fixed UUIDs, ON CONFLICT DO NOTHING). Optionally set `BOT_SEED_PASSWORD` beforehand; bots never log in, so the default hash is only a placeholder.
- [ ] (2026-07-30, /work-plan) After the reaction-metrics bounds deploy, watch api-gateway for a rise in 400s on `POST /v1/reactions-service/{moment,thought,space,event}-reactions/:id`. Every client today sends `userViewCount: 1` (`TherrMobile/main/routes/Map/TherrMapView.tsx`) and no client sends `userBookmarkPriority`, so legitimate traffic should never trip the new bounds (view count 0–100, bookmark priority 0–100, rating 1–5) — a sustained 400 rate means either a client path nobody mapped or a real abuse attempt, and the two are worth telling apart before widening the range. Note the already-deployed mobile app cannot be force-updated, so a bad assumption here reaches users who cannot upgrade away from it. No migration and no env var; bounds live in `therr-js-utilities/constants` → `Reactions`.
- [ ] (2026-07-28, dwelling-location-notifications) Post-deploy tuning check: watch for the `BackgroundGeolocation - Suppressing nearby push notifications at dwelling location` info span. If it fires for places users clearly do not live (a daily-commute office, a gym), raise `Location.DWELL_MIN_DISTINCT_DAYS` from 3; if users still report notification spam at home after ~a week of data, lower `Location.DWELL_LOCATION_RADIUS_METERS` scrutiny first (both live in `therr-public-library/therr-js-utilities/src/constants/Location.ts`).
- [ ] (2026-07-29, /quality-peer-review) **Notification volume will drop after this deploy — expected, watch it anyway.** `UserLocationCache.setLastMomentNotificationDate`/`setLastSpaceNotificationDate` passed `this.keys.<x>KeyPrefix`, which was always `undefined` (`this.keys` holds hash *field* names, not key prefixes). ioredis coerces a nullish key to the empty string rather than throwing, so every write silently landed on the bare client keyPrefix while the getters read the real per-user hash — `hasSentNotificationRecently()` therefore always returned falsy and `MIN_TIME_BETWEEN_PUSH_NOTIFICATIONS_MS` (3 min) has never been enforced since the method was written in `165d2a30e`. Now fixed. Two effects: proximity-required area pushes are throttled to one per 3 min, and `activateAreasAndNotify` will skip the `NEW_AREAS_ACTIVATED` in-app notification *and* push for 3 min after any moment/space notification (it gates on both dates being stale — pre-existing logic that was simply never reachable). If engagement metrics dip after deploy, this is the cause and the lever is `MIN_TIME_BETWEEN_PUSH_NOTIFICATIONS_MS` in `therr-public-library/therr-js-utilities/src/constants/Location.ts`. Also worth a one-off cleanup: the stray `push-notifications-service:` hash (empty-suffix key, no TTL) that accumulated these writes in each environment can be deleted.
- [ ] (2026-07-29, /quality-peer-review) Dwellings are now cached in redis for 6 hours (`DWELLING_CACHE_TTL_SEC`, key `push-notifications-service:user:<id>:dwelling-locations`). Two consequences for the tuning work above: (1) a change to `DWELL_MIN_DISTINCT_DAYS` or `DWELL_LOCATION_RADIUS_METERS` will not take full effect until cached entries expire — flush the `*:dwelling-locations` keys after deploying a constant change if you want an immediate read; (2) when judging whether suppression is working, remember a newly-qualifying dwelling can take up to 6 hours to start suppressing. The key is deliberately excluded from `clearCache()`/`invalidateCache()`, so travelling does not evict it.
- [ ] (2026-07-28, /quality-peer-review) Expectation-setting for the dwelling rollout: the migration's backfill recovers almost no day history, so dwelling suppression will look like it is doing nothing for the first ~3 days after deploy. Before this change the create/on-conflict merge only bumped `visitCount` and left `updatedAt` at its insert value, so for nearly every existing row `updatedAt = createdAt`, the spanned-day count lands on 1, and `distinctDayCount` backfills to 1. Only rows where the user explicitly set `isDeclaredHome` are recognized immediately. Do **not** read a quiet first day or two as a broken feature or start tuning `DWELL_MIN_DISTINCT_DAYS` off it — wait for the tuning check above to have real data.
- [ ] (2026-07-27, reward-claim-feedback) Rebuild the mobile native projects for the new `react-native-audio-api` dependency — `cd TherrMobile && npm install --legacy-peer-deps && npm run ios:pod:install`, then a clean Android build (`npm run android:clean` before `npm run android`). This is a JSI/native module: an over-the-air JS-only update cannot pick it up. Until the rebuild lands, `main/utilities/rewardFeedback.ts` catches the missing module and reward claims stay silent (haptics still fire), so nothing breaks — the sound just doesn't play. Verify on a physical device: haptics are simulator no-ops, and the iOS ringer-switch behavior (session is `ambient` + `mixWithOthers`) can only be checked on hardware. → iOS half: built and launched on the simulator (IOS-05, #3214); the hardware check is IOS-08 (#3217), § iOS buildout.
- [ ] (2026-07-25, /quality-peer-review) Before the passwordless phone auth release goes live, confirm the Twilio A2P 10DLC campaign and messaging throughput cover the two **new unauthenticated** SMS-dispatching routes (`POST /v1/phone/auth/start`, `POST /v1/phone/register/start`) — previously only the authenticated `/phone/verify` sent SMS. Set a Twilio spend alert at the same time. Sends are now capped per destination number (5/hour, `chargeSmsSendBudget` in `therr-api-gateway/src/services/phone/verificationCodes.ts`) on top of the per-IP limiter, so the exposure is bounded — but the bound is `5 × distinct numbers/hour`, which is still worth a billing alarm.
- [ ] (2026-07-25, /quality-peer-review) Product decision to confirm on the passwordless sign-in flow: `POST /v1/phone/auth/start` no longer returns `INVALID_REGION`. It cannot — an SMS is only attempted for a number that *has* an account, so surfacing a region error would confirm the account exists, which is the one fact the uniform response withholds. Consequence: a user in a Twilio-unroutable region who has an account gets "code sent" and never receives one. Twilio failures are logged (`Failed to dispatch passwordless sign-in code`); watch that log after launch and consider a static country-code allow-list on the client if it shows real volume. Sign-*up* (`/register/start`) is unaffected and still reports the region error.
- [ ] (2026-07-25, /quality-peer-review) Post-deploy smoke test of passwordless phone sign-in against a **real production account whose phone was set via profile edit** (not via the `/phone/verify` flow). Those two paths store different dialects in `main.users.phoneNumber` — `createUser`/`updateUser` write `req.body.phoneNumber` verbatim (compact E.164, `+13175551234`) while `updatePhoneVerification` writes the gateway's normalized display format (`+1 317-555-1234`). `UsersStore.getByPhoneNumber` / `getAllByPhoneNumber` now match the full candidate set, so both resolve; before that fix the compact-E.164 rows resolved to zero accounts and, because `/phone/auth/start` is enumeration-safe, the user got a "code sent" response and no SMS. Verify by checking that the SMS actually arrives, not by the API response.
- [ ] (2026-07-25, /quality-peer-review) (Optional, no longer required for correctness) One-off backfill to normalize legacy `main.users.phoneNumber` rows onto the canonical display dialect. `UsersStore` now normalizes on write, so *new* rows no longer diverge, and `getByPhoneNumber` / `getAllByPhoneNumber` / `findUser` match a candidate set covering both dialects — so the mixed column works as-is. This is cleanup: until it happens, every future phone lookup has to keep replicating the candidate set. Do **not** add a phone-format CHECK constraint to the column as part of this — Apple SSO signups deliberately write the non-phone sentinel `'apple-sso'` there (`createUserHelper`, `handlers/helpers/user.ts`).
- [ ] (2026-07-19, /quality-peer-review) Post-deploy verification for the cross-app push fix: on a device with **both** Therr and Friends with Habits installed, confirm a Therr "New Spots Unlocked" push lands in Therr (not Habits), and a Habits streak reminder lands in Habits. **Requires the mobile release carrying the unconditional FCM re-registration** (see the correction below) — installs older than that may never have written a brand-scoped row at all.
  > **Correction (2026-08-31).** The original note here claimed existing installs "self-heal on next launch". They do not. The re-registration was guarded on `user.details.deviceMobileFirebaseToken !== deviceToken`, and that value is the legacy *shared* `users.deviceMobileFirebaseToken` column — every branded app on the device overwrites it in turn, so it says nothing about whether *this* brand has a `main.userDeviceTokens` row. Whenever the shared column already held this app's token the guard skipped `updateUser` entirely and the brand-scoped row was never written; routing then fell back to the shared column and delivered the notification to whichever app registered last. The value is also never written back into Redux by `updateUser`, and the `user` slice is redux-persisted, so a stale snapshot survived app updates. Fixed by removing the guard — but that means an app-store update of the *old* code would not have fixed it; the fix must ship in a build.
- [ ] (2026-08-31, streak-notification-routing) Verify in production, after the next mobile release, that `GET /v1/users/<userId>/push-diagnostics` (SUPER_ADMIN, `x-brand-variation: habits`) reports `habits` in `brandsRegistered` for a user who holds both apps, and that `platform` reads `android`/`ios` rather than the legacy `mobile`. Until a device re-registers, its legacy `mobile` row is still honoured, so a mixed result during rollout is expected rather than a regression.
- [ ] **(2026-08-31, streak-notification-routing) Find the producer that sends HABITS pushes with no `x-brand-variation`.** **Partly overtaken (2026-09-04):** `resolveDeviceTokenForBrand` no longer falls back to the shared legacy column in *any* branch — a brandless send now logs at error level and resolves to `null` instead of silently delivering to whichever app registered last, and `isTypeAllowedForBrand` blocks habits-only types under THERR. The mis-delivery is closed; what is still open is identifying the producer, which the error log now names. A "Don't Break Your Streak" push was delivered to the *Therr* app for a user whose `main.userDeviceTokens` held correct, distinct `therr` and `habits` rows — so the brand-scoped row was never consulted. Mechanism, all confirmed in code: an empty brand makes `resolveDeviceTokenForBrand` (`sendEmailAndOrPushNotification.ts`) return the **shared legacy** `users.deviceMobileFirebaseToken` column, which is whichever branded app registered last; `getBrandContext` then defaults the push service to THERR (the gateway forwards the header as `''` when absent, `handleServiceRequest.ts`); and `isTypeAllowedForBrand` had no rule stopping a habits-only type under THERR, so it rendered in the wrong app.
  Both silent halves are now closed — the push service blocks it (`notification-type-not-routed-for-brand`) and users-service warns on the empty-brand fallback — but **the producer is still unidentified, and until it is fixed the affected users get no streak notification at all rather than one in the wrong app.** It is not the habits digest: `habitsDigest` pins `BrandVariations.HABITS` and `notificationQueueWorker` forwards `row.brandVariation`, both covered by tests. Prime suspect is the sibling `therr-messaging-automator`, which pushes directly and walks users per brand (`docs/CROSS_REPO_INTEGRATION.md`). Search production logs for `Push send with no brandVariation` and `HABITS-only notification arrived under a non-HABITS brand` — both carry the user id, and the second carries the `x-brand-variation` the caller actually sent.
- [ ] (2026-07-18, leaderboards) After one release cycle with clean shadow logs, flip `UserLeaderboardScoresStore` from `'shadow'` to `'enforce'` mode (users-service `src/store/UserLeaderboardScoresStore.ts`).
- [ ] (2026-07-18, leaderboards) Product/QA note: the HABITS achievement allow-list is re-enabled (habit ladder + socialite + weeklyChampion — reverses the interim a55bce90d policy). Verify in the Friends with Habits build that check-ins surface streak/consistency achievements and that Therr-shaped classes (explorer, influencer…) still do not appear.
- [ ] (2026-09-14, manual, every Android release) Paste the Google Play release
  notes into the Play Console after promoting a build: **Release → Releases
  overview → the release → Edit → "What's new in this release"**, once per
  language. The text to paste is in the `eas_build_therr_android` job log, under
  the `Print Google Play release notes (copy/paste)` step (or run
  `npm --prefix TherrMobile run play:release-notes` locally). Skipping it means
  users see the *previous* release's notes — Play does not clear them.
- [ ] (2026-07-03, deferred-phone-verification) Frontend follow-up: add a contextual re-prompt when a phone-unverified user hits a `MOBILE_VERIFIED`-gated action (currently only bulk `multi-invite` returns 403). **Resolved 2026-08-12** for the reachable-entry-point half — four routes into verification now exist: the `PhoneContacts` 403 opens a dialog that resumes `CreateProfile` at its `phone` stage (built 2026-08-12 as a toast that never showed, because it looked for the status on `error.response`; fixed 2026-12-23, #3633); the profile checklist treats an *unverified* number as an unfinished step (`isPhoneVerified` in `TherrMobile/main/utilities/profileCompletion.ts`) so it permanently surfaces the same entry point; `therr.com/verify-phone` is handled in `Layout.handleAppUniversalLinkURL` and deep-links to that stage; and `/verify-phone` on therr-client-web is the standalone web equivalent for users without the app. **Still open:** audit any other action that assumes phone presence — `multi-invite` is the only one that 403s today, so any *new* `MOBILE_VERIFIED` gate needs the same treatment. Note this still hits the *already-deployed* app, which cannot be force-updated, so the web route is the only path that reaches existing installs.
- [ ] (2026-06-11, /memory-management) Activate MemSearch recall — on your local machine, run `pip install 'memsearch[onnx]'` then `scripts/memsearch-index.sh`. First run downloads the bge-m3-onnx-int8 model (~558 MB, HuggingFace, cached permanently at `~/.cache/memsearch/`). No API key needed — fully local ONNX inference on CPU. Re-run after `git pull` to pick up new session logs and external docs. See `docs/MEMORY_SYSTEM_SETUP.md` for team-sharing and Notion/Confluence ingestion setup.
- [ ] (2026-04-27, /quality-peer-review; corrected 2026-08-07) Per-brand Firebase
  service account env vars
  (`PUSH_NOTIFICATIONS_GOOGLE_CREDENTIALS_BASE64_HABITS`, `..._TEEM`) on
  push-notifications-service production. **Only needed if the brand moves to its
  own Firebase project** — the original wording ("the THERR fallback is wrong for
  token routing once niche apps go live") was mistaken. Every brand is an app
  inside the single `therr-app` project, and one service account can address
  every app in its own project, so the fallback is correct today. Setting these
  to a service account from `therr-app` changes nothing; setting them to one from
  a *different* project without also re-registering every device breaks delivery
  outright. See `docs/PUSH_NOTIFICATIONS_DEBUGGING.md` → "Do we need a separate
  Firebase project per brand?".
- [ ] (2026-04-27, /quality-peer-review) After one release cycle with clean
  shadow logs, flip `BrandScopedStore` mode from `'shadow'` to `'enforce'` in
  `NotificationsStore`, `UserAchievementsStore`, `UserDeviceTokensStore`,
  `DirectMessagesStore`, `ForumsStore`, `ForumMessagesStore` — comments in each
  store mark this. (The legacy fallback in `resolveDeviceTokenForBrand` is
  already deleted as of 2026-09-04.)
- [ ] **(2026-09-04, device-token-backfill) Mirror the no-fallback token routing into `therr-messaging-automator`.** `src/index.ts` still ends its resolver with `brandScopedToken || user.deviceMobileFirebaseToken` — the exact fallback just deleted from users-service. Until that lands, habits digest **emails and pushes sent from that repo** can still address a user's Therr install. Separate repo, no CI coupling; see `docs/CROSS_REPO_INTEGRATION.md`.
- [ ] **(2026-09-04, device-token-backfill) Watch `notificationQueue` `skipped: no-device-token` for one week after deploy.** A step up is expected and correct — it is the population that was previously being mis-delivered to the wrong app becoming visible. What would be a real problem is the count failing to decay as users open their apps (mobile writes the brand-scoped row once per session), which would point at registration, not routing.
- [ ] (2026-04-27, /quality-peer-review) After the dual-write window closes
  (mobile clients have re-registered against `main.userDeviceTokens`), drop the
  legacy `users.deviceMobileFirebaseToken` column in a follow-up migration —
  documented in `20260425000003_main.userDeviceTokens` migration header.
- [ ] (2026-06-05, /quality-peer-review) After deploying the JWT claims-hardening
  change (general→stage→main), confirm `JWT_ISSUER` / `JWT_AUDIENCE` env vars are
  actually present on the running prod pods for users-service, api-gateway, and
  websocket-service (`kubectl describe deploy ... | grep JWT_`). The signer and all
  verifiers must agree per-environment (`https://api.therr.com` in prod, `therr-app`
  audience everywhere); if the deploy pipeline updated the image but did not re-apply
  the deployment manifest's env block, services silently fall back to the
  `therr-api` default — still internally consistent, so issuer-based cross-env token
  separation would be inactive without any error surfacing. Verify, don't assume.
- [ ] (2026-06-20, /quality-peer-review) `JWT_SECRET` and `JWT_EMAIL_SECRET` are
  now hard-required at boot — api-gateway middleware (`authenticate`,
  `authenticateOptional`, `authenticateUnsubscribe`) throws at import if missing,
  and users-service `validateEnv` lists them in `requiredKeys`. Confirm both are
  present on prod api-gateway AND users-service before deploy; a missing var now
  crash-loops the service on startup instead of silently signing/verifying with an
  empty secret.
- [ ] (2026-06-20, /quality-peer-review) Generic gateway rate limit was lowered
  from 1000 → 300 req/min per IP (`therr-api-gateway/src/middleware/rateLimiters.ts`).
  After deploy, watch for a spike in 429s — clients behind carrier-grade NAT or a
  shared corporate/office egress IP collectively count against one bucket and may
  trip the lower ceiling. If false positives appear, raise the limit or move to a
  per-user/token keyed limiter.
- [ ] (2026-06-21, manual) Run the `20260422000000_main.userLists_slug` migration
  on the reactions-service database (`cd therr-services/reactions-service && npm run
  migrations:run`). Without it the `main.userLists.slug` column does not exist, and
  because `createUserList` / `updateUserList` always write `slug` (NULL for private
  lists) the INSERT fails with `column "slug" does not exist` → 500
  `SQL:USER_LISTS_ROUTES:CREATE_ERROR` → the mobile picker shows "couldn't create
  list". Adding a space to an existing list is unaffected (it never writes a
  `userLists` column beyond `itemCount`), which is why only NEW-list creation breaks.
  Reproduced locally: insert-with-slug fails pre-migration, succeeds post-migration.
- [ ] (2026-07-26, /quality-peer-review) First feed load after the relevance
  rollout reshuffles for every existing user: rows activated before the migration
  have `relevanceScore IS NULL` and sort last (`NULLS LAST`). Expected and in the
  intended direction, but it is user-visible — worth knowing before support
  tickets arrive.
- [ ] (2026-07-26, /quality-peer-review) Optional env tuning introduced this
  cycle, all with working defaults — set only if the defaults misbehave under
  real traffic: `THOUGHT_DISTRIBUTOR_MIN_INTERVAL_SECONDS` (users-service, default
  900s; `0` disables the per-user distributor gate),
  `INTEREST_ENGAGEMENT_FLUSH_INTERVAL_MS` and
  `INTEREST_ENGAGEMENT_MAX_BUFFERED_USERS` (maps-service and reactions-service,
  defaults 10000ms / 1000 users).
- [ ] (2026-07-28, /quality-peer-review) Before flipping the interest read path
  (ALGORITHM_AUDIT phase 5), review the sampled `INTEREST_RANKING_SHADOW` spans
  emitted by `getTopRankedConnections` — `interest.shadowFootrule` and
  `interest.shadowTopOverlap`. Shipping this write-only is only worthwhile if
  those distributions are actually read before the flip.
- [ ] (2026-07-28, /quality-peer-review) Optional env tuning added this cycle,
  all with working defaults: `INTEREST_AFFINITY_HALF_LIFE_DAYS` (default 45 —
  must be changed in users-service only, where both the write-side decay in
  `UserInterestsStore` and the read-side decay in `interestWeights` read the
  same variable; setting them to different values silently describes two
  different curves), `INTEREST_IMPLICIT_DISCOUNT` (default 0.6; note `0` falls
  back to the default rather than disabling the discount), and
  `INTEREST_SHADOW_LOG_SAMPLE_RATE` (default 0.02; `0` does disable logging).
- [ ] (2026-07-30, /quality-peer-review) After deploying the reaction-metric bounds
  (0392f95ce + the follow-up fix), audit and clean the rows the bounds now reject but that
  were written before them. The new validation only stops new bad data; it does not repair
  history. Two queries against the reactions DB, and the first is the one that matters —
  any hit is currently skewing the `avg(rating)` shown on **public space pages**, so decide
  whether to clamp or NULL them:
  `SELECT count(*) FROM main."spaceReactions" WHERE rating IS NOT NULL AND (rating < 1 OR rating > 5);`
  (same for `main."eventReactions"`), and
  `SELECT count(*) FROM main."thoughtReactions" WHERE "userViewCount" > 100;`
  (same for `momentReactions`, `spaceReactions`, `eventReactions`) — inflated totals from
  the string-concatenation bug where `existing + '1'` wrote `'91'` instead of 10.
- [ ] (2026-08-01, /quality-peer-review) Merge `general` into
  `niche/HABITS-general` and confirm the `build.gradle` merge KEPT the
  `appLinkHostsByAppId` block from ad82b0ae1. `AndroidManifest.xml` now
  substitutes `${appLinkHost}` / `${appLinkHostWww}`, but the habits branch
  still carries the old single-entry `manifestPlaceholders` line, so the two
  files conflict. Resolving in favour of the habits side leaves both
  placeholders undefined and the Android manifest merger fails the build
  outright. This commit is a no-op on `general` (applicationId there is
  `app.therrmobile`, which resolves to the unchanged therr.com defaults) — it
  only does anything once merged to the habits branch.
- [ ] (2026-08-01, /quality-peer-review) Ship a new `com.therr.habits` Android
  build after that merge. Android runs App Links domain verification at
  install/update time only, so already-installed Friends with Habits users keep
  opening habits.therr.com invite and pact links in the browser until they
  update.
- [ ] (2026-08-01, /quality-peer-review) Post-deploy smoke check on
  habits.therr.com, which hard-404s anything outside its allowlist: confirm
  `/invite/<username>`, `/invite/link/<uuid>`, and `/claim-pact/<token>` all
  render the new landing, and that
  `https://habits.therr.com/.well-known/assetlinks.json` still returns the
  `com.therr.habits` file (App Links verification silently fails if that host
  ever serves the default `app.therrmobile` one).
- [ ] (2026-08-03, /quality-peer-review) Make the maps-service surfaces
  profile-aware so WANDER can be released. It is fully implemented in
  `content-ranking` but stays out of `SELECTABLE_CONTENT_ALGORITHMS` because it is
  geo-dominant and no profile-aware surface supplies coordinates: `main.thoughts`
  has none, and the mobile carousels rank a cached page with no distance. Until
  maps-service ranks through `getScoreSqlExpression` with a `distanceMeters`
  column, `weights.geo`, `geoScaleMeters`, `searchRadiusMeters`,
  `getGeoSqlExpression`, and `getGeoTerm` have no production consumer. Either land
  that surface or drop the geo half of the module — it should not sit unconsumed
  indefinitely.
- [ ] (2026-08-03, /quality-peer-review) Know the rollback lever before rollout:
  `CONTENT_ALGORITHM_OVERRIDE=pulse` on users-service forces every user onto
  PULSE regardless of their stored setting, without a deploy
  (`content-ranking/profiles.ts` → `getAlgorithmProfile`). Leave it unset unless
  a profile misbehaves.
- [ ] (2026-08-04, /quality-peer-review) Watch mobile carousel engagement after the
  3.13.0 release. "PULSE reproduces production exactly" holds for the *server* hot
  score only — `TherrMobile/main/utilities/feedRanking.ts` previously ranked with its
  own constants, and folding it onto the shared profile changed the default carousel
  ordering for every user: recency gravity 1.1 → 1.5 (PULSE `recencyGravity`) and the
  category-affinity boost 1.25 → 1.5 (PULSE `interestMatchBoost`). Both make the
  Discoveries/Thoughts carousels noticeably fresher. If that reads as too aggressive,
  it is tunable without a mobile release only on the server — the client compiles the
  defaults in (`ALGO_*` env overrides are deliberately server-side), so a client-side
  correction needs a new build. Introduced by 787472c3e.
- [ ] (2026-08-05, /quality-peer-review) Re-submit `sitemap-static.xml` in Google Search
  Console after the web deploy. f3b1556a7 adds `/api-access` to the static sitemap and to
  `publicRoutePatterns` in `therr-client-web/src/server-client.tsx`; it is the SEO landing
  page for the API funnel, so it should be indexed rather than waiting on an organic
  recrawl.
- [ ] (2026-08-05, /quality-peer-review) Cut a mobile release before promoting the
  marketing site's "Get an API key" CTA. `therr.com/api-access` is an auto-verified
  Android App Link, so on any device with the app installed the tap opens the **app**,
  not the browser — and only builds containing 81f94b546 have the `ApiAccess` screen to
  land on. Installs older than that still fall through to
  `handleOpenByNotifeeNotification` and dead-end. Same release carries 541701457's eager
  Android channel registration. It must also carry the #3407 fix (`ApiAccess` route
  registered for signed-in users); builds before it dead-end every signed-in tap.
- [ ] (2026-08-05, /quality-peer-review) Accept that 541701457 cannot repair existing
  installs whose `reminders` channel was already created at the wrong importance —
  Android locks a channel's importance and vibration at first creation, so the eager
  registration only settles the values on installs that had not yet posted to it. If
  HABITS reminder engagement stays flat for the pre-3.13.0 cohort after the release,
  that is the reason, and the only fix is a new channel id.
- [ ] (2026-08-05, /quality-peer-review) One hop of the dashboard deep-link chain still
  drops `returnTo`. `AuthRoute` attaches it only when the visitor has **no session** —
  an authenticated-but-under-privileged user gets the bare `redirectPath`, because Login
  forwards an already-authenticated visitor straight to `returnTo` and that would bounce
  off the same guard forever. The cost is that a newly-registered dashboard user who is
  redirected to `/create-profile` for missing props arrives without a `returnTo` and
  finishes on `/dashboard` rather than `/settings`. Preserving it there is safe in
  principle (`/create-profile` only navigates on a successful submit, so it cannot
  auto-loop), but it needs a per-route opt-in prop rather than hardcoding the path into
  `therr-react`. Worth doing if the API funnel's register→subscribe conversion looks
  lossy.
- [ ] (2026-08-06, /quality-peer-review) Merge `niche/HABITS-restore-brand-identity` into
  `niche/HABITS-general` **whenever `general` is merged down**, and expect to repeat the
  pattern. The brand revert on `general` merges into the niche branch without conflicts and
  silently un-brands Friends with Habits — nothing fails, the app just builds as Therr. A
  merge of `general` into any `niche/*` branch should be followed by verifying
  `brandConfig.ts`, `build.gradle` ids and `app.json` still carry the niche identity.
  Worth automating as a pre-push check on `niche/*`.
- [ ] (2026-08-06, /quality-peer-review) The mobile tsc baseline grew by four signatures
  (`routes/index.tsx` HabitDetail + PactDetail, `MyHabits/index.tsx` TS2322/TS2345) rather
  than the errors being fixed. The `MyHabits` pair is the endemic `translate: Function`
  typing issue and is cheap to fix; the two `ConnectedComponent` ones match a long-standing
  pattern. Worth clearing so the baseline stops ratcheting upward.
- [ ] (2026-08-06, /quality-peer-review) Convert the Play prominent-disclosure copy to
  `{appName}`. 848389103 landed the mechanism (`BRAND_DISPLAY_NAME` +the `translator.ts`
  wrapper that defaults the param) and a test that guards it, but no dictionary string
  uses `{appName}` yet — it appears 0 times in all three mobile locales, so the guard is
  vacuous and the disclosure the change was written for is still hardcoded. The strings
  are `permissions.accessFineLocation.message`, `permissions.accessFineLocation.title`
  ("Therr Mobile") and `permissions.backgroundLocation.description2`, each naming "Therr"
  literally in `en-us`, `es` and `fr-ca`. On `niche/HABITS-general` the Friends with
  Habits app therefore renders "Therr uses background location…" — the exact Play
  compliance problem the work targeted. Convert only these app-naming strings; the other
  ~52 "Therr" mentions are the company, `api.therr.com` and TherrCoin, and are correct
  for every variant. While in `en-us`, fix the typo "acces" → "access" in
  `permissions.accessFineLocation.message`.
- [ ] (2026-08-10, notification-queue) **Verify the first real digest run in production.**
  `NOTIFICATION_QUEUE_WORKER_ENABLED=true` is now in `k8s/prod`, so the next digest firing
  (`0 9 * * *` America/Chicago) both queues and sends. `20260808000001_main.notificationQueue.js`
  was run on 2026-08-12, so the table now exists and enqueues should succeed. If they don't:
  `enqueueNotification` swallows the exception rather than aborting the run, and the digest
  reports those as `errors` (not as
  `deduped`), so a non-zero `errors` with all `*Sent` at zero is the signature of exactly
  this. After the run, confirm in
  `main."notificationQueue"`: rows carry `brandVariation = 'habits'`, every `dedupeKey`
  ends in a `YYYY-MM-DD` (a timestamp in one silently disables dedup), and rows reach
  `sent` within a couple of minutes rather than sitting `pending` (worker off) or
  accumulating `attempts` (send failing). Then re-run the digest by hand and confirm the
  response reports `deduped` equal to the previous run's total with all `*Sent` at zero —
  that is the end-to-end proof, and it is now a safe thing to do.
- [ ] (2026-08-12, /quality-peer-review) **Confirm the websocket leg of account deletion
  actually reaches the service in production.** `requestToDeleteUserData` gained a fourth
  target built from the new `baseWebsocketServiceRoute`
  (`http://websocket-service-cluster-ip-service:7743`, no `/v1` prefix — this service serves
  off the container root). The fan-out is `Promise.allSettled` and its failures are only
  logged, never surfaced, so a wrong service name or port looks identical to success from the
  client. After deploy, delete a throwaway account with a socket open and confirm no
  `Failed to delete user data` span with `service.name: websocket-service` appears, and that
  the redis keys `users:<id>` / `userSockets:<socketId>` are gone.
- [ ] (2026-08-12, /quality-peer-review) **Consider denying `/delete-user-data` at the
  `websocket-service.therr.com` ingress rule.** That host maps `/?(.*)` to the websocket
  cluster-ip service so browsers can open sockets, which makes every express route on the
  service internet-facing — including the new delete endpoint. The handler now verifies the
  forwarded bearer token and requires it to match `x-userid`, so the endpoint is no longer a
  remote "log any user out" button, but the internal caller reaches it over the cluster IP and
  never needs the public host. Blocking the path at the ingress would remove the public
  attack surface entirely. Lives in `therr-infra-terraform` / `k8s/prod/ingress-service.yaml`.
- [ ] (2026-08-12, /quality-peer-review) **Confirm a real checkout still upgrades on the
  redirect now that grants are gated on live subscription status.** Peer review found that
  `resolveCheckoutSessionGrant` accepted `payment_status === 'paid'` as an alternative to the
  subscription being `trialing`/`active`. That field is frozen at `paid` for the life of a
  session object, so a subscriber who cancelled (and was revoked by `handleSubscriptionDeleted`)
  could replay the session id still in their browser history against
  `/login?paymentSessionId=` and re-grant themselves the plan, indefinitely and for free — a
  hole this batch widened from one redirect endpoint to every login and registration. The
  disjunct is gone; `GRANTING_SUBSCRIPTION_STATUSES` is now the sole gate, matching
  `handleSubscriptionCreateUpdate`. The one case this narrows is a redirect that beats Stripe's
  own flip to `active`: the session path then grants nothing and `activateUserSubscription`
  returns `isAccessLevelUpdated: false`, with the subscription webhook granting a beat later.
  Buy a real plan against the live keys and confirm the level lands on the redirect rather than
  only on the webhook; if the race turns out to be common, poll or retry rather than restoring
  the `payment_status` check. No migration, no env var.
- [ ] (2026-08-12, /quality-peer-review) **Smoke-test the anonymous buy-then-register path once
  Checkout Sessions reach production.** Both `POST /payments/checkout/sessions` and
  `POST /payments/checkout/sessions/:id` were added without a matching entry in
  `therr-api-gateway/src/config/unauthenticatedPaths.ts`, so every signed-out caller got a 401
  from `authenticate`. On the dashboard that 401 is not inert: `interceptors.ts` dispatches
  `logout()` and navigates to `/login`, which bounced a buyer returning from Stripe off
  `/payment-complete/:sessionId` before the GA4 `purchase` event could fire — the one conversion
  event the whole Checkout Sessions change exists to produce. Fixed in this review (both paths
  exempted, both routes now use `authenticateOptional`), covered by unit tests. Verify on stage
  with a signed-out browser: complete a checkout, confirm `/payment-complete/:sessionId` renders
  its sign-up/sign-in links instead of redirecting, and confirm one `purchase` hit in GA4
  Realtime. No migration, no env var.
- [ ] (2026-08-13, /quality-peer-review) **Verify parent-thread context and reply creation on
  stage with a real private thread.** Three gates changed and none is observable end-to-end from
  unit tests: the banner is gated on the reader being able to open the parent, the parent is no
  longer activated as a side effect of viewing a reply, and `createThought` now rejects a
  `parentId` the caller cannot read. Walk it: (1) open a reply on a *non-public* thread as a user
  who reached it through the parent, and confirm the "Replying to @user" banner and "Back to
  Thread" still render; (2) post a reply from that same thread and confirm it still succeeds;
  (3) confirm a reply on someone else's private thought you have never activated shows no banner
  rather than linking to a 400. Watch users-service logs for unexpected 403s on `POST /thoughts` —
  that would mean a legitimate reply path does not activate the parent the way the gate assumes.
  No migration, no env var.
- [ ] (2026-08-13, /quality-peer-review) **Run the two `habits.habit_phases` migrations before
  the messaging automator's next firing.** `20260810000001_habits.habit_phases.js` creates the
  table and `20260810000002_...emailTracking.js` adds `maintenanceEmailedStage`,
  `lastComebackEmailedAt` and `lastConsistencyPercent`. `therr-messaging-automator`'s
  `habits-milestone-emails` task reads that row and **writes** the first two over a direct Knex
  connection, so if the automator ships (or is chained on via
  `HABITS_MILESTONE_EMAILS_ON_DIGEST=true`) before these run, it fails on a missing relation at
  its next scheduler firing with no alert — the failure mode §1 of docs/CROSS_REPO_INTEGRATION.md
  describes. Order: migrate here first, then enable the automator task.
- [ ] (2026-08-13, /quality-peer-review) **Watch the first digest runs after
  `HABIT_PHASE_ENGINE_ENABLED=true` reaches prod.** The flag is now set in
  `k8s/prod/users-service-deployment.yaml`, so the engine goes live with the next
  `general → stage → main` deploy rather than on a deliberate cohort flip — there is no
  ramp, every habit is evaluated on the first run. Two things to check: (1) the backfill
  burst of `habitEstablished` / `habitAutomaticity` messages, bounded but not eliminated by
  the queue worker's per-user daily cap of 5 — look for `status='skipped'` rows on
  `main.notificationQueue`; (2) the digest's `nudgesTapered` counter, which rising is the
  only direct evidence the taper is cutting send volume rather than just adding four new
  message types on top. If the burst is unacceptable, set the value back to `"false"` —
  phase rows are left in place and re-enabling resumes from recorded state. It also depends
  on `NOTIFICATION_QUEUE_WORKER_ENABLED=true` (already set in prod and test); with the
  worker off, the lifecycle pushes queue and nothing is delivered.
- [ ] (2026-08-13, /quality-peer-review) **Create the `cloudflare-api-token` secret in the
  `cert-manager` namespace of every cluster before applying `k8s/prod/issuer.yaml`.** The
  ClusterIssuer moved from HTTP-01 to DNS-01, and `deploy.sh` runs `kubectl apply -f k8s/prod`
  wholesale, so this issuer lands on *every* cluster. A cluster missing the secret (key
  `api-token`, scope Zone → DNS → Edit on the therr.com zone) goes NotReady and silently stops
  renewing certificates — existing certs keep serving until they expire, so there is no
  immediate signal. Verify with `kubectl describe clusterissuer letsencrypt-prod` on each
  cluster after the apply.
- [ ] (2026-08-13, /quality-peer-review) **Consider `use-gzip: "true"` in the ingress-nginx
  controller ConfigMap.** The dead `server-snippet` gzip block was removed from
  `k8s/prod/ingress-rewrite-service.yaml` (it was already being dropped as a risky annotation —
  the live nginx.conf reads `gzip off;`). Removing it is behavior-neutral and unblocks the apply
  on a new cluster, but it also means gzip is still genuinely off at the ingress. If compression
  is wanted, the supported route is the controller ConfigMap Helm value, applied deliberately to
  both clusters. No migration, no env var.
- [ ] (2026-08-14, /quality-peer-review) **Watch the first prod deploy under the new
  three-wave plan with `DEPLOY_DRAIN_TIMEOUT` defaulted to 0.** `_bin/cicd/deploy.sh` dropped
  from seven waves to three and no longer waits for superseded Pods to finish terminating
  between waves. Both changes assume the new cluster's nodes can absorb the whole surge
  footprint at once — the assumption the old seven-wave plan existed to avoid testing. The
  failure mode is the 2026-08-12 one: a rollout wedged on an over-subscribed node, which
  `wait_for_rollouts` surfaces as a timeout rather than anything subtler. If it recurs, the
  gate is still there — set `DEPLOY_DRAIN_TIMEOUT=90` to restore the old behavior without a
  code change. No migration, no env var required for the default path.
- [ ] (2026-08-14, /quality-peer-review) **Wire `validate` into the 14 gateway routes that
  declare express-validator chains without it.** Listed as `KNOWN_UNENFORCED` in
  `therr-api-gateway/tests/unit/routes/validationWiring.test.ts`, which now fails on any
  *new* one. Each declares a body contract that never runs — the chain populates the error
  bag and nothing reads it, so malformed bodies proxy straight through to the service.
  Deliberately not fixed in bulk: enforcing a chain that has never run is a live behavior
  change for clients that cannot be force-updated (`POST /users/search` and
  `PUT /users/connections` are both on deployed mobile paths). Each needs its shipped-client
  payload checked against the chain before `validate` is added, then its line deleted from
  the list. No migration, no env var.
- [x] (2026-08-17, /quality-peer-review-niche) **Verify `com.android.vending.BILLING` survives
  into the built artifact** _(Done in effect: Play lets you create in-app and subscription products
  only once an artifact on a track declares the permission, and both now exist. Re-check after any
  `react-native-iap` upgrade.)_, not just the source manifest. `react-native-iap` ships an empty
  `AndroidManifest.xml`, so the permission arrives either from our explicit declaration or
  transitively from the Play Billing AAR. Check the merged manifest
  (`TherrMobile/android/app/build/intermediates/merged_manifests/release/AndroidManifest.xml`)
  or `aapt dump permissions` on the AAB before uploading — this is the gate on the in-app
  product item above, and a dependency change could silently drop it.
- [ ] (2026-08-17, /quality-peer-review-niche) **Push `general` before merging
  `niche/HABITS-general` into `niche/HABITS-main`.** The entire three-invite solo-habit
  threshold — `getSoloInviteProgress`, `countDistinctInvitedByCreator`,
  `HABITS_SOLO_UNLOCK_INVITE_COUNT`, and the `invitedCount` / `soloUnlockInviteCount` fields on
  `GET /habits/user-habits/eligibility` — sits in five **unpushed** commits on local `general`
  (`7795559f3`, `1fd821afc`, `87cd4a774` plus two docs commits). Production (`origin/main`)
  still runs `hasSentPactInvite`, which unlocks solo habits after **one** invite and returns no
  counts. The mobile client degrades cleanly against that (`hasProgress` is false, so every
  progress surface simply hides), so this is not a crash — it is worse in a quieter way: the
  Play build would ship looking finished while the threshold it advertises silently is not in
  effect. Push `general`, then `general → stage → main`, and confirm the new response shape is
  live before cutting the Android build.
- [ ] (2026-08-18, /quality-peer-review) **Send one real Friends with Habits invite in prod
  once `general → stage → main` lands.** This is the first release where a niche invite leaves
  the Therr host: the email subject, the email body pitch, the SMS body and the magic-link host
  are all now brand-resolved, and the habits link points at `https://habits.therr.com/invite/link/:token`
  rather than therr.com. The unit tests stub SES and compose the SMS string directly, so nothing
  in CI exercises Twilio, SES, or the habits subdomain actually resolving that route in prod.
  Send one invite to each channel from a Habits account and confirm the subject names Friends
  with Habits, the body reads "be the change" rather than "explore your local community", and
  the link lands on the invite page instead of bouncing to therr.com.
- [ ] (2026-08-18, /quality-peer-review) **Smoke-test every bottom sheet on a real Android
  device before cutting 3.15.2.** `BaseActionSheet` now renders every sheet with
  `isModal={false}`, so sheets are in-tree absolutely-positioned views instead of native Dialog
  windows. Nothing in Jest or tsc covers that difference — the library keeps a `hardwareBackPress`
  listener on the non-modal path (verified in `dist/src/index.js`) and `SheetProvider` sits inside
  `GestureHandlerRootView` above `Layout`, so z-order and back should hold, but both are runtime
  properties of the native view tree. Open content-options, group, user, user-profile,
  image-picker, visibility-picker and list-picker sheets; confirm each draws over the bottom tab
  bar, that the hardware back button dismisses it, that swipe-down dismisses (all but list-picker,
  which opts out), and that the list-picker's text input is not covered by the keyboard.
- [x] (2026-08-19, /quality-peer-review) _(Done: the Founder Pass product is live and the Play
  credentials are configured; see the two items above.)_ **The habits landing page now advertises the $20 founder
  unlock publicly — confirm the Play in-app product is live and the offer endpoint is configured
  before this web deploy goes out.** `therr-client-web/src/views/habits/landing.hbs` and
  `_static/habits-llms.txt` state the price, the 5,000-account cap and the 5-habit free limit as
  fact, including in `Offer` JSON-LD that search engines will index. Two items above become
  ordering constraints on this deploy rather than independent tasks: `habits_lifetime_founder`
  must exist and be active, and `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` must be set, or the page sends
  people into an app that hides the CTA (`isStoreConfigured: false`).
- [ ] (2026-08-19, /quality-peer-review) **Confirm `TWILIO_SENDER_PHONE_NUMBER` and
  `TWILIO_SENDER_PHONE_NUMBER_GB` are both set in the prod users-service secrets.**
  `dispatchPactInvitation` now returns `undeliverableReason: 'noContactMethod'` for a phone-only
  partner when no sender is configured for their country, instead of reporting the invite as sent.
  That is the correct outcome, but it means a missing GB sender becomes user-visible as "we could
  not reach them" on every UK pact invite and nudge, where it previously failed silently.
- [ ] (2026-08-22, /quality-peer-review) **Run the `main.thoughts` location migration and the
  location-bot seed in production.** `20260821000001_main.thoughts.location.js` adds nullable
  `latitude`/`longitude`/`locality` plus a partial index (additive, verified re-runnable), and
  `006_local_bot_users.js` seeds the 12 metro bot accounts with declared homes in
  `main.userLocations`. The seed is the this-repo half of the bot contract — without it the
  distributor's local query has no bot content to find.
- [ ] (2026-08-22, /quality-peer-review) **Build the `therr-ai-automator` half before expecting
  any location-aware bot content.** Verified against the sibling repo on 2026-08-22: it has no
  `src/config/locales.ts`, does not read `main.userLocations`, and never writes
  `main.thoughts.latitude/longitude/locality`. Until that ships, human city detection
  (`detectLocality`) is the only source of location-tagged posts and the "Location-aware bots"
  feature is inert. `docs/CROSS_REPO_INTEGRATION.md` § "a bot's home city lives here" and the
  `docs/FEATURES.md` bullet describe that contract in the present tense — both are now marked as
  pending, and the markers should be removed when the automator side deploys.
- [ ] (2026-08-22, /quality-peer-review) **Keep the `locality` label spelling identical across
  repos when the automator lands.** Human posts render `"${name}, ${stateAbbr}"` from the `Cities`
  catalog; the automator must emit the same form ("Chicago, IL") or one place shows up under two
  spellings in the feed. No CI can see both sides.
- [ ] (2026-08-23, /quality-peer-review) **After the reposts deploy, confirm
  `20260809000001_main.thoughts.repostThoughtId` actually applied to production.**
  `_bin/cicd/run-migrations.sh` runs migrations *after* `kubectl set image`, so the new
  users-service pod serves the pre-migration schema for the length of the rollout. Repost
  hydration (`ThoughtsStore.attachRepostDetails`) is deliberately fail-soft so that window
  degrades to "no embeds, no counts" instead of 500ing every thoughts feed — which also means an
  unapplied migration is now **silent**. Verify explicitly: the column exists
  (`\d main.thoughts`), and a repost created from the app comes back with a populated
  `repostOf`. If migrations were skipped (`RUN_MIGRATIONS_ON_DEPLOY=false`), run
  `npm run pr:migrate:users`.

> **Standing, not per-release: a `general` version bump ships nothing by itself.** CI deploys
> services and client-web only, so the mobile half of any `general` diff reaches nobody until
> `npm run build:release` produces an AAB and a human uploads it to a Play track and pastes the
> notes. Four per-release entries (versionCodes 447, 449, 450 and 453) said this against
> numbers that are now six-plus builds stale — `general` is on `versionCode 459 / 3.17.6` — and
> are folded into this note plus the standing "every Android release" item above. Write notes
> from the diff at build time, not from an entry written weeks earlier.

- [ ] (2026-08-25, /quality-peer-review) **QA the `react-native-actions-sheet` patch on a physical
  Android device before cutting 3.17.0.** The patch now carries three changes on the open/close
  path of *every* sheet in the app, not just the profile menu, and the ~220ms → ~92ms figure in
  `main/components/ActionSheet/index.tsx` was measured on an emulator in a debug build. Two of the
  three have no automated coverage and fail in ways tests would not catch: the seeded root size
  assumes `Dimensions.get('window') - StatusBar.currentHeight` is the real root height under
  edge-to-edge, and the `pointerEvents: 'none'` change alters touch routing for the ~150ms exit
  animation. Open content-options, group, user, user-profile, image-picker, visibility-picker and
  list-picker sheets; confirm each still animates from fully offscreen (not mid-screen), that
  swipe-down and hardware-back still dismiss, and that a tap on the button underneath immediately
  after a dismiss hits that button rather than being swallowed.

- [ ] (2026-08-25, /quality-peer-review) **Watch `pactsExpired` on the first production habits
  digest run after this deploy — expect a large one-time backlog, not a steady-state number.**
  `PactsStore.expire()` and `getExpiredPacts()` have existed since the pact schema landed and
  nothing has ever called either, so every pact that has ever reached its `endDate` is still
  sitting `active` in production. The first run of the new sweep closes all of them at once. Two
  consequences worth confirming rather than assuming: the run is doing one `expire()` write per
  stale pact in a serial loop, so a large backlog makes that first digest materially slower than
  every subsequent one; and those pacts stop rendering as in-flight in the app the moment it
  succeeds, which is correct but will look to affected users like their pact vanished. Check the
  counter in the run's log span, and if the backlog is big enough to threaten the digest's
  runtime, sweep it once manually before the deploy rather than letting the nightly job carry it.


- [ ] (2026-08-26, /work-plan) **Confirm `streak-freeze-used` renders on a real device before
  the next HABITS Play build.** It is the first HABITS push added since the brand-scoped device
  token rollout, and it is a *display* notification (`createNotificationMessage`, channel
  `reminders`) rather than data-only — so unlike `streakAtRisk` it does not go through the
  in-app handler and nothing in the mobile client had to change for it to appear. That also
  means nothing in the mobile client will report it failing: an unregistered channel or a
  missing brand credential shows up as silence, not as an error. Trigger it by checking in
  after skipping a day on a habit whose streak still holds a freeze, and confirm both the tray
  entry and that `freezesRemaining` interpolates rather than rendering the literal
  `{freezesRemaining}`.

- [ ] (2026-08-26, /work-plan) **Watch the first `streakAtRisk` batch after this deploy for the
  freeze-body split.** The body is now chosen per user from `freezesRemaining` on the queue row.
  Rows enqueued by the *previous* users-service carry no such field and correctly fall back to
  the plain warning, so during the rollout window the two bodies are both live and that is
  expected — but a run where *every* send takes the plain body after the new users-service is
  fully rolled out means the digest is not putting the count on the row, and the mechanic is
  silently unannounced again.

- [ ] (2026-08-26, /quality-peer-review) **Confirm the build→publish manifest handoff on the
  next real merge to `stage`.** `_bin/lib/build-manifest.sh` is only exercised by a genuine
  `docker_build_test_publish_images` run — no local test can produce the CircleCI image store.
  In the build step's log, check the `--- .build-manifest.tsv ---` block names exactly the
  services the step said it was building; in the publish step, check every push is preceded by
  a tag read from that file. Two new failure modes to watch for, both of which now abort loudly
  rather than failing at the registry: "No build manifest at ..." (the build step never ran) and
  "changed in this merge but build.sh never built it" (the two steps' predicates disagreed).
  Introduced to stop the e4790de8 class of failure, where publish pushed a tag nothing built.

- [ ] (2026-08-29, /quality-peer-review) **Attach the Habits app-campaign image and video assets in
  the Google Ads UI after the first `therrads campaign apply`.** `scripts/google-ads` sends text
  assets only — `assets.images` / `assets.videos` in a spec are validated and counted but never
  uploaded, because image and video assets need a separate AssetService binary upload the tool
  does not perform. The spec and plan now say so out loud rather than dropping them silently, but
  an App campaign without a video is limited to Search and a narrow Display slice, so this is the
  step that decides the campaign's reach.

- [ ] (2026-08-29, /quality-peer-review-niche) **Confirm Play has not already consumed
  `versionCode 31` for `com.therr.habits`, then merge `niche/HABITS-general` into
  `niche/HABITS-main` to cut the Android build.** The 192 commits queued behind that merge were
  reviewed against `origin/niche/HABITS-main` and are clean; three peer-review commits
  (`ae24bb5d4`, `160bff861`, `d251c7e95`) sit unpushed on `niche/HABITS-general` and go with
  them. Unlike the 2026-08-17 item above, the API side is **not** a blocker this time: every
  backend dependency the new client calls — `PUT /habits/pacts/:id/renew`, `.../nudge`,
  `GET /habits/pacts/invites`, `repostThoughtId` on thought creation, and `graceDaysConsumed` /
  `streakSavedByFreeze` on the check-in 201 — is already on `origin/main`, so the mobile release
  cannot outrun it. What is unverified is the version number: `build.gradle` reads
  `versionCode 31 / versionName 1.3.2`, bumped from 27 / 1.1.2, and Play rejects a re-used
  versionCode at upload rather than at build time. Check the Play Console release history first,
  and prefer `/mobile-release-preflight` over doing it by hand.

> **The 2026-08 ledger outage is closed — verified 2026-09-22.** Four entries here described
> one incident and are deleted: CircleCI's write key being revoked (replaced with an ed25519
> **repo deploy key**, fingerprint at `.circleci/config.yml:219` and the vestigial `:364`);
> the three `stale-build` services that refused the next promotion; the forced `global-config.js`
> publish that was meant to clear them; and the un-suffixed prod tags the manual rollout skipped.
> `VERSIONS.txt` now carries a `PUBLISHED_*` row for **all eight** services at one SHA
> (`58a22c50e`), and three further stage publishes have run since. The separate
> rerun-reconciliation defect is fixed too (`212826a8a`, `_bin/lib/publish-ledger.sh`).

- [ ] (2026-08-30, /quality-peer-review) **Confirm the LaunchKiwi badge actually renders on
  https://habits.therr.com.** Helmet's CSP is skipped entirely when
  `NODE_ENV === 'development'`, so the `https://launchkiwi.com` `img-src` entry at
  `therr-client-web/src/server-client.tsx:150` is never exercised locally — a wrong entry, or a
  redirect from `launchkiwi.com` to a different asset host (CSP re-checks the redirect target),
  surfaces as a broken image in production and nowhere else. `client-web` has published since
  this was written, so it is live; check the browser console for a CSP violation, not just the
  rendered page.

- [ ] (2026-08-31, /quality-peer-review) **Cut a real Android *and* iOS build of the RN 0.86.3 upgrade before promoting past `stage`.** No CI job compiles the mobile app, so the entire native half of this upgrade is unverified by the pipeline that will happily deploy it. Jest, tsc-baseline and lint are all green and prove nothing about it. `react-native-gesture-handler` (2.30 -> 2.32) and `react-native-keyboard-controller` (1.21 -> 1.22.4) were both bumped specifically because the older pins fail to compile against 0.86, and `react-native-worklets` is held at `~0.11.4` on purpose (0.12 drops `executeSync`, which `react-native-audio-api` still calls) - a careless `npm update` past that pin breaks audio at runtime, not at build. Run `/mobile-release-preflight`, then a signed release build on both platforms. → iOS half: the Debug simulator build is green (IOS-05, #3214); the signed release build is IOS-18 (#3227), § iOS buildout.
- [ ] (2026-08-31, /quality-peer-review) **Treat the Play Console deprecated-API (Android 15) finding as OPEN, not fixed by `patches/react-native+0.86.3.patch`.** Verified 2026-08-31 against a signed 0.86.3 release APK: Gradle resolves `com.facebook.react:react-android` as a prebuilt Maven AAR (no `react.buildFromSource`, no `:ReactAndroid` task), so the patched `StatusBarModule.kt` is never compiled and the shipped APK still carries the `ValueAnimator` + `setStatusBarColor` bytecode the patch deletes. The APK also references the deprecated setters from `androidx.activity`, `com.google.android.material`, `com.swmansion.rnscreens.ScreenViewManager` and RN's own `views/view`, so no edit to that one file could clear the report. Keep the patch (harmless, documents intent) but re-check the finding against a real APK rather than assuming it is handled. Details in `TherrMobile/CLAUDE.md` -> Edge-to-Edge.

- [ ] (2026-09-02, /quality-peer-review) **Verify `GET /users-service/habits/checkins/:id/proofs` returns 200 through the deployed gateway, not just the service.** The route shipped unreachable: the users-service handler, its router entry, the `therr-react` service method and the redux action all existed, but the api-gateway names every route it proxies and has no wildcard, so the request 404'd at the edge. Nothing that ran could see the missing hop — there is still no consumer on `general`, so it would have surfaced later as an apparent client bug when the day-sheet UI was built on `niche/HABITS-general`. The gateway entry and a `routeOrdering` regression test asserting it are now in; confirm end-to-end against `stage` with a real check-in id that has `hasProof = true`, since the gateway is the only hop no unit test exercises.

> **The writer-side fix landed 2026-09-16 and is what the item below builds on.** `habit_checkins."scheduledDate"` is now the user's own calendar day (`resolveCheckinHabitDate` in `utilities/dailyStreak.ts`), resolved from `settingsTimezone` → the request's device zone → the service fallback, with a client-sent date **ahead** of that day clamped down to it. The clamp is what carries the fix to installed app versions, which still stamp the UTC day. The symptom that prompted it was not the nudge gate at all: a 19:00 check-in in Chicago was written under tomorrow's date and drawn on tomorrow's cell in the calendar, which builds its grid from local components. Coupled readers moved with it — `getTodayCheckins`, the `useGraceDay` history date, the journal `entryDate` fallback, and `pactMemberStats`, which now asks "checked in today?" once per member in that member's own zone (`getCompletedOnDateForPairs` takes a date per pair). `isHabitDueToday` and the digest's other batch reads did **not** move — which is exactly the item below.

- [ ] (2026-09-16) **Give the habits digest a per-user local day, not one UTC day for the whole run.** The writer fix above made a habit day the user's own calendar day, but `handlers/habitsDigest.ts` still derives one `today = getTodayDateString()` (UTC) and asks it of every user: `getActiveForReminders(today)` computes `completedToday` in SQL from it, the pact loop's `getByUserAndDate(member.userId, today, …)` reads it, and `isHabitDueToday(habit, today)` picks the weekday from it. The digest fires at 09:00 `America/Chicago` (14:00–15:00 UTC), where UTC's date and the user's agree for everyone west of about UTC+11 — so this is not a regression and the writer fix strictly improved it (an evening check-in stamped with tomorrow's UTC date used to make the next morning's reminder think the user had already shown up). For UTC+11 and east the digest reasons about the user's yesterday, which is the same blind spot the freshness gate had. The work is not a one-liner: `getActiveForReminders` needs to take a date per user (the same shape `getCompletedOnDateForPairs` now has), and `isHabitDueToday`'s `targetDaysOfWeek` branch has to read the weekday of the user's day. `getPactStatsWindow` is deliberately left on the service fallback zone rather than made per-user — a pact is a group and has no single member's zone. That group-vs-member split is worth a product decision too: a cross-zone pact's members can now credit adjacent days for the same real 24 hours, where the UTC basis forced them onto one day (wrongly, for the westerner).

  Original diagnosis: `checkinNudgeFreshness` probes `habits.habit_checkins` using `schedule.morningLocalDate` / `lastChanceLocalDate`, which are the user's **local** calendar dates, but `habit_checkins."scheduledDate"` is written as a **UTC** date: `createCheckin` falls back to `getTodayDateString()` (`new Date().toISOString().split('T')[0]`) and no client has ever sent `scheduledDate` in the body. Wherever the UTC date at the delivery instant differs from the user's local date, the probe matches nothing and the gate fails open. The direction is safe — it can never wrongly silence anyone, because a matching row cannot exist yet at delivery time — but the size of the blind spot is the UTC offset: for `America/Chicago` (today's fallback for every user, since nothing writes `settingsTimezone` until the mobile release ships) it is only the ~30 min between 19:00 and the 19:30 last-chance slot, while for `Pacific/Auckland` the 08:00 morning slot lands at 20:00 UTC the previous day and the gate is inert for that slot entirely. So the protection that `checkinNudgeFreshness`'s own docstring calls "what makes deferring a nudge into the evening safe at all" weakens precisely as the timezone feature starts working. Do **not** patch this by probing both dates: a UTC day spans parts of two local days, so the extra probe would let a check-in from the *previous* local day suppress today's nudge, which is the wrong-suppression failure the module deliberately refuses. The real fix is to make `scheduledDate` the user's local date at the writer — which also touches streak computation, `isHabitDueToday` and `pactMemberStats`, all of which key off the same UTC basis — so it is a scoped piece of work, not a one-liner. Until then, read `lastChanceSent` knowing the gate is not doing as much as the design says.

- [ ] (2026-09-06, /quality-peer-review) **`20260905000000_main.medias_gin_indexes` builds its three GIN indexes with a plain `CREATE INDEX`, which locks the tables it builds on.** Not `CONCURRENTLY`, so each statement takes an `ACCESS EXCLUSIVE` lock on `main."moments"` / `"spaces"` / `"events"` and blocks *reads as well as writes* on that table until the index finishes — the map and nearby feed stall for the duration, not just posting. This is correct-but-blocking rather than wrong: `IF NOT EXISTS` makes it re-runnable, and on today's row counts the build is likely seconds. Check `SELECT pg_size_pretty(pg_total_relation_size('main.moments'))` before the `main` deploy and, if it is large enough to matter, either run the three statements by hand in a low-traffic window ahead of the rollout (the migration then no-ops) or split them into a `CONCURRENTLY` migration — which needs `exports.config = { transaction: false }`, since knex wraps each migration in a transaction and `CREATE INDEX CONCURRENTLY` cannot run inside one. Do **not** skip the indexes: `createMediaUrls` now runs a `medias @> …` containment probe per unowned private path, and unindexed that is a sequential scan on every nearby-feed render carrying one.

- [ ] (2026-09-09, /quality-peer-review) **Verify `PUT /users-service/habits/user-habits/:id/continue-solo` end-to-end through the deployed gateway.** The route is wired at all three hops on `general` (users-service handler + router, gateway proxy entry, `UserHabitsService.continueSolo` + redux action in `therr-react`) and a `routeOrdering` parity test now asserts the gateway entry alongside `archive`/`restore` — but there is still **no consumer on `general`**, because the prompt that calls it is Habits dashboard UI living on `niche/HABITS-general`. That is the same shape as the `checkins/:id/proofs` item above, which shipped unreachable and surfaced later as an apparent client bug. Confirm against `stage` with a real habit id that has a pending pact: expect 200 with `pendingPactId: null` in the returned detail, a `403 solo-locked` carrying `invitedCount`/`requiredCount` for a user under `HABITS_SOLO_UNLOCK_INVITE_COUNT`, and `402` for an archived habit at the free-tier cap.

- [ ] (2026-09-09, /quality-peer-review) **`scripts/google-play/settings.yaml` was un-tracked from git — re-create it on any other machine, and treat the bucket id as already published.** The file was committed by the google-play MCP work even though `scripts/google-play/.gitignore` lists it and its own header says "copy this file to settings.yaml (gitignored)"; `git rm --cached` now matches that stated intent and the local copy is untouched. Two consequences: (a) any other clone/CI checkout no longer gets it, so `./therrplay` and the `google-play` MCP server there need `cp settings.example.yaml settings.yaml` and the real bucket filled in (`gs://pubsite_prod_6296484018560789304`, from Play Console -> Download reports -> Copy Cloud Storage URI); (b) the removal does **not** rewrite history — the bucket id, which per the file's own comment identifies the Play developer account, remains in every commit from `72e611929` onward. It is low-sensitivity (read access still requires Google auth), so the call is whether to leave it; do not rewrite `general`'s history casually to scrub it.

- [ ] (2026-09-10, /quality-peer-review) **Point the campaign E2E job at the API before treating its green check as flow coverage.** The suite now runs and passes (36/36, migrations wired into `_bin/cicd/test-campaign-e2e.sh`), but it makes no HTTP call anywhere — each of the eight `therr-api-gateway/tests/e2e/campaign/*` suites seeds rows with raw SQL, re-implements in the test what the handler does, and asserts the value it just wrote. `referralFlow` literally comments "Simulate what the users handler does on signup with inviteCode" and then runs the `UPDATE main.users SET settingsTherrCoinTotal` itself; `achievementUnlockFlow` sets `unclaimedRewardPts = 0` and then asserts it is 0. What that genuinely catches is **schema drift** — and it earned its keep immediately, since the fixtures did not match the schema at all (wrong geometry type on three tables, four missing NOT NULL columns, a column name that does not exist). What it cannot catch is a handler regression: stop paying the inviter entirely and every test stays green. So the `test-e2e-critical-path` job comment claiming it catches "the 3 highest-stakes regressions (referral payout, QR check-in, Space Incentive redemption)" overstates it. Either boot the gateway in the job and drive the flows over HTTP with real auth, or retitle the job to "cross-service schema smoke" so nobody reads it as flow coverage. Deferred deliberately — CI passing is the near-term bar.

- [ ] (2026-09-10, /quality-peer-review) **Decide whether the campaign E2E suite should run on `stage`/`main` at all, and drop the dead `full` mode if not.** `test-campaign-e2e.sh` forces `MODE=full` when the branch is `stage` or `main`, but the workflow filter added alongside it (`branches: ignore: [general, stage, main]`) keeps the job off exactly those branches, so the full 36-test suite only ever runs when someone invokes the script by hand. The `.circleci/config.yml` comment explains why it is not wired into `docker_build_test_publish_images` — that job's preceding step tears down `postgres-ci`/`redis-ci` and `therr-ci-network` via `trap cleanup EXIT` — which is a real constraint, not an oversight. The options are to give the full suite its own job with its own setup/teardown on `stage`, or to delete the `full` branch from the script so the file stops describing behaviour that cannot happen. Left working as-is for now.

- [ ] (2026-09-10, /quality-peer-review) **`.mocharc.e2e.js` does not load `tests/setup.ts` the way `.mocharc.js` does — fine today, a trap the first time an E2E test imports a router.** The gateway's normal mocha config requires `./tests/setup.ts`, which seeds `TWILIO_ACCOUNT_SID`, `JWT_SECRET`, `JWT_EMAIL_SECRET` and `NODE_ENV` before any module reads them at import time, and installs the outbound-SMS stubs so nothing under `tests/` can reach Twilio with a developer's real credentials. The E2E config deliberately does not, and that is currently harmless because the suite imports nothing but `pg`. The moment one of these tests imports the real gateway router — which is the whole point of the follow-up above — `middleware/authenticate` throws at import on the missing secret, and the failure will read as a broken test rather than a missing config line. Add the `require` at the same time the suite starts making HTTP calls, not before (loading it now would pull Twilio stubs into a suite that has no use for them).

- [ ] (2026-09-10, /quality-peer-review) **Run the check-in share migration** on users-service
  (`20260906000001_habits.habit_checkins.sharedThoughtId`). Adds the nullable `sharedThoughtId`
  column and its partial index to `habits.habit_checkins`. It backfills nothing and is safe to run
  any time, but the share endpoint writes that column on every successful share, so until it runs
  `POST /habits/checkins/:id/share` fails *after* the public image copy and the `main.thoughts`
  row already exist — the handler rolls the post back, so the visible symptom is a 500 on share
  rather than silent corruption. The premium migration item above is a separate file; both are needed.

- [ ] (2026-09-12, /quality-peer-review-niche) **Halt the Friends with Habits 1.7.0 (versionCode 41) rollout in Play Console** if it is still staged — it crashes on first frame (`ChameleonLoader` passed `useAnimatedProps` a factory-built closure the worklets plugin never compiled; fixed in `ad27118d4`, shipping as 1.7.1 / 42 from `niche/HABITS-main@0a4d36f53`). Promote 42 the moment it clears review.
- [ ] (2026-09-12, /quality-peer-review-niche) **Ship `6dc1823fb` (pact member add/remove, continue-solo, shared pact streak) via `general → stage → main`** and run `20260911000001_habits.pacts.pactStreak.js` + `20260911000002_habits.pact_streak_days.js` at each step. Habits 1.7.x is already on Play advertising these in its release notes; the app feature-detects on `activeMemberCount` / `currentPactStreak` / `canContinueSolo` and hides every affordance until the users-service that hydrates them is live, so nothing breaks — users just cannot reach the features yet.
- [ ] (2026-09-12, /quality-peer-review-niche) **After that backend lands on `main`, verify on a handset running Habits ≥ 1.7.1** that a pact creator sees "Add members" on PactDetail and the pact-streak card on an active pact — the first proof the mobile ↔ backend pair is wired end to end.
- [ ] (2026-09-13, /quality-peer-review) **Watch the first habits-digest run's duration after
  the daily-streak deploy.** `runDailyHabitsDigest` now awaits `evaluateAllDailyStreaks()` inline
  before the reminder pass, and the first run walks every user's full check-in history (later
  runs finalize one day per user). The messaging-automator gives each attempt 300s
  (`HABITS_DIGEST_TIMEOUT_MS`) with one retry; a timeout is safe (both halves are idempotent)
  but means reminders were not sent that morning. Introduced by d687f97b0.
- [ ] (2026-09-13, /quality-peer-review-niche) **Ship the daily-streak backend before the Habits 1.7.3 (44) Play build.** `d687f97b0` + `2b106dec4` are on `general` but not `stage`/`main`. The mobile build degrades silently without them (every celebration fetch 404s and is swallowed; `timeZone` on check-in is ignored), so shipping first means the release's headline feature is inert until the backend lands. Order: `general → stage → main`, confirm the 5 `20260913*` users-service migrations ran, then `niche/HABITS-general → niche/HABITS-main`.
- [ ] (2026-09-13, /quality-peer-review-niche) **After both halves are live, cold-start Habits ≥ 1.7.3 on a Monday** and confirm a podium placement from the closed week shows on launch (not only after a background/foreground) — the cold-start path was added by 7f91d1239 and has no rendered test.
- [ ] (2026-09-15, weekly recap) **Ship the mobile half before the backend half reaches `main`.** `WEEKLY_RECAP` has no `<intent-filter>` in an installed Habits build, and `Layout.tsx` in an installed build has no route for the `weekly-recap` type — so a recap that arrives before Habits ships the screen renders in the tray and opens nothing when tapped. Order: `niche/HABITS-general → niche/HABITS-main` (Play build), then `general → stage → main`. Nothing is lost if it slips — the first recap simply has a dead tap — but it is invisible, so it has to be checked deliberately.
- [ ] (2026-09-15, weekly recap) **On the first Monday after both halves are live, confirm delivery on a handset with Friends with Habits installed** — the recap must render on the "Rewards & Updates" channel (not "General"), and tapping it must open the WeeklyRecap screen on *last* week, not the week in progress. Link 5 has no server-side signal; only a handset can confirm this.
- [ ] (2026-09-15, weekly recap) **Watch `weeklyRecap` in the first digest run's counters.** `recapUsersOnRecapDay` should be roughly a seventh of `recapUsersEvaluated`, and `recapsQueued + recapsSkippedEmptyWeek` should account for nearly all of it. `recapUsersOnRecapDay` at zero across several consecutive daily runs means the local-Monday test is wrong, not that nobody qualified.
- [ ] (2026-09-16, /quality-peer-review-niche) **Deploy `general → stage → main` before promoting Habits 1.8.0 (versionCode 45) from the Play internal track to production.** The 1.8.0 build stamps check-ins with the user's *local* day (`toLocalDateKey`), but the users-service on `main` still answers `GET /habits/checkins/today` for the *UTC* day — the local-day fix (`5b0afb093`, `resolveCheckinHabitDate`) is on `general` only. Against the old backend a check-in made after ~19:00 CDT is written under today and read back under tomorrow, so the dashboard shows it un-checked for the rest of the evening. Submitting to the internal track first is still right (the weekly-recap push needs the manifest entry on a shipped build); the constraint is on the production promotion.
- [ ] (2026-09-20, /quality-peer-review) **Confirm the three habits migrations ran at each of `stage` and `main`** — `20260919000001_habits.user_habits.notificationPrefs.js` (four `NOT NULL DEFAULT true` booleans), `20260920000001_habits.habit_goals.savingsTarget.js` and `20260920000002_habits.habit_checkins.savedAmount.js` (nullable `numeric(12,2)` columns + a partial index). All additive and idempotent, so a re-run is safe; but `getActiveForReminders` and `getDetailByUser` now SELECT the new columns unconditionally, so the digest and the habit list 500 until they exist. Introduced by 7c5440e19 and ac56442da.
- [ ] (2026-09-21, check-in outage) **RUN THOSE THREE MIGRATIONS ON `main` NOW — they did not run, and every Friends with Habits check-in has been failing since the 2026-09-20 deploy.** The follow-up above turned out to be the incident: `deploy.sh` calls `deploy_waves` *before* `run-migrations.sh` (deliberately — "so we never migrate the schema underneath a rollout that is already wedged"), and on 2026-09-20 `deploy_waves` failed on the messages/websocket/maps `ImagePullBackOff` that `f4ff81bc1` fixes. `set -e` ended the job there, so users-service rolled onto the savings build and its migrations never ran. Symptom: `POST /habits/checkins` 500s with `SQL:HABIT_CHECKINS_ROUTES:ERROR`, underlying `column "savedAmount" of relation "habit_checkins" does not exist`; the habit list and the daily digest are down for the same reason. Fastest fix without a full deploy:
  ```bash
  POD=$(kubectl get pods -l component=users-service --field-selector=status.phase=Running -o jsonpath='{.items[0].metadata.name}')
  kubectl exec "$POD" -c users-service -- npm run migrations:run
  ```
  Then deploy `general → stage → main` to pick up `f4ff81bc1` (Docker Hub auth + wedged-rollout convergence), so the next deploy reaches its migration step. Note the ordering hazard is now known and unguarded: **any** deploy that fails in `deploy_waves` leaves already-rolled services on code newer than the schema, with no alert.
  > **The hazard is guarded as of 2026-09-22** (§ 3.5) — `deploy.sh` now migrates
  > what rolled even when the deploy fails, and fails the job when any service is
  > running ahead of its schema. That does **not** fix the cluster as it stands
  > today: the guard has to reach `main` before it can do anything, and the three
  > migrations above are still unrun until someone runs them. Once this change is
  > deployed the recovery command becomes
  > `./_bin/cicd/run-migrations.sh --service users-service`, and
  > `--verify-only` answers "is anything running ahead of its schema right now"
  > without changing anything.
- [ ] (2026-09-22, /work-plan) **Watch the first `main` deploy after the migration-guard
  change for a false failure from the new verify pass.** `verify_no_pending_migrations`
  execs `npm run migrations:status` in every migratable service's pod and fails the job
  when any reports unapplied migrations. Two states are expected and benign on that first
  deploy only: a service the deploy did not move is still serving an image built before
  the `migrations:status` script existed, which npm answers with `Missing script` — that
  is detected and reported as `unsupported`, skipped, not failed. The one to look at is
  `Could not read pending migrations for <service>`: that means knex printed something
  the parse did not recognise, and the pass is deliberately failing closed rather than
  reporting zero. (The first instance of this was caught before it shipped: knex prints
  `No Pending Migration files Found.` rather than `Found 0 ...` when a service is caught
  up, which would have failed every deploy — the parse now reads both.) If knex 3.x ever changes that line, this is where it surfaces — fix the
  parse in `pending_migration_count`, do not widen it to treat unknown as zero, which is
  the false-green shape the pass exists to catch.
- [ ] (2026-09-22, /work-plan) **Settle the habit-cap count question (#2923) — one query, and
  the code half is already done.** A user hit the free-tier gate on what they counted as their
  8th habit, against `HABITS_FREE_HABIT_LIMIT = 5` (the limit then; since `3c7996216` the free tier is
  3 active habits plus 5 starts per 30 days). The fail-open path now reports itself
  (`level: 'error'`, with `habitCapacity.failOpenCount` / `.failedStage` on the span), so a cap
  that has silently stopped enforcing is visible going forward — but that says nothing about
  what already happened. Two candidates remain and one query separates them:

  ```sql
  SELECT status, count(*) FROM habits.user_habits
   WHERE "userId" = '<user-id>' GROUP BY status;
  ```

  If `active` is 5, there is no bug — `countActiveByUser` counts only `active`, so archived
  rows are correctly excluded and the user's own sense of "how many habits I have" simply
  differs from the cap's. Worth a UX note, nothing more. If `active` is **> 5**, check
  Honeycomb for `Failed to evaluate habit capacity` spans on that user (a sustained fail-open
  would have disabled the gate for them), and check the `20260815000001` backfill above — if
  it under-produced, pre-migration habits were never counted and the ceiling sat above 5 by
  however many were missed:
  `SELECT count(*) FROM habits.user_habits;`
- [ ] (2026-09-23, /quality-peer-review) **Confirm the two cadence migrations ran at each of `stage` and `main`** — `20260920000001_habits.daily_streak_days.restStatus.js` (widens the status CHECK to allow `rest`) and `20260920000002_habits.habit_goals.cadenceEffectiveFrom.js` (new `date` column, backfilled to the deploy date on every non-daily goal). Both idempotent. `getActiveForReminders`, `getDetailByUser` and `getActiveCadencesByUser` SELECT `cadenceEffectiveFrom` unconditionally, so the digest, the habit list and daily-streak evaluation fail until it exists; and until the CHECK is widened every `rest` day write is rejected. They share timestamp prefixes with the savings migrations but sort before them alphabetically, so check `knex_migrations` by name rather than by "latest". Sanity check the grandfathering backfill: `SELECT count(*) FROM habits.habit_goals WHERE "cadenceEffectiveFrom" IS NOT NULL;` should equal the count of non-daily/weekday-scheduled goals. Introduced by 08108c6c4.
- [ ] (2026-09-24, /quality-peer-review) **Confirm `20260923000001_habits.habit_checkins.proofXpAwarded.js` ran at each of `stage` and `main`.** If the column is missing, `claimProofXp` throws and `createCheckin` catches it, logs a warning (`Failed to claim check-in proof XP`) and pays nothing — the check-in succeeds, so the only visible symptom is that proof XP never appears. Sanity check after deploy: `SELECT count(*) FROM habits.habit_checkins WHERE "proofXpAwarded" > 0;` should be non-zero (the backfill raises every completed check-in that already had proof). Introduced by a0265514b.
- [ ] (2026-09-24, /quality-peer-review) **Push the number-free Google Ads copy to the live account.** The specs no longer name a habit count ("Free for Five Habits" → "Start Free, No Card Needed" / "Free to start"), so the free tier can change without the ads going stale. The live ads still say "five" until this is applied, and after 3c7996216 reaches `main` that claim is false. Text: `therrads campaign apply` for `habits-web-landing.yaml` and `habits-app-install.yaml`. Images: the three regenerated `scripts/google-ads/assets/habits/*-pact.png` frames are attached by hand in the Ads UI (the tool uploads text only), and they replace the old "Free for five habits" frames.
- [x] (2026-09-24, /aso-listing) **Paste the corrected Friends with Habits Play listing and fix the Data safety form to match.** (#3269) **Superseded 2026-11-29:** this copy is itself out of date (it still asks for a phone number and an invite before the first habit), so follow `docs/niche-sub-apps/HABITS_PLAY_LISTING_UPDATE_2026-11-29.md` instead: it covers the Fastlane copy on `niche/HABITS-general` (EN now; ES and FR after the #3280 sign-off), the Data safety answers (Phone number: Optional), and recapturing screenshots #1 and #7. The live `com.therr.habits` listing still says "1 active pact" free, "Premium $6.99/month coming soon" with features that do not exist, and "we don't need your contacts" (the habits build requests `READ_CONTACTS` for the optional onboarding sync). Copy, screenshot order, pre-paste check and Data safety corrections (Contacts, Phone number) are in `docs/niche-sub-apps/HABITS_PLAY_LISTING_UPDATE_2026-09-24.md`. Record the publish date on this line: the 28-day before/after read of listing conversion, `app_remove`/`first_open` and `phone_verify_success`/`first_open` starts from it. **Done 2026-12-09:** superseded by the refreshed listing, published 2026-12-09 (see the 2026-12-09 /aso-listing item).
- [ ] (2026-09-24, /aso-listing) **Paste the corrected Therr Play listing (`app.therrmobile`).** The live description promises calendar invites, opt-in recurring matches and multi-factor authentication, and the app has none of them. The new copy is in `TherrMobile/fastlane/metadata/android/<locale>/full_description.txt`. Title and short description are unchanged. Paste en-US in Play Console → Store presence → Main store listing. Add es-419 and fr-CA as translations only after a fluent speaker has read them (both are machine-authored and there's no current translation to replace). In the same sitting, check that the `app.therrmobile` Data safety form agrees with the new privacy lines: Phone number is **required**, and Contacts are collected and optional, with invitees kept in `main.invites`, as in the habits contacts item above. Screenshots were not reviewed in this round. Record the publish date on this line. The 28-day before/after read of listing conversion (baseline: 19/89 = 21% for 2026-08-22 to 09-18) starts from that date, but at about 90 visitors a month it will only catch a large change.
- [ ] (2026-09-24, /quality-peer-review) **Confirm the habit template migrations (`20260925000001`/`…02`) ran at `stage` and `main` and seeded the full set.** `SELECT count(*) FROM habits.habit_goals WHERE "isTemplate" AND "templateKey" IS NOT NULL;` should be 43. Fewer than 43 means the SUPER_ADMIN_ID row was missing and the inserts were skipped with a warning; create the row and re-run the file by hand, because knex has already recorded it as applied. Then check `SELECT "frequencyType", "frequencyCount" FROM habits.habit_goals WHERE id = 'b0000001-de00-4000-a000-000000000001';`. If it is still `daily`/1, a pact or tracking row points at the template itself and the move to 3x/week was deliberately skipped (see the peer-review fix to 90263c32a). Already-installed habits clients show all 43 templates in one flat list until the categorized picker (niche 241662127) ships in a Play release.
- [ ] (2026-09-25, /mobile-release-preflight) **The EAS free-plan Android build quota ran out, so CI Habits release builds fail until it resets on 2026-10-01.** `eas_build_habits_android` (CircleCI job 18409, merge c13592e43) failed at `eas build` with "This account has used its Android builds from the Free plan this month", and the job goes red without building anything. The last EAS-built Habits AAB was versionCode 45. Until the quota resets or the plan is upgraded, release with `/niche-android-release`: it merges, sees the quota failure, and builds and submits locally. Decide whether to upgrade the plan or move the build off EAS.
- [ ] (2026-10-01, /mobile-release-preflight) **Deploy `stage → main` before promoting Habits 1.14.1 (54) or 1.15.0 (55) to production.** Its headline release note is pact invitations in the notification list, but the users-service change that writes those `PACT_INVITATION` notifications (`78ad5acf4`, with `ee3ec0786`) is on `stage` and not `main`. The build is safe without it (no new API calls; the list just never shows one), but the advertised feature does nothing until the backend ships. 1.15.0's streak widget reads `isAtStakeToday` from `GET /habits/daily-streak/me` (`463db1a8b`, also on `stage` only); until it ships, the evening warning falls back to the device's due-weekday rule, which misses weekly-count habits and can warn on a rest day.
- [x] (2026-10-07, /quality-peer-review) **Confirm `20261005000004_main.users.settingsPreferredEveningReminderTime.js` ran at `stage` and `main`, alongside `20261007000001`.** _(Verified on `main` in prod `knex_migrations` 2026-10-13: batch 93, 2026-10-07 22:07 UTC, with `20261007000001`.)_ `UsersStore.getHabitReminderPreferences` SELECTs the new column unconditionally, and the digest's reminder, weekly-recap, pledge-verdict and open-pact passes all read through it. Until the column exists that read fails on every run: the reminder pass degrades to the fallback zone and default quiet hours for *everyone* (ignoring stored timezones) and counts `errors: 1`, so a non-zero `errors` on the "Habits daily digest completed" span is the tell. `SELECT column_name FROM information_schema.columns WHERE table_schema = 'main' AND table_name = 'users' AND column_name IN ('settingsPreferredEveningReminderTime', 'settingsPushLeaderboardAlerts');` should return both. Additive and nullable, so neither automator is affected. Introduced by 1264b73a6.
- [ ] (2026-10-12, /quality-peer-review) **After the maps-service deploy, open a `/locations/city/:slug` page in each locale and confirm no "edit | edit source" text is left in its sections.** `20261012000000_main.cityWikiCache.expire_edit_links.js` only expires the cached rows; each one is re-fetched lazily on its next view, so the first visit to a city still serves the old text and the second should be clean. If the text persists after a refresh, Wikivoyage changed its edit-link markup and `stripHtml` in `maps-service/src/utilities/wikiFetcher.ts` no longer matches it. Introduced by 3cc469c86.
- [ ] (2026-10-19, /push-notification-guard) **After the push-notifications-service deploy, check a Friends with Habits push on a handset and confirm its title leads with an emoji that renders (not a tofu box).** Server-only change — no app release needed — but nothing server-side can see how the device renders the title. Check one display push (e.g. `streakFreezeUsed`, OS-rendered) and one data-only push (e.g. `dailyHabitReminder`, Notifee-rendered) on the oldest Android version still in use, and on iOS. Every emoji in `notificationTitleEmoji.ts` is from Unicode 12 or earlier for that reason.
- [ ] (2026-10-21, /quality-peer-review) **After the SMS-pumping guards deploy (`a12979d4d`…`c0bf8f311`), set Twilio Messaging Geo Permissions per § SMS country tiers above (core + extended tiers from `therr-js-utilities/src/sms-destination-policy.ts` — no longer the original 13-country list, and no longer pinned in `k8s/prod`) and confirm the spend alert from the 2026-07-25 item exists.** The account-level setting is the backstop for any send site that skips `isSmsDestinationAllowed`. Then watch for the `Global SMS budget exhausted for this hour` error log — it is the only signal that the 60/hour gateway cap (`TWILIO_SMS_GLOBAL_HOURLY_CAP`) is tripping, which locks every real user out of phone sign-in/sign-up for the rest of that hour, except numbers that verified a code in the last 30 days (they draw on `TWILIO_SMS_VERIFIED_HOURLY_CAP`, #3130). The alert on it is the 2026-12-19 item below.
- [ ] (2026-10-24, /seo-audit) Re-submit sitemap to Google Search Console
  after the next deploy — added `/challenges`, `/es/retos`, `/fr/defis` and 63 challenge guides under them.
- [ ] (2026-10-27, /mobile-release-preflight) **Deploy `stage → main` (and run migration `20261023000001`) before promoting Habits 1.25.0 (66) to production.** Its two headline release notes, challenges and the 3-friends referral reward, call `/users-service/habits/challenges*` and `/users-service/habits/referral-reward`, which are on `stage` (`313e9021e`) but not `main`. Until the backend ships, the challenge screens and the referral card hit 404s in production. Fine to sit on the internal track; the constraint is on promotion.
- [ ] (2026-11-11, /quality-peer-review) **Deploy `general → stage → main` (users-service) before 2026-11-14 ~14:03 UTC, then get the two 2026-11-11 `habits_lifetime_founder` promo-code redeemers to reopen the paywall.** Their verifies 500'd (client sent the purchase token as `orderId`, overflowing varchar(120)), so nothing was recorded or acknowledged and Play auto-refunds an unacknowledged purchase three days after it was made. After deploy, confirm via `/prod-db` that each has a `habits.lifetime_purchases` row (NULL `orderId`, `verificationPayload->>'purchaseType' = '1'`) and an `acknowledgedAt`. Accounts are in `context/memory/2026-11-11.md`. If either does not retry in time, the fallback is a manual `accessLevels` grant (prod write, needs go-ahead). Introduced by the fix in b95f9c791.
- [ ] (2026-12-02, /quality-peer-review) **Size, then decide whether to backfill, the direct messages that Friends with Habits users sent as `brandVariation = 'therr'`.** Before `15e4b8fb3`/`cea5807c5`, sign-in replaced the socket query with `{ token }`, so every DM sent from a freshly signed-in habits session was written as a Therr DM. The habits thread and list filter by brand, so those messages stay invisible after the fix ships. The prod-db runner has no messages-service credentials, so sizing them needs those credentials first. To find candidates, take therr-branded `main."directMessages"` rows whose sender and recipient are both habits pact partners. Any backfill is a prod write and needs a go-ahead.
- [ ] (2026-12-03, /quality-peer-review) **Deploy `stage → main` (messages-service + api-gateway) before the Therr Android build 3.18.7 (469) leaves the internal track**, then confirm migration `20261203000001_main.directMessageReactions.js` ran (`main."directMessageReactions"` exists in the messages DB). That build long-presses to `PUT /direct-messages/:id/reaction`. Without the gateway route every reaction answers 404 and shows "That reaction didn't save". Thread reads fail soft without the table. New table, read by neither automator.
- [ ] (2026-12-09, /work-plan) **A week after users-service ships the refresh-path `lastSeenAt` bump (#3063), check day-1/day-7 retention from the DB against Firebase.** Token refresh now bumps `brandVariations[].lastSeenAt` for the session's brand once per UTC day, so the first days after deploy are the first in which `lastSeenAt` means "came back" rather than "last typed a password". Via `/prod-db`, compare the share of habits users whose `lastSeenAt` is ≥1 day after `firstSeenAt` before and after the deploy, then a signup cohort's D1/D7 against Firebase. Within a few points closes #3063's last acceptance box. `lastLoginAt` is unchanged and still means interactive login. `docs/CROSS_REPO_INTEGRATION.md` lists no automator read of `brandVariations`; confirm in their `src/store/` if either starts using it.
- [ ] (2026-12-10, /work-plan) **A week after users-service and push-notifications-service ship the no-device-token guard (#3391), confirm the FCM "Exactly one of topic, token or condition is required" 502 is gone.** Request-path pushes (pact bulk-invite, connection requests) to a recipient with no device token for the brand now skip the push and still send the email, and the push service answers 400 `missing-device-token` without calling FCM. In Honeycomb, the `push-notifications-service` 502 with that message should read 0 for the week after deploy (it was 17 and 38 the two weeks before). Any 400 `missing-device-token` that does show up names a caller that bypasses `sendEmailAndOrPushNotification`. Closes #3391's last acceptance box.
- [x] (2026-12-10, /quality-peer-review) **On the first `general` → `stage` merge carrying the CI and image changes (`212826a8a`, `9afb0ea7e`), confirm the ledger push lands, before merging `stage` → `main`.** _(Confirmed 2026-12-11: `3add81389` published all eight services at `cd1dd22`, and the `main` deploy and `post_deploy_uat` that followed were green.)_ CI pushes the `[skip ci] Publish …` commit straight to `stage` with the repo deploy key, and `stage` has required 8 status checks since 2026-12-10. If GitHub rejects that push, the images are published but `VERSIONS.txt` doesn't name them, and the deploy refuses every service as `stale-build`. Check that `docker_build_test_publish_images` ran after its four new required jobs and that the commit lists all eight services. If it was rejected, let the deploy key bypass the rule and re-run the job, which is now safe. The deploy after it rolls all eight services onto the slim `service-runtime` image, so watch pod restarts during the rollout.
- [ ] (2026-12-11, /work-plan) **After the websocket-service deploy that checks token revocation (#3379), check the socket on a handset and in Honeycomb.** (a) Change the password on one signed-in device: direct messages still arrive live there (therr-react re-opens the socket with the new token), and a second device signed in to the same account is dropped from the socket within 30 seconds, then signed out at its next request. (b) Mobile builds from before this therr-react change are disconnected from the socket after their own password change and stay off it until the app restarts. HTTP is unaffected, so expect that, not a bug. (c) In Honeycomb, `REDIS_TOKEN_REVOCATION_CONNECTION_ERROR` or `Failed to check token revocation` on websocket-service means the check is failing open. The deploy applies `REDIS_GENERIC_HOST` from `k8s/prod/websocket-service-deployment.yaml`; without it the service reads the same Redis through `REDIS_PUB_HOST`.
- [ ] (2026-12-11, /work-plan) **After the deploy that shrinks the DB pools (#3392), watch for pool waits instead of refusals, then read `pg_stat_activity`.** The four services' pools dropped from 68 connections in total to 27: 11 read, which fit the database, and 16 write, sized for bursts and oversubscribed on purpose (`docs/ARCHITECTURE.md` → "Postgres connection budget"). A full pool now makes a query wait up to 5s rather than being refused. (a) In Honeycomb, the `remaining connection slots` fingerprints should become rare. If they persist, the write pools are bursting together: lower the busiest service's `DB_POOL_WRITE_MAX`. A new `timeout exceeded when trying to connect` error means that service's pool is too small: raise its `DB_POOL_READ_MAX`/`DB_POOL_WRITE_MAX` in `k8s/prod/<svc>-deployment.yaml` (no code change). (b) Once, at a busy hour, run `SELECT application_name, usename, state, count(*) FROM pg_stat_activity GROUP BY 1, 2, 3 ORDER BY 4 DESC;` through `/prod-db`. Connections with an empty `application_name` are the automators, a migration or a human. Their share says whether bounding the automators' pools is the next fix. Two clean weekly reviews close #3392's last acceptance box.
- [ ] (2026-12-13, /quality-peer-review) **Deploy `general → stage → main` (users-service + api-gateway) before the Friends with Habits build carrying Buddy Quest leaves the internal track.** The game's win calls `POST /users-service/habits/buddy-quest/me/completed`. Until the gateway route and handler are live, every win answers 404 and the result card shows "We couldn't save your bonus XP". The game itself still plays. No migration: the point rides on `habits.daily_bonuses` with a new `source` value, `'buddy-quest'`, and its only reader filters by source. Neither automator reads that table. Kill switch: `HABIT_BUDDY_QUEST_BONUS_ENABLED=false` on users-service. Introduced by 164714a04.
- [ ] (2026-12-13, /quality-peer-review) **Once the Buddy Quest build is live, register the `buddy_quest_start` / `buddy_quest_win` params in GA4 as custom dimensions (`source`, `biome`, `buddy_stage`) and metrics (`score`, `duration_seconds`, `enemies_defeated`, `hearts_left`).** Params only show in reports from the day they are registered, and not retroactively. Without them, the players-vs-non-players week-2 retention cohort described in `TherrMobile/main/utilities/buddyQuestAnalytics.ts` cannot be cut by start source. Introduced by 9465d7eab.
- [ ] (2026-12-15, /work-plan) **After the users-service deploy carrying the streak history events (#3491), confirm migration `20261215000001_habits.streak_history.metadata` ran and the new rows are arriving.** Check-ins now write a `broken` row (streakBefore = the run that ended) when a lapse the freezes cannot cover resets a streak, and a `freeze_earned` row when a 7+ day milestone grants a freeze; a Plus repair's `repaired` row carries `metadata.source = 'plus'`. Until the column exists, `freeze_earned` and `repaired` rows are written without metadata (fallback on pg 42703), so nothing fails. Via `/prod-db`: `SELECT "eventType", count(*), count(metadata) FROM habits.streak_history WHERE "createdAt" > now() - interval '3 days' GROUP BY 1`. Streaks that lapse with no later check-in write no `broken` row by design; the survival query (#3492) infers them from `lastCompletedDate` and the cadence. Expand-only nullable column; the automators do not read this table per `docs/CROSS_REPO_INTEGRATION.md` (not re-grepped from this session).
- [ ] (2026-12-15, /work-plan) **Handset checks still owed on Habits fixes whose issues were closed as merged:** #3463 (Pacts button in the top bar: badge matches tab bar, Android back), #3458 (Done rows: Undo within 5 min, offline disabled), #3461 (invite strip: how often / starts / members), #3429 (killed-app tray check-in that breaks a 3+ day streak shows the repair card at next open), #3434/#3435/#3436 (rank-up toast after the streak celebration; together moment and leaderboard scroll seen). Reopen the issue if one fails.
- [ ] (2026-12-16, /work-plan) **First streak survival read-out (#3492, IAP-02).** Once the report change is on `general` (no deploy needed; it is a local script), run `npm run report:retention -- --env-file <path>` and read section 9: time the run (acceptance: under 10 s), then name the 3–5 days with the highest `drop_pct` that have 20+ `reached`, with `eligible`, `reached` and solo vs pact. Post them on #3492 (closing it) and on #3490, where they set the checkpoint days for IAP-05/06 (#3495, #3496) and start gate G1's 2-week clock. Runs are split at the reset's `missed` row, which every check-in has written since January, so the curve covers all history, not only rows since #3491. **Re-run after Phase 1's checkpoint ladder ships** and compare the drop days (that comparison is IAP-10, #3500). The session that wrote it had no prod credentials and validated the SQL only on a local fixture.
- [ ] (2026-12-16, /work-plan) **First monetization gate read-out (#3493, IAP-03), then weekly.** Once the report change is on `general` (a local script, no deploy), run `npm run report:retention -- --env-file <path>` after each Monday league close and read sections 10–11: the gate inputs per ISO week and a PASS / not yet line per gate G0–G5 of #3490. Post the first run's section 11 on #3493 (closing it) and on #3490; when a gate first shows PASS, post its numbers on #3490 and lift `blocked: gate` from that phase's tickets. Set `GATE_CONFIG.liveSince.checkpointRewards` / `earnBack` / `oneOffPurchases` in `scripts/retention-report/index.js` on the day each ships, or G2–G5 keep reading "not live". G3's Earn Back count, G4's refund rate and G5's items-selling count have no query yet (those features do not exist), so G3–G5 cannot pass until their tickets add one. Also check that section 10's `leagues_closed` / `leagues_5plus` for the last close agree with `SELECT league, count(*) FROM main."userLeaderboardLeagues" WHERE "brandVariation" = 'habits' AND "lastPeriodStart" = <the close before it> GROUP BY 1`. The session that wrote it had no prod credentials and validated the SQL only on a local fixture.
- [ ] (2026-12-16, /quality-peer-review) **After the client-web deploy, check the Friends with Habits Apple association file (IOS-12, #3221).** `curl -si https://habits.therr.com/.well-known/apple-app-site-association` should return 200 with no redirect, JSON, and `22AN4MZ6H5.com.therr.habits`; it returned 404 before 528f5e064. The same path on `www.therr.com` must still name `com.therr.mobile.Therr`. The tap-a-link check on a phone stays with #3221.
- [ ] (2026-12-17, /work-plan) **After maps-service deploys migration `20261217000000_main.spaces.openingHours_drop_default` (#3537), count and then clear the placeholder opening hours.** The migration only drops the column default, so new spaces stop getting `Mo-Su 09:00-20:00`; the ~1,828 public spaces that already hold it still publish it. (a) Count via `/prod-db` (maps): `SELECT count(*), count(*) FILTER (WHERE "isPublic") FROM main.spaces WHERE "openingHours"->'schema' = '["Mo-Su 09:00-20:00"]'::jsonb AND ("openingHours"->>'isConfirmed')::boolean IS NOT TRUE`. Expect about 1,845 / 1,828 (the 2026-12-17 count). (b) Before the write, grep both automators' `src/store/` for `openingHours`. The session that wrote this could not read those repos and went ahead without the check, on Zack's say-so. (c) With a go-ahead (prod write), run the same `WHERE` as `UPDATE main.spaces SET "openingHours" = NULL WHERE …`. Do not match on `isConfirmed` alone: imported spaces with real hours carry `false` too. (d) Check that the Lemoyne Family Restaurant page shows no hours and has none in its JSON-LD or FAQ, then run `scripts/import-spaces/enrich-metadata.ts` with hours enabled to fill real ones. That closes #3537's first three boxes.
- [ ] (2026-12-19, /quality-peer-review) **After the client-web deploy, check that space and /locations pages arrive server-rendered (#3530).** `curl -s` a `/spaces/<id>/<slug>` page, its `/es` and `/fr` versions, and `/locations`: the HTML should contain the place name and address in the body, not only the header, and the space page's meta description should read as a sentence. Then search the client-web logs for `Failed to server-render route content`, which means a page fell back to the header only. Once good, request re-indexing of a few space pages in Search Console.
- [ ] (2026-12-19, /quality-peer-review) **After the users-service deploy, link an Instagram business account through Facebook (#3544).** It should save the Instagram username and follower count instead of returning a 500. The lookup now reads the user's Facebook pages, so use an account whose page has Instagram linked.
- [ ] (2026-12-19, /work-plan) **Read-outs moved here from Habits issues closed on 2026-12-19, whose code had shipped.** Each issue's own read-out still stands where it already lived: #3273 and #3267 in § Activation and the core loop, #3064 in § Habits push 502s, #2923 and #3063 earlier in this block, #3048 in § Metrics data integrity. Three had no entry yet:
  - **#3062, pending-invite accept rate:** two weeks after the reminder and the overlay shipped, compare the share of pending Habits invitees who accept with the 18 of 53 baseline (2026-10-08). `SELECT status, count(*) FROM habits.pact_members WHERE role = 'partner' AND "createdAt" > now() - interval '30 days' GROUP BY status;`
  - **#3110, a push check-in on a killed app:** on a Habits handset, force-stop the app, press "Check in" on a queued push (`streakAtRisk` / `eveningCheckIn`), and confirm the row in `main."notificationQueue"` gets `"openedAt"` with `"openAction"` set to the check-in press action. The check-in itself must land even if the report fails.
  - **#3014, D7 handset check (#3453):** open a pact claim link mid-profile on a fresh install, finish the profile, and confirm the new user is in the pact.
- [ ] (2026-12-19, /work-plan) **Make production Redis durable, then turn on per-device logout (#3378).** After api-gateway and users-service deploy, new refresh tokens carry `trk`, and their id tokens carry `rjti`. A default logout now deletes only that device's refresh-token key, but a refresh with a revoked token is still let through, because `REFRESH_TOKEN_REVOCATION_ENFORCED` is off. Keep it off until Redis keeps its keys: `k8s/prod/redis-deployment.yaml` has no volume, so a pod restart deletes every key and enforcement would sign out every user signed in since the deploy. First give it a PersistentVolumeClaim with `appendonly yes` and `maxmemory-policy noeviction`, check the 64Mi limit against `redis-cli --scan --pattern 'api-gateway:refresh-token:*' | wc -l`, and restart the pod once to confirm the keys survive. Then search Honeycomb for `Would refuse a revoked refresh token`: it should appear only after logouts. Set `REFRESH_TOKEN_REVOCATION_ENFORCED=true` on api-gateway in `k8s/prod/api-gateway-service-deployment.yaml`. To check, log out of Habits on one phone; that phone's next refresh answers 401, and a second device stays signed in. Close #3378 after that check.
- [ ] (2026-12-19, /work-plan) **After the api-gateway deploy, add an alert on SMS budget exhaustion (#3130, #3131).** The gateway now tags the log line `Global SMS budget exhausted for this hour` with `sms.alert = global-budget-exhausted` (and the recently-verified numbers' own budget with `verified-budget-exhausted`). Create a Honeycomb trigger on the api-gateway dataset for `sms.alert exists`, count > 0 over 15 minutes, notifying the founder, so a lockout is seen within the hour rather than from user reports. Close #3130 once the trigger exists. Then, a week after deploy, search for `Verification SMS suppressed for a shadow-banned sender`: each row names `sms.senderKey` and `sms.suppressedReason`. A sender key that is a mobile carrier's address and keeps appearing is a false positive. Repeats to one number no longer flag an address, so these should now be rare.
- [ ] (2026-12-20, /work-plan, #3290) **On 2027-02-01, check that habits.therr.com stopped offering the Founder Pass by itself.** The landing page (all three locales), its JSON-LD offers and FAQ, and `/llms.txt` now drop every Founder Pass line once `isFounderPassOnSale()` turns false (08:00 UTC Feb 1, the end of Jan 31 Pacific). `/es` and `/fr` are CDN-cached for up to a day, so check after 2027-02-02: `curl -s https://habits.therr.com/llms.txt | grep -ci founder` and `curl -s https://habits.therr.com/es | grep -ciE 'fundador'` (`/fr`: `fondateur`) should count only CSS/comment hits, none in visible copy, and Search Console's rich-results test on `/` should show one Offer (price 0). If Plus pricing copy is meant to replace the founder section on the page, it has to be written before that date; today the page simply stops mentioning a paid option besides the referral reward.
  - [ ] **The Play listing does not switch itself off: change it by hand before 2027-02-01.** Screenshot `08-founder-paywall.png` (`docs/niche-sub-apps/habits/play-listing-screenshots/` on `niche/HABITS-general`) shows the Founder Pass paywall. Replace it with the two-plan Plus paywall, or drop it. The full screenshot refresh in the current styling is tracked in #3288. The `full_description.txt` in all five Fastlane locales (en-US, es-419, fr-CA, hi-IN, ko-KR, on `niche/HABITS-general`) also carries a "Founder Pass, until January 31, 2027" section. Remove it in the same listing update, then paste both into Play Console (`/aso-listing`). Prepare it ahead of time, but publish it no earlier than Feb 1: before then the pass is still on sale and the listing is still true.
- [ ] (2026-12-21, /work-plan) **Measure habits.therr.com mobile LCP after the client-web deploy (#3292).** The landing page now loads Lexend at 3 weights instead of 5 and drops the scroll-driven chameleon below 640px. Run PageSpeed Insights (mobile) on `https://habits.therr.com/` and `/es` once the deploy is live, and compare LCP and CLS with the CrUX "previous 28 days" figure on the same report. Post the numbers on #3292 and close it. Also check a 390px-wide phone: the content uses the full width now that the rig no longer reserves a strip on the right.
- [ ] (2026-12-22, /work-plan) **After the client-web deploy, check the city pages and signed-in hydration (#3538, #3556).** `curl -sI https://www.therr.com/locations/chicago-il` should be a 301 to `/locations/city/chicago-il`, and the H1 of `/locations/city/chicago-il/restaurants` should read "Restaurants in Chicago, IL" (`/es`: "Restaurantes en Chicago, IL"). Signed in, reload a space page: the console should show no React error #418 or #423. From about 2027-01-12, export Search Console for `/locations/*` and record it on #3538, with a decision on which pages get unique text. Note the deploy date there: the headings changed later than the server-rendered bodies (#3530).
- [ ] (2026-12-22, /quality-peer-review) **A week after maps, messages, reactions and push-notifications deploy, confirm the gateway's connection resets stopped (3446a7882).** Those four services now keep idle sockets for 30s, as users-service does. In Honeycomb, count api-gateway errors containing `ECONNRESET` or `socket hang up`, by target service, for the 7 days after the deploy. Calls to maps and reactions had 44 in the week before the fix; expect close to 0. Resets clustered on the deploy itself are pods restarting, not this bug.
- [ ] (2026-12-22, /work-plan) **After api-gateway and users-service deploy, name our SES bounce topic, then check a bounce end to end.** `POST /v1/users-service/emails/bounced` now refuses anything Amazon SNS didn't sign, but Amazon signs every customer's messages, so until the topic is named someone with their own AWS account can still turn off a user's email. (a) Read the topic ARN: SES console → the sending identity → Notifications, or `sns.topicArn` on an `SNS message verified` log line. (b) Add it as `AWS_SES_SNS_TOPIC_ARNS` (comma-separated if bounces and complaints use two topics) on api-gateway in `k8s/prod/api-gateway-service-deployment.yaml`, on `general`. (c) From the SES console, send test emails to `bounce@simulator.amazonses.com` and `complaint@simulator.amazonses.com`: each should log `SNS message verified`. `SNS message refused` with `unexpected-topic` means the ARN is wrong; `could not be verified` means the gateway can't reach `sns.<region>.amazonaws.com`. (d) Check that complaints are published to the topic at all: they were ignored in code until now, so nobody would have noticed.
- [ ] **(2026-12-23) Find out why Twitter/X refuses our profile lookups (#3628).** After the users-service deploy, open a
  `Failed to look up a social account` error in Honeycomb and read `error.responseBody`, or check the app in the X developer
  portal. Then replace `TWITTER_APP_BEARER_TOKEN`, move the app to an API tier that includes user lookup, or ask for the
  Twitter option to be removed from the apps. Until then linking Twitter/X always fails, but no longer affects other platforms.
- [ ] (2026-12-23, /work-plan) **After the api-gateway deploy, check signed-in and signed-out reads.** Signed in, open your own
  profile and your drafts in the Therr app: both load. Signed out, open a public space page on therr.com: it loads with its
  events and moments. `curl -s -o /dev/null -w '%{http_code}' -X POST 'https://api.therr.com/v1/maps-service/moments/search/me?query=drafts-only&itemsPerPage=1&pageNumber=1'`
  should print 401.

- [ ] (2026-12-23, /work-plan) **A week after client-web deploys the sign-up password rules, count the refusals in
  Honeycomb.** `users-service` spans with `error.message = invalid-password`: 25 in the 14 days to 2026-12-23, all from
  habits.therr.com/register, on 9 of about 10 connections that tried to sign up. It should be close to zero, because the
  page now checks the whole rule before sending. Then open the page on an iPhone and take Safari's suggested password:
  it should be accepted.
- [ ] (2026-12-24, /work-plan) **Before approving the next Friends with Habits or Therr release, check a password with a hyphen
  on a phone or simulator** (for `quality-peer-review` and `quality-peer-review-niche`: unit tests cover the rule, not the
  screens). Release only after users-service is deployed with the same change; the older server refuses these passwords. On
  e-mail sign-up, type `Abcdefg1-`: the symbol line gets its check mark and the account is created. Do the same in
  Settings → change password. The rule is `therr-js-utilities/src/constants/PasswordRules.ts`.
- [ ] (2026-12-23, /work-plan) **After the next app release, check e-mail verification on a phone.** Sign up with an e-mail address, open the link in the app, then open the same link again: the second time lands on sign-in with "Your e-mail is already verified", not an error. Then use an expired link and tap "Resend E-mail": sign-in says a new e-mail was sent, not that the account is verified. In Honeycomb (api-gateway, `POST /users/verify/resend`), a resend should now be followed by a successful `POST /users/verify/<token>`.
- [ ] (2026-12-23, /work-plan) **After users-service, messages-service and websocket-service deploy, check group chat with two accounts.** In a public group, both see each other's messages live. In a private plan from the activity planner, an invited account opens the chat and reads it, accepts, and then posts. An account that was not invited sees no messages.
- [ ] (2026-12-24, /work-plan) **Before approving the next Friends with Habits or Therr release, check the Connect button on a phone or simulator** (for `quality-peer-review` and `quality-peer-review-niche`: jest covers the row and the messages, not the real screens). In the people list, tap Connect: it spins, then the row shows as connected. Turn on airplane mode and tap Connect on someone else: a "Request Not Sent" message appears and the button can be tapped again. Repeat in a group's member list. The files are `Connect/index.tsx`, `Connect/components/UserSearchItem.tsx` and `Groups/ViewGroup.tsx`.
- [ ] (2026-12-24, /work-plan) **Two weeks after api-gateway deploys, count refused friend requests in Honeycomb.** `therr-api-gateway`, `span.kind = server`, `POST /v1/users-service/users/connections`, status 429: 16 refusals from 2 connections in the 30 days to 2026-12-24. It should be close to zero, because the cap is now 30 an hour per user instead of 10 an hour per IP address.
- [ ] (2026-12-24, /quality-peer-review) **After the next Therr release, check background location with two accounts on one phone.** Signed in as the first, turn on airplane mode and move until a location is queued, then log out from the header menu. Go online and sign in as the second without restarting the app: `main."userLocations"` gets no row for the second account from the first one's places, and the second account's own uploads still answer 200 a day later.
- [ ] (2026-12-24, /quality-peer-review) **After users-service deploys, decline a pact invite that others can still accept.** Invite two people to one pact and decline as the first: the invite leaves their list, the pact stays pending, and the second person can still accept.
- [ ] (2026-12-24, /work-plan) **After users-service and websocket-service deploy, check that a removed member stops getting live messages (#3682).** Open one private group's chat with two accounts, the second on two devices. Remove the second account (`PUT /v1/users-service/users-groups/:id` with `status: denied`; no app has a button for it) and post as the first: neither device shows the message without reopening the chat. Repeat with the second account leaving the group.
- [ ] (2026-12-24, /work-plan) **After users-service, messages-service and websocket-service deploy, check the other two ways people lose a group's live chat (#3684).** Open a public group's chat with its creator, a member and someone who is not in it. As the creator, edit the group to private and post: the member sees the message live, the third person does not. Then sign a throwaway account in on two devices, open a group chat on one and delete the account on the other: the first gets no more live messages. Last, without restarting the app, sign in as another account on the phone that deleted it: live messages arrive there.
- [ ] (2026-12-24, /work-plan) **Before approving the next Therr or Friends with Habits release, check on a phone or simulator that live messages survive signing back in (#3687)** (for `quality-peer-review` and `quality-peer-review-niche`: tests cover the socket, not the real screens). With a second account ready to write: sign in, log out from the header menu, and sign in again as the same person without restarting the app. A direct message from the second account shows up live. Repeat, declining the terms instead of logging out. After websocket-service deploys, the same works on an app version that is already installed.
- [ ] (2026-12-24, /work-plan) **Before approving the next Therr or Friends with Habits release, check on a phone or simulator that live messages and the online dot survive a dropped connection (#3690)** (for `quality-peer-review` and `quality-peer-review-niche`: tests cover the socket, not the real screens). Deploy websocket-service first. Use two connected accounts, A on the new build. Restart A's app while signed in, turn on airplane mode for a minute, then turn it off: B's Connections list shows A as online again, and a direct message from B shows up live. Then log A out from the header menu: B's green dot for A turns grey, and A is still in the list.
- [ ] (2026-12-24, /work-plan) **Before approving the next Therr or Friends with Habits release, check on a phone or simulator that an open group chat survives a dropped connection (#3692)** (for `quality-peer-review` and `quality-peer-review-niche`: tests cover the socket and the screen's code, not the real screens). Deploy websocket-service first, or each reconnect shows a "joined the room" message to others in the chat. Use two members of one group, A on the new build with the chat open. Turn on airplane mode on A for a minute, send a message as B, then turn it off: B's message appears on A, B's next message arrives live, and neither chat shows a new "joined the room". Repeat with the chat open on therr.com once client-web deploys.
- [ ] (2026-12-24, /work-plan) **Before approving the next Therr or Friends with Habits release, check on a phone or simulator that the first chat message after an expired login arrives (#3698)** (for `quality-peer-review` and `quality-peer-review-niche`: tests cover the socket and the token refresh, not the real screens). Against a local stack, shorten the login token in `createUserToken` (`users-service/src/utilities/userHelpers.ts`) to 4 minutes and don't commit that (the app refreshes 2 minutes early, so a shorter one is always treated as expired). Sign in, open a group chat, wait 5 minutes without touching the app, then send two messages: both arrive at the other member once, and show in the sender's chat. Repeat with a direct message, and once with the app in the background for the 5 minutes.
- [ ] (2026-12-24, /work-plan) **After client-web deploys, check on therr.com that live messages survive an expired login (#3695, #3696)** (for `quality-peer-review`: tests and a real socket server cover the code, not a browser against production). Use two members of one group, both signed in without "remember me". Leave A's group chat open for more than a day, then send two messages as A: both arrive at B once (#3698), and B's next message shows up on A without a reload. Then log out as A and open a public group: the events show and the page does not go to `/login`.
- [ ] (2026-12-24, /work-plan) **Before approving the next Therr or Friends with Habits release, check on a phone or simulator that logging out during a token refresh leaves the person signed out (#3701)** (for `quality-peer-review` and `quality-peer-review-niche`: tests cover the refresh with a stand-in for the Keychain, not the real one). Against a local stack, shorten the login token in `createUserToken` (`users-service/src/utilities/userHelpers.ts`) to 1 minute and add a 5-second delay to the token refresh handler; don't commit either. Sign in, wait 2 minutes, open a screen that loads data and log out within the 5 seconds. Restart the app: it opens signed out. Then sign in as another account: it stays signed in and shows that account's data.
- [ ] (2026-12-24, /work-plan) **After websocket-service deploys, check that chat messages sent together keep their order (#3700).** In a group chat, turn on airplane mode, send three messages, then turn it off: both members see them in the order they were written, also after reopening the chat. In Honeycomb (`websocket-service`), "A chat message took too long; going on with the next one" should be rare. Many of them mean messages-service is slow to save.
- [ ] (2026-12-26, /work-plan) **After websocket-service deploys, check logging out with two devices (#3812).** Sign in to one account on a phone and then in a web browser, with a connected second account ready to write. Log out on the phone: the second account still sees the first as online, and a direct message from it shows up live in the browser. Then log out in the browser: the green dot turns grey.
- [ ] (2026-12-27, /work-plan) **After websocket-service deploys, check the same with a second device that has been connected a while (#3824).** Sign in on a phone, then in a web browser, and leave both open for 35 minutes without reloading. Log out on the phone: a connected second account still sees the first as online, and a direct message from it shows up live in the browser. Repeat, logging out in the browser instead: messages then arrive live on the phone, and the dot stays green. Then close the browser without logging out, with the phone open: the dot also stays green.
- [ ] (2026-12-28, /quality-peer-review) **After websocket-service deploys, check that closing the phone app with a browser tab open still sends a push for a new message.** Sign in to one account in a web browser and then on a phone, with push allowed. A connected second account opens its chat with the first. Close the phone app and leave the browser tab open, then write as the second account: the message shows up in the browser, the phone gets the push, and the message is unread. The handover from #3824 stored it as read and sent no push.
- [ ] (2026-12-30, /work-plan) **Before approving the next Therr or Friends with Habits release, switch leaderboard tabs on a phone or simulator (#3947)** (for `quality-peer-review` and `quality-peer-review-niche`: tests cover which rows show, not how it looks). On a slow connection, tap each tab: a loader shows in the list, never the previous tab's people, and the pull-to-refresh indicator stays away. Pull down: the indicator shows and the rows stay. In airplane mode, tap another tab: the board you had comes back with an error message. In Friends with Habits, also open the board from the "you moved up" message: your row still climbs.
- [ ] (2026-12-30, /work-plan) **Before approving the next Friends with Habits release, change months and weeks on a phone or simulator (#3947)** (for `quality-peer-review-niche`: tests cover what loads and when, not how it looks). On a slow connection, in light and dark: (1) habit detail, tap a month arrow, then tap it twice quickly: the days are dimmed under a small spinner, the rest of the page stays as it was, and the last month tapped ends up with its check-ins; (2) overall streak, tap a month arrow: the same on that calendar; (3) weekly recap, scroll down and tap "Earlier week": the spinner is visible just above the buttons. The indicator at the top shows for a pull or the menu's refresh button only. In airplane mode, each keeps the month or week it had and says it couldn't load.
- [ ] (2026-12-30, /work-plan) **Before approving the next Friends with Habits release, open a habit offline on a phone or simulator (#3951)** (for `quality-peer-review-niche`: tests cover when the message shows, not how it looks). In light and dark: load the dashboard, turn on airplane mode, then open a habit. The calendar card says "We couldn't load this month." with a "Try again" button instead of a month of empty days, and no error toast sits on top. The month arrows still work. Turn airplane mode off and tap "Try again": the spinner shows on the calendar, then the check-ins, and the streak appears too. Then, with that habit open, open another habit from a push: its own check-ins and streak show, never the first habit's.
- [x] (2026-12-30, /work-plan) **Before users-service deploys, check that the super admin account exists in production (#3941).** _(Confirmed 2027-01-02 in production: the row exists.)_ `SELECT 1 FROM main.users WHERE id = '568bf5d2-8595-4fd6-95da-32cc318618d3';` should return one row. It owns the spaces nobody has claimed and those of deleted accounts, so it pays their rewards. Without the row those rewards came from nothing until now; after the deploy a check-in there pays nothing, and a post offers to go on without the reward. Afterwards, any `Coin transfer refused: the sender or the recipient has no account` in Honeycomb names the missing account, and for posts the space too.
<!-- skill-followups:end -->

---

# TODO Backlog by Business Value

## Tier 1 — Revenue-Blocking & Trust-Critical

These TODOs directly block the **B2B-first** revenue funnel
(`docs/GROWTH_STRATEGY.md`) or expose user data / spoofable mechanics. Fix
before any consumer growth investment.

### 1.1 SEO completeness (B2B funnel — Step 2 of 8)

The space landing page **is** the B2B sales pitch. Missing OG/meta on
sibling content types (moments, user profiles) leaks indexing weight and
breaks share previews from claim-emails.

_All open Tier 1.1 items closed (2026-05-11)._

### 1.2 Spoofable mutation endpoints

These endpoints let a client mutate engagement metrics on demand, corrupting
analytics that the B2B dashboard charges for.

Corrected 2026-07-30 (/work-plan): this section previously described the
reaction endpoints as reachable by an **unauthenticated** client. They are not.
`therr-api-gateway/src/index.ts` applies `authenticate.unless({ path: [...] })`
and no reaction route appears in that exclusion list. The real exposure was
narrower — any *authenticated* user could set unbounded values on the numeric
reaction fields. Recording this so the claim is not re-derived from the old
wording.

Closed 2026-07-30 (/work-plan): client-supplied reaction metrics are now bounded.
`userViewCount` and `userBookmarkPriority` (0–100) and `rating` (1–5) are
rejected with a 400 outside those ranges — at the gateway for the single-reaction
routes, and in `reactions-service/src/utilities/validateReactionMetrics.ts` for
the internal `/create-update/multiple` routes, which are not registered in the
gateway's reactions router and so never saw gateway validation. Bounds are shared
via `therr-js-utilities/constants` → `Reactions` so the two cannot drift.
`rating` mattered most: `SpaceReactionsStore` averages it into the rating shown
on public space pages, so one out-of-range write permanently skewed it.

Closed 2026-08-12 (/work-plan): reaction write columns are now allow-listed. The four
handlers spread `...req.body` straight into the store, and the store passes its params
object to `knex.insert()`/`knex.update()` unfiltered — the `ICreate*Params` interfaces
are compile-time only and the handlers are untyped `(req, res)`. express-validator at
the gateway validates the fields it lists but does not strip the ones it does not, so
every column on every reaction table was writable by any authenticated user. All 13
spread sites now go through `reactions-service/src/utilities/pickReactionWriteFields.ts`.

The column that mattered most was `main."thoughtReactions"."relevanceScore"` — the feed
ordering key (`ORDER BY "relevanceScore" DESC NULLS LAST`). A client could pin any
activated thought to the top of its own stream and stamp an `algorithmKey` naming a
profile that never scored the row, which is the one invariant that column exists to make
observable. Also closed: client-writable `contentLatitude`/`contentLongitude`/
`contentLocation`/`contentAuthorId` on moment/space/event reactions, the space visit
columns (`visitCount`, `visitedAt`, `lastVisitedAt`) that are derived server-side from
`recordVisit`, and `updateCount`/`createdAt`/`updatedAt`/`isArchived`. The
`/create-update/multiple-users` event route matters separately: it writes rows for every
member of an event's group, so the unfiltered spread let its caller set any column on
*other users'* reactions.

Unlisted fields are dropped silently rather than rejected with a 400. `attendingCount`
is why: mobile's ViewEvent RSVP modal sends it on `POST /event-reactions/:eventId`, the
gateway validator does not declare it, and it only ever reached the table through the
spread — so a 400 would have broken RSVP for installs that cannot be force-updated. It
is on the event allow-list. The real client field set is wider than any validator
declares, which is the general reason to drop rather than reject here.

Still open in this area:

- Reaction handlers force `userHasActivated: true` regardless of the request
  body, so an authenticated user can still mark any addressable content as
  activated. Closing this needs proximity/view verification, not a bounds check
- `therr-api-gateway/src/services/maps/router.ts:144` — Backend logic to
  prevent location spoofing (rapid-change detection)

### 1.3 User deletion completeness (GDPR / app-store compliance) (#3603) (#3625)

The user-deletion path drops the row in users-service but left orphans in
notifications, messages, forums, websocket sessions, and cloud media. This
is a privacy-policy violation and an Apple/Google review risk.

Closed 2026-08-11 (/work-plan): the `requestToDeleteUserData` fan-out now reaches
messages-service and websocket-service alongside maps and reactions, and
users-service deletes its own `main.notifications` and `main.notificationQueue`
rows. Direct messages and the user's own forum messages are deleted; forums they
created are reassigned to `SUPER_ADMIN_ID` so other members' conversations survive
(the same trade-off maps-service already makes for spaces). All of these deletes
are deliberately **unscoped by brand** — the identity row is gone, so there is no
brand under which the rows should survive. The fan-out moved from `Promise.all` +
`console.log` to `Promise.allSettled` with a per-service error span carrying the
deleted user id, since one unreachable service must not cancel erasure at the rest
and the row cannot be re-derived afterwards.

Closed 2026-12-22 (#3603): `deleteUserMedia` in users-service now deletes everything under
`<userId>/` in both buckets once the fan-out has finished. Files that a surviving space or
group still uses are kept (user decision), wherever that space came from: 165 photos on
production spaces sit under someone other than the owner. It asks maps-service and
messages-service (`POST /media/referenced-paths`) and deletes nothing if either cannot
answer. Events are now deleted with the account, like moments; before, they stayed behind
under the deleted id. Checked against production on 2026-12-22: every path on a moment,
event, space, profile, proof or thought starts with a user id.

Closed 2026-12-23 (#3625): the person's thoughts are erased with the account
(`ThoughtsStore.eraseByUserId`). A thought somebody else replied to is emptied and shown as
"Deleted account", so the replies survive (user decision); the rest are deleted. If that fails,
their media is kept. Accounts deleted earlier need `scripts/erase-orphaned-thoughts`.

Closed 2026-12-25 (#3728): deleting an account no longer deletes what others did on habits,
pacts and challenges the person started. They are handed to someone still in them, in the same
transaction (`UsersStore.deleteAccount`). A new `habits.*` table that names its creator with
`ON DELETE CASCADE` and holds other people's rows needs a statement in `handOverSharedHabitsSql.ts`.
Data lost before this can't be recovered from the app database.

**Not effective until the buckets allow it.** See § Account deletion removes uploaded
photos under Manual Operational Follow-ups.

### 1.4 Auth / billing-email integrity

Closed 2026-08-12 (/work-plan), four items:

- **Duplicate billing-email claim.** `billingEmail` was accepted verbatim from the
  login body — a field no client sends, so it was pure attacker surface. It now
  writes only when the address is the caller's own or is held by no other account
  (checked against both `email` and `billingEmail`, fail-closed on lookup error).
  The exposure was worse than the original wording: `payments.ts` attributes an
  incoming Stripe checkout to an account via `getUserByEmail(billingEmail)` and
  falls back to `user.billingEmail` for receipts, so claiming another user's
  address redirected their subscription, not just a refund dispute.
- **Phone change no longer keeps its old verification.** A profile save could move
  `phoneNumber` to any value while the account kept the `MOBILE_VERIFIED` level the
  *old* number earned. `computeAccessLevelsAfterProfileUpdate` now revokes it when
  the number actually changes (dialect-insensitive, so a reformatted-but-identical
  number is not treated as a change). The save still succeeds; only the trust is
  withdrawn, and the user re-earns it through the normal SMS flow.
- **RSERV-24 was already fixed** — `createUserConnection` has carried a
  `requestingUserId !== userId` guard for some time; only the TODO comment was
  stale. Replaced with a note explaining why the body field still exists (the
  deployed app sends it and cannot be force-updated).
- **"Investigate security issue / Lockdown updateUser"** resolved: the flagged code
  was `updateUserCoins`, which built the same broad `updateArgs` as `updateUser` —
  `phoneNumber`, `userName`, `media`, `deviceMobileFirebaseToken`, `accessLevels` —
  with none of `updateUser`'s guards (no accounts-per-phone cap, no media-safety
  check, no username-uniqueness handling). Severity is bounded by the route not
  being registered in the api-gateway: `PUT /users/:id/coins` is internal-only and
  its sole caller is reactions-service's `sendUserCoinUpdateRequest`, which sends
  `settingsTherrCoinTotal` and nothing else. The handler is now scoped to that one
  field, so there is no broad path left to lock down. Its dead password branch went
  too — `updateUserPassword` is the real, gateway-registered path.

Still open:

- `therr-services/users-service/src/handlers/auth.ts:69` — Mitigate user with
  multiple accounts attached to same phone number. The *write* half is enforced
  (accounts-per-phone cap in `createUser` and `updateUser`); what remains is login
  resolution — password login still resolves to whichever row the OR-lookup returns
  first, as the NOTE above `userNameOrEmailOrPhone` in `login` records. The
  passwordless flow already lets the user pick

### 1.5 Payment / subscription closure

Closed 2026-08-12 (/work-plan), all three items. A completed Stripe checkout now
upgrades the account on the redirect rather than only via the subscription webhook.
`register` and `login` both received `paymentSessionId` already — the dashboard's
`PaymentComplete.tsx` redirects to `/register?paymentSessionId=` and
`/login?paymentSessionId=`, and the gateway validates the field — but `createUser`
had an empty `else if (paymentSessionId)` branch and `login` had the read commented
out entirely. Both now resolve the session through a shared helper,
`users-service/src/handlers/helpers/checkoutSessionAccessLevels.ts`.

The `payments.ts` item was a live bug, not a hardening task: `activateUserSubscription`
gated on `payment_status === 'paid' && status === 'complete'`, but a Checkout Session
that only starts a **free trial** completes with `payment_status: 'no_payment_required'`.
That session granted nothing, so a trial signup was upgraded only when the
`customer.subscription.*` webhook arrived — making the upgrade silently dependent on
`STRIPE_WEBHOOK_SIGNING_SECRET` being configured (still an unchecked standing item
above). The helper now grants on subscription status `trialing` or `active`, the same
two `handleSubscriptionCreateUpdate` branches on, so the session and webhook paths agree.

A session id is a bearer token for a *purchase*, not for an account, and nothing in the
session ties it to the caller presenting it. All three paths therefore require the
session's billing email to match the account claiming it (normalized, the same key the
webhook grants on) and fail closed — otherwise any registration or login quoting a
leaked session id would inherit that subscription's plan. Grants fail **open** in the
other direction: a Stripe outage or a mismatch returns no levels rather than throwing,
so registration and sign-in are never blocked by the upgrade path.

Also fixed while refactoring: `activateUserSubscription`'s no-`userId` branch looked the
account up with `Store.users.getUserByEmail`, which selects only `id`/`email`/
`isUnclaimed`. The subsequent `updateUser` unions the grant with `existingUser.accessLevels`
— `undefined` on that path — so an email-matched activation **replaced** the account's
access levels with just the subscription level, stripping `EMAIL_VERIFIED` and locking the
user out of login (which rejects accounts without it). That path now selects
`accessLevels` explicitly via `getUsers`.

Still open — the analytics half of this same gap, tracked in
`therr-workspace/docs/MARKETING_ATTRIBUTION_PLAN.md` Phase 2: checkout is a Stripe
**Payment Link** opened with `target="_blank"` (`therr-client-web-dashboard`:
`PricingCards.tsx:97,134,172`, `Sidebar.tsx:280,283`, and the four `*Menu.tsx`
components), so the GA4 session ends at the click and **no `purchase` event exists in
any property**. Moving to a Checkout Session with a `success_url` back into the
dashboard closes both problems at once — the redirect is what lets the account get
upgraded *and* what keeps the session alive for attribution. The upgrade half is now
done (above), so what remains here is purely the attribution half.

Re-verify that premise before acting on it (noted 2026-08-12, /work-plan): a return
path into the dashboard **does** already exist — `therr-client-web-dashboard/src/routes/
PaymentComplete.tsx` reads a session id and forwards it to `/register` and `/login` —
which is what made the upgrade half fixable without touching checkout at all. Whether
the `target="_blank"` Payment Link is still how every plan is purchased, and whether
GA4 genuinely sees no `purchase` event, should be checked against the current dashboard
rather than inherited from this entry.

### 1.6 Unscoped user / connection endpoints (cross-brand leakage)

`searchUsers` and `findPeopleYouMayKnow` were brand-scoped during the Phase 5
brand-isolation work, but their siblings on the same identity-shared
`main.users` / `main.userConnections` tables were not. Because `main.users` has
no brand column (membership lives in the `brandVariations` JSONB array), an
endpoint that omits `brandContainment` silently returns **every** brand's
accounts — a Habits or Teem user sees Therr profiles, which undermines the
premise of the niche apps. These fail open and produce no error, so they will
not surface until a user reports it.

Audited 2026-07-20 (handler-level, users-service). Each needs a judgment call
on whether brand scoping is correct — direct-link profile views may legitimately
be brand-agnostic, but discovery and contact-matching paths are not.

Closed 2026-08-14 (/work-plan) — both remaining entries were resolved as *decisions*,
not as missing scoping, and each is now recorded in a comment on the handler so the
question is not re-derived:

- `getUserConnection` stays brand-agnostic. It reads one connection by its
  `(requestingUserId, acceptingUserId)` pair — a targeted lookup, not discovery — and
  the IDOR guard added 2026-08-12 already restricts it to pairs the caller belongs to.
  `main.userConnections` records no brand, and a connection is a fact about two
  identities, so scoping it would 404 a connection that demonstrably exists for a user
  who is in both apps
- `updateLastKnownLocation` stays brand-agnostic, and scoping it would be a live bug:
  it already 403s unless the route param is the caller's own id, so it writes exactly
  one identity row. A `brandContainment` predicate would match zero rows for a user
  whose `brandVariations` array had not yet picked up the brand they are signed in
  under, and the handler reports success without reading `rowCount` — so their location
  would silently stop being recorded

Re-audited 2026-07-20 (/work-plan) — three entries in the original audit were
misdiagnosed and are **not** bugs. Recording the findings so they are not
re-flagged:

- `getUserByPhoneNumber` (users.ts:393) is **not** the contact-matching path. Its
  only caller is the api-gateway phone-verification route
  (`therr-api-gateway/src/services/phone/router.ts:60`), which uses it to enforce
  "one personal + one creator + one business account per phone number". Brand
  scoping it would *break* that anti-abuse rule by letting the same phone register
  again under each brand. Phone-book contact matching is `findUsersByContactInfo`,
  which is already brand-scoped
- `getUser` (users.ts:369) and `getUserByUserName` (users.ts:456) are deliberately
  brand-agnostic: both back direct-link and SEO-indexed profile views, so scoping
  them would 404 valid cross-brand profile links. Decision is now recorded in a
  comment on each handler
- `clearUserDeviceToken` (users.ts:1321) is correct as written — **confirmed
  2026-08-14 (/work-plan)**, this note is now closed. `UserDeviceTokensStore.deleteByToken`
  deletes on the token string alone, and the store already carries a comment stating the
  reasoning: a token value is globally unique to a device install regardless of brand, so
  the input identifies the row(s) without a brand predicate. The migration
  (`20260425000003_main.userDeviceTokens`) indexes `token` for exactly this
  invalid-token cleanup path

Closed 2026-07-20 (/work-plan): `searchUserPairings` is now brand-scoped via a new
`brandVariation` arg on `UsersStore.searchUserSocials` (regression tests added).
`getInviteByToken` now resolves cross-brand *by design* and returns the invite's
origin `brandVariation` (new `20260720000001_main.invites.brandVariation` migration)
so the landing page can route the invitee to the right app.

Closed 2026-08-14 (/work-plan): the frontend half of the invite change shipped.
`therr-client-web/src/routes/InviteLinkLanding.tsx` now reads `brandVariation` off
`GET /users/invites/:token` and resolves install links through a new
`src/utilities/brandAppStores.ts`, so a Habits invite offers the
`com.therr.habits` listing instead of the Therr one. HABITS deliberately gets no App
Store badge — no HABITS iOS target exists, so that badge would install the Therr app,
which cannot see the invite. Unknown, missing and shelved brands fall back to Therr.
The username-based `/invite/:username` landing is unchanged: it has no token, so no
`brandVariation` is available to it.

Related routing hygiene, found while fixing the `POST /users/search` 400 on
2026-07-20 (gateway `/users/:id` was registered before the literal routes and
shadowed `/users/search`, `/users/search-pairings`, `/users/forgot-password`,
and `/users/notifications`): the other gateway routers have not been audited
for the same param-before-literal ordering bug. A shadowed route fails with a
validation 400 that looks like a client payload bug, so these are expensive to
diagnose.

Closed 2026-08-14 (/work-plan): all 8 gateway routers are audited, and the audit is now
enforced rather than one-time. `therr-api-gateway/src/utilities/routeOrdering.ts` walks
the live Express stack (not the source) and `assertNoShadowedRoutes` runs at boot in
`src/index.ts`, with the same check over the real router in
`tests/unit/utilities/routeOrdering.test.ts` so CI fails first.

The sweep found **8 shadowed routes**. One of them was a live user-facing outage; the
other seven were latent. The distinction is worth keeping, because it is not obvious:
`handleServiceRequest` proxies to `` `${basePath}${req.url}` ``, forwarding the original
URL verbatim. A shadowed route therefore still reaches the *correct* downstream path — it
just runs the **wrong middleware chain** on the way. It only breaks when the shadowing
route's middleware rejects the request.

**Live bug, now fixed: `PUT /users-service/users/change-password` returned 400 for every
caller.** It matched `PUT /users/:id`, whose `updateUserValidation` leads with
`param('id').exists().isUUID(4)`; `change-password` is not a UUID, so `validate`
short-circuited with a 400 before the proxy ran. Both web and dashboard reach this route
through `therr-react`'s `UsersService` (`src/services/UsersService.ts:155`), so
password change from the web was failing with what looked like a client payload error.
This is the same failure mode as the 2026-07-20 `/users/search` incident.

Latent (each proxied correctly, but under another route's middleware):

- `GET /users-service/users/notifications`, `GET /users-service/users/organizations` —
  behind `GET /users/:id`, so they ran its `authenticateOptional` rather than their own
  chain. Note the *`POST`* siblings were fixed on 2026-07-20 by moving the param route to
  the bottom of the file with a comment — but only for `POST`. `GET` and `PUT` kept theirs
  mid-file and have now joined it there
- all four `GET /users-service/social-sync/oauth2-{facebook,dashboard-facebook,instagram,tiktok}`
  callbacks — behind `GET /social-sync/:userId`
- `GET /messages-service/forums/categories` — behind `GET /forums/:forumId`

---

## Tier 2 — Consumer Growth Engine (Habits, Push, Engagement)

The viral loop in Friends With Habits (`docs/niche-sub-apps/HABITS_PROJECT_BRIEF.md`)
and the engagement roadmap (`docs/PUSH_NOTIFICATIONS_ENGAGEMENT_ROADMAP.md`)
depend on these working correctly.

> **Start at § 2.6.** It is the highest-impact cluster in this tier — five
> independent changes that align the Friends with Habits loop with the
> gamification evidence — and it acts on the retention loop that §§ 2.1–2.5
> all feed into. **§ 2.7** (join-by-link challenges) is the next growth item after
> it, gated on the conditions listed there. **§ 2.8 Phase A** (charity pledges, no money
> moves) is a small retention follow-up to measured habits and may go ahead of § 2.7.

### 2.1 Push notification engagement

- `therr-services/push-notifications-service/src/handlers/helpers/areaLocationHelpers.ts:222`
  — RDATA-3: Smart rules around when to send push notifications
- `therr-services/push-notifications-service/src/api/firebaseAdmin.ts:676` —
  RDATA-3: ML to predict whether to send a push
- `therr-services/push-notifications-service/src/api/firebaseAdmin.ts:283` —
  iOS Notification Service Extension so iOS can fetch message content before
  showing
- `therr-services/push-notifications-service/src/handlers/notifications.ts:47, 112`
  — Endpoint should accept a type parameter

#### 2.1.1 Reminders timed from the user's usual check-in time (#3155)

Design: `docs/niche-sub-apps/habits/HABITS_LEARNED_REMINDER_TIME_DESIGN.md`. Lands on `general`.
Almost everyone gets the default 08:00 / 19:30 check-in nudge, which arrives after early users
have checked in and well before night owls do. Learn each user's typical first and last check-in
time and place the nudges relative to them. Precedence: explicit setting > learned > default.
Decided: every user keeps a morning nudge (D1), and check-in history never moves quiet hours (D2).

- [x] Phase 1a — `utilities/checkinTimeProfile.ts` + tests, learned fields in
      `localReminderSchedule.ts`, wiring into both the daily digest and the hourly morning pass behind
      `HABIT_LEARNED_REMINDER_TIME_ENABLED`, counters. Shipped dark 2026-12-16; flag flip and read-out
      in § Learned reminder times.
- [x] Phase 1b — hourly morning pass. Built in-process instead of as a scheduler slot, so no
      cross-repo change: `handlers/helpers/hourlyMorningPass.ts`, an hourly tick in users-service under
      `pg_try_advisory_lock`, behind `HABIT_HOURLY_MORNING_PASS_ENABLED`. It decides the check-in nudge
      for users whose local time is 04:00–04:59 and keys it by their local date; the daily run keys
      the same way with the flag on, so the two never both queue. Learned times (1a) will flow through
      it unchanged, since both call `resolveReminderSchedule`. Follow-ups: § Hourly morning pass.
- [ ] Phase 2 — weekday/weekend profiles; decide per other digest whether to use the learned time.
- [ ] Phase 3 — show "Automatic — around HH:MM" in Settings → Notifications (mobile, all three locales).

### 2.2 Pact / habit infrastructure (HABITS-specific)

These TODOs live in shared backend and `therr-react`, so they ship from
`general` even though the consumer is the HABITS app. None today block the
MVP, but several block the **viral** loop in Phase 3.

- `therr-services/users-service/src/handlers/userConnections.ts:724` —
  RSERV-32: Return associated users (same as search userConnections does)
- `therr-services/users-service/src/handlers/users.ts:454` — Implement
  prediction algorithm for relevant user discovery (powers "people you may
  know" → invite chains)
- `therr-services/users-service/src/handlers/socialSync.ts:95, 115, 124, 134`
  — "Clout Score" calculation (gates premium tier, see HABITS brief)
- `therr-public-library/therr-react/src/redux/actions/Users.ts:347` —
  RMOBILE-26: SSO logout action (HABITS uses same auth — affects multi-app
  account switching)

#### Watch: phone verification drop-off (HABITS only — added 2026-09-09)

**Not actionable yet. Do not change onboarding on this evidence alone.**

With the synthetic device farm excluded (see § Analytics & traffic), the corrected
Friends with Habits funnel for 6 Aug – 8 Sep 2026 reads:

| Step | Users |
|---|---|
| `first_open` | 70 |
| `profile_create_start` | 50 |
| `profile_create_update_phone` | 20 |
| `phone_verify_success` | 15 |

That is a ~70% loss between starting a profile and finishing verification, on a step
that happens before the user has seen anything the app does. The hypothesis is that
verification could move behind the **first pact invite** — solo habits already ship
behind `ENABLE_HABITS_SOLO` and need no verified identity, whereas inviting someone
does.

Three reasons this is a watch item and not a task:

1. **The sample is small.** 50 profile starts in 34 days, against 49 Play
   store-listing acquisitions. One atypical week moves the rate several points.
2. **The pact and check-in events have only existed since 3 Sep** (`85ce2bb6`), so
   the steps *below* verification have days of history, not weeks. Optimising a step
   without seeing what it feeds is how you move a number and lose the funnel.
3. **`user_image_upload_error` sits in the same flow** — 9 of the 50 profile starters
   hit it. Some of the drop-off may be that bug rather than the verification step,
   and fixing a bug is cheaper than restructuring onboarding.

**This is HABITS-only.** It must not be generalised to the Therr app: Therr's
onboarding assumes a verified phone for connection discovery, its installed base is
~117 active devices against Habits' ~15, and no equivalent measurement has been done
on its stream. Any change lands on `niche/HABITS-general` for the mobile UI, with
`general` carrying only whatever server-side support it needs.

Revisit when there are **two clean months** of post-exclusion data, or after the first
paid campaign — whichever comes first.

### 2.3 Direct-message engagement loop

Whether a DM recipient is online is now decided by the server, not by the socket id in the
sender's payload (`getRecipientSockets` in `websocket-service/src/utilities/getRecipientSockets.ts`).

- `therr-services/websocket-service/src/handlers/messages.ts` (`sendDirectMessage`,
  `sendForumMessage`) — RSERV-36: Emit error message to user. The clients clear the input on send
  and have nothing to show a failure with, so this needs client work too
- `therr-services/websocket-service/src/handlers/rooms.ts` (`joinRoom`) — Same

### 2.4 Reactions / bookmarks (engagement signals)

- `therr-services/websocket-service/src/handlers/reactions.ts:13, 62` —
  Notify active users on bookmark of moment/space/thought (drives back-to-app
  loops)

### 2.5 HABITS payment workflow (Phase 4 monetization)

Backend shipped 2026-08-15. The plan changed on two axes and the doc
(`docs/niche-sub-apps/habits/HABITS_PAYMENT_WORKFLOW.md`) was rewritten to
match:

- **Google Play Billing, not Stripe web checkout.** The web-checkout plan
  avoided Play's 15% but added a policy question to a production submission
  that is already carrying a User Data rejection, and it only works if the app
  never advertises the purchase — untenable for a headline founder offer.
- **The free tier caps active habits, not pacts created.** Counting pacts
  punished the social behaviour the app exists to encourage.

What shipped: `habits.lifetime_purchases` with atomic founder-slot allocation,
`GET/POST /habits/lifetime[/verify]` with server-side Play verification and
acknowledgement, `AccessLevels.HABITS_LIFETIME`, and `assertHabitCapacity` as
the single enforcement point for the 5-habit cap (402 with paywall metadata).

Still open:

- Play Console setup — create the `habits_lifetime_founder` product (and the
  `habits_premium_monthly` subscription), the service account, and license testers. All are
  in § Manual Operational Follow-ups; none can be done from this repo.
- **Refund / revocation (#3274)** — producer built (daily reconcile + RTDN endpoint); the Pub/Sub topic and env vars remain, see Manual Follow-ups. Previously the single largest gap in this section,
  and it now covers the premium subscription as well as the founder unlock. One Pub/Sub
  consumer of Play's Real-Time Developer Notifications serves both; see the merged
  2026-08-15 / 2026-09-07 entry in § Manual Operational Follow-ups.
- iOS StoreKit verification — the `platform` column is ready, the code is not.

---

### 2.6 Gamification research alignment (Friends with Habits)

Source: [The Gamification of Habits: Why Duolingo Works and Most Habit Apps
Don't](https://www.therr.app/blog/2026/8_25_2026_gamification_of_habits.html)
(therr-landing, Aug 2026). Companion to
[`docs/HABIT_LIFECYCLE_MESSAGING.md`](HABIT_LIFECYCLE_MESSAGING.md), which
already applies the Lally automaticity research to *send cadence*. This section
applies the gamification evidence to the **loop itself** — what counts as a
check-in, who sees it, and what happens when it ends.

The article's six rules, audited against what is in the code today:

| # | Rule | Today |
|---|---|---|
| 1 | Set the bar at the floor | ✅ the check-in commits on the first tap; proof is added after |
| 2 | Track a streak, not a score | ⚠️ streaks are central, but a weekly XP board sits beside them |
| 3 | Build in the miss | ✅ streak freezes exist — but are invisible until spent |
| 4 | Visible to 2–5 specific people | ✅ pacts cap invitees at 5, and partner streaks now render on the card |
| 5 | Keep the metric inseparable from the behaviour | ⚠️ HABITS XP also accrues from invites |
| 6 | Renew on a fixed cycle | ⚠️ sweep, endpoint, card CTA and the `pactEnded` push with its renew action all ship on `general`; the mobile half is not built |

The subsections below are ordered by expected impact and are **independent**: each can
ship on its own without waiting on the others. They are the highest-priority cluster in
Tier 2 — ahead of §§ 2.1–2.5 — because they act on the retention loop every other Tier 2
item feeds.

Current state, so the closed ones can be skipped:

| § | State |
|---|---|
| 2.6.1 one-tap check-in | closed 2026-08-26 |
| 2.6.2 partner streaks | closed 2026-08-26 |
| 2.6.3 pact renewal | closed both halves; only a handset confirmation is left |
| 2.6.4 announce the streak freeze | closed 2026-08-26 |
| **2.6.5 keep the score tied to the behaviour** | **open — and it is a product decision, not a patch** |
| 2.6.6 proof media read path | shipped 2026-09-01 |
| **2.6.7 thoughts drop images (#2840)** | **code shipped; one decision open (orphaned uploads)** |
| 2.6.8 share a check-in (#2841) | closed 2026-09-23 — shipped on `general` |

---

#### 2.6.1 One-tap check-in — closed 2026-08-26

Closed (/work-plan). The primary button now commits the check-in immediately on
both entry points (`Habits/Dashboard.tsx`, `Habits/HabitDetail.tsx`); the proof
sheet is offered afterwards from the success toast, against the same
(habit, date) row. `habitCheckins.createOrUpdate`'s same-day branch is what makes
that safe — it updates notes and proofs without re-crediting the streak, awarding
XP twice, or re-firing partner pushes.

Watch `MetricNames.FUNNEL_HABIT_CHECKIN` and the share of users reaching a 7-day
streak; the change is worth nothing if those do not move.

#### 2.6.2 Render partner streaks — closed 2026-08-26

Closed (/work-plan). `attachPactMemberStats` gained `checkedInToday`, and
`PactMemberRow` / `PactCard` now draw each member's current streak alongside
today's state, so a member's absence is visible to the people it should be
visible to.

One rendering rule is load-bearing and easy to undo by accident: an `undefined`
`checkedInToday` means *the server did not say* (pending invites come back
without member rows), and must render as nothing rather than as an unchecked
box. Drawing it as "missed today" would tell a member their partner skipped a
day the app has no information about — see `getCheckedInToday`.

Still deliberately **not** a leaderboard: Friend Streak has no ranking, and
§ 2.6.5 is the open question about the board that does exist.

#### 2.6.3 Pact renewal — close the fixed-cycle loop (#3271)

**Rule 6.** The RCT meta-analysis behind the article (16 studies, 2,407
participants) found gamified interventions produce a **Hedges' g of 0.42** on
physical activity that decays to **g = 0.15 at 12–24 week follow-up**. The
effect is real and it fades, which is why the article's last rule is to renew
on a fixed cycle rather than run open-ended.

Closed 2026-08-26 (/work-plan), both halves plus the in-app surface:

- The daily digest now sweeps pacts past `endDate` through `PactsStore.expire()`,
  which had existed uncalled since the pact schema landed.
- `PUT /habits/pacts/:id/renew` clones a finished pact — same habit goal, same
  members who were actually *in* the last cycle, a fresh window — leaving
  `habits.streaks` untouched so the streak carries across the boundary. It is a
  new pact, not a mutation of the old one.
- The mobile "re-commit for another N days" CTA renders on the pact card and the
  pact detail screen, one tap, reusing the previous cycle's `durationDays`.

Two invariants worth not re-deriving:

- **The streak must carry.** A renewal that reset it to zero would convert the
  article's strongest mechanic into its worst failure mode, on a day the user did
  nothing wrong.
- **Renewability is not a status check.** The sweep runs nightly, so a pact past
  its `endDate` still reads `active` until it fires. `isPactRenewable`
  (users-service `utilities/pactHelpers.ts`, mirrored client-side in
  `TherrMobile/main/routes/Habits/pactState.ts`) therefore treats
  active-past-`endDate` as finished. Gating on status alone tells a user whose
  pact visibly ended that it is still running, and hides the CTA.

Closed 2026-09-01 (/work-plan), the `general` half. The premise recorded here was
wrong in a way worth keeping: this entry asked for a renew CTA on the
**`pactExpiring`** push, and that cannot work. `pactExpiring` fires 1–3 days
*before* `endDate`, and `isPactRenewable` (`utilities/pactHelpers.ts`) is false
for an active pact still inside its window — so the button would have produced a
rejected request, on the notification most likely to be tapped.

Renewal is legal at exactly one moment: the digest's expiry sweep, which until
now closed pacts **silently**. That moment is also the right one on the evidence
— the end of a cycle is a temporal landmark, and landmarks are when people
restart (Dai, Milkman & Riis 2014; see `docs/HABIT_LIFECYCLE_MESSAGING.md`
§ Why the app renews on a cycle). So the sweep gained a producer: a new
`pactEnded` type carrying a "Start New Cycle" action and the pact id it acts on.

`pactCompleted` deliberately does **not** serve here — its copy congratulates
both partners, and the sweep cannot tell a finisher from someone who dropped out
in week one. Its dedupe key is `pact-ended:<pactId>` with **no date**, the only
such key in the digest: a pact ends once, and `getExpiredPacts` keeps returning
it until `expire` lands, so a date would let a retry double-send.

**Follow-up shipped 2026-09-03: renewal is a continuation, not a second pact.**
As first built, a renewal was a new `habits.pacts` row with nothing recording
what it was a renewal *of* — so the list rendered the finished cycle beside the
new one and a re-commit read as the app having duplicated the pact. Worse, the
"one live cycle per habit" guard read `status = 'active'`, and a renewal with
partners is created `pending` until the first acceptance: it was invisible to the
guard, the ended pact kept its still-valid CTA, and each further tap created
another parallel pending cycle. One tap, one apparent duplicate, no error
anywhere.

`renewedFromPactId` / `renewalCycleNumber` (migration
`20260903000001_habits.pacts.renewedFromPactId.js`) record the edge; the reverse
edge `supersededByPactId` is derived in `PactsStore`, and `GET /habits/pacts`
leaves superseded cycles out unless asked for `includeSuperseded=true`. Renewal
itself is now idempotent — a pact that already has a live successor answers
**200** with that successor instead of creating another, so a double-tap, a
retry and a stale CTA all converge on the one real cycle. The guard reads
`getUnfinishedByUserAndHabitGoal`, which counts `pending` as in-flight;
`getActiveByUserAndHabitGoal` deliberately still does not, because it answers
"which pacts does this check-in credit" and an unanswered invite must never be
one of them.

**The mobile half shipped on `niche/HABITS-general`** — corrected 2026-09-05, this
entry previously said it was not built. The `PACT_ENDED` intent filter is in
`AndroidManifest.xml` (`7db85fb`) and `Layout.tsx` handles the `renew-pact` press
action: it reads `pactId` off the data payload, renews with no duration override so
the previous cycle's `durationDays` carries, and falls back to the dashboard's `all`
tab (not `habits` — that segment does not list finished pacts) when the id is absent.

One thing this section did not anticipate, found by
`.claude/skills/push-notification-guard/scripts/check-push-wiring.js` on 2026-09-05:
**`PACT_ENDED` was in no channel bucket.** `pactEnded` is data-only — that is what
lets the renew button exist at all — so Notifee picks its channel from the
`clickActionId` suffix, and a key in no bucket lands on `default` at DEFAULT
importance. The push carrying the primary re-commit CTA arrived with no heads-up
banner. It is now in `REMINDER_ACTION_KEYS` alongside `PACT_EXPIRING`, the same
lifecycle one step earlier. Nothing reported this: the notification arrived, the
button worked, and only its prominence was wrong.

Still open:

- Handset confirmation that the ended-pact push renews (see § Manual Operational
  Follow-ups). Nothing server-side reports link 5 of this chain.
- Optional follow-on: a long-form "your pact ended — here's what you built"
  re-commit email in `therr-messaging-automator`, which owns the SES templates
  and unsubscribe-token path (see `docs/HABIT_LIFECYCLE_MESSAGING.md` § Where
  each message lives). Push first; email has no rate-limiting layer of its own.

#### 2.6.4 Announce the streak freeze before it is spent — closed 2026-08-26

**Rule 3.** "Build in the miss" is explicitly a rule *agreed in advance* — the
first bad day has to happen inside the rules rather than ending them. Duolingo's
streak freeze cut churn ~21% for at-risk users.

The mechanic is fully built here and almost entirely unadvertised. Streaks start
with one freeze (`StreaksStore.ts:139`), earn another at every 7+ day milestone
up to `MAX_GRACE_PERIOD_DAYS`, and are spent automatically on the next check-in
after a gap. But the user was only ever told the count in passing —
`StreakWidget` and `HabitDetail` show "N grace days".

**The `general` half shipped 2026-08-26.** Both notification moments now exist:

- `PushNotifications.Types.streakFreezeUsed` fires from `habitCheckins.ts` the
  moment a freeze is spent, carrying `freezesRemaining` (the count left *after*
  the spend) and the streak it saved. Classified as a display type, not
  data-only — it has to land in the tray whether or not the app is running.
- `streakAtRisk` now selects `bodyWithFreeze` when the user still holds one
  (`api/streakCopy.ts`), so the warning names the net instead of overstating
  the threat. An absent or unparseable count falls back to the plain body —
  during a rollout the field rides on queue rows written by an older
  users-service, and promising a net that is not there is the worse failure.
- `POST /habits/checkins` returns `graceDaysConsumed` and `streakSavedByFreeze`
  on the 201, so the client can confirm in-app rather than leaving the user to
  infer from an unchanged streak number that something caught them. The
  same-day resubmit branch returns before this, so adding a proof after the
  fact never re-announces.

**The `niche/HABITS-general` half shipped 2026-08-26.** The rule is now stated
before it is needed and confirmed at the moment it is spent:

- The create-habit wizard's review step states the allowance on the last screen
  before the habit exists — the last moment it is still *in advance*.
- `StreakWidget` renders the rule alongside the count, and renders it when the
  allowance is exhausted too: the old condition hid the line at exactly the
  moment the user most needed to know the net was gone.
- Both check-in toasts (`Dashboard`, `HabitDetail`) take over their copy when
  `graceDaysConsumed > 0`. An older server omits the field and correctly reads
  as "no freeze spent" — announcing a save that did not happen is the worse
  failure, and `__tests__/utilities/streakFreezes.test.ts` pins that asymmetry.
- `utilities/streakFreezes.ts` mirrors the backend allowance (1 to start, +1
  per 7-day milestone, cap 3) because the rule must be stated before any
  `habits.streaks` row exists to read it from. **Change both together** — a
  backend move makes this copy lie rather than break.

Closed 2026-08-26. Remaining in § 2.6: **2.6.5** only.

#### 2.6.5 Keep the HABITS score tied to the behaviour

**Rules 2 and 5.** The article's failure case is the overjustification effect —
Deci, Koestner & Ryan across **128 experiments**, with completion-contingent
rewards undermining intrinsic motivation at around **d = −0.36**. The practical
test it offers: *if you can move the number without doing the thing, the number
is the wrong one.*

HABITS currently fails that test at the edges. `awardLeaderboardPoints` gives
10 XP per first check-in and a `milestone × 5` bonus — both properly tied to
behaviour — but achievement progress also pays `activityUnit` XP, and the HABITS
allow-list includes `socialite`, which is earned by **inviting people**
(`handlers/helpers/achievements.ts:81`). Those points then rank users against
each other on a weekly board (`TherrMobile/main/routes/Leaderboard`, gated on
`ENABLE_ACHIEVEMENTS`) — a competition the evidence in this article does not
support, fed partly by a currency you can farm without doing your habit.

The fix is a decision, not just a patch, and should be taken deliberately:
either scope the HABITS leaderboard to check-in-derived XP only, or replace it
outright with a shared-streak board scoped to a user's own pact members — which
is 2.6.2 grown up, and stays inside the article's "small audience, no ranking"
finding.

- Scope: `general` (XP sourcing / board query) + `niche/HABITS-general` (surface).
- Cheapest first step: audit which achievement classes pay XP under
  `BrandVariations.HABITS` and confirm the number cannot move without a
  check-in.

#### 2.6.6 Check-in proof media — read path (shipped 2026-09-01)

Proof images had been write-only since the check-in flow landed. The mobile
proof sheet uploaded to the private GCS bucket, `habitCheckins.createCheckin`
wrote `habits.proofs` rows and set `hasProof`, and then nothing ever read them
back: `ProofsStore.getByCheckinId` existed uncalled, no route exposed it, and
the only trace reaching a client was the `hasProof` boolean — which no surface
rendered either. Users were being asked for a photo that was then unreachable.

Shipped: `GET /habits/checkins/:id/proofs` (owner-only, mirroring `getCheckin`),
`HabitCheckinsService.getProofs` / `Habits.getCheckinProofs`, and a tappable
calendar day on `HabitDetail` that opens a sheet with that day's note, ratings
and proof images.

Two decisions worth not re-deriving:

- **Proofs are not attached to `GET /range`.** The month grid renders its badge
  from `hasProof`, which the check-in row already carries, so the calendar stays
  at one query per month and paths are fetched only for a day the user opens.
- **The response emits the bucket-selecting `type`, not `mediaType`.**
  `habits.proofs.mediaType` is `'image' | 'video'`; maps-service `getBucket`
  keys on `Content.mediaTypes.*` and falls through to the **public** bucket for
  anything it does not recognize. A client passing `'image'` where `type`
  belongs gets a broken image and no error anywhere. See
  `utilities/checkinProofs.ts`.

Closed 2026-09-05 (/work-plan), both items.

**`POST /maps-service/media/signed-urls` now authorizes.** It resolved any path any
caller named, and private media resolves to a *deterministic* `IMAGE_KIT_URL_PRIVATE`
URL rather than a signed one — so handing back a URL for a path was equivalent to handing
back the image, permanently. Three tiers now, in cost order: public-bucket media resolves
unconditionally (withholding it protects nothing); private media under the caller's own
`<userId>/` prefix resolves with no database round trip; anything else must be referenced
by a moment, space or event (`ContentMediaStore.getReferencedPaths`).

That third tier is what keeps the fix non-breaking, and it is not obvious: the nearby feed
and map legitimately hand a client *other users'* `USER_IMAGE_PRIVATE` paths — they arrive
inside the area rows, and `NearbyWrapper` collects them into `missingMedias` — so an
owner-only rule would have blanked those images. It is also what closes the habits case:
`habits.proofs` paths live in users-service and are referenced by none of those three
tables, so a proof path is now resolvable only by its owner.

Two things worth not re-deriving:

- **Unresolvable paths are omitted from the response, not rejected.** Clients batch a
  screenful into one call and already handle a path coming back absent; a 403 for the
  batch would blank every image in it, including the ones the caller is entitled to. Same
  choice the reactions write allow-list makes.
- **The residual gap is deliberate.** "Referenced by content" is weaker than a real
  visibility check — a caller who knows a path *and* it belongs to a real moment still
  resolves it. Closing that needs per-content visibility (proximity, connections), which
  is a much larger change; this refuses the case that had no referent at all.
- `20260905000000_main.medias_gin_indexes` adds `jsonb_path_ops` GIN indexes on the three
  `medias` columns. Without them the containment probe is a sequential scan on every
  nearby-feed render carrying another user's private image.

**Proof images are now moderated.** `utilities/moderateProofs` runs the same content check
the moments upload path runs (`checkMediaSafety`) and writes `isSafeForWork` /
`verificationStatus` / `moderationFlags` via `ProofsStore.setModerationResult`.

Deliberately **not awaited** by the check-in handler and unable to fail it: the check-in
commits on the first tap (§ 2.6.1), and proofs are owner-only (`canReadProofs`), so an
unmoderated proof is visible to exactly one person — the uploader. The result matters at
the moment a proof is *shared*, which is why this is a prerequisite for 2.6.8 rather than
a gate on check-in.

One asymmetry is load-bearing: `checkIsMediaSafeForWork` fails **closed**, returning false
when signing or Sightengine throws. That is right for a share gate and wrong for a
permanent record, so `moderateProofs` reads `checkMediaSafety` instead, and a proof that could
not be checked stays `pending` — still unverified, still not shareable — rather than `flagged`,
which would accuse a user of posting something unsafe because a vendor had an outage. (Until
2026-12-24 the code did record `flagged`.) Nothing checks a `pending` proof again. Anything that exposes a proof beyond its owner must
therefore read `verificationStatus === 'auto_verified'`, never `isSafeForWork` alone: rows
sit briefly at their insert defaults (`pending` / `isSafeForWork: true`).

#### 2.6.7 Thoughts silently drop uploaded images (#2840)

Not a missing feature — a broken one, and the client half is already built.

`main.thoughts` has had a `mediaIds text` column since the original 2022
migration. `TherrMobile/main/routes/EditThought` has a full image picker,
uploads the file to GCS via `signAndUploadImage`, and posts
`createArgs.media = [{ type, path }]`. But `ThoughtsStore.create` builds an
explicit `sanitizedParams` allow-list that includes neither `media` nor
`mediaIds`, so the field is dropped on the floor: the object is orphaned in the
bucket, the column stays `''`, and the read path returns a hard-coded
`media: {}`. No client renders thought media at all.

The Journal's own comment on `handleCreateGoal` documents the behaviour we do
not have — "it gets the thought form's public/private toggle, category, hashtags
and image". Every goal posted with a photo since that shipped has lost the photo.

Closed 2026-09-05 (/work-plan), the code half.

`20260905000001_main.thoughts.medias` adds `medias jsonb` (`[{path, type, altText}]`),
matching the moments/spaces/events convention rather than reviving the comma-separated
`mediaIds`. `mediaIds` is deliberately **left in place**: therr-ai-automator writes
`main.thoughts` directly, so dropping a column in the same change that adds one risks
breaking a Cloud Function at its next firing rather than at deploy. Removing it is a later
contract migration.

`ThoughtsStore.create` now persists it, and `withMedia` hydrates `media` on every read
path — `getById`, `find` (including their reply rows and their empty branches) and
`getForJournal`. The old `media: {}` placeholder is gone: it was an *object* on a key
clients map over, so it would have thrown rather than rendered empty.

Two decisions worth not re-deriving:

- **`create` accepts `media` as well as `medias`.** The deployed mobile composer sends only
  `media` (`EditThought.signAndUploadImage`) and cannot be force-updated — the same reason
  `EditMoment` still carries its `createArgs.medias = createArgs.media` line, which
  `EditThought` was simply missing. Honoring both is what makes already-installed apps stop
  losing photos on the day this deploys rather than on the day the next release lands.
- **Only `path`, `type` and `altText` are carried through.** `type` selects the bucket, and
  maps-service `getBucket` falls through to the **public** bucket for a value it does not
  recognize — an unfiltered spread is how a private image ends up resolved publicly.

Rendering is in place on `ThoughtDisplay` (mobile) and `ViewThought` / `ThoughtCard` (web,
via `hooks/useThoughtMediaUri`). A photo on a private thought is fetched through
`POST /maps-service/media/signed-urls` (2026-12-22). That endpoint resolves a private path only for
its author, so a friend who can read a private thought on the author's profile sees it without the
photo.

Still open:

- [ ] Decide what happens to already-orphaned uploads. They are unreferenced
      objects in both buckets with no row pointing at them; a bucket-side
      lifecycle rule is probably cheaper than a reconciliation script.

Scope: `general` throughout (migration, store, shared components). No niche half.

#### 2.6.8 Share a check-in publicly as a thought (#2841) — closed 2026-09-23

**Rule 4, widened deliberately.** An opt-in "share today's check-in" action that mints a
`main.thoughts` row carrying the proof image, so a user who wants an audience beyond their
pact has one without the habit loop depending on it.

Shipped on `general` (and on `main`), verified against the code 2026-09-23 (/work-plan):
`POST /habits/checkins/:id/share` (`habitCheckinsRouter.ts`), with the proof **copied**
into the public bucket rather than referenced (`utilities/shareCheckinMedia.ts`). The public
copy is then moderated at share time, and this fails closed: if the check is unsafe or throws,
the share is refused (`handlers/habitCheckins.ts`, `checkIsMediaSafeForWork`). The link is the
nullable `habits.habit_checkins."sharedThoughtId"`
(`20260906000001_habits.habit_checkins.sharedThoughtId.js`). The mobile CTA lives in
`CheckinDetail` on `niche/HABITS-general`, and `sharePublicly` defaults to `false`, so
nothing is published as a side effect of checking in.

What is left is a post-deploy verification, not code: see the 2026-09-11 "Verify check-in
sharing and proof moderation" item in § Manual Operational Follow-ups.

### 2.7 Join-by-link group challenges (Friends with Habits — added 2026-09-27) (#2988)

Source: a competitive read of Goalify (`com.onebytezero.Goalify`, ~4.4★ on ~1.07K Play
reviews). Its headline social feature is a **challenge**: one person creates it, shares a
link, anyone holding the link joins, and a ranking inside the challenge shows who is
ahead. It was also the top answer on a Reddit thread asking for an app that holds your
money until you finish a goal. Goalify does not do that; see the note under § 2.7.2.

**Priority: Tier 2, after § 2.6 and before §§ 2.1–2.5.** This is the first viral-mechanics
item worth building, and it closes three unchecked Phase 3 lines in
`docs/niche-sub-apps/HABITS_PROJECT_BRIEF.md` at once: shareable pact templates with
unique links, "Challenge a Friend", and the opt-in public pact directory. It does not
pre-empt § 2.6, because a challenge multiplies whatever the retention loop is already
doing. Growing a group that churns only makes the churn larger.

**Start when both of these hold.** Neither is a code gate.

1. **Measured habits (optional amount tracking) have shipped on `general` and on
   `niche/HABITS-general`.** A ranking by check-in count calls a 5-minute walk equal to a
   10 km run. With an amount unit and a weekly amount on each member, "most km this week"
   becomes a ranking people accept as fair. The data exists today:
   `habits.habit_goals."amountUnit"` and the weekly `amountProgress` on the pact detail.
   **Met 2026-09-28:** the server half (#2992) is on `main`, and the mobile half (#2993) is on
   Play production in Habits 1.13.0 (51).
2. **The retention loop has a baseline:** at least a few weeks of D7 retention on pact
   users, measured from the pact and check-in events that have existed since 3 Sep (see
   § 2.2 "Watch: phone verification drop-off"). Without it, nobody can tell whether
   challenges helped.

**The design constraint that decides the shape: a challenge is not a big pact.** § 2.6
rule 4 ("visible to 2–5 specific people") is why `MAX_BULK_INVITEES = 5` in
`handlers/pacts.ts`, and why a partner's miss triggers a partner push. Stretching a pact to
40 link-joiners would break both. A stranger's miss would ping people who never chose
them, and the sense that specific friends are watching would dilute. So:

- Build a new `habits.challenges` object: a goal, an optional amount unit, a start and end
  date, a join token and a creator. Members join from the link, and **each member keeps
  their own habit and streak** through `habits.user_habits`. The challenge is a view over
  its members' check-ins, never a new source of them.
- Keep partner-miss and partner-check-in pushes **pact-only**. A challenge sends one daily
  standings digest at most, queued through `enqueueNotification` with a period-stamped
  `dedupeKey`. The CLAUDE.md rule about keys that vary per call applies here.
- Sort the ranking by the amount this week when the goal has an `amountUnit`, and by
  completed check-ins otherwise. Reuse the ranking and freeze logic of
  `main.leaderboardPeriodResults` rather than writing a new one.
- The join link is the invite deep link: an install from it lands on the challenge, not on
  the mandatory-invite gate. A challenge join counts as a "social start" for the purposes
  of `PactOnboardingGuard`. Decide whether it counts toward
  `HABITS_SOLO_UNLOCK_INVITE_COUNT` for the *creator* before building. The creator did
  bring people in, but through a public link, not a personal invite.
- Brand-scoped from the first migration: a `brandVariation` column defaulting to
  `'therr'`, an entry in `eslint-config/brand-scoped-tables.js`, a store extending
  `BrandScopedStore`, and a mirror into the messaging automator's `brandScoped.ts` if it
  ever reads the table.
- The free tier is untouched. Joining a challenge starts a habit, so `checkHabitCapacity`
  already gates it. Creating challenges is a premium candidate (the brief's "create public
  community challenges" line).

Split: backend, migration and `therr-react` on `general`. Challenge screens, the join deep
link and share sheet copy on `niche/HABITS-general`.

**Status (2026-10-23): server and web halves built for `general`; mobile half built for `niche/HABITS-general`. Neither has merged or shipped yet.**

Built:
- `habits.challenges` / `habits.challenge_members` (habits schema like `pact_join_requests`, not a
  brand-scoped `main.*` table), `ChallengesStore`, `handlers/challenges.ts`, ranking rules in
  `utilities/challengeStandings.ts`. Ranks by amount when the goal has an `amountUnit`, else by days.
  The ranking is computed on read (≤50 members), not frozen through `leaderboardPeriodResults`.
- Routes: `POST /habits/challenges`, `GET …/mine`, public `GET …/by-token/:token`,
  `POST …/by-token/:token/join`, `POST …/:id/leave|cancel`. therr-react: `HabitsChallengesService`.
- `habits.therr.com/c/:token`: scoreboard, join and **check in from the web with no install**, and a
  generated 1200x630 PNG share card (`/c/:token/card.png`, resvg WASM) as the og:image.
- `challengeJoined` push to the creator, once per joiner.
- Decisions taken: joining does NOT count toward `HABITS_SOLO_UNLOCK_INVITE_COUNT` (a public link is
  not a personal invite), but a joiner whose account is new DOES count toward the founder referral
  reward. Creating a challenge is free (max 3 running per creator), not premium. No daily standings
  digest yet.

Mobile (`niche/HABITS-general`, branch `ccr-b8c0d541-syesje-habits-mobile`):
- "Challenge friends to this habit" on HabitDetail → `CreateChallenge` → `ChallengeDetail` with the
  share sheet open. `ChallengeDetail` joins (402 → paywall), opens the habit to check in, leaves, ends.
- `habits.therr.com/c/<token>` opens `ChallengeDetail`. The app already claimed the whole host as an
  App Link, so before this those links opened the app and went nowhere. A link opened signed out or
  on a cold start is stashed (`pendingChallengeToken`) and drained right after the landing reset.
- "Your challenges" on My Habits; `ReferralRewardCard` on My Habits and the paywall.
- `challengeJoined` taps open that challenge (the push carries `joinToken`; My Habits without one);
  `habitsReferralRewardEarned` taps open the paywall's owned state.
- "Get the app" on `/c/<token>` puts the token in the Play install referrer, and the installed app
  opens that challenge after sign-up (`getInstallChallengeToken`).
- Joining creates a tracked habit, which already releases `PactOnboardingGuard` — no guard change.

Still open:
- A daily standings digest push for members (deliberately not built; see the design notes above).

#### 2.7.1 Group thread for pacts and challenges — follow-up to § 2.7, lower priority (#2989)

Goalify has a chat inside each challenge. In Friends with Habits a pact's detail screen
opens **one-to-one** DMs only (`goToDirectMessage` in
`TherrMobile/main/routes/Pacts/PactDetail.tsx`), plus reactions and `encouragement_sent`
activities (`handlers/pactActivities.ts`). In a pact of 3–5 people, nowhere lets the group
talk as a group.

**Priority: below § 2.7, and do not start it before § 2.7 has shipped.** Most pacts today
have 2 members, and for those a DM *is* the group thread. The case for a shared thread only
becomes strong once challenges produce groups of more than 5.

Build on Therr's existing group chat (forum messaging in the websocket service, § 2.3's
DM loop) rather than a new messaging stack. Open questions to settle first:

- One thread per pact **and** per challenge, or per challenge only (with pacts keeping DMs)?
- Moderation: a challenge thread is where strangers who joined by link talk to each other,
  so it needs the report and block paths the Therr forums already have before it opens.
- Push volume: route a thread message through the same daily cap as the other habits
  pushes, or it becomes the loudest thing in the app.

#### 2.7.2 Money stakes — note, not a task

The request behind this research was an app that holds a user's money until they finish a
goal. Recorded here so it is not re-researched from scratch:

- **Do not custody funds** (hold, then release on completion). That most likely needs a
  US money-transmitter licence, and a card pre-authorisation expires in about 7 days,
  which cannot cover a 30-day pact. The shipped models (Forfeit, stickK, Beeminder)
  charge **only on failure**.
- **Never let winners split a pot.** Google Play's Real-Money Gambling policy forbids
  staking real money "to obtain a prize of real world monetary value" without a licence
  and Google's approval. That rules out the "Cash stakes (winners split pot)" line in the
  brief's Phase 2, which should be reworked or removed.
- The cheap first step is to **enforce the consequence that already exists**:
  `consequenceType` of donation, dare or custom is stored on `habits.pacts` and nothing
  acts on it. Honour-system confirmation by partners when a pact ends with a miss would
  show whether a consequence improves retention, before any payment work.
- **Chosen direction: stakes go to charity.** Planned in § 2.8.

### 2.8 Charity stakes — follow-up to measured habits (added 2026-09-27) (#2990)

**What:** a user can back a habit with a pledge: *"if I miss my week, $5 goes to charity."*
The money never goes to the app and never goes to a friend. It is a follow-up to measured
habits (optional amount tracking, `habits.habit_goals."amountUnit"`, on `main` since
2026-09-28 via #2992; mobile on Play production in Habits 1.13.0 (51) via #2993). That feature gives a pledge
something objective to be judged against: *this week's amount reached the weekly target*,
or, for a habit with no amount, *this week's cadence was met*.

**Why it fits the brand.** Friends with Habits is about the people who watch you keep a
habit, not about punishing you. A missed week that becomes a donation still does some good,
so a stake can be firm without being cruel. That matches the self-compassion framing the
comeback messaging already uses (`docs/HABIT_LIFECYCLE_MESSAGING.md`). It also avoids the
two things that make money stakes risky (§ 2.7.2):

- no pot that anyone wins, so it is not staking for a prize under Google Play's
  Real-Money Gambling policy;
- no money held by us between the pledge and the outcome.

One honest caveat: the commitment-contract literature, and stickK's own "anti-charity"
option, suggest money going to a cause the user *likes* is a weaker deterrent than money
going somewhere they dislike. Anti-charities do not fit this brand, so accept the weaker
lever and measure it (Phase A) rather than assume it works.

**Priority.** Phase A is small, reuses columns that already exist, and acts on retention.
Its gate, measured habits being on `main`, was met on 2026-09-28, so it can start now, ahead of § 2.7. Phase B moves real
money, so it waits for Phase A's numbers plus the legal and store-policy review listed
below.

#### Phase A — pledge on the honour system (no payments)

**Server verdict shipped on `general` 2026-09-29 (/work-plan).** Three decisions were
taken when it was built. Each overrides the plan below it:

- **Per member, not per pact.** `consequenceType` / `consequenceDetails` sit on
  `habits.pacts`, so a pledge stored there would bind every member to a promise one of
  them made. The pledge lives in `habits.pact_members."pledge"` (jsonb,
  `20260929000001_habits.pact_members.pledge`) as `{ amount, charityKey, pledgedAt }`, and
  each member is judged on their own week. `consequenceType` is untouched.
- **Pact-only.** Solo habits get no pledge in Phase A. The UI must say a pledge needs a
  partner.
- **Seven curated charities, not 3–5.** `PLEDGE_CHARITIES` in
  `therr-js-utilities/constants/habitPledges.ts`: GiveDirectly, Doctors Without Borders,
  Feeding America, The Global FoodBanking Network, UNICEF USA, Direct Relief and WWF.
  Amounts are whole USD from 1 to 500.

What shipped:

- `PUT /habits/pacts/:id/pledge` (`{ amount, charityKey }`) and `DELETE` on the same path.
  Only an active member of a pending or active pact can use them. Editing a pledge keeps
  its `pledgedAt`.
- The digest's pledge pass (`handlers/helpers/pledgeVerdictDigest.ts`) runs on each pledged
  member's local Monday.
- The `pledgeMissed` display push, with the dedupe key `pledge-missed:<pactId>:<weekStart>`.
  It is keyed per pact, not per `userHabitId`, because the pledge lives on the membership.

The rules are in `utilities/pledgeVerdict.ts` and pinned by `tests/unit/pledgeVerdict.test.ts`:

- A week is judged only if the pledge, the pact and the cadence were all in force from its
  Monday.
- Days won by any of the member's pacts on the habit, also one that has ended, count as done, as they do for the streak.
- A week that a freeze saved, or will save at the next check-in, is `covered` and never
  notifies. A Plus member's weekly freeze counts if it is due by the end of that Monday
  and saves the whole gap (#3844).
- A paused day is not required (added 2026-12-23), so a pause never becomes a miss. A weekly quota or
  amount in a week holding a paused day can be kept but not missed, as for the streak.

Still open (#2990):

- **The analytics in the "Measure" list below.** The client now fires `habit_pledge_set`,
  `habit_pledge_update` and `habit_pledge_remove`, and #3615 adds `habit_pledge_donate_open` and
  `habit_pledge_honour`. Adoption can also be read from
  `habits.pact_members."pledge"`, and the honour rate from `habits.pledge_misses` (rows with
  `"honouredAt"` over all rows). D30 retention and the hit rate for pledged vs unpledged habits
  still need a report.

**Miss card, app half: PR #3615 into `niche/HABITS-general`, 2026-12-22 (/work-plan).**
`PledgeMissCard` on `PactDetail`, the "Gave ..." line on a partner's `PactMemberRow`, and a
`pledgeMissed` case in `Layout.tsx` that opens the pact. The push needs no `clickAction`: it already
carries `pactId` and `type`, and a display push without one routes by type. Leave it without one,
because a `clickAction` that an installed build does not declare turns the tap into a no-op.

**Missed weeks are recorded, 2026-12-22 (/work-plan), server half.** The verdict writes each miss
to `habits.pledge_misses`, with the amount and charity as they stood that week, whether or not the
member has pushes on. `PUT /habits/pacts/:id/pledge/honour` (`{ weekStartDate }`) records "Done, I
gave". `GET /habits/pacts/:id` returns the viewer's own unanswered miss as `myPledgeMiss` and each
member's latest answered one as `honouredPledge`, for weeks that started in the last 28 days. Two decisions:

- **A table, not a `pledge_honoured` pact activity.** One row per member per week makes a second
  digest run and a repeated tap harmless, and any pact member can write any activity through the API.
- **Partners see a kept promise, never an unkept one.** A partner's unanswered miss is left out of
  the response, so no client can show it.

**Pledged vs unpledged report, 2026-12-23 (/work-plan).** `npm run report:retention` sections 12 and 13
cover the "Measure" list below: share of pact habits with a pledge, day-30 retention and weekly hit rate
for both groups, and the honour rate. What is left is the read-out (§ Skill-generated items). People
choose to pledge, so read a gap between the groups as a hint, not as proof.

**Pledge picker shipped on `niche/HABITS-general` 2026-09-29 (/work-plan).** The client calls
are `PactsService.setPledge` and `removePledge` in `therr-react`, on `general`. The mobile side
is `PledgeCard` on `PactDetail` plus each partner's pledge on their `PactMemberRow`. It is
offered only where the server's guard allows a pledge, and a new pledge is refused on a solo
pact. The renew prompt says a pledge does not carry over into the new cycle. It is not a
one-tap re-pledge, and whether it should become one is still open. Amounts are the presets
$5, $10, $20 and $50, with no free field.

- **Data:** reuse `habits.pacts."consequenceType" = 'donation'` and `consequenceDetails`
  (`{ amount, recipient }`). `validatePactParams` in `utilities/pactHelpers.ts` already
  validates the amount. Solo habits have no pact row, so they need a home. Either add
  `habits.user_habits."pledge"` (jsonb, nullable), or choose pact-only for Phase A and say
  so in the UI. No mobile code sets `consequenceType` today (checked on
  `niche/HABITS-general`), so there is nothing to migrate.
- **Recipients:** a short, curated list of 3–5 well-known charities, not free text. That
  keeps the choice quick and avoids the app appearing to endorse arbitrary organisations.
  Store a stable key, translated on the client like `templateKey`.
- **The weekly verdict:** a missed week is judged when the week closes, per habit, in the
  user's own zone:
  - *measured habit with a weekly target:* `weekAmount < targetAmount`;
  - *otherwise:* the cadence quota was not met, via `isPeriodSatisfied` in
    `utilities/habitCadence.ts`, which is the one allowed definition.

  A spent streak freeze or a rest week is **not** a miss. The pledge must never contradict
  the streak rules the user has already been told.
- **What happens on a miss:** one push and an in-app card: *"You missed your reading
  target this week. Your pledge: $5 to <charity>."* with a link out to the charity's own
  donation page and a "Done, I gave" button. Partners see *"Sam honoured their pledge"*
  on the pact. Queue it through `enqueueNotification` with a period-stamped dedupe key
  (`pledge-missed:<userHabitId>:<weekStart>`), never anything containing `Date.now()`
  (CLAUDE.md, Sibling Repos rule 4).
- **Measure:**
  - pledge adoption among pacts;
  - D30 retention and weekly-target hit rate, pledged vs unpledged;
  - how often a miss ends in "Done, I gave".

  If pledged habits do not keep people longer, stop here.

#### Phase B — charge on a missed week (real money) (#2991)

Only if Phase A shows a lift.

- **Never custody funds.** Save a card at pledge time (a Stripe SetupIntent;
  `src/api/stripe.ts` exists) and charge **only** after a missed week. The strongly
  preferred route is a donation platform that is itself the registered charity or
  donor-advised fund (candidates to evaluate: Every.org, PayPal Giving Fund, Pledge). The
  charge is then a donation straight to them, they issue the tax receipt, and no money
  touches our balance.
- **A grace window before charging:** 24–48h after the week closes, during which the user
  can log a forgotten check-in (backdating already exists) or a partner can vouch for
  them. Every charge must be something the user saw coming.
- **Guardrails:**
  - a per-week and per-month cap;
  - a minimum pledge (stickK's is $5);
  - adults only;
  - an off switch that takes effect before the next week closes;
  - a refund path for a verdict the user disputes.
- **Store policy, to confirm before building, not after.** Apple's App Review Guideline
  3.2.1(vi) restricts in-app charitable fundraising to approved nonprofits, otherwise
  sending the user out to a browser. Google Play's Payments policy needs the same check.
  Charging through a nonprofit partner's hosted flow may satisfy both, but that is the
  question to put to legal, not an assumption.
- **Monetisation.** We never keep forfeited money. It would reward us for users failing
  and contradict the brand. If stakes need to earn anything, make charity stakes a premium
  feature (§ 2.5), or offer the optional "add a tip" some donation platforms support.

Split: pledge storage, the weekly verdict job and notifications on `general`. The pledge
picker, miss card and partner view on `niche/HABITS-general`.

---

## Tier 3 — Operational Quality (Scale, Performance, Cost)

The platform handles ~50 users today but the SEO + outreach push will create
a step-function in load. These items prevent that load from breaking the
service or burning unbounded cost.

### 3.1 Hard caps that will throttle growth

- `therr-services/reactions-service/src/store/EventReactionsStore.ts:97, 109`
  — RSERVE-52: Remove hard limit on reaction-count fetch
- `therr-services/reactions-service/src/store/MomentReactionsStore.ts:91` —
  Same
- `therr-services/reactions-service/src/store/SpaceReactionsStore.ts:99, 111`
  — Same
- `therr-services/reactions-service/src/store/ThoughtReactionsStore.ts:91` —
  Same
- `therr-services/websocket-service/src/store/redisClient.ts:17` — RSERV-6:
  Configure redis clusters
- `therr-services/websocket-service/src/store/redisClient.ts:30` — Use
  separate publish and subscribe Redis hosts

### 3.2 Cost / billing protection

- `therr-public-library/therr-react/src/services/MapsService.ts:424` — Use
  Google Maps `sessiontoken` to prevent over-billing on autocomplete
- `therr-services/maps-service/src/handlers/createMediaUrls.ts:46, 59` —
  Cache signed-URL responses per user with TTL to cut S3 API spend

### 3.3 Read-path performance hot spots

- `therr-services/users-service/src/store/ThoughtsStore.ts:333, 340` — Try
  redis/cache before DB; broader optimization
- `therr-services/users-service/src/handlers/userConnections.ts:166` —
  Collapse multiple DB requests into one
- `therr-services/users-service/src/store/UserConnectionsStore.ts:250` —
  Compare query plans and use `findUserConnections` if faster
- `therr-services/push-notifications-service/src/handlers/locationProcessing.ts:160`
  — Cache nearby spaces along with discoverable areas
- `therr-services/reactions-service/src/handlers/moments.ts:47` — Switch
  pagination from offset to cursor (`last id` filter)
- `therr-services/reactions-service/src/handlers/events.ts:49` — Same
- `therr-client-web-dashboard/src/utilities/media.ts:17` — Signed-URL
  generation is too slow
- `TherrMobile/main/routes/EditMoment/index.tsx:242` — Image signing too slow
- `TherrMobile/main/routes/EditSpace/index.tsx:350` — Same
- `TherrMobile/main/routes/EditThought/index.tsx:176` — Same
- `TherrMobile/main/routes/Events/EditEvent.tsx:310` — Same
- `TherrMobile/main/routes/Groups/EditGroup.tsx:380` — Same
- `TherrMobile/main/utilities/getActiveCarouselData.ts:33, 128` — Sort on
  server; avoid loading unnecessary data
- `TherrMobile/main/utilities/content.ts:49` — Content filtering is too slow
- `TherrMobile/main/routes/Areas/Nearby/NearbyWrapper.tsx:182, 451` — Reduce
  duplicate requests; throttle
- `TherrMobile/main/routes/Map/index.tsx:1247` — Consolidate multiple map
  requests into one dynamic request
- `TherrMobile/main/routes/Map/index.tsx:207-209` — `mapStateToProps`
  returns new `{}` fallbacks every render (`reactions || {}` etc.); freeze
  module-level empties so child memoization isn't defeated on every state
  update
- `TherrMobile/main/routes/Map/TherrMapView.tsx` — wrap per-marker render
  output in a `React.memo`'d component keyed by stable id; the
  `events.map` / `moments.map` / `spaces.map` projections are unmemoized
  and re-run on every parent render
- `TherrMobile/main/routes/Notifications/index.tsx` — migrate `FlatList`
  to `@shopify/flash-list` (already in deps, currently zero usages),
  memoize the `Notification` row component, add `removeClippedSubviews`
- `TherrMobile/main/routes/Connect/index.tsx` — migrate to FlashList
- `TherrMobile/main/routes/DirectMessage/index.tsx` — migrate to FlashList
- `TherrMobile/main/routes/Groups/index.tsx`,
  `routes/Areas/AreaCarousel.tsx`, `routes/Areas/MyLists.tsx`,
  `routes/ManageSpaces/index.tsx`,
  `routes/Invite/components/CreateConnection.tsx` — props-only FlatList
  tuning: `removeClippedSubviews`, `windowSize`, `maxToRenderPerBatch`,
  `initialNumToRender`, `getItemLayout` where row height is constant; wrap
  rows in `React.memo`
- ~~New `TherrMobile/main/utilities/signedUrlCache.ts`~~ — *investigated
  and dropped*: Map already dedupes via the Redux `content.media` cache
  before calling `MapsService.fetchMedia`
  (`TherrMobile/main/routes/Map/TherrMapView.tsx:573`), and each Edit
  upload constructs a unique filename from the message text so an LRU
  keyed on filename never hits. Caching completed signed URLs would
  also be unsafe on retry (returns the failed URL). The remaining
  "image signing too slow" cost is the network round-trip itself —
  fix is server-side (e.g., pre-warm S3 credentials or move signing
  in-process) rather than a client cache
- `TherrMobile/main/routes/Map/index.tsx` `componentDidMount` — wrap
  non-critical socket subscriptions, analytics setup, and reaction
  prefetches in `InteractionManager.runAfterInteractions(...)` to defer
  work off the cold-start critical path
- `TherrMobile/main/getStore.tsx` — verify `redux-logger@3.0.6` is gated
  on `__DEV__`; confirm production bundle from `npm run ios:bundle:release`
  does not contain it

### 3.3.1 Mobile New Architecture follow-ups

Higher-value items deferred from the cheap-wins batch above because they
cross either the dependency-bump or migration-step risk threshold. Land
these after items in 3.3 are merged and a perf baseline is captured.

- Replace `AsyncStorage` in `redux-persist` with `react-native-mmkv`
  (already in deps at 3.3.3). 10–50× faster cold reads; needs a one-shot
  persisted-state migration step on first launch after the swap.
- Adopt `@shopify/flash-list` across the remaining ~26 `FlatList` usages
  beyond the three hot screens already in 3.3.
- `TherrMobile/main/components/BaseImage.tsx` — replace RN `Image` with a
  caching image component (`expo-image` or `react-native-fast-image`) for
  persistent disk cache; touches 24+ call sites and changes loading-state
  semantics, so audit each consumer.
- iOS New Architecture enablement: explicit `:fabric_enabled => true` and
  `:new_arch_enabled => true` in `TherrMobile/ios/Podfile`; per-pod
  Fabric-compat audit (react-native-maps, lottie-react-native,
  react-native-linear-gradient, react-native-image-crop-picker,
  react-native-webview).
- Replace deprecated `react-native-image-crop-picker@0.51.1` (used in
  Map and 5 Edit* screens) with a maintained Fabric-compatible
  alternative.
- Bump `react-native-linear-gradient` 2.8.3 → 3.x (Fabric support).
- Audit `lottie-react-native@7.3.5` Fabric path on Android with New Arch
  on; today only one usage in `Map/index.tsx`.
- Promote React Compiler from annotation mode (`'use memo'` opt-in) to
  `infer` mode on selected route trees once per-marker memoization and
  list migrations are merged so Compiler-generated memo doesn't fight
  hand-written memo.

### 3.4 Resilience & error paths

- `therr-api-gateway/src/middleware/rateLimiters.ts:9` — Add store fallback
  to prevent single source of failure
- `therr-api-gateway/src/utilities/isBlacklisted.ts:3` — Move blacklist from
  in-memory array to DB
- `therr-services/users-service/src/handlers/campaigns.ts:118` — Parse error
  messages so the dashboard can surface them
- `TherrMobile/main/socket-io-middleware.ts:11` — Fallback to polling / REST
  when socket.io fails (offline-first plan, Phase 2+)
- `TherrMobile/main/components/LoginButtons/AppleSignInButton.tsx:42` — Call
  `signOut()` when token expires
- `TherrMobile/main/components/LoginButtons/GoogleSignInButton.tsx:66` —
  Same
- `TherrMobile/main/routes/Login/LoginForm.tsx:113` — Handle malformed
  Google SSO key errors gracefully
- `TherrMobile/main/routes/EditMoment/index.tsx:459` — Delete uploaded file
  if moment creation fails
- `TherrMobile/main/routes/EditSpace/index.tsx:517` — Same for space
- `TherrMobile/main/routes/Events/EditEvent.tsx:586` — Same for event
- `therr-client-web-dashboard/src/components/forms/EditCampaignForm.tsx:27` —
  Refresh OAuth token if almost expired
- `therr-client-web-dashboard/src/routes/Campaigns/CreateEditCampaign.tsx:309, 363, 574, 618, 707, 861`
  — Error handling, alerts, multi-provider OAuth in campaign create/edit
- `therr-client-web-dashboard/src/routes/OAuth2Landing.tsx:75` —
  React Router v6 navigation flicker after new-user login (also at
  `routes/Login/index.tsx:76`, `routes/Register/index.tsx:69`)

#### 3.4.1 Postgres connection slots exhausted (#3392, related #3393)

Cause, found 2026-12-11 (/work-plan): prod Postgres is a `db-f1-micro` with about 25 `max_connections`
(about 22 usable), and the four services' pools could open 68. The pools now allow 27 at `replicas: 1`: the
read pools fit the database, and the write pools are sized for bursts and oversubscribed on purpose. Each
connection carries `application_name`. The budget and how to change it are in
`docs/ARCHITECTURE.md` → "Postgres connection budget". Still open:

- **The automators are unbounded.** `therr-messaging-automator` (`src/store/*DbConnection.ts`) and
  `therr-ai-automator` (`src/store/createDbConnection.ts`) use `pg`'s default `max: 10` per pool. They need
  `max: 1–2` and an `application_name`, in their own repos. The messaging automator's `getReadPool`/
  `getWritePool` also build a `new Pool` on every call. Check whether that runs once per invocation or
  once per query: once per query would leak a pool each time.
- **Second replicas (#3393) need instance headroom first.** One more maps-service pod costs up to 7 slots, and the
  service pools already add up to more than the database allows. Moving to `db-g1-small` (about 50) in `therr-infra-terraform` is the cheapest
  unblock; then raise `DB_POOL_*_MAX` to match.

### 3.5 CI/CD & deploy automation (dev → deploy → debug)

Automation of the build/deploy/debug pipeline so a small team spends less time
babysitting releases. See `docs/AUTOMATION_ROADMAP.md` for the full,
cost-weighted roadmap (including observability, auto-filed bug issues,
dependency automation, and marketing automation that live outside this
backlog).

- ✅ **Automated DB migrations on deploy** (roadmap #2) — **DONE.**
  `_bin/cicd/run-migrations.sh` runs `npm run migrations:run` in the
  freshly rolled-out pod for each migration-owning service whose
  `src/store/migrations` changed on a `main` deploy. Removes the recurring
  "run unconsumed migrations" manual follow-up. Additive/expand-contract
  migrations only; opt out with `RUN_MIGRATIONS_ON_DEPLOY=false`.

- ✅ **A failed rollout no longer skips migrations for the services that did roll**
  — **DONE** 2026-09-22 (/work-plan), closing the hazard the 2026-09-20 outage left
  open. `deploy.sh` traps `deploy_waves` instead of letting `set -e` end the job,
  migrates only the migratable services confirmed to be on their desired tag
  (`MIGRATE_ONLY_SERVICES` — set-but-empty means *none*, which is why it is not
  collapsed with `${VAR:-}`), and still exits non-zero. The wave ordering's intent is
  unchanged: a service that never rolled is never migrated underneath.
  `run-migrations.sh` gained three things alongside it — per-service failure
  isolation (one slow `rollout status` used to take every service after it in the
  loop), a `verify_no_pending_migrations` pass that asks each running pod directly
  and so catches migrations left behind by *any* earlier deploy rather than only
  this one, and a standalone mode (`--service <key>` / `--all` / `--verify-only`)
  that is now the supported recovery path when a deploy dies before its migration
  step. The verify parse fails closed: an unrecognised `migrate:list` format reports
  "unknown" and fails the job rather than reporting zero pending. Decision logic is
  covered by `_bin/lib/tests/run-migrations-scope.test.js`.

- ✅ **The `.husky/pre-push` gate cannot pass, whether or not Redis is running** —
  **DONE** 2026-09-22 (/work-plan). `closeTestRedisConnection` now guards `quit()`
  on the client's own ioredis `status` rather than on its mere existence (a
  `lazyConnect` client is constructed by every helper in that module, including the
  `checkRedisConnection` the bodies call to decide whether to skip), and
  `therr-api-gateway/.mocharc.js` sets `timeout: 10000` so the two deliberate
  2500ms TTL waits outlast mocha's 2000ms default. Both defects were verified
  against the source before the fix; neither was ever in a pushed diff.

- [ ] **Post-deploy staging smoke tests + auto-rollback** (roadmap #3) —
  replace the stubbed `test-e2e-staging` job in `.circleci/config.yml`
  (currently `echo "Hello, Integration Tests"`) with a real synthetic suite
  hitting critical paths (auth, map/space read, post create, push send).
  Gate `stage → main` promotion on it and auto-revert the `kubectl set image`
  (or `kubectl rollout undo`) if post-deploy healthchecks/smoke checks fail.
  Turns a bad deploy into a ~minutes auto-rollback instead of a manual
  scramble. Effort: medium. Depends on a reachable staging cluster (the job
  scaffold and GKE auth already exist).
  **Partially done:** the push-send leg exists — `_bin/cicd/uat-push.sh`, run by
  the `post_deploy_uat` job after every `main` deploy (see
  docs/PUSH_NOTIFICATIONS_DEBUGGING.md § Post-deploy UAT). It runs against
  production rather than a staging cluster, and does not auto-rollback: it
  fails the job and leaves the revert to a human. Remaining: the other critical
  paths, and wiring a failure to `kubectl rollout undo`.

- [ ] **Unify CI/CD across all repos + CD for the cloud functions & infra**
  (roadmap #4) — standardize on one CI convention and add the missing
  continuous-deploy legs:
  - `therr-ai-automator` has Vitest tests but **no CI workflow** — add one
    (lint / tsc / test / build), mirroring `therr-messaging-automator/.github/workflows/ci.yml`.
  - Both automators deploy via a manual `npm run package:zip` + Terraform —
    add build→zip→deploy CD (GitHub Actions → Terraform apply) so a merge to
    the default branch ships the function.
  - `therr-infra-terraform` has **no CI** — add `terraform plan` on PR and
    `terraform apply` on merge so infra changes are reviewable and applied
    automatically instead of by hand.
  Effort: medium, mostly YAML + service-account wiring. Removes the
  manual-zip/manual-apply toil and makes infra diffs auditable.

---

## Tier 4 — Content Safety, Data Quality, Observability

Required for Apple/Google App Store compliance, paid-business trust, and
post-incident debuggability. None block today's revenue but each is a
ticking risk.

### 4.1 Content moderation (NSFW / mature)

The audit identified 7+ instances of "leaves room for gap of time where
users may find explicit content before flag updated" — this is the single
biggest App Store rejection risk.

- `therr-services/maps-service/src/handlers/moments.ts:466` — Abstract and
  add nudity filter (sightengine.com)
- `TherrMobile/main/components/0_First_Time_UI/onboarding-stages/CreateProfilePicture.tsx:76`
  — Same
- `TherrMobile/main/routes/EditMoment/index.tsx:259` — Same
- `TherrMobile/main/routes/EditThought/index.tsx:190` — Same
- `TherrMobile/main/routes/Events/EditEvent.tsx:327` — Same
- `TherrMobile/main/routes/Groups/EditGroup.tsx:397` — Same
- `TherrMobile/main/routes/Settings/index.tsx:352` — Same
- `therr-services/maps-service/src/handlers/spaces.ts:140, 764, 968, 985, 1002`
  — Tighten window where unflagged explicit content is reachable
- `therr-services/maps-service/src/handlers/events.ts:435` — Same
- `therr-services/maps-service/src/handlers/moments.ts:313, 511` — Same
- `therr-services/maps-service/src/handlers/spaces.ts:255, 1083` — Check
  user settings for mature-content visibility
- `therr-services/maps-service/src/handlers/events.ts:1068` — Same
- `therr-services/maps-service/src/handlers/moments.ts:1261` — Same
- `therr-services/users-service/src/handlers/thoughts.ts:253, 469` — Same
  for thoughts
- `therr-services/maps-service/src/handlers/helpers/index.ts:105` — Fine
  tune content-safety classifier
- `therr-services/maps-service/src/handlers/helpers/index.ts:163` — Email
  admin on flagged content

### 4.2 Locale-aware date formatting (RFRONT-25)

Message times are done (#3411): clients format the raw timestamp on the device, in the reader's zone
and the way their locale writes it (`formatMessageTime` in therr-react: `12/9/26, 10:32pm`,
`9/12/26, 22:32`, `2026-12-09, 22 h 32`). The `M/D/YY, h:mma` text that messages-service and
websocket-service (`messages.ts`, `rooms.ts`) still send is only a fallback, for released apps
and messages cached without a raw timestamp. **Do not localize it**: delete it, and its
`RFRONT-25` comments, once no supported app reads it.

Mobile dates are done too: `formatDate` and `formatRelativeOrAbsolute` take `translate` and read the
order, month names and clock from `dateTime.*` in the dictionaries.

Still open:

- `therr-services/websocket-service/src/index.ts:44` and `src/handlers/auth.ts:50, 133` —
  session messages carry the server's English text and no raw timestamp

### 4.3 Phone-number internationalization

- `therr-public-library/therr-js-utilities/src/normalize-phone-number.ts:10`
  — "We can't assume US, this is BAAAAD" — international users currently
  fail phone verification
- `therr-api-gateway/src/services/users/validation/users.ts:10` — RMOBILE-26:
  Centralize password requirements
- `TherrMobile/main/routes/Settings/index.tsx:627` — RMOBILE-26: Use
  `react-native-phone-input`

### 4.4 Data quality / audit trail

- `therr-services/users-service/src/handlers/socialSync.ts:196` — Store
  response details in `socialSyncs` for audit trail
- `therr-services/users-service/src/handlers/socialSync.ts:272` — Verify
  `requestId` for OAuth security
- `therr-services/users-service/src/handlers/userConnections.ts:549` — DB
  constraint preventing `requestingUserId == acceptingUserId`
- `therr-services/users-service/src/handlers/users.ts:879` — Reward
  increment/decrement on blockchain for auditability (long-term, but is the
  legal record once paid tier exists)
- `therr-services/users-service/src/handlers/auth.ts:181, 182` — Encrypt
  stored OAuth `access_token`s in DB
- `therr-services/users-service/src/handlers/auth.ts:315` — Same
- `therr-services/maps-service/src/store/EventsStore.ts:524` — Make
  `createdAt` more secure (only for social sync)
- `therr-services/maps-service/src/store/MomentsStore.ts:497` — Same
- `therr-services/users-service/src/handlers/userVerification.ts:183` —
  Supply user agent to determine web vs mobile
- `therr-services/users-service/src/handlers/users.ts:1076, 1149` — Same
- `therr-services/websocket-service/src/index.ts:155, 156, 278, 279` — Get
  platform / brandVariation from request instead of hardcoded default
- `therr-services/push-notifications-service/src/handlers/helpers/areaLocationHelpers.ts:65`
  — Gradually reduce `tempLocationExpansionDistMeters` toward zero as users
  join (avoids stale "discovery radius" once cities densify)
- `main.moments` has **no foreign key on `spaceId`**, in every environment.
  `20230316132958_main.moments.js` intended to drop and re-add it with
  `onDelete('SET NULL')`, but it was written as an `async` alterTable callback,
  so knex emitted only the `dropForeign` and silently discarded the re-add (see
  the comment in that migration). Verified against a from-scratch replay: zero
  FK constraints on the table. If the constraint is wanted, it needs a **new
  forward migration** — do not edit the historical one, which would diverge
  fresh databases from production. That migration must first find and clear
  orphaned `moments.spaceId` values accumulated since 2023, or the
  `ADD CONSTRAINT` will fail.

### 4.5 Observability gaps

- `therr-public-library/therr-react/src/redux/actions/Users.ts:287` — Send
  registration / login event to Google Analytics and Datadog
- `therr-services/users-service/src/handlers/auth.ts:242` — Log OAuth
  endpoint response
- `therr-services/users-service/src/handlers/users.ts:98` — Better error
  logging
- `therr-services/maps-service/src/handlers/events.ts:981` — Make this
  endpoint internal-only
- `therr-services/maps-service/src/handlers/spaces.ts:347` — Check user is
  part of organization and has access to view (currently any auth'd user can
  view any org space)
- `therr-services/maps-service/src/store/EventsStore.ts:37` — Same
- `therr-services/maps-service/src/store/MomentsStore.ts:33` — Same
- `therr-services/maps-service/src/store/SpacesStore.ts:57` — Same
- `therr-services/maps-service/src/handlers/spaces.ts:1053` — Verify address
  is close to provided lat/lng

### 4.6 Test coverage gaps

- `therr-services/users-service/src/handlers/users.ts:331` — Unit test
  needed
- `therr-services/users-service/tests/unit/handlers-helpers-user.test.ts:64`
  — Add tests for `sendEmail` args
- `therr-services/maps-service/src/handlers/createMediaUrls.ts:46` — Test
  cache-control headers
- `therr-services/maps-service/src/store/SpacesStore.ts:508` — Test with
  various interests lists
- `therr-services/push-notifications-service/src/api/firebaseAdmin.ts:617` —
  Make data-only message and test

---

## Tier 5 — Refactoring & Developer Experience

Pure code-quality work. None of these change user-visible behavior. Pick
these up only when in the area for another reason — do not schedule them.

### 5.1 Redux state consolidation (dashboard)

The dashboard repeatedly threads `spacesInView` / `campaignsInView` through
component trees. Hoist to Redux for a single source of truth.

- `therr-client-web-dashboard/src/routes/Campaigns/BaseCampaignsOverview.tsx:47`
- `therr-client-web-dashboard/src/routes/InfluencerPairings/index.tsx:106`
- `therr-client-web-dashboard/src/routes/Dashboards/BaseDashboard.tsx:99`
- `therr-client-web-dashboard/src/routes/Dashboards/OverviewModules/OverviewOfSpaceMetrics.tsx:34`
- `therr-client-web-dashboard/src/routes/Dashboards/OverviewModules/OverviewOfCampaignMetrics.tsx:20`
- `therr-client-web-dashboard/src/routes/ManageSpaces/index.tsx:84`
- `therr-client-web-dashboard/src/routes/Dashboards/BaseDashboard.tsx:207` —
  Get current user spaces and organization spaces from backend (not frontend)

### 5.2 Redux duplication (mobile)

- `TherrMobile/main/routes/ViewUser/index.tsx:330, 355` — "Ugly code for
  reactions" — refactor to consolidated reaction-state pattern
- `TherrMobile/main/routes/ViewUser/index.tsx:409, 422, 433, 446` — Move
  reaction calls from Redux actions to direct service requests where the
  side-effect is unwanted
- `TherrMobile/main/routes/Connect/index.tsx:180, 185` — Connect Redux UI
  prefetch (currently dead state)
- `TherrMobile/main/routes/Notifications/index.tsx:258` — Same prefetch
  pattern
- `TherrMobile/main/components/Input/HeaderSearchUsersInput.tsx:76` — Move
  search state to Redux to share with Contacts page

### 5.3 SQL / store-layer cleanups

- `therr-services/reactions-service/src/handlers/momentReactions.ts:18, 96` —
  Use `INSERT … ON CONFLICT … MERGE` for upserts (also at
  `thoughtReactions.ts:23, 81`, `spaceReactions.ts:65, 172`,
  `eventReactions.ts:18, 72`)
- `therr-services/users-service/src/store/UserConnectionsStore.ts:161` —
  RSERV-25: Make this dynamic to accept multiple queries
- `therr-services/messages-service/src/store/CategoriesStore.ts:22` — Match
  `searchCategories` for infinite scroll
- `therr-services/messages-service/src/store/ForumsStore.ts:87` — Same for
  `searchForums`
- `therr-services/messages-service/src/store/ForumsStore.ts:262, 284` —
  Wrap update in transaction
- `therr-services/messages-service/src/store/ForumCategoriesStore.ts:22` —
  Match `searchForumCategories`
- `therr-services/maps-service/src/store/SpacesStore.ts:673` — Implement use
  of `Categories.ts`
- `therr-public-library/therr-react/src/redux/reducers/content.ts:59` —
  Replace `Set` dedup with `Map` keyed on area ID

### 5.4 Magic strings / constants

- `therr-services/websocket-service/src/index.ts:265` — Use constants for
  disconnect reasons instead of magic strings
- `therr-services/maps-service/src/handlers/spaces.ts:985`,
  `events.ts:1074`, `moments.ts:1267` — Use env variables
- `therr-services/websocket-service/src/store/redisSessions.ts:24, 25, 37, 38`
  — RSERV-4: Namespace by app+ip; create token to send back to frontend
- `therr-services/websocket-service/src/store/redisSessions.ts:5, 11` —
  Strategy for grouping users in rooms; reuse connections
- `therr-api-gateway/src/services/maps/validation/areas.ts:21, 28, 70` —
  Add granularity to media validation
- `therr-api-gateway/src/services/phone/router.ts:91, 134` — Use Redis
  pipeline
- `therr-api-gateway/src/services/maps/limitation/map.ts:36` — Reduce or
  limit to admin users
- `therr-api-gateway/src/store/MapsService.ts:90`,
  `UsersService.ts:19, 27` — Centralize cache invalidation in a base class
- `therr-api-gateway/src/store/index.ts:7` — Move shared store code to
  `therr-public-library`
- `SUPER_ADMIN_ID` is now defined identically in three services
  (`users-service`, `maps-service`, `messages-service/src/constants/index.ts` —
  the third added 2026-08-11 with the account-deletion fan-out, following the
  existing per-service convention rather than deviating from it mid-batch). Three
  copies of an env-keyed UUID map is one too many; hoist to
  `therr-js-utilities/constants` and re-export from each service so the existing
  import paths keep working

### 5.5 Mobile UX polish

These small toasts/dialogs each individually look minor but the
post-onboarding feel is the sum of them.

- `TherrMobile/main/components/Input/HeaderSearchUsersInput.tsx:95` — Red
  dot to show filters enabled (blocked: user-search has no filter UI yet)
- `TherrMobile/main/components/UserContent/UserImage.tsx:33` — Image
  cropping fails with some datatypes; upgrade or disable crop initially

### 5.6 Backwards-compat sweeps to drop after rollout

These exist purely as transitional shims. Each carries a "delete after X"
note that should be honored on a calendar reminder.

- `therr-services/maps-service/src/handlers/createMediaUrls.ts:17` —
  "Provides temporary backwards compatibility" — verify if still needed
- `TherrMobile/main/routes/Map/index.tsx:672`,
  `utilities/getActiveCarouselData.ts:129` — Remove `translate()` after
  backwards-compatibility rollout
- `TherrMobile/main/routes/EditMoment/index.tsx:253`,
  `routes/EditSpace/index.tsx:360`,
  `routes/Events/EditEvent.tsx:321`,
  `routes/Groups/EditGroup.tsx:391`,
  `routes/ViewMoment/index.tsx:379`,
  `therr-client-web-dashboard/src/utilities/media.ts:55` — Replace `media`
  field with `medias` after backend migration
- `therr-services/maps-service/src/handlers/moments.ts:653` — Endpoint
  marked for deletion after it has served its purpose (verify zero callers
  before removing)
- `react-native.config.js:10` — LogRocket workaround on Android; re-test
  after a future RN/LogRocket upgrade

### 5.7 Build / config tidy-ups

- `therr-client-web/webpack.app.config.js:121`,
  `therr-client-web-dashboard/webpack.app.config.js:105` — Only load the
  current theme's CSS instead of all themes
- `therr-client-web/src/index.tsx:21`,
  `therr-client-web-dashboard/src/index.tsx:15` — RSERV-8: Use themes
  endpoint to dynamically load theme styles
- `therr-client-web/src/server-client.tsx:38`,
  `therr-client-web-dashboard/src/server-client.tsx:28` — RFRONT-9: Replace
  the `window is undefined` SSR hack
- `therr-client-web-dashboard/src/server-client.tsx:124` — Define all
  favicon variations (sizes, platforms)
- `therr-client-web-dashboard/src/components/Layout.tsx:172` — Persist
  integrations to localStorage with TTL
- `therr-client-web-dashboard/src/api/login.ts:11` — Use scopes needed for
  meta ads / campaigns
- `_bin/pre-commit.sh:16` — Use `CHANGEME.json` to verify dev changes and
  rebuild affected pages
- `_bin/pre-push.sh:16` — Add conditions to prevent bad commits
- `TherrMobile/env-config.js:43` — Import config from a shared location
  instead of duplicating
- `scripts/generate-content/utils/contentSchema.ts:143` — Implement planned
  new content section types per `docs/CONTENT_GUIDES_ROADMAP.md`
- `TherrMobile/main/**` (~56 import sites) — Migrate
  `react-native-vector-icons` (deprecated monolith, ships classic-JSX-
  transform builds → React 19 warning currently suppressed in `App.tsx`) to
  per-family packages: `@react-native-vector-icons/material-icons`,
  `/font-awesome`, `/font-awesome-5`, `/ionicons`, `/octicons`. Removes the
  suppression and unblocks future RN/React upgrades.
- **HABITS niche only** — Drop `react-native-maps` (and the iOS `Google`
  subspec / `GoogleMaps` + `Google-Maps-iOS-Utils` pods) from the HABITS
  build the same way `react-native-background-geolocation` was removed
  (commit `88d0c18d3`). HABITS has no map feature, so the native Google Maps
  SDK (and its API-key requirement + Play/App-store location signals) is dead
  weight. Requires: gate/remove the `Map/*` route imports on the niche,
  remove the dep from `TherrMobile/package.json`, revert the Podfile maps
  block on the niche branch only, and re-run `npm install` + `pod install`.
  Do **not** port to general/THERR/TEEM — those variants use the map.

---

# How to maintain this document

## When closing a TODO in code

1. Remove (or update) the source TODO comment as part of the same commit.
2. Delete the corresponding bullet in `WORK_IN_PROGRESS.md` (do **not** strike
   through; the file is not a journal).
3. **If the heading carries a `(#number)`, close that issue too** — same sitting,
   `state_reason: completed`, with the commit linked. Deleting the bullet and
   leaving the issue open means `/work-plan` re-proposes work that already
   shipped, which is the single most expensive way these two trackers can
   disagree. Verify against the code before closing, never against this file's
   claim that it is done.
4. If the TODO referenced a ticket prefix (`RSERV-`, `RFRONT-`, `RMOBILE-`,
   `RDATA-`), search the file for siblings — these are usually clusters that
   were intended to be closed together.

> **A commit on a `niche/*` branch closes nothing.** Only `general → stage → main`
> deploys (root `CLAUDE.md` § Deployment reality). Comment on the issue saying
> where the work landed; close it when it reaches `general`.

## When discovering a new TODO

Two destinations, and the choice is about **when the work will be looked at**,
not about how important it is:

- **Mid-session, out of scope for what you are building** → `/github-issues defer`.
  One command. It does not belong in this file until it has earned a tier, and
  stopping to place it in one is exactly the friction that loses it.
- **Curating the backlog, or the item is a long-standing known gap** → add it to
  the appropriate tier here. If you can't decide between two tiers, place it lower
  (the cost of under-prioritizing is a delay; the cost of over-prioritizing is
  wasted top-of-list attention).

Either way, **check the other tracker first** — grep this file, and search the
issues — so one job does not end up with two records.

Use the same one-line format as existing entries: `path:line — short verb-
phrase description`. Keep it terse — this file is read by humans and agents
many times more often than it's written.

## When an entry here gets a GitHub issue

Append ` (#<number>)` to the section heading — `#### 2.6.7 Thoughts silently drop
uploaded images (#2840)` — and make the issue's `## Backlog` line name the
section back. Commit the cross-link. An uncommitted one is worse than none: the
next checkout sees two unlinked records of one job.

Do **not** delete the entry from this file when it gains an issue. The tier is
information the issue does not carry.

## When adding a Manual Operational Follow-up

Append to **§ Manual Operational Follow-ups** with a checkbox. If the item
was generated by a skill run, place it under "Skill-generated items" between the
`skill-followups:start` and `skill-followups:end` HTML comment markers, prefixed
with the date and originating skill:

> The marker names are written here **without** their `<!-- -->` delimiters on purpose.
> Spelling them in full would put a second literal copy of each marker in the file, and an
> appender that greps for one would match this paragraph instead of the real block — which
> is precisely how a follow-up ended up pasted into this section once already.

```
- [ ] (2026-04-26, /quality-peer-review) Run main.userDeviceTokens migration on
  users-service after deploy — required by Phase 5 brand-isolation work.
```

When a follow-up is completed, **delete** the line. Do not move it to a Done
section — this list is meant to be short.

## When two trackers seem to overlap

`WORK_IN_PROGRESS.md` (this file) is for long-standing code TODOs and
post-deploy operational steps. `PEER_REVIEW_FOLLOWUP.md` is for residue
deferred during a specific peer review. **GitHub issues** are for work deferred
out of a session and for anything a collaborator needs to see — see § The two
halves of this backlog. If a peer-review item is broadly applicable beyond that
single review, link it from here too. Don't duplicate the body — a one-line
cross-reference is enough.

The failure mode to watch for is not overlap, it is **silent disagreement**: an
issue open against work this file says is closed, or a bullet here for something
an issue closed last month. `/work-plan` reports that drift as a side effect of
every run; `/github-issues sync` fixes it deliberately.

## Audit cadence

A full re-audit (`grep -rn "TODO\|FIXME\|HACK\|XXX"` across the monorepo
followed by tier reassignment) is cheap and worth running:

- After any major feature ships (scan for resolved TODOs to delete)
- Before each quarterly planning cycle (re-tier; demote stale items to
  Tier 5 or remove)
- Whenever the file grows past ~600 lines (signals stale entries
  accumulating)

> **This file is still several times that trigger**, even after the 2026-09-22 grooming
> pass. The growth is mostly § Manual Operational Follow-ups and the skill-followups
> block, which are append-only by design and have no delete step that anyone runs. Three
> things reduce it, and none is deleting content wholesale:
>
> 1. **Work the ops checklist down.** A completed follow-up is **deleted**, not ticked and
>    left in place. Roughly a third of what the 2026-09-22 pass removed was `[x]` entries
>    that had been sitting done for weeks.
> 2. **Let new deferrals land in GitHub issues** rather than here.
> 3. **Merge before appending.** The same pass found ~10 pairs of entries describing one
>    job under two dates — a digest scheduler written up twice, two halves of one Play RTDN
>    consumer, four per-release Android note reminders. A skill appending a follow-up should
>    grep for the file it names first.
>
> One mechanical hazard worth knowing: an appender that searches for the
> `skill-followups:end` marker can match a copy quoted elsewhere in this file rather than
> the real one, and silently write the entry into prose. That had happened and was repaired
> on 2026-09-22 — see the note in § When adding a Manual Operational Follow-up for why the
> marker names are spelled there without their comment delimiters.
