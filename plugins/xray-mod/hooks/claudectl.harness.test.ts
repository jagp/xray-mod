import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { PROTOCOL_KEY } from './claudectl-install'
import { settle } from './step-view.kit'

// The claudectl:// check's wiring (register.tsx, session.start), end to end
// through the engine's test kit. The kit has no process, so hooks beneath the
// plugin answer `$.process.run` and `$.fs.exists` and record what the plugin
// asked: nothing here reaches this machine's registry.

const REGISTERED = '    (Default)    REG_SZ    "C:\\Windows\\System32\\wscript.exe" "C:\\h\\.claude\\claudectl.vbs" "%1"\r\n'

// Answers beneath the plugin: reg says `protocol` for the claudectl key
// (undefined: no key) and works for the control key; anything else exits 0.
// Returns the argv of every command the plugin ran.
const machine = (on: Parameters<TestBody>[1], protocol: string | undefined) => {
  const asked: string[][] = []
  on('process.run', (_, e) => {
    asked.push([...e.argv])
    const isProtocol = e.argv[0] === 'reg' && e.argv[2] === PROTOCOL_KEY

    return { value: { exitCode: isProtocol && protocol === undefined ? 1 : 0, stdout: isProtocol ? protocol ?? '' : '', stderr: '' } } as never
  })
  on('fs.exists', () => ({ value: true }) as never)
  on('command.register', () => ({ value: { command: 'x' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.log', () => ({ value: undefined }) as never)

  return asked
}

const START = { cwd: 'C:\\work', surface: 'terminal', isInteractive: true } as const

// The check runs only where the plugin's folder has a drive letter
// (claudectl-install.ts#isWindowsPath), so the two tests that expect it to
// ask the registry hold on Windows alone; elsewhere they expect nothing.
// This file's own URL carries the same folder's drive letter, or none.
const ON_WINDOWS = /^file:\/\/\/[A-Za-z]:/.test((import.meta as { url?: string }).url ?? '')

test('T35 by default, a session start asks the registry, and leaves a registered handler alone', async ($, on) => {
  const asked = machine(on, REGISTERED)
  await $.session.start(START)
  await settle()
  expect(asked).toEqual(ON_WINDOWS ? [['reg', 'query', PROTOCOL_KEY, '/ve']] : [])
})

test('T35 with no handler, it runs the register script from the plugin\'s own claudectl folder', async ($, on) => {
  const asked = machine(on, undefined)
  await $.session.start(START)
  await settle()
  if (!ON_WINDOWS) return expect(asked).toEqual([])
  const powershell = asked.find(argv => argv[0] === 'powershell.exe') ?? []
  expect(powershell.at(-1)).toMatch(/& '[A-Za-z]:\\.*\\claudectl\\claudectl-register\.ps1'/)
})

test('T35 with jumpTarget os, nothing is asked', { options: { jumpTarget: 'os' } }, async ($, on) => {
  const asked = machine(on, undefined)
  await $.session.start(START)
  await settle()
  expect(asked).toEqual([])
})

test('T35 in a -p or SDK run, nothing is asked', async ($, on) => {
  const asked = machine(on, undefined)
  await $.session.start({ ...START, isInteractive: false })
  await settle()
  expect(asked).toEqual([])
})
