// step-view.kit.ts: the engine stand-ins the step-viewport harness tests
// share (step-view.harness.test.ts). Test support only; no hook loads it.
//
// The kit stands in for the transcript: `store` passes each row through the
// plugin's session.append hook under the uuid given, then keeps what
// session.messages({ after }) reads of it in `rows`; a uuid it no longer
// holds (or any, while `compact()` holds) answers { deny }. (The real
// engine's anchoring, "listed or not", can only be checked live.)

import type { SessionMessage } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { PANE } from './register'

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [], memoryFiles: [], agents: [],
}
// `offset`: the pane already scrolled that many rows down.
export const paneProps = (bodyColumns: number, offset = 0) =>
  ({ title: 'Context', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset, bodyRows: 60 }, view: {} }) as const

export const settle = async () => {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve()
}

// A compaction's one summary row (a compaction leaves at least one).
export const SUMMARY: SessionMessage = { role: 'user', text: 'summary', toolUses: [] }

// The result the Read returns: 20 lines, more than the viewport's 12 rows.
export const READ_TEXT = Array.from({ length: 20 }, (_, index) => `plan line ${index + 1}`).join('\n')

// The kit's `test` callback arguments, as the harness tests receive them.
type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

// Stand the engine up for one session with xray-mod's pane open:
//   1. clock, the /xrm command, the pane's placement and a usage breakdown
//   2. turns and steps that answer at once
//   3. the transcript (`rows`), its messages() reads and their compaction
//   4. `store`, `step`, `mount` and `scrollAt` helpers over all that, and a
//      count of the wheel ticks the pane itself took (`paneScrolls`) and of
//      the transcript reads (`reads`)
export const stepViewKit = async ($: Engine, on: On) => {
  let now = 0
  on('clock.now', () => ({ value: (now += 1_000) })) //                                       1
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  on('turn.start', (_, e) => ({ turnId: e.turnId })) //                                       2
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as never,
      usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, model: 'test-model' },
    }
  })

  const rows: SessionMessage[] = [] //                                                        3
  let isCompacted = false
  let reads = 0 // session.messages calls, for tests that want none
  on('session.messages', (_, e) => {
    reads += 1
    const after = (e as { after?: string }).after
    const index = rows.findIndex(one => one.uuid === after)
    if (isCompacted || index === -1) return { value: { deny: `no row ${after}` } } as never

    return { value: rows.slice(index + 1) } as never
  })
  // Keep the summary given; `duringCompact` (a test's, set by `whileCompacting`)
  // runs first, as rows the engine stores while it compacts would.
  let duringCompact: (() => Promise<unknown>) | undefined
  on('session.compact', async (_, e) => (await duringCompact?.(), { messages: e.messages }) as never)
  // The pane's own scroll, under the plugin's wheel routing: counted.
  let paneScrolls = 0
  on('ui.scroll', () => ((paneScrolls += 1), {}))

  let uuid = 0 //                                                                             4
  // Store a row; `read` undefined: another loop's row (agentId set), which
  // the main transcript doesn't list.
  const store = async (fields: Record<string, unknown>, read?: Omit<SessionMessage, 'uuid'>) => {
    const id = `row-${(uuid += 1)}`
    await $.session.append({ uuid: id, ...fields } as Parameters<typeof $.session.append>[0])
    if (read) rows.push({ ...read, uuid: id })
  }
  const step = async (turnId: string, index: number) => {
    const stream = $.turn.step({ turnId, index, model: 'test-model', messageCount: rows.length })
    let next = await stream.next()
    while (!next.done) next = await stream.next()
  }
  // Generic in the surface, so a terminal mount keeps the Client-only acts
  // (resize) a mobile one lacks.
  const mount = <Surface extends 'terminal' | 'desktop' | 'mobile'>(surface: Surface, columns = 100, offset = 0) =>
    $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: paneProps(columns, offset) })
  // A person's wheel tick at a visible pane row, the pane scrolled `offset`.
  const scrollAt = (row: number, by: number, offset = 0) =>
    $.ui.scroll({ // offset: where the tick would move the pane, as the engine sends it (the row shown now plus `by`, clamped)
      component: 'Pane', requestId: PANE, offset: Math.max(0, offset + by), by, bodyRows: 40, contentRows: 60,
      origin: { kind: 'person' }, pointer: { column: 10, row },
    })

  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()

  const whileCompacting = (job: () => Promise<unknown>) => (duringCompact = job)

  return { rows, store, step, mount, scrollAt, whileCompacting, compact: (isOn = true) => (isCompacted = isOn), paneScrolls: () => paneScrolls, reads: () => reads }
}

// One turn, two steps (the fixture most tests open):
//   step 0: the prompt, the model calls Read, its result comes back
//   step 1: the model answers (two rows of document: "response", the answer)
// `between` runs after step 0's rows, before step 1 starts.
export const readThenAnswer = async (kit: Awaited<ReturnType<typeof stepViewKit>>, $: Engine, between?: () => Promise<void>) => {
  const { store, step } = kit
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
  await between?.()
  await step('t1', 1)
  await store(
    { door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'The plan has **20** lines.' }] } },
    { role: 'assistant', text: 'The plan has **20** lines.', toolUses: [] },
  )
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 2_000, isAborted: false, reason: 'answer' })
  await settle()
}

// Shifts as subagents' steps log them (register.tsx, the turn.step hook):
// "subagent step N → N msgs, own window", one per step from `from`, no
// measuring. Each step is its own agent's (agent-N): one agent's steps fold
// into one entry (register.tsx#addShift), so distinct agents fill the log.
// The test's own turn.step hook answers each.
export const agentSteps = async ($: Engine, from: number, count: number): Promise<void> => {
  for (let index = from; index < from + count; index += 1) {
    const stream = $.turn.step({ turnId: 'agent-turn', index, model: 'test-model', messageCount: index, agentId: `agent-${index}` })
    let next = await stream.next()
    while (!next.done) next = await stream.next()
  }
}

// A viewport's range ("1–6/12") from whichever drawing the surface has: the
// Client keyed `key` (its props), or the fallback's title row, which starts
// "▾ <title>".
type Found = { text?: string; key?: string; props?: Record<string, unknown> }
export const viewportRange = async (ui: { findAll: (query: { type: string }) => Promise<Found[]> }, key: string, title: string) => {
  const client = (await ui.findAll({ type: 'Client' })).find(one => one.key === key)
  if (client) {
    const props = client.props?.props as { startLine: number; rows: unknown[]; total: number }
    return `${props.startLine + 1}–${props.startLine + props.rows.length}/${props.total}`
  }
  const row = (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '').find(text => text.startsWith(`▾ ${title}`))

  return /\d+–\d+\/\d+/.exec(row ?? '')?.[0]
}
