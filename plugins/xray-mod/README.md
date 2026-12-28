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
| Jump target | `os`, `claudectl`, `vscode` | `claudectl` | Where a file link opens: `os` a `file:///` link, `claudectl` Explorer with the file selected (Windows; see [The claudectl:// handler](#the-claudectl-handler)); `vscode` links as `os` for now |
| Trim context | `off`, `on` | `off` | Shorten what Claude Code sends before you type; see [Trimming](#trimming) |

## Trimming

Off by default: until you turn it on, xray-mod only watches. With `trim: on`,
from the next session:

- Built-in tools coding work rarely calls first (`Workflow`,
  `ScheduleWakeup`, `Agent` and others) wait behind ToolSearch. Their names
  stay listed; using one costs one extra short request.
- The skill, agent and deferred-tool lists are shortened: a plugin's skills
  share a line by name, and descriptions are cut. In a very large setup
  (over about 55 plugin skills) the largest plugins show their first few
  names; the model finds the rest with a `find_skill` tool.
- An MCP server's instructions are cut to their opening. The whole text
  follows when one of the server's tools loads.

Only text on its way in is shortened. Nothing already sent is changed, so
trimming never makes Claude Code pay to cache the conversation again. If a
list has a shape xray-mod doesn't know, or a trimming hook fails, the text
goes out as Claude Code wrote it.

First request, one `claude -p` run each on Claude Code 2.1.358:

| Setup | Off | On |
|---|---|---|
| About 40 plugins, 270 skills | 36,308 | 11,984 |
| No plugins | 20,065 | 8,440 |
| A subagent (first setup) | 22,117 | 7,904 |

What this does to the cost of whole tasks, and to how often they succeed, is
not measured yet. The trade-off to know: with shorter descriptions the model
may reach for a skill or a subagent less often on its own.

## The claudectl:// handler

With `jumpTarget: claudectl` (the default) on Windows, a source link opens
Explorer through a `claudectl://` handler. claude-tui-dashboard registers that
handler, and xray-mod now ships a copy of it, so the links work without the
dashboard. The copy is temporary (`claudectl/WET.md`).

- **When xray-mod registers it:** at the start of an interactive session, and
  only when the registry shows no `claudectl://` handler at all. A handler
  already there, the dashboard's or anyone's, is left alone. A line in the
  transcript says when xray-mod registered one.
- **What registering writes:** the `HKCU\Software\Classes\claudectl` key; the
  files `claudectl-handler.ps1`, `claudectl.vbs` and `claudectl-unregister.ps1`
  in `~/.claude`; and an entry in Settings > Apps, named "Claude Control
  Protocol (claudectl)", whose publisher reads "claude-tui-dashboard
  (local)", because the files are the dashboard's.
- **Removing it:** uninstalling xray-mod leaves the handler in place. Settings
  > Apps > "Claude Control Protocol (claudectl)" > Uninstall removes it, and
  with it the dashboard's links if the dashboard is installed: that uninstall
  is the dashboard's own, and restores the statusline it saved when it was
  activated. xray-mod registers the handler again at the next session unless
  `jumpTarget` is set to `os`.

## Status

Released at 2.0.0; each release is in CHANGELOG.md. The static column is counted
exactly (the token-count API, one request per tool schema and memory file, on
open and at each turn's end; mid-turn it keeps the last exact count until a
static row moves, such as a tool search loading schemas, and the sum line then
says those rows are estimates until the turn's end); the active column is an estimate (characters ÷ 4, marked `≈`
on the sum line), scaled to the engine's own Messages count when it exceeds it.
