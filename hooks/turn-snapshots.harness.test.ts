import { expect, test } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { PANE } from './register'

// T5c check, end to end through the engine's test kit: each turn's window is
// filed when the after-turn count lands (register.tsx#measure,
// window-history.ts), the Window tab scrubs back to it and returns to live,
// and the Turns tab's "window at this turn" opens it. Also:
//   - a count queued at a turn's end is filed under that turn even if the
//     next one starts before it runs
//   - a count that moved the context mid-turn files the turn so far, labelled
//     running, and the turn's own after-turn count replaces it
//   - after a compaction, a count before the next turn leaves the finished
//     turns' windows alone (they are sealed)

// The window grows with Messages; everything else stays put.
const breakdown = (messages: number) => ({
  model: 'test-model',
  totalTokens: 3_000 + messages,
  rawMaxTokens: 200_000,
  percentage: Math.round(((3_000 + messages) / 200_000) * 100),
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: messages },
    { name: 'MCP tools (deferred)', kind: 'deferred', color: 'x', tokens: 9_000 },
  ],
  mcpTools: [],
  memoryFiles: [],
  agents: [],
})

const props = (bodyColumns: number) =>
  ({ title: 'Context', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} }) as const

// Every Text and Button label drawn in the pane, one string.
const drawnText = async (ui: { findAll: (query: { type: string }) => Promise<{ text?: string }[]> }) =>
  [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Button' }))]
    .map(one => one.text ?? '')
    .join('\n')

// Let the plugin's measurement queue run (pane.harness.test.ts explains the
// microtask turns). A count that also files a window does more reads and
// writes than a plain one, and a compaction's count more still: 400 turns
// leaves room for both.
const settle = async () => {
  for (let turn = 0; turn < 400; turn += 1) await Promise.resolve()
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`T5c turn snapshots on ${surface}: filed per turn, scrubbed, never overwritten`, async ($, on) => {
    // The engine beneath: a ticking clock, a window of `messages` tokens,
    // a one-step model that reads a file.
    let now = 0
    let messages = 20_000
    on('clock.now', () => ({ value: (now += 1_000) }))
    on('command.register', () => ({ value: { command: 'xrm' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.usage', () => ({
      value: { context: { window: 200_000, tokens: 0, percent: 0, breakdown: breakdown(messages) } } as never,
    }))
    on('session.measure', (_, e) => e as never)
    on('session.compact', (_, e) => ({ messages: e.messages }) as never)
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    on('turn.step', async function* (_, e) {
      return {
        turnId: e.turnId,
        index: e.index,
        answer: 'ok',
        toolUses: [],
        stopReason: 'end_turn' as never,
        usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, model: 'test-model' },
      }
    })

    // One turn of one step; then the engine's after-turn measure, whose count
    // is queued, and (unless `isRacing`) let it run before going on.
    const runTurn = async (turnId: string, prompt: string, isRacing = false) => {
      await $.turn.start({ text: prompt, turnId })
      const stream = $.turn.step({ turnId, index: 0, model: 'test-model', messageCount: 2 })
      let step = await stream.next()
      while (!step.done) step = await stream.next()
      await $.turn.complete({ turnId, answer: 'ok', durationMs: 1_500, isAborted: false, reason: 'answer' })
      await $.session.measure({ changed: ['context'] } as never)
      if (!isRacing) await settle()
    }

    await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
    await settle()
    await runTurn('t1', 'read the plan') //            filed at 23.0k
    messages = 40_000
    // t2's count is queued; t3 starts before it runs. Then the window grows,
    // so a count filed late under the wrong turn would show 63.0k, not 43.0k.
    await runTurn('t2', 'now fix the bug', true)
    await $.turn.start({ text: 'third', turnId: 't3' })
    await settle()

    // Mid-t3, a measure that moved the context (a rate-limit tick can carry
    // it): t3's window so far, 53.0k, labelled running.
    messages = 50_000
    await $.session.measure({ changed: ['context', 'rateLimits'] } as never)
    await settle()
    const midway = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: props(100) })
    await midway.press({ key: 'scrub-older' })
    expect(await drawnText(midway)).toMatch(/past · running · \d\d:\d\d · \+10\.0k · third/)
    expect(await drawnText(midway)).toContain('sum 53.0k of 53.0k used')
    await midway.press({ key: 'scrub-live' })
    await midway.unmount()

    // t3 ends at 63.0k: its after-turn count replaces the midway window.
    messages = 60_000
    await $.turn.complete({ turnId: 't3', answer: 'ok', durationMs: 900, isAborted: false, reason: 'answer' })
    await $.session.measure({ changed: ['context'] } as never)
    await settle()
    // A compaction counts again, then seals t1..t3; a measure after it (before
    // any new turn, so t3 is still the ledger's newest) must not refile t3.
    messages = 5_000
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [], toolResults: [] }] } as never)
    await settle()
    await $.session.measure({ changed: ['context'] } as never)
    await settle()

    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: props(100) })

    // Live: the compacted window, the deferred row, the shift log; one way back.
    const live = await drawnText(ui)
    expect(live).toContain('8.0k / 200.0k')
    expect(live).toContain('live window')
    expect(live).toContain('(outside window)')
    expect(live).toContain('Shifts')
    expect(live).not.toContain('newer ▸')

    // Back one: t3's window (63.0k, not the compacted 8.0k), its own header,
    // no live-only rows, no longer running.
    await ui.press({ key: 'scrub-older' })
    const third = await drawnText(ui)
    // The Turns tab, meanwhile, heads with the live window, unmarked past
    // numbers being the one thing it must not show; back to Window, still t3.
    await ui.press({ key: 'tab-turns' })
    expect(await drawnText(ui)).toContain('8.0k / 200.0k')
    await ui.press({ key: 'tab-window' })
    expect(await drawnText(ui)).toContain('sum 63.0k of 63.0k used')
    expect(third).toContain('63.0k / 200.0k (32%) · test-model')
    expect(third).toMatch(/past · \d\d:\d\d · \+20\.0k · third/)
    expect(third).not.toContain('running')
    expect(third).toContain('sum 63.0k of 63.0k used')
    expect(third).not.toContain('(outside window)')
    expect(third).not.toContain('Shifts')
    expect(third).toContain('Deferred rows and shifts show in the live window.')

    // Back again: t2's window was filed under t2 (43.0k), despite the race.
    await ui.press({ key: 'scrub-older' })
    expect(await drawnText(ui)).toMatch(/past · \d\d:\d\d · \+20\.0k · now fix the bug/)
    expect(await drawnText(ui)).toContain('sum 43.0k of 43.0k used')
    // The scrub buttons sit a cell apart (the terminal draws Buttons touching).
    const scrubRow = (await ui.findAll({ type: 'Box' })).find(box =>
      box.children.some(child => (child as { props?: { label?: string } }).props?.label === '◂ older'))
    expect(scrubRow?.props.gap).toBe(1)

    // To the oldest: no change shown, and no "older" past it.
    await ui.press({ key: 'scrub-older' })
    const first = await drawnText(ui)
    expect(first).toMatch(/past · \d\d:\d\d · read the plan/)
    expect(first).toContain('sum 23.0k of 23.0k used')
    expect(first).not.toContain('◂ older')

    // newer, then live.
    await ui.press({ key: 'scrub-newer' })
    expect(await drawnText(ui)).toContain('sum 43.0k of 43.0k used')
    await ui.press({ key: 'scrub-live' })
    expect(await drawnText(ui)).toContain('8.0k / 200.0k')

    // From the Turns tab: an open turn's button shows its window in Window.
    await ui.press({ key: 'tab-turns' })
    await pressRow(ui, 'turn/t1')
    await pressRow(ui, 'turn/t1/window')
    expect(await drawnText(ui)).toContain('sum 23.0k of 23.0k used')
    expect(await drawnText(ui)).toMatch(/past · \d\d:\d\d · read the plan/)
    await ui.unmount()

    // A narrow pane (24 columns): the scrub label and note are cut, not
    // wrapped, and the label still leads with "past".
    const narrow = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: props(24) })
    const lines = (await drawnText(narrow)).split('\n').filter(line => line.startsWith('past ') || line.startsWith('Deferred'))
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(24)
    await narrow.unmount()
  })
}
