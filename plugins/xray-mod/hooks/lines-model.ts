// lines-model.ts: pure logic for a block of pannable one-row lines, the
// Turns tab's turn titles and step lines and the Window tab's table
// (lines.tsx draws them). No engine calls here, so it is unit-testable
// (lines-model.test.ts).
//
// Why a Client at all: a pane row only takes presses, and the owner wanted
// the cut lines reachable by a drag and by ←/→ (Checkpoint B, 2026-11-28),
// which reach a `Client` alone. A Client can't hold another Client (the
// open step's viewport), so the Turns tab draws one block above the
// viewport and one below; they share one pan column (the `linesPan` atom),
// so the whole table moves together.
//
// Who owns what, as with the viewport (viewport-model.ts):
//   - the HOOKS own the pan column and what a press does (register.tsx)
//   - the CLIENT draws each line from the column, and posts a pan or a
//     press back; it keeps only the drag in progress

import { clampLabelWidth } from './table-view'
import { clampColumn, dragTarget } from './viewport-model'
import type { DragStart } from './viewport-model'

// One line: its whole text, how to draw it, and, when it is pressable, the
// id the hooks act on (the same id its fallback Button has as its key).
// reveal (T17): the whole of what the line cuts (a table name cut to its
// column), shown under the pointer while the line is hovered; absent, the
// line's own text is shown when the block's width cuts it.
export type LineSpec = { text: string; press?: string; bold?: true; dim?: true; reveal?: string }

// column: the pan, shared by every block; maxColumn: how far the whole
// table pans (its longest line's overhang), which a block's own rows can't tell;
// divider: the Window table's name|static divider (T8b), as a column of
// the lines' own text (the name column's width); absent, nothing resizes.
export type LinesProps = { rows: LineSpec[]; column: number; maxColumn: number; divider?: number }

// width: the name column's new width, or null for auto (a click on the divider).
export type LinesIntent = { type: 'pan'; to: number } | { type: 'press'; press: string } | { type: 'width'; to: number | null }

// A drag in progress; `moved` once it has panned or resized, so its `up` is
// no click; `width` (the divider's column at the down) when it started on
// the divider, which makes it a resize.
export type Gesture = DragStart & { moved: boolean; width?: number }

// The furthest the lines pan at `columns` wide: the longest line's overhang.
export const maxColumnOf = (rows: readonly LineSpec[], columns: number): number =>
  Math.max(0, ...rows.map(row => row.text.length - columns))

// One line as drawn: its text from the panned column, cut to the width.
export const shownText = (row: LineSpec, column: number, columns: number): string => row.text.slice(column, column + columns)

// One pointer event against the block, as a small state machine:
//   1. down: a gesture starts here (nothing posted yet: it may be a click);
//      on the divider's cell (the text column under the pointer is x plus
//      the pan) it is a resize, and keeps the width it started from
//   2. move with a button held, a resize: the width follows the pointer
//      from the drag's start (right widens), held to 8..60
//      (table-view.ts#clampLabelWidth); post only a width that differs
//      from the one drawn, and mark the gesture moved
//   3. move with a button held, any other: pan to where the drag has got
//      to, clamped to [0, props.maxColumn], the whole table's reach; post
//      only a column that differs from the one drawn, and mark it moved
//   4. up: a gesture that never moved is a click: on the divider it puts
//      the width back to auto (null); elsewhere it posts the press of the
//      line under it (a line without one does nothing); the gesture ends
//      either way
// Returns the next gesture (null: none; undefined: unchanged) and what to post.
export const pointerStep = (
  gesture: Gesture | null | undefined,
  event: { type: string; x: number; y: number; button?: string },
  props: LinesProps,
): { gesture?: Gesture | null; post?: LinesIntent } => {
  if (event.type === 'down') { //                                                                      1
    const isOnDivider = props.divider !== undefined && event.x + props.column === props.divider

    return { gesture: { x: event.x, column: props.column, moved: false, ...(isOnDivider ? { width: props.divider } : {}) } }
  }
  if (!gesture) return {}
  const moved = gesture.moved ? undefined : { ...gesture, moved: true }
  if (event.type === 'move' && event.button !== undefined && gesture.width !== undefined) { //           2
    const to = clampLabelWidth(gesture.width + (event.x - gesture.x))

    return to === props.divider ? {} : { gesture: moved, post: { type: 'width', to } }
  }
  if (event.type === 'move' && event.button !== undefined) { //                                        3
    const to = clampColumn(dragTarget(gesture, event.x), props.maxColumn)

    return to === props.column ? {} : { gesture: moved, post: { type: 'pan', to } }
  }
  if (event.type === 'up') { //                                                                       4
    if (gesture.moved) return { gesture: null, post: undefined }
    if (gesture.width !== undefined) return { gesture: null, post: { type: 'width', to: null } }
    const press = props.rows[event.y]?.press

    return { gesture: null, post: press === undefined ? undefined : { type: 'press', press } }
  }

  return {}
}

// --- The lines' size budget (T14) ------------------------------------------
// Every pane tree the engine draws is held to 100,000 characters serialized
// (and a Client's props to as many), or the whole draw is refused and the
// pane shows nothing, its tab buttons included. A tab's lines grow with what
// is open: an open turn's steps (unbounded within a turn), an open group's
// items (with what is installed). So the lines a tab draws stop at a budget,
// and one dim line counts the rest:
//   - each line costs its text and press id, plus its row's serialized
//     shape: LINE_COST as a row inside a lines Client (terminal, desktop);
//     FALLBACK_LINE_COST where each line is a Button or Text of its own
//     (mobile, vscode), about 107 to 125 chars beyond its label and key (review 2)
//   - LINES_BUDGET leaves room under the bound for the pane's head and an
//     open viewport's slice
export const LINES_BUDGET = 60_000
export const LINE_COST = 48
export const FALLBACK_LINE_COST = 180

// The lines that fit the budget, in order, then (when some didn't) a dim line
// counting the rest. Lines past the first that doesn't fit are all left out,
// so what shows is the top of the tab, unbroken.
// `isClient`: a lines Client draws the lines (each costs LINE_COST, and its
// `reveal` rides in the props too: T17); else each line is a Button or Text
// (FALLBACK_LINE_COST), which draws no reveal.
export const withinLinesBudget = (lines: readonly LineSpec[], budget = LINES_BUDGET, isClient = true): LineSpec[] => {
  const lineCost = isClient ? LINE_COST : FALLBACK_LINE_COST
  let spent = 0
  const cost = (line: LineSpec) => line.text.length + (line.press?.length ?? 0) + (isClient ? line.reveal?.length ?? 0 : 0) + lineCost
  const fits = lines.findIndex(line => (spent += cost(line)) > budget)
  if (fits === -1) return [...lines]
  const left = lines.length - fits

  return [...lines.slice(0, fits), { text: `… ${left} more line${left === 1 ? '' : 's'} not drawn: the pane's size limit (close a group or a turn)`, dim: true }]
}

// --- Reveal on hover (T17) --------------------------------------------------
// A line cut to fit (a table name cut to its column, a turn title past the
// block's right edge) shows its whole text in a bordered box under the
// pointer while the pointer rests on it, drawn by the lines Client itself
// (lines.tsx) over the rows beside it. No hook runs: the Client keeps the
// hovered row in its own state.

// The row the pointer rests on after one pointer event:
//   - a move with no button held: the row under it
//   - leaving the block, or a button going down (a click or a drag): none
//   - anything else: unchanged
export const hoverAfter = (hover: number | undefined, event: { type: string; y: number; button?: string }): number | undefined =>
  event.type === 'move' && event.button === undefined ? event.y
  : event.type === 'leave' || event.type === 'down' ? undefined
  : hover

// What a hovered line reveals, or undefined when nothing of it is hidden:
//   1. its `reveal`, when it has one (what the line itself cut)
//   2. else its own text, when the block shows less than all of it (panned
//      past its start, or running past the right edge)
export const revealOf = (row: LineSpec | undefined, column: number, columns: number): string | undefined => {
  if (!row) return undefined
  if (row.reveal !== undefined && row.reveal.trim() !== '') return row.reveal //                    1
  const text = row.text.trimEnd()

  return column > 0 && text.length > 0 || text.length > column + columns ? text.trim() : undefined // 2
}

// Where the reveal box goes and what it holds, inside a block `rows` tall and
// `columns` wide:
//   - the text cut into lines of the box's inner width (columns less the
//     border's two), at most `rows - 2` of them, the last ending "…" when
//     more was cut
//   - under the hovered row when it fits there, else above it, else from
//     the block's top (a block too short shows what fits)
// Undefined for a block too narrow or too short for a box at all.
export const revealBox = (text: string, row: number, rows: number, columns: number): { top: number; lines: string[] } | undefined => {
  const inner = columns - 2
  const most = rows - 2
  if (inner < 4 || most < 1) return undefined
  const all: string[] = []
  for (let at = 0; at < text.length; at += inner) all.push(text.slice(at, at + inner))
  const lines = all.length <= most ? all : [...all.slice(0, most - 1), `${(all[most - 1] ?? '').slice(0, inner - 1)}…`]
  const height = lines.length + 2
  const top = row + 1 + height <= rows ? row + 1 : row - height >= 0 ? row - height : Math.max(0, rows - height)

  return { top, lines }
}
