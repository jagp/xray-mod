import { expect, test } from 'claude-code/testing'

import { DEMO_DOCUMENT, DEMO_PANE, POP_PANE } from './register'
import { layout } from './viewport-layout'
import { titleBar } from './viewport-model'
import { readThenAnswer, stepViewKit } from './step-view.kit'

// T7 check, end to end through the engine's test kit: a viewport's [open]
// control (or, with no Client, its "open" button) opens the whole document
// in a pane of its own (register.tsx, the POP_PANE hooks), laid out at that
// pane's width and scrolled by the pane itself; Escape closes it (the open
// asks for closeOnEscape: the engine's part, checked live).

const paneProps = (bodyColumns: number) =>
  ({ title: 'x', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }) as const

// Every Text and Button label a drawing holds, one per line.
const shown = async (ui: { findAll: (query: { type: string }) => Promise<{ text?: string }[]> }) =>
  [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Button' }))].map(one => one.text ?? '').join('\n')

// Where the demo viewport's [open] control is drawn on its title row.
const openColumn = () => {
  const bar = titleBar('demo', 0, 12, layout(DEMO_DOCUMENT, 100).rows.length, false)
  const hit = bar.hits.find(one => one.intent.type === 'popout')
  if (!hit) throw new Error(`no [open] in "${bar.text}"`)

  return hit.from
}

test('T7 the pop-out pane before anything is popped out says how to fill it', async $ => {
  const pop = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(60) })
  expect(await shown(pop)).toContain('Nothing popped out')
  await pop.unmount()
})

test('T7 [open] opens the whole document in its own pane, laid out at its width', async ($, on) => {
  const opens: { id: string; title?: string; focus?: true; closeOnEscape?: true }[] = []
  on('ui.open', (_, e) => (opens.push(e), { value: { isPlaced: true as const } }))

  const demo = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: DEMO_PANE, props: paneProps(100) })
  await demo.pointer({ type: 'down', x: openColumn(), y: 0, button: 'left', in: 'demo' })
  expect(opens.at(-1)).toMatchObject({ id: POP_PANE, title: 'demo', focus: true, closeOnEscape: true })

  // The pane: every row of the document at its own 60 columns, not the
  // viewport's 100, as plain rows (no Client: the pane scrolls itself).
  const pop = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(60) })
  expect(await pop.findAll({ type: 'Client' })).toHaveLength(0)
  const text = await shown(pop)
  expect(text).toContain('Viewport demo')
  expect(text).toContain('500 │ demo line 500:')
  expect((await pop.findAll({ type: 'Text' })).length).toBe(layout(DEMO_DOCUMENT, 60).rows.length)
  await pop.unmount()
  await demo.unmount()
  // (Its close forgetting the document is the ui.close hook's: the kit can't
  // raise ui.close, so that, and Escape closing it, are checked live.)
})

test("T7 a second pop-out replaces the first pane's document", async ($, on) => {
  const kit = await stepViewKit($, on) // its ui.open places every pane
  await readThenAnswer(kit, $)
  const ui = await kit.mount('mobile') // the fallback's "open" button
  await ui.press({ key: 'tab-turns' })
  await ui.press({ key: 'turn/t1' })
  await ui.press({ key: 'turn/t1/0' })
  await ui.press({ key: 'step/open' })
  const pop = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(80) })
  expect(await shown(pop)).toContain('Read · input')

  await ui.press({ key: 'turn/t1/1' })
  await ui.press({ key: 'step/open' })
  const text = await shown(pop) // the same pane, drawn again
  expect(text).toContain('The plan has **20** lines.')
  expect(text).not.toContain('Read · input')
  await pop.unmount()
  await ui.unmount()
})

test('T7 a pop-out the terminal is too narrow to place says why', async ($, on) => {
  const toasts: string[] = []
  on('ui.open', () => ({ value: { isPlaced: false as const, reason: 'too narrow' } }) as never)
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
  const demo = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: DEMO_PANE, props: paneProps(100) })
  await demo.pointer({ type: 'down', x: openColumn(), y: 0, button: 'left', in: 'demo' })
  expect(toasts.join(' ')).toContain('too narrow')
  await demo.unmount()
})
