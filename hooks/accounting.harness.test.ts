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
// `compact(e)`: what a compaction answers (default: the messages it was given).
const standUp = (on: On, usage: (detail: unknown) => unknown, compact = (e: { messages: unknown }): unknown => ({ messages: e.messages })) => {
  let now = 0
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', (_, e) => ({ value: { context: { window: 200_000, tokens: 0, percent: 0, breakdown: usage((e as { breakdown?: unknown }).breakdown) } } as never }))
  on('session.measure', (_, e) => e as never)
  on('session.compact', (_, e) => compact(e) as never)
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

test('T18 alternating summary and full counts logs no shift when nothing moved', async ($, on) => {
  // The same window counted two ways, 600 tokens apart on one row.
  standUp(on, detail => (detail === 'full' ? breakdown(50_000, 40_000) : breakdown(50_000, 40_600)))
  for (const turnId of ['t1', 't2', 't3']) {
    await $.turn.start({ text: 'go', turnId })
    await step($, turnId, 0)
    await step($, turnId, 1) // a second request: a mid-turn (summary) count
    await $.turn.complete({ turnId, answer: 'done', durationMs: 1, isAborted: false, reason: 'answer' })
    await $.session.measure({ changed: ['context'] } as never) // the after-turn (full) count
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

// The shift log's entries as the pane hands them to its Client (key
// "shifts"): the newest six rows' text, and how many entries there are.
const shiftLog = async ($: Engine) => {
  await run($, 'xrm')
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: 'xray-mod', props: { title: 'Context', isFocused: true, bodyColumns: 160, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } as never })
  const client = (await ui.findAll({ type: 'Client' })).find(one => one.key === 'shifts') as { props?: { props?: { rows: { text: string }[]; total: number } } } | undefined
  await ui.unmount()

  return { total: client?.props?.props?.total ?? 0, rows: client?.props?.props?.rows.map(row => row.text) ?? [] }
}

// One whole turn: started, `requests` steps, `grow` run between the first
// step and the end (what the turn added to Messages), completed, and the
// engine's after-turn measure let run.
const turn = async ($: Engine, turnId: string, requests: number, grow: () => void = () => undefined) => {
  await $.turn.start({ text: 'go', turnId })
  await step($, turnId, 0)
  grow()
  for (let index = 1; index < requests; index += 1) await step($, turnId, index)
  await $.turn.complete({ turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await $.session.measure({ changed: ['context'] } as never)
  await settle()
}

// Final review re-review RE1: a turn's end counts full and a
// second request counts summary; each change is logged once, at its own size.
test('T18 the counts log each real change once: three turns of +1.0k, then +2.0k mid-turn and +300 at its end', async ($, on) => {
  let messages = 10_000
  standUp(on, detail => (detail === 'full' ? breakdown(messages, 40_000) : breakdown(messages, 40_600)))
  await turn($, 't0', 2) // both details counted once: their baselines set
  for (const turnId of ['t1', 't2', 't3']) await turn($, turnId, 1, () => { messages += 1_000 })
  // t4 by hand: a 2,000-token read between its two requests, then a
  // 300-token answer after them, before its end count
  await $.turn.start({ text: 'go', turnId: 't4' })
  await step($, 't4', 0)
  messages += 2_000
  await step($, 't4', 1)
  await settle()
  messages += 300
  await $.turn.complete({ turnId: 't4', answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await $.session.measure({ changed: ['context'] } as never)
  await settle()
  const { total, rows } = await shiftLog($)
  expect(rows.map(row => row.replace(/^\S+ /, ''))).toEqual([
    'turn end → Messages +300',
    'between requests → Messages +2.0k',
    'turn end → Messages +1.0k',
    'turn end → Messages +1.0k',
    'turn end → Messages +1.0k',
  ])
  expect(total).toBe(5)
})

// RE2: a compaction whose result carries the key `skip` with no value did
// compact, so the table is rebased as for any other.
test('T18 a compaction answered with skip: undefined still rebases the table', async ($, on) => {
  let messages = 120_000
  standUp(on, () => breakdown(messages), e => ({ messages: e.messages, skip: undefined }))
  for (let index = 0; index < 4; index += 1) await call($, `old-${index}`, 'Bash', 100_000)
  messages = 5_000
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await settle()
  messages = 6_000
  await call($, 'new-read', 'Read', 4_000)
  const table = await run($, 'xray-mod-attribution')
  expect(table).not.toContain('Bash')
  expect(table).toMatch(/Read\s+—?\s*1\.0k/)
})

// RE4: with only full counts taken (one request a turn), a compaction's own
// count still logs the drop.
test('T18 after full counts only, a compaction logs the Messages drop', async ($, on) => {
  let messages = 120_000
  standUp(on, () => breakdown(messages))
  for (const turnId of ['t1', 't2']) await turn($, turnId, 1, () => { messages += 1_000 })
  messages = 5_000
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await settle()
  const { rows } = await shiftLog($)
  expect(rows[0]).toMatch(/compaction \(manual\) → Messages -117\.0k$/)
})

// A tool-using turn: a read of `mid` tokens between its two requests (a
// summary count), then an answer of `end` before its end count (exact: full).
const toolTurn = async ($: Engine, turnId: string, grow: (by: number) => void, mid: number, end: number) => {
  await $.turn.start({ text: 'go', turnId })
  await step($, turnId, 0)
  grow(mid)
  await step($, turnId, 1)
  await settle()
  grow(end)
  await $.turn.complete({ turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await $.session.measure({ changed: ['context'] } as never)
  await settle()
}

// Re-review F3, the seeding gap: with the pane opened first (a full count)
// or never (the first count a mid-turn summary one), each change is still
// logged once at its real size, from the first tool-using turn on.
for (const isOpenedFirst of [true, false]) {
  test(`T18 pane ${isOpenedFirst ? 'opened first' : 'never opened'}: every tool turn's growth is logged at its real size`, async ($, on) => {
    let messages = 10_000
    standUp(on, detail => (detail === 'full' ? breakdown(messages, 40_000) : breakdown(messages, 40_600)))
    const grow = (by: number) => { messages += by }
    if (isOpenedFirst) { await run($, 'xrm'); await settle() }
    await toolTurn($, 't1', grow, 10_000, 300)
    await toolTurn($, 't2', grow, 1_500, 200)
    await toolTurn($, 't3', grow, 1_000, 200)
    const { rows } = await shiftLog($)
    // Newest first. Never opened, t1's mid-turn count is the session's
    // first: nothing to diff against, so its +10.0k logs no entry.
    expect(rows.map(row => row.replace(/^\S+ /, ''))).toEqual([
      'turn end → Messages +200',
      'between requests → Messages +1.0k',
      'turn end → Messages +200',
      'between requests → Messages +1.5k',
      'turn end → Messages +300',
      ...(isOpenedFirst ? ['between requests → Messages +10.0k'] : []),
    ])
  })
}

// Re-review nit: one subagent's run of steps folds into one log entry
// through the hook itself (register.tsx#pushShift), not just addShift.
test("T18 one subagent's twelve steps are one shift entry", async ($, on) => {
  let messages = 10_000
  standUp(on, () => breakdown(messages))
  for (let index = 0; index < 12; index += 1) {
    messages += 1_000
    const stream = $.turn.step({ turnId: 'agent-turn', index, model: 'test-model', messageCount: index, agentId: 'agent-1' })
    let next = await stream.next()
    while (!next.done) next = await stream.next()
  }
  await settle()
  const { total } = await shiftLog($)
  expect(total).toBe(1)
})

// T19 (review round 2): every settled count is the full one, and a mid-turn
// summary count keeps the last full count's static items (its own are local
// estimates), taking only the window's totals. Before any full count the
// sum line says the static column is an estimate.
test('T19 settled counts are full; a mid-turn summary keeps the full static items and only moves the totals', async ($, on) => {
  const details: unknown[] = []
  let messages = 10_000
  const memory = (tokens: number) => [{ path: 'C:\\me\\CLAUDE.md', tokens }]
  standUp(on, detail => {
    details.push(detail)
    return { ...breakdown(messages), memoryFiles: memory(detail === 'full' ? 500 : 900) } // the summary's estimate is off
  })
  await run($, 'xrm')
  await settle()
  expect(details).toEqual(['full', 'summary']) // the open's full count, seeding its summary baseline alongside
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface: 'mobile', component: 'Pane', requestId: 'xray-mod',
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  const texts = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '').join('\n') + (await ui.findAll({ type: 'Button' })).map(one => one.text ?? '').join('\n')
  expect(await texts()).toMatch(/Memory files\s+500/)
  expect(await texts()).not.toContain('static ≈ est.')

  // Mid-turn: a step after the first counts summary; Messages moves, the memory row doesn't.
  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, 't1', 0)
  messages = 12_000
  await call($, 'r1', 'Read', 400)
  await step($, 't1', 1)
  await settle()
  expect(details.at(-1)).toBe('summary')
  expect(await texts()).toMatch(/Memory files\s+500/)
  expect(await texts()).toContain('15.0k / 200.0k') // 3k system + 12k Messages: the summary's totals
  // The turn's end: full again.
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 1, isAborted: false, reason: 'answer' })
  await $.session.measure({ changed: ['context'] } as never)
  await settle()
  expect(details.at(-1)).toBe('full')
  await ui.unmount()
})

test('T19 before any full count, a summary snapshot says its static column is an estimate', async ($, on) => {
  standUp(on, () => breakdown(10_000))
  await $.turn.start({ text: 'go', turnId: 't1' })
  await step($, 't1', 0)
  await step($, 't1', 1) // a mid-turn summary count, no full one yet (the pane was never opened)
  await settle()
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface: 'mobile', component: 'Pane', requestId: 'xray-mod',
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '').join('\n')
  expect(texts).toContain('static ≈ est. until the first full count')
  await ui.unmount()
})
