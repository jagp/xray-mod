import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { DEMO_DOCUMENT, DEMO_PANE, POP_PANE } from './register'
import { documentText, frameFoot, framedWidth, layout, RULE } from './viewport-layout'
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
  const bar = titleBar('demo', 0, 12, layout(DEMO_DOCUMENT, framedWidth(100)).rows.length, false)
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

  // The pane: every row of the document at its own 60 columns (less the
  // frame's rule: T23), not the viewport's 100, as plain rows (no Client:
  // the pane scrolls itself), between a title line and the frame's foot.
  const pop = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(60) })
  expect(await pop.findAll({ type: 'Client' })).toHaveLength(0)
  const text = await shown(pop)
  expect(text).toContain('Viewport demo')
  expect(text).toContain('500 │ demo line 500:')
  const texts = (await pop.findAll({ type: 'Text' })).map(one => one.text ?? '')
  expect(texts.length).toBe(layout(DEMO_DOCUMENT, framedWidth(60, 0)).rows.length + 2)
  expect(texts[0]).toBe('demo') //                    the title line, its controls beside it
  expect(texts[1]?.startsWith(RULE)).toBe(true) //    every row behind the rule
  expect(texts.at(-1)).toBe(frameFoot(60)) //         and the foot under them
  // Laid out to what the rule leaves (framedWidth), no row runs past the pane:
  // a code row cut at 60 and then framed would be 62.
  expect(Math.max(...texts.map(one => one.length))).toBeLessThanOrEqual(60)
  expect(texts.some(one => one.length === 60)).toBe(true) // and the cut lines use all of it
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
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await ui.press({ key: 'step/open' })
  const pop = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(80) })
  expect(await shown(pop)).toContain('Read · input')

  await pressRow(ui, 'turn/t1/1')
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

// T26: a click in the main pane's viewport gives the person that pane, so
// the surface refuses the pop-out's `focus` and opens it as a tab behind;
// the press must not look like it did nothing. The demo pane's viewport,
// with no Context pane to fall back to, says where it went; one shown says
// nothing. (Whether the surface refuses it is a live check: OWNER-CHECKS #15.)
for (const isShown of [false, true]) {
  test(`T26 a demo pop-out opened ${isShown ? 'in front' : 'behind the pane'} ${isShown ? 'says nothing' : 'says where it went'}`, async ($, on) => {
    const toasts: string[] = []
    on('ui.open', () => ({ value: { isPlaced: true as const } }))
    on('ui.panes', () => ({ value: [{ id: POP_PANE, title: 'demo', isShown, isFocused: false, isPlaced: true }] }))
    on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }))
    const demo = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: DEMO_PANE, props: paneProps(100) })
    await demo.pointer({ type: 'down', x: openColumn(), y: 0, button: 'left', in: 'demo' })
    expect(toasts).toEqual(isShown ? [] : ['Opened in the "demo" tab, behind this one'])
    await demo.unmount()
  })
}

// T32 (owner 2026-12-15: "yes try the back control"): a Context pane
// viewport's pop-out that opened behind is closed again, and its document
// drawn in the Context pane as a page, with back and copy on its title
// line, the window moved to the page's top; back returns to the tab it
// came from, as it was left. The window's moves ($.ui.scroll to the page's
// top, and back to the viewport) are live checks (OWNER-CHECKS #15): this
// kit answers no $.ui.scroll a plugin makes from inside its own press.
test('T32 a pop-out behind the pane becomes a page in the Context pane, and back returns to the tab', async ($, on) => {
  const closes: string[] = []
  const copies: string[] = []
  on('ui.panes', () => ({ value: [{ id: POP_PANE, title: 'step', isShown: false, isFocused: false, isPlaced: true }] }))
  on('ui.close', (_, e) => (closes.push(e.id), { value: undefined }) as never)
  on('ui.copy', (_, e) => (copies.push(e.text), { value: { isCopied: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  const logs: string[] = []
  on('ui.log', (_, e) => (logs.push((e as { text: string }).text), { value: undefined }) as never)
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('mobile')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await ui.press({ key: 'step/open' })
  expect(closes).toEqual([POP_PANE]) // no stray tab left behind

  const page = (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '')
  expect(page.join('\n')).toContain('Read · input')
  expect(page.join('\n')).not.toContain('newest turn first') // the tabs gave way to the page
  expect(page[1]?.startsWith(RULE)).toBe(true) // framed, as the pop-out is
  const labels = (await ui.findAll({ type: 'Button' })).map(one => one.text)
  expect(labels).toEqual(['back', 'copy'])
  await ui.press({ key: 'read/copy' })
  expect(copies.at(-1)).toContain('Read · input')

  // The page is plain rows: a tick where the step's viewport body was drawn
  // scrolls the pane itself, not the viewport hidden behind the page.
  for (const row of [8, 9, 12]) {
    const before = kit.paneScrolls()
    await kit.scrollAt(row, 3)
    expect(kit.paneScrolls()).toBe(before + 1)
  }

  await ui.press({ key: 'read/back' })
  // A scroll back that can't land is said, not dropped (here the kit refuses
  // every scroll a plugin makes inside its press).
  expect(logs.some(line => line.startsWith('xray-mod: back: the window stayed at the top'))).toBe(true)
  const back = (await ui.findAll({ type: 'Button' })).map(one => one.text)
  expect(back).not.toContain('back') // the page is gone
  expect(back.some(label => label?.includes('Turns'))).toBe(true) // the tabs are back
  await ui.press({ key: 'step/open' }) // and the step's viewport is still open on the Turns tab
  expect(closes).toEqual([POP_PANE, POP_PANE])
  await ui.unmount()
})

// A page left up doesn't outlive the pane: opened again (the pill, /xrm),
// the Context pane shows its tabs (T32 review).
test('T32 opening the Context pane again drops a page left up', async ($, on) => {
  on('ui.panes', () => ({ value: [{ id: POP_PANE, title: 'step', isShown: false, isFocused: false, isPlaced: true }] }))
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }))
  const kit = await stepViewKit($, on)
  await readThenAnswer(kit, $)
  const ui = await kit.mount('mobile')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await ui.press({ key: 'step/open' })
  expect((await ui.findAll({ type: 'Button' })).map(one => one.text)).toEqual(['back', 'copy'])
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  const labels = (await ui.findAll({ type: 'Button' })).map(one => one.text)
  expect(labels).not.toContain('back')
  expect(labels.some(label => label?.includes('Turns'))).toBe(true)
  await ui.unmount()
})

// One turn whose single step's Read returned `result`; that step's viewport
// open (on mobile: its fallback's buttons) and popped out, and the pop-out
// pane mounted at 120 columns.
const popOutRead = async ($: Parameters<TestBody>[0], kit: Awaited<ReturnType<typeof stepViewKit>>, result: string) => {
  await $.turn.start({ text: 'read it all', turnId: 't1' })
  await kit.store({ door: 'prompt', origin: { kind: 'person' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'read it all' }] } }, { role: 'user', text: 'read it all', toolUses: [] })
  await kit.step('t1', 0)
  await kit.store(
    { door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'big.txt' } }] } },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: { file_path: 'big.txt' }, text: result }] },
  )
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1_000, isAborted: false, reason: 'answer' })

  const ui = await kit.mount('mobile')
  await ui.press({ key: 'tab-turns' })
  await pressRow(ui, 'turn/t1')
  await pressRow(ui, 'turn/t1/0')
  await ui.press({ key: 'step/open' })
  await ui.unmount()

  return $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(120) })
}

test('T7 many short rows pop out within the tree bounds too (the per-row cost dominates)', async ($, on) => {
  const kit = await stepViewKit($, on)
  const pop = await popOutRead($, kit, Array.from({ length: 3_000 }, () => 'z').join('\n'))
  expect(await shown(pop)).toMatch(/… \d+ more rows: copy has them all/)
  expect(JSON.stringify(await pop.drawn()).length).toBeLessThan(100_000)
  await pop.unmount()
})

test("T7 a huge document pops out within the engine's tree bounds; copy and close are the pane's own", async ($, on) => {
  const copies: string[] = []
  const closes: string[] = []
  on('ui.copy', (_, e) => (copies.push(e.text), { value: { isCopied: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.close', (_, e) => (closes.push(e.id), { value: undefined }) as never)
  const kit = await stepViewKit($, on)
  // A Read of 3,000 lines of 100 characters: some 300k characters, three
  // times the engine's serialized-tree bound.
  const pop = await popOutRead($, kit, Array.from({ length: 3_000 }, (_, index) => `${index + 1}: ${'y'.repeat(94)}`).join('\n'))
  const text = await shown(pop)
  expect(text).toContain('1: yyy')
  expect(text).toMatch(/… \d+ more rows: copy has them all/)
  expect(JSON.stringify(await pop.drawn()).length).toBeLessThan(100_000)

  // Its close and copy sit a cell apart (the terminal draws Buttons touching).
  const buttonRow = (await pop.findAll({ type: 'Box' })).find(box =>
    box.children.some(child => (child as { props?: { label?: string } }).props?.label === 'close'))
  expect(buttonRow?.props.gap).toBe(1)

  // Its copy holds the whole document; its close closes this pane.
  await pop.press({ key: 'pop/copy' })
  expect(copies.at(-1)).toContain(`3000: ${'y'.repeat(94)}`)
  await pop.press({ key: 'pop/close' })
  expect(closes).toEqual([POP_PANE])
  await pop.unmount()
  // The close forgot the document: drawn again, the pane is empty.
  const again = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: POP_PANE, props: paneProps(120) })
  expect(await shown(again)).toContain('Nothing popped out')
  await again.unmount()
})
