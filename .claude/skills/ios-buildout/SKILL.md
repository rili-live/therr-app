---
name: ios-buildout
description: Continue the iOS buildout (tracking issue #3209, docs/IOS_BUILDOUT_PLAN.md) — getting the iOS app building again after the RN 0.86.3 upgrade, Therr first on general, then Friends with Habits on niche/HABITS-general, then Apple Developer / App Store. Reads the plan and the live state of tickets IOS-01..IOS-20 from GitHub, checks what this machine can do (Linux cloud session, Mac with Xcode, attached iPhone), picks the next unblocked ticket in plan order that fits the machine and the branch, works it, then keeps the plan's status table, build log and decisions table and the GitHub issues true. Use when asked to continue, resume or make progress on the iOS work, the iOS plan or #3209, or to say where it stands.
user-invocable: true
allowed-tools: Bash(git*), Bash(gh api*), Bash(uname*), Bash(sw_vers*), Bash(xcodebuild*), Bash(xcrun*), Bash(xcode-select*), Bash(pod*), Bash(bundle*), Bash(ruby*), Bash(node*), Bash(npm*), Bash(ls*), Bash(grep*), Bash(command*), Read, Edit, Write, Glob, Grep, AskUserQuestion
argument-hint: [status | next | IOS-NN | #NNNN] [--dry-run]
---

# iOS Buildout

Drives the plan in **`docs/IOS_BUILDOUT_PLAN.md`** forward one ticket at a time. The plan
holds:
- the audit
- ticket order (**After**) and machine requirements (**Needs**)
- the build log and the decisions table

The tickets are the 20 sub-issues of **#3209**. This skill adds no knowledge of its own about
the work; it keeps the session in step with those two records.

The reason it exists: `/work-plan` ranks every open item in the repo against every other, so
it has no idea that IOS-05 must come before IOS-13, or that a Linux cloud session cannot run
Xcode. This skill knows both.

## Arguments

| Argument | Effect |
|---|---|
| _(none)_ or `next` | Report status, pick the next ticket this session can do, propose it, start on approval |
| `status` | Report only: phase table with live state, what is next, what is waiting on the user. No edits |
| `IOS-NN` or `#NNNN` | Work that ticket. Warn, and ask before going ahead, if its **After** tickets are still open or this machine lacks its **Needs** |
| `--dry-run` | Propose and stop, even if approved |

---

## Step 1: Read the plan, then the live ticket state

Read `docs/IOS_BUILDOUT_PLAN.md` in full. Its tables give each ticket's branch (`G` / `H`),
**Needs** and **After**. Its § Decisions table says which choices are still blank. Its
§ Build log says what has already been fixed. Do not work from memory of an earlier session.

Then read the live state from GitHub. Use `gh api` REST, never `gh issue …`: GraphQL is
refused in cloud sessions (see `/work-plan` § Talking to GitHub).

```bash
R=repos/rili-live/therr-app
gh api -X GET $R/issues/3209/sub_issues -f per_page=100 \
  --jq '.[] | "\(.number)\t\(.state)\t\(.title)"'
```

**GitHub is the authority on open or closed; the plan is the authority on everything else.**
- An issue closed on GitHub but `☐` in the plan: the plan is stale. Set it to `☑` as part of
  this run's edits.
- An issue open on GitHub but `☑` in the plan: someone ticked the table early. Read the
  issue's `## Acceptance` and comments before believing either.
- `◐` means a session started the ticket and did not finish. Read the issue's latest
  comment for where it stopped.

Fetch the body of a ticket (`gh api $R/issues/<n> --jq .body`) only once it is shortlisted.
Twenty bodies is a lot of context for one pick.

## Step 2: What can this session do?

Run in parallel:

```bash
uname -s
command -v xcodebuild && xcodebuild -version
xcrun simctl list devices available 2>/dev/null | grep -m3 -E 'iPhone'
xcrun xctrace list devices 2>/dev/null | grep -v Simulator | grep -m3 -iE 'iphone'   # a cabled/paired device
command -v pod; command -v bundle
git branch --show-current
git fetch -q origin general niche/HABITS-general
```

Classify the session:

| Session | Can take tickets whose Needs are |
|---|---|
| Linux (cloud session, CI box) | `any`, and the "write" half of "any to write; mac to verify" |
| macOS with Xcode and a simulator | `any`, `mac` |
| macOS plus a physical iPhone | `any`, `mac`, `device` |
| any of the above | `account`, `human`, `decision` only **with the user**: these are questions and checklists for them, never something to do alone |

**A cloud session that has the user's Mac attached** (this session lists an attached machine)
can run the Mac steps there. Run each command with that machine as the host, not here.
Without one, the Mac tickets are simply not this session's. Say so, and offer either the
`any` tickets, or the user opening the session on their Mac. Do not try to stand in for Xcode
on Linux (no `xcodebuild` shims, no claiming a build passed that never ran).

## Step 3: Pick the ticket

Candidates are open tickets where all of the following hold:

1. **After is satisfied.** Every ticket it names is closed on GitHub. Two special entries:
   - **"general merged into niche"** (IOS-11): satisfied when
     `git diff --stat origin/niche/HABITS-general...origin/general -- TherrMobile/ios TherrMobile/package.json`
     is empty, meaning the niche branch already has general's iOS work. If it is not empty,
     the next step is that merge, done with `/split-branch-prs` and followed by
     `/split-branch-prs verify-brand`. It is not a ticket.
   - **"real APNs: IOS-17"** gates only the real-APNs half of IOS-09. The simulator half
     can go ahead.
2. **Needs fits the session** (Step 2).
3. **Branch fits.** `G` tickets go on `general` or a feature branch cut from it. `H` tickets
   go on `niche/HABITS-general`. On the wrong branch, propose switching (see root `CLAUDE.md`
   § Branch Awareness); never do `G` work on the niche branch. Mixed tickets (`H + G`,
   `G (+H)`) split per `/split-branch-prs`: the `general` half first.

Among the candidates, take the **lowest-numbered** one. The numbering follows the critical
path (IOS-01 → 03 → 05 unblocks almost everything). One exception: if a ticket is already `◐`,
finish it before starting another.

If the ticket carries `decision` and its row in § Decisions is still blank, **the decision is
the first step**. Ask it with `AskUserQuestion`, with the plan's recommendation as the first
option, marked "(Recommended)". Record the answer, the date and a one-line reason in
§ Decisions before writing any code.

If nothing qualifies, say why in one line per blocker. Typical blockers:
- everything left needs a Mac
- the next ticket is waiting on IOS-17 (the Apple account)
- a decision is waiting on the user

Then list what the user can do to unblock it. That is a complete, useful run. Do not reach for
a ticket out of order to have something to do.

## Step 4: Propose

```
iOS buildout — <branch> · <Linux | macOS + Xcode <ver> | macOS + device>

Phase 0  ☑☑   Phase 1  ☑◐☐☐☐   Phase 1b ☐☐   Phase 1c ☐
Phase 2  ☐☐☐  Phase 2b ☐☐☐     Phase 3  ☐☐☐☐       (live from #3209)

Next: IOS-NN (#NNNN) — <title>
  Branch:  <G → this branch | H → switch to niche/HABITS-general>
  Needs:   <from plan> — <fits this session | half fits: write now, verify on Mac>
  Done when: <the issue's ## Acceptance boxes this session can tick>
  Not this session: <boxes that need a Mac / device / account, if any>

Waiting on you:
  - <decision or account/human step, one line each, max 3>
```

Under `status` or `--dry-run`, stop here. Otherwise ask for approval, as `/work-plan` does,
and start only on a yes.

## Step 5: Work the ticket

Read the issue body in full first. `## Where` names the files, and `## Acceptance` is the
definition of done. Then follow the repo's normal rules (root and `TherrMobile/CLAUDE.md`).
The iOS-specific ones:

- **Record every native fix in the plan's § Build log** as you make it: date, pod or file,
  the error as Xcode printed it, the fix, and the ticket. That log is what makes IOS-13 and
  the next RN upgrade quick. A fix that is not in it gets rediscovered.
- **Commit `ios/Podfile.lock`, never `ios/Pods/`.** Run `pod install` through `bundle exec`
  once IOS-01 has landed the Gemfile. Re-run `pod install` on each branch rather than
  resolving a lockfile conflict by hand.
- **Never commit secrets or personal settings:**
  - `GoogleService-Info.plist` (gitignored; vault in `_bin/firebase/<brand>/`)
  - `.env`
  - a `DEVELOPMENT_TEAM` in the Debug configuration
  - a personal LAN IP
- **Brand identity stays on `niche/HABITS-general`:** bundle id, display name, entitlements
  domains, usage-string copy, icons and iOS version numbers.
- **After a dependency or pod change**, run `/mobile-dep-guard`. **After any change under
  `TherrMobile/main/**`**, run `/mobile-crash-guard` and the mobile tsc baseline
  (`npm run pr:tsc-baseline:mobile`).
- **On Linux, write but do not claim.** Code written for a "mac to verify" ticket (for
  example the IOS-04 AppDelegate) has never been compiled. Say that in the commit message
  and the issue comment, leave the build-dependent acceptance boxes unticked, and set the
  plan's status to `◐`, not `☑`.
- **Out-of-scope findings** go to `/github-issues defer` in one line. If they belong to a
  later IOS ticket, comment on that ticket instead, so the plan's ticket stays the one
  record.

## Step 6: Leave both records true

After `quality-check` (and the build, where the ticket has one) passes, and only for
committed work:

1. **The plan:**
   - status cell `☑` or `◐`
   - § Build log rows added
   - § Decisions row filled where one was made
   - § Local iOS quickstart corrected if this ticket changed the setup steps (IOS-01/02/08)
   - **Needs** or **After** adjusted if the work showed them to be wrong

   These edits land in the same commit as the work, or in the very next one.
2. **The issue**, through `gh api` (command forms in `/work-plan` § Talking to GitHub). Every
   body and comment ends with the `/github-issues` attribution footer.
   - All acceptance boxes met **and the commit is on the ticket's branch:** comment with the
     commit and branch, then close with `state_reason=completed`.
   - Some boxes met: tick those boxes in the body, comment saying what remains and what
     machine it needs, and leave the issue open.
   - **A `G` ticket is not closed by a commit that exists only on `niche/HABITS-general`.**
     Only `general` deploys (root `CLAUDE.md` § Deployment reality).
3. **The backlog.** `docs/WORK_IN_PROGRESS.md` § iOS buildout (#3209) holds the steps only a
   person can do. Five older iOS bullets elsewhere end in a `→ … IOS-NN (#NNNN) … § iOS buildout`
   pointer; find them with `grep -n '§ iOS buildout' docs/WORK_IN_PROGRESS.md`. When a ticket
   closes, delete a bullet that points only at it, or trim the pointer when the bullet names
   more than one ticket.
4. **When the last ticket closes,** close #3209 with a comment summarizing the phases, and
   mark the plan complete at its top.

Report in one block:

```
Closed:   #<n> IOS-NN <title> — <sha> on <branch>
Advanced: #<n> IOS-NN — <what is done> / <what remains, and on what machine>
Plan:     status <IOS-NN ☐→☑>, build log +<k>, decision <name> recorded
Next:     IOS-NN — <needs>   (or: blocked on <x>; you can unblock it by <y>)
```

## Rules

- **The plan and #3209 are the only records.** Do not start a parallel checklist in a
  daily log, a new doc or a fresh issue.
- **One ticket per run**, two if the second is small and its **After** is the first. The
  plan's order exists because the early tickets unblock the rest.
- **Never mark a build-dependent box done without the build.** "It should compile" is the
  state this whole plan exists to end.
- **Decisions belong to the user.** Recommend, record, then build. Never silently pick the
  recommendation.
- **Account and console steps belong to the user.** IOS-17 and IOS-20 are checklists to walk
  them through. Never ask them to paste a key, certificate or password into the chat.
