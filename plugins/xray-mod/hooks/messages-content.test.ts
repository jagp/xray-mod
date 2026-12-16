import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'

import { MESSAGES_READ, messagesDocument } from './messages-content'

const row = (fields: Partial<SessionMessage> & Pick<SessionMessage, 'role'>): SessionMessage => ({ text: '', toolUses: [], ...fields })

test('the transcript reads oldest first: a prompt, the response, its call', () => {
  const document = messagesDocument([
    row({ role: 'user', text: 'list the files' }),
    row({ role: 'assistant', text: 'Listing.', toolUses: [{ tool_use_id: 'a', tool: 'Bash', input: { command: 'ls' }, text: 'x.ts' }] }),
  ])
  expect(document.title).toBe('transcript · oldest first') // its order (T27)
  expect(document.sections.map(one => one.heading)).toEqual(['context', 'response', 'Bash · input', 'Bash · result'])
})

test('a full read says it is the newest rows; none yet says so', () => {
  const full = Array.from({ length: MESSAGES_READ }, () => row({ role: 'user', text: 'hi' }))
  expect(messagesDocument(full).title).toBe(`transcript · oldest first · last ${MESSAGES_READ}`) // the order first: a narrow bar cuts the end
  expect(messagesDocument([]).sections.map(one => one.body)).toEqual(['No messages yet.'])
  expect(messagesDocument([]).title).toBe('transcript') // nothing to order
})
