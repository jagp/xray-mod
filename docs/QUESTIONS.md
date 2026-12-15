# Held questions

Questions only the owner can answer. Answered rows are removed; the work an
answer sets goes into docs/PLAN.md as a task.

| # | Question | Default taken | Jared's answer |
|---|---|---|---|
| 7 | You wrote "this should be only the main branch". Installs already follow `main`: the interface-layer marketplace pins xray-mod to the `v1.0.0` tag, which is on `main`. What is still on `develop` is GitHub's default branch for jagp/xray-mod (so the repo page and a bare clone open on `develop`), and the repo's own `/plugin install xray-mod --marketplace jagp/xray-mod`, which reads the default branch. Do you want me to make `main` the default branch of jagp/xray-mod on GitHub? (claude-tui-dashboard, knowledge-hub and omnilog also default to `develop`; cc-gitflow-regulator and truename default to `main`.) | Unchanged: the default branch stays `develop`. | |
| 8 | `jumpTarget: claudectl` needs claude-tui-dashboard's `claudectl://` handler. You asked whether a split-out handler could come by a package manager. Yes: a plugin's `plugin.json` can list `"dependencies": ["claudectl-handler"]` (or `{ "name", "version": "^1.0", "marketplace" }`), and Claude Code installs a missing dependency on `claude plugin install`, update and reload. A bare name resolves in the same marketplace (interface-layer), so both plugins would list it and neither would ship its own copy, which is also how they would not conflict. Version ranges match git tags named `<plugin>--v<version>`. Split the handler into its own interface-layer plugin that both depend on, or ship a copy inside xray-mod? | Unchanged: the default is still `claudectl`; no handler ships with xray-mod. | |
