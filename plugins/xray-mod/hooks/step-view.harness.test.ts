import { expect, test } from 'claude-code/testing'

import { isViewport, pressRow } from './lines.kit'
import { SUMMARY, readThenAnswer, settle, stepViewKit } from './step-view.kit'
import { INDENT } from './viewport-layout'

// T6 check, end to end through the engine's test kit: in the Turns tab, a
// step line opens a viewport on that step's own rows (register.tsx#readStep,
// step-content.ts), read between the anchors the ledger kept; the wheel over
// it scrolls it; a step whose rows are gone says so. step-view.kit.ts stands
// in for the engine and the transcript.

// Pane rows under the fixture (readThenAnswer) with turn t1 open: 4 head
// rows, the turn's title (4), the step head (5), step 0 (6), step 1 (7).
// Step 0 open: its viewport's title is row 7, its body starts at row 8.
const STEP0_BODY = 8

for (const surface of ['terminal', 'desktop'] as const) {
  test(`T6 step drill-down on ${surface}: a step opens to its own rows`, async ($, on) => {
    const kit = await stepViewKit($, on)
    await readThenAnswer(kit, $)

    const ui = await kit.mount(surface)
    const viewport = async () => JSON.stringify(await ui.drawn({ in: 'step' }))
    await ui.press({ key: 'tab-turns' })
    await pressRow(ui, 'turn/t1')
    expect((await ui.findAll({ type: 'Client' })).filter(isViewport)).toHaveLength(0) // no step open yet

    // Step 0 opens to its call and result, and nothing of step 1.
    await pressRow(ui, 'turn/t1/0')
    const first = await viewport()
    expect(first).toContain('step 0 · what it added')
    expect(first).toContain('Read · input')
    expect(first).toContain('docs/PLAN.md')
    expect(first).not.toContain('The plan has')
    // Indented under the step line it opens from (T28): its Client sits in a
    // Box INDENT columns in.
    const frame = (await ui.findAll({ type: 'Box' })).find(box => box.key === 'step/frame')
    expect(frame?.props.marginLeft).toBe(INDENT)
    expect(frame?.props.flexDirection).toBe('column') // a row Box would size the Client to what it last drew (review finding 3)
    const total = /1–12\/(\d+)/.exec(first)?.[1]
    expect(Number(total)).toBeGreaterThan(12)

    // The wheel over its body scrolls it.
    await kit.scrollAt(STEP0_BODY + 1, 3)
    expect(await viewport()).toContain(`4–15/${total}`)

    // Step 1 instead: just the answer, as markdown; a two-row document
    // ("response" and the answer) takes two body rows plus its title and
    // the frame's foot (T21), not the viewport's full twelve. It opens at
    // its own top.
    await pressRow(ui, 'turn/t1/1')
    expect((await ui.findAll({ type: 'Client' })).filter(isViewport)[0]?.props?.height).toBe(4)
    const second = await viewport()
    expect(second).toContain('step 1 · what it added')
    expect(second).toContain('The plan has **20** lines.') // a markdown line, unstyled inline
    expect(second).not.toContain('Read · input')

    // Pressing it again closes it.
    await pressRow(ui, 'turn/t1/1')
    expect((await ui.findAll({ type: 'Client' })).filter(isViewport)).toHaveLength(0)
    await ui.unmount()
  })
}

test("a narrow pane's step viewport keeps its title controls on one row", async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('terminal', 30)
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  // The surface lays its region out: the pane less the indent (28 of 30),
  // its title, twelve rows and the foot (14).
  await ui.resize({ columns: 30 - INDENT, rows: 14, in: 'step' })
  const drawn = (await ui.drawn({ in: 'step' })) as { children: { children: string[] }[] }
  const title = drawn.children[0]?.children[0] ?? ''
  expect(title.endsWith('[open] [copy]')).toBe(true)
  expect(title.length).toBeLessThanOrEqual(30 - INDENT)
  await ui.unmount()
})

test('on mobile a step that fits its viewport has no page buttons', async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('mobile')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/1') // two rows
  expect(await ui.find({ key: 'step/down' } as never)).toBeUndefined()
  expect(await ui.find({ key: 'step/copy' } as never)).toBeDefined()
  await pressRow(ui, 'turn/t1/0') // twenty-five rows
  expect(await ui.find({ key: 'step/down' } as never)).toBeDefined()
  await ui.unmount()
})

test('the wheel finds the viewport in a pane drawn scrolled, before any scroll event', async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  // Open step 0 unscrolled, then draw the pane 5 rows down (as after a
  // reload, or a clamp the engine made without a ui.scroll).
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await ui.unmount()
  const scrolled = await kit.mount('terminal', 100, 5)
  // Visible row 4 is tree row 9: the viewport's second body row.
  await kit.scrollAt(STEP0_BODY + 1 - 5, 3, 5)
  expect(kit.paneScrolls()).toBe(0)
  expect(JSON.stringify(await scrolled.drawn({ in: 'step' }))).toContain('4–15/')
  await scrolled.unmount()
})

test('a step opened after another starts at its own top, not where the last one was left', async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await kit.scrollAt(STEP0_BODY + 1, 3) // step 0 scrolled to 4–15
  await pressRow(ui, 'turn/t1/1')
  await pressRow(ui, 'turn/t1/0')
  expect(JSON.stringify(await ui.drawn({ in: 'step' }))).toContain('1–12/')
  await ui.unmount()
})

test("the wheel under a short step's rows scrolls the pane, not the viewport", async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/1') // step 1: title at row 8, body rows 9-10
  // Row 15: inside the viewport's full twelve, but past its two rows.
  await kit.scrollAt(15, 3)
  expect(kit.paneScrolls()).toBe(1)
  expect(JSON.stringify(await ui.drawn({ in: 'step' }))).toContain('1–2/2') // the viewport didn't move
  await ui.unmount()
})

test('an open step on the hidden Turns tab reads nothing from the transcript', async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await ui.press({ key: 'tab-window' })
  await ui.unmount()

  // A fresh mount at another width, so a drawn step would have to read.
  const before = kit.reads()
  const later = await kit.mount('terminal', 90)
  expect((await later.findAll({ type: 'Client' })).filter(isViewport)).toHaveLength(0)
  expect(kit.reads()).toBe(before)
  await later.unmount()
})

test("another loop's row between steps doesn't become a step's anchor", async ($, on) => {
  const kit = await stepViewKit($, on)
  // A background agent's row lands after step 0's rows, before step 1.
  await readThenAnswer(kit, $, () =>
    kit.store({ agentId: 'agent-1', door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'agent work' }] } }),
  )
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  const drawn = JSON.stringify(await ui.drawn({ in: 'step' }))
  expect(drawn).toContain('Read · input')
  expect(drawn).not.toContain('No longer in the transcript')
  await ui.unmount()
})

test('after a compaction an open step reads afresh and says its rows are gone', async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  expect(JSON.stringify(await ui.drawn({ in: 'step' }))).toContain('Read · input')
  await ui.unmount()

  // Same width as before, so only the compaction can drop the cached rows.
  kit.compact()
  await $.session.compact({ trigger: 'manual', messages: [SUMMARY] })
  await settle()
  const later = await kit.mount('terminal') // step 0 is still the open one
  expect(JSON.stringify(await later.drawn({ in: 'step' }))).toContain('No longer in the transcript')
  await later.unmount()
})

test('a step that read as gone reads again when it is reopened', async ($, on) => {
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  kit.compact() // a momentary deny
  await pressRow(ui, 'turn/t1/0')
  expect(JSON.stringify(await ui.drawn({ in: 'step' }))).toContain('No longer in the transcript')
  kit.compact(false)
  await pressRow(ui, 'turn/t1/0') // closed
  await pressRow(ui, 'turn/t1/0') // open again: same anchors and width
  expect(JSON.stringify(await ui.drawn({ in: 'step' }))).toContain('Read · input')
  await ui.unmount()
})

test("a turn that never completed ends at the next turn's first step", async ($, on) => {
  const kit = await stepViewKit($, on)
  // Turn t1: its prompt and one step's answer, then no turn.complete (a
  // killed session, a reload). Turn t2 follows in full.
  await $.turn.start({ text: 'first', turnId: 't1' })
  await kit.store({ door: 'prompt', origin: { kind: 'person' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'first' }] } }, { role: 'user', text: 'first', toolUses: [] })
  await kit.step('t1', 0)
  await kit.store({ door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'answer one' }] } }, { role: 'assistant', text: 'answer one', toolUses: [] })
  await $.turn.start({ text: 'second', turnId: 't2' })
  await kit.store({ door: 'prompt', origin: { kind: 'person' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'second' }] } }, { role: 'user', text: 'second', toolUses: [] })
  await kit.step('t2', 0)
  await kit.store({ door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'answer two' }] } }, { role: 'assistant', text: 'answer two', toolUses: [] })
  await $.turn.complete({ turnId: 't2', answer: 'done', durationMs: 1_000, isAborted: false, reason: 'answer' })
  await settle()

  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  const drawn = JSON.stringify(await ui.drawn({ in: 'step' }))
  expect(drawn).toContain('answer one')
  expect(drawn).not.toContain('answer two')
  await ui.unmount()
})
