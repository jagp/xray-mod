import { expect, test } from 'claude-code/testing'

import type { Node, Table } from './contributions'
import { formatRow, headerLines, sumLine, visibleRows } from './table-view'

// A hand-built table: Skills with two items, Memory with one long path, and
// a System row that has no items (so it can never open).
const leaf = (key: string, label: string, active: number, calls = 0): Node => ({
  key,
  label,
  static: 100,
  active,
  calls,
  isInferred: false,
  children: [],
})

const TABLE: Table = {
  total: 10_000,
  scale: 1,
  nodes: [
    { ...leaf('system', 'System prompt & tools', 0), static: 5_000 },
    {
      ...leaf('skill', 'Skills', 3_000, 2),
      static: 200,
      isInferred: true,
      children: [leaf('skill/a', 'a', 2_000, 1), leaf('skill/b', 'b', 1_000, 1)],
    },
    {
      ...leaf('memory', 'Memory files', 0),
      children: [leaf('memory/C:/Users/me/.claude/rules/prose.md', 'C:/Users/me/.claude/rules/prose.md', 0)],
    },
  ],
}

const fmt = (n: number) => String(n)
const keys = (rows: { key: string }[]) => rows.map(row => row.key)

test('closed groups show only themselves', () => {
  expect(keys(visibleRows(TABLE, () => false))).toEqual(['system', 'skill', 'memory'])
})

test('an open group shows its items right under it, in order', () => {
  const rows = visibleRows(TABLE, key => key === 'skill')
  expect(keys(rows)).toEqual(['system', 'skill', 'skill/a', 'skill/b', 'memory'])
  expect(rows[1]).toMatchObject({ isOpen: true, hasChildren: true })
  expect(rows[2]).toMatchObject({ depth: 1, hasChildren: false })
})

test('a group with no items never opens', () => {
  const rows = visibleRows(TABLE, () => true)
  expect(rows[0]).toMatchObject({ key: 'system', isOpen: false, hasChildren: false })
})

test('the child limit cuts each open group to its largest items', () => {
  expect(keys(visibleRows(TABLE, () => true, 1))).toEqual(['system', 'skill', 'skill/a', 'memory', 'memory/C:/Users/me/.claude/rules/prose.md'])
})

test('a memory item shows the tail of its path', () => {
  const rows = visibleRows(TABLE, key => key === 'memory')
  expect(rows.at(-1)?.label).toBe('…/rules/prose.md')
})

test('a line lines its numbers up and marks calls and inferred links', () => {
  const [, skills, item] = visibleRows(TABLE, key => key === 'skill')
  expect(formatRow(skills!, fmt)).toBe(`▾ ${'Skills'.padEnd(28)}${'200'.padStart(9)}${'3000'.padStart(9)} ×2 ~`)
  expect(formatRow(item!, fmt)).toBe(`    ${'a'.padEnd(26)}${'100'.padStart(9)}${'2000'.padStart(9)} ×1`)
  const [system] = visibleRows(TABLE, () => false)
  expect(formatRow(system!, fmt)).toBe(`  ${'System prompt & tools'.padEnd(28)}${'5000'.padStart(9)}${'—'.padStart(9)}`)
})

test('the header carries each column badge and the sum line checks the total', () => {
  expect(headerLines('tokens', { static: 'exact', active: '≈ est.' })).toEqual([
    `${'tokens'.padEnd(30)}   static   active`,
    `${''.padEnd(30)}    exact   ≈ est.`,
  ])
  expect(sumLine(TABLE, fmt)).toBe('sum 8300 of 10000 used')
  expect(sumLine({ ...TABLE, scale: 0.8 }, fmt)).toContain('active scaled ×0.80')
})
