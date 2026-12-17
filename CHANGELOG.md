# Changelog

## 2.0.0 — unreleased

### Breaking

- remove the estimate/exact count modes; every settled count is the full one (T19)

### Added

- register the copy at session start only when no handler is registered
- copy claude-tui-dashboard v1.1.0's handler verbatim, marked temporary WET
- a pop-out behind the pane becomes a page in it, with back (T32)
- an open group says its items run largest first (T33)
- an agent's own rows run newest first (T30)
- a Conversation row opens the texts it counts, kept as they arrive (T20)
- an unrun skill shows its listing line from the API form and says it is the static number (T29)
- list documents and the Turns tab say which end is newest (T27)
- mark items a press opens with ▸/▾, the rest stay dim · (T25)
- say where a pop-out went when it opens behind the pane (T26)
- frame each viewport's body and indent it under its row (T21, T28)
- drop the [−]/[+] control; the ▾ marker toggles (T22)

### Fixed

- double typographic quotes too; test the whole wrapper; harness tests hold off Windows (review round 2)
- prove absence before registering, keep no backup of ours, skip -p runs (review round 1)
- log a refused back-scroll, keep the row in view, count no empty row (review round 2 nits)
- the order title counts drawn entries, not raw rows (T30 review)
- the order note shows only where it fits whole (T33 review)
- the page starts at its top, back scrolls to its viewport, a reopen drops it (T32 review)
- a category first listed mid-turn counts as moved; the header reads the kept total (review round 4)
- keep the full breakdown mid-turn only while static rows hold still (T19 review round 3)
- keep listing rows as stored; pin T20's live read and compaction order (review round 2)
- mid-turn summary counts keep the last full count's static items (T19 review)
- review round 1 — column wrapper, one-row foot, tests that prove the frame
