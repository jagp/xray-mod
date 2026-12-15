// step-content.ts: what one step of a turn added to the transcript, as a
// viewport document (T6, the Turns tab's drill-down deferred from T5b).
//
// Each step records two anchors in the ledger (ledger.ts): the uuid of the
// newest stored row when its request went out, and (through the next step's
// start, or the turn's end) the newest row when it was done. The rows between
// them are the step's own: its response and the tool results it set off.
//
// Reading them (register.tsx#readStep):
//   1. $.session.messages({ after: start }): every row since the step began
//   2. the end anchor listed among them: the step's rows run up to and
//      including it (cutAtEnd, below); rows stored since don't move the cut
//   3. not listed (an anchor the transcript no longer lists still anchors):
//      $.session.messages({ after: end }), every row since it was done, and
//      the step's rows are the first list less the second's length from its
//      tail (stepRows, below)
// A row the transcript has lost (compaction, rewind) answers { deny }.
//
// Pure: no engine calls, unit-tested in step-content.test.ts.

import type { SessionMessage, ToolUseSummary } from 'claude-code'

import type { Section, ViewDocument } from './viewport-layout'

// The step's own rows: those after its start, less those after its end.
// No end yet (the turn's last step, still running): everything since.
export const stepRows = (sinceStart: readonly SessionMessage[], sinceEnd?: readonly SessionMessage[]): SessionMessage[] =>
  sinceEnd === undefined ? [...sinceStart] : sinceStart.slice(0, Math.max(0, sinceStart.length - sinceEnd.length))

// The step's own rows when its end anchor is listed: every row up to and
// including that one. Undefined when it isn't (no row carries that uuid).
export const cutAtEnd = (sinceStart: readonly SessionMessage[], endUuid: string): SessionMessage[] | undefined => {
  const index = sinceStart.findIndex(row => row.uuid === endUuid)

  return index === -1 ? undefined : sinceStart.slice(0, index + 1)
}

// One tool call as two sections, each headed `<prefix> · …`: its input (JSON)
// and its result as the model read it, both as code; "error" in place of
// "result" when the tool reported one. Shared with tool-content.ts.
export const callSections = (use: ToolUseSummary, prefix: string): Section[] => [
  { heading: `${prefix} · input`, mode: 'code', body: JSON.stringify(use.input, null, 2) },
  { heading: `${prefix} · ${use.isError ? 'error' : 'result'}`, mode: 'code', body: use.text ?? '(no result yet)' },
]

// The rows as sections, in transcript order:
//   - an assistant row: its text as markdown ("response"), then for each
//     tool it called, the input (JSON) and the result as the model read it,
//     both as code; the results come from the call itself (ToolUseSummary),
//     so the user rows carrying them are skipped, not shown twice
//   - any other user row with text (a skill's body, a notice): as text
// A step whose rows hold none of these shows one empty section.
export const stepSections = (rows: readonly SessionMessage[]): Section[] => {
  const sections = rows.flatMap((row): Section[] => {
    if (row.role === 'assistant') {
      const said: Section[] = row.text.trim() ? [{ heading: 'response', mode: 'markdown', body: row.text }] : []
      const calls = row.toolUses.flatMap(use => callSections(use, use.tool))

      return [...said, ...calls]
    }
    if ((row.toolResults?.length ?? 0) > 0 || !row.text.trim()) return []

    return [{ heading: 'context', mode: 'text', body: row.text }]
  })

  return sections.length > 0 ? sections : [{ mode: 'text', body: '' }]
}

// A step's document, from its rows or from why there are none.
export const stepDocument = (title: string, rows: readonly SessionMessage[]): ViewDocument => ({
  title,
  sections: stepSections(rows),
})

export const noteDocument = (title: string, note: string): ViewDocument => ({
  title,
  sections: [{ mode: 'text', body: note }],
})
