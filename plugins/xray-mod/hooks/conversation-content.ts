// conversation-content.ts: a Conversation row's own texts, as a viewport
// document (T20; owner, 2026-12-15: expand "each element under conversation
// (prompt/assistant/hook context/notices/etc) so they can be expanded and
// inspected the same way as memory").
//
// Why the texts are kept as they arrive rather than read back later: the
// rows form of the transcript ($.session.messages()) names no door, so a
// prompt, a hook's context, a skill's body and a notice all read back as
// "a user row with text"; and the API form folds reminders into the
// messages around them. The session.append hook is the one place that knows
// which row went where: the same classify() that files a row's chars under
// its Conversation item (attribution.ts) files its text here
// (register.tsx#keepSpoken).
//
// What is kept, per Conversation item (its table label: "prompt",
// "assistant text", "hook hook-context", ...):
//   - the newest KEPT texts, each cut at KEPT_CHARS, in module memory: a
//     reload empties it (the document then says so), and nothing long goes
//     into $.state
//   - each with a sequence number, so a compaction drops exactly those that
//     came before it, as the tally is rebased (contributions.ts#rebaseTally)
//
// Pure: no engine calls, unit-tested in conversation-content.test.ts.

import type { Section, ViewDocument } from './viewport-layout'
import { newestFirst } from './viewport-layout'

export const KEPT = 20
export const KEPT_CHARS = 8_000

// One kept text: when it arrived (a running sequence), and what it said,
// `cut` when KEPT_CHARS stopped it short.
export type Spoken = { seq: number; text: string; cut?: true }

// A row's text as the tally counts it (attribution.ts#toRow): its text and
// thinking blocks, joined a line apart; images and tool traffic left out.
export const textOf = (content: readonly { type: string; [key: string]: unknown }[]): string =>
  content
    .flatMap(block => (block.type === 'text' ? [String(block.text ?? '')] : block.type === 'thinking' ? [String(block.thinking ?? '')] : []))
    .join('\n')

// `list` with `text` added at the end, cut to KEPT_CHARS; only the newest
// KEPT stay.
export const keep = (list: readonly Spoken[], seq: number, text: string): Spoken[] => {
  const entry: Spoken = text.length > KEPT_CHARS ? { seq, text: text.slice(0, KEPT_CHARS), cut: true } : { seq, text }

  return [...list, entry].slice(-KEPT)
}

// After a compaction that stands: only what arrived after `seq`, the last
// number given out before it began.
export const sinceSeq = (list: readonly Spoken[], seq: number): Spoken[] => list.filter(entry => entry.seq > seq)

// The item's document:
//   1. titled by the row's label, and its order when there is one to tell
//   2. each kept text, newest first, numbered by its place among those kept
//      (1 the oldest); the model's own words as markdown, the rest as text;
//      a cut one ends with a note saying so
//   3. a closing note: what is kept, and where the rest is
//   4. nothing kept: a line saying why that can be
export const conversationDocument = (label: string, entries: readonly Spoken[]): ViewDocument => {
  const mode = label === 'assistant text' ? 'markdown' : 'text'
  const sections: Section[] = [...entries].reverse().map((entry, index): Section => ({ //   2
    heading: `${entries.length - index}`,
    mode,
    body: entry.cut ? `${entry.text}\n(cut at ${KEPT_CHARS} characters)` : entry.text,
  }))
  const note = entries.length === 0
    ? 'Nothing kept yet: texts are kept as they arrive, from when xray-mod last loaded.' //        4
    : `The newest ${KEPT} at most are kept, from when xray-mod last loaded; the Messages tab reads the transcript itself.` // 3

  return { title: entries.length > 1 ? newestFirst(label) : label, sections: [...sections, { mode: 'text', body: note }] } // 1
}
