import type { ClientModule } from 'claude-code'

import { hoverAfter, pointerStep, revealBox, revealOf, shownText } from './lines-model'
import type { Gesture, LinesProps } from './lines-model'
import { keyToPan } from './viewport-model'

// A block of one-row lines that pans sideways: the Turns tab's turn titles
// and step lines, and the Window tab's table (register.tsx#drawLines).
// Dumb like viewport.tsx: each draw
//   1. binds the key listener: ←/→ post a pan from the column drawn
//   2. binds the pointer listener: a click posts the line's press, a drag
//      posts pans, or, from the table's divider, a new name width; a click
//      on the divider posts auto (lines-model.ts#pointerStep decides which)
//   3. draws each line from the panned column, cut to this region's width,
//      so one line stays one row (the hooks count rows: stepBodyTop)
//   4. the line the pointer rests on (its own state, `hover`), when
//      something of it is cut: its whole text in a bordered box laid over
//      the rows beside it (T17, lines-model.ts#revealBox); a press or the
//      pointer leaving hides it
// The hooks keep the column (the `linesPan` or `tablePan` atom) and the
// name width (`labelWidth`), and run the presses.
// The Client's own state: a drag in progress, and the row hovered.
type LinesState = { gesture: Gesture | null; hover?: number }

const Lines: ClientModule<LinesProps, LinesState | null> = (props, surface) => {
  const { Box, Text } = surface.elements
  const width = surface.columns > 0 ? surface.columns : 200 // 0 before the first layout

  surface.onKey(event => { //                                                1
    const pan = keyToPan(event.key, props.column)
    if (pan) surface.post(pan)
  })

  surface.onPointer(event => { //                                            2
    const state = surface.state ?? { gesture: null }
    const step = pointerStep(state.gesture, event, props)
    const hover = hoverAfter(state.hover, event) //                          4
    const gesture = step.gesture === undefined ? state.gesture : step.gesture
    if (gesture !== state.gesture || hover !== state.hover) surface.setState({ gesture, hover })
    if (step.post) surface.post(step.post)
  })

  const hovered = surface.state?.hover //                                     4
  const reveal = hovered === undefined ? undefined : revealOf(props.rows[hovered], props.column, width)
  const box = reveal === undefined || hovered === undefined ? undefined : revealBox(reveal, hovered, props.rows.length, width)

  return Box({
    flexDirection: 'column',
    children: [
      ...props.rows.map(row => Text({ bold: row.bold, dimColor: row.dim, children: shownText(row, props.column, width) })), // 3
      ...(box
        ? [Box({
            position: 'absolute', top: box.top, left: 0, width, borderStyle: 'round', flexDirection: 'column',
            children: box.lines.map(line => Text({ children: line.padEnd(width - 2) })), // padded: it covers the rows beneath
          })]
        : []),
    ],
  })
}

export default Lines
