// lines-model.ts: pure logic for a block of pannable one-row lines, the
// Turns tab's turn titles and step lines (lines.tsx draws them). No engine
// calls here, so it is unit-testable (lines-model.test.ts).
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

import { clampColumn, dragTarget } from './viewport-model'
import type { DragStart } from './viewport-model'

// One line: its whole text, how to draw it, and, when it is pressable, the
// id the hooks act on (the same id its fallback Button has as its key).
export type LineSpec = { text: string; press?: string; bold?: true; dim?: true }

// column: the pan, shared by every block; maxColumn: how far the whole
// table pans (its longest line's overhang), which a block's own rows can't tell.
export type LinesProps = { rows: LineSpec[]; column: number; maxColumn: number }

export type LinesIntent = { type: 'pan'; to: number } | { type: 'press'; press: string }

// A drag in progress; `moved` once it has panned, so its `up` is no click.
export type Gesture = DragStart & { moved: boolean }

// The furthest the lines pan at `columns` wide: the longest line's overhang.
export const maxColumnOf = (rows: readonly LineSpec[], columns: number): number =>
  Math.max(0, ...rows.map(row => row.text.length - columns))

// One line as drawn: its text from the panned column, cut to the width.
export const shownText = (row: LineSpec, column: number, columns: number): string => row.text.slice(column, column + columns)

// One pointer event against the block, as a small state machine:
//   1. down: a gesture starts here (nothing posted yet: it may be a click)
//   2. move with a button held: pan to where the drag has got to, clamped
//      to [0, props.maxColumn], the whole table's reach; post only a
//      column that differs from the one drawn, and mark the gesture moved
//   3. up: a gesture that never moved is a click on the line under it,
//      which posts that line's press (a line without one does nothing);
//      the gesture ends either way
// Returns the next gesture (null: none; undefined: unchanged) and what to post.
export const pointerStep = (
  gesture: Gesture | null | undefined,
  event: { type: string; x: number; y: number; button?: string },
  props: LinesProps,
): { gesture?: Gesture | null; post?: LinesIntent } => {
  if (event.type === 'down') return { gesture: { x: event.x, column: props.column, moved: false } } //  1
  if (!gesture) return {}
  if (event.type === 'move' && event.button !== undefined) { //                                        2
    const to = clampColumn(dragTarget(gesture, event.x), props.maxColumn)
    if (to === props.column) return {}

    return { gesture: gesture.moved ? undefined : { ...gesture, moved: true }, post: { type: 'pan', to } }
  }
  if (event.type === 'up') { //                                                                       3
    const press = gesture.moved ? undefined : props.rows[event.y]?.press

    return { gesture: null, post: press === undefined ? undefined : { type: 'press', press } }
  }

  return {}
}
