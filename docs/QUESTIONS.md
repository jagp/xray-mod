# Questions for the owner

Questions held back during the unattended run that started 2026-12-05
(owner: "dont stop to ask me anything, preserve any other questions to a
separate list"). Each was answered with a safe default so work could go on;
the default is named so it can be reversed.

| # | Question | Default taken |
|---|---|---|
| 1 | T13: an open agent row shows each agent's conversation oldest first (newest 40 rows), so a running agent's latest work is at the foot of its section and slides as rows land. Show each agent's rows newest first instead, as tool rows show calls? | Kept oldest first (reads as a conversation); the status `label` at the top gives the live gist. |
| 2 | T15: which license? `claude plugin validate` warns the plugin directory requires a LICENSE file or an SPDX `license` in plugin.json. | None added: a license is the owner's choice. |
| 3 | T15: keep `/xray-mod-viewport-demo`, the T1 spike's 500-line demo pane, in the shipped plugin? | Kept (removals are decided one item at a time). Final review's option: `CommandSpec.isHidden` hides it from the slash menu without removing it. |
| 4 | T15: bump the version to 0.9.0 now, or at the owner's test release? | **Answered 2026-12-05** (owner: "continue with the merge and push to v1 in interfface layer"): skipped 0.9, released as 1.0.0. Was: left at 0.1.0; the owner said "we'll mark it 0.9.x". Final review's note: the install cache is keyed by version (`plugins/cache/xray-mod/xray-mod/0.1.0`), so bump before your install test (that a same-version reinstall doesn't refresh is its inference, unverified). |
| 5 | T15: register xray-mod in the central marketplace (the marketplace-register skill) as part of 0.9? | **Answered 2026-12-05** (owner: "continue with the merge and push to v1 in interfface layer"): registered in the interface-layer marketplace at 1.0.0. Was: not done; the run stopped at "ready to be added". The repo installs on its own (`--marketplace jagp/xray-mod`) once `develop` with T15 is pushed (it is, at T15's merge). |
| 6 | T15: `source: "./"` ships the whole repository with every install, `docs/PLAN.md` (your quotes, the review history), the review lists and 34 test files included. Keep, or move the plugin into a subfolder (or prune what ships)? | Kept: the whole repo ships. |
| 7 | T15: installs follow `develop` (no release branch or tag yet). Cut a `main`/release for installs at 0.9? | **Answered 2026-12-05** (owner: "continue with the merge and push to v1 in interfface layer"): `main` created (at the root commit) and release 1.0.0 merged and tagged `v1.0.0` there. Was: left on `develop`. |
| 8 | T15: two defaults suit your machine: `jumpTarget: claudectl` (needs the tui-dashboard handler, Windows) and `countMode: exact` (a token-count request per schema and memory file each turn end). Keep them as the shipped defaults? | Kept. Final review recommends shipping `os` and `estimate`: `claudectl` is a dead link on Windows without the tui-dashboard handler; `exact` sends one token-count request per tool schema and memory file after every main turn and on every pane or pill open. |
| 9 | T15: every pushed commit carries your personal email address (already public). Switch future commits to a GitHub noreply address? | Unchanged. |
| 10 | T16: the plan said the wave "inverts while a measurement runs". Built as one swap (`∽` for the count's length); want an animated flicker instead (a timer redrawing the footer)? | One swap, no timer. |
| 11 | T17: a memory file's row is labelled by its path's tail; hovering it reveals that tail (when cut), not the whole path. Reveal the whole path instead? | The tail, as labelled. |
| 12 | T18: a count-mode switch (`/xray-mod-count estimate`) used to log the gap between the two counts per row (Checkpoint B rows 1–2 used it to reconcile the table against /context). Diffing like against like (F3) makes it read `count mode → estimate → no change`. Bring the gap back on a switch only? | Left as "no change": the window didn't change; the gap is how the two counts differ, which the table's `≈ est.` label already flags. |
