import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { PANE } from './register'
import { stepViewKit } from './step-view.kit'

// T8c check, end to end through the engine's test kit: the Window tab's
// shift log is a viewport of its own (key "shifts", a few rows high) that
// the wheel scrolls in place, instead of the log scrolling with the pane.
// The log's rows are the pane's last, so the wheel finds them from the
// tree's bottom (ui.scroll's contentRows).

// Shifts as a subagent's steps log them (register.tsx, the turn.step hook):
// "subagent step N → N msgs, own window", one per step, no measuring.
const agentSteps = async ($: Parameters<TestBody>[0], from: number, count: number) => {
  for (let index = from; index < from + count; index += 1) {
    const stream = $.turn.step({ turnId: 'agent-turn', index, model: 'test-model', messageCount: index, agentId: 'agent-1' })
    let next = await stream.next()
    while (!next.done) next = await stream.next()
  }
}

test('T8c the shift log scrolls in a viewport of its own, newest first', async ($, on) => {
  const kit = await stepViewKit($, on)
  await agentSteps($, 0, 12)
  const ui = await kit.mount('terminal')
  const drawn = async () => JSON.stringify(await ui.drawn({ in: 'shifts' }))

  // Newest first, six rows at a time.
  const first = await drawn()
  expect(first).toContain('shifts  1–6/12')
  expect(first).toContain('subagent step 11 → 11 msgs, own window')
  expect(first).not.toContain('subagent step 5 →')

  // The wheel over its rows (the tree's last six) scrolls the log, not the pane.
  const contentRows = 40
  await $.ui.scroll({
    component: 'Pane', requestId: PANE, offset: 0, by: 3, bodyRows: 60, contentRows,
    origin: { kind: 'person' }, pointer: { column: 10, row: contentRows - 2 },
  })
  expect(kit.paneScrolls()).toBe(0)
  expect(await drawn()).toContain('4–9/12')

  // Above its rows, the pane scrolls.
  await $.ui.scroll({
    component: 'Pane', requestId: PANE, offset: 0, by: 3, bodyRows: 60, contentRows,
    origin: { kind: 'person' }, pointer: { column: 10, row: contentRows - 8 },
  })
  expect(kit.paneScrolls()).toBe(1)
  await ui.unmount()
})

test('T8c a new shift redraws the log at once, even when the log is full', async ($, on) => {
  const kit = await stepViewKit($, on)
  await agentSteps($, 0, 12)
  const ui = await kit.mount('terminal')
  expect(JSON.stringify(await ui.drawn({ in: 'shifts' }))).toContain('subagent step 11 →')
  await agentSteps($, 12, 1) // the log stays at 12: its length doesn't change
  expect(JSON.stringify(await ui.drawn({ in: 'shifts' }))).toContain('subagent step 12 →')
  await ui.unmount()
})

test('T8c an empty log says so, with no viewport', async ($, on) => {
  const kit = await stepViewKit($, on)
  const ui = await kit.mount('terminal')
  expect(JSON.stringify(await ui.findAll({ type: 'Client' }))).not.toContain('"shifts"')
  await ui.unmount()
})
