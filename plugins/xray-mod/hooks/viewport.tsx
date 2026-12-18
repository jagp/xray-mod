import type { ClientModule } from 'claude-code'

import { frameFoot, framed, rowText } from './viewport-layout'
import { clampColumn, dragTarget, keyToIntent, titleBar } from './viewport-model'
import type { DragStart, ViewportProps } from './viewport-model'

// The reusable mini-viewport: a Client surface module.
//
// It is deliberately dumb. Each draw it:
//   1. builds the title row (and the click ranges of its controls) from props
//   2. (re)binds the key and pointer listeners so they see this draw's props
//   3. draws the title plus the visible slice of rows, gutter and styles
//      as laid out (viewport-layout.ts), each behind the frame's rule, and
//      the frame's foot under them (viewport-layout.ts#framed: T21)
// It keeps no scroll or pan state of its own: every change is posted to the
// hooks (register.tsx, the `ui.message` hook), which update the `viewports`
// atom and redraw this instance with its next slice. See viewport-model.ts.
// Its one local state is a drag in progress: where it went down.
const Viewport: ClientModule<ViewportProps, DragStart | null> = (props, surface) => {
  const { Box, Text } = surface.elements
  const width = surface.columns > 0 ? surface.columns : 200 // 0 before the first layout
  // The title row fitted to this region's width, so its controls stay on
  // row 0, where the clicks are tested (viewport-model.ts#titleBar).
  const bar = titleBar(props.title, props.startLine, props.rows.length, props.total, props.collapsed, width)

  // Keys arrive only while a click has given this instance the focus.
  // left/right pan from the column this draw shows (props.column).
  surface.onKey(event => {
    const intent = keyToIntent(event.key, props.height, props.total, props.column)
    if (intent) surface.post(intent)
  })

  // The pointer:
  //   1. down on the title row (y = 0) hits the controls by column range
  //   2. down on the body starts a drag: remember where, and the column
  //   3. a move with a button held pans to where the drag has got to,
  //      posting only a column that differs from the one drawn (clamped
  //      here as the hooks would, so a drag past an edge posts nothing)
  //   4. up ends the drag
  // The instance holds the pointer from down to up (ClientPointerEvent),
  // so a drag past the region's edge keeps panning.
  surface.onPointer(event => {
    if (event.type === 'down' && event.y === 0) { //                              1
      const hit = bar.hits.find(one => event.x >= one.from && event.x < one.to)
      if (hit) surface.post(hit.intent)
      return
    }
    if (event.type === 'down') return surface.setState({ x: event.x, column: props.column }) // 2
    const start = surface.state
    if (event.type === 'move' && event.button !== undefined && start) { //       3
      const to = clampColumn(dragTarget(start, event.x), props.maxColumn)
      if (to !== props.column) surface.post({ type: 'pan', to })
      return
    }
    if (event.type === 'up' && start) surface.setState(null) //                  4
  })

  // The rows arrive laid out to the framed width (viewport-layout.ts), with
  // the gutter's line numbers and each row's style. Each is still cut to
  // this region's own width, in case it is narrower, so one row never wraps
  // into two, which would throw off the hooks' row math (isOverViewport).
  // Collapsed, only the title row: no rows, no foot (the hooks size the
  // Client to match: register.tsx#drawViewport).
  const body = props.collapsed
    ? []
    : [
        ...props.rows.map(row =>
          Text({
            bold: row.style === 'heading',
            dimColor: row.style === 'dim',
            children: framed(rowText(row, props.gutterWidth)).slice(0, width),
          }),
        ),
        Text({ dimColor: true, children: frameFoot(width) }),
      ]

  return Box({
    flexDirection: 'column',
    children: [Text({ bold: true, children: bar.text }), ...body],
  })
}

export default Viewport
