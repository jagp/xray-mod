# Temporary WET copy: the claudectl:// handler

**WET, not DRY, on purpose, and temporary.** The four other files in this
folder are copied byte for byte from claude-tui-dashboard. Don't edit them
here: a fix goes into claude-tui-dashboard, and this folder is then copied
again from its release.

| File | Source |
|---|---|
| `claudectl-handler.ps1` | `plugins/claude-tui-dashboard/statusline/claudectl-handler.ps1` |
| `claudectl-register.ps1` | `plugins/claude-tui-dashboard/statusline/claudectl-register.ps1` |
| `claudectl-unregister.ps1` | `plugins/claude-tui-dashboard/statusline/claudectl-unregister.ps1` |
| `claudectl.vbs` | `plugins/claude-tui-dashboard/statusline/claudectl.vbs` |

Source: jagp/claude-tui-dashboard, tag `v1.1.0` (commit `5709118`), copied
2026-12-16. Each file's git blob hash matched its source's at the copy
(`git hash-object <file>` against `git rev-parse v1.1.0:<path>`).

**Why there's a copy.** xray-mod's default `jumpTarget` is `claudectl`. Its
links don't work without a registered handler, and someone who installs
xray-mod alone has none. The owner chose a copy for now (2026-12-16). The
lasting fix is to move the handler into its own plugin, which xray-mod and
claude-tui-dashboard would both list under `dependencies`. When that ships,
delete this folder, `hooks/claudectl-install.ts` with its two tests (`claudectl-install.test.ts`, `claudectl.harness.test.ts`), the `ensureHandler` call in `hooks/register.tsx`'s session.start, and the README's "The claudectl:// handler" section.

**How xray-mod uses it** (`hooks/claudectl-install.ts`):

- At each interactive session start (the only event that install, enable,
  reload and update all raise), and only on Windows with
  `jumpTarget: claudectl`, it checks `HKCR\claudectl\shell\open\command`.
- If the key names a `.vbs` that exists, a handler is already in place (the
  dashboard's, or one an earlier session registered), and it is left alone.
- If the key exists but its launcher doesn't, it is left alone, with a line
  in the debug log.
- If `reg` can't read the registry at all, it does nothing.
- Only when there is no key, and `reg` works, does it run
  `claudectl-register.ps1` from this folder, inside a wrapper that removes
  the `statusline.js.pre-claudectl.bak` backup if the run made it. The script
  makes that backup for the dashboard, which replaces the statusline; xray-mod
  doesn't, so a backup it caused would later overwrite a newer statusline.
- Afterwards it looks again, and says in the transcript whether a handler is
  there.
- `claudectl-unregister.ps1` is never run by xray-mod. That script restores
  `statusline.js` from its backup and deletes the dashboard's files, which
  would break a live dashboard. It ships only because the register script
  copies it next to the handler, where Settings > Apps uninstall runs it.
