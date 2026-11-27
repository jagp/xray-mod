import type { ClientModule } from 'claude-code'

import { rowText } from './viewport-layout'
import { keyToIntent, titleBar } from './viewport-model'
import type { ViewportProps } from './viewport-model'

// The reusable mini-viewport: a Client surface module.
//
// It is deliberately dumb. Each draw it:
//   1. builds the title row (and the click ranges of its controls) from props
//   2. (re)binds the key and pointer listeners so they see this draw's props
//   3. draws the title plus the visible slice of rows, gutter and styles
//      as laid out (viewport-layout.ts)
// It keeps no scroll state of its own: every change is posted to the hooks
// (register.tsx, the `ui.message` hook), which update the `viewports` atom
// and redraw this instance with its next slice. See viewport-model.ts.
const Viewport: ClientModule<ViewportProps> = (props, surface) => {
  const { Box, Text } = surface.elements
  const width = surface.columns > 0 ? surface.columns : 200 // 0 before the first layout
  // The title row fitted to this region's width, so its controls stay on
  // row 0, where the clicks are tested (viewport-model.ts#titleBar).
  const bar = titleBar(props.title, props.startLine, props.rows.length, props.total, props.collapsed, width)

  // Keys arrive only while a click has given this instance the focus.
  surface.onKey(event => {
    const intent = keyToIntent(event.key, props.height, props.total)
    if (intent) surface.post(intent)
  })

  // Clicks on the title row (y = 0) hit the controls by column range.
  surface.onPointer(event => {
    if (event.type !== 'down' || event.y !== 0) return
    const hit = bar.hits.find(one => event.x >= one.from && event.x < one.to)
    if (hit) surface.post(hit.intent)
  })

  // The rows arrive laid out to the pane's width (viewport-layout.ts), with
  // the gutter's line numbers and each row's style. Each is still cut to
  // this region's own width, in case it is narrower, so one row never wraps
  // into two, which would throw off the hooks' row math (isOverViewport).
  const body = props.collapsed
    ? []
    : props.rows.map(row =>
        Text({
          bold: row.style === 'heading',
          dimColor: row.style === 'dim',
          children: rowText(row, props.gutterWidth).slice(0, width),
        }),
      )

  return Box({
    flexDirection: 'column',
    children: [Text({ bold: true, children: bar.text }), ...body],
  })
}

export default Viewport
