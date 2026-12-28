# 2026-12-28

## January challenge (#3279)
- Live: `https://habits.therr.com/c/Hfe3Ai5ehMLj` ("No added sugar", Dec 28 - Jan 26, 50 seats, founder's personal account). Page, API and card answer 200.
- Play Console does not offer Promotional content for the app: that backlog item can be closed (not edited yet).
- Suspected: an uncached `/c/<token>/card.png` render (resvg WASM, about 8.7s) blocks the single client-web pod (100m CPU limit), so other pages time out. Seen on Dec 22 and Dec 28, both times while a card was rendering. Not confirmed with traces or a CPU graph.
- Open: test a join from a second account before posting; UTM format differs between WORK_IN_PROGRESS and HABITS_ACQUISITION_PLAN (using the plan's); client-web CPU limit.
