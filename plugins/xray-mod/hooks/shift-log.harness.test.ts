import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { isViewport } from './lines.kit'
import { PANE } from './register'
import { agentSteps, stepViewKit, viewportRange } from './step-view.kit'

// T8c check, end to end through the engine's test kit: the Window tab's
// shift log is a viewport of its own (key "shifts", six rows high) that the
// wheel scrolls in place, instead of the log scrolling with the pane. The
// log is the pane's last thing, so the wheel finds its body from the tree's
// bottom (ui.scroll's contentRows), above the frame's foot (T21) and the
// fallback's button row where there is one.

type Engine = Parameters<TestBody>[0]

// The pane's tree, as ui.scroll would report it: any count works, since the
// log's body is measured up from its bottom.
const CONTENT_ROWS = 40
// The log's last body row in the tree on a Client surface: above the frame's foot.
const LAST_BODY_ROW = CONTENT_ROWS - 2

// The log's range ("1–6/12"), from whichever drawing the surface has.
const logRange = (ui: Parameters<typeof viewportRange>[0]) => viewportRange(ui, 'shifts', 'shifts')

// The pane with `count` shifts logged, on `surface`, scrolled `offset` rows.
const setUp = async ($: Engine, on: Parameters<TestBody>[1], count: number, surface: 'terminal' | 'mobile' = 'terminal', offset = 0) => {
  const kit = await stepViewKit($, on)
  await agentSteps($, 0, count)
  const ui = await kit.mount(surface, 100, offset)
  // A person's wheel tick down at the tree row `row`, as the engine sends
  // it: pointer rows count from the top of what the pane shows (its offset
  // comes off), and `offset` is where the tick would move the pane (the row
  // shown now plus `by`). A tick the pane takes moves it a row.
  let at = offset
  const tickBy = async (row: number, by: number) => {
    const before = kit.paneScrolls()
    await $.ui.scroll({
      component: 'Pane', requestId: PANE, offset: Math.max(0, at + by), by, bodyRows: 20, contentRows: CONTENT_ROWS,
      origin: { kind: 'person' }, pointer: { column: 10, row: row - at },
    })
    if (kit.paneScrolls() > before) at = Math.max(0, at + by)
  }
  const tickAt = (row: number) => tickBy(row, 1)

  return { kit, ui, tickAt, tickBy }
}

test('T8c the shift log is a viewport of its own, newest first', async ($, on) => {
  const { ui } = await setUp($, on, 12)
  const drawn = JSON.stringify(await ui.drawn({ in: 'shifts' }))
  expect(drawn).toContain('shifts · newest first  1–6/12') // its order in its title (T27)
  expect(drawn).toContain('subagent step 11 → 11 msgs, own window')
  expect(drawn).not.toContain('subagent step 5 →')
  await ui.unmount()
})

// `below`: the tree rows under the log's body, the frame's foot and (on the
// fallback) its button row.
for (const [surface, below, offset] of [['terminal', 1, 0], ['terminal', 1, 5], ['mobile', 2, 0]] as const) {
  test(`T8c on ${surface}, the pane ${offset} rows down: the wheel takes exactly the log's six rows`, async ($, on) => {
    const { kit, ui, tickAt } = await setUp($, on, 12, surface, offset)
    const last = CONTENT_ROWS - 1 - below // the log's last body row in the tree
    // Just above the log's body, and every row under it: the pane's.
    await tickAt(last - 6)
    for (let row = last + 1; row < CONTENT_ROWS; row += 1) await tickAt(row)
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
  await tickAt(LAST_BODY_ROW)
  expect(kit.paneScrolls()).toBe(1)
  await ui.unmount()
})

test('T8c a new shift redraws the log at its top, even when the log is full', async ($, on) => {
  const { ui, tickAt } = await setUp($, on, 12)
  await tickAt(LAST_BODY_ROW) // scrolled one line down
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

// Final review F4: the engine sends `offset` as where the tick would move
// the pane; the log's hit test must use where the pane stands. With the pane
// 5 rows down and the log scrolled a little, each tick goes where it points.
test('T18 the pane 5 rows down: ticks at the log go to the log, and just above it to the pane, either way', async ($, on) => {
  const { kit, ui, tickBy } = await setUp($, on, 12, 'terminal', 5)
  const last = LAST_BODY_ROW
  await tickBy(last - 2, 2) // the log, two lines down
  expect(await logRange(ui)).toBe('3–8/12')
  await tickBy(last, 1) //    its last body row, down: the log's
  expect(await logRange(ui)).toBe('4–9/12')
  await tickBy(last - 5, -1) // its first body row, up: the log's
  expect(await logRange(ui)).toBe('3–8/12')
  await tickBy(last - 2, 3) // the third from its end, down 3: the log's
  expect(await logRange(ui)).toBe('6–11/12')
  expect(kit.paneScrolls()).toBe(0)
  await tickBy(last - 6, 1) // the title row above its body: the pane's
  expect(kit.paneScrolls()).toBe(1)
  expect(await logRange(ui)).toBe('6–11/12')
  await ui.unmount()
})
