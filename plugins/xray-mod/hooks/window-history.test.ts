import { expect, test } from 'claude-code/testing'

import type { WindowSnapshot } from '../types'
import { buildTable } from './contributions'
import type { BreakdownInput } from './contributions'
import { TURN_CAP } from './ledger'
import { visibleRows } from './table-view'
import { captureWindow, recordWindow, scrubbed, scrubLabel, sealWindows, stepScrub, WINDOW_ITEM_CAP, windowTable } from './window-history'

// A window with more skills than the snapshot keeps, one memory file, and a
// tally that puts some active tokens on one of those skills.
const SKILLS = WINDOW_ITEM_CAP + 5
const BREAKDOWN: BreakdownInput = {
  categories: [
    { name: 'System prompt', kind: 'used', tokens: 10_000 },
    { name: 'Messages', kind: 'used', tokens: 8_000 },
  ],
  skills: { skillFrontmatter: Array.from({ length: SKILLS }, (_, index) => ({ name: `skill-${index}`, tokens: 100 + index })) },
  mcpTools: [],
  memoryFiles: [{ path: 'C:\\me\\CLAUDE.md', tokens: 400 }],
  agents: [],
}
const TALLY = { 'skill:skill-3': { source: 'skill', item: 'skill-3', chars: 4_000, calls: 2, isInferred: true } } as const

const META = { at: 0, detail: 'full', model: 'm', total: 18_000, max: 200_000, percent: 9, isSealed: false } as const
const snap = (turnId: string, overrides: Partial<WindowSnapshot> = {}): WindowSnapshot => ({
  ...captureWindow(buildTable(BREAKDOWN, TALLY), { ...META, turnId }),
  ...overrides,
})

test('a snapshot round-trips: every open row draws as it does live', () => {
  const live = buildTable(BREAKDOWN, TALLY)
  const past = windowTable(captureWindow(live, { ...META, turnId: 't1' }))
  const allOpen = () => true
  const liveRows = visibleRows(live, allOpen)
  const pastRows = visibleRows(past, allOpen)

  // Groups, their sums, and the kept items (same keys, so `expanded` carries over).
  expect(pastRows.filter(row => row.kind === 'group')).toEqual(liveRows.filter(row => row.kind === 'group'))
  expect(pastRows.slice(0, WINDOW_ITEM_CAP + 1)).toEqual(liveRows.slice(0, WINDOW_ITEM_CAP + 1))
  // The memory file keeps its full path as the link source.
  expect(pastRows.find(row => row.source)?.source).toBe('C:\\me\\CLAUDE.md')
  expect(past.total).toBe(live.total)
})

test('items past the cap fold into one row, and the group sums still hold', () => {
  const skills = windowTable(snap('t1')).nodes.find(node => node.key === 'skill')
  expect(skills?.children).toHaveLength(WINDOW_ITEM_CAP + 1)
  const rest = skills?.children.at(-1)
  expect(rest).toMatchObject({ label: '… 5 more', isRest: true })
  const childSum = (skills?.children ?? []).reduce((sum, child) => sum + child.static, 0)
  expect(childSum).toBe(skills?.static)
  // The active tokens on skill-3 survive (it sorts into the kept items).
  expect(skills?.children.find(child => child.label === 'skill-3')).toMatchObject({ active: 1_000, calls: 2, isInferred: true })
})

test('a folded row is never drawn as a file link', () => {
  const files = Array.from({ length: WINDOW_ITEM_CAP + 2 }, (_, index) => ({ path: `C:\\m\\${index}.md`, tokens: 10 }))
  const table = buildTable({ ...BREAKDOWN, memoryFiles: files }, {})
  const rows = visibleRows(windowTable(captureWindow(table, { ...META, turnId: 't1' })), key => key === 'memory')
  const rest = rows.find(row => row.label === '… 2 more')
  expect(rest).toBeDefined()
  expect(rest?.source).toBeUndefined()
})

test("a later count replaces a turn's window, unless a compaction sealed it", () => {
  const ids = ['t1', 't2']
  const first = recordWindow([], snap('t1', { total: 1 }), ids)
  const again = recordWindow(first, snap('t1', { total: 2 }), ids)
  expect(again.map(one => one.total)).toEqual([2])
  // A compaction seals completed turns: a count after it leaves t1 alone,
  // while a turn not sealed (t2, still running) still takes its own.
  const sealed = sealWindows(recordWindow(again, snap('t2', { total: 5 }), ids), ['t1'])
  const after = recordWindow(recordWindow(sealed, snap('t1', { total: 3 }), ids), snap('t2', { total: 6 }), ids)
  expect(after.map(one => [one.turnId, one.total, one.isSealed])).toEqual([['t1', 2, true], ['t2', 6, false]])
  // Sealing again changes nothing: the same list comes back.
  expect(sealWindows(sealed, ['t1'])).toBe(sealed)
})

test('snapshots follow the ledger: dropped turns go, at most TURN_CAP stay', () => {
  const ids = Array.from({ length: TURN_CAP + 3 }, (_, index) => `t${index}`)
  let list: WindowSnapshot[] = []
  for (const id of ids) list = recordWindow(list, snap(id), ids)
  expect(list).toHaveLength(TURN_CAP)
  expect(list[0]?.turnId).toBe('t3')
  // The ledger dropped t3 and t4: so do the snapshots, at the next write.
  list = recordWindow(list, snap('t22', { total: 5 }), ids.slice(5))
  expect(list.map(one => one.turnId)).not.toContain('t3')
  expect(list.map(one => one.turnId)).not.toContain('t4')
})

test('scrubbing walks older to the oldest, newer back to live', () => {
  const list = ['a', 'b', 'c'].map(id => snap(id))
  expect(stepScrub(list, null, 'older')).toBe('c')
  expect(stepScrub(list, 'c', 'older')).toBe('b')
  expect(stepScrub(list, 'a', 'older')).toBe('a') // stops at the oldest
  expect(stepScrub(list, 'b', 'newer')).toBe('c')
  expect(stepScrub(list, 'c', 'newer')).toBeNull() // past the newest: live
  expect(stepScrub(list, null, 'newer')).toBeNull()
  expect(stepScrub([], null, 'older')).toBeNull()
  // A turn that was capped out reads as live.
  expect(scrubbed(list, 'gone')).toBeUndefined()
  expect(stepScrub(list, 'gone', 'newer')).toBeNull()
})

test('the scrub label leads with "past", then the clock, change and prompt', () => {
  const list = [snap('a', { total: 10_000 }), snap('c', { total: 25_000 }), snap('d', { total: 30_000 })]
  const turns = [
    { turnId: 'a', startedAt: 0, prompt: 'read the plan', steps: [], durationMs: 1 },
    { turnId: 'b', startedAt: 0, prompt: 'no window', steps: [], durationMs: 1 },
    { turnId: 'c', startedAt: 0, prompt: 'now fix the bug', steps: [], durationMs: 1 },
    { turnId: 'd', startedAt: 0, prompt: '', steps: [] }, // still running
  ]
  const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
  // The first turn has nothing before it: no change.
  expect(scrubLabel(list, turns, list[0]!, fmt)).toMatch(/^past · \d\d:\d\d · read the plan$/)
  // c's ledger neighbour (b) has no window: no change, though a's does.
  expect(scrubLabel(list, turns, list[1]!, fmt)).toMatch(/^past · \d\d:\d\d · now fix the bug$/)
  // d follows c directly, and is still running.
  expect(scrubLabel(list, turns, list[2]!, fmt)).toMatch(/^past · running · \d\d:\d\d · \+5\.0k · \(continuation\)$/)
  // Cut to width, the marker stays.
  const narrow = scrubLabel(list, turns, list[1]!, fmt, 12)
  expect(narrow).toHaveLength(12)
  expect(narrow.startsWith('past · ')).toBe(true)
})

test('the folded row keeps the inferred mark of what it folded', () => {
  const tally = { 'skill:skill-0': { source: 'skill', item: 'skill-0', chars: 4, calls: 1, isInferred: true } } as const
  // skill-0 is the smallest skill: it lands past the cap, in the folded row.
  const rest = windowTable(captureWindow(buildTable(BREAKDOWN, tally), { ...META, turnId: 't1' }))
    .nodes.find(node => node.key === 'skill')?.children.at(-1)
  expect(rest).toMatchObject({ isRest: true, isInferred: true })
})

test('twenty turns of a crowded window stay under 300 KB of state', () => {
  // Every group full: 200 skills, 40 servers, 40 memory files with long
  // paths, 60 agents, and active tallies for 200 built-in tools.
  const long = (prefix: string, index: number) => `${prefix}-${index}-${'x'.repeat(40)}`
  const crowded: BreakdownInput = {
    categories: [
      { name: 'System prompt', kind: 'used', tokens: 100_000 },
      { name: 'Messages', kind: 'used', tokens: 500_000 },
    ],
    skills: { skillFrontmatter: Array.from({ length: 200 }, (_, index) => ({ name: long('skill', index), tokens: 100 })) },
    mcpTools: Array.from({ length: 40 }, (_, index) => ({ serverName: long('server', index), tokens: 500, isLoaded: true })),
    memoryFiles: Array.from({ length: 40 }, (_, index) => ({ path: `C:/Users/me/${long('dir', index)}/CLAUDE.md`, tokens: 300 })),
    agents: Array.from({ length: 60 }, (_, index) => ({ agentType: long('agent', index), tokens: 50 })),
  }
  const tally = Object.fromEntries(
    Array.from({ length: 200 }, (_, index) => [`tool:${long('tool', index)}`, { source: 'tool', item: long('tool', index), chars: 400, calls: 1, isInferred: false }]),
  ) as Parameters<typeof buildTable>[1]
  const ids = Array.from({ length: TURN_CAP }, (_, index) => `t${index}`)
  let list: WindowSnapshot[] = []
  for (const id of ids) list = recordWindow(list, captureWindow(buildTable(crowded, tally), { ...META, turnId: id }), ids)
  // Every group really is full: the cap's items plus a folded row.
  for (const group of ['skill', 'mcp', 'memory', 'agent', 'tool']) {
    const node = list[0]?.groups.find(one => one.key === group)
    expect(node?.items).toHaveLength(WINDOW_ITEM_CAP)
    expect(node?.rest?.count).toBeGreaterThan(0)
  }
  expect(JSON.stringify(list).length).toBeLessThan(300_000)
})
