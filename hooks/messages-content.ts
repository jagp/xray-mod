// messages-content.ts: the main transcript's newest rows as a viewport
// document (T12, the Messages tab).
//
// The tab shows one viewport that follows the conversation as it grows
// (viewport-model.ts#FOLLOWING): read with $.session.messages({ last:
// MESSAGES_READ }) in register.tsx#readMessages, laid out again whenever a
// new main-transcript row is stored (the attribution state's lastUuid).
// Each row draws as a step's rows do (step-content.ts#stepSections): the model's
// text as markdown, each tool call's input and result as code, any other
// user text as text.
//
// Pure: no engine calls, unit-tested in messages-content.test.ts.

import type { SessionMessage } from 'claude-code'

import { stepSections } from './step-content'
import { oldestFirst } from './viewport-layout'
import type { ViewDocument } from './viewport-layout'

// The newest rows one read takes. Every new row lays the document out again,
// each tool result whole, so the tab shows a recent stretch, not the session:
// a step's own viewport (Turns tab) reaches further back.
export const MESSAGES_READ = 60

// The rows as a document, oldest first (the end is the newest, where a
// following viewport stands):
//   1. titled by the order its rows run in (oldest first, T27), then, for
//      a full read, how many it holds ("last 60")
//   2. no rows yet: a line saying so
//   3. else each row's sections
export const messagesDocument = (rows: readonly SessionMessage[]): ViewDocument => {
  // The order before the count: a narrow title bar cuts from the end (review, T27).
  const ordered = rows.length > 1 ? oldestFirst('transcript') : 'transcript'
  const title = rows.length >= MESSAGES_READ ? `${ordered} · last ${MESSAGES_READ}` : ordered //            1 (its order: T27)
  if (rows.length === 0) return { title, sections: [{ mode: 'text', body: 'No messages yet.' }] } //       2

  return { title, sections: stepSections(rows) } //                                                       3
}
