// Pure viewport logic, shared by the hooks module (register.tsx) and the
// Client module (viewport.tsx). No engine calls here, so it is unit-testable.
//
// Who owns what:
//   - The HOOKS own each viewport's ViewportState (scroll offset, collapsed),
//     kept in the `viewports` atom (types/index.d.ts).
//   - The CLIENT only draws the slice of rows it is handed (laid out by
//     viewport-layout.ts), and posts Intents (scroll / copy / toggle) back
//     to the hooks, which answer a scroll with the next slice at once.
//   - The mouse wheel never reaches a Client: it arrives at the pane as a
//     `ui.scroll` event, which the hooks redirect here via isOverViewport().

import type { LineRow } from './viewport-layout'
import { fitLine } from './ledger'

// column: how far the view is panned sideways along its cut lines (code);
// absent in what was stored before panning, which reads as 0.
// follow (T12): set on a viewport that keeps to its document's end as it
// grows (the Messages tab's transcript): true while the view sits at the
// end, so new rows scroll into view; false once scrolled up, until scrolled
// back down to the end. Absent: a viewport that never follows.
export type ViewportState = { offset: number; collapsed: boolean; column?: number; follow?: boolean }

// What the Client asks the hooks to do.
export type Intent =
  | { type: 'scroll'; by: number } // move the window by N lines (negative = up)
  | { type: 'copy' } //               put the FULL text on the clipboard
  | { type: 'toggle' } //             collapse <-> expand in place
  | { type: 'popout' } //             open the whole document in a pane of its own (T7)
  | { type: 'pan'; to: number } //    show the cut lines from column `to` (absolute: a drag's
  //                                  posts replace each other within a frame, so a delta would be lost)

// What the hooks hand the Client on each draw: only the visible slice,
// which keeps props far below the 100k-character Client props cap.
export type ViewportProps = {
  title: string
  rows: LineRow[] //   the visible slice only (viewport-layout.ts#layout)
  gutterWidth: number // 0: no gutter
  startLine: number // 0-based index of rows[0] in the laid-out document
  total: number //     row count of the laid-out document
  height: number //    body rows the viewport shows when expanded
  collapsed: boolean
  column: number //    how far rows' cut lines are panned (viewport-host.ts#sliceProps)
  maxColumn: number // the furthest pan: the widest cut line less the text width; 0 for none
}

// How far one left/right press pans.
export const PAN_STEP = 8

export const INITIAL: ViewportState = { offset: 0, collapsed: false }
// A following viewport's start: at the end, keeping to it.
export const FOLLOWING: ViewportState = { ...INITIAL, follow: true }

// Keep the window inside the text:
//   - never above line 0
//   - never so low that the last page is short (offset <= total - height)
//   - a text shorter than the window always sits at offset 0
export const clampOffset = (offset: number, total: number, height: number): number =>
  Math.max(0, Math.min(offset, Math.max(0, total - height)))

// Where the view stands: the end while it follows, else its stored offset,
// clamped to the text either way.
export const shownOffset = (state: ViewportState, total: number, height: number): number =>
  clampOffset(state.follow ? total : state.offset, total, height)

// Apply one Intent to a viewport's state, returning the new state:
//   - scroll: shift the offset from where the view stands (shownOffset),
//     then clamp it to the text; a following viewport follows again exactly
//     when the scroll leaves it at the end
//   - pan: move to the column asked for, kept within [0, maxColumn]
//     (maxColumn 0, the default: no cut line, so nothing to pan)
//   - toggle: flip collapsed
//   - copy, popout: no state change (the hooks act on them directly)
export const apply = (
  state: ViewportState,
  intent: Intent,
  total: number,
  height: number,
  maxColumn = 0,
): ViewportState => {
  if (intent.type === 'scroll') {
    const offset = clampOffset(shownOffset(state, total, height) + intent.by, total, height)
    const follow = state.follow === undefined ? {} : { follow: offset >= Math.max(0, total - height) }

    return { ...state, offset, ...follow }
  }
  if (intent.type === 'pan') return { ...state, column: clampColumn(intent.to, maxColumn) }
  if (intent.type === 'toggle') return { ...state, collapsed: !state.collapsed }

  return state
}

export const clampColumn = (column: number, maxColumn: number): number => Math.max(0, Math.min(column, maxColumn))

// ←/→ pan PAN_STEP columns from `column`, where the view sits now; any
// other key is not a pan (null). Shared with the Turns lines (lines-model.ts).
export const keyToPan = (key: string, column: number): { type: 'pan'; to: number } | null =>
  key === 'left' ? { type: 'pan', to: column - PAN_STEP } : key === 'right' ? { type: 'pan', to: column + PAN_STEP } : null

// Translate a key the focused Client received into an Intent:
//   - up/down move one line, pageup/pagedown one window
//   - home/end move by the whole length; clampOffset lands them on the edges
//   - left/right pan PAN_STEP columns from `column`, where the view sits now
//   - any other key is not ours (null)
// Key names are the engine's (`up`, `pageup`, ...): ClientKeyEvent.key.
export const keyToIntent = (key: string, height: number, total: number, column = 0): Intent | null => {
  const pan = keyToPan(key, column)
  if (pan) return pan
  const distanceByKey: Record<string, number> = {
    up: -1,
    down: 1,
    pageup: -height,
    pagedown: height,
    home: -total,
    end: total,
  }

  return key in distanceByKey ? { type: 'scroll', by: distanceByKey[key] ?? 0 } : null
}

// A drag on the body pans the cut lines with the pointer, as a page
// dragged by hand: where it went down (`x`, with the view at `column`),
// and the pointer's x now. Moving left reveals what lies to the right.
export type DragStart = { x: number; column: number }

export const dragTarget = (start: DragStart, x: number): number => start.column + (start.x - x)

type Hit = { from: number; to: number; intent: Intent }

// Build the title row's text AND the column range of each clickable control,
// so the Client can map a pointer click's x to the control under it:
//   1. the ▾ / ▸ marker, a toggle itself (it reads as one), then the title
//      and the "first–last/total" row range
//   2. wider than `columns`: the title is cut first (ledger.ts#fitLine), and
//      when fewer than MIN_TITLE columns would be left for it the range goes
//      too, so the controls fit on the row the clicks are tested on (down to
//      21 columns: the marker and the controls alone)
//   3. append each control label, recording [from, to) columns as we go
// Example: "▾ transcript  1–12/500  [open] [copy]"
const MIN_TITLE = 8
export const titleBar = (
  title: string,
  startLine: number,
  shown: number,
  total: number,
  collapsed: boolean,
  columns = Infinity,
): { text: string; hits: Hit[] } => {
  // No [−]/[+] control (owner, 2026-12-15, T22): the marker toggles, and a
  // second toggle only repeated it. The fallback keeps its collapse Button
  // (register.tsx#drawViewport): there the title isn't pressable.
  const controls: [string, Intent][] = [
    ['[open]', { type: 'popout' }], // first: the fallback's title ends where it starts
    ['[copy]', { type: 'copy' }],
  ]
  const controlsWidth = controls.reduce((sum, [label]) => sum + 1 + label.length, 0) // " [open] [copy]"
  const range = total === 0 ? 'empty' : `${startLine + 1}–${startLine + shown}/${total}`
  const marker = `${collapsed ? '▸' : '▾'} `
  const withRange = columns - marker.length - `  ${range} `.length - controlsWidth //       2
  const tail = withRange >= MIN_TITLE ? `  ${range} ` : ' '
  const room = columns - marker.length - tail.length - controlsWidth
  const fitted = room > 1 ? fitLine(title, room) : '' // a lone "…" says nothing: drop the title
  let text = `${marker}${fitted}${tail}` //                                                1
  const hits: Hit[] = [{ from: 0, to: 1, intent: { type: 'toggle' } }]
  for (const [label, intent] of controls) {
    text += ' '
    hits.push({ from: text.length, to: text.length + label.length, intent }) // columns this label occupies  3
    text += label
  }

  return { text, hits }
}

// Does a wheel tick at the pane body's visible `row` land on the viewport body?
//   - pointer rows count from the top of what the pane SHOWS, so add the
//     pane's own scroll offset to get the row in the pane's full tree
//   - the viewport body spans [top, top + height) in that tree
export const isOverViewport = (
  paneOffset: number,
  row: number,
  top: number,
  height: number,
): boolean => {
  const treeRow = paneOffset + row

  return treeRow >= top && treeRow < top + height
}
