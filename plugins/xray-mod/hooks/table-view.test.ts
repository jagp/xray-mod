import { expect, test } from 'claude-code/testing'

import type { Node, Table } from './contributions'
import { CLOSE_ROW_AFTER, deferredLine, fitLabelWidth, formatRow, headerLine, isStaticEstimate, labelWidthFor, sumLine, visibleRows } from './table-view'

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
  expect(rows[2]).toMatchObject({ kind: 'item', groupKey: 'skill', hasChildren: false })
})

test('a long open list ends with a closing row that flips its group', () => {
  const many = Array.from({ length: CLOSE_ROW_AFTER + 1 }, (_, index) => leaf(`skill/${index}`, `s${index}`, 10))
  const long: Table = { ...TABLE, nodes: [{ ...TABLE.nodes[1]!, children: many }] }
  const rows = visibleRows(long, () => true)
  expect(rows.at(-1)).toMatchObject({ kind: 'close', key: 'skill#close', groupKey: 'skill' })
  expect(formatRow(rows.at(-1)!, fmt)).toBe('▴ Skills')

  // At the threshold or under it: no closing row.
  const short: Table = { ...long, nodes: [{ ...long.nodes[0]!, children: many.slice(1) }] }
  expect(visibleRows(short, () => true).some(row => row.kind === 'close')).toBe(false)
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
  expect(rows.at(-1)?.source).toBe('C:/Users/me/.claude/rules/prose.md') // the link target keeps it whole
})

test('the name column fits the pane, within bounds', () => {
  expect(fitLabelWidth(80)).toBe(54) // 80 − two 9-wide number columns − an 8-wide tail
  expect(fitLabelWidth(30)).toBe(20)
  expect(fitLabelWidth(400)).toBe(60)
  const [, skills] = visibleRows(TABLE, () => false)
  expect(formatRow(skills!, fmt, 40)).toBe(`▸ ${'Skills'.padEnd(38)}${'200'.padStart(9)}${'3000'.padStart(9)} ×2 ~`)
})

test('a stored name width is clamped to 8..60; none (null) fits the pane', () => {
  expect(labelWidthFor(null, 80)).toBe(fitLabelWidth(80)) // auto
  expect(labelWidthFor(24, 80)).toBe(24) // a width dragged to stays, whatever the pane
  expect(labelWidthFor(3, 80)).toBe(8) // too narrow to name anything
  expect(labelWidthFor(90, 80)).toBe(60) // past what strands the numbers
})

test('a line lines its numbers up and marks calls and inferred links', () => {
  const [, skills, item] = visibleRows(TABLE, key => key === 'skill')
  expect(formatRow(skills!, fmt)).toBe(`▾ ${'Skills · largest first'.padEnd(28)}${'200'.padStart(9)}${'3000'.padStart(9)} ×2 ~`)
  expect(formatRow(item!, fmt)).toBe(`  · ${'a'.padEnd(26)}${'100'.padStart(9)}${'2000'.padStart(9)} ×1`)
  const [system] = visibleRows(TABLE, () => false)
  expect(formatRow(system!, fmt)).toBe(`  ${'System prompt & tools'.padEnd(28)}${'5000'.padStart(9)}${'—'.padStart(9)}`)
})

test('an open group with more than one item says its items run largest first, only where the whole note fits (T33)', () => {
  const rows = visibleRows(TABLE, key => key === 'skill')
  const skills = rows.find(row => row.key === 'skill')!
  expect(skills.label).toBe('Skills') // the name itself, for reads and the hover reveal
  expect(formatRow(skills, fmt, 30).startsWith('▾ Skills · largest first ')).toBe(true)
  expect(formatRow(skills, fmt, 24).startsWith('▾ Skills · largest first')).toBe(true) // just fits: 2 + 22
  expect(formatRow(skills, fmt, 23).startsWith(`▾ ${'Skills'.padEnd(21)}`)).toBe(true) // one short: the bare name, no cut note
  expect(visibleRows(TABLE, () => false).find(row => row.key === 'skill')!.isBySize).toBeUndefined() // closed: no note
  const one = { ...TABLE, nodes: TABLE.nodes.map(node => node.key === 'skill' ? { ...node, children: node.children.slice(0, 1) } : node) }
  expect(visibleRows(one, key => key === 'skill').find(row => row.key === 'skill')!.isBySize).toBeUndefined() // one item: no order to say
})

test('one header line names the columns; the sum line checks the total and says active is an estimate (T19)', () => {
  expect(headerLine('tokens')).toBe(`${'tokens'.padEnd(30)}   static   active`)
  expect(sumLine(TABLE, fmt)).toBe('sum 8300 of 10000 used · active ≈ chars÷4')
  expect(sumLine({ ...TABLE, scale: 0.8 }, fmt)).toBe('sum 8300 of 10000 used · active ≈ chars÷4, scaled ×0.80 to fit Messages')
  expect(sumLine(TABLE, fmt, true)).toBe('sum 8300 of 10000 used · active ≈ chars÷4 · static ≈ est. until the turn\'s full count')
})

// A deferred row sits on the table's grid: its tokens under the static
// column, wherever a group row's static number would be.
test('a deferred row lines its tokens up with the static column', () => {
  const groupRow = formatRow(visibleRows(TABLE, () => false)[0]!, fmt)
  const line = deferredLine('Deferred MCP tools', 9800, fmt)
  expect(line).toBe(`□ ${'Deferred MCP tools'.padEnd(28)}${'9800'.padStart(9)} (outside window)`)
  expect(line.indexOf('9800') + 4).toBe(groupRow.indexOf('5000') + 4) // both end where the static column ends
  expect(deferredLine('x'.repeat(40), 1, fmt, 20).indexOf(' (outside')).toBe(20 + 9) // a long name is cut to the column
})

test('an item a press opens is marked ▸ / ▾; one nothing opens keeps its "·" (T25)', () => {
  const rows = visibleRows(TABLE, () => true)
  const item = rows.find(row => row.kind === 'item')!
  expect(formatRow(item, fmt).startsWith('  · ')).toBe(true)
  expect(formatRow({ ...item, opens: true }, fmt).startsWith('  ▸ ')).toBe(true)
  expect(formatRow({ ...item, opens: true, isOpen: true }, fmt).startsWith('  ▾ ')).toBe(true)
  // The marker keeps the item's width: the numbers stay in their columns.
  expect(formatRow({ ...item, opens: true }, fmt).length).toBe(formatRow(item, fmt).length)
})

test("a snapshot's static rows are estimates only when a summary count's own (T19)", () => {
  expect(isStaticEstimate({ detail: 'full', itemsDetail: 'full' })).toBe(false)
  expect(isStaticEstimate({ detail: 'full' })).toBe(false) //                 stored before itemsDetail existed
  expect(isStaticEstimate({ detail: 'summary', itemsDetail: 'full' })).toBe(false) // a summary that kept a full count's
  expect(isStaticEstimate({ detail: 'summary' })).toBe(true)
})
