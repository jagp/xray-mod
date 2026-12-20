# Implementation Plan: xray-mod v2

Approved 2026-10-10. Renamed from context-lens to xray-mod the same day
(the old name collided with larsderidder/context-lens in this exact niche).
Status: T0–T8, T8b, T8c done; Checkpoint B passed 2026-11-28; narrow-pane fixes done; T8b accepted 2026-12-01 ("looks good, finish feature and move on"); T9 accepted 2026-12-01 ("finish it"), not live-checked; T10 accepted 2026-12-04 ("continue on forward with the merge"), live checks pending; T11 shipped by the reviewer 2026-12-05 (review 3: SHIP) and merged; T12 shipped (review 2: SHIP) and merged; T13 shipped (review 2: SHIP) and merged; T14 shipped (review 3: SHIP) and merged; T15 shipped (review 2: SHIP) and merged; T16 shipped (review 1: SHIP) and merged; T17 shipped (review 2: SHIP) and merged; the plan is done, a whole-repo review standing in for Checkpoint C; Checkpoint C (human review) replaced by a whole-repo reviewer pass at the end, the human part in OWNER-CHECKS; 2026-12-05 the owner delegated acceptance to a reviewer agent ("iterate with it until it gives your code a ship grade", brief in docs/REVIEW-BRIEF.md) and asked for the plan run through to a marketplace-ready 0.9.x without stopping; owner checks collect in docs/OWNER-CHECKS.md, held questions in docs/QUESTIONS.md. The whole-repo review graded develop BLOCK at c411fe4; its fixes (T18) went BLOCK → NEEDS-WORK ×2 → SHIP at 9472a84 and merged to develop at 8f12e61 (2026-12-05). Develop stands at the stop line: ready to become a plugin in the marketplace; the version bump (0.9.x), release and marketplace registration are the owner's.  Released as 1.0.0 (2026-12-06). Phase 7, the owner's post-1.0 feedback (T19–T29), recorded 2026-12-15, SHIP at 82076bb. Phase 8 (T30–T34), the answers to the held questions, built; review round 2 SHIP-WITH-FIXES, its nits fixed.

## Overview

Turn xray-mod from a readout into a context inspector. A two-column table
separates **static** overhead (listings, schemas, memory files: paid every
request) from **active** contributions (what each skill, tool and agent has
actually added to Messages), with every row drilling down to individual calls.
Leaves open in a reusable `Viewport` component. A **Turns** view adds a
per-turn ledger (what each turn and step added, with cache split) and
snapshots of the window at any past turn.

## Architecture decisions

- **Viewport is a `Client` surface module.** Panes scroll only as a whole
  (`$.ui.scroll` moves a site, not a box inside it), so a scrollable region in
  the pane needs a module holding its own offset. Content pages through its
  message port: `Client` props cap at 100k characters.
- **Attribution is a pure function** `classify(messages) → Contribution[]`
  over `$.session.messages()` (`toolUses` / `toolResults` per message;
  `{ agentId }` for a subagent), tested on fixture transcripts, then reconciled
  so the active total matches the engine's `Messages` row.
- **Counting mode** is a `countMode` setting plus an in-pane toggle, always
  signposted by a badge (`≈ estimate` / `exact · API`) and last-count time.
- **Jump-to-definition** goes through one `resolveHref(path, line, target)`
  chosen by a `jumpTarget` setting (default `claudectl`, the tui-dashboard's
  Explorer address; owner's call at Checkpoint B). `os` (a `file:///` URL)
  is built too; `vscode` is a declared stub that links as `os`. The settings panel is deferred.
- **Per-turn data** comes from `turn.start` / `turn.complete` brackets and
  `turn.step`, whose resolved response carries each request's `usage`
  (uncached / cache-write / cache-read input, output).
- **Risk first:** the two spikes precede any UI built on them.

## Task list

### Phase 0: Home
- [x] **T0 · Repo** (S). `git init` on `develop`, copy the mod from the
  session's dev-mods folder, `.gitignore` the engine-generated
  `.claude-plugin/types/`. Accept: `claude plugin validate` + tests pass from
  the repo path. Note: this session hot-reloads dev-mods only; test from the
  repo via `CLAUDE_CODE_PLUGIN_DIRS` or `--plugin-dir`.

### Phase 1: De-risk
- [x] **T1 · Viewport spike** (M). Minimal `Client`, fixed height, wheel/arrow
  scroll, copy button → port → `$.ui.copy`, offset survives a redraw.
  Accept: 500 lines scroll on desktop and terminal; copy works.
  Files: `hooks/viewport.tsx`, `hooks/register.tsx`, test.
- [x] **T2 · Attribution spike** (M). `classify()` sorts prompt, assistant
  text, per-tool call/result, skill body (message after a `Skill` call),
  reminders/attachments. Accept: fixtures (incl. the `Skill(plugin-authoring)`
  launch-then-body shape) classify correctly.
  Files: `hooks/attribution.ts`, `hooks/attribution.test.ts`, `fixtures/`.

**Checkpoint A:** human review of both spikes. Closed 2026-10-10 on partial
evidence, at the owner's call to move forward:
- Verified live: `/xrm` opens the pane; `/xray-mod-attribution` attributed
  real rows (`skill_listing` 29.0k, `edited_text_file`, Bash ×7, Grep ×1).
- Not yet verified live: the viewport demo's six checks (wheel routing,
  keys, collapse, copy, expand) and a skill-body row marked `~`.
- 2026-11-14: the six viewport checks pass live on the terminal (owner's
  check, not stress-tested). Desktop and the `~` skill-body row are still
  unverified. Found: `[⤢]` draws as `↙` in this terminal's font, and the
  `▾` marker reads as a button but isn't one (fix in T6).
- Findings: rows arrive through `session.append` with door, origin,
  `isMeta` and attachment name, so attribution builds incrementally; a
  skill body is an `isMeta` row with origin tool `Skill` right after the
  call's result; hidden injections (`skill_listing`, `edited_text_file`,
  `total_tokens_reminder`) are attributable; the whole skill list is
  re-injected into Messages mid-session (≈29k, after the cwd change).
- Proposed, not yet agreed: shrink T14 (the walk is already incremental);
  make "injection" a top-level table category; lower the skill-body risk.

### Phase 2: Two-column table
- [x] **T3 · Contribution model + reconcile** (S). Tree category → item →
  call; static from the breakdown, active from T2, scaled to `Messages`.
  Accept: columns sum to the /context total within 1%.
  Done: `hooks/contributions.ts`; live check summed 621.4k of 621.4k used.
  Deviation: active is scaled *down* only, never up. The tally starts when
  the mod loads, so scaling it up would inflate every item; the gap is its
  own row, "Before xray-mod loaded".
- [x] **T4 · Count toggle + signpost** (S–M). `countMode` setting, pane
  toggle, badge. Includes verifying whether a per-block token-count op exists;
  if not, "exact" = exact per category, items estimated, and the badge says so.
  Done: `userConfig.countMode` (`/config` picker) + `/xray-mod-count`; the
  pane toggle moves to T5. Found: no per-block count op for plugins, but a
  full breakdown counts each tool schema and memory file exactly, so the
  badge is per column (static `exact` | `≈ est.`, active always `≈ char÷4`, shortened from `≈ chars÷4` on feature/narrow-pane).
  Default `exact`, keeping the earlier choice of full counts after turns.
- [x] **T5 · Expandable table UI** (M). static / active / calls columns; row
  expand state in an atom.
  Done: the main pane draws the table (`hooks/table-view.ts`, shared with
  `/xray-mod-attribution`); group rows are buttons that open in the
  `expanded` atom; a `count:` button flips `countMode`. The pane rebuilds
  the table from a breakdown slice `measure()` stores in the snapshot
  (shape `snapshot-2`), never counting while drawing. Column badges follow
  the snapshot's own detail. Dropped: the per-category, memory, skills and
  MCP lists, and with them the per-row `+/-` deltas (the shift log keeps
  them). Live look in a real session not yet done.
  Follow-ups from the owner's first look (2026-11-15): an open list over 8
  items ends with a `▴` closing row; items draw with `·` so they don't read
  as openable (per-call drill-down is T11); the name column fits the pane;
  memory-file names link to the file (`claudectl://open`, terminal only).

### Phase 2b: Per-turn
- [x] **T5a · Turn ledger** (S–M). Per turn and per step: usage (uncached /
  write / read / out), contribution delta, tools, duration. Capped at N turns.
  Done: `hooks/ledger.ts` (pure) fed by `turn.start` / `turn.step` /
  `turn.complete`; state key `turns`, capped at 20; `/xray-mod-turns`
  prints the last 5. A step's "added" is the tally's growth to the next
  step's start (or the turn's end), so it counts the tool results it set
  off. Main loop only: subagent steps stay in the shift log.
  Live check 2026-11-27 (owner): a 6-step turn's last step added +170 (the
  final answer counted) and its input (413.8k) agreed with /context. The
  same turn showed a cold cache after a resume: step 0 wrote 379k.
- [x] **T5b · Turns view** (M). Window · Turns tabs, turn list, step table,
  drill-down into viewports.
  Done: `Window | Turns (n)` tabs (state key `tab`); Turns lists the ledger
  newest first, each title opening its step table, drawn from the same
  `ledger.ts` lines as `/xray-mod-turns`. Deferred: drill-down into
  viewports, which needs the finished viewport (T6).
- [x] **T5c · Turn snapshots + scrub** (M). Compact per-turn snapshot of the
  window composition; pick a past turn to see it in the two-column table.
  Done: `hooks/window-history.ts` (pure). The after-turn count (the
  `session.measure` hook) stores the *built* table for the ledger's newest
  turn, bound when queued, in state key `windows` (shape `windows-1`; capped
  and pruned with the ledger). The Window tab's scrub bar steps
  `◂ older` / `newer ▸` / `live` (state key `scrub`), and an open turn in
  Turns has `window at this turn`. A past turn draws its own header, badges
  and table under a label led by `past` (`past · running` while the ledger
  has it unfinished); the Turns tab's header always shows the live window.
  Deviations: items are capped at 20 per group, the rest folded into one
  `… N more` row (sums kept); a test holds 20 crowded turns under 300 KB.
  Deferred rows and the shift log are live only. Only the after-turn count
  files a window, not each step. A main-loop compaction seals completed
  turns, so a later count can't refile one as compacted.
  Known gaps: an after-turn count that lands after the next turn starts
  (a queued prompt) files under the new turn, leaving the old one without
  a window. If a compaction itself raises a context `session.measure`
  before the mod's compaction hook resumes, the newest turn is refiled as
  compacted before it is sealed (the engine types don't say whether it
  does). Event ordering was proved in the test kit only; not live-checked
  (carry to Checkpoint B).

**Checkpoint B:** table matches /context; toggle visible; turn ledger agrees
with per-step usage; human review.
Owner's live review, 2026-11-27 (partial; terminal, narrow pane ~35 cols):
- T6 step viewport opens on the step's own rows. Lines cut at the right
  edge without wrapping (the step table, turn titles, the viewport title
  `▾ s… [-] [open] [copy]`), and the wheel scrolls vertically only, so the
  cut columns can't be reached.
- Narrow pane, "technically accurate, but with issues": the
  `autocompact at …` text wraps one word per row beside the count button
  (the unfitted row noted under T6); the header and step-table head lose
  their right side; the tabs draw touching (`[ Window ][ Turns (2) ]`).
- Page buttons not seen (expected on the terminal, which draws the
  `Client` with no page buttons; the fallback pages only a long document).
- T7 pop-out: first reported as not observed (no second pane, no toast).
  A later screenshot of the Shifts `[open]` shows it working: the pop-out
  opens as a second tab (`Context | shifts`) in the same pane frame, not
  docked beside it, with `[ close ][ copy ]` and the whole 12-entry log.
  So it was likely missed, not missing. Then confirmed (2026-11-28):
  Escape closes it, `[ close ]` closes it, and a step viewport's `[open]`
  opens its own tab. T7 passes; the close/copy buttons draw touching.
- Wide pane (~75 cols) draws cleanly, except the badge row runs together
  (`≈ est.≈ chars÷4`: a 9-wide badge in a 9-wide cell) and the tabs touch.
- Owner's call for cut lines: scroll sideways, ideally shift+wheel. The
  engine's `ui.scroll` carries vertical `by` and no modifiers, and a
  `Client`'s pointer events carry no wheel, so shift+wheel can't reach a
  mod on this build; a `Client` gets drag and (focused) left/right keys.
  Owner chose both (2026-11-28): drag to pan and ←/→ keys, which means
  moving the cut lines into a `Client`, as T8b does for the table.
  Viewport part done (feature/pan-client): a viewport's cut rows (code,
  fenced lines) keep their whole line hook-side and pan together; ←/→
  pan `PAN_STEP` (8) once a click focuses the viewport, and a drag on
  its body pans with the pointer. Wrapped text and the title row never
  pan. Owner live-checked 2026-11-28 in the viewport demo: "both work"
  (keys and drag). Turns tab, owner's call 2026-11-28 ("Pan them too"):
  turn titles, step lines, the step head, note and total now draw in
  `lines.tsx` Clients, one block above the open step viewport and one
  below (a `Client` can't hold another), sharing one pan column (the
  `linesPan` atom) clamped to the whole table's reach. A click on a line
  runs its press (`linePresses`), a drag pans, ←/→ pan once a click
  focuses a block. Mobile, vscode and a faulted Client keep the cut
  Buttons. "window at this turn" stays a Button. Owner live-checked 2026-11-28:
  "all pass" (row clicks, drag, ←/→, both blocks together).
  Still open from the owner's list: the viewport's own title row is cut
  (by design, T6: the title gives way first so `[−] [open] [copy]` stay
  on the row clicks are tested on). How it should read instead is the
  owner's call (queued in Todoist 2026-11-28); any second row changes
  the Client's height, its `y === 0` hit test and `stepBodyTop`.
- Narrow-pane layout fixes (feature/narrow-pane, 2026-11-28, not yet
  live-checked): the autocompact text is fitted by hand
  (`display.ts#autocompactText`) to the room the count button's
  `[ label ]` frame and a one-cell gap leave: `autocompact at 967.0k`,
  else `auto 967.0k`, else nothing (never cut inside the number; at ~35
  columns it reads `auto 967.0k`); `truncate-end` + `maxLines={1}` stay
  as the backstop where a button isn't measured in cells (a phone wraps a
  cut without `maxLines`); the tabs, the scrub buttons and the pop-out's close/copy are a
  cell apart (`gap={1}`); the active badge reads `≈ char÷4` (8 wide, so
  a space stays before it in its 9-wide cell); deferred rows sit on the
  table's grid (`table-view.ts#deferredLine`), their tokens under the
  static column, cut to the pane.
  The viewport fallback's button row (the normal path on mobile and
  vscode, which draw no Client; on the terminal a faulted Client) is a
  cell apart too; with five buttons it runs 52 cells as terminal frames,
  so a 35-column pane overflows it (no `flexWrap`; left as is). Calls made
  for the owner: the wide row drops its old ` · ` separator (the gap
  stands in for it), and below the short form the threshold is left out,
  not shown bare (a lone `967.0k` beside `count: …` reads as the count).
  Evaluated (Fable): round 1 FIX-THEN-SHIP, round 2 SHIP. Zero-slack rows
  on the terminal: exact at 38 columns, estimate at 41 (a button painted
  a cell wider would cut the text). Live-only: how the terminal paints the
  autocompact row and the gaps (desktop/vscode draw `xs` only between
  gapless Buttons, so native spacing may look different), the glyph
  widths of `≈ ÷ □ ◂ ▸`, a phone at accessibility text sizes (lifts
  `maxLines`).
- Row 3 (ledger vs per-step usage), 2026-11-28: passes. The header
  (196.2k) equals /context's total; in a 6-step turn each step's cache
  read equals the step before's whole input (uncached + write + read),
  within 0.1k: 183.8→183.9, 185.1→185.0, 187.2→187.3, 188.4, 190.0.
- Rows 1–2 (table vs /context; count toggle), 2026-11-28: pass. The
  toggle shows, flips and reloads the mod. Same-moment Window tab, in
  estimate mode, against /context: Skills 49.9k, MCP 1.2k, Memory 4.3k,
  Agents 2.9k equal; the active column sums to 106.1k = /context's
  Messages. The rest differ by exactly what the shift log's exact↔estimate
  entries measured: System tools +533 and MCP server instructions +312
  (40.9k vs 40.0k), deferred MCP tools +9.8k (454.3k vs 444.5k),
  deferred system tools +688 (36.4k vs 35.8k); so the header reads 205.3k
  against 204.3k. Exact mode matches /context; estimate is labelled `≈ est.`.
- Row 4 (scrub), 2026-11-28: passes, "no issue": older / newer / live
  step through past turns; the oldest-turn button shift (audit finding 1)
  didn't trip the owner.
- Row 5 (queued prompt), 2026-11-28: passes. A prompt queued during a
  file-read turn; both turns offer `window at this turn`. The known
  T5c gap did not fire this time (one trial: a race, not proof it's gone).
- T8 links and T8c wheel, 2026-11-28: pass. Owner ratified T8's default
  call the other way: "change it to claudectl" (plugin.json default now
  `claudectl`; `os` stays selectable). Title-bar link deferral: resolved 2026-11-28,
  owner: "move it" (to T10; T10 kept it out of the title bar: see T10's calls).
- Row 6 passes (2026-11-28, owner's /compact, his word "pass"): the last turn before
  compaction kept its pre-compaction window; the compaction was not filed against it.
  All six rows plus T7, T8 links and T8c pass: Checkpoint B is done.

### Phase 3: Viewport, finished
- [x] **T6 · Viewport** (M). text / code / markdown modes, gutter,
  collapse/expand, port paging, mobile fallback. Also picks up T5b's
  deferred part: a step row opens a viewport on what that step added.
  Done: `hooks/viewport-layout.ts` (pure) lays a document of sections out
  into one-row rows: code cut and numbered, text and markdown wrapped,
  markdown with bold headings, `•` bullets, dim fences and quotes.
  `hooks/viewport-host.ts` caches each open viewport's layout per width;
  a scroll or toggle intent is answered with the next slice (`{ props }`)
  and stored. The `▾`/`▸` marker toggles. Mobile and vscode (no `Client`)
  draw the slice as rows with page, collapse and copy buttons (the old
  fallback never drew: `'Client' in elements` holds on mobile too). In
  Turns, a step line opens one viewport (state key `stepView`) on that
  step's rows, read with `$.session.messages({ after })` between anchors
  the ledger now keeps (`startUuid` per step, `endUuid` per turn, from the
  stored row's uuid); the wheel over it scrolls it.
  Deviations: `[⤢]` is dropped until T7 (Checkpoint A said fix it in T6;
  its only job was a toast). A step's "added" counts injections the
  transcript doesn't list, so the viewport may show less; a note says so.
  The demo command stays, now a fixture for the three modes.
  Evaluator round 1 (FIX-THEN-SHIP), fixed: a step cuts at its listed end
  anchor (length subtraction only when unlisted); another loop's rows
  (`agentId`) are never anchors; each step opens at its own top; the
  wheel spans only a short document's drawn rows; a compaction drops the
  cached step; a never-completed turn's last step ends at the next turn's
  first step; Turns rows are built only on that tab; the title row fits
  narrow widths (title cut, then range, controls kept); a `ui.fault` on a
  viewport Client switches it to the plain fallback; `\r\n` splits lines;
  the fallback's toggle is a word and pages only a long document.
  Round 2 (FIX-THEN-SHIP), fixed: the wheel's pane offset is seeded from
  each draw's `scroll.offset` (it was lost on a reload and stale after an
  engine clamp); reopening a step reads it again, so a momentary deny
  shows "gone" only until then; the fallback title fits the whole row.
  Known gaps: engine anchoring ("listed or not") is stubbed in the test
  kit, so the step cut needs a live check; the autocompact/count row was
  not width-fitted (its Button's frame can't be measured), so at very
  narrow widths the wheel's row count could be off by one (fixed on
  feature/narrow-pane: the text is fitted by hand, display.ts#autocompactText); the `ui.fault`
  path is untested (the test kit can't raise one). Not live-checked.
- [x] **T7 · Pop-out** (S). Expand opens a pane of its own; native scroll,
  Escape closes.
  Done: an `[open]` title control (`popout` intent; ASCII, since `⤢`
  draws as `↙` here) and an `open` fallback button keep the viewport's
  document and open pane `xray-mod-view` with `focus` and `closeOnEscape`.
  The pane lays the document out at its own width as plain rows, so the
  pane scrolls it, within an 80k-character / 2000-row budget, each row
  costed at 80 (measured near 32 once false style props are left out; the
  engine refuses a tree past 100,000 serialized characters); the rest are
  in the pane's own copy. Evaluated over 3 rounds (Fable): SHIP. It draws its own close and copy buttons: by the docs a
  focus request is refused while the person holds the main pane (the
  [open] click), so Escape may first hand the keys back, and closes the
  pop-out only at an idle, empty prompt. One pop-out at a time: another
  replaces it (the `popout` atom redraws an open pane); a pane the
  surface won't place toasts its reason; a close drops the document
  (module memory: the count button closes the pop-out before it reloads
  the module; any other reload leaves it saying "Nothing popped out").
  The title bar's narrowest fit is now 21 columns.
  Not checkable in the test kit (needs a live look): Escape and the close
  mark closing it (the person's ui.close), whether a click relayed through
  the Client counts as the person's ask (placement under 144 columns),
  whether the focus request is refused, and what the main pane does while
  the pop-out shows.
- [x] **T8 · Jump-to-definition stub** (S). `resolveHref` + `jumpTarget`
  (default `claudectl` since Checkpoint B; title-bar link moved to T10, which kept it a row under the viewport: see T10's calls). Started early: `display.ts#sourceHref`
  builds the tui-dashboard's `claudectl://open/...` address (else `file://`)
  and memory-file rows use it. Skills and agents need their file found
  first (T10, T13).
  Done: `display.ts#resolveHref(path, line, target)` replaces `sourceHref`;
  `jumpTarget` (plugin.json userConfig: `os` | `claudectl` | `vscode`,
  default `os`) is read like `countMode`, an unknown value meaning `os`.
  `os` is a file URL with a Windows drive kept (`file:///C:/…`);
  `claudectl` is the old address (Windows paths; else as `os`); `vscode`
  links as `os` until built. No built target takes `line` (a file URL has
  no place for one).
  Decisions (owner to ratify): the default follows this plan, so on this
  machine memory-file links change from Explorer (`claudectl://`, an owner
  follow-up of 2026-11-15) to `file:///`, which opens the file in its
  default app, and which VS Code's integrated terminal turns into Quick
  Open (why the tui-dashboard built `claudectl://`); setting
  `jumpTarget: claudectl` restores them. Resolved 2026-11-28 at
  Checkpoint B: the owner chose claudectl ("change it to claudectl"),
  now the default. The title-bar
  link moves to T10 (owner, 2026-11-28: "move it"): no viewport document has a source file yet
  (the demo, a step, a note), and a link would widen the title row's
  21-column floor and draw plain on desktop (non-`https:`).
- [x] **T8b · Resizable columns** (M). Drag a column divider, as the pane's
  own left wall drags. Pane rows only take presses; a drag (pointer down,
  move, up) reaches a `Client` region alone, so the table moves into a
  `Client` like the viewport. Do after T6. Held for Checkpoint B
  (2026-11-27): it rewrites the table that review looks at.
  Acceptance (from the narrow-pane review): every table row and both
  heading lines are reachable or fitted at 35 columns
  (`fitLabelWidth`'s 20 floor makes them 38 wide today), and the
  narrow-pane fixes (deferred grid, badge width, gaps) and memory-file
  links survive the move.
  Design (settled 2026-11-28, before building):
  - No second Client: the Window table (both heading lines, the group,
    item and closing rows, the sum line, the deferred rows) is drawn as
    `LineSpec[]` through `register.tsx#drawLines`, split into blocks as the
    Turns tab is (a Client can't hold a Client). The split point is where
    T9+ will put a leaf viewport between two blocks; leaves aren't built now.
  - One stored value: the name column's width (atom `labelWidth`, `null`
    = auto = `table-view.ts#fitLabelWidth`), clamped to 8..60 when drawn.
    Both number cells stay 9 wide (the badge fix needs it), so only the
    name|static divider resizes (a call for the owner).
  - Gestures (`lines-model.ts#pointerStep`): a click (down, up, no move)
    is the row's press; a drag that starts on the divider cell (the hit
    test adds the pan column; the divider comes in as `divider` on
    LinesProps) resizes, the width measured from the drag's start as
    `dragTarget` measures a pan; a drag anywhere else, and ←/→, pan. A
    click on the divider (no move) returns the width to auto.
  - The pan is clamped when drawn, as the width is: the pane's width and
    the table's reach change under the stored values. The table pans in a
    state key of its own (`tablePan`), not the Turns tab's `linesPan`.
  - Pane-only marks stay out of `table-view.ts`, which
    `/xray-mod-attribution` shares; `table-view.ts` takes a width, not pane state.
  - Press ids are today's Button keys (`skill`, `agent#close`, …), so the
    mobile, vscode and faulted-Client fallback keeps its keys.
  - Memory-file links: the docs don't say whether a `Link` drawn inside a
    Client that binds `onPointer` still opens on the terminal (a Client
    holds the pointer from down to up), so memory-file item rows stay
    today's pane rows (the name a Link, terminal only) between two blocks.
    They don't pan until T9 re-homes the link; the same open question kept
    T10's link out of the viewport's title bar (LIVE-ONLY; T10's calls).
  Done (feature/resizable-columns): built as designed. `register.tsx`
  draws the Window table as items through `drawBlocks` (the Turns tab's
  block splitting, lifted out so both tabs share it) under the Client key
  prefix `lines/table/`; `ui.message` sends those blocks' pans to
  `tablePan` and their `width` posts to `labelWidth`
  (`table-view.ts#labelWidthFor`: null is auto, else held to 8..60,
  `clampLabelWidth`). `lines-model.ts#pointerStep` takes the `divider`
  and the new `width` intent. `linePresses` is now emptied on every
  draw of either tab, just before that tab fills it (it was emptied on
  Turns draws only), so no press is left from the other tab. Tests read the table through `lines.kit.ts`
  (`drawnText` now joins what the lines Clients drew, so a "not drawn"
  check can't pass by looking past a Client; `pressRow` for the table's
  presses); `shift-log.harness.test.ts` counts viewports only.
  Calls made for the owner:
  - Only the name|static divider resizes: both number cells stay 9 wide.
  - The divider cell is the static column's first (at the name width),
    on every table line, and the title line marks it with `│` (a mark
    drawn in the pane only, where the table is a Client). A click there
    returns the width to auto instead of pressing the row.
  - Mobile, vscode and a faulted Client draw at the pane's fit
    (`fitLabelWidth`), ignoring a stored width, since nothing there can
    drag or reset it. Their rows are today's Buttons and keys. The sum
    line is still a wrapping Text there (so a phone keeps the "active
    scaled" note); the other lines are cut to the pane (`fitLine`) as the
    Turns fallback cuts, which changes nothing at 46 columns and up
    (the fitted rows fit) but, below that, cuts a row with `…` where it
    used to be left to the surface (a deviation from "fallback unchanged").
  Deviation from the acceptance: at 35 columns a memory-file row is
  38 cells at the auto width and doesn't pan (it stays a pane row,
  above), so its number tail is cut on the terminal unless the name
  column is dragged to 17 or less (marker and name fill the name column,
  then 18 cells of numbers: by arithmetic, not tested); its name and link
  always show. Every other table line and both heading lines pan into
  view (tested).
  Not live-checked: the drag on the divider and the `│` glyph on a real
  terminal and desktop; whether a resize drag feels right at one cell's
  target; the memory rows' misalignment with a panned table (they draw
  unpanned); the deferred rows inside the Client on a real surface.
  Accepted 2026-12-01 (owner: "looks good, finish feature and move on"):
  the three calls above stand, and the branch merges.
- [x] **T8c · Scrollable shift log** (S). The log holds its last 12 entries
  in a viewport of its own instead of scrolling with the whole pane. After T6.
  Done: on the live Window tab the log is a 6-row viewport (key `shifts`,
  `display.ts#shiftDocument`), newest first, with the viewport's collapse,
  copy and pop-out; a past window and an empty log draw none. The main
  pane's one wheel hook picks the viewport by tab; the log is the pane's
  last thing, so its body is found from the tree's bottom (`contentRows`)
  rather than by counting the rows above it (tests pin its exact six rows
  on the terminal, a scrolled pane and the mobile fallback). A new shift
  returns the log to its top; a log that fits leaves the wheel to the
  pane (any viewport now does). A subagent's shift no longer draws dim
  (a section has no per-row style); its cause names it.
  Not live-checked: the wheel's bottom anchor on real surfaces.

### Phase 4: Drill-down leaves
- [x] **T9 · Memory files** (S). File text via `$.fs.read`, source link.
  Done (feature/memory-files): in the live window a memory file's table
  row is a line now (it pans with the table, which closes T8b's 35-column
  deviation: tested), and its press opens the file's text in a viewport
  beneath it (key `memory`, 12 rows; one file at a time, the `memoryView`
  atom; `register.tsx#readMemory`, `display.ts#memoryDocument`). The
  text is module memory (the viewport cache), never state; one read takes
  at most 256 KiB, a longer file ending in a "cut at" note; a read that
  fails draws "Can't read it". The document is laid out again when the
  file's counted tokens or the width change, and a reopen reads afresh.
  On the terminal a row under the viewport links to the file (`open the
  file:`, per jumpTarget), a pane row outside any Client. The wheel tries
  the memory viewport's body (counted from the top) before the shift log's
  (from the bottom): tested together, row for row.
  Calls made for the owner:
  - Opening the file is two clicks now (the row, then the link under its
    text) where it was one (the name was the link).
  - A past window draws memory rows plain, with no viewport and no link:
    the file today may not be the file that turn counted.
  - The row has no ▸/▾ mark (its marker cell is the table's item mark);
    it is pressable without a cue.
  Not tested: the past window's plain rows (by reading, not a test).
  Not live-checked: the viewport and link on a real terminal and desktop;
  whether a click on a dim item row reads as clickable.
  Accepted 2026-12-01 (owner: "finish it"): the three calls above stand,
  and the branch merges; the live check is queued in Todoist.
- [x] **T10 · Skills** (M). Listing text (static); each invocation's body and
  outputs (active); SKILL.md path discovery best-effort. Picks up T8's
  title-bar link: a viewport whose document has a source file (a skill's
  SKILL.md) links to it through `resolveHref`.
  Done (feature/skill-viewport): in the live window a skill's item row
  (listed, run, or both) opens a viewport beneath it, as a memory file's
  does: the two now share one item viewport (key `item`, 12 rows; one item
  at a time by its row key, the `itemView` atom, which replaces
  `memoryView`; `register.tsx#readItem`). A skill's document
  (`skill-content.ts#skillDocument`, read from `$.session.messages()`):
  its listing line, then each run of the Skill tool numbered, with its
  args, its result and the body it loaded (paired to its call by position
  after it: any user text row, where attribution.ts#classify also checks
  the row came from the Skill tool); no Skill-tool run, a line saying so; a
  denied read, "Can't read the transcript." The text is laid out again
  when the skill's raw tally chars change (a run landing), not on a
  re-measure (the active column's scale moves then; tested). A `skill.prompt` observer
  stores each run skill's file by name (`skillFiles`, paths only), and on
  the terminal a row under the viewport links to that SKILL.md.
  Calls made for the owner:
  - The link is not in the viewport's title bar: the title bar is drawn
    inside the viewport's Client, where whether a Link opens is the open
    LIVE-ONLY question. It is the T9 row under the viewport instead
    (`open the file:`), the same for both kinds of item.
  - A skill's file is known only once the skill has run in this session:
    `skill.prompt` is the only event that names it (a plugin's
    `provides` carries no folder). A listed skill never run has no link.
  - The listing line is best-effort: the newest user row with a line
    `- <name>: …`; none found, no listing section.
  - A skill the person ran by typing `/name` has no Skill call, so its
    body doesn't show as a run.
  - An open memory file closes once on upgrade (`memoryView` is left
    unread).
  Not tested: a past window's skill rows drawing plain (by reading).
  Not live-checked: that the breakdown's skill name, the Skill tool's
  `skill` argument and `skill.prompt`'s `skill` agree (a plugin's skill
  as `plugin:skill` in all three?); that the skill listing and a skill's
  body come back from `$.session.messages()` as user rows in the forms
  assumed; that no other user row (a hook's context, a reminder) lands
  between a Skill call's result and its body, which would show as the
  body; the link on a real terminal.
  Accepted 2026-12-04 (owner: "flag these as pending to check and continue
  on forward with the merge"): the calls above stand; the live checks stay
  pending (Todoist "Waiting on Jared" live-check task, item 5).
- [x] **T11 · MCP / tools** (S–M). Schema (check whether `$.tool.list()`
  carries it); each call's input and result.
  Done (feature/mcp-tools-viewport): in the live window an MCP server's row
  and a built-in tool's row open the shared item viewport (T10's), with
  `tool-content.ts#toolDocument` read by `register.tsx#readTools`: the row's
  calls from `$.session.messages()`, newest first, each numbered from the
  oldest a no-argument read lists (the newest 4096 rows), its input (JSON) and its result as the model read it
  (`step-content.ts#callSections`, now shared with the step viewport);
  then what each of the row's tools says it does (`$.tool.list()`'s
  description). A call is on the row the tally files it under
  (`attribution.ts#sourceFor`), so viewport and table agree. Fixed on the
  way: the breakdown names a server as /mcp lists it (`claude.ai Todoist`)
  while its calls carry the wire form (`mcp__claude_ai_Todoist__…`), so one
  server could stand on two rows; the stored breakdown slice now keeps each
  server's two names (`mcpServers`, mapped from every tool, loaded or not:
  review 1) and `contributions.ts#mcpServerNames` maps the calls onto the
  listed name (the table, its shifts and /xray-mod-attribution all
  read `buildTable`, so all show the listed name). The viewport re-reads when the tally's chars,
  summed over the row's wire names, change (tested: fails on the old key).
  Calls made for the owner:
  - One server, one row, under the name /mcp lists: a change to the
    accepted table (its labels) and to the stored contract (the breakdown
    gains an optional `mcpServers` map). Until the first measure after a
    server connects, its calls stand under the wire name; then the row takes
    the listed name, and a viewport open under the old row closes.
  - No schema: the engine gives a plugin none (`ToolInfo.inputSchema` is
    never on a tool the session lists; `tool.describe` carries the
    description alone). The description stands in for it.
  - Newest call first, at most 20 (`CALLS_SHOWN`), and a line counting the
    older ones: a busy built-in runs to hundreds of calls, each result whole.
    (A skill's runs, T10, stay oldest first.) A call landing while an
    older one is read pushes the text down under the reader.
  - Calls first, the tools' descriptions after them: a server's thirty
    descriptions would otherwise bury its calls.
  - The main transcript's newest rows only (a read with no arguments: at
    most 4096; whether it lists rows from before a compaction is unknown, so
    an open viewport is read afresh after one): calls the read no longer
    lists count in the table but aren't shown (a subagent's calls counted
    too until T18, which corrected that: they are in its own window, not
    this one), so a row's call count can exceed the
    viewport's, or show tokens beside "No call in the main transcript."
  - A snapshot stored before T11 has no wire names: a renamed server's past
    window may still show it on two rows.
  - A result with no text (a screenshot-only MCP result) adds no chars, so
    the viewport isn't re-read and its newest call keeps "(no result yet)"
    until the next call or a reopen.
  Review 1 (2026-12-05, SHIP-WITH-FIXES): the server map is kept from every
  tool (a deferred server's calls named as the pane and command agree);
  `$.tool.list()` once per open; the item viewport forgotten on compaction.
  Review 2: a harness case pins the deferred server's mapping (fails when
  the map is built from loaded tools only); a refused tool list isn't kept.
  Not tested: a past window's tool rows drawing plain (by reading); the
  item viewport forgotten on compaction; the tool list dropped on a pick;
  a refused tool list tried again. Review 3: SHIP.
  Not live-checked: that `$.tool.list()` lists deferred MCP tools with their
  descriptions (the types lean yes); that a redraw's read already lists the
  row whose append started it (else an open viewport stays a call behind:
  OWNER-CHECKS); the look of a long Bash description at
  the viewport's foot; the cost of a busy row (Bash, Read) left open: each
  call re-reads the transcript and lays out up to 20 whole results again
  (review 1 measured the layout at 11 ms for 2.2 MB; the read of up to 4096
  rows is the cost; T14. Since T18 a subagent's calls no longer re-read
  it: they aren't tallied).
- [x] **T12 · Messages** (M). Live transcript viewport, auto-follow.
  Done on feature/messages-viewport: a third tab, Messages, beside Window
  and Turns; its body is one 20-row viewport over the main transcript's
  newest `MESSAGES_READ` (60) rows (`messages-content.ts#messagesDocument`,
  read by `register.tsx#readMessages` with `messages({ last })`), each row
  drawn as a step's are (`step-content.ts#stepSections`). It is laid out
  again only while the tab shows and a main-transcript row has landed
  (`lastUuid`). Auto-follow is a `follow` flag on the stored viewport state
  (`viewport-model.ts#shownOffset`, `FOLLOWING`): the view stands at the
  end while it follows; a scroll that leaves the end lets go, and one that
  reaches it follows again. Only the Messages viewport starts following
  (`register.tsx#stateOf`).
  Calls made for the owner:
  - A tab, not a table row: no table row is "the transcript" (the
    Conversation group splits it by source, and a row can't tell a prompt
    from hook context: `SessionMessage` carries only role and text).
  - The newest 60 rows, not the session: each row lands as a re-read and a
    layout of every result in them. A step's viewport (Turns) reaches back.
  - A person's prompt is headed "context", as in a step's viewport
    (`stepSections` can't tell it from other user text).
  - A view scrolled up keeps the document it was reading (no re-read until
    it follows again): a re-read of the newest 60 drops the oldest row off
    its top, and the text would slide under the reader (review 1, major).
    Entering the tab follows again from the end.
  - The tab labels shorten a tier at a time to keep the tab row one row
    (`display.ts#tabLabels`): the turn count goes first, then "Messages"
    becomes "Msgs" (one row down to about 29 columns).
  - The viewport is a fixed 20 rows: in a pane shorter than about 25 rows
    its end, where a following view stands, is below the fold.
  Tested: follow, let go, follow again; past a full read a let-go view's
  text holds as a row lands; re-entry follows (harness, terminal; each
  fails with its fix taken out). Not tested: the pane handing its width to
  `tabLabels` (the function is); the Messages viewport forgotten on
  compaction; the mobile fallback (review 1
  ran it in a scratch copy: it follows, lets go and resumes through its
  page buttons). Not live-checked: the tab's look on a real terminal; that
  the redraw's read lists the row that started it (OWNER-CHECKS #1); a
  wheel tick during an in-flight draw may scroll the document that draw
  replaces (one landing's slip); the cost of a 60-row re-read on each row
  in a long session (T14). Review 2 (2026-12-05): SHIP.
- [x] **T13 · Agents** (M). Status, live private transcript
  (`messages({ agentId })`), definition file (best-effort).
  Done on feature/agents-viewport: an agent type's row (Agents group) opens
  the shared item viewport, `agent-content.ts#agentDocument` read by
  `register.tsx#readAgents`: the session's agents of that type from
  `$.agent.list()`, newest first, at most `AGENTS_SHOWN` (3), each a status
  line (name or id · status · tokens · model) over what it is doing
  (`label`), then its own conversation's newest `AGENT_ROWS` (40) rows
  (`messages({ agentId, last })`, drawn as a step's are); then the type's
  definition file. The definition is best-effort
  (`agent-content.ts#definitionPaths`): the breakdown's `source` (now kept
  in the stored slice, optional) says projectSettings (the session's folder,
  `$.session.cwd()`) or userSettings (HOME, else USERPROFILE), and
  `.claude/agents/<type>.md` there is read; a plugin's agent is not looked for.
  Calls made for the owner:
  - The row is the type, as the table has it; its agents are listed inside
    (the table counts the Agent calls by type, not each agent).
  - An agent's own rows are tallied under what it did (tool:Bash, ...),
    so an open agent row is read again whenever any row lands (the tally's
    total), not only its type's: a busy session re-reads it often (T14).
    Corrected by T18: an agent's own rows are in its own window and no
    longer tallied (the main table counted them, wrongly); the row reads
    again on a count of them (`agentRows`) and on the main running total.
  - The engine drops an ended agent's entry (a teammate's as it ends or
    seconds after, a subagent's later: how much later is undocumented);
    then the row says none is listed, though its calls still count.
  - A teammate spawned with no type is listed as `teammate`, while the
    tally files its calls under `general-purpose` (attribution.ts#sourceFor):
    it is on no row's list (settled by the types: review 1).
  - Each agent's conversation reads oldest first under its status, so a
    running agent's newest rows are at the section's foot, and past 40 rows
    the text slides as rows land; `label`, at the top, gives the live gist
    (reversed by T30).
  - The definition is read once per open; only a settings source looks a
    folder up.
  - No open-file link for the definition (the item viewport's link row):
    the path is only known once read; the viewport names it.
  Tested: unit (paths, order, cut, none) and harness (status, conversation
  as it grows, definition; fails on the type-only cache key; a user agent's
  file under USERPROFILE with HOME unset, read once per open). Not tested:
  that agents past AGENTS_SHOWN aren't read; the definition dropped on a
  pick (else a second agent row would show the first's). Not live-checked: a type the
  engine resolves (case, a bare plugin name, a spawn hook's rewrite)
  against the breakdown's `agentType` (OWNER-CHECKS #4); a teammate's
  conversation read; where Claude Code finds a project agent's file;
  how long an ended subagent stays listed; that the read lists the row
  whose append started it (OWNER-CHECKS #1). Review 1: SHIP-WITH-FIXES;
  review 2 (2026-12-05): SHIP.

**Checkpoint C:** full drill-down end to end; human review.

### Phase 5: Polish
- [x] **T14 · Performance** (S). Incremental transcript walk, hook budget.
  Done on feature/performance. The walk was already incremental (each row
  classified once, in the `session.append` hook); what grew with the
  session was the ledger:
  - `attribution.ts#classify` step 5: the ledger forgets each answered
    call but the last. Kept whole it gained an entry per call of the
    session and was copied on every stored row (O(calls) a row, O(calls²)
    over a session). Measured by review 1 (classify and the tally fold,
    develop against this branch): 10,000 rows 4,685 ms against 24 ms;
    40,000 rows 100,734 ms against 64 ms; the ledger 20,000 entries
    (1.19 MB) against one.
  - `viewport-host.ts#laidOut`: overlapping draws of one document share
    one build (a redraw that starts while the last still awaits its
    transcript read used to read and lay out again), and a forget during a
    build (a compaction, a pick) keeps that build's result out of the cache.
  - `lines-model.ts#withinLinesBudget`, applied to every tab's lines
    (`register.tsx#budgeted`): a tab draws its lines up to a 60,000-char
    budget, then one dim line counting the rest. Review 1 found the pane
    refused whole, its tabs included and with no way back, past about 820
    steps in an open turn or about 650 open table rows (the engine's
    100,000-char tree bound).
  Calls made for the owner:
  - The hook budget stands as it is: the append hook's work is now a few
    µs a row and doesn't grow with the session; a draw's reads are bounded
    (`last` reads: 60 rows Messages, 40 an agent; a tool or skill row reads
    the newest 4096) and only while that view is open.
  - Not done: a tool row still re-reads when a subagent calls the same
    tool (the tally doesn't tell the loops apart); an agent row on any row.
    Both only while open. (Superseded by T18: a subagent's rows are no
    longer tallied, so neither happens; an agent row reads again on its
    agents' rows and on main-loop rows.)
  - A ledger stored before T14 in a running session keeps its answered
    calls until the session ends (only new answers are forgotten).
  - A second result for a call already forgotten would now file under
    `tool:unknown` and add a call (before: chars on its call's row); no
    path that sends one is known.
  - Steps per turn are not capped: the `turns` atom grows with a long
    turn's steps and is read on every draw (review 1: 6.1 ms a step at 600
    steps, 9.5 ms at 1,200, in the kit); the lines budget bounds what is
    drawn, not what is stored.
  - Past the budget, the rows below the cut (an open viewport too) are not
    drawn: close a group or a turn to see them. A viewport cut this way is
    still built (it re-reads as rows land) and keeps its wheel target, which
    can then fall in the Shifts section (only by opening a large group above
    an open item). A fallback line (mobile, vscode) weighs 180 against a
    Client row's 48 (review 2 measured 99,932 chars on mobile at 40 columns
    before; now under 80,000 with a viewport open, by test). Review 3: SHIP.
  Tested: unit (the ledger after 1,000 answered calls, calls in flight,
  late results and handovers still filed; shared builds; a forget
  mid-build; the lines budget) and harness (800 open skills, a 900-step
  turn: each draws its top and a count, under the bound; both fail with
  the budget off). Not tested: a build superseded by another id not
  caching. Not live-checked: the wall time of a 4096-row read in a long
  session (OWNER-CHECKS #5); how a real terminal shows a refused tree.
- [x] **T15 · Shipping prep** (S). README, `marketplace.json`.
  Done on feature/shipping-prep: `README.md` (what it is, install lines
  for the terminal, a shell and the desktop app, the three tabs, the
  commands and the settings); `.claude-plugin/marketplace.json` beside
  `plugin.json`, its one entry the repository's root, so the repository is
  its own marketplace (`/plugin install xray-mod --marketplace
  jagp/xray-mod`); `author` in `plugin.json`, a name only (it cleared the
  missing-author warning). The repository is public, so the test fixtures'
  and the reviewer brief's paths no longer carry the owner's user folder.
  Secret scan (plugin-authoring's): no known key or token format in 730
  files; six `.trunk/` links not followed (untracked).
  Calls made for the owner:
  - No LICENSE: which license is the owner's (T31: CC0 1.0); validate warns
    the plugin directory requires one.
  - The version stays 0.1.0; "we'll mark it 0.9.x" is the owner's step
    (released as 1.0.0).
  - Not registered in the owner's central marketplace (marketplace-register):
    the stop line was "ready to be added".
  - `/xray-mod-viewport-demo` (the T1 spike) still registers (kept: the owner called the question obviated).
  - The README gives no version number until the owner's release.
  The install works once develop holding marketplace.json is pushed (at
  T15's merge). Verified: both manifests by `claude plugin validate`; the
  CLI's `--marketplace` flag by its help. Not live-checked: an install
  from the public repo by each route (the `/plugin install` line typed in
  a session and its prompts, the shell line, the desktop app's steps:
  OWNER-CHECKS #6). Review 1: SHIP-WITH-FIXES; review 2: SHIP.
- [x] **T16 · Footer pill `⋐∿⋑`** (S). Replace the `◧` opener with the lens
  barrel `⋐∿⋑ 71%`; the wave inverts (`∿` ↔ `∽`) while a measurement runs and
  holds still when settled. Check the glyphs render in a real terminal.
  Done on feature/footer-pill: the footer's opener reads `⋐∿⋑ 71%`
  (`display.ts#pillLabel`; `⋐∿⋑ context` before the first count). The
  wave shows `∽` while a measurement runs and `∿` once it lands: a
  module counter (`register.tsx#measuring`) raised and lowered around each
  queued measurement (`enqueue`), with `$.ui.invalidate('ui.render')` at
  each change so the footer redraws.
  Calls made for the owner:
  - One inversion for the measurement's length, not an animation: a
    flicker would need a timer redrawing the footer several times a second
    (kept: owner, no change).
  - Module memory, not `$.state`: a reload starts the queue over and the
    count with it; an atom would survive a reload mid-count and leave the
    wave turned over. (A first try with an atom read 0 in the kit; review 1
    showed state written from the queue does read back in the footer's
    render, and that the kit raises no `session.start` unless a test does,
    which explained the part of it that was understood.) Review 1: SHIP.
  - Each measurement redraws every plugin surface twice (the invalidate);
    a count already redraws the pane when its snapshot lands.
  Tested: unit (the label) and harness (a held count shows `⋐∽⋑ context`,
  then `⋐∿⋑ 27%` once it lands; fails with the wave held still). Not
  live-checked: the glyphs in a real terminal and font (OWNER-CHECKS #7).
- [x] **T17 · Reveal on hover** (S–M). Anything the pane cuts to fit (a
  turn's prompt in the Turns tab, table names, the scrub label, ledger
  lines) shows its full text in a floating box under the pointer while it
  is hovered. Engine-native: the row is a `Box` hover scope holding a
  `position: "absolute"` Box drawn `display: "none"` with
  `hover: { display: "flex" }`, so no hook runs (BoxHoverProps). Added
  2026-11-27 at the owner's request. Check terminal and desktop; mobile has
  no pointer, so it keeps the cut text.
  Done on feature/reveal-on-hover, in two ways:
  - Inside the lines Clients (the Window table, the Turns tab's lines),
    where most cut text lives, an engine hover reveal can't reach: a Client
    draws its own tree. So the Client keeps the hovered row in its own
    state (`lines-model.ts#hoverAfter`: a buttonless move sets it, a press
    or leaving clears it) and, when that row hides something
    (`revealOf`: a `reveal` the line carries, else its own text past the
    block's edges), lays a bordered box with the whole text over the rows
    beside it (`revealBox`: under the row, else above, else from the
    block's top; wrapped, cut with "…" to what the block holds). A table
    name its column cuts carries the whole name (`table-view.ts#cutName`).
  - The scrub label, a Text in the pane, uses the engine's own reveal as
    planned: a hidden absolute Box under it, `hover: { display: "flex" }`.
  Calls made for the owner:
  - The reveal is the Client's, not the engine's (BoxHoverProps): a hook
    runs no more than before, but the Client redraws as the hovered row
    changes (only then).
  - A turn's prompt is stored cut (`ledger.ts#promptLabel`), so a turn
    line reveals what the ledger keeps, not the whole prompt.
  - A box can't leave its block: in a one- or two-row block there is no
    room and nothing is revealed.
  - Mobile and vscode (no Client) keep the cut text, as planned.
  - A row's `reveal` rides in the Client's props, so the lines budget
    counts it there (review 1: long cut names took the table Client from
    54.5K to 84K of props; now held near the budget, by test).
  - A memory file's row reveals its path tail (its label), not the whole
    path (kept: owner, no change).
  Tested: unit (hover, what reveals, where the box goes, a reveal's cost)
  and harness (a cut skill name revealed on a move, hidden on leaving;
  900 long cut names under 70K of props; each fails with its fix off).
  Review 2: SHIP. Not tested: the scrub label's reveal beyond its hidden presence.
  Not live-checked: the box's look and paint over the rows beneath
  (padded to cover them) in a real terminal and on desktop; the scrub
  label's engine reveal (OWNER-CHECKS #8).

### Phase 6: Final review (stands in for Checkpoint C)
- [x] **T18 · Final review fixes** (M). A fresh whole-repo review of
  develop at c411fe4 (2026-12-05) graded BLOCK; each finding reproduced by
  a probe test. Fix list, each done when its probe passes:
  - F1: a subagent's own rows are tallied into the main window's active
    column and a step's "added" (and share the classify ledger, misfiling
    a skill body). This corrects T11, T13 and T14's recorded call that a
    subagent's calls count in the table.
  - F2: a compaction never rebases the tally; every later row is scaled
    down. Rebase on a compaction that stands; keep a never-reset running
    total for the turn ledger.
  - F3: exact mode's shift log diffs a full count against a summary one
    (phantom ±shifts each turn); a subagent's steps flood the log. Diff like
    against like; fold a subagent's steps into one entry.
  - F4: the Window tab's wheel tests the shift log against the post-move
    offset; the wheel kits send the pre-move one. Read the offset once,
    write it only on pass-through; kits send `offset + by`.
  - Minors: M1 (precompute / skipped compaction), M2 (queue rows counted),
    M3 (estimate mode says "exact count"), M4 (a failing first measure stays
    on "Measuring…"), M5 (dead `Row.color`), M6 (stale comments), M7 (atoms
    read on every tab).
  Done on feature/final-review-fixes:
  - F1: the append hook tallies main-loop rows only; a subagent's row bumps
    `attribution.agentRows` (an open agent row's refresh) and is not
    classified, so the classify ledger is main-only too (the skill-body
    misfile goes with it). Corrects T11, T13 and T14's records.
  - F2: on a main compaction that stands, the tally is rebased to what
    landed since it began (`contributions.ts#rebaseTally`, from the tally
    read before `next(e)`); the turn ledger diffs `attribution.total`, a
    running total no compaction rebases (seeded from the tally when an older
    store lacks it). "Before xray-mod loaded" is now "Untraced earlier rows".
  - F3: each detail keeps a baseline of its own (`Snapshot.baselines`,
    meaning "what has been reported, as this detail counts it"); a count is
    diffed against its own, and `register.tsx#advanceBaselines` moves the
    other detail's baseline by the deltas just logged, so a real change is
    logged once. (The first cut kept only `otherRows`, the other detail's
    last count: the re-review found it logged real growth twice and lost a
    compaction's drop after full-only counts. Reworked in fd288eb.) A
    compaction is counted at the settled detail. One subagent's steps fold
    into one log entry (`register.tsx#addShift`, by `Shift.agentId`).
  - F3, second re-review: the two baselines were seeded at different
    moments, so whatever the window grew between the seedings bounced
    between them on every later pair of counts (a mid-turn entry 10k low,
    the turn's end 10k high). `register.tsx#settleCount` now seeds both at
    one moment: a full count that finds either missing takes a summary
    count alongside (it sends no requests); a summary count with no
    baseline while a full one exists waits for that. Lost by diffing like
    against like: a count-mode switch no longer logs the gap between the
    two counts (kept: owner, no change).
  - N1 (re-review): a compaction result is skipped only when `done.skip`
    has a value, not when the key is merely present.
  - F4: `wheelScrollsViewport` takes the pane's viewports as a list, tests
    each against where the pane stands, and records the tick's offset only
    when it passes the tick on; the wheel kits send the engine's offset
    (the row shown plus `by`) and follow the pane when it moves.
  - M1 (an early return), M2 (door `queue` skipped), M3, M4 (the pane says
    why a first count failed), M5 (`Row.color` dropped), M6 done.
  Not done: M7 (the pane reads `turns` and `windows` on every tab; bounded,
  about 300 KB at most); `Contribution.agentId` is now never set from the
  tally path (classify still carries it); role-less notice rows still count
  (the review's M2 second half: no door to tell them by, by reading).
  Tested: each review probe ported and failing on develop at c411fe4
  (subagent rows, skill body, compaction, alternating details, the wheel at
  5 rows down, a failed count), plus unit tests (rebaseTally, addShift).
  The re-review's probes RE1 (real growth logged once, at its own size),
  RE2 (`skip: undefined` still rebases) and RE4 (a compaction after
  full-only counts logs the drop) are tests too, each failing at fd288eb^;
  plus a unit test for advanceBaselines. Second re-review: the seeding
  gap, pane opened first and never (both failing at af1413c), settleCount's
  cases, and one subagent's steps folding through the hook (failing with
  the fold off). 217 pass, tsc clean.
  Review: BLOCK at c411fe4; NEEDS-WORK twice (F3's double count, then its
  seeding gap); SHIP at 9472a84 (2026-12-05), its leftovers the "not done"
  list above plus two nits (a call answered across a compaction shows no
  `×N`; a rejected summary count alongside a seeding full one fails that
  count). `Contribution.agentId` is carried and never read.

### Phase 7: Post-1.0 feedback (owner, 2026-12-15)
Owner's live-use notes on 1.0.0, one task each. Screenshots are in
`docs/feedback/2026-12-15/` (`1.png`–`6.png`, cited as S1–S6). Built
2026-12-15 on feature/post-1.0-feedback, each reviewed by the standing
reviewer (docs/REVIEW-BRIEF.md); the grades are under Review below.

Questions (answered in the session that recorded them):
- [x] **Q1 · Static vs active, simply.** Static = what the harness sends
  on *every* request whether used or not (skill listings, tool and MCP
  schemas, memory files, agent listings, system prompt): fixed rent.
  Active = what an item has actually *added to the conversation* since
  xray-mod loaded (a tool's inputs and results, a skill's loaded body, an
  agent's hand-back): what you spent by using it. A row can have both: an
  MCP server's schemas are static, its call results active.
- [x] **Q2 · Why "≈ est. / ≈ char÷4".** Column badges (until T19
  removed them, `hooks/display.ts#columnBadges`): static reads "≈ est." in estimate
  mode, "exact" in exact mode (the engine counted it). Active is always an
  estimate: no per-item count exists for a tool's output or a skill's body,
  so it is characters ÷ 4 (about four characters a token), scaled down to
  fit the Messages total. See T19 (count-mode removal).

Tasks:
- [x] **T19 · Remove the estimate / exact count modes.** Owner: "no reason
  to have estimated at all anymore." Drop the count-mode button, the
  `/xray-mod-count` command, `countMode` setting and column badges;
  decide what the active column's label says once "char÷4" goes (it is
  still an estimate). Touches F3 baselines.
  Done: every settled count (open, turn end, compaction,
  /xray-mod-attribution) is `full` (`register.tsx#SETTLED_DETAIL`);
  mid-turn counts stay `summary`, so `settleCount` and the baselines
  stand. Gone: the `countMode` setting, `/xray-mod-count`, the pane's
  count button, `display.ts#columnBadges` and the badge line
  (`table-view.ts#headerLine` is one line); the sum line says
  "active ≈ chars÷4".
  Review rounds 2–3: a mid-turn summary count keeps the last full
  count's breakdown whole, Messages alone live (`register.tsx#measure`,
  `Snapshot.itemsDetail`), while no static category moves against its
  baseline; once one does (a ToolSearch's schemas) it shows its own,
  and the sum line says "static ≈ est. until the turn's full count"
  (`table-view.ts#isStaticEstimate`). So mid-turn growth lands on its own
  row, not on System prompt & tools.
- [x] **T20 · Peer into conversation items.** Extend the memory files'
  expand-and-inspect viewport to every low-level item under Conversation
  (prompt, assistant, hook context, notices, etc.).
  Done: classify() already files each row's text under its
  Conversation item, so the append hook keeps that row's text there too
  (`register.tsx#keepSpoken`, `conversation-content.ts`): the newest 20
  per item, 8,000 characters each, module memory (a reload empties it;
  the document says so), a compaction keeping what came after it as the
  tally is rebased. The rows read back can't do this: they carry no door.
  Only Conversation: Engine injections (attachments) stay unopenable.
- [x] **T21 · Delineate the verbatim panel.** Draw a frame or rule
  around an expanded item's verbatim text so it is visibly separate from
  the table rows above and below (S1).
  Done (with T28): each viewport body row sits behind a "│ " rule with a
  "└──" foot under it (`viewport-layout.ts#framed`, `frameFoot`); text is
  laid out to `framedWidth`. Client height + 1, `shiftRowsBelow` 1 / 2.
- [x] **T22 · Remove the `[+]` / `[-]` expander.** It duplicates the
  row's arrow (S2).
  Done: `viewport-model.ts#titleBar` has `[open] [copy]` only; the ▾/▸
  marker toggles. The fallback keeps its collapse Button (its title isn't
  pressable).
- [x] **T23 · Delineate the opened-file view.** In the popped-out file /
  memory view it is unclear where the mod's chrome ends and the file
  begins; reuse T21's framing (S3).
  Done: the pop-out's rows are framed as a viewport's (no indent), with
  the foot under them.
- [x] **T24 · Move `[copy]` and `[open]` onto the title line** of that
  view (S3).
  Done, read as: the pop-out (S3) has close and copy, not open; both now
  sit on a title line beside the document's title.
- [x] **T25 · Mark what can expand.** Agent and built-in tool children
  expand but draw exactly like rows that can't (engine injections). Give
  expandable rows a cue.
  Done: an item a press opens is drawn "  ▸ " / "  ▾ " at full
  brightness (`ViewRow.opens`, `table-view.ts#formatParts`); the rest stay
  dim behind "·". A past window's rows open nothing, so they stay plain.
- [x] **T26 · `[open]` does nothing on some viewports.** Seen on
  "transcript · newest 60 rows" (S4). Find which documents have no file
  behind them; fix or hide the button there.
  Found: not a dead button. The click in the main pane's viewport gives
  the person that pane, so `$.ui.open`'s `focus` is refused and the
  pop-out opens as a tab behind (S4 shows the tab). No call raises a pane;
  mitigated: when `$.ui.panes()` reports it not shown, a toast says
  'Opened in the "<title>" tab, behind this one'. Live check owed.
- [x] **T27 · Show list order / freshness.** A child list gives no hint
  which end is newer. Owner's idea: newest lines brightest/boldest,
  fading (still readable) with age; or another cue.
  Done, with words rather than shading (they read on every surface): a
  list document's title says its order when it has more than one entry
  (`viewport-layout.ts#newestFirst` / `oldestFirst`: shifts, tool calls,
  agents, skill runs, the transcript, a Conversation item), and the Turns
  tab heads two or more turns with "newest turn first". The table's items
  are ordered by size, not time; unchanged.
- [x] **T28 · Indent expanded descendants.** An expanded row's output
  starts flush with the parent row; indent it slightly (S5: step `0` and
  "step 0 · what it added").
  Done: the viewport sits `INDENT` (2) columns in under the row it opens
  from (a Box `marginLeft`, fallback too).
- [x] **T29 · Explain an unrun skill's static tokens.** An unrun skill
  shows "No run by the Skill tool in this transcript.", which doesn't say
  what its static number (e.g. 322, S6) is. Owner's assumption: the
  listing text (name + trigger description) the harness sends each
  request; verify, then show that listing text instead.
  Verified: `ContextSkill.tokens` is "the listing's estimated tokens".
  The listing is a reminder, which the rows form doesn't carry (S6); the
  Messages API form does ("reminders as text blocks"), so the skill's
  viewport reads it there (`register.tsx#readSkill`,
  `skill-content.ts#apiUserTexts`) and an unrun skill says its static
  tokens are that line. Review round 2: the primary source is now each
  `skill_listing` attachment row as `session.append` hands it over (the
  last 8, module memory); the API form is read only for a listing from
  before the module loaded (it leaves out reminders promoted to system
  turns). Live check owed: OWNER-CHECKS #16.

Review (standing reviewer, docs/REVIEW-BRIEF.md):
- Batch 1 (T21–T24, T26, T28): BLOCK at 5d55f32 (two tests that proved
  less than they said), SHIP at e2b9326 after 43c66e3.
- Batch 2 (T19, T20, T25, T27, T29): NEEDS-WORK at e2b9326 (mid-turn
  static estimates unmarked) and at 198ad77 (kept lists filed mid-turn
  growth under System prompt & tools); SHIP-WITH-FIXES at 31bc9b9. Its two
  minors fixed after: a category first listed mid-turn counts as moved,
  and the header reads the table's total while the breakdown is kept.
  SHIP at 82076bb (round 5), the whole branch.
- Phase 8 (T30–T34): NEEDS-WORK at fd90d87 (T32's page opened mid-scroll
  and outlived the pane; T33's note cut mid-word), SHIP-WITH-FIXES at
  c3a054a; its nits (PLAN texts, a logged back-scroll refusal, comments,
  an empty row counted) fixed after. Nits left: the `!past` and
  listing `!e.agentId` guards, the pop-out foot's wrap props and the kept
  header's scaled percent are untested.

### Phase 8: Answers to the held questions (owner, 2026-12-15)

The owner answered docs/QUESTIONS.md in place; the answered rows were then
removed ("don't preserve a record of the answered questions"). The tasks
they set, in the owner's words:

- [x] **T30 · Agent rows newest first** (was question 1). "no reverse it
  so most recent at the top": each agent's own conversation rows in an
  agent viewport run newest first.
  Done: `agent-content.ts#agentDocument` reverses each agent's rows (each
  row's own sections keep their order); the title says "newest first"
  once there are two agents or two drawn entries (a call and the row
  carrying its result are one).
- [x] **T31 · License** (was question 2). "use creative commons": CC0 1.0,
  the Creative Commons text the interface-layer marketplace carries; a
  LICENSE file and `"license": "CC0-1.0"` in plugin.json.
  Done: validate's license warning is gone.
- [x] **T32 · In-pane document with a back control** (was question 14).
  "yes try the back control": when the pop-out can't come to the front,
  show the document inside the Context pane with a back control, in place
  of T26's toast.
  Done: a pop-out that `$.ui.panes()` reports not shown is closed again
  and its document drawn as a page in place of the tabs (`register.tsx#
  popOut`, `documentPage`, shared with the pop-out), title line `back` and
  `copy`; the wheel scrolls the pane; the pane opened again (pill, /xrm)
  drops a page left up. The demo pane keeps the toast. Untested, live
  only (the kit answers no $.ui.scroll a plugin makes inside its own
  press): the window moving to the page's top, and back scrolling to the
  viewport (a refusal is logged). Live check: OWNER-CHECKS #15.
- [x] **T33 · Say the order of a group's items** (was question 15). "yes I
  meant items which have a parent or ancestor": the Window table's items
  under a group run largest first; say so on screen.
  Done, the remedy chosen in the run (the owner named the list, not the
  cue): an open group with two or more items reads "Skills · largest
  first" (`table-view.ts#visibleRows` marks it, `formatParts` draws it);
  where the whole note doesn't fit the name column it is left out. Brightness was not used: since T25 it means "opens".
- [x] **T34 · Ship only the plugin** (was question 6). "No, prune this -
  follow the methodology we use in the other interface-layer plugins": the
  plugin moves to `plugins/xray-mod/` (as claude-tui-dashboard does),
  installed by a `git-subdir` source, so docs/ stays out of an install.
  Done: `git mv` of the manifest, icon, hooks/, types/, tsconfig, LICENSE,
  README and CHANGELOG into `plugins/xray-mod/`; the repo's marketplace
  lists `./plugins/xray-mod`; a root README points there. Checks now run
  on `plugins/xray-mod` (docs/REVIEW-BRIEF.md). Owed at the next release,
  in interface-layer (another repo's main, the owner's yes): its entry
  becomes `git-subdir` with `path: plugins/xray-mod`.

Question 7 answered 2026-12-16 ("yes, i want main as the default"): main
is jagp/xray-mod's GitHub default branch. Question 8 answered 2026-12-16:
T35. Questions 3, 4, 5 ("obviated") and 9–13 ("no change", "not an issue",
"leave as is") need no work; the viewport demo command still ships.

### Phase 9: A handler of its own, and 2.0.0 (owner, 2026-12-16)

- [x] **T35 · Ship a copy of the claudectl:// handler** (was question 8).
  "for now, ship another copy of the protocol handler, and write in a
  careful check to make sure one isn't already present on new activations
  or installs or upgrades. copy it verbatim from the dashboard-tui repo and
  mark it as a temporary wet (as opposed to DRY) solution". Built:
  `plugins/xray-mod/claudectl/`, the four claudectl-* files of
  claude-tui-dashboard v1.1.0 (blob hashes equal), marked in `WET.md`;
  `hooks/claudectl-install.ts` checks at each interactive session.start
  (Windows, `jumpTarget: claudectl`): it runs the register script only when
  `reg` proves there is no `HKCR\claudectl\shell\open\command` key (a control query must answer
  too, as `reg` exits 1 for access denied as for a missing key), never over a
  key, then looks again and says what it found; the script runs inside a
  wrapper that removes a statusline backup the run made; xray-mod never
  unregisters. Tests: claudectl-install.test.ts (fake host),
  claudectl.harness.test.ts (the session.start wiring). Not tested: the
  copied scripts themselves; the wrapper's real behaviour (the suite checks
  its text; it was run by hand against a stand-in script); `reg` and
  `powershell.exe` reached from an installed plugin, and how the engine
  passes the long `-Command` argument. Review round 1 NEEDS-WORK (the check failed open on a
  `reg` error; the script's statusline backup; owner check 19 would have
  broken the dashboard; claimed success from the exit code), all fixed;
  round 2 SHIP-WITH-FIXES (the backup guard untested; typographic quotes in
  the path; two harness tests Windows-only; record gaps), all fixed.
  Round 3 SHIP at 2979a54 (2026-12-16).
  Live: OWNER-CHECKS #19.
- [x] **T36 · Release 2.0.0** with the interface-layer entry's switch to
  `git-subdir`, `path: plugins/xray-mod`, at the same time ("use
  finish-release to v1.1.0 at the same time the git-subdir change is made").
  The owner chose 2.0.0 over 1.1.0, because dropping count mode is a breaking
  change. They merged PR #2 on 2026-12-18. v2.0.0 is tagged at 31b70c9 and
  published, with develop merged back. The catalog switch is
  interface-layer PR #18, still open on 2026-12-20. CI
  (`.github/workflows/ci.yml`) landed on develop after the release; the tests
  and both validations run on Windows and Linux.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| `Client` behaves differently on desktop | High | T1 tests both surfaces; fallback to paged `Text` |
| Skill body misattributed by adjacency | Med | T2 fixtures; uncertain items marked `~` |
| No per-block exact count op | Med | T4 verifies; exact-per-category fallback, honest badge |
| Transcript walk slows each step | Med | Incremental walk (T14), debounce |
| Turn snapshots grow state | Med | Compact rows, 20 items a group, cap N turns, size test (T5c) |
| Repo not hot-reloaded by this session | Low | Env var / `--plugin-dir`, or edit in dev-mods and sync |

## Open questions

- Footer `◧ %` button and shift log carry over unchanged (assumed yes). Answered by the work: the button became the lens pill (T16); the shift log carried over.
- Settings panel UI: deferred; add a task later or leave out of v2?
