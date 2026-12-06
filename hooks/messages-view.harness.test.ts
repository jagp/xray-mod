import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { PANE } from './register'
import { paneProps, settle, viewportRange } from './step-view.kit'

// T12 check, end to end through the engine's test kit: the Messages tab is
// one viewport over the transcript's newest rows that stands at its end as
// rows land, lets go when the wheel scrolls it up, and follows again once
// scrolled back down.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [], memoryFiles: [], agents: [],
}

// The engine beneath, /xrm run, the pane mounted on a terminal. `call`
// stores one Bash call and its result through the plugin's session.append
// hook (so lastUuid moves) and adds both to what messages({ last }) reads.
const setUp = async ($: Engine, on: On) => {
  const rows: SessionMessage[] = []
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  on('session.measure', (_, e) => e as never)
  on('session.messages', (_, e) => ({ value: rows.slice(-((e as { last?: number }).last ?? 4096)) }) as never)
  on('ui.scroll', () => ({}))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(100) })

  let uuid = 0
  const call = async (number: number) => {
    const id = `c${number}`
    const append = (message: Record<string, unknown>, door: string, origin: Record<string, unknown>) =>
      $.session.append({ uuid: `row-${(uuid += 1)}`, door, origin, message } as Parameters<typeof $.session.append>[0])
    await append({ type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `echo ${number}` } }] }, 'response', { kind: 'model', model: 'm' })
    await append({ type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `out ${number}` }] }, 'tool-result', { kind: 'tool', tool: 'Bash' })
    rows.push(
      { role: 'assistant', text: '', toolUses: [{ tool_use_id: id, tool: 'Bash', input: { command: `echo ${number}` }, text: `out ${number}` }] },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: `out ${number}` } as never] },
    )
    await settle()
  }
  // A person's wheel tick over the viewport's body (the pane's head is 4
  // rows, then the viewport's title row: its body starts at row 5).
  const wheel = async (by: number) => {
    // offset: where the tick would move the pane, as the engine sends it (the row shown now plus `by`, clamped)
    await $.ui.scroll({ component: 'Pane', requestId: PANE, offset: Math.max(0, by), by, bodyRows: 40, contentRows: 60, origin: { kind: 'person' }, pointer: { column: 10, row: 8 } })
    await settle() // the redraw its state write starts
  }

  return { ui, call, wheel }
}

const range = (ui: Awaited<ReturnType<typeof setUp>>['ui']) => viewportRange(ui, 'messages', 'transcript')

test('T12 the Messages tab stands at the transcript end as rows land, lets go when scrolled up, follows again at the end', async ($, on) => {
  const { ui, call, wheel } = await setUp($, on)
  await ui.press({ key: 'tab-messages' })
  expect(JSON.stringify(await ui.drawn())).toContain('No messages yet.')

  // 10 calls, 8 laid-out rows each (2 headed sections of 2 lines, a blank
  // between): longer than the viewport's 20 rows, shown from the end.
  for (let number = 1; number <= 10; number += 1) await call(number)
  const atEnd = await range(ui)
  expect(atEnd).toMatch(/^\d+–(\d+)\/\1$/) // the last row shown is the last row
  expect(JSON.stringify(await ui.drawn())).toContain('out 10')

  await call(11) // a row lands: the view moves with it
  expect(await range(ui)).toMatch(/^\d+–(\d+)\/\1$/)
  expect(JSON.stringify(await ui.drawn())).toContain('out 11')

  await wheel(-6) // scrolled up: it lets go
  const held = await range(ui)
  expect(held).not.toMatch(/^\d+–(\d+)\/\1$/)
  await call(12)
  expect((await range(ui))?.split('/')[0]).toBe(held?.split('/')[0]) // rows land below, the view holds

  await wheel(1_000) // back down to the end: it follows again
  await call(13)
  expect(await range(ui)).toMatch(/^\d+–(\d+)\/\1$/)
  expect(JSON.stringify(await ui.drawn())).toContain('out 13')
  await ui.unmount()
})

// The viewport Client's visible rows' text, as drawn.
const shownText = async (ui: Awaited<ReturnType<typeof setUp>>['ui']) => {
  const client = (await ui.findAll({ type: 'Client' })).find(one => one.key === 'messages')
  return JSON.stringify((client?.props?.props as { rows: unknown[] } | undefined)?.rows)
}

test('T12 past a full read, a view scrolled up keeps its text as rows land; back on the tab it follows again', async ($, on) => {
  const { ui, call, wheel } = await setUp($, on)
  await ui.press({ key: 'tab-messages' })
  for (let number = 1; number <= 35; number += 1) await call(number) // 70 rows: more than one read's 60
  await ui.drawn() // the last landing's draw done, so the wheel scrolls the document it laid out
  await wheel(-6)
  const before = await shownText(ui)
  await call(36) // the oldest row leaves the read; the held document doesn't
  expect(await shownText(ui)).toBe(before)

  // Away and back: it follows from the end again, with the rows landed since.
  await ui.press({ key: 'tab-turns' })
  await ui.press({ key: 'tab-messages' })
  expect(await range(ui)).toMatch(/^\d+–(\d+)\/\1$/)
  expect(JSON.stringify(await ui.drawn())).toContain('out 36')
  await ui.unmount()
})
