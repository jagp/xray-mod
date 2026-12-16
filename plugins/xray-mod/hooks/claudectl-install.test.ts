import { expect, test } from 'claude-code/testing'

import { commandValue, ensureHandler, launcherOf, PROTOCOL_KEY, registerArgv } from './claudectl-install'
import type { Host } from './claudectl-install'

// The claudectl:// check (claudectl-install.ts), with a fake host: no test
// here touches this machine's registry or runs the copied scripts.

const ROOT = 'C:\\Users\\me\\.claude\\plugins\\cache\\xray-mod'
const LAUNCHER = 'C:\\Users\\me\\.claude\\claudectl.vbs'
const COMMAND = `"C:\\Windows\\System32\\wscript.exe" "${LAUNCHER}" "%1"`
const answer = (value: string) =>
  `\r\nHKEY_CLASSES_ROOT\\claudectl\\shell\\open\\command\r\n    (Default)    REG_SZ    ${value}\r\n\r\n`
const QUERY = answer(COMMAND)
const ON = { pluginRoot: ROOT, jumpTarget: 'claudectl', isInteractive: true }

// A fake machine:
//   query: what the protocol key answers (undefined: exit 1, no key)
//   files: which paths exist
//   registryWorks: whether the control query answers (false: reg is blocked)
//   registers: whether running the register script leaves a handler there
// It records every command run and every line logged.
const fakeHost = ({ query, files = [], registryWorks = true, registers = true }: {
  query?: string; files?: string[]; registryWorks?: boolean; registers?: boolean
}) => {
  const runs: string[][] = []
  const logs: string[] = []
  const host: Host = {
    run: async argv => {
      runs.push([...argv])
      if (argv[0] !== 'reg') {
        if (registers) { query = QUERY; files.push(LAUNCHER) }
        return { exitCode: registers ? 0 : 1, stdout: '', stderr: registers ? '' : 'boom' }
      }
      if (argv[2] === PROTOCOL_KEY) return query === undefined ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: query }
      return { exitCode: registryWorks ? 0 : 1, stdout: '' }
    },
    exists: async path => files.includes(path),
    log: (text, to) => logs.push(`${to ?? 'transcript'}: ${text}`),
  }

  return { host, runs, logs }
}

const ran = (runs: string[][]) => runs.map(argv => argv[0])

test('the reg query answer gives the command and its launcher, in any Windows language', () => {
  expect(commandValue(QUERY)).toBe(COMMAND)
  expect(launcherOf(COMMAND)).toBe(LAUNCHER)
  expect(commandValue(QUERY.replace('(Default)', '(Standard)'))).toBe(COMMAND)
})

test('a handler already registered, by the dashboard or anyone, is left alone', async () => {
  const { host, runs, logs } = fakeHost({ query: QUERY, files: [LAUNCHER] })
  expect(await ensureHandler(host, ON)).toBe('present')
  expect(runs).toEqual([['reg', 'query', PROTOCOL_KEY, '/ve']])
  expect(logs).toEqual([])
})

test('a key whose launcher is gone, or that has no value, is not overwritten: said in the debug log', async () => {
  for (const query of [QUERY, answer('(value not set)')]) {
    const { host, runs, logs } = fakeHost({ query })
    expect(await ensureHandler(host, ON)).toBe('foreign')
    expect(ran(runs)).toEqual(['reg'])
    expect(logs[0]).toStartWith('debug: xray-mod: claudectl:// is registered, but its command names no launcher')
  }
})

test('a launcher check that rejects (a network path) counts as missing', async () => {
  const { host, runs } = fakeHost({ query: QUERY })
  host.exists = async () => { throw new Error('refused') }
  expect(await ensureHandler(host, ON)).toBe('foreign')
  expect(ran(runs)).toEqual(['reg'])
})

test('a failed query is no proof of absence: when reg cannot read the registry, nothing runs', async () => {
  const { host, runs, logs } = fakeHost({ registryWorks: false })
  expect(await ensureHandler(host, ON)).toBe('unknown')
  expect(ran(runs)).toEqual(['reg', 'reg'])
  expect(logs[0]).toStartWith('debug: xray-mod: claudectl:// not checked')
})

test('no handler: our copy of the register script runs from the plugin folder, then it looks again', async () => {
  const { host, runs, logs } = fakeHost({})
  expect(await ensureHandler(host, { ...ON, pluginRoot: `${ROOT}\\` })).toBe('registered')
  expect(ran(runs)).toEqual(['reg', 'reg', 'powershell.exe', 'reg'])
  expect(runs[2]).toEqual(registerArgv(ROOT))
  expect(logs).toEqual(["transcript: xray-mod: registered claudectl:// (a temporary copy of claude-tui-dashboard's handler)"])
})

test('the wrapper runs the script as a literal path and removes only a backup it caused', () => {
  const argv = registerArgv("C:\\Users\\o'neil\u2019s\\cache\\xray-mod")
  expect(argv.slice(0, 6)).toEqual(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'])
  expect(argv[6]).toBe([
    "$backup = Join-Path $env:USERPROFILE '.claude\\statusline.js.pre-claudectl.bak'",
    '$hadBackup = Test-Path $backup',
    "& 'C:\\Users\\o''neil\u2019\u2019s\\cache\\xray-mod\\claudectl\\claudectl-register.ps1'",
    'if (-not $hadBackup -and (Test-Path $backup)) { Remove-Item -Force $backup }',
  ].join('; '))
})

test('a run that leaves no handler is said in the transcript, whatever its exit code', async () => {
  const { host, logs } = fakeHost({ registers: false })
  expect(await ensureHandler(host, ON)).toBe('failed')
  expect(logs).toEqual(['transcript: xray-mod: claudectl:// registration failed (exit 1): boom'])
  const silent = fakeHost({ registers: false })
  silent.host.run = async argv => (argv[0] === 'reg' && argv[2] === PROTOCOL_KEY ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: '' })
  expect(await ensureHandler(silent.host, ON)).toBe('failed')
  expect(silent.logs[0]).toBe('transcript: xray-mod: claudectl:// registration failed (exit 0): no handler after the run')
})

test('nothing runs off Windows, in a -p or SDK run, or when links do not use claudectl', async () => {
  for (const options of [
    { ...ON, pluginRoot: '/home/me/.claude/plugins/cache/xray-mod' },
    { ...ON, isInteractive: false },
    { ...ON, jumpTarget: 'os' },
  ]) {
    const { host, runs } = fakeHost({})
    expect(await ensureHandler(host, options)).toBe('skipped')
    expect(runs).toEqual([])
  }
})

test('the script that would tear down a live dashboard is never run', async () => {
  for (const query of [undefined, QUERY]) {
    const { host, runs } = fakeHost({ query })
    await ensureHandler(host, ON)
    expect(runs.flat().some(arg => arg.includes('unregister'))).toBe(false)
  }
})
