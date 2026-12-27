# Changelog

## Unreleased

### Added

- **Trim context** (`trim`, off by default): shortens the skill, agent and
  tool lists and MCP server instructions before they are first sent, and
  keeps rarely used built-in tools behind ToolSearch. The README's
  "Trimming" says what changes and what was measured.
- A `find_skill` tool, present only while trimming, that looks up a skill a
  very long list left out.

## 2.0.0 — 2026-12-16

Major because a setting is gone (count mode, below). The plugin now lives in
`plugins/xray-mod/` of its repository, so the interface-layer marketplace
installs it from a `git-subdir` source with `path: plugins/xray-mod`.

### Removed (breaking)

- The **count mode** setting (`countMode`), the `/xray-mod-count` command and
  the pane's count button. The static column is counted exactly at every
  turn's end and kept through the turn; when a static row moves mid-turn
  (schemas loaded by a tool search) it shows that turn's estimate until the
  turn ends, and the sum line says so. The column badge line went too; the
  sum line says the active column is an estimate (characters ÷ 4).

### Changed

- Only the plugin installs: it moved to `plugins/xray-mod/` in its
  repository, so an install no longer carries the plans and reviews.
- Licensed CC0 1.0.
- An agent's own conversation runs newest first.
- An open group says its items run largest first.
- Every viewport's text sits in a frame, indented under the row it opens
  from; the `[+]`/`[−]` control is gone (the ▾/▸ marker toggles). The
  popped-out view has a title line with close and copy.
- Rows that open are marked ▸/▾; lists say which end is newest.
- An unrun skill's row shows its listing line and says that line is its
  static number.

### Added

- A `claudectl://` handler of its own, for `jumpTarget: claudectl` on
  Windows: at each session start, if no handler is registered, xray-mod
  registers its copy of claude-tui-dashboard's (v1.1.0). One already
  registered, by the dashboard or anyone, is left alone, and xray-mod never
  unregisters it. Not in `-p` or SDK runs. What it writes, and how to remove
  it: the README's "The claudectl:// handler". The copy is temporary, until
  the handler is its own plugin (`claudectl/WET.md`).
- Conversation rows (prompts, the model's text, hook context, notices) open
  the texts they count.
- A popped-out view that would open behind the pane shows in the pane
  instead, with a back control.

## 1.0.0 — 2026-12-05

The first release. xray-mod is a Claude Code mod that traces every token in
the context window to its source, in a pane beside the chat.

### Added

- **Window tab:** a table of what fills the window, split into static
  (system prompt, tools, MCP servers, memory files, skills, agents) and
  active (the conversation, by the call or skill that put it there),
  reconciled against the window's own total. Rows expand; long names pan,
  drag to resize, and show whole on hover.
- **Viewports under rows:** a memory file's text, a skill's runs, an MCP
  server's or tool's calls, an agent type's agents with their conversations
  and definition. Scroll with the wheel or keys, pan sideways, collapse,
  copy, or pop the whole document out into its own pane.
- **Turns tab:** every main-loop turn and its steps, with usage, growth and
  wall time; a step opens its own transcript rows.
- **Messages tab:** the transcript's newest rows in a viewport that follows
  the end as it grows.
- **Scrubbing:** the Window tab steps back through past turns' windows.
- **Shift log:** each real change to the window, logged once, with one
  subagent's run folded into one entry.
- **Footer pill:** `⋐∿⋑ 71%` opens the pane; its wave inverts while a count
  runs.
- **Settings:** `countMode` (`estimate`, or `exact` through the token-count
  API) and `jumpTarget` (where a source link opens a file).
- **Mobile and narrow panes:** plain rows and page buttons where a viewport
  can't draw; the tab row and head fit one row at any width.
- The repository is its own marketplace:
  `/plugin install xray-mod --marketplace jagp/xray-mod`.

### Fixed before release

- Only the main window is counted: a subagent's rows stay out of the table
  and out of a step's growth.
- A compaction rebases the table to what landed since it, unscaled.
- In exact mode, alternating summary and full counts log no phantom shifts,
  and each real change is logged once.
- A first count that fails says why instead of "Measuring…" for ever.
- Large sessions stay inside the engine's size limits: each tab's lines are
  budgeted, overlapping draws share one build, and the attribution ledger
  keeps only what it still needs.
