import { expect, test } from 'claude-code/testing'

import { DEMO_DOCUMENT, DEMO_PANE } from './register'
import { documentText, framedWidth, INDENT, layout, RULE } from './viewport-layout'
import { PAN_STEP, titleBar } from './viewport-model'

// T1 checks a-f (finished in T6), end to end through the engine's test kit:
// the demo pane's hooks (register.tsx), the viewport Client module
// (viewport.tsx), and the intents travelling between them. Each check names
// its PLAN letter. Then the T6 mobile fallback: no Client, plain rows and
// page buttons over the same slice.
//
// How the kit stands in for the engine: the test's own `on(...)` hooks sit at
// the bottom of every chain, so they observe what the plugin asked of the
// engine (a clipboard write, a toast, a pane scroll it passed on).

const KEY = 'demo' // the viewport's Client key (register.tsx DEMO_KEY)
const BODY_TOP = 3 //   first viewport body row in the pane tree (DEMO_BODY_TOP)
const COLUMNS = 100
// The demo document laid out at the pane's width, less the frame (T21, T28):
// how many rows it runs to.
const TOTAL = layout(DEMO_DOCUMENT, framedWidth(COLUMNS)).rows.length

const paneProps = { title: 'Viewport spike', isFocused: true, bodyColumns: COLUMNS, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as const

// The viewport's own drawing as one string, for substring checks.
const drawnText = async (ui: { drawn: (scope?: { in?: string }) => Promise<unknown> }) =>
  JSON.stringify(await ui.drawn({ in: KEY }))

// A pointer click on one title-bar control: titleBar() gives the column range
// the Client maps clicks against, so the test clicks exactly where it's drawn.
const controlColumn = (label: string, offset: number, collapsed: boolean) => {
  const bar = titleBar('demo', offset, 12, TOTAL, collapsed)
  const hit = bar.hits.find(one => bar.text.slice(one.from, one.to) === label)
  if (!hit) throw new Error(`no control ${label} in "${bar.text}"`)

  return hit.from
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`T1/T6 viewport on ${surface}: scroll, keys, collapse, copy, modes`, async ($, on) => {
    // Hooks on operations (ui.copy, ui.toast) answer { value }; event hooks
    // (ui.scroll) answer the event's result directly.
    let copied = ''
    const toasts: string[] = []
    let paneScrolls = 0
    on('ui.copy', ($, e) => ((copied = e.text), { value: { isCopied: true as const } }))
    on('ui.toast', ($, e) => (toasts.push(e.text), { value: undefined }))
    on('ui.scroll', () => ((paneScrolls += 1), {}))

    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: DEMO_PANE, props: paneProps })
    // The first page: the markdown section, styled (the "#" gone, a bullet).
    const first = await drawnText(ui)
    expect(first).toContain(`1–12/${TOTAL}`)
    expect(first).toContain('Viewport demo')
    expect(first).not.toContain('# Viewport demo')
    expect(first).toContain('• the wheel over it')

    // (a) a wheel tick over the viewport body scrolls the viewport, not the pane
    const tick = (row: number) =>
      $.ui.scroll({
        // offset: where the tick would move the pane, as the engine sends it (the row shown now plus `by`)
        component: 'Pane', requestId: DEMO_PANE, offset: 3, by: 3, bodyRows: 20, contentRows: 46,
        origin: { kind: 'person' }, pointer: { column: 10, row },
      })
    await tick(BODY_TOP + 2)
    expect(await drawnText(ui)).toContain(`4–15/${TOTAL}`)
    expect(paneScrolls).toBe(0)

    // (b) a wheel tick elsewhere in the pane is passed on: the pane scrolls
    await tick(30)
    expect(paneScrolls).toBe(1)

    // (c) keys reach the focused viewport: a line, a page, and the ends; the
    // code section's last line, numbered in the gutter
    await ui.key({ key: 'down', in: KEY })
    expect(await drawnText(ui)).toContain(`5–16/${TOTAL}`)
    await ui.key({ key: 'end', in: KEY })
    const last = await drawnText(ui)
    expect(last).toContain(`${TOTAL - 11}–${TOTAL}/${TOTAL}`)
    expect(last).toContain('500 │ demo line 500:')
    await ui.key({ key: 'home', in: KEY })
    expect(await drawnText(ui)).toContain(`1–12/${TOTAL}`)

    // (d) the ▾ marker collapses to the title row and back: the only toggle
    // (no [−]/[+] control: T22). Open, the body is framed (T21): each row
    // behind the rule, a foot under them; collapsed, neither
    // (the demo's code rows carry the gutter's own " │ ", so each body row
    // is checked to START with the rule; the foot is the last drawn row)
    const drawnRows = async () =>
      ((await ui.drawn({ in: KEY })) as { children: { children: string[] }[] }).children.map(one => one.children[0] ?? '')
    const openRows = await drawnRows()
    expect(openRows.slice(1, -1).every(row => row.startsWith(RULE))).toBe(true)
    expect(openRows.at(-1)?.startsWith('└─')).toBe(true)
    await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: KEY }) // the ▾ marker
    expect(await drawnText(ui)).toContain('▸ demo')
    expect(await drawnText(ui)).not.toContain('Viewport demo')
    expect(await drawnText(ui)).not.toContain('└─')
    await ui.pointer({ type: 'down', x: 0, y: 0, button: 'left', in: KEY })
    expect(await drawnText(ui)).toContain('▾ demo')
    expect(await drawnText(ui)).toContain('Viewport demo')

    // (e) [copy] puts the whole document on the clipboard, not just the slice
    await ui.pointer({ type: 'down', x: controlColumn('[copy]', 0, false), y: 0, button: 'left', in: KEY })
    expect(copied).toBe(documentText(DEMO_DOCUMENT))
    expect(toasts.join(' ')).toContain(`Copied ${copied.split('\n').length} lines`)

    // (f) the pop-out is the [open] control (popout.harness.test.ts), not the
    // ⤢ glyph, which this terminal's font draws as ↙
    expect(await drawnText(ui)).not.toContain('⤢')

    // A narrower pane lays the text out in more rows; the offset holds.
    await ui.unmount()
    const narrow = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: DEMO_PANE, props: { ...paneProps, bodyColumns: 40 } })
    expect(await drawnText(narrow)).toContain(`1–12/${layout(DEMO_DOCUMENT, framedWidth(40)).rows.length}`)
    await narrow.unmount()
  })
}

test('T6 viewport on mobile: no Client, the same slice as rows, page buttons', async ($, on) => {
  const toasts: string[] = []
  on('ui.copy', () => ({ value: { isCopied: true as const } }))
  on('ui.toast', ($, e) => (toasts.push(e.text), { value: undefined }))
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'mobile', component: 'Pane', requestId: DEMO_PANE, props: paneProps })
  const text = async () =>
    [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Button' }))].map(one => one.text ?? '').join('\n')

  expect(await ui.findAll({ type: 'Client' })).toHaveLength(0)
  expect(await text()).toContain(`▾ demo  1–12/${TOTAL}`)
  expect(await text()).toContain('Viewport demo')
  // Framed as the Client is (T21, T28): INDENT columns in, each body row
  // behind the rule, one foot under them, held to one row (the wheel's
  // shiftRowsBelow counts it).
  expect((await ui.find({ key: 'demo' } as never))?.props.marginLeft).toBe(INDENT)
  const all = (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '')
  const title = all.findIndex(one => one.startsWith('▾ demo'))
  expect(all.slice(title + 1, title + 13).every(one => one.startsWith(RULE))).toBe(true) // the twelve body rows
  expect(all[title + 13]?.startsWith('└')).toBe(true) //                                    then the foot
  const feet = (await ui.findAll({ type: 'Text' })).filter(one => (one.text ?? '').startsWith('└'))
  expect(feet).toHaveLength(1)
  expect(feet[0]?.props).toMatchObject({ wrap: 'truncate-end', maxLines: 1 })
  // The fallback's buttons sit a cell apart (the terminal draws a faulted
  // Client's fallback too, and draws gapless Buttons touching).
  const buttonRow = (await ui.findAll({ type: 'Box' })).find(box =>
    box.children.some(child => (child as { props?: { label?: string } }).props?.label === 'copy'))
  expect(buttonRow?.props.gap).toBe(1)

  // A page down: the next twelve rows.
  await ui.press({ key: 'demo/down' })
  expect(await text()).toContain(`13–24/${TOTAL}`)
  await ui.press({ key: 'demo/up' })
  expect(await text()).toContain(`1–12/${TOTAL}`)

  // Collapse hides the rows and the page buttons; copy still copies. The
  // toggle is a word, not the Client's "[−]" (a Button draws its own frame).
  expect((await ui.find({ key: 'demo/toggle' } as never))?.text).toBe('collapse')
  await ui.press({ key: 'demo/toggle' })
  expect((await ui.find({ key: 'demo/toggle' } as never))?.text).toBe('expand')
  expect(await text()).not.toContain('Viewport demo')
  expect(await ui.find({ key: 'demo/down' } as never)).toBeUndefined()
  await ui.press({ key: 'demo/copy' })
  expect(toasts.join(' ')).toContain('Copied')
  await ui.unmount()
})

// Sideways pan (Checkpoint B: cut lines had no way to be read). At 40
// columns the demo's code lines run past the text width, so the view pans:
// ←/→ by PAN_STEP once a click has focused it, or a drag on the body.
// Line 500, "demo line 500: ···|", panned 8 columns reads "e 500: ···|".
for (const surface of ['terminal', 'desktop'] as const) {
  test(`viewport pan on ${surface}: arrow keys and a drag move the cut lines sideways`, async ($) => {
    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: DEMO_PANE, props: { ...paneProps, bodyColumns: 40 } })
    await ui.key({ key: 'end', in: KEY }) // the last page: code lines
    expect(await drawnText(ui)).toContain('500 │ demo line 500:')

    // Keys: right pans PAN_STEP in, left back to the start (never past it).
    await ui.key({ key: 'right', in: KEY })
    expect(await drawnText(ui)).toContain(`500 │ ${'demo line 500:'.slice(PAN_STEP)}`)
    await ui.key({ key: 'left', in: KEY })
    await ui.key({ key: 'left', in: KEY })
    expect(await drawnText(ui)).toContain('500 │ demo line 500:')

    // A drag: down on a body row, move left by PAN_STEP, up. The content
    // follows the pointer; the title row stays as it was.
    await ui.pointer({ type: 'down', x: 20, y: 3, button: 'left', in: KEY })
    await ui.pointer({ type: 'move', x: 20 - PAN_STEP, y: 3, button: 'left', in: KEY })
    await ui.pointer({ type: 'up', x: 20 - PAN_STEP, y: 3, button: 'left', in: KEY })
    const dragged = await drawnText(ui)
    expect(dragged).toContain(`500 │ ${'demo line 500:'.slice(PAN_STEP)}`)
    expect(dragged).toContain('▾ demo')

    // A move with no button held (a hover after the up) pans nothing.
    await ui.pointer({ type: 'move', x: 0, y: 3, in: KEY })
    expect(await drawnText(ui)).toContain(`500 │ ${'demo line 500:'.slice(PAN_STEP)}`)
    await ui.unmount()
  })
}
