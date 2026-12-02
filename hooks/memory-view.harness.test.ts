import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { drawnText, pressRow } from './lines.kit'
import { PANE } from './register'

// T9 check, end to end through the engine's test kit: on the Window tab a
// memory file's table row opens the file's text in a viewport beneath it
// (key "memory", twelve rows high), read through $.fs; on the terminal a
// row under the viewport links to the file itself. The wheel over the
// viewport's body scrolls it, and the shift log keeps its own rows.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]
type Surface = 'terminal' | 'desktop' | 'mobile'

const PATH = 'C:\\Users\\me\\My Rules\\CLAUDE.md'
// The file row's press id: its table key (contributions.ts#childOf).
const FILE_ROW = `memory/${PATH}`
// Thirty lines, CRLF ended as on Windows: longer than the viewport's twelve.
const TEXT = Array.from({ length: 30 }, (_, index) => `rule ${index + 1}`).join('\r\n')

// The window as $.session.usage({ breakdown }) answers it: one memory file.
const BREAKDOWN = {
  model: 'test-model',
  totalTokens: 53_000,
  rawMaxTokens: 200_000,
  percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
    { name: 'Free space', kind: 'free', color: 'x', tokens: 147_000 },
  ],
  skills: { includedSkills: 0, totalSkills: 0, tokens: 0, skillFrontmatter: [] },
  mcpTools: [],
  memoryFiles: [{ path: PATH, tokens: 500 }],
  agents: [],
}

// Shifts as a subagent's steps log them (as shift-log.harness.test.ts does).
const agentSteps = async ($: Engine, count: number) => {
  for (let index = 0; index < count; index += 1) {
    const stream = $.turn.step({ turnId: 'agent-turn', index, model: 'test-model', messageCount: index, agentId: 'agent-1' })
    let next = await stream.next()
    while (!next.done) next = await stream.next()
  }
}

// The pane's tree as ui.scroll reports it: tall enough that the shift log,
// measured up from the bottom, sits below everything the table draws.
const CONTENT_ROWS = 80

// The engine beneath (a read of PATH answers TEXT unless `isReadable` is
// false), /xrm run and its measure let finish, the main pane mounted on
// `surface`, and the memory group opened. Pane scrolls the plugin passed on
// are counted (the test's hook sits at the bottom of the chain).
const setUp = async ($: Engine, on: On, surface: Surface, isReadable = true) => {
  let paneScrolls = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 0 }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  on('fs.stat', () => {
    if (!isReadable) throw new Error('ENOENT')
    return { value: { kind: 'file', size: TEXT.length, mtimeMs: 0, isLink: false } as never }
  })
  on('fs.read', () => ({ value: TEXT }))
  on('ui.scroll', () => ((paneScrolls += 1), {}))
  // A subagent's step, answered at once (agentSteps, below, logs shifts with it).
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as never,
      usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, model: 'test-model' },
    }
  })
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE,
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  await pressRow(ui, 'memory')
  // A person's wheel tick at the pane tree row `row` (the pane unscrolled).
  const tickAt = (row: number) =>
    $.ui.scroll({
      component: 'Pane', requestId: PANE, offset: 0, by: 1, bodyRows: 40, contentRows: CONTENT_ROWS,
      origin: { kind: 'person' }, pointer: { column: 10, row },
    })

  return { ui, tickAt, paneScrolls: () => paneScrolls }
}

// The memory viewport's range ("1–12/30"), from whichever drawing the
// surface has: the Client's props, or the fallback's title row.
type Found = { text?: string; key?: string; props?: Record<string, unknown> }
const memoryRange = async (ui: { findAll: (query: { type: string }) => Promise<Found[]> }) => {
  const client = (await ui.findAll({ type: 'Client' })).find(one => one.key === 'memory')
  if (client) {
    const props = client.props?.props as { startLine: number; rows: unknown[]; total: number }
    return `${props.startLine + 1}–${props.startLine + props.rows.length}/${props.total}`
  }
  const title = (await ui.findAll({ type: 'Text' })).map(one => one.text ?? '').find(text => text.startsWith('▾ …/My Rules/CLAUDE.md'))

  return /\d+–\d+\/\d+/.exec(title ?? '')?.[0]
}

for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
  test(`T9 on ${surface}: a memory file's row opens its text beneath it, and closes it again`, async ($, on) => {
    const { ui } = await setUp($, on, surface)
    expect(await drawnText(ui)).not.toContain('rule 1')

    await pressRow(ui, FILE_ROW)
    const opened = JSON.stringify(await ui.drawn())
    expect(await memoryRange(ui)).toBe('1–12/30')
    expect(opened).toContain('rule 12')
    expect(opened).not.toContain('rule 13')
    expect(opened).not.toContain('\\r') // the CRLF ends drawn clean
    // The file itself, a row under the viewport: a Link on the terminal only.
    const links = await ui.findAll({ type: 'Link' })
    expect(links.map(link => link.props.href)).toEqual(surface === 'terminal' ? ['claudectl://open/C:/Users/me/My%20Rules/CLAUDE.md'] : [])

    await pressRow(ui, FILE_ROW)
    expect(JSON.stringify(await ui.drawn())).not.toContain('rule 1')
    expect(await ui.findAll({ type: 'Link' })).toEqual([])
    await ui.unmount()
  })
}

test('T9 a file that cannot be read says so in the viewport', async ($, on) => {
  const { ui } = await setUp($, on, 'terminal', false)
  await pressRow(ui, FILE_ROW)
  expect(JSON.stringify(await ui.drawn())).toContain("Can't read it")
  await ui.unmount()
})

test("T9 the wheel takes exactly the memory viewport's twelve body rows; the shift log keeps the bottom", async ($, on) => {
  const { ui, tickAt, paneScrolls } = await setUp($, on, 'terminal')
  await agentSteps($, 12) // a full shift log: a viewport of its own, last in the pane
  await pressRow(ui, FILE_ROW)
  // Tick every row: the rows a viewport took are those that didn't reach the pane.
  const taken: number[] = []
  for (let row = 0; row < CONTENT_ROWS; row += 1) {
    const before = paneScrolls()
    await tickAt(row)
    if (paneScrolls() === before) taken.push(row)
  }
  // The memory viewport's twelve, then the log's six at the bottom. The
  // first: under the pane's 4 head rows, the table's first block (both
  // heading lines, System prompt, Memory files, the file's row) and the
  // viewport's title row.
  const first = 4 + 5 + 1
  expect(taken).toEqual([...Array.from({ length: 12 }, (_, index) => first + index), ...Array.from({ length: 6 }, (_, index) => CONTENT_ROWS - 6 + index)])
  // Twelve ticks moved the file twelve lines down, six moved the log six.
  expect(await memoryRange(ui)).toBe('13–24/30')
  const log = (await ui.findAll({ type: 'Client' })).find(one => one.key === 'shifts')
  expect((log?.props.props as { startLine: number }).startLine).toBe(6)
  await ui.unmount()
})
