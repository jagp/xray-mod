import { expect, test } from 'claude-code/testing'

import { columnBadges } from './display'
import { PANE } from './register'
import { headerLines } from './table-view'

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

const PANE_PROPS = {
  title: 'Context',
  isFocused: true,
  bodyColumns: 100,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 40 },
  view: {},
} as const

// Every Text and Button label drawn in the pane, one string.
const drawnText = async (ui: { findAll: (query: { type: string }) => Promise<{ text?: string }[]> }) => {
  const texts = await ui.findAll({ type: 'Text' })
  const buttons = await ui.findAll({ type: 'Button' })

  return [...texts, ...buttons].map(one => one.text ?? '').join('\n')
}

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
    await ui.press({ key: 'skill' })
    const after = await drawnText(ui)
    expect(after).toContain('▾ Skills')
    expect(after.indexOf('namesmith')).toBeLessThan(after.indexOf('plugin-authoring'))

    // A second press closes it again.
    await ui.press({ key: 'skill' })
    expect(await drawnText(ui)).not.toContain('namesmith')

    // A memory file's name is a link that opens the file (the default
    // jumpTarget, claudectl: Explorer with the file selected, the owner's
    // Checkpoint B call), on the terminal only: remote surfaces open
    // https: links alone.
    await ui.press({ key: 'memory' })
    const links = await ui.findAll({ type: 'Link' })
    if (surface === 'terminal') {
      expect(links.map(link => link.props.href)).toEqual(['claudectl://open/C:/Users/me/My%20Rules/CLAUDE.md'])
      expect(links[0]?.props.label).toBe('…/My Rules/CLAUDE.md')
    } else {
      expect(links).toEqual([])
      expect(await drawnText(ui)).toContain('…/My Rules/CLAUDE.md')
    }

    // A long list (10 agents) ends with a closing row; pressing it closes the group.
    await ui.press({ key: 'agent' })
    expect(await drawnText(ui)).toContain('agent-9')
    await ui.press({ key: 'agent#close' })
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
  await ui.press({ key: 'memory' })
  expect((await ui.findAll({ type: 'Link' })).map(link => link.props.href)).toEqual(['file:///C:/Users/me/My%20Rules/CLAUDE.md'])
  await ui.unmount()
})
