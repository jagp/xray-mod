import { expect, test } from 'claude-code/testing'

import { apply, clampOffset, dragTarget, INITIAL, isOverViewport, keyToIntent, PAN_STEP, titleBar } from './viewport-model'

// 500 lines through a 12-row window: the last valid offset is 488.
const TOTAL = 500
const HEIGHT = 12

test('the window never leaves the text', () => {
  expect(clampOffset(-5, TOTAL, HEIGHT)).toBe(0)
  expect(clampOffset(1000, TOTAL, HEIGHT)).toBe(488)
  expect(clampOffset(7, 5, HEIGHT)).toBe(0) // shorter than the window
})

test('keys scroll by line, page and to the ends', () => {
  const press = (key: string) => {
    const intent = keyToIntent(key, HEIGHT, TOTAL)
    return intent ? apply({ offset: 100, collapsed: false }, intent, TOTAL, HEIGHT).offset : null
  }
  expect(press('down')).toBe(101)
  expect(press('pageup')).toBe(88)
  expect(press('home')).toBe(0)
  expect(press('end')).toBe(488)
  expect(press('x')).toBe(null)
})

test('toggle collapses; copy and popout leave state alone', () => {
  expect(apply(INITIAL, { type: 'toggle' }, TOTAL, HEIGHT).collapsed).toBe(true)
  expect(apply(INITIAL, { type: 'copy' }, TOTAL, HEIGHT)).toEqual(INITIAL)
  expect(apply(INITIAL, { type: 'popout' }, TOTAL, HEIGHT)).toEqual(INITIAL)
})

test('each title control is clickable exactly where its label is drawn', () => {
  const { text, hits } = titleBar('demo.txt', 0, 12, TOTAL, false)
  // The marker first (a toggle too), then the three controls.
  expect(hits.map(hit => text.slice(hit.from, hit.to))).toEqual(['▾', '[−]', '[open]', '[copy]'])
  expect(hits.filter(hit => hit.intent.type === 'toggle')).toHaveLength(2)
  expect(hits[2]?.intent).toEqual({ type: 'popout' })
  expect(text).toBe('▾ demo.txt  1–12/500  [−] [open] [copy]')
})

test('a narrow title row cuts the title, then the range, and keeps both controls', () => {
  const at = (columns: number) => titleBar('step 0 · what it added', 0, 12, TOTAL, false, columns)
  expect(at(200).text).toBe('▾ step 0 · what it added  1–12/500  [−] [open] [copy]') // room: as is
  expect(at(47).text).toBe('▾ step 0 · what i…  1–12/500  [−] [open] [copy]')
  expect(at(31).text).toBe('▾ step 0 · …  [−] [open] [copy]') // too narrow for the range too
  expect(at(21).text).toBe('▾   [−] [open] [copy]') // no room for any of the title
  for (const columns of [60, 47, 37, 31, 25, 22, 21]) {
    const { text, hits } = at(columns)
    expect(text.length).toBeLessThanOrEqual(columns)
    expect(hits.map(hit => text.slice(hit.from, hit.to))).toEqual(['▾', '[−]', '[open]', '[copy]'])
  }
})

test('a wheel tick counts as on the viewport only over its body rows', () => {
  // Body at tree rows 3..14; the pane scrolled down 2 rows.
  expect(isOverViewport(2, 0, 3, HEIGHT)).toBe(false) // tree row 2: title row
  expect(isOverViewport(2, 1, 3, HEIGHT)).toBe(true) //  tree row 3: first body row
  expect(isOverViewport(2, 13, 3, HEIGHT)).toBe(false) // tree row 15: below it
})

test('left/right pan by PAN_STEP columns from where the view sits; apply keeps it in range', () => {
  // Panned 10 columns in, with at most 20 to pan (the widest cut line).
  const at = { offset: 0, collapsed: false, column: 10 }
  const pan = (key: string) => {
    const intent = keyToIntent(key, HEIGHT, TOTAL, at.column)
    return intent ? apply(at, intent, TOTAL, HEIGHT, 20).column : null
  }
  expect(pan('right')).toBe(10 + PAN_STEP)
  expect(pan('left')).toBe(10 - PAN_STEP)
  expect(apply(at, { type: 'pan', to: -5 }, TOTAL, HEIGHT, 20).column).toBe(0) //  never left of the start
  expect(apply(at, { type: 'pan', to: 99 }, TOTAL, HEIGHT, 20).column).toBe(20) // never past the widest line
  expect(apply(at, { type: 'pan', to: 99 }, TOTAL, HEIGHT).column).toBe(0) //     nothing cut: nothing to pan
})

test('a drag pans by the distance moved, against its direction (content follows the pointer)', () => {
  // Down at x 30 with the view at column 4: moving left 6 shows 6 more on the right.
  expect(dragTarget({ x: 30, column: 4 }, 24)).toBe(10)
  expect(dragTarget({ x: 30, column: 4 }, 32)).toBe(2)
})
