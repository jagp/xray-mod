import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'

import { apiUserTexts, listingLine, skillDocument, skillRuns, UNRUN_LISTED, UNRUN_UNLISTED, userTexts } from './skill-content'

const row = (fields: Partial<SessionMessage> & Pick<SessionMessage, 'role'>): SessionMessage => ({ text: '', toolUses: [], ...fields })

// A Skill call as the transcript keeps it: the call, its result row, then
// the skill's body in a row of its own.
const call = (id: string, skill: string, args?: string) =>
  ({ tool_use_id: id, tool: 'Skill', input: { skill, ...(args ? { args } : {}) }, text: `Launching skill: ${skill}` })
const resultRow = (id: string) => row({ role: 'user', toolResults: [{ tool_use_id: id, text: 'Launching skill' } as never] })
const bodyRow = (text: string) => row({ role: 'user', text })

const LISTING = row({ role: 'user', text: 'The following skills are available:\n- commit: Create a git commit\n- plan: Break work into tasks' })

test("a skill's runs pair each call with the body row after it, by position", () => {
  const rows = [
    LISTING,
    row({ role: 'assistant', toolUses: [call('a', 'commit', '-m fix'), call('b', 'plan')] }),
    resultRow('a'),
    resultRow('b'),
    bodyRow('# Commit body'),
    bodyRow('# Plan body'),
    row({ role: 'assistant', text: 'done' }),
    bodyRow('the person types on'), // after the next assistant row: no body of theirs
  ]
  expect(skillRuns(rows, 'commit')).toEqual([{ args: '-m fix', result: 'Launching skill: commit', body: '# Commit body' }])
  expect(skillRuns(rows, 'plan')).toEqual([{ result: 'Launching skill: plan', body: '# Plan body' }])
  expect(skillRuns(rows, 'other')).toEqual([])
})

test('a call with no row after it has no body; a call still running has no result', () => {
  const running = { tool_use_id: 'a', tool: 'Skill', input: { skill: 'commit' } }
  expect(skillRuns([row({ role: 'assistant', toolUses: [running] })], 'commit')).toEqual([{ result: '(no result yet)', body: undefined }])
})

test("the listing line is the newest listing's '- name: …' line, without its dash", () => {
  const newer = row({ role: 'user', text: '- commit: Create a commit, now with hooks' })
  expect(listingLine(userTexts([LISTING]), 'commit')).toBe('commit: Create a git commit')
  expect(listingLine(userTexts([LISTING, newer]), 'commit')).toBe('commit: Create a commit, now with hooks')
  // A name that only starts another's ("plan" vs "planner") doesn't match.
  expect(listingLine(userTexts([row({ role: 'user', text: '- planner: x' })]), 'plan')).toBeUndefined()
  // An assistant row's text is no listing.
  expect(listingLine(userTexts([row({ role: 'assistant', text: '- commit: said by the model' })]), 'commit')).toBeUndefined()
})

test('the listing is found in the API form, where the reminders are (T29)', () => {
  const api = [
    { role: 'user', content: [{ type: 'text', text: 'hello' }, { type: 'text', text: '<system-reminder>\nThe following skills are available:\n- small-business:tax-prep: Prepares tax materials\n</system-reminder>' }] },
    { role: 'assistant', content: [{ type: 'text', text: '- small-business:tax-prep: not a listing' }] },
    { role: 'user', content: [{ type: 'tool_result', content: 'x' }] },
  ]
  expect(apiUserTexts(api)).toHaveLength(2) // the user's text blocks, nothing else
  const document = skillDocument('small-business:tax-prep', [], apiUserTexts(api))
  expect(document.sections.map(one => one.body)).toEqual(['small-business:tax-prep: Prepares tax materials', UNRUN_LISTED])
  // Neither form lists it: the note says what the number is, and why no line shows.
  expect(skillDocument('other', [], apiUserTexts(api)).sections.map(one => one.body)).toEqual([UNRUN_UNLISTED])
})

test("the document: its listing, then each run's args, result and body, numbered", () => {
  const rows = [LISTING, row({ role: 'assistant', toolUses: [call('a', 'commit', '-m fix')] }), resultRow('a'), bodyRow('# Commit body')]
  const document = skillDocument('commit', rows)
  expect(document.title).toBe('commit') // one run: no order to tell (T27)
  // Two runs: the title says they run oldest first, run 1 the oldest.
  const twice = [...rows, row({ role: 'assistant', toolUses: [call('b', 'commit')] }), resultRow('b'), bodyRow('# Commit body')]
  expect(skillDocument('commit', twice).title).toBe('commit · oldest first')
  expect(document.sections.map(one => [one.heading, one.mode])).toEqual([
    ['listing', 'text'],
    ['run 1 · args', 'code'],
    ['run 1 · result', 'code'],
    ['run 1 · body', 'markdown'],
  ])
  // Never run: the listing, and a line saying so.
  expect(skillDocument('plan', [LISTING]).sections.map(one => one.body)).toEqual(['plan: Break work into tasks', UNRUN_LISTED])
})
