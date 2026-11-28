import { expect, test } from 'claude-code/testing'

import { maxColumnOf, pointerStep, shownText } from './lines-model'
import { keyToPan, PAN_STEP } from './viewport-model'

// Two lines in a 10-column block: the title is 25 long, so the lines pan up to 15.
const PROPS = { rows: [{ text: '▸ 2.5s · answer · read it', press: 'turn/t1' }, { text: 'total     7', dim: true as const }], column: 0, maxColumn: 15 }
const COLUMNS = 10

test('the lines pan as far as the longest overhangs, and draw from the column', () => {
  expect(maxColumnOf(PROPS.rows, COLUMNS)).toBe(15)
  expect(maxColumnOf(PROPS.rows, 80)).toBe(0) // all fit: nothing to pan
  expect(shownText(PROPS.rows[0]!, 0, COLUMNS)).toBe('▸ 2.5s · a')
  expect(shownText(PROPS.rows[0]!, 9, COLUMNS)).toBe('answer · r')
  expect(shownText(PROPS.rows[1]!, 9, COLUMNS)).toBe(' 7') // a shorter line pans along: columns stay aligned
})

test('left/right pan PAN_STEP from the column drawn; other keys are not ours', () => {
  expect(keyToPan('right', 4)).toEqual({ type: 'pan', to: 4 + PAN_STEP })
  expect(keyToPan('left', 4)).toEqual({ type: 'pan', to: 4 - PAN_STEP })
  expect(keyToPan('up', 4)).toBe(null)
})

test('a down then up with no move is a click on the line under it', () => {
  const down = pointerStep(undefined, { type: 'down', x: 3, y: 0, button: 'left' }, PROPS)
  expect(down).toEqual({ gesture: { x: 3, column: 0, moved: false } })
  expect(pointerStep(down.gesture, { type: 'up', x: 3, y: 0, button: 'left' }, PROPS)).toEqual({
    gesture: null,
    post: { type: 'press', press: 'turn/t1' },
  })
  // On a line with nothing to press, the click does nothing.
  expect(pointerStep(down.gesture, { type: 'up', x: 3, y: 1, button: 'left' }, PROPS)).toEqual({ gesture: null, post: undefined })
})

test('a drag pans with the pointer, within range, and its up is no click', () => {
  const start = { x: 8, column: 0, moved: false }
  const dragged = pointerStep(start, { type: 'move', x: 2, y: 0, button: 'left' }, PROPS)
  expect(dragged).toEqual({ gesture: { ...start, moved: true }, post: { type: 'pan', to: 6 } })
  // Past the end: clamped to 15. Back past the start, from column 0: nothing to post.
  expect(pointerStep(start, { type: 'move', x: -50, y: 0, button: 'left' }, PROPS).post).toEqual({ type: 'pan', to: 15 })
  expect(pointerStep(start, { type: 'move', x: 30, y: 0, button: 'left' }, PROPS)).toEqual({})
  // The up after a pan presses nothing.
  expect(pointerStep({ ...start, moved: true }, { type: 'up', x: 2, y: 0, button: 'left' }, PROPS).post).toBeUndefined()
  // A hover move (no button) and a move with no gesture do nothing.
  expect(pointerStep(start, { type: 'move', x: 2, y: 0 }, PROPS)).toEqual({})
  expect(pointerStep(null, { type: 'move', x: 2, y: 0, button: 'left' }, PROPS)).toEqual({})
})

test('a drag clamps to the whole table\'s reach (props.maxColumn), not its own block\'s', () => {
  // A block of short lines below the step viewport, the table panned to 37
  // by a longer block above: one cell of drag moves to 38, not back to 0.
  const shortBlock = { rows: [{ text: 'total     7', dim: true as const }], column: 37, maxColumn: 40 }
  const start = { x: 5, column: 37, moved: false }
  expect(pointerStep(start, { type: 'move', x: 4, y: 0, button: 'left' }, shortBlock).post).toEqual({ type: 'pan', to: 38 })
})
