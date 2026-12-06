# Test gap audit — release 1.0.0

Run 2026-12-05 at the release gate (test-gap-audit skill) on `release/1.0.0`.

## What was checked

- **Inventory:** every non-test module in `hooks/` is imported by at least one
  test file, except the two Client modules, `lines.tsx` and `viewport.tsx`.
  The engine's kit draws both when a pane mounts, and the harness tests
  drive them with pointer and key events (`viewport.harness`, `hover.harness`,
  `pane.harness`, and `lines.kit` through every tab test).
- **Edge cases already pinned:** Windows CRLF line ends, unreadable files
  (`ENOENT`), a refused count (`deny`), compaction (rebase, skip,
  precompute), subagent rows, size budgets at 800–900 rows and a 4096-row
  read, mobile and 40-column panes, and the cut glyph `…`.
- **Adversarial pass:** done task by task during the run. Each T11–T18 test
  was mutation-checked (the fix reverted, and the test seen to fail), and
  the whole-repo review ported its own probes as tests (`accounting.harness`,
  re-review RE1, RE2, RE4).
- **Flakiness:** the full suite ran three times in a row, 217 pass each time.
  Timing-heavy tests use the kit's `timeoutMs`, not sleeps.

## Gap table

| Behavior | Gap | Severity | Test added |
|---|---|---|---|
| Live engine behavior (tool call order, plugin-skill names, desktop app, `/clear` and resume, install prompts) | The kit can't reproduce it | Medium | None possible; each is in `docs/OWNER-CHECKS.md` |
| Summary and full counts reading Messages growth alike | Only seen with the kit's stand-in counts | Medium | None possible; owner check #13 |
| `lines.tsx` and `viewport.tsx` | No unit test of their own | Low | None; covered end to end by the harness tests |

No test was added at the gate: every gap that remains needs a live session.
