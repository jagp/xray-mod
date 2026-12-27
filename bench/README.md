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

## Limits

- Claude runs on the host and the project's commands in the task's image
  (`in-env`), so no credential enters an image. Results are not comparable
  to published SWE-bench Pro scores.
- Web search and fetch are off in every arm, and the repository's git history
  is dropped, since either could hold the fix.
