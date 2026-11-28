# Implementation Plan: xray-mod v2

Approved 2026-10-10. Renamed from context-lens to xray-mod the same day
(the old name collided with larsderidder/context-lens in this exact niche).
Status: T0–T8, T8c done; Checkpoint B (human review) pending; T8b held for it; T9 next.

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
  chosen by a `jumpTarget` setting (default `os`, a `file:///` URL).
  `claudectl` (the tui-dashboard's Explorer address) is built too; `vscode`
  is a declared stub that links as `os`. The settings panel is deferred.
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
  badge is per column (static `exact` | `≈ est.`, active always `≈ chars÷4`).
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
  kit, so the step cut needs a live check; the autocompact/count row is
  not width-fitted (its Button's frame can't be measured), so at very
  narrow widths the wheel's row count can be off by one; the `ui.fault`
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
  (default `os`), title-bar link. Started early: `display.ts#sourceHref`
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
  `jumpTarget: claudectl` restores them. The title-bar
  link is deferred to T10: no viewport document has a source file yet
  (the demo, a step, a note), and a link would widen the title row's
  21-column floor and draw plain on desktop (non-`https:`).
- [ ] **T8b · Resizable columns** (M). Drag a column divider, as the pane's
  own left wall drags. Pane rows only take presses; a drag (pointer down,
  move, up) reaches a `Client` region alone, so the table moves into a
  `Client` like the viewport. Do after T6. Held for Checkpoint B
  (2026-11-27): it rewrites the table that review looks at.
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
- [ ] **T9 · Memory files** (S). File text via `$.fs.read`, source link.
- [ ] **T10 · Skills** (M). Listing text (static); each invocation's body and
  outputs (active); SKILL.md path discovery best-effort. Picks up T8's
  title-bar link: a viewport whose document has a source file (a skill's
  SKILL.md) links to it through `resolveHref`.
- [ ] **T11 · MCP / tools** (S–M). Schema (check whether `$.tool.list()`
  carries it); each call's input and result.
- [ ] **T12 · Messages** (M). Live transcript viewport, auto-follow.
- [ ] **T13 · Agents** (M). Status, live private transcript
  (`messages({ agentId })`), definition file (best-effort).

**Checkpoint C:** full drill-down end to end; human review.

### Phase 5: Polish
- [ ] **T14 · Performance** (S). Incremental transcript walk, hook budget.
- [ ] **T15 · Shipping prep** (S). README, `marketplace.json`.
- [ ] **T16 · Footer pill `⋐∿⋑`** (S). Replace the `◧` opener with the lens
  barrel `⋐∿⋑ 71%`; the wave inverts (`∿` ↔ `∽`) while a measurement runs and
  holds still when settled. Check the glyphs render in a real terminal.
- [ ] **T17 · Reveal on hover** (S–M). Anything the pane cuts to fit (a
  turn's prompt in the Turns tab, table names, the scrub label, ledger
  lines) shows its full text in a floating box under the pointer while it
  is hovered. Engine-native: the row is a `Box` hover scope holding a
  `position: "absolute"` Box drawn `display: "none"` with
  `hover: { display: "flex" }`, so no hook runs (BoxHoverProps). Added
  2026-11-27 at the owner's request. Check terminal and desktop; mobile has
  no pointer, so it keeps the cut text.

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

- Footer `◧ %` button and shift log carry over unchanged (assumed yes).
- Settings panel UI: deferred; add a task later or leave out of v2?
