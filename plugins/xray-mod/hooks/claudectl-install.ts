// Makes sure a claudectl:// handler is registered before xray-mod's links use
// one (jumpTarget: claudectl, the default).
//
// TEMPORARY WET COPY (owner, 2026-12-16: "for now, ship another copy of the
// protocol handler ... mark it as a temporary wet (as opposed to DRY)
// solution"). The four files in ../claudectl/ are claude-tui-dashboard's
// statusline/claudectl-* at v1.1.0, byte for byte (../claudectl/WET.md). They
// should go once the handler is its own plugin that both depend on
// (docs/PLAN.md, T35).
//
// The check runs at every interactive session.start, because that is the
// only event an install, an enable, a reload and an update all raise. It
// never runs the register script unless the registry says, for certain, that
// no handler is there:
//   1. not Windows, not interactive (-p, SDK: no link gets clicked), or
//      jumpTarget is not claudectl: nothing to do
//   2. the protocol's command names a launcher (.vbs) that exists: present,
//      nothing to do, whoever registered it (the dashboard, an earlier session)
//   3. the key is there but names no launcher that exists: someone else's, or
//      a half-finished registration; left alone, said in the debug log (every
//      session, so not in the transcript)
//   4. reg cannot answer at all (a control query on HKCU\Software\Classes
//      fails too: a policy, say): unknown, left alone, said in the debug log.
//      reg exits 1 for a missing key and for access denied alike, so a lone
//      failed query is no proof of absence
//   5. no key, and reg answers: run our copy of claudectl-register.ps1, then
//      look again, and say in the transcript whether a handler is there now
// xray-mod never runs claudectl-unregister.ps1: that script restores the
// statusline from its backup and deletes the dashboard's files, which would
// break a live dashboard. It ships only because the register script copies it.

// HKCR is the merged view: a handler registered for the whole machine counts.
export const PROTOCOL_KEY = 'HKCR\\claudectl\\shell\\open\\command'
const CONTROL_KEY = 'HKCU\\Software\\Classes'

export type HandlerState =
  | { kind: 'present'; launcher: string }
  | { kind: 'absent' }
  | { kind: 'foreign'; command: string }
  | { kind: 'unknown' }

export type InstallAction = 'skipped' | 'present' | 'foreign' | 'unknown' | 'registered' | 'failed'

export type Host = {
  // $.process.run, narrowed to what the check reads
  run: (argv: readonly string[]) => Promise<{ exitCode: number; stdout: string; stderr?: string }>
  // $.fs.exists; a rejection (refused, a network path) counts as missing
  exists: (path: string) => Promise<boolean>
  // $.ui.log: a dim transcript line, or the debug log alone
  log: (text: string, to?: 'transcript' | 'debug') => void
}

// The value of a `reg query <key> /ve` answer. Matched on the type column,
// not on "(Default)", which Windows translates.
export const commandValue = (stdout: string): string | undefined =>
  stdout.match(/REG_(?:EXPAND_)?SZ[ \t]+(.+?)\s*$/m)?.[1]

// The launcher a protocol command runs: its quoted .vbs argument.
export const launcherOf = (command: string): string | undefined =>
  command.match(/"([^"]+\.vbs)"/i)?.[1]

// A path with a drive letter: the plugin is installed on Windows.
export const isWindowsPath = (path: string) => /^[A-Za-z]:[\\/]/.test(path)

// What is registered now:
//   1. the protocol's key answers: its command and the .vbs it names; that
//      .vbs exists, present; anything else, foreign
//   2. it doesn't, but the control key does: reg works, so absent
//   3. neither answers: unknown
export const handlerState = async (host: Host): Promise<HandlerState> => {
  const queried = await host.run(['reg', 'query', PROTOCOL_KEY, '/ve'])
  if (queried.exitCode === 0) { //                                                   1
    const command = commandValue(queried.stdout) ?? ''
    const launcher = launcherOf(command)
    const isThere = launcher ? await host.exists(launcher).catch(() => false) : false

    return launcher && isThere ? { kind: 'present', launcher } : { kind: 'foreign', command }
  }
  const control = await host.run(['reg', 'query', CONTROL_KEY, '/ve'])

  return control.exitCode === 0 ? { kind: 'absent' } : { kind: 'unknown' } //        2, 3
}

// Runs the copied register script, wrapped so it leaves no statusline
// backup of its own. The script copies ~/.claude/statusline.js to
// statusline.js.pre-claudectl.bak (once) for the dashboard, which replaces
// the statusline next and restores it on deactivation. xray-mod never touches
// the statusline, so a backup it caused would later be "restored" over the
// person's newer statusline (by Settings > Apps uninstall, or by a dashboard
// activated after, which keeps an existing backup). The wrapper:
//   1. notes whether a backup was there before
//   2. runs the script, unchanged
//   3. removes the backup only if this run made it
// A run killed between 2 and 3 (a session ending within a second of its
// start) leaves the backup; the next run takes it for one that was there.
export const registerArgv = (pluginRoot: string): string[] => {
  const script = `${pluginRoot.replace(/[\\/]+$/, '')}\\claudectl\\claudectl-register.ps1`
  // A PowerShell literal string: every quote PowerShell ends one at
  // (' and the typographic ‘ ’ ‚ ‛) is doubled
  const quoted = `'${script.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`
  const wrapper = [
    "$backup = Join-Path $env:USERPROFILE '.claude\\statusline.js.pre-claudectl.bak'",
    '$hadBackup = Test-Path $backup', //                                               1
    `& ${quoted}`, //                                                                   2
    'if (-not $hadBackup -and (Test-Path $backup)) { Remove-Item -Force $backup }', // 3
  ].join('; ')

  return ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapper]
}

export const ensureHandler = async (
  host: Host,
  { pluginRoot, jumpTarget, isInteractive }: { pluginRoot: string; jumpTarget: string; isInteractive: boolean },
): Promise<InstallAction> => {
  if (jumpTarget !== 'claudectl' || !isInteractive || !isWindowsPath(pluginRoot)) return 'skipped' // 1
  const state = await handlerState(host)
  if (state.kind === 'present') return 'present' //                                  2
  if (state.kind === 'foreign') { //                                                 3
    host.log(`xray-mod: claudectl:// is registered, but its command names no launcher that exists ("${state.command}"); left as it is`, 'debug')
    return 'foreign'
  }
  if (state.kind === 'unknown') { //                                                 4
    host.log('xray-mod: claudectl:// not checked: reg could not read the registry', 'debug')
    return 'unknown'
  }
  const ran = await host.run(registerArgv(pluginRoot)) //                            5
  const after = await handlerState(host)
  if (after.kind !== 'present') {
    host.log(`xray-mod: claudectl:// registration failed (exit ${ran.exitCode}): ${(ran.stderr ?? '').trim() || 'no handler after the run'}`)
    return 'failed'
  }
  host.log('xray-mod: registered claudectl:// (a temporary copy of claude-tui-dashboard\'s handler)')

  return 'registered'
}
