# Measuring trimming

- `first-request.py`: your own first request with trimming off and on.
- `run.py`: paired coding tasks from SWE-bench Pro. Billed cost and pass or
  fail for each task under each arm.

## The split, fixed on 2026-12-27 before any task was read

| Use | Repositories | Tasks |
|---|---|---|
| Tuning, open to the working agents | openlibrary, flipt, qutebrowser, NodeBB, navidrome | 356 |
| Reserved for the final test | ansible, teleport, webclients, vuls, element-web, tutanota | 375 |

`run.py` refuses a reserved task without `--final`. Only a separate checking
agent runs those, once, on a version that is no longer changing.

## Arms

- `off`: all of the account's plugins, xray-mod watching only.
- `on`: the same, trimming.
- `clean-off`, `clean-on`: the same two with none of the account's plugins.
  `off` against `clean-off` is what turning unused plugins off would save.

## Who pays

`run.py` runs only with `ANTHROPIC_API_KEY` set, and stops before `--budget`
could be passed. A Claude Max or Ultra plan's monthly API credits pay for
`claude -p` when it runs with a key from the Console organization linked to
the plan
([terms](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)).
Signed in with the plan, the same command uses the plan's limits, so the
runner refuses unless told `--plan`. To make a charge beyond the credits
impossible, leave auto-reload off and hold no purchased credits.

On Ubuntu (WSL on Windows), in a folder that holds this repository:

```
bash xray-mod/bench/setup.sh
bash xray-mod/bench/go.sh --check
bash xray-mod/bench/go.sh --budget 100
```

`setup.sh` installs Docker, Claude Code and the task data. `go.sh` reads the
key from `~/.xray-key` when it isn't in the environment. `--check` spends
about five cents. A batch stops when the API refuses a run (no credit, a bad
key), and the same command carries on from there.

## So far

Two tuning tasks on 2026-12-27, one run per arm, everything passed:

| Task | Off | On | Less |
|---|---|---|---|
| openlibrary a48fd6b | $0.798 | $0.738 | 7% |
| NodeBB 7b8bffd | $0.659 | $0.631 | 4% |

List prices. Two tasks are too few to conclude from. New text written to the
cache was 57% to 74% of each run's cost, most of it tool output.

## Limits

- Claude runs on the host and the project's commands in the task's image
  (`in-env`), so no credential enters an image. Results are not comparable
  to published SWE-bench Pro scores.
- Web search and fetch are off in every arm, and the repository's git history
  is dropped, since either could hold the fix.
