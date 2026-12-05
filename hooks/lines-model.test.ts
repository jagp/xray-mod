import { expect, test } from 'claude-code/testing'

import { hoverAfter, LINE_COST, maxColumnOf, pointerStep, revealBox, revealOf, shownText, withinLinesBudget } from './lines-model'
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

// The Window table's rows (T8b): the name|static divider at column 12,
// the table panned 2, so the divider is drawn at x 10.
const TABLE = { rows: [{ text: '▸ Skills       200  3000', press: 'skill' }], column: 2, maxColumn: 15, divider: 12 }

test('a drag that starts on the divider resizes the name column, measured from its start', () => {
  const down = pointerStep(undefined, { type: 'down', x: 10, y: 0, button: 'left' }, TABLE)
  expect(down.gesture).toEqual({ x: 10, column: 2, moved: false, width: 12 })
  // Right widens, left narrows: the divider follows the pointer, not the pan.
  expect(pointerStep(down.gesture, { type: 'move', x: 14, y: 0, button: 'left' }, TABLE)).toEqual({
    gesture: { ...down.gesture!, moved: true },
    post: { type: 'width', to: 16 },
  })
  expect(pointerStep(down.gesture, { type: 'move', x: 7, y: 0, button: 'left' }, TABLE).post).toEqual({ type: 'width', to: 9 })
  // Held to 8..60 (table-view.ts#clampLabelWidth); a width already drawn posts nothing.
  expect(pointerStep(down.gesture, { type: 'move', x: -40, y: 0, button: 'left' }, TABLE).post).toEqual({ type: 'width', to: 8 })
  expect(pointerStep(down.gesture, { type: 'move', x: 200, y: 0, button: 'left' }, TABLE).post).toEqual({ type: 'width', to: 60 })
  expect(pointerStep(down.gesture, { type: 'move', x: 10, y: 0, button: 'left' }, TABLE)).toEqual({})
  // The up after a resize presses nothing.
  expect(pointerStep({ ...down.gesture!, moved: true }, { type: 'up', x: 14, y: 0, button: 'left' }, TABLE)).toEqual({ gesture: null, post: undefined })
})

test('a click on the divider returns the width to auto, not the row\'s press', () => {
  const down = pointerStep(undefined, { type: 'down', x: 10, y: 0, button: 'left' }, TABLE)
  expect(pointerStep(down.gesture, { type: 'up', x: 10, y: 0, button: 'left' }, TABLE)).toEqual({ gesture: null, post: { type: 'width', to: null } })
})

test('off the divider, a click still presses and a drag still pans', () => {
  const down = pointerStep(undefined, { type: 'down', x: 3, y: 0, button: 'left' }, TABLE)
  expect(down.gesture).toEqual({ x: 3, column: 2, moved: false }) // no width: not a resize
  expect(pointerStep(down.gesture, { type: 'up', x: 3, y: 0, button: 'left' }, TABLE).post).toEqual({ type: 'press', press: 'skill' })
  expect(pointerStep(down.gesture, { type: 'move', x: 1, y: 0, button: 'left' }, TABLE).post).toEqual({ type: 'pan', to: 4 })
  // Lines with no divider (the Turns tab) never resize, even at that cell.
  const { divider: _, ...turns } = TABLE
  expect(pointerStep(undefined, { type: 'down', x: 10, y: 0, button: 'left' }, turns).gesture).toEqual({ x: 10, column: 2, moved: false })
})

test('lines past the size budget are left out, counted in one dim line (T14)', () => {
  const lines = Array.from({ length: 10 }, (_, index) => ({ text: `step ${index}`, press: `s${index}` }))
  const each = 'step 0'.length + 's0'.length + LINE_COST
  expect(withinLinesBudget(lines, each * 10)).toEqual(lines) // all fit: unchanged
  const cut = withinLinesBudget(lines, each * 4)
  expect(cut.slice(0, 4)).toEqual(lines.slice(0, 4))
  expect(cut[4]).toMatchObject({ dim: true, text: expect.stringContaining('6 more lines not drawn') })
  expect(cut).toHaveLength(5)
})

test('the hovered row follows a buttonless move; leaving or pressing clears it (T17)', () => {
  expect(hoverAfter(undefined, { type: 'move', y: 3 })).toBe(3)
  expect(hoverAfter(3, { type: 'move', y: 3, button: 'left' })).toBe(3) // a drag: unchanged
  expect(hoverAfter(3, { type: 'down', y: 3, button: 'left' })).toBeUndefined()
  expect(hoverAfter(3, { type: 'leave', y: 3 })).toBeUndefined()
  expect(hoverAfter(3, { type: 'enter', y: 1 })).toBe(3)
})

test('a line reveals what is cut: its own reveal, else its text past the edges (T17)', () => {
  expect(revealOf({ text: '  · plugin-autho  1.2k', reveal: 'plugin-authoring' }, 0, 80)).toBe('plugin-authoring')
  expect(revealOf({ text: 'short' }, 0, 80)).toBeUndefined() //                 all of it shows
  expect(revealOf({ text: 'x'.repeat(90) }, 0, 80)).toBe('x'.repeat(90)) //     past the right edge
  expect(revealOf({ text: 'a turn title' }, 4, 80)).toBe('a turn title') //      panned past its start
  expect(revealOf(undefined, 0, 80)).toBeUndefined()
})

test('the reveal box sits under the row, else above it, wrapped to its inner width (T17)', () => {
  expect(revealBox('abcdefghij', 0, 10, 7)).toEqual({ top: 1, lines: ['abcde', 'fghij'] }) // inner 5
  expect(revealBox('abcdefghij', 8, 10, 7)).toEqual({ top: 4, lines: ['abcde', 'fghij'] }) // no room under: above
  expect(revealBox('abcdefghijklmno', 1, 4, 7)).toEqual({ top: 0, lines: ['abcde', 'fghi…'] }) // too short: what fits
  expect(revealBox('abc', 0, 2, 7)).toBeUndefined() //                                          no room for a box
})

test("in a lines Client a line's reveal counts toward the budget; in the fallback it isn't drawn and doesn't (T17)", () => {
  const lines = Array.from({ length: 10 }, () => ({ text: 'row', reveal: 'x'.repeat(100) }))
  expect(withinLinesBudget(lines, (3 + LINE_COST) * 10)).toHaveLength(3 + 1) // reveals count: 3 of 151 fit 510, then the count
  expect(withinLinesBudget(lines, (3 + 180) * 10, 180)).toEqual(lines) //     the fallback: they don't
})
