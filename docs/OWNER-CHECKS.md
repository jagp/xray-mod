# Owner checks

Significant problems the reviewer and Claude could not diagnose without
the owner: a live session, a real terminal, or the owner's judgement.
Started 2026-12-05 when the owner delegated review to a reviewer agent.
Only significant, undiagnosable items go here; settled items are removed
with a note in the task's record in `docs/PLAN.md`.

| # | Task | Check | Why it can't be settled without you |
|---|---|---|---|
| 1 | T11 | Leave a busy tool row (Bash) open while Claude calls it: does each new call show up with its result, or does the viewport stay one call behind until the next? | The redraw's transcript read races the append that started it; the test kit sets the transcript by hand, so only a live session shows the order. |
| 2 | T10 | Run a plugin skill (`plugin:skill`): is it one row in the Skills group, with the open-file link, or two rows (one bare, one prefixed)? | The types don't say whether the breakdown and `skill.prompt` carry the `plugin:` prefix the Skill tool argument does; the twin of the MCP split T11 fixed. |
