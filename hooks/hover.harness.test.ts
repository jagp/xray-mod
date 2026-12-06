import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { linesText, pressRow } from './lines.kit'
import type { LinesProps } from './lines-model'
import { PANE } from './register'
import { paneProps, settle } from './step-view.kit'

// T17 check, end to end through the engine's test kit: on the Window tab a
// table row whose name its column cuts shows the whole name in a box under
// the pointer while the pointer rests on it, drawn by the lines Client; the
// pointer leaving hides it.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const LONG = 'a-skill-whose-name-runs-well-past-its-column'

const setUp = async ($: Engine, on: On) => {
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.measure', (_, e) => e as never)
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: {
    model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
    categories: [{ name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 }, { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 }],
    skills: { includedSkills: 2, totalSkills: 2, tokens: 0, skillFrontmatter: [{ name: LONG, tokens: 300 }, { name: 'short', tokens: 200 }] },
    mcpTools: [], memoryFiles: [], agents: [],
  } } } as never }))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()

  return $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(50) })
}

test("T17 a cut table name shows whole under the pointer while it rests there, and hides when it leaves", async ($, on) => {
  const ui = await setUp($, on)
  await pressRow(ui, 'skill')
  // The block holding the long name's row, and that row.
  const clients = (await ui.findAll({ type: 'Client' })).filter(found => String(found.props.module).endsWith('lines.tsx'))
  const block = clients.find(found => (found.props.props as LinesProps).rows.some(row => row.reveal === LONG))
  expect(block).toBeDefined()
  const key = block?.key as string
  const y = (block?.props.props as LinesProps).rows.findIndex(row => row.reveal === LONG)
  expect(await linesText(ui)).not.toContain(LONG) // cut in its column

  await ui.pointer({ type: 'move', x: 5, y, in: key })
  expect(await linesText(ui)).toContain(LONG) //   revealed, whole
  await ui.pointer({ type: 'leave', x: 5, y, in: key })
  expect(await linesText(ui)).not.toContain(LONG) // hidden again
  await ui.unmount()
})
