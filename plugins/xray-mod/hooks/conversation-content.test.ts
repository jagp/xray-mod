import { expect, test } from 'claude-code/testing'

import { conversationDocument, KEPT, KEPT_CHARS, keep, sinceSeq, textOf } from './conversation-content'

test("a row's text is its text and thinking blocks, as the tally counts it", () => {
  expect(textOf([{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'hello' }, { type: 'tool_use', id: 'x' }, { type: 'image' }])).toBe('hm\nhello')
  expect(textOf([{ type: 'tool_result', content: 'x' }])).toBe('')
})

test('only the newest KEPT are kept, each cut at KEPT_CHARS', () => {
  let list = keep([], 1, 'x'.repeat(KEPT_CHARS + 5))
  expect(list[0]).toEqual({ seq: 1, text: 'x'.repeat(KEPT_CHARS), cut: true })
  for (let seq = 2; seq <= KEPT + 3; seq += 1) list = keep(list, seq, `text ${seq}`)
  expect(list).toHaveLength(KEPT)
  expect(list[0]?.seq).toBe(4) // the three oldest gone
  expect(list.at(-1)).toEqual({ seq: KEPT + 3, text: `text ${KEPT + 3}` })
})

test('after a compaction only what came after it stays', () => {
  const list = [{ seq: 3, text: 'a' }, { seq: 7, text: 'b' }, { seq: 9, text: 'c' }]
  expect(sinceSeq(list, 7).map(one => one.text)).toEqual(['c'])
})

test('the document: newest first, numbered from the oldest; the model as markdown; a note on what is kept', () => {
  const document = conversationDocument('assistant text', [{ seq: 1, text: 'first' }, { seq: 2, text: 'second', cut: true }])
  expect(document.title).toBe('assistant text · newest first')
  expect(document.sections.map(one => [one.heading, one.mode, one.body])).toEqual([
    ['2', 'markdown', `second\n(cut at ${KEPT_CHARS} characters)`],
    ['1', 'markdown', 'first'],
    [undefined, 'text', `The newest ${KEPT} at most are kept, from when xray-mod last loaded; the Messages tab reads the transcript itself.`],
  ])
  const prompt = conversationDocument('prompt', [{ seq: 1, text: 'go' }])
  expect(prompt.title).toBe('prompt') // one: no order to tell
  expect(prompt.sections[0]?.mode).toBe('text')
  expect(conversationDocument('prompt', []).sections.map(one => one.body)).toEqual(['Nothing kept yet: texts are kept as they arrive, from when xray-mod last loaded.'])
})
