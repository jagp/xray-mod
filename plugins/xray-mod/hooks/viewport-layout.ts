// viewport-layout.ts: what a viewport shows, laid out into the rows it draws
// (T6). The hooks lay a document out once per width (viewport-host.ts keeps
// the result), then hand the Client (viewport.tsx) only the slice in view.
//
// A document is a title and a list of sections; each section has an optional
// heading and a body in one of three modes:
//   - code:     one row per source line, cut at the width (never wrapped),
//               numbered in the gutter
//   - text:     each line word-wrapped to the width, no gutter numbers
//   - markdown: wrapped like text, with light styling: "#" headings bold,
//               "-"/"*" bullets as "•" with a hanging indent, "```" fences
//               and quotes dim, fenced lines cut like code
// Every row is exactly one drawn row (cut or wrapped to fit), so the hooks'
// row math (viewport-model.ts#isOverViewport) holds.
//
// Pure: no engine calls, unit-tested in viewport-layout.test.ts.

export type Mode = 'text' | 'code' | 'markdown'

export type Section = { heading?: string; mode: Mode; body: string }

export type ViewDocument = { title: string; sections: Section[] }

// A list document's title with the order its entries run in (T27; owner,
// 2026-12-15: "no way to determine what order a child list appears, not
// even which end is newer vs older"). Words, not shading: they read the
// same on every surface, mobile's plain rows included.
export const newestFirst = (title: string): string => `${title} · newest first`
export const oldestFirst = (title: string): string => `${title} · oldest first`
// The Window table's items under a group run by size, not time (T33).
export const largestFirst = (title: string): string => `${title} · largest first`

// One drawn row: the gutter's text (a line number, or '' for none), the
// row's text, and how to draw it. A row that is cut rather than wrapped
// (code, a fenced line) also keeps its whole line in `full`, so the view
// can pan sideways along it (viewport-host.ts#sliceProps); `full` stays
// hook-side and never reaches the Client.
export type LineRow = { gutter: string; text: string; style?: 'heading' | 'dim'; full?: string }

// textWidth: the columns a row's text gets once the gutter is paid for.
export type Layout = { rows: LineRow[]; gutterWidth: number; textWidth: number }

// What a row costs past the gutter's digits: " │ " between gutter and text.
export const GUTTER_GAP = 3
// The width used before the surface has measured one (0 columns).
const FALLBACK_WIDTH = 80
const EMPTY = '(empty)'

const cut = (line: string, width: number) => line.slice(0, width)

// A cut row: the part that fits, and the whole line to pan along.
const cutRow = (line: string, width: number): Pick<LineRow, 'text' | 'full'> => ({ text: cut(line, width), full: line })

// Word-wrap one line to `width`: greedy by words, a word longer than the
// width broken across rows. Continuation rows start with `indent`; an empty
// line stays one empty row.
export const wrap = (line: string, width: number, indent = ''): string[] => {
  if (line.length <= width) return [line]
  const rows: string[] = []
  let current = ''
  for (const word of line.split(/(\s+)/)) {
    const room = width - current.length
    if (word.length <= room) {
      current += word
      continue
    }
    if (current.trim() !== '') rows.push(current.trimEnd())
    current = rows.length > 0 ? indent : ''
    let rest = word.trimStart()
    while (current.length + rest.length > width) {
      const take = Math.max(1, width - current.length)
      rows.push(current + rest.slice(0, take))
      rest = rest.slice(take)
      current = indent
    }
    current += rest
  }
  if (current.trim() !== '' || rows.length === 0) rows.push(current.trimEnd())

  return rows
}

// Markdown lines as rows (the markdown mode, above). `isFenced` carries over
// line to line: inside a ``` fence every line is cut, dim, unstyled.
const markdownRows = (lines: string[], width: number): LineRow[] => {
  let isFenced = false
  return lines.flatMap((line): LineRow[] => {
    if (/^\s*```/.test(line)) {
      isFenced = !isFenced
      return [{ gutter: '', ...cutRow(line, width), style: 'dim' }]
    }
    if (isFenced) return [{ gutter: '', ...cutRow(line, width), style: 'dim' }]
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) return wrap(heading[1] ?? '', width).map(text => ({ gutter: '', text, style: 'heading' }))
    const bullet = /^(\s*)[-*]\s+(.*)$/.exec(line)
    if (bullet) {
      const lead = `${bullet[1] ?? ''}• `
      return wrap(`${lead}${bullet[2] ?? ''}`, width, ' '.repeat(lead.length)).map(text => ({ gutter: '', text }))
    }
    if (/^\s*>/.test(line)) return wrap(line, width).map(text => ({ gutter: '', text, style: 'dim' }))

    return wrap(line, width).map(text => ({ gutter: '', text }))
  })
}

// Lay a document out at `width` columns:
//   1. the gutter is as wide as the largest line number of any code
//      section (0, and no gutter at all, when there is none)
//   2. text gets what is left after the gutter and its " │ "
//   3. each section: its heading (bold), then its body by mode; an empty
//      body shows a dim "(empty)"
// A line break, Unix or Windows.
const LINE_END = /\r?\n/

export const layout = (document: ViewDocument, width: number): Layout => {
  const columns = width > 0 ? width : FALLBACK_WIDTH
  const longest = Math.max(0, ...document.sections.filter(one => one.mode === 'code').map(one => one.body.split(LINE_END).length))
  const gutterWidth = longest > 0 ? String(longest).length : 0 //                     1
  const textWidth = Math.max(1, columns - (gutterWidth > 0 ? gutterWidth + GUTTER_GAP : 0)) // 2

  const rows = document.sections.flatMap((section): LineRow[] => { //                3
    const head: LineRow[] = section.heading ? [{ gutter: '', text: cut(section.heading, textWidth), style: 'heading' }] : []
    if (section.body.trim() === '') return [...head, { gutter: '', text: EMPTY, style: 'dim' }]
    const lines = section.body.replace(/\t/g, '  ').split(LINE_END) // a Windows "\r\n" too: no "\r" reaches a row
    const body: LineRow[] =
      section.mode === 'code' ? lines.map((line, index) => ({ gutter: String(index + 1), ...cutRow(line, textWidth) }))
      : section.mode === 'markdown' ? markdownRows(lines, textWidth)
      : lines.flatMap(line => wrap(line, textWidth).map(text => ({ gutter: '', text })))

    return [...head, ...body]
  })

  return { rows, gutterWidth, textWidth }
}

// The document as plain text, for the copy control: each heading, then its
// body as written (not as laid out).
export const documentText = (document: ViewDocument): string =>
  document.sections.map(section => [section.heading, section.body].filter(part => part !== undefined).join('\n')).join('\n\n')

// The leading rows that fit a budget: at most `rows` of them, and together
// at most `chars` characters, each row counted as its drawn text plus
// `rowCost` (what one Text row adds to a serialized tree: its type, key and
// style props, with room for the frame's rule: framed). A pane that draws a whole document keeps inside the
// engine's tree bounds this way (register.tsx, the pop-out).
export const withinBudget = (
  rows: readonly LineRow[],
  gutterWidth: number,
  budget: { chars: number; rows: number; rowCost: number },
): LineRow[] => {
  let spent = 0
  let count = 0
  while (count < rows.length && count < budget.rows) {
    const cost = rowText(rows[count]!, gutterWidth).length + budget.rowCost
    if (spent + cost > budget.chars) break
    spent += cost
    count += 1
  }

  return rows.slice(0, count)
}

// The frame every viewport draws its body in (T21, T28; owner, 2026-12-15:
// "it's not clear where the mod's chrome ends and the file contents begin"):
//   ▾ output.md  1–12/128  [open] [copy]   the title row
//   │ A WebFetch of a 57.3KB docs page…    each body row behind a rule
//   └─────────────────────────────────     a foot that closes it
// In the panes the whole viewport also sits INDENT columns in, under the row
// it opens from (register.tsx#drawViewport); the pop-out has no row above it
// and isn't indented. Both cost columns the text no longer gets, so a
// document is laid out to framedWidth (viewport-host.ts#laidOut), never to
// the pane's whole width: the Client cuts each row to its region, and a row
// laid out wider would lose its end.
export const INDENT = 2
export const RULE = '│ '

// The columns a framed body row's text gets out of `columns`: less the
// indent and the rule. 0 stays 0 (not measured yet: layout's fallback).
export const framedWidth = (columns: number, indent = INDENT): number =>
  columns > 0 ? Math.max(1, columns - indent - RULE.length) : 0

// A body row behind its rule, and the foot under the last one, `columns`
// wide (the region the viewport draws in).
export const framed = (text: string): string => `${RULE}${text}`
export const frameFoot = (columns: number): string => `└${'─'.repeat(Math.max(0, columns - 1))}`

// One row as the Client draws it: the gutter right-aligned and " │ " when
// the layout has a gutter, then the text.
export const rowText = (row: LineRow, gutterWidth: number): string =>
  gutterWidth > 0 ? `${row.gutter.padStart(gutterWidth)} │ ${row.text}` : row.text
