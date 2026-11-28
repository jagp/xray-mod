import type { ClientModule } from 'claude-code'

import { pointerStep, shownText } from './lines-model'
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
// The hooks keep the column (the `linesPan` or `tablePan` atom) and the
// name width (`labelWidth`), and run the presses.
const Lines: ClientModule<LinesProps, Gesture | null> = (props, surface) => {
  const { Box, Text } = surface.elements
  const width = surface.columns > 0 ? surface.columns : 200 // 0 before the first layout

  surface.onKey(event => { //                                                1
    const pan = keyToPan(event.key, props.column)
    if (pan) surface.post(pan)
  })

  surface.onPointer(event => { //                                            2
    const step = pointerStep(surface.state, event, props)
    if (step.gesture !== undefined) surface.setState(step.gesture)
    if (step.post) surface.post(step.post)
  })

  return Box({ //                                                             3
    flexDirection: 'column',
    children: props.rows.map(row => Text({ bold: row.bold, dimColor: row.dim, children: shownText(row, props.column, width) })),
  })
}

export default Lines
