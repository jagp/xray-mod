import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'

import { cutAtEnd, stepRows, stepSections } from './step-content'

const row = (fields: Partial<SessionMessage> & Pick<SessionMessage, 'role'>): SessionMessage => ({ text: '', toolUses: [], ...fields })

// One step's rows: the response with a Read call, then the result row the
// Read set off, then a skill body (a context row).
const RESPONSE = row({
  role: 'assistant',
  text: 'Reading **the plan**.',
  toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: { file_path: 'docs/PLAN.md' }, text: 'line one\nline two' }],
})
const RESULT = row({ role: 'user', toolResults: [{ tool_use_id: 'r1', text: 'line one\nline two' } as never] })
const BODY = row({ role: 'user', text: 'Base directory for this skill: …' })

test("a step's rows are those after its start, less those after its end", () => {
  const later = row({ role: 'assistant', text: 'the next step' })
  expect(stepRows([RESPONSE, RESULT, later], [later])).toEqual([RESPONSE, RESULT])
  // No end yet (a running step): everything since its start.
  expect(stepRows([RESPONSE, RESULT])).toEqual([RESPONSE, RESULT])
  // More after the end than after the start (an anchor moved): nothing.
  expect(stepRows([RESPONSE], [RESPONSE, RESULT])).toEqual([])
})

test("a listed end anchor cuts the step there, so rows stored later don't shift it", () => {
  const end = row({ role: 'user', uuid: 'end', toolResults: [{ tool_use_id: 'r1', text: 'x' } as never] })
  const later = row({ role: 'assistant', uuid: 'later', text: 'the next step' })
  expect(cutAtEnd([RESPONSE, end, later], 'end')).toEqual([RESPONSE, end])
  // The end anchor not listed (or rows without uuids): no cut, the caller
  // falls back to stepRows' length subtraction.
  expect(cutAtEnd([RESPONSE, later], 'end')).toBeUndefined()
})

test('the response, each call\'s input and result, then context rows; results not twice', () => {
  const sections = stepSections([RESPONSE, RESULT, BODY])
  expect(sections.map(one => [one.heading, one.mode])).toEqual([
    ['response', 'markdown'],
    ['Read · input', 'code'],
    ['Read · result', 'code'],
    ['context', 'text'],
  ])
  expect(sections[1]?.body).toBe('{\n  "file_path": "docs/PLAN.md"\n}')
  expect(sections[2]?.body).toBe('line one\nline two')
})

test('an errored call says so; a call in flight has no result yet', () => {
  const sections = stepSections([
    row({ role: 'assistant', toolUses: [
      { tool_use_id: 'b1', tool: 'Bash', input: { command: 'false' }, text: 'exit 1', isError: true },
      { tool_use_id: 'b2', tool: 'Bash', input: { command: 'sleep 9' } },
    ] }),
  ])
  expect(sections.map(one => one.heading)).toEqual(['Bash · input', 'Bash · error', 'Bash · input', 'Bash · result'])
  expect(sections[3]?.body).toBe('(no result yet)')
})

test('a step with nothing to show draws one empty section', () => {
  expect(stepSections([])).toEqual([{ mode: 'text', body: '' }])
  expect(stepSections([RESULT])).toEqual([{ mode: 'text', body: '' }])
})
