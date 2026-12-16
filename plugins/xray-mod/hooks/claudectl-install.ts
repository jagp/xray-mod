// Makes sure a claudectl:// handler is registered before xray-mod's links use
// one (jumpTarget: claudectl, the default).
//
// TEMPORARY WET COPY (owner, 2026-12-16: "for now, ship another copy of the
// protocol handler ... mark it as a temporary wet (as opposed to DRY)
// solution"). The four files in ../claudectl/ are claude-tui-dashboard's
// statusline/claudectl-* at v1.1.0, byte for byte (../claudectl/WET.md). They
// should go once the handler is its own plugin that both depend on
// (QUESTIONS #8 had the split as the other way).
//
// The check runs at every session.start, because that is the only event an
// install, an enable, a reload and an update all raise. It never overwrites a
// handler that is already there:
//   1. not Windows, or jumpTarget is not claudectl: nothing to do
//   2. the protocol key names a launcher (.vbs) that exists: present, nothing
//      to do, whoever registered it (the dashboard, or an earlier session)
//   3. the key exists but its launcher is missing or unreadable: someone
//      else's, broken or not; left alone, and said in the debug log (every
//      session, so not in the transcript)
//   4. no key: run our copy of claudectl-register.ps1, and say so (or say
//      why it failed) in the transcript
// xray-mod never runs claudectl-unregister.ps1: that script restores the
// statusline from its backup and deletes the dashboard's files, which would
// break a live dashboard. It ships only because the register script copies it.

export const PROTOCOL_KEY = 'HKCU\\Software\\Classes\\claudectl\\shell\\open\\command'

export type HandlerState =
  | { kind: 'present'; launcher: string }
  | { kind: 'absent' }
  | { kind: 'foreign'; command: string }

export type InstallAction = 'skipped' | 'present' | 'foreign' | 'registered' | 'failed'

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
//   1. reg query fails: no key, so absent
//   2. the key's command and the .vbs it names
//   3. that .vbs exists: present; anything else is someone else's, foreign
export const handlerState = async (host: Host): Promise<HandlerState> => {
  const queried = await host.run(['reg', 'query', PROTOCOL_KEY, '/ve'])
  if (queried.exitCode !== 0) return { kind: 'absent' } //                1
  const command = commandValue(queried.stdout) ?? '' //                  2
  const launcher = launcherOf(command)
  const isThere = launcher ? await host.exists(launcher).catch(() => false) : false

  return launcher && isThere ? { kind: 'present', launcher } : { kind: 'foreign', command } // 3
}

export const ensureHandler = async (
  host: Host,
  { pluginRoot, jumpTarget }: { pluginRoot: string; jumpTarget: string },
): Promise<InstallAction> => {
  if (jumpTarget !== 'claudectl' || !isWindowsPath(pluginRoot)) return 'skipped' // 1
  const state = await handlerState(host)
  if (state.kind === 'present') return 'present' //                                  2
  if (state.kind === 'foreign') { //                                                 3
    host.log(`xray-mod: claudectl:// is registered to "${state.command}", whose launcher is missing; left as it is`, 'debug')
    return 'foreign'
  }
  const script = `${pluginRoot.replace(/[\\/]+$/, '')}\\claudectl\\claudectl-register.ps1` // 4
  const ran = await host.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script])
  if (ran.exitCode !== 0) {
    host.log(`xray-mod: claudectl:// registration failed (exit ${ran.exitCode}): ${(ran.stderr ?? '').trim()}`)
    return 'failed'
  }
  host.log('xray-mod: registered claudectl:// (a temporary copy of claude-tui-dashboard\'s handler)')

  return 'registered'
}
