import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { PANE } from './register'
import { settle } from './step-view.kit'

// The narrow-pane fixes (Checkpoint B), pinned on the drawn tree:
//   1. the autocompact text is fitted to the room the count button leaves
//      (display.ts#autocompactText), one row on every surface (maxLines)
//   2. the rows of Buttons are a cell apart (gap={1}): the tabs and the
//      autocompact row (the scrub bar: turn-snapshots.harness.test.ts; the
//      pop-out's close/copy: popout.harness.test.ts)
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

// [count mode, threshold (undefined: off), columns, what the autocompact
// Text reads ('' : not drawn)]. The count button reads "count: exact" (16
// framed) or "count: estimate" (19 framed), and the gap is 1, so the
// label's length moves every threshold.
const CASES: [('exact' | 'estimate'), number | undefined, number, string][] = [
  ['exact', 967_000, 80, 'autocompact at 967.0k'],
  ['exact', 967_000, 38, 'autocompact at 967.0k'], // room 21: the long form just fits
  ['exact', 967_000, 37, 'auto 967.0k'],
  ['exact', 967_000, 35, 'auto 967.0k'], //            the owner's narrow pane
  ['exact', 967_000, 28, 'auto 967.0k'], //            room 11
  ['exact', 967_000, 27, ''], //                       room 10: the button keeps the row
  ['estimate', 967_000, 41, 'autocompact at 967.0k'], // room 21
  ['estimate', 967_000, 40, 'auto 967.0k'],
  ['estimate', 967_000, 31, 'auto 967.0k'], //         room 11
  ['estimate', 967_000, 30, ''],
  ['exact', undefined, 32, 'autocompact off'], //      room 15
  ['exact', undefined, 31, 'auto off'],
  ['exact', undefined, 24, ''], //                     room 7
]

for (const [countMode, threshold, columns, expected] of CASES) {
  const name = `${countMode}, autocompact ${threshold === undefined ? 'off' : 'on'}, ${columns} columns: the text reads "${expected}", never a cut number`
  test(name, { options: { countMode } }, async ($, on) => {
    on('command.register', () => ({ value: { command: 'xrm' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('clock.now', () => ({ value: 0 }))
    const breakdown = { ...BREAKDOWN, autoCompactThreshold: threshold }
    on('session.usage', () => ({ value: { context: { window: 1_000_000, tokens: 53_000, percent: 5, breakdown } } as never }))
    const ui = await mountAt($, 'terminal', columns)

    const texts = (await ui.findAll({ type: 'Text' })) as Found[]
    const auto = texts.find(found => found.text.startsWith('auto'))
    expect(auto?.text ?? '').toBe(expected)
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
    expect(boxHolding(boxes, 'count: exact')?.props.gap).toBe(1)
    expect(boxHolding(boxes, 'Window')?.props.gap).toBe(1)
    await ui.unmount()
  })
}
