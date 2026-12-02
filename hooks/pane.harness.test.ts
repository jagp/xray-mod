import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { columnBadges } from './display'
import { drawnText, linesKeys, linesText, pressRow } from './lines.kit'
import type { LinesProps } from './lines-model'
import { PANE } from './register'
import { fitLabelWidth, headerLines } from './table-view'

// T5 check, end to end through the engine's test kit: /xrm opens the main
// pane and measures the window (register.tsx#measure stores the breakdown
// slice), the pane draws the two-column table from it, and pressing a group
// row opens it to show its items (register.tsx, the 'Pane' ui.render hook).

// The window as $.session.usage({ breakdown }) answers it: 53k used, two
// skills listed (static), nothing tallied yet, so Messages is all unattributed.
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
  skills: {
    includedSkills: 2,
    totalSkills: 2,
    tokens: 655,
    skillFrontmatter: [{ name: 'plugin-authoring', tokens: 200 }, { name: 'namesmith', tokens: 455 }],
  },
  mcpTools: [],
  // One memory file (its item links to the file) and ten agents (a list long
  // enough to get a closing row: table-view.ts#CLOSE_ROW_AFTER is 8).
  memoryFiles: [{ path: 'C:\\Users\\me\\My Rules\\CLAUDE.md', tokens: 500 }],
  agents: Array.from({ length: 10 }, (_, index) => ({ agentType: `agent-${index}`, tokens: 10 })),
}

// The memory file's row: its press id is its table key (contributions.ts#childOf).
const MEMORY_FILE_ROW = `memory/${BREAKDOWN.memoryFiles[0]!.path}`

const PANE_PROPS = {
  title: 'Context',
  isFocused: true,
  bodyColumns: 100,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 40 },
  view: {},
} as const

for (const surface of ['terminal', 'desktop'] as const) {
  test(`T5 table on ${surface}: groups closed, a press opens one, the sum checks`, async ($, on) => {
    // Each hook stands for the engine beneath the plugin.
    on('command.register', () => ({ value: { command: 'xrm' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('clock.now', () => ({ value: 0 }))
    on('session.usage', () => ({
      value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never,
    }))
    // The count button's write: captured, not applied (no reload in a test).
    let written: unknown
    on('config.set', (_, e) => ((written = e.value), { value: e.value }))

    // /xrm opens the pane and queues a measure (register.tsx#enqueue), which
    // the command does not wait for. Its awaits (usage, clock, state) all
    // answer at once here, so yielding a few dozen microtask turns lets the
    // queue finish; the module has no timers to wait on instead.
    await $.command.run({
      command: 'xrm',
      args: '',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 100 },
    })
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: PANE_PROPS })

    // Closed: the Skills group shows, its items don't.
    const before = await drawnText(ui)
    expect(before).toContain('▸ Skills')
    expect(before).not.toContain('namesmith')
    expect(before).toContain('sum 53.0k of 53.0k used')
    // No turn has run, so no window is stored: no scrub bar (T5c).
    expect(before).not.toContain('live window')
    expect(before).not.toContain('◂ older')
    // The badge line: /xrm measured in the default exact mode, so static says exact.
    expect(before).toContain(headerLines('tokens', columnBadges('exact'))[1])

    // A press on the group row opens it: items appear, largest first.
    await pressRow(ui, 'skill')
    const after = await drawnText(ui)
    expect(after).toContain('▾ Skills')
    expect(after.indexOf('namesmith')).toBeLessThan(after.indexOf('plugin-authoring'))

    // A second press closes it again.
    await pressRow(ui, 'skill')
    expect(await drawnText(ui)).not.toContain('namesmith')

    // A memory file's row opens its text (T9), and under that a link that
    // opens the file (the default jumpTarget, claudectl: Explorer with the
    // file selected, the owner's Checkpoint B call), on the terminal only:
    // remote surfaces open https: links alone.
    await pressRow(ui, 'memory')
    await pressRow(ui, MEMORY_FILE_ROW) // no fs stub here: the text reads "Can't read it" (memory-view.harness.test.ts reads it)
    const links = await ui.findAll({ type: 'Link' })
    if (surface === 'terminal') {
      expect(links.map(link => link.props.href)).toEqual(['claudectl://open/C:/Users/me/My%20Rules/CLAUDE.md'])
      expect(links[0]?.props.label).toBe('…/My Rules/CLAUDE.md')
    } else {
      expect(links).toEqual([])
      expect(await drawnText(ui)).toContain('…/My Rules/CLAUDE.md')
    }

    // A long list (10 agents) ends with a closing row; pressing it closes the group.
    await pressRow(ui, 'agent')
    expect(await drawnText(ui)).toContain('agent-9')
    await pressRow(ui, 'agent#close')
    expect(await drawnText(ui)).not.toContain('agent-9')

    // The count button: measures in the other mode first, then writes the
    // setting. The badge follows the new measure (≈ est.) at once, while the
    // button still names the loaded mode until the write reloads the mod.
    await ui.press({ key: 'count-mode' })
    const flipped = await drawnText(ui)
    expect(written).toBe('estimate')
    expect(flipped).toContain(headerLines('tokens', columnBadges('estimate'))[1])
    expect(flipped).toContain('count: exact')
    await ui.unmount()
  })
}

test('a snapshot stored before the breakdown slice reads as "Measuring…"', async ($, on) => {
  // What the pre-T5 code stored: no shape tag, no breakdown.
  on('state.get', () => ({ value: { value: { at: 0, rows: [] }, version: 1 } }))
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'desktop', component: 'Pane', requestId: PANE, props: PANE_PROPS })

  expect(await drawnText(ui)).toContain('Measuring…')
  await ui.unmount()
})

test('the jumpTarget setting decides where a memory link goes (os here)', { options: { jumpTarget: 'os' } }, async ($, on) => {
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 0 }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: PANE_PROPS })
  await pressRow(ui, 'memory')
  await pressRow(ui, MEMORY_FILE_ROW) // the link shows under the file's open text (T9)
  expect((await ui.findAll({ type: 'Link' })).map(link => link.props.href)).toEqual(['file:///C:/Users/me/My%20Rules/CLAUDE.md'])
  await ui.unmount()
})

// --- T8b: the table in lines Clients, the name column resizable ----------

// The engine beneath, /xrm run and its measure let finish, then the main
// pane mounted on the terminal at `bodyColumns` (the T5 test above does the
// same inline, step by step).
const openTerminal = async (
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  bodyColumns = 100,
) => {
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 0 }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: bodyColumns } })
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve()

  return $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: { ...PANE_PROPS, bodyColumns } })
}

type Mounted = Awaited<ReturnType<typeof openTerminal>>

// Each table block's Client key and the props it was drawn with (rows, pan, divider).
const tableBlocks = async (ui: Mounted) =>
  (await ui.findAll({ type: 'Client' }))
    .filter(found => String(found.props.module).endsWith('lines.tsx'))
    .map(found => ({ key: found.key as string, props: found.props.props as LinesProps }))

// A drag on a block's first row, from x `from` to x `to`.
const drag = async (ui: Mounted, key: string, from: number, to: number) => {
  await ui.pointer({ type: 'down', x: from, y: 0, button: 'left', in: key })
  await ui.pointer({ type: 'move', x: to, y: 0, button: 'left', in: key })
  await ui.pointer({ type: 'up', x: to, y: 0, button: 'left', in: key })
}

// A click (down, up, no move) on a block's first row at x.
const clickAt = async (ui: Mounted, key: string, x: number) => {
  await ui.pointer({ type: 'down', x, y: 0, button: 'left', in: key })
  await ui.pointer({ type: 'up', x, y: 0, button: 'left', in: key })
}

test('T8b: a drag from the divider resizes the name column, clamped; a click on it goes back to auto', async ($, on) => {
  const ui = await openTerminal($, on, 50)
  await pressRow(ui, 'memory') // its file row is a line too since T9: still one block
  expect(await tableBlocks(ui)).toHaveLength(1)
  const auto = fitLabelWidth(50) // 24
  const badges = columnBadges('exact')
  const [head] = await tableBlocks(ui)
  expect(head!.props.divider).toBe(auto)
  expect(await linesText(ui)).toContain(headerLines('tokens', badges, auto)[1])

  // Right six cells: the name column is 30 wide, on every block.
  await drag(ui, head!.key, auto, auto + 6)
  expect(await linesText(ui)).toContain(headerLines('tokens', badges, 30)[1])
  expect((await tableBlocks(ui)).every(block => block.props.divider === 30)).toBe(true)

  // Far right, then far left: held to 60, then to 8.
  await drag(ui, head!.key, 30, 500)
  expect((await tableBlocks(ui))[0]!.props.divider).toBe(60)
  await drag(ui, head!.key, 60, -500)
  expect((await tableBlocks(ui))[0]!.props.divider).toBe(8)

  // A click on the divider (no move) returns it to the pane's fit.
  await clickAt(ui, head!.key, 8)
  expect((await tableBlocks(ui))[0]!.props.divider).toBe(auto)
  await ui.unmount()
})

test('T8b: off the divider a click still opens a group and a drag pans the whole table', async ($, on) => {
  const ui = await openTerminal($, on, 35)
  await pressRow(ui, 'skill') // a click at x 0: the group opens
  await pressRow(ui, 'memory') // and its file row, a line in the same block (T9)
  expect(await tableBlocks(ui)).toHaveLength(1)
  expect(await drawnText(ui)).toContain('namesmith')
  for (const block of await linesKeys(ui)) await ui.resize({ columns: 35, rows: 40, in: block })

  const [head] = await tableBlocks(ui)
  await drag(ui, head!.key, 10, 8) // left two cells, off the divider (20): every block pans two
  for (const block of await tableBlocks(ui)) expect(block.props.column).toBe(2)
  // The title line, its divider cell (20, the static column's first) marked │.
  const title = headerLines('tokens', columnBadges('exact'), fitLabelWidth(35))[0]!
  const marked = `${title.slice(0, 20)}│${title.slice(21)}`
  expect(await linesText(ui)).toContain(marked.slice(2, 2 + 35))
  await ui.unmount()
})

test('T8b: at 35 columns every table line, both heading lines too, can be panned into view', async ($, on) => {
  const ui = await openTerminal($, on, 35)
  for (const group of ['skill', 'agent', 'memory']) await pressRow(ui, group) // memory: its file row pans too since T9
  for (const block of await linesKeys(ui)) await ui.resize({ columns: 35, rows: 40, in: block })
  const [head] = await tableBlocks(ui)
  await drag(ui, head!.key, 10, -500) // as far as the table goes (x 10: off the divider)

  const blocks = await tableBlocks(ui)
  const shown = await linesText(ui)
  const texts = blocks.flatMap(block => block.props.rows.map(row => row.text))
  const headings = headerLines('tokens', columnBadges('exact'), fitLabelWidth(35))
  expect(texts).toContain(headings[1])
  expect(texts.some(text => text.startsWith(headings[0]!.slice(0, 20)))).toBe(true)
  expect(texts.some(text => text.startsWith('sum '))).toBe(true)
  expect(texts.some(text => text.includes('agent-9'))).toBe(true)
  expect(texts.some(text => text.includes('My Rules'))).toBe(true) // the file row (its name fitted to the column)
  for (const block of blocks) {
    expect(block.props.column).toBe(block.props.maxColumn)
    for (const text of block.props.rows.map(row => row.text)) {
      expect(text.length).toBeLessThanOrEqual(block.props.column + 35) // its end is in view
      expect(shown).toContain(text.slice(block.props.column, block.props.column + 35))
    }
  }
  await ui.unmount()
})

for (const surface of ['mobile', 'vscode'] as const) {
  test(`T8b: on ${surface} the table stays Buttons and Text at the pane's fit, whatever width was dragged`, async ($, on) => {
    // A width dragged on the terminal first: the fallback can't reset it, so it keeps auto.
    const terminal = await openTerminal($, on, 50)
    const [head] = await tableBlocks(terminal)
    await drag(terminal, head!.key, fitLabelWidth(50), 40)
    await terminal.unmount()

    const ui = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: { ...PANE_PROPS, bodyColumns: 50 } })
    expect(await ui.findAll({ type: 'Client' })).toHaveLength(0)
    const skills = (await ui.findAll({ type: 'Button' })).find(button => button.key === 'skill')
    expect(skills?.text?.startsWith(`▸ ${'Skills'.padEnd(fitLabelWidth(50) - 2)} `)).toBe(true)
    await ui.press({ key: 'skill' }) // today's keys still open and close
    expect(await drawnText(ui)).toContain('namesmith')
    await ui.press({ key: 'agent' })
    expect(await drawnText(ui)).toContain('agent-9')
    await ui.press({ key: 'agent#close' })
    expect(await drawnText(ui)).not.toContain('agent-9')
    await ui.unmount()

    // Narrower than the sum line: it still wraps whole, as before T8b, not cut to the pane.
    const narrow = await $.ui.mount({ plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE, props: { ...PANE_PROPS, bodyColumns: 20 } })
    expect((await narrow.findAll({ type: 'Text' })).map(one => one.text)).toContain('sum 53.0k of 53.0k used')
    await narrow.unmount()
  })
}
