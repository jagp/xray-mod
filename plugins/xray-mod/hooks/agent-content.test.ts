import { expect, test } from 'claude-code/testing'
import type { AgentInfo } from 'claude-code'

import { AGENTS_SHOWN, agentDocument, definitionPaths } from './agent-content'

const agent = (id: string, startTime: number, fields: Partial<AgentInfo> = {}): AgentInfo =>
  ({ id, type: 'Explore', description: 'find it', status: 'running', kind: 'local_agent', taskStatus: 'running', label: `${id} is reading`, startTime, cwd: '/repo', tokenCount: 1200, tokenSamples: [], ...fields }) as AgentInfo

test("the definition is looked for where its source says, and not for a plugin's", () => {
  expect(definitionPaths('projectSettings', 'reviewer', '/repo/', '/home/me')).toEqual(['/repo/.claude/agents/reviewer.md'])
  expect(definitionPaths('userSettings', 'reviewer', '/repo', 'C:\\Users\\me')).toEqual(['C:\\Users\\me/.claude/agents/reviewer.md'])
  expect(definitionPaths('plugin', 'reviewer', '/repo', '/home/me')).toEqual([])
  expect(definitionPaths('userSettings', 'reviewer', '/repo', undefined)).toEqual([])
})

test("an agent's own rows run newest first, each row's sections in their order (T30)", () => {
  const document = agentDocument('Explore', [{
    info: agent('a1', 1),
    rows: [
      { role: 'assistant', text: 'Looking.', toolUses: [] },
      { role: 'assistant', text: 'Found it.', toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { file_path: 'a.ts' }, text: 'body' }] },
    ],
  }], undefined)
  expect(document.title).toBe('Explore · newest first') // one agent, two rows: the order is said
  expect(document.sections.map(one => [one.heading, one.body])).toEqual([
    ['a1 · running · 1200 tokens', 'a1 is reading'],
    ['response', 'Found it.'],
    ['Read · input', JSON.stringify({ file_path: 'a.ts' }, null, 2)],
    ['Read · result', 'body'],
    ['response', 'Looking.'],
    [undefined, 'No definition file found (a plugin agent is not looked for).'],
  ])
  expect(agentDocument('Explore', [{ info: agent('a1', 1), rows: [{ role: 'assistant', text: 'Hi.', toolUses: [] }] }], undefined).title)
    .toBe('Explore') // one agent, one row: no order to say
  const callAndResult = agentDocument('Explore', [{ info: agent('a1', 1), rows: [
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Read', input: {}, text: 'body' }] },
    { role: 'user', text: 'body', toolUses: [], toolResults: [{ tool_use_id: 't1' }] } as never,
  ] }], undefined)
  expect(callAndResult.title).toBe('Explore') // a call and the row carrying its result: one entry
  const withEmpty = agentDocument('Explore', [{ info: agent('a1', 1), rows: [
    { role: 'assistant', text: ' ', toolUses: [] },
    { role: 'assistant', text: 'Done.', toolUses: [] },
  ] }], undefined)
  expect(withEmpty.title).toBe('Explore') // a row that draws nothing is no entry
})

test('agents newest first: a status, what it is doing, then its conversation; the definition last', () => {
  const document = agentDocument('Explore', [
    { info: agent('a1', 1, { name: 'first', model: 'm' }), rows: [{ role: 'assistant', text: 'Found it.', toolUses: [] }] },
    { info: agent('a2', 2, { status: 'completed' }), rows: undefined },
  ], { path: '/repo/.claude/agents/Explore.md', text: '# Explore' })
  expect(document.title).toBe('Explore · newest first') // more than one agent: its order (T27)
  expect(document.sections.map(one => [one.heading, one.body])).toEqual([
    ['a2 · completed · 1200 tokens', 'a2 is reading'],
    [undefined, "Can't read its conversation."],
    ['first · running · 1200 tokens · m', 'a1 is reading'],
    ['response', 'Found it.'],
    ['definition · /repo/.claude/agents/Explore.md', '# Explore'],
  ])
})

test('past AGENTS_SHOWN the older are counted; none listed and no file, lines say so', () => {
  const many = Array.from({ length: AGENTS_SHOWN + 2 }, (_, index) => ({ info: agent(`a${index}`, index), rows: [] }))
  const bodies = agentDocument('Explore', many, undefined).sections.map(one => one.body)
  expect(bodies).toContain('2 older agents not shown.')
  expect(agentDocument('Explore', [], undefined).sections.map(one => one.body)).toEqual([
    'No agent of this type listed (an ended one is dropped after a while).',
    'No definition file found (a plugin agent is not looked for).',
  ])
})
