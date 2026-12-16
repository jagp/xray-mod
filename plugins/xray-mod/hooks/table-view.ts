// table-view.ts: the two-column table (contributions.ts#buildTable) as the
// rows a reader sees, and each row as one fixed-width line of text.
//
// Both the pane (register.tsx, the 'Pane' ui.render hook) and the
// /xray-mod-attribution command draw from here, so the two never disagree.
//
// Pure: no engine calls, unit-tested in table-view.test.ts.

import type { Node, Table } from './contributions'
import { pathTail } from './display'
import { largestFirst } from './viewport-layout'

// One line of the table as drawn:
//   - group: a top-level row; opens and closes when it has items
//   - item:  one of an open group's items (a skill, a server, a file, a tool)
//   - close: a second toggle at the foot of a long open list, so closing it
//            doesn't mean scrolling back up to its group row
export type ViewRow = {
  kind: 'group' | 'item' | 'close'
  key: string //          unique per row; also its press id and fallback Button key
  groupKey: string //     the group this row belongs to: what a toggle flips
  label: string //        memory files already cut to their path's tail
  source?: string //      a file the row came from, for a link (memory files)
  static: number
  active: number
  calls: number
  isInferred: boolean
  hasChildren: boolean // only a group with items can open
  isOpen: boolean
  // An item a press opens a viewport under (the pane decides: register.tsx#rowItems,
  // T25); its marker then says so. Absent: an item nothing opens.
  opens?: true
  // An open group whose items (two or more) run largest first (T33): its
  // name says so where the name column has room for the whole note.
  isBySize?: true
}

// The default name-column width (the command's), and the number columns'.
export const LABEL_WIDTH = 30
const CELL_WIDTH = 9
// What a row needs past its two number columns: " ×999 ~".
const TAIL_WIDTH = 8
// An open group gets a closing row at its foot once it lists more items than this.
export const CLOSE_ROW_AFTER = 8

// Fit the name column to the space the pane has: whatever is left after the
// two number columns and the calls tail, kept between 20 and 60 so a narrow
// pane still shows a name and a wide one doesn't strand the numbers.
export const fitLabelWidth = (columns: number): number =>
  Math.min(60, Math.max(20, columns - 2 * CELL_WIDTH - TAIL_WIDTH))

// The name column a person dragged to (T8b), as drawn:
//   1. none stored (null): auto, fitted to the pane (fitLabelWidth)
//   2. a stored width: kept whatever the pane's width, but held to 8..60
//      (clampLabelWidth), so a name still shows and the numbers aren't
//      stranded. Clamped here, when drawn, so a value stored before a
//      bound changed still draws.
export const labelWidthFor = (stored: number | null, columns: number): number =>
  stored === null ? fitLabelWidth(columns) : clampLabelWidth(stored) //  1, 2

// A name width held to 8..60; also what a divider drag posts (lines-model.ts#pointerStep).
export const clampLabelWidth = (width: number): number => Math.min(60, Math.max(8, width))

// Flatten the table into the rows to draw:
//   1. every group, in the table's own order
//   2. under an open group, its items (largest first, as buildTable sorted them),
//      cut to `childLimit` (the command shows a top 3; the pane shows all);
//      an open group with more than one item is marked `isBySize`, so its
//      name says that order (T33, owner 2026-12-15: items "which have a
//      parent or ancestor"; formatParts adds the note where it fits)
//   3. memory-file items show the tail of their path and keep the full path
//      as their source (not a snapshot's folded "… N more" row)
//   4. a long open list (over CLOSE_ROW_AFTER items) ends with a closing row
export const visibleRows = (
  table: Table,
  isOpen: (key: string) => boolean,
  childLimit = Infinity,
): ViewRow[] =>
  table.nodes.flatMap(group => {
    const open = group.children.length > 0 && isOpen(group.key)
    const head = {
      ...toRow(group, 'group', group.key, group.label, open), //                    1
      ...(open && group.children.length > 1 ? { isBySize: true as const } : {}), // 2
    }
    if (!open) return [head]

    const isMemory = group.key === 'memory'
    const items = group.children.slice(0, childLimit).map(child => {
      const isFile = isMemory && !child.isRest // a snapshot's "… N more" row is no file
      return {
        ...toRow(child, 'item', group.key, isFile ? pathTail(child.label) : child.label, false), // 2
        ...(isFile ? { source: child.label } : {}), //                              3
      }
    })
    const foot: ViewRow[] =
      items.length > CLOSE_ROW_AFTER //                                              4
        ? [{ ...head, kind: 'close', key: `${group.key}#close`, isBySize: undefined, static: 0, active: 0, calls: 0, isInferred: false }]
        : []

    return [head, ...items, ...foot]
  })

const toRow = (node: Node, kind: ViewRow['kind'], groupKey: string, label: string, isOpen: boolean): ViewRow => ({
  kind,
  key: node.key,
  groupKey,
  label,
  static: node.static,
  active: node.active,
  calls: node.calls,
  isInferred: node.isInferred,
  hasChildren: kind === 'group' && node.children.length > 0,
  isOpen,
})

// A token cell: the count right-aligned, or a dash for none.
const cell = (tokens: number, fmt: (n: number) => string) => (tokens ? fmt(tokens) : '—').padStart(CELL_WIDTH)

// A name cut or padded to what the name column leaves after its marker, so
// the numbers after it line up whatever the name's length.
const nameCell = (name: string, marker: string, labelWidth: number) =>
  name.slice(0, labelWidth - marker.length).padEnd(labelWidth - marker.length)

// One row in three parts, so the pane can make the label alone a link:
//   - marker: ▸ closed / ▾ open group; two spaces for a group with no items;
//     "  · " for an item, so it doesn't read as something that opens;
//     "  ▸ " / "  ▾ " for an item that does (`opens`: T25, owner 2026-12-15:
//     openable and plain items "render exactly the same"); ▴ for the closing row
//   - label: cut or padded to the name column's width, so numbers line up;
//     a group marked `isBySize` reads "Skills · largest first" when the
//     whole note fits, else its bare name (a note cut mid-word reads worse
//     than none: T33 review)
//   - numbers: static, active, then ×N (calls that fed active) and ~ (some
//     linked by arrival order); none on a closing row
export const formatParts = (
  row: ViewRow,
  fmt: (n: number) => string,
  labelWidth = LABEL_WIDTH,
): { marker: string; label: string; numbers: string } => {
  const marker =
    row.kind === 'item' ? (row.opens ? (row.isOpen ? '  ▾ ' : '  ▸ ') : '  · ')
    : row.kind === 'close' ? '▴ '
    : row.hasChildren ? (row.isOpen ? '▾ ' : '▸ ')
    : '  '
  const noted = row.isBySize ? largestFirst(row.label) : row.label
  const label = nameCell(noted.length <= labelWidth - marker.length ? noted : row.label, marker, labelWidth)
  const numbers =
    row.kind === 'close' ? ''
    : `${cell(row.static, fmt)}${cell(row.active, fmt)}` +
      `${row.calls ? ` ×${row.calls}` : ''}${row.isInferred ? ' ~' : ''}`

  return { marker, label, numbers }
}

// A row's whole name when its name column cuts it (T17: the pane reveals it
// on hover), else undefined.
export const cutName = (row: ViewRow, labelWidth = LABEL_WIDTH): string | undefined => {
  const { marker } = formatParts(row, () => '', labelWidth)

  return row.label.length > labelWidth - marker.length ? row.label : undefined
}

// One row as a line:  "▸ Skills                       12.3k     4.1k ×7 ~"
export const formatRow = (row: ViewRow, fmt: (n: number) => string, labelWidth = LABEL_WIDTH): string => {
  const { marker, label, numbers } = formatParts(row, fmt, labelWidth)

  return `${marker}${label}${numbers}`.trimEnd()
}

// A deferred row (counted, but outside the window: a deferred tool's schema)
// on the table's own grid: "□ " and its name in the name column, its tokens
// in the static column, then "(outside window)" where the active column and
// calls tail would be. The pane pans it with the table, or, where nothing
// pans (mobile, vscode), cuts it to its width (ledger.ts#fitLine).
export const deferredLine = (name: string, tokens: number, fmt: (n: number) => string, labelWidth = LABEL_WIDTH): string =>
  `□ ${nameCell(name, '□ ', labelWidth)}${cell(tokens, fmt)} (outside window)`

// The heading line: the column names. (A second line of count badges,
// "exact"/"≈ est." over static and "≈ char÷4" over active, went with the
// count modes: T19, owner 2026-12-15, "no reason to have estimated at all
// anymore". That active is an estimate is the sum line's to say.)
export const headerLine = (title: string, labelWidth = LABEL_WIDTH): string =>
  `${title.padEnd(labelWidth)}${'static'.padStart(CELL_WIDTH)}${'active'.padStart(CELL_WIDTH)}`

// Are a snapshot's static rows a summary count's own estimates (sumLine's
// `isStaticEstimate`)? Not a full count's, nor a summary that kept one's
// (itemsDetail); a full snapshot stored before itemsDetail existed counts
// as full by its detail.
export const isStaticEstimate = (snapshot: { detail: 'summary' | 'full'; itemsDetail?: 'full' }): boolean =>
  snapshot.detail !== 'full' && snapshot.itemsDetail !== 'full'

// The closing check: the columns' sum against the window's used tokens;
// that active is an estimate (characters ÷ 4: no per-item count exists for
// a tool's output or a skill's body), and the factor it was shrunk by when
// it overshot Messages. `isStaticEstimate`: the static rows are a summary
// count's own estimates (before any full count, or mid-turn once a static
// row moved: register.tsx#measure keeps a full count's otherwise), which
// the line then says too, until the turn's full count.
export const sumLine = (table: Table, fmt: (n: number) => string, isStaticEstimate = false): string => {
  const sum = table.nodes.reduce((total, group) => total + group.static + group.active, 0)

  return (
    `sum ${fmt(sum)} of ${fmt(table.total)} used · active ≈ chars÷4` +
    `${table.scale < 1 ? `, scaled ×${table.scale.toFixed(2)} to fit Messages` : ''}` +
    `${isStaticEstimate ? " · static ≈ est. until the turn's full count" : ''}`
  )
}
