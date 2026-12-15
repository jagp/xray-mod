import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { drawnText, linesKeys, linesText, pressRow } from './lines.kit'
import { PANE } from './register'
import { PAN_STEP } from './viewport-model'

// T5b check, end to end through the engine's test kit: after one main-loop
// turn, the pane's Turns tab lists it, and pressing its title opens the
// turn's step table (register.tsx, the 'Pane' ui.render hook; ledger.ts lines).

const BREAKDOWN = {
  model: 'test-model',
  totalTokens: 53_000,
  rawMaxTokens: 200_000,
  percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [],
  memoryFiles: [],
  agents: [],
}

const PANE_PROPS = {
  title: 'Context',
  isFocused: true,
  bodyColumns: 100,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 40 },
  view: {},
} as const

// The engine beneath and one finished turn, then /xrm (every test here):
// a ticking clock, a measured window, a one-step model.
const setUp = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  // The engine beneath: a ticking clock, a measured window, one-step model.
  let now = 0
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never,
  }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'done',
      toolUses: [{ name: 'Read', input: {}, model: 'test-model' }],
      stopReason: 'end_turn' as never,
      usage: { input_tokens: 7, cache_creation_input_tokens: 800, cache_read_input_tokens: 40_000, output_tokens: 90, model: 'test-model' },
    }
  })

  // One turn of one step, read to its end as the engine does.
  await $.turn.start({ text: 'read the plan', turnId: 't1' })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'test-model', messageCount: 2 })
  let step = await stream.next()
  while (!step.done) step = await stream.next()
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 2_500, isAborted: false, reason: 'answer' })

  // Open the pane; its measure is queued, so let the queue settle
  // (pane.harness.test.ts explains the microtask turns).
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`T5b Turns tab on ${surface}: the turn is listed, and opens to its steps`, async ($, on) => {
    await setUp($, on)
    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: PANE_PROPS })

    // The Window tab is the default; the Turns tab counts one turn.
    expect(await drawnText(ui)).toContain('sum 53.0k of 53.0k used')
    expect(await drawnText(ui)).toContain('Turns (1)')

    // Switch tabs: the turn's title shows, its steps don't yet.
    await ui.press({ key: 'tab-turns' })
    const listed = await drawnText(ui)
    expect(listed).toContain('▸ 2.5s · answer · read the plan')
    expect(listed).not.toContain('sum 53.0k')
    expect(listed).not.toContain('uncached')

    // Open the turn: the step table, the step's line, the total.
    await pressRow(ui, 'turn/t1')
    const opened = await drawnText(ui)
    expect(opened).toContain('▾ 2.5s · answer · read the plan')
    expect(opened).toMatch(/0\s+7\s+800\s+40\.0k\s+90\s+\+0\s+1\.0s\s+Read/)
    expect(opened).toMatch(/total\s+7\s+800\s+40\.0k\s+90/)

    // And back to the Window tab.
    await ui.press({ key: 'tab-window' })
    expect(await drawnText(ui)).toContain('sum 53.0k of 53.0k used')
    await ui.unmount()

    // In a narrow pane (24 columns) the open turn's lines are cut, not wrapped.
    const narrow = await $.ui.mount({
      plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: { ...PANE_PROPS, bodyColumns: 24 },
    })
    await narrow.press({ key: 'tab-turns' }) // the tab is state: it was left on Window above
    // The surface lays each lines Client out at the pane's width (the kit waits to be told).
    for (const block of await linesKeys(narrow)) await narrow.resize({ columns: 24, rows: 10, in: block })
    const lines = (await drawnText(narrow)).split('\n').filter(line => line.includes('2.5s') || /^0\s/.test(line))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(24)

    // The cut lines pan (Checkpoint B): → once the block is focused, or a
    // drag; every block shares the column, and a click still presses.
    const title = '▾ 2.5s · answer · read the plan'
    const [block] = await linesKeys(narrow)
    await narrow.key({ key: 'right', in: block! })
    expect(await linesText(narrow)).toContain(title.slice(PAN_STEP, PAN_STEP + 24))
    await narrow.key({ key: 'left', in: block! })
    await narrow.pointer({ type: 'down', x: 20, y: 0, button: 'left', in: block! })
    await narrow.pointer({ type: 'move', x: 17, y: 0, button: 'left', in: block! })
    await narrow.pointer({ type: 'up', x: 17, y: 0, button: 'left', in: block! }) // a drag: no click
    expect(await linesText(narrow)).toContain(title.slice(3, 3 + 24))
    expect(await linesText(narrow)).toMatch(/^.{0,24}$/m) // still one row per line
    await pressRow(narrow, 'turn/t1') // a click closes the turn
    expect(await linesText(narrow)).not.toContain('total')
    await narrow.unmount()
  })
}

test('T5b Turns tab on mobile: no Client, the lines are Buttons and Text cut to the pane', async ($, on) => {
  await setUp($, on)
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'mobile', component: 'Pane', requestId: PANE, props: { ...PANE_PROPS, bodyColumns: 24 } })
  await ui.press({ key: 'tab-turns' })
  expect(await ui.findAll({ type: 'Client' })).toHaveLength(0)
  await ui.press({ key: 'turn/t1' }) // a real Button here
  const lines = (await drawnText(ui)).split('\n').filter(line => line.includes('2.5s') || line.startsWith('total'))
  expect(lines).toHaveLength(2)
  for (const line of lines) expect(line.length).toBeLessThanOrEqual(24)
  await ui.unmount()
})

// T27: with more than one turn the list says which end is newest, above it;
// with one there is no order to tell.
test('T27 the Turns tab says its turns run newest first, once there are two', async ($, on) => {
  await setUp($, on)
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: PANE_PROPS })
  await ui.press({ key: 'tab-turns' })
  expect(await drawnText(ui)).not.toContain('newest turn first')
  await $.turn.start({ text: 'and again', turnId: 't2' })
  const stream = $.turn.step({ turnId: 't2', index: 0, model: 'test-model', messageCount: 4 })
  let step = await stream.next()
  while (!step.done) step = await stream.next()
  await $.turn.complete({ turnId: 't2', answer: 'done', durationMs: 1_000, isAborted: false, reason: 'answer' })
  const lines = (await linesText(ui)).split('\n')
  expect(lines[0]).toBe('newest turn first')
  expect(lines[1]).toContain('and again') // the newest under it
  expect(lines[2]).toContain('read the plan')
  await ui.unmount()
})
