import { expect, test } from 'claude-code/testing'

import { commandValue, ensureHandler, launcherOf, PROTOCOL_KEY } from './claudectl-install'
import type { Host } from './claudectl-install'

// The claudectl:// check (claudectl-install.ts), with a fake host: no test
// here touches this machine's registry or runs the copied scripts.

const ROOT = 'C:\\Users\\me\\.claude\\plugins\\cache\\xray-mod'
const LAUNCHER = 'C:\\Users\\me\\.claude\\claudectl.vbs'
const QUERY = `\r\nHKEY_CURRENT_USER\\Software\\Classes\\claudectl\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Windows\\System32\\wscript.exe" "${LAUNCHER}" "%1"\r\n\r\n`

// A host whose reg query answers `query` (exit 1 for none), whose files are
// `files`, and which records every command run and every line logged.
const fakeHost = (query: string | undefined, files: string[] = [], registerExit = 0) => {
  const runs: string[][] = []
  const logs: string[] = []
  const host: Host = {
    run: async argv => {
      runs.push([...argv])
      if (argv[0] === 'reg') return query === undefined ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: query }
      return { exitCode: registerExit, stdout: '', stderr: registerExit ? 'boom' : '' }
    },
    exists: async path => files.includes(path),
    log: (text, to) => logs.push(`${to ?? 'transcript'}: ${text}`),
  }

  return { host, runs, logs }
}

const ran = (runs: string[][]) => runs.map(argv => argv[0])

test('the reg query answer gives the command and its launcher, in any Windows language', () => {
  const command = commandValue(QUERY)
  expect(command).toBe(`"C:\\Windows\\System32\\wscript.exe" "${LAUNCHER}" "%1"`)
  expect(launcherOf(command ?? '')).toBe(LAUNCHER)
  expect(commandValue(QUERY.replace('(Default)', '(Standard)'))).toBe(command)
})

test('a handler already registered, by the dashboard or anyone, is left alone', async () => {
  const { host, runs, logs } = fakeHost(QUERY, [LAUNCHER])
  expect(await ensureHandler(host, { pluginRoot: ROOT, jumpTarget: 'claudectl' })).toBe('present')
  expect(runs).toEqual([['reg', 'query', PROTOCOL_KEY, '/ve']])
  expect(logs).toEqual([])
})

test('a key whose launcher is gone is someone else\'s: not overwritten, said in the debug log', async () => {
  const { host, runs, logs } = fakeHost(QUERY, [])
  expect(await ensureHandler(host, { pluginRoot: ROOT, jumpTarget: 'claudectl' })).toBe('foreign')
  expect(ran(runs)).toEqual(['reg'])
  expect(logs[0]).toStartWith('debug: xray-mod: claudectl:// is registered to')
})

test('a launcher check that rejects (a network path) counts as missing', async () => {
  const { host, runs } = fakeHost(QUERY)
  host.exists = async () => { throw new Error('refused') }
  expect(await ensureHandler(host, { pluginRoot: ROOT, jumpTarget: 'claudectl' })).toBe('foreign')
  expect(ran(runs)).toEqual(['reg'])
})

test('no handler: our copy of the register script runs, from the plugin folder', async () => {
  const { host, runs, logs } = fakeHost(undefined)
  expect(await ensureHandler(host, { pluginRoot: `${ROOT}\\`, jumpTarget: 'claudectl' })).toBe('registered')
  expect(runs[1]).toEqual([
    'powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', `${ROOT}\\claudectl\\claudectl-register.ps1`,
  ])
  expect(logs[0]).toStartWith('transcript: xray-mod: registered claudectl://')
})

test('a failed registration is said in the transcript', async () => {
  const { host, logs } = fakeHost(undefined, [], 1)
  expect(await ensureHandler(host, { pluginRoot: ROOT, jumpTarget: 'claudectl' })).toBe('failed')
  expect(logs[0]).toBe('transcript: xray-mod: claudectl:// registration failed (exit 1): boom')
})

test('nothing runs off Windows, or when links do not use claudectl', async () => {
  for (const options of [
    { pluginRoot: '/home/me/.claude/plugins/cache/xray-mod', jumpTarget: 'claudectl' },
    { pluginRoot: ROOT, jumpTarget: 'os' },
  ]) {
    const { host, runs } = fakeHost(undefined)
    expect(await ensureHandler(host, options)).toBe('skipped')
    expect(runs).toEqual([])
  }
})

test('the script that would tear down a live dashboard is never run', async () => {
  for (const query of [undefined, QUERY]) {
    const { host, runs } = fakeHost(query)
    await ensureHandler(host, { pluginRoot: ROOT, jumpTarget: 'claudectl' })
    expect(runs.flat().some(arg => arg.includes('unregister'))).toBe(false)
  }
})
