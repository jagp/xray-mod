# Owner checks

Significant problems the reviewer and Claude could not diagnose without
the owner: a live session, a real terminal, or the owner's judgement.
Started 2026-12-05 when the owner delegated review to a reviewer agent.
Only significant, undiagnosable items go here; settled items are removed
with a note in the task's record in `docs/PLAN.md`.

| # | Task | Check | Why it can't be settled without you |
|---|---|---|---|
| 1 | T11, T12, T13 | Leave a busy tool row (Bash), or a running agent's row, open while Claude works, and watch the Messages tab to a turn's end: does each new call show up with its result, and the turn's last response, or does each view stay one row behind until the next? | The redraw's transcript read races the append that started it; the test kit sets the transcript by hand, so only a live session shows the order. |
| 2 | T10 | Run a plugin skill (`plugin:skill`): is it one row in the Skills group, with the open-file link, or two rows (one bare, one prefixed)? | The types don't say whether the breakdown and `skill.prompt` carry the `plugin:` prefix the Skill tool argument does; the twin of the MCP split T11 fixed. |
| 3 | T12 | At your usual pane width (about 35 columns), is the tab row (Window, Turns, Messages) one row, and does the wheel still scroll an open viewport where the pointer is? | The labels now shorten to fit by the project's cell arithmetic, but what a real terminal paints for an over-wide row (clip or wrap: a wrap moves every viewport's wheel target by a row) is not in the types. |
| 4 | T13 | Run a plugin's agent, or ask for a type in other casing: does its Agents row open to list the running agent, or say none is listed? | The row matches the list's resolved type to the type the model wrote; the types don't say what the engine resolves (case, a bare plugin name). |
| 5 | T14 | In a long session (hundreds of calls, no compaction), open the Bash row or a skill's row: does the pane stay responsive as calls land? | Each landing re-reads up to 4096 transcript rows; the read's wall time is only measurable live. If slow, the remedy is in the types: seed with `last`, then read on with `after`. |
| 6 | T15 | On a clean profile, install by each route in the README (the `/plugin install` line in a session, the shell line, the desktop app's steps): does each install and load xray-mod, with the prompts the README describes? | An install writes user settings, so neither Claude nor the reviewer ran one; only the manifests' shape and the CLI flag are verified. |
| 7 | T16 | Does the footer pill draw `⋐∿⋑ 71%` cleanly in your terminal and font (each glyph one cell, nothing as a box), and does the wave visibly turn to `∽` while a count runs? | The kit never paints; glyph width and font coverage are the terminal's. |
| 8 | T17 | Hover a long skill or server name in the open table, a long turn line, and (in a past window, narrow pane) the scrub label: does a box with the whole text appear under the pointer, cleanly over the rows beneath, and vanish when the pointer leaves? At your ~35-column pane nearly every table row qualifies (each runs past the edge), so moving down the table pops a box over the rows you are heading for: acceptable, or reveal only cut names, or put the box above? And if the pane scrolls under a resting pointer, does the box follow or linger? | The kit draws the box but never paints; whether it covers the rows beneath, and how the engine's reveal shows on terminal and desktop, needs a real surface. |
