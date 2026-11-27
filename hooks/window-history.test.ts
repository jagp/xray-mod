import { expect, test } from 'claude-code/testing'

import type { WindowSnapshot } from '../types'
import { buildTable } from './contributions'
import type { BreakdownInput } from './contributions'
import { TURN_CAP } from './ledger'
import { visibleRows } from './table-view'
import { captureWindow, recordWindow, scrubbed, scrubLabel, stepScrub, WINDOW_ITEM_CAP, windowTable } from './window-history'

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

const META = { at: 0, detail: 'full', model: 'm', total: 18_000, max: 200_000, percent: 9, isFinal: false } as const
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

test('a final snapshot is kept; an unfinished one is replaced', () => {
  const ids = ['t1']
  const mid = recordWindow([], snap('t1', { total: 1 }), ids)
  const end = recordWindow(mid, snap('t1', { total: 2, isFinal: true }), ids)
  expect(end.map(one => one.total)).toEqual([2])
  // A later count (compaction, pane open) leaves the final one alone.
  const later = recordWindow(end, snap('t1', { total: 3 }), ids)
  expect(later.map(one => one.total)).toEqual([2])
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

test('the scrub label names the turn, its change, its prompt, cut to width', () => {
  const list = [snap('a', { total: 10_000 }), snap('b', { total: 25_000 })]
  const turns = [{ turnId: 'b', startedAt: 0, prompt: 'now fix the bug', steps: [] }]
  const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
  const label = scrubLabel(list, turns, list[1]!, fmt)
  expect(label).toMatch(/^turn 2 of 2 · \d\d:\d\d · \+15\.0k · now fix the bug$/)
  expect(scrubLabel(list, [], list[0]!, fmt)).toMatch(/^turn 1 of 2 · \d\d:\d\d · \(continuation\)$/)
  expect(scrubLabel(list, turns, list[1]!, fmt, 20)).toHaveLength(20)
})
