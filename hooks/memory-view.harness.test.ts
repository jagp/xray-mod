import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { drawnText, pressRow } from './lines.kit'
import { PANE } from './register'
import { agentSteps, viewportRange } from './step-view.kit'

// T9 check, end to end through the engine's test kit: on the Window tab a
// memory file's table row opens the file's text in a viewport beneath it
// (key "item", twelve rows high), read through $.fs; on the terminal a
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

// The window as $.session.usage({ breakdown }) answers it: one memory file
// of `tokens` (a re-measure after an edit counts it anew).
const breakdown = (tokens: number) => ({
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
  memoryFiles: [{ path: PATH, tokens }],
  agents: [],
})

// Let the plugin's measurement queue run (turn-snapshots.harness.test.ts
// explains the microtask turns: a count that files a window does more).
const settle = async () => {
  for (let turn = 0; turn < 400; turn += 1) await Promise.resolve()
}

// The pane's tree as ui.scroll reports it: tall enough that the shift log,
// measured up from the bottom, sits below everything the table draws.
const CONTENT_ROWS = 80

// The engine beneath, /xrm run and its measure let finish, `turns`
// completed turns (each files a window, so the Window tab draws its scrub
// bar), the main pane mounted on `surface`, and the memory group opened.
//   - `file`: what $.fs answers for PATH, and its counted tokens; a test
//     may change it, then `remeasure`
//   - pane scrolls the plugin passed on are counted (the test's hook sits
//     at the bottom of the chain)
const setUp = async ($: Engine, on: On, surface: Surface, { isReadable = true, turns = 0 } = {}) => {
  const file = { text: TEXT, tokens: 500 }
  let paneScrolls = 0
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: breakdown(file.tokens) } } as never }))
  on('session.measure', (_, e) => e as never)
  on('fs.stat', () => {
    if (!isReadable) throw new Error('ENOENT')
    return { value: { kind: 'file', size: file.text.length, mtimeMs: 0, isLink: false } as never }
  })
  on('fs.read', () => ({ value: file.text }))
  on('ui.scroll', () => ((paneScrolls += 1), {}))
  // Turns and steps answered at once (agentSteps, below, logs shifts with them).
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as never,
      usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, model: 'test-model' },
    }
  })
  // The engine's after-turn (or after-edit) measure, its count let run.
  const remeasure = async () => {
    await $.session.measure({ changed: ['context'] } as never)
    await settle()
  }
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  for (let index = 0; index < turns; index += 1) {
    const turnId = `turn-${index}`
    await $.turn.start({ text: 'go', turnId })
    const stream = $.turn.step({ turnId, index: 0, model: 'test-model', messageCount: 2 })
    let step = await stream.next()
    while (!step.done) step = await stream.next()
    await $.turn.complete({ turnId, answer: '', durationMs: 1_000, isAborted: false, reason: 'answer' })
    await remeasure()
  }
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE,
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  await pressRow(ui, 'memory')
  // A person's wheel tick down at the pane tree row `row`, as the engine
  // sends it: pointer rows count from the top of what the pane shows (its
  // offset comes off), and `offset` is where the tick would move the pane
  // (the row shown now plus `by`). A tick the pane takes moves it a row.
  let at = 0
  const tickAt = async (row: number) => {
    const before = paneScrolls
    await $.ui.scroll({
      component: 'Pane', requestId: PANE, offset: at + 1, by: 1, bodyRows: 40, contentRows: CONTENT_ROWS,
      origin: { kind: 'person' }, pointer: { column: 10, row: row - at },
    })
    if (paneScrolls > before) at += 1
  }

  return { ui, file, remeasure, tickAt, paneScrolls: () => paneScrolls }
}

// The memory viewport's range ("1–12/30"), from whichever drawing the surface has.
const memoryRange = (ui: Parameters<typeof viewportRange>[0]) => viewportRange(ui, 'item', '…/My Rules/CLAUDE.md')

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

// T25: a row a press opens is marked as one (▸ closed, ▾ open, full
// bright), where an item nothing opens keeps its dim "·"; a past window's
// row opens nothing, so it is drawn plain.
test('T25 the memory row is marked as opening, and plain in a past window', async ($, on) => {
  const { ui } = await setUp($, on, 'terminal', { turns: 1 })
  const fileLine = async () =>
    (await ui.findAll({ type: 'Client' }))
      .flatMap(found => ((found.props.props as { rows?: { text: string; press?: string; dim?: boolean }[] }).rows ?? []))
      .find(row => row.text.includes('CLAUDE.md'))
  expect(await fileLine()).toMatchObject({ press: FILE_ROW })
  expect((await fileLine())?.text.startsWith('  ▸ ')).toBe(true)
  expect((await fileLine())?.dim).toBeUndefined()
  await pressRow(ui, FILE_ROW)
  expect((await fileLine())?.text.startsWith('  ▾ ')).toBe(true)
  await ui.press({ key: 'scrub-older' }) // the turn's filed window
  const past = await fileLine()
  expect(past?.text.startsWith('  · ')).toBe(true)
  expect(past?.dim).toBe(true)
  expect(past?.press).toBeUndefined()
  await ui.unmount()
})

test('T9 a file that cannot be read says so in the viewport', async ($, on) => {
  const { ui } = await setUp($, on, 'terminal', { isReadable: false })
  await pressRow(ui, FILE_ROW)
  expect(JSON.stringify(await ui.drawn())).toContain("Can't read it")
  await ui.unmount()
})

// With no turn yet, and after one (its window filed, so the scrub bar draws a row).
for (const turns of [0, 1]) {
test(`T9 with ${turns} turn(s): the wheel takes exactly the memory viewport's twelve body rows; the shift log keeps the bottom`, async ($, on) => {
  const { ui, tickAt, paneScrolls } = await setUp($, on, 'terminal', { turns })
  await agentSteps($, 0, 12) // a full shift log: a viewport of its own, last in the pane
  await pressRow(ui, FILE_ROW)
  // Tick every row: the rows a viewport took are those that didn't reach the pane.
  const taken: number[] = []
  for (let row = 0; row < CONTENT_ROWS; row += 1) {
    const before = paneScrolls()
    await tickAt(row)
    if (paneScrolls() === before) taken.push(row)
  }
  // The memory viewport's twelve, then the log's six at the bottom, above
  // its frame's foot (T21). The
  // first: under the pane's 4 head rows, the scrub bar's one row once a
  // turn is filed, the table's first block (its heading line: one since
  // T19 dropped the badge line; System prompt, Memory files, the file's
  // row) and the viewport's title row.
  const first = 4 + turns + 4 + 1
  expect(taken).toEqual([...Array.from({ length: 12 }, (_, index) => first + index), ...Array.from({ length: 6 }, (_, index) => CONTENT_ROWS - 7 + index)])
  // Twelve ticks moved the file twelve lines down, six moved the log six.
  expect(await memoryRange(ui)).toBe('13–24/30')
  const log = (await ui.findAll({ type: 'Client' })).find(one => one.key === 'shifts')
  expect((log?.props.props as { startLine: number }).startLine).toBe(6)
  await ui.unmount()
})
}

test('T9 an edited file, counted anew, reads afresh in the open viewport', async ($, on) => {
  const { ui, file, remeasure } = await setUp($, on, 'terminal')
  await pressRow(ui, FILE_ROW)
  expect(JSON.stringify(await ui.drawn())).toContain('rule 1')
  file.text = 'one new rule'
  file.tokens = 6
  await remeasure()
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toContain('one new rule')
  expect(drawn).not.toContain('rule 1"')
  await ui.unmount()
})
