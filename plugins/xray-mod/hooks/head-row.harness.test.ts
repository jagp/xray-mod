import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { PANE } from './register'
import { settle } from './step-view.kit'

// The narrow-pane fixes (Checkpoint B), pinned on the drawn tree:
//   1. the autocompact text is fitted to the pane (display.ts#autocompactText),
//      one row on every surface (maxLines); too narrow for any form, a blank
//      that keeps the row. (It shared its row with the count-mode button
//      until T19.)
//   2. the rows of Buttons are a cell apart (gap={1}): the tabs (the scrub
//      bar: turn-snapshots.harness.test.ts; the pop-out's close/copy:
//      popout.harness.test.ts)
// The kit hands out the tree, not a painting, so this pins the props that
// make the drawing; how a terminal paints them is checked live.

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 1_000_000, percentage: 5,
  autoCompactThreshold: 967_000,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [], memoryFiles: [], agents: [],
}

type Found = { type: string; key: string | undefined; props: Record<string, unknown>; text: string; children: unknown[] }

// The Box directly holding the Button labelled `label` (a drawn child
// carries its props, not its key).
const boxHolding = (boxes: Found[], label: string) =>
  boxes.find(box => box.children.some(child => (child as Found | undefined)?.props?.label === label))

const mountAt = async ($: Parameters<TestBody>[0], surface: 'terminal' | 'mobile', columns: number) => {
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns } })
  await settle()

  return $.ui.mount({
    plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE,
    props: { title: 'Context', isFocused: true, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
}

// [threshold (undefined: off), columns, what the autocompact Text reads
// (' ': the blank that keeps the row)]. The row is the text's alone (T19).
const CASES: [number | undefined, number, string][] = [
  [967_000, 80, 'autocompact at 967.0k'],
  [967_000, 21, 'autocompact at 967.0k'], // the long form just fits
  [967_000, 20, 'auto 967.0k'],
  [967_000, 11, 'auto 967.0k'],
  [967_000, 10, ' '], //                     too narrow for either form
  [undefined, 15, 'autocompact off'],
  [undefined, 14, 'auto off'],
  [undefined, 7, ' '],
]

for (const [threshold, columns, expected] of CASES) {
  const name = `autocompact ${threshold === undefined ? 'off' : 'on'}, ${columns} columns: the text reads "${expected}", never a cut number`
  test(name, async ($, on) => {
    on('command.register', () => ({ value: { command: 'xrm' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('clock.now', () => ({ value: 0 }))
    const breakdown = { ...BREAKDOWN, autoCompactThreshold: threshold }
    on('session.usage', () => ({ value: { context: { window: 1_000_000, tokens: 53_000, percent: 5, breakdown } } as never }))
    const ui = await mountAt($, 'terminal', columns)

    // The head's second Text: under the header line, above the tabs.
    const texts = (await ui.findAll({ type: 'Text' })) as Found[]
    expect(texts[1]?.text).toBe(expected)
    expect(texts[1]?.props).toMatchObject({ dimColor: true, maxLines: 1 })
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'mobile'] as const) {
  test(`on ${surface} the head's rows hold to one row and keep their Buttons a cell apart`, async ($, on) => {
    on('command.register', () => ({ value: { command: 'xrm' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('clock.now', () => ({ value: 0 }))
    on('session.usage', () => ({ value: { context: { window: 1_000_000, tokens: 53_000, percent: 5, breakdown: BREAKDOWN } } as never }))
    const ui = await mountAt($, surface, 35)

    const auto = ((await ui.findAll({ type: 'Text' })) as Found[]).find(found => found.text.startsWith('auto'))
    expect(auto?.props).toMatchObject({ wrap: 'truncate-end', maxLines: 1 }) // a phone wraps a cut without maxLines
    const boxes = (await ui.findAll({ type: 'Box' })) as Found[]
    expect(boxHolding(boxes, 'count: exact')).toBeUndefined() // the count-mode button is gone (T19)
    expect(boxHolding(boxes, 'Window')?.props.gap).toBe(1)
    await ui.unmount()
  })
}
