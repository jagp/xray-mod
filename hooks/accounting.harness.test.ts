import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// T18 checks, end to end through the engine's test kit, ported from the
// final review's probes (each failed on develop at c411fe4): what the
// table's active column and a step's "added" count is the main window's own
// conversation, not a subagent's and not what a compaction summarized away.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const settle = async () => {
  for (let turn = 0; turn < 600; turn += 1) await Promise.resolve()
}

const breakdown = (messages: number, system = 3_000) => ({
  model: 'test-model', totalTokens: system + messages, rawMaxTokens: 200_000, percentage: 1,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: system },
    { name: 'Messages', kind: 'used', color: 'x', tokens: messages },
  ],
  mcpTools: [], memoryFiles: [], agents: [],
})

// The engine beneath: a breakdown whose Messages `usage()` decides, turns
// and steps answered at once, compactions that keep what they are given.
// `usage(detail)`: the breakdown for a count of that detail (summary, full).
const standUp = (on: On, usage: (detail: unknown) => unknown) => {
  let now = 0
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', (_, e) => ({ value: { context: { window: 200_000, tokens: 0, percent: 0, breakdown: usage((e as { breakdown?: unknown }).breakdown) } } as never }))
  on('session.measure', (_, e) => e as never)
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as never,
      usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, model: 'test-model' },
    }
  })
}

let uuid = 0
const append = ($: Engine, fields: Record<string, unknown>) =>
  $.session.append({ uuid: `row-${(uuid += 1)}`, ...fields } as Parameters<typeof $.session.append>[0])

// One call and its result of `resultChars`, in the main loop or an agent's.
const call = async ($: Engine, id: string, tool: string, resultChars: number, agentId?: string) => {
  const loop = agentId ? { agentId } : {}
  await append($, { ...loop, door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id, name: tool, input: {} }] } })
  await append($, { ...loop, door: 'tool-result', origin: { kind: 'tool', tool }, message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'r'.repeat(resultChars) }] } })
}

const step = async ($: Engine, turnId: string, index: number) => {
  const stream = $.turn.step({ turnId, index, model: 'test-model', messageCount: 1 })
  let next = await stream.next()
  while (!next.done) next = await stream.next()
}

const run = async ($: Engine, command: string) =>
  String(((await $.command.run({ command, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })) as { text?: string }).text ?? '')

test("T18 a subagent's own rows count in neither the main table nor a step's \"added\"", async ($, on) => {
  standUp(on, () => breakdown(3_000))
  await $.turn.start({ text: 'go', turnId: 't1' })
  await append($, { door: 'prompt', origin: { kind: 'person' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'p'.repeat(400) }] } })
  await step($, 't1', 0)
  await call($, 'main-read', 'Read', 8_000) // 2.0k tokens, in the main window
  await call($, 'sub-bash', 'Bash', 400_000, 'agent-1') // 100k, in the subagent's own window
  await step($, 't1', 1)
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer' })
  await settle()
  const table = await run($, 'xray-mod-attribution')
  expect(table).not.toContain('Bash')
  expect(table).toMatch(/Read\s+—?\s*2\.0k/)
  expect(table).not.toContain('scaled')
  expect(await run($, 'xray-mod-turns')).not.toContain('+10') // no +100k-odd step
})

test('T18 a subagent row between a Skill result and its body leaves the body on the skill', async ($, on) => {
  standUp(on, () => breakdown(50_000))
  await append($, { door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 'skill-1', name: 'Skill', input: { skill: 'brainstorming' } }] } })
  await append($, { door: 'tool-result', origin: { kind: 'tool', tool: 'Skill' }, message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'skill-1', content: 'Launching skill: brainstorming' }] } })
  await call($, 'sub-grep', 'Grep', 40, 'agent-1')
  await append($, { door: 'tool-message', origin: { kind: 'tool', tool: 'Skill' }, message: { type: 'user', role: 'user', isMeta: true, content: [{ type: 'text', text: 'b'.repeat(20_000) }] } })
  const table = await run($, 'xray-mod-attribution')
  expect(table).toMatch(/brainstorming\s+—?\s*5\.0k/)
  expect(table).not.toContain('tool-message')
})

test('T18 after a compaction the table counts what landed since, unscaled', async ($, on) => {
  let messages = 120_000
  standUp(on, () => breakdown(messages))
  for (let index = 0; index < 4; index += 1) await call($, `old-${index}`, 'Bash', 100_000)
  messages = 5_000
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await append($, { door: 'compaction', origin: { kind: 'engine' }, message: { type: 'user', role: 'user', content: [{ type: 'text', text: 's'.repeat(16_000) }] } })
  await settle()
  messages = 6_000
  await call($, 'new-read', 'Read', 4_000) // 1.0k tokens
  const table = await run($, 'xray-mod-attribution')
  expect(table).not.toContain('Bash')
  expect(table).toMatch(/Read\s+—?\s*1\.0k/)
  expect(table).not.toContain('scaled')
})

test('T18 exact mode alternating summary and full counts logs no shift when nothing moved', async ($, on) => {
  // The same window counted two ways, 600 tokens apart on one row.
  standUp(on, detail => (detail === 'full' ? breakdown(50_000, 40_000) : breakdown(50_000, 40_600)))
  for (const turnId of ['t1', 't2', 't3']) {
    await $.turn.start({ text: 'go', turnId })
    await step($, turnId, 0)
    await step($, turnId, 1) // a second request: a mid-turn (summary) count
    await $.turn.complete({ turnId, answer: 'done', durationMs: 1, isAborted: false, reason: 'answer' })
    await $.session.measure({ changed: ['context'] } as never) // the after-turn (full, in exact mode) count
    await settle()
  }
  await run($, 'xrm')
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: 'xray-mod', props: { title: 'Context', isFocused: true, bodyColumns: 160, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as never })
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/System prompt [+-]600/) // the table's own row is named so too
  await ui.unmount()
})

test('T18 a first count that fails says so in the pane, not "Measuring…" for ever', async ($, on) => {
  on('session.usage', () => ({ deny: 'no usage here' }) as never)
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await run($, 'xrm')
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: 'xray-mod', props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as never })
  expect(JSON.stringify(await ui.drawn())).toContain("Couldn't count the window")
  await ui.unmount()
})
