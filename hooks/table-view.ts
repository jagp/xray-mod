// table-view.ts: the two-column table (contributions.ts#buildTable) as the
// rows a reader sees, and each row as one fixed-width line of text.
//
// Both the pane (register.tsx, the 'Pane' ui.render hook) and the
// /xray-mod-attribution command draw from here, so the two never disagree.
//
// Pure: no engine calls, unit-tested in table-view.test.ts.

import type { Node, Table } from './contributions'
import { pathTail } from './display'

// One line of the table as drawn: a group (depth 0) or one of its items (depth 1).
export type ViewRow = {
  key: string //          Node.key; also the Button key and the expanded-state key
  depth: 0 | 1
  label: string //        memory files already cut to their path's tail
  static: number
  active: number
  calls: number
  isInferred: boolean
  hasChildren: boolean // only a group with items can open
  isOpen: boolean
}

const LABEL_WIDTH = 30
const CELL_WIDTH = 9

// Flatten the table into the rows to draw:
//   1. every group, in the table's own order
//   2. under an open group, its items (largest first, as buildTable sorted them),
//      cut to `childLimit` (the command shows a top 3; the pane shows all)
//   3. memory-file items show the tail of their path, the part that differs
export const visibleRows = (
  table: Table,
  isOpen: (key: string) => boolean,
  childLimit = Infinity,
): ViewRow[] =>
  table.nodes.flatMap(group => {
    const open = group.children.length > 0 && isOpen(group.key)
    const head = toRow(group, 0, group.label, open) //                         1
    if (!open) return [head]

    const items = group.children.slice(0, childLimit).map(child =>
      toRow(child, 1, group.key === 'memory' ? pathTail(child.label) : child.label, false), // 2, 3
    )

    return [head, ...items]
  })

const toRow = (node: Node, depth: 0 | 1, label: string, isOpen: boolean): ViewRow => ({
  key: node.key,
  depth,
  label,
  static: node.static,
  active: node.active,
  calls: node.calls,
  isInferred: node.isInferred,
  hasChildren: depth === 0 && node.children.length > 0,
  isOpen,
})

// A token cell: the count right-aligned, or a dash for none.
const cell = (tokens: number, fmt: (n: number) => string) => (tokens ? fmt(tokens) : '—').padStart(CELL_WIDTH)

// One row as a line:  "▸ Skills                       12.3k     4.1k ×7 ~"
//   - a group starts with ▸ (closed) / ▾ (open), or two spaces when it has no items
//   - an item is indented two more spaces under its group
//   - the label is cut or padded to one width so the number columns line up
//   - ×N: how many calls fed the active column; ~: some linked by arrival order
export const formatRow = (row: ViewRow, fmt: (n: number) => string): string => {
  const marker = row.depth === 1 ? '    ' : row.hasChildren ? (row.isOpen ? '▾ ' : '▸ ') : '  '
  const label = row.label.slice(0, LABEL_WIDTH - marker.length).padEnd(LABEL_WIDTH - marker.length)

  return (
    `${marker}${label}${cell(row.static, fmt)}${cell(row.active, fmt)}` +
    `${row.calls ? ` ×${row.calls}` : ''}${row.isInferred ? ' ~' : ''}`
  )
}

// The two heading lines: column names, then each column's badge
// (display.ts#columnBadges) so an estimate is never read as a count.
export const headerLines = (title: string, badges: { static: string; active: string }): string[] => [
  `${title.padEnd(LABEL_WIDTH)}${'static'.padStart(CELL_WIDTH)}${'active'.padStart(CELL_WIDTH)}`,
  `${''.padEnd(LABEL_WIDTH)}${badges.static.padStart(CELL_WIDTH)}${badges.active.padStart(CELL_WIDTH)}`,
]

// The closing check: the columns' sum against the window's used tokens, and
// the factor active estimates were shrunk by when they overshot Messages.
export const sumLine = (table: Table, fmt: (n: number) => string): string => {
  const sum = table.nodes.reduce((total, group) => total + group.static + group.active, 0)

  return (
    `sum ${fmt(sum)} of ${fmt(table.total)} used` +
    `${table.scale < 1 ? ` · active scaled ×${table.scale.toFixed(2)} to fit Messages` : ''}`
  )
}
