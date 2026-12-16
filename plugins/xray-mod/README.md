# xray-mod

Stare deeply into your contexts. A Claude Code mod that opens a pane beside
the chat and breaks the context window down by where each token came from:
the static overhead every request pays (system prompt, tool schemas, skill
listings, memory files, agent descriptions) and what each skill, tool, MCP
server and agent has actually added to the conversation.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install xray-mod --marketplace jagp/xray-mod
```

Answer `y` to add the marketplace, then pick a scope (user is first).

From a shell:

```
claude plugin install xray-mod --marketplace jagp/xray-mod
```

In the desktop app, where `/plugin` does not run: click + next to the prompt
box, then Plugins, Add marketplace with `jagp/xray-mod`, then Add plugin.

## Use

- `/xray-mod` (or `/xrm`) opens the pane. The footer also carries a live
  lens pill, `⋐∿⋑ 71%`, that opens it; its wave turns over (`∽`) while a
  count is running.
- **Window** tab: the two-column table, static and active tokens per
  source, every group expandable. A memory file, skill, MCP server,
  built-in tool or agent type opens beneath its row in a scrollable
  viewport: the file's text, the skill's runs, the tool's calls with their
  inputs and results, the agents and their own conversations. Step back
  through past turns' windows with the scrub bar.
- **Turns** tab: what each recent turn and each of its steps cost and
  added, cache split included; a step opens to the rows it added.
- **Messages** tab: the transcript's newest rows, following the end as the
  conversation grows.
- A viewport scrolls with the wheel or the keys once clicked, copies its
  whole text, and pops out into a pane of its own; where that pane would
  open behind this one, the document shows here instead, with `back`.

Commands beside the pane:

| Command | What it does |
|---|---|
| `/xray-mod-attribution` | The table as text, from a fresh count |
| `/xray-mod-turns` | The turn ledger as text |

## Settings

Set in `/config` (or `/plugin`, under xray-mod's options):

| Setting | Values | Default | What it does |
|---|---|---|---|
| Jump target | `os`, `claudectl`, `vscode` | `claudectl` | Where a file link opens: `os` a `file:///` link, `claudectl` Explorer with the file selected (Windows; xray-mod registers a copy of claude-tui-dashboard's `claudectl://` handler if none is registered, and leaves one already there alone); `vscode` links as `os` for now |

## Status

Released at 1.0; post-1.0 changes are under Unreleased in CHANGELOG.md. The static column is counted
exactly (the token-count API, one request per tool schema and memory file, on
open and at each turn's end; mid-turn it keeps the last exact count until a
static row moves, such as a tool search loading schemas, and the sum line then
says those rows are estimates until the turn's end); the active column is an estimate (characters ÷ 4, marked `≈`
on the sum line), scaled to the engine's own Messages count when it exceeds it.
