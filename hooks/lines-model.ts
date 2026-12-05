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
export type LineSpec = { text: string; press?: string; bold?: true; dim?: true }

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
export const withinLinesBudget = (lines: readonly LineSpec[], budget = LINES_BUDGET, lineCost = LINE_COST): LineSpec[] => {
  let spent = 0
  const fits = lines.findIndex(line => (spent += line.text.length + (line.press?.length ?? 0) + lineCost) > budget)
  if (fits === -1) return [...lines]
  const left = lines.length - fits

  return [...lines.slice(0, fits), { text: `… ${left} more line${left === 1 ? '' : 's'} not drawn: the pane's size limit (close a group or a turn)`, dim: true }]
}
