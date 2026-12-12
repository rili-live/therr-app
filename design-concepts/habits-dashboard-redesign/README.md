# Friends With Habits — Habits Dashboard Redesign Mockups

> **Status:** Approved design, partly built.
>
> These are the approved mockups for the Habits dashboard redesign (December 2026).
> They are reference images for the GitHub issues that build the rest of the design.
> Nothing here is wired into the app or the build.

The mockups were drawn as a phone-sized (390×844) design canvas and exported as PNGs. They
show layout, copy and states. Colors follow the app's existing purple palette, but the exact
values, spacing and type sizes come from `TherrMobile/main/styles/habits`, not from these
images. Habit names, people and counts are examples.

## Screens

| File | Screen | What it shows |
|---|---|---|
| [`1-habits-todo.png`](./1-habits-todo.png) | Habits · To do | Greeting with streak and league on one line; the today ring; Pacts button with invite badge; pact invite card; TODAY label with date; To do · Done · All filter with a count pill; compact habit cards with inline Check in, weekly progress segments and the at-risk outline; **New habit** button |
| [`2-habits-done.png`](./2-habits-done.png) | Habits · Done | Done filter selected; compact done rows with Undo; a card naming what's left and the habit closest to slipping |
| [`3-pact-invites.png`](./3-pact-invites.png) | Pacts view | *Needs your answer*, with the how often / starts / members strip and Decline / Join pact; *Waiting on friends* as compact rows with Nudge / Cancel |
| [`4-habits-all-done.png`](./4-habits-all-done.png) | Habits · all done | "All done today!"; the chameleon in the ring's place; every habit under Done |
| [`all-screens.png`](./all-screens.png) | All four | Side by side, for an overview |

![All four screens side by side: To do, Done, Pacts view, all done](./all-screens.png)

<table>
<tr>
<td><img src="./1-habits-todo.png" width="240" alt="Habits, To do"></td>
<td><img src="./2-habits-done.png" width="240" alt="Habits, Done"></td>
</tr>
<tr>
<td align="center">1 · Habits · To do</td>
<td align="center">2 · Habits · Done</td>
</tr>
<tr>
<td><img src="./3-pact-invites.png" width="240" alt="Pacts view"></td>
<td><img src="./4-habits-all-done.png" width="240" alt="Habits, all done"></td>
</tr>
<tr>
<td align="center">3 · Pacts view</td>
<td align="center">4 · Habits · all done</td>
</tr>
</table>

The chameleon in screen 4 is a stand-in drawing. The app uses its own `PixelChameleon` sprite
(`TherrMobile/main/components/HabitCompanion/`) at the user's growth stage.

## What has been built

Built in #3452:

- the To do · Done · All filter
- the Pacts view
- the invite card
- the chameleon in the ring's place
- "All done today!"

The rest of the design is tracked in:

| Issue | Part of the design |
|---|---|
| #3445 | Streak and league on one line under the greeting |
| #3446 | Compact habit card with inline Check in and weekly progress |
| #3447 | **New habit** instead of **New Pact** (habit vs pact naming rule) |
| #3456 | Filter count as a pill on the selected segment |
| #3457 | TODAY label with the local date above the filter |
| #3458 | Compact Done rows with check-in time and Undo |
| #3459 | Done tab card naming the habit closest to slipping |
| #3460 | Compact Pacts view rows for sent invites and all pacts |
| #3461 | How often / starts / members on invites to answer |
| #3462 | Who a habit is shared with, or waiting on, in the card subtitle |
| #3463 | Pacts button in the top header bar |

## Where the mockups differ from what shipped

- The mockups put the Pacts button in the top header. #3452 put it in the greeting row (#3463).
- The mockups show the Done filter selected automatically once the day is done. #3452 leaves
  the filter where the user put it, and To do shows an "All done for today" message instead.
- The mockups list "met early this week" habits under Done. #3452 lists only habits checked in
  today, so Done always matches the ring (#3451).
