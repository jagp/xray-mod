import { expect, test } from 'claude-code/testing'

import { cachedViewport, forgetViewport, laidOut, nextState, sliceProps } from './viewport-host'

// A code section with one line too wide for 20 columns, then a wrapped one:
// panning shifts the cut line and leaves the wrapped text where it is.
const WIDE = `0123456789${'abcdefghij'.repeat(3)}` // 40 characters
const DOCUMENT = { title: 'f', sections: [{ mode: 'code' as const, body: ['ok', WIDE].join('\n') }, { mode: 'text' as const, body: 'one two' }] }

test('the slice shows each cut line from the panned column; wrapped rows stay put', async () => {
  const entry = await laidOut('host-test', 'a', 20, 10, () => DOCUMENT)
  const textWidth = entry.layout.textWidth // 16: a 1-digit gutter and " │ "
  const at = (column: number) => sliceProps(entry, { offset: 0, collapsed: false, column })

  expect(at(0).rows[1]?.text).toBe(WIDE.slice(0, textWidth))
  expect(at(5).rows[1]?.text).toBe(WIDE.slice(5, 5 + textWidth))
  expect(at(5).rows[0]?.text).toBe('') //       a short code line pans too: columns stay aligned
  expect(at(5).rows[2]?.text).toBe('one two') // wrapped text never pans
  expect(at(5).column).toBe(5)
  expect(at(5).maxColumn).toBe(WIDE.length - textWidth)
  expect(at(5).rows.every(row => !('full' in row))).toBe(true) // the whole lines stay hook-side (props cap)

  // A stored column past the widest line (say, after a widening) is clamped.
  expect(at(999).column).toBe(WIDE.length - textWidth)
  // A pan intent lands inside the same range.
  expect(nextState(entry, { offset: 0, collapsed: false }, { type: 'pan', to: 999 }).column).toBe(WIDE.length - textWidth)
})

test('overlapping draws of one document share its build; a forget mid-build caches nothing (T14)', async () => {
  let builds = 0
  let release = () => {}
  const slow = () => {
    builds += 1
    return new Promise<typeof DOCUMENT>(done => (release = () => done(DOCUMENT)))
  }
  const first = laidOut('shared', 'a', 20, 10, slow)
  const second = laidOut('shared', 'a', 20, 10, slow) // a redraw while the read is out
  release()
  expect(await second).toBe(await first)
  expect(builds).toBe(1)

  const stale = laidOut('forgot', 'a', 20, 10, slow) // read before a compaction ...
  forgetViewport('forgot') //                            ... which forgets the viewport
  release()
  await stale
  expect(cachedViewport('forgot')).toBeUndefined() // the old read isn't kept
})
