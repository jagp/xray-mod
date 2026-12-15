import { expect, test } from 'claude-code/testing'
import type { SessionMessage, ToolInfo, ToolUseSummary } from 'claude-code'

import { CALLS_SHOWN, rowCalls, rowTools, toolDocument, wireNames } from './tool-content'

const row = (fields: Partial<SessionMessage> & Pick<SessionMessage, 'role'>): SessionMessage => ({ text: '', toolUses: [], ...fields })
const use = (id: string, tool: string, text?: string): ToolUseSummary => ({ tool_use_id: id, tool, input: { id }, ...(text ? { text } : {}) })
const listed = (name: string, mcp = false): ToolInfo => ({ name, description: `${name} does things`, mcp })

// /mcp lists the server as "claude.ai Todoist"; it calls as claude_ai_Todoist.
const SERVERS = { claude_ai_Todoist: 'claude.ai Todoist' }

test("a row's names: its label, and for an MCP server every wire name mapped to it", () => {
  expect([...wireNames('mcp', 'claude.ai Todoist', SERVERS)].sort()).toEqual(['claude.ai Todoist', 'claude_ai_Todoist'])
  expect([...wireNames('tool', 'Bash', SERVERS)]).toEqual(['Bash'])
})

test("a row's calls and tools are those the tally files under its names", () => {
  const rows = [
    row({ role: 'assistant', toolUses: [use('a', 'mcp__claude_ai_Todoist__find-tasks'), use('b', 'Bash'), use('c', 'mcp__linear__create')] }),
    row({ role: 'user', toolResults: [] }),
    row({ role: 'assistant', toolUses: [use('d', 'Bash')] }),
  ]
  const todoist = wireNames('mcp', 'claude.ai Todoist', SERVERS)
  expect(rowCalls(rows, 'mcp', todoist).map(one => one.tool_use_id)).toEqual(['a'])
  expect(rowCalls(rows, 'tool', new Set(['Bash'])).map(one => one.tool_use_id)).toEqual(['b', 'd'])
  // A server's name never matches a built-in of the same name, or the reverse.
  expect(rowCalls(rows, 'tool', new Set(['linear']))).toEqual([])

  const tools = [listed('Bash'), listed('mcp__claude_ai_Todoist__find-tasks', true), listed('mcp__claude_ai_Todoist__add-tasks', true)]
  expect(rowTools(tools, 'mcp', todoist).map(one => one.name)).toEqual(['mcp__claude_ai_Todoist__find-tasks', 'mcp__claude_ai_Todoist__add-tasks'])
  expect(rowTools(tools, 'tool', new Set(['Bash'])).map(one => one.name)).toEqual(['Bash'])
})

test('the document: calls newest first, numbered from the first, then what the tools say', () => {
  const calls = [use('a', 'mcp__claude_ai_Todoist__find-tasks', 'found'), use('b', 'mcp__claude_ai_Todoist__add-tasks')]
  const document = toolDocument('claude.ai Todoist', 'mcp', calls, [listed('mcp__claude_ai_Todoist__find-tasks', true)])
  expect(document.title).toBe('claude.ai Todoist · newest first') // more than one call: its order (T27)
  expect(document.sections.map(one => [one.heading, one.body])).toEqual([
    ['call 2 · add-tasks · input', '{\n  "id": "b"\n}'],
    ['call 2 · add-tasks · result', '(no result yet)'],
    ['call 1 · find-tasks · input', '{\n  "id": "a"\n}'],
    ['call 1 · find-tasks · result', 'found'],
    ['about · find-tasks', 'mcp__claude_ai_Todoist__find-tasks does things'],
  ])
  // A built-in: its headings leave its name out (the row names it).
  expect(toolDocument('Bash', 'tool', [use('a', 'Bash', 'ok')], [listed('Bash')]).sections.map(one => one.heading))
    .toEqual(['call 1 · input', 'call 1 · result', 'about'])
})

test('past CALLS_SHOWN calls the older ones are counted; none, a line says so', () => {
  const many = Array.from({ length: CALLS_SHOWN + 3 }, (_, index) => use(`c${index}`, 'Read', 'x'))
  const sections = toolDocument('Read', 'tool', many, []).sections
  expect(sections[0]?.heading).toBe(`call ${CALLS_SHOWN + 3} · input`)
  expect(sections.at(-1)?.body).toBe('3 older calls not shown.')
  expect(toolDocument('linear', 'mcp', [], []).sections.map(one => one.body)).toEqual(['No call in the main transcript.'])
  expect(toolDocument('Read', 'tool', many.slice(0, 1), []).title).toBe('Read') // one call: no order to tell (T27)
})
