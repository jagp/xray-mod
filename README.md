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
  whole text, and pops out into a pane of its own.

Commands beside the pane:

| Command | What it does |
|---|---|
| `/xray-mod-attribution` | The table as text, from a fresh count |
| `/xray-mod-turns` | The turn ledger as text |
| `/xray-mod-count [estimate\|exact]` | Show or set how tokens are counted |

## Settings

Set in `/config` (or `/plugin`, under xray-mod's options):

| Setting | Values | Default | What it does |
|---|---|---|---|
| Count mode | `estimate`, `exact` | `exact` | `exact` counts tool schemas and memory files with the token-count API (one request each); per-call activity is always estimated |
| Jump target | `os`, `claudectl`, `vscode` | `claudectl` | Where a file link opens: `os` a `file:///` link, `claudectl` Explorer with the file selected (needs the claude-tui-dashboard's handler, Windows); `vscode` links as `os` for now |

## Status

Feature-complete and in testing toward 1.0. Estimates are marked `≈`; the active
column is scaled to the engine's own Messages count when estimates exceed it.
