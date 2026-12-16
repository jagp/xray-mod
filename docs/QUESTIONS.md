# Held questions

Questions only the owner can answer. Answered rows are removed; the work an
answer sets goes into docs/PLAN.md as a task.

| # | Question | Default taken | Jared's answer |
|---|---|---|---|
| 8 | `jumpTarget: claudectl` needs claude-tui-dashboard's `claudectl://` handler. You asked whether a split-out handler could come by a package manager. Yes: a plugin's `plugin.json` can list `"dependencies": ["claudectl-handler"]` (or `{ "name", "version": "^1.0", "marketplace" }`), and Claude Code installs a missing dependency on `claude plugin install`, reload and (from v2.1.319) `claude plugin update`. Three limits: a bare name resolves only in the marketplace the plugin was installed from, so the handler would have to be listed in interface-layer and in xray-mod's own repo marketplace (or the README's `--marketplace jagp/xray-mod` install would not find it; a cross-marketplace dependency needs that marketplace's `allowCrossMarketplaceDependenciesOn`); version ranges match git tags named `<plugin>--v<version>`; and the docs don't say whether two plugins depending on one share a single installed copy, which is what would keep them from conflicting. Split the handler into its own interface-layer plugin that both depend on, or ship a copy inside xray-mod? | Unchanged: the default is still `claudectl`; no handler ships with xray-mod. | |
