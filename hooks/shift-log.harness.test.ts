import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { isViewport } from './lines.kit'
import { PANE } from './register'
import { stepViewKit } from './step-view.kit'

// T8c check, end to end through the engine's test kit: the Window tab's
// shift log is a viewport of its own (key "shifts", six rows high) that the
// wheel scrolls in place, instead of the log scrolling with the pane. The
// log is the pane's last thing, so the wheel finds its body from the tree's
// bottom (ui.scroll's contentRows), above the fallback's button row where
// there is one.

type Engine = Parameters<TestBody>[0]

// Shifts as a subagent's steps log them (register.tsx, the turn.step hook):
// "subagent step N → N msgs, own window", one per step, no measuring.
const agentSteps = async ($: Engine, from: number, count: number) => {
  for (let index = from; index < from + count; index += 1) {
    const stream = $.turn.step({ turnId: 'agent-turn', index, model: 'test-model', messageCount: index, agentId: 'agent-1' })
    let next = await stream.next()
    while (!next.done) next = await stream.next()
  }
}

// The pane's tree, as ui.scroll would report it: any count works, since the
// log's body is measured up from its bottom.
const CONTENT_ROWS = 40

// The log's range ("1–6/12"), from whichever drawing the surface has: the
// Client's title, or the fallback's title row.
const logRange = async (ui: { findAll: (query: { type: string }) => Promise<{ text?: string; props?: Record<string, unknown> }[]> }) => {
  const clients = await ui.findAll({ type: 'Client' })
  const client = clients.find(one => (one.props?.props as { title?: string } | undefined)?.title === 'shifts')
  if (client) {
    const props = client.props?.props as { startLine: number; rows: unknown[]; total: number }
    return `${props.startLine + 1}–${props.startLine + props.rows.length}/${props.total}`
  }
  const title = (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '').find(text => text.startsWith('▾ shifts'))

  return /\d+–\d+\/\d+/.exec(title ?? '')?.[0]
}

// The pane with `count` shifts logged, on `surface`, scrolled `offset` rows.
const setUp = async ($: Engine, on: Parameters<TestBody>[1], count: number, surface: 'terminal' | 'mobile' = 'terminal', offset = 0) => {
  const kit = await stepViewKit($, on)
  await agentSteps($, 0, count)
  const ui = await kit.mount(surface, 100, offset)
  // A person's wheel tick at the tree row `row` (pointer rows count from
  // the top of what the pane shows, so the pane's offset comes off).
  const tickAt = (row: number) =>
    $.ui.scroll({
      component: 'Pane', requestId: PANE, offset, by: 1, bodyRows: 20, contentRows: CONTENT_ROWS,
      origin: { kind: 'person' }, pointer: { column: 10, row: row - offset },
    })

  return { kit, ui, tickAt }
}

test('T8c the shift log is a viewport of its own, newest first', async ($, on) => {
  const { ui } = await setUp($, on, 12)
  const drawn = JSON.stringify(await ui.drawn({ in: 'shifts' }))
  expect(drawn).toContain('shifts  1–6/12')
  expect(drawn).toContain('subagent step 11 → 11 msgs, own window')
  expect(drawn).not.toContain('subagent step 5 →')
  await ui.unmount()
})

for (const [surface, below, offset] of [['terminal', 0, 0], ['terminal', 0, 5], ['mobile', 1, 0]] as const) {
  test(`T8c on ${surface}, the pane ${offset} rows down: the wheel takes exactly the log's six rows`, async ($, on) => {
    const { kit, ui, tickAt } = await setUp($, on, 12, surface, offset)
    const last = CONTENT_ROWS - 1 - below // the log's last body row in the tree
    // Just above the log's body, and (on the fallback) its button row: the pane's.
    await tickAt(last - 6)
    if (below > 0) await tickAt(CONTENT_ROWS - 1)
    expect(kit.paneScrolls()).toBe(1 + below)
    expect(await logRange(ui)).toBe('1–6/12')
    // Its first and last body rows: the log's, one line each.
    await tickAt(last - 5)
    await tickAt(last)
    expect(kit.paneScrolls()).toBe(1 + below)
    expect(await logRange(ui)).toBe('3–8/12')
    await ui.unmount()
  })
}

test('T8c a log that fits its viewport leaves the wheel to the pane', async ($, on) => {
  const { kit, ui, tickAt } = await setUp($, on, 3)
  await tickAt(CONTENT_ROWS - 1)
  expect(kit.paneScrolls()).toBe(1)
  await ui.unmount()
})

test('T8c a new shift redraws the log at its top, even when the log is full', async ($, on) => {
  const { ui, tickAt } = await setUp($, on, 12)
  await tickAt(CONTENT_ROWS - 1) // scrolled one line down
  expect(await logRange(ui)).toBe('2–7/12')
  await agentSteps($, 12, 1) // the log stays at 12: its length doesn't change
  expect(await logRange(ui)).toBe('1–6/12')
  expect(JSON.stringify(await ui.drawn({ in: 'shifts' }))).toContain('subagent step 12 →')
  await ui.unmount()
})

test('T8c an empty log says so, with no viewport', async ($, on) => {
  const { ui } = await setUp($, on, 0)
  expect((await ui.findAll({ type: 'Client' })).filter(isViewport)).toHaveLength(0) // the table's lines Clients aside (T8b)
  expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')).toContain('None yet.')
  await ui.unmount()
})
