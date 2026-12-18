// viewport-host.ts: the hooks' side of every viewport (T6). register.tsx
// draws a viewport through here, and answers its Client's intents from here.
//
// Each open viewport, by its Client key, keeps its document laid out at the
// width it was last drawn at (viewport-layout.ts#layout). The cache spares
// a redraw, and every scroll tick, from building the document again: a step
// viewport's document is read out of the transcript. A different document
// (its `id`) or width lays it out afresh; so does a compaction, which drops
// the step viewport's entry (forgetViewport, from register.tsx).
//
// The cache is module memory: a reload empties it, and the next draw fills
// it again. A Client intent for a key not in it is not ours (or not drawn
// yet since a reload) and is answered with nothing.

import { documentText, framedWidth, layout } from './viewport-layout'
import type { Layout, ViewDocument } from './viewport-layout'
import { apply, clampColumn, shownOffset } from './viewport-model'
import type { Intent, ViewportProps, ViewportState } from './viewport-model'

export type Laid = {
  id: string //     which document: a new id lays it out again
  width: number //  the pane columns it was drawn in (its text laid out to framedWidth of them)
  height: number // body rows the viewport shows
  title: string
  document: ViewDocument // as built, for a pop-out to lay out at its own width (T7)
  layout: Layout
  text: string //   the whole document as plain text, for copy
  lineCount: number
}

const laid = new Map<string, Laid>()
// Builds under way, by key (T14): draws overlap (a redraw starts while the
// last still awaits its transcript read), and each would read and lay out
// the same document. A draw asking for what is already being built waits on
// that build instead.
type Build = { at: string; entry?: Promise<Laid> }
const building = new Map<string, Build>()

// The viewport `key`'s laid-out document:
//   1. the cached one when its id, width and height still match
//   2. the one being built for the same, when a draw is already at it
//   3. else `build()` laid out, and cached unless the viewport was
//      forgotten (or another build started) while it was read: a
//      compaction's forget must not be undone by a read from before it
export const laidOut = async (
  key: string,
  id: string,
  width: number,
  height: number,
  build: () => ViewDocument | Promise<ViewDocument>,
): Promise<Laid> => {
  const hit = laid.get(key)
  if (hit && hit.id === id && hit.width === width && hit.height === height) return hit //   1
  const at = `${id}\u0000${width}\u0000${height}`
  const pending = building.get(key)
  if (pending?.at === at && pending.entry) return pending.entry //                           2
  const mine: Build = { at } //                                                              3
  building.set(key, mine)
  mine.entry = (async () => {
    const document = await build()
    const text = documentText(document)
    // laid out to what a framed body row gets of the pane (viewport-layout.ts#framedWidth)
    const done = { id, width, height, title: document.title, document, layout: layout(document, framedWidth(width)), text, lineCount: text.split('\n').length }
    if (building.get(key) === mine) laid.set(key, done)
    return done
  })()
  try {
    return await mine.entry
  } finally {
    if (building.get(key) === mine) building.delete(key)
  }
}

export const cachedViewport = (key: string): Laid | undefined => laid.get(key)

// The body rows the viewport `key` draws: its height, or fewer for a
// document shorter than that (register.tsx#drawViewport sizes its Client the
// same way); 0 before it is first drawn.
export const bodyRows = (key: string): number => {
  const entry = laid.get(key)

  return entry ? Math.min(entry.height, entry.layout.rows.length) : 0
}

export const forgetViewport = (key: string): void => {
  laid.delete(key)
  building.delete(key) // a build under way neither caches nor is waited on
}

// The furthest a viewport pans: its widest whole line (a cut row's
// `full`) less the columns its text gets; 0 when nothing is cut.
const maxColumn = (entry: Laid): number => {
  const { rows, textWidth } = entry.layout
  const widest = rows.reduce((most, row) => Math.max(most, row.full?.length ?? 0), 0)

  return Math.max(0, widest - textWidth)
}

// The Client's props for one state: the slice of rows in view.
//   1. offset and column are clamped here as well: a narrower width lays
//      the same document out in more rows (a wider one in fewer, and with
//      less to pan) under the stored values; a following viewport stands
//      at the end (viewport-model.ts#shownOffset)
//   2. each cut row shows its whole line from the panned column, so code
//      lines move together and stay aligned; wrapped rows never pan
//   3. `full` is dropped from what the Client gets: a line can be very
//      long, and props have a cap (viewport-model.ts#ViewportProps)
export const sliceProps = (entry: Laid, state: ViewportState): ViewportProps => {
  const total = entry.layout.rows.length
  const offset = shownOffset(state, total, entry.height) //                    1
  const furthest = maxColumn(entry)
  const column = clampColumn(state.column ?? 0, furthest)
  const { textWidth } = entry.layout
  const rows = entry.layout.rows.slice(offset, offset + entry.height).map(({ full, ...row }) =>
    full === undefined ? row : { ...row, text: full.slice(column, column + textWidth) }, //  2, 3
  )

  return {
    title: entry.title,
    rows,
    gutterWidth: entry.layout.gutterWidth,
    startLine: offset,
    total,
    height: entry.height,
    collapsed: state.collapsed,
    column,
    maxColumn: furthest,
  }
}

// Fold a scroll, pan or toggle intent into a viewport's state against its
// laid-out document (copy changes nothing: the caller copies `text`).
export const nextState = (entry: Laid, state: ViewportState, intent: Intent): ViewportState =>
  apply(state, intent, entry.layout.rows.length, entry.height, maxColumn(entry))
