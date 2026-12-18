# xray-mod

Stare deeply into your contexts: a Claude Code mod that traces every token
in the context window to its source, in a pane beside the chat. Install and
use: [`plugins/xray-mod/README.md`](plugins/xray-mod/README.md).

## Repo layout

```
plugins/xray-mod/     the installable plugin (only this folder installs)
  hooks/              register.tsx, the pure modules and their tests
  types/              the plugin's $.state contract
  CHANGELOG.md · LICENSE · README.md
docs/                 the plan, review brief, owner checks and held questions
```

Checks, from the repo root: `claude plugin test plugins/xray-mod`,
`npx -y -p typescript@5.6.3 tsc --noEmit -p plugins/xray-mod`, and
`claude plugin validate plugins/xray-mod` (`claude plugin validate .` for
the marketplace).

CI (`.github/workflows/ci.yml`) runs the tests and both validations on
Windows and Linux for every push and pull request. It can't run tsc, because
the typings it needs are written by the engine when it loads the mod, so run
that one yourself.
