import { expect, test } from 'claude-code/testing'

import { documentText, frameFoot, framed, framedWidth, INDENT, layout, rowText, RULE, withinBudget, wrap } from './viewport-layout'

test('wrap breaks at words, splits a too-long word, keeps an empty line', () => {
  expect(wrap('the quick brown fox', 9)).toEqual(['the quick', 'brown fox'])
  expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij'])
  expect(wrap('', 10)).toEqual([''])
  expect(wrap('• one two three', 8, '  ')).toEqual(['• one', '  two', '  three'])
  for (const row of wrap('a long sentence that keeps going and going', 7)) expect(row.length).toBeLessThanOrEqual(7)
})

test('code is numbered and cut, never wrapped', () => {
  const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1} ${'x'.repeat(30)}`)
  const { rows, gutterWidth } = layout({ title: 'f.ts', sections: [{ mode: 'code', body: lines.join('\n') }] }, 20)
  expect(gutterWidth).toBe(2)
  expect(rows).toHaveLength(12)
  expect(rows[0]?.gutter).toBe('1')
  for (const row of rows) expect(rowText(row, gutterWidth).length).toBeLessThanOrEqual(20)
  expect(rowText(rows[0]!, gutterWidth)).toBe(' 1 │ line 1 xxxxxxxx')
})

test('Windows line ends break lines like plain ones and never reach a row', () => {
  for (const mode of ['code', 'text', 'markdown'] as const) {
    const { rows } = layout({ title: 'f', sections: [{ mode, body: 'one\r\ntwo' }] }, 40)
    expect(rows.map(row => row.text)).toEqual(['one', 'two'])
  }
})

test('text wraps to the width and has no gutter when nothing is code', () => {
  const { rows, gutterWidth } = layout({ title: 't', sections: [{ mode: 'text', body: 'one two three four five six' }] }, 10)
  expect(gutterWidth).toBe(0)
  expect(rows.map(row => row.text)).toEqual(['one two', 'three four', 'five six'])
})

test('markdown styles headings, bullets, quotes and fences', () => {
  const body = ['# Title', '- first item here', '> quoted', '```', '# not a heading', '```', 'plain'].join('\n')
  const { rows } = layout({ title: 'm', sections: [{ mode: 'markdown', body }] }, 12)
  expect(rows[0]).toEqual({ gutter: '', text: 'Title', style: 'heading' })
  expect(rows.slice(1, 3).map(row => row.text)).toEqual(['• first item', '  here'])
  expect(rows[3]).toMatchObject({ text: '> quoted', style: 'dim' })
  // Inside the fence a "#" line is code, not a heading.
  expect(rows[5]).toMatchObject({ text: '# not a head', style: 'dim' })
  expect(rows.at(-1)).toEqual({ gutter: '', text: 'plain' })
})

test('sections share one gutter; headings bold; an empty body says so', () => {
  const { rows, gutterWidth } = layout({
    title: 'step',
    sections: [
      { heading: 'response', mode: 'markdown', body: 'done' },
      { heading: 'Read', mode: 'code', body: 'a\nb' },
      { heading: 'Bash', mode: 'code', body: '' },
    ],
  }, 40)
  expect(gutterWidth).toBe(1)
  expect(rows.map(row => rowText(row, gutterWidth))).toEqual([
    '  │ response', '  │ done', '  │ Read', '1 │ a', '2 │ b', '  │ Bash', '  │ (empty)',
  ])
  expect(rows.filter(row => row.style === 'heading').map(row => row.text)).toEqual(['response', 'Read', 'Bash'])
})

test('an unmeasured width (0) lays out at 80 columns', () => {
  const { rows } = layout({ title: 't', sections: [{ mode: 'text', body: 'x'.repeat(100) }] }, 0)
  expect(rows.map(row => row.text.length)).toEqual([80, 20])
})

test('the copy text is the document as written, not as laid out', () => {
  const document = { title: 't', sections: [{ heading: 'h', mode: 'text' as const, body: 'a long line' }, { mode: 'code' as const, body: 'x' }] }
  expect(documentText(document)).toBe('h\na long line\n\nx')
})

test('a budget keeps the leading rows whose text, plus a cost per row, fits', () => {
  const rows = Array.from({ length: 10 }, (_, index) => ({ gutter: String(index + 1), text: 'x'.repeat(8) }))
  // Each row costs its drawn text (gutter, " │ ", text) plus the row cost.
  const each = rowText(rows[0]!, 1).length + 4
  expect(withinBudget(rows, 1, { chars: each * 3, rows: 100, rowCost: 4 })).toHaveLength(3)
  expect(withinBudget(rows, 1, { chars: 1_000_000, rows: 5, rowCost: 4 })).toHaveLength(5) // the row cap
  expect(withinBudget(rows, 1, { chars: 1_000_000, rows: 100, rowCost: 4 })).toHaveLength(10) // all fit
})

test('code rows keep their whole line for panning, cut or not; wrapped text carries none', () => {
  const body = ['short', `long ${'x'.repeat(40)}`].join('\n')
  const { rows, textWidth } = layout({ title: 'f', sections: [{ mode: 'code', body }, { mode: 'text', body: 'a b c d e f g h i j k l m n o p' }] }, 20)
  expect(textWidth).toBe(20 - 1 - 3) // gutter of 1 digit and " │ "
  expect(rows[0]?.full).toBe('short')
  expect(rows[1]?.full).toBe(`long ${'x'.repeat(40)}`)
  expect(rows[1]?.text).toBe(`long ${'x'.repeat(40)}`.slice(0, textWidth))
  for (const row of rows.slice(2)) expect(row.full).toBeUndefined()
})

test('a framed row loses the indent and the rule to the frame; an unmeasured width stays unmeasured (T21, T28)', () => {
  expect(framedWidth(100)).toBe(100 - INDENT - RULE.length) // a viewport in a pane, indented under its row
  expect(framedWidth(100, 0)).toBe(100 - RULE.length) //       the pop-out: no row above it to indent under
  expect(framedWidth(0)).toBe(0) //                             layout's own fallback width then applies
  expect(framedWidth(3)).toBe(1) //                             never below one column
  expect(framed('text')).toBe('│ text')
  expect(frameFoot(5)).toBe('└────')
  // Laid out to the framed width, every framed row fits the region it is drawn in.
  const region = 40 - INDENT
  const { rows, gutterWidth } = layout({ title: 't', sections: [{ mode: 'text', body: 'word '.repeat(60) }] }, framedWidth(40))
  for (const row of rows) expect(framed(rowText(row, gutterWidth)).length).toBeLessThanOrEqual(region)
})
