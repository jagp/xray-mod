import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'

import { PANE } from './register'

// T6 check, end to end through the engine's test kit: in the Turns tab, a
// step line opens a viewport on that step's own rows (register.tsx#readStep,
// step-content.ts), read between the anchors the ledger kept; the wheel over
// it scrolls it; a step whose rows are gone says so.
//
// The kit stands in for the transcript: its session.append stores each row
// under the uuid given, and session.messages({ after }) answers the rows after one,
// or { deny } for a uuid it no longer holds. (The real engine's anchoring,
// "listed or not", can only be checked live.)

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [], memoryFiles: [], agents: [],
}
const props = (bodyColumns: number) =>
  ({ title: 'Context', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} }) as const

const settle = async () => {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve()
}

// The result the Read returns: 20 lines, more than the viewport's 12 rows.
const READ_TEXT = Array.from({ length: 20 }, (_, index) => `plan line ${index + 1}`).join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`T6 step drill-down on ${surface}: a step opens to its own rows`, async ($, on) => {
    let now = 0
    on('clock.now', () => ({ value: (now += 1_000) }))
    on('command.register', () => ({ value: { command: 'xrm' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    on('turn.step', async function* (_, e) {
      return {
        turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as never,
        usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, model: 'test-model' },
      }
    })

    // The transcript: each stored row, with what messages() reads of it.
    const rows: SessionMessage[] = []
    let isCompacted = false
    on('session.messages', (_, e) => {
      const after = (e as { after?: string }).after
      const index = rows.findIndex(one => one.uuid === after)
      if (isCompacted || index === -1) return { value: { deny: `no row ${after}` } } as never

      return { value: rows.slice(index + 1) } as never
    })
    // Store a row: through the plugin's session.append hook, then into `rows`.
    let uuid = 0
    const store = async (fields: Record<string, unknown>, read: Omit<SessionMessage, 'uuid'>) => {
      const id = `row-${(uuid += 1)}`
      await $.session.append({ uuid: id, ...fields } as Parameters<typeof $.session.append>[0])
      rows.push({ ...read, uuid: id })
    }
    const step = async (turnId: string, index: number) => {
      const stream = $.turn.step({ turnId, index, model: 'test-model', messageCount: rows.length })
      let next = await stream.next()
      while (!next.done) next = await stream.next()
    }

    // One turn, two steps:
    //   step 0: the model calls Read; its result comes back
    //   step 1: the model answers
    await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
    await settle()
    await $.turn.start({ text: 'read the plan', turnId: 't1' })
    await store(
      { door: 'prompt', origin: { kind: 'person' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'read the plan' }] } },
      { role: 'user', text: 'read the plan', toolUses: [] },
    )
    await step('t1', 0)
    await store(
      { door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'docs/PLAN.md' } }] } },
      { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: { file_path: 'docs/PLAN.md' }, text: READ_TEXT }] },
    )
    await store(
      { door: 'tool-result', origin: { kind: 'tool', tool: 'Read' }, message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'r1', content: READ_TEXT }] } },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'r1', text: READ_TEXT } as never] },
    )
    await step('t1', 1)
    await store(
      { door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'The plan has **20** lines.' }] } },
      { role: 'assistant', text: 'The plan has **20** lines.', toolUses: [] },
    )
    await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 2_000, isAborted: false, reason: 'answer' })
    await settle()

    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: props(100) })
    const viewport = async () => JSON.stringify(await ui.drawn({ in: 'step' }))
    await ui.press({ key: 'tab-turns' })
    await ui.press({ key: 'turn/t1' })
    expect(await ui.findAll({ type: 'Client' })).toHaveLength(0) // no step open yet

    // Step 0 opens to its call and result, and nothing of step 1.
    await ui.press({ key: 'turn/t1/0' })
    const first = await viewport()
    expect(first).toContain('step 0 · what it added')
    expect(first).toContain('Read · input')
    expect(first).toContain('docs/PLAN.md')
    expect(first).not.toContain('The plan has')
    const total = /1–12\/(\d+)/.exec(first)?.[1]
    expect(Number(total)).toBeGreaterThan(12)

    // The wheel over its body scrolls it (rows: 4 head + title, step head,
    // step 0, the viewport's title: its body starts at tree row 8).
    await $.ui.scroll({
      component: 'Pane', requestId: PANE, offset: 0, by: 3, bodyRows: 40, contentRows: 60,
      origin: { kind: 'person' }, pointer: { column: 10, row: 9 },
    })
    expect(await viewport()).toContain(`4–15/${total}`)

    // Step 1 instead: just the answer, as markdown; a two-row document
    // ("response" and the answer) takes two body rows plus its title, not
    // the viewport's full twelve.
    await ui.press({ key: 'turn/t1/1' })
    expect((await ui.findAll({ type: 'Client' }))[0]?.props?.height).toBe(3)
    const second = await viewport()
    expect(second).toContain('step 1 · what it added')
    expect(second).toContain('The plan has **20** lines.') // a markdown line, unstyled inline
    expect(second).not.toContain('Read · input')

    // Pressing it again closes it.
    await ui.press({ key: 'turn/t1/1' })
    expect(await ui.findAll({ type: 'Client' })).toHaveLength(0)
    await ui.unmount()

    // After a compaction the rows are gone: the step says so. A new mount
    // reads afresh (the cache's id is the same, so drop it by width).
    isCompacted = true
    const later = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: props(90) })
    await later.press({ key: 'turn/t1/0' })
    expect(JSON.stringify(await later.drawn({ in: 'step' }))).toContain('No longer in the transcript')
    await later.unmount()
  })
}
