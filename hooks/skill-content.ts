// skill-content.ts: one skill's share of the transcript, as a viewport
// document (T10, the Window tab's drill-down for a skill row).
//
// What the transcript holds for a skill:
//   - its listing line: the "- name: description" line of the skill listing
//     the engine attaches for the model (static; best-effort, below). That
//     line is what the row's static number counts (ContextSkill.tokens: "the
//     listing's estimated tokens"), so it is what an unrun skill shows (T29).
//     The listing is an attachment, a reminder, which the rows form
//     ($.session.messages()) doesn't carry: only the Messages API form
//     ($.session.messages({ as: 'api' }): "reminders as text blocks") does,
//     though not always. So register.tsx#readSkill keeps each listing row
//     as session.append hands it over, and reads that form only for a
//     listing from before the module loaded
//   - each time the Skill tool ran it (active): an assistant row's tool_use
//     ({ skill, args }), its result ("Launching skill: …"), and the skill's
//     body, a user row of its own that follows the result. No id links the
//     body to its call (attribution.ts#classify step 3 joins them the same
//     way): the k-th Skill call of an assistant row takes the k-th text row
//     after it, before the next assistant row
//
// Read with $.session.messages() in register.tsx#readTranscript (readItem); a `/name` the
// person typed has no Skill call, so its body isn't found here.
//
// Pure: no engine calls, unit-tested in skill-content.test.ts.

import type { SessionMessage } from 'claude-code'

import { oldestFirst } from './viewport-layout'
import type { Section, ViewDocument } from './viewport-layout'

const SKILL_TOOL = 'Skill'

// One run of a skill: what it was called with, what the call answered, and
// the body it loaded (undefined when no row followed for it).
export type SkillRun = { args?: string; result: string; body?: string }

// Is this row a skill body's carrier: a user row with text, no tool results?
const isTextRow = (row: SessionMessage): boolean =>
  row.role === 'user' && (row.toolResults?.length ?? 0) === 0 && row.text.trim() !== ''

// Every run of the skill `name`, in transcript order:
//   1. an assistant row's Skill calls, in the order it made them
//   2. the text rows after it, up to the next assistant row
//   3. pair them by position: call k takes text row k (none left: no body)
//   4. keep the calls that named this skill
export const skillRuns = (rows: readonly SessionMessage[], name: string): SkillRun[] =>
  rows.flatMap((row, index): SkillRun[] => {
    if (row.role !== 'assistant') return []
    const calls = row.toolUses.filter(use => use.tool === SKILL_TOOL) //                    1
    if (calls.length === 0) return []
    const next = rows.findIndex((later, at) => at > index && later.role === 'assistant')
    const bodies = rows.slice(index + 1, next === -1 ? undefined : next).filter(isTextRow) // 2

    return calls.flatMap((use, position): SkillRun[] => {
      const input = use.input as { skill?: unknown; args?: unknown }
      if (input.skill !== name) return [] //                                              4
      const args = typeof input.args === 'string' && input.args.trim() ? input.args : undefined

      return [{ ...(args ? { args } : {}), result: use.text ?? '(no result yet)', body: bodies[position]?.text }] // 3
    })
  })

// A message in the Messages API form, as much of it as the listing search
// reads (the engine's ApiMessage).
export type ApiText = { role: string; content: readonly { type: string; text?: unknown }[] }

// The user texts to look for a listing in, oldest first: each user row's
// text, or each text block of a user message in the API form.
export const userTexts = (rows: readonly SessionMessage[]): string[] => rows.filter(row => row.role === 'user').map(row => row.text)
export const apiUserTexts = (messages: readonly ApiText[]): string[] =>
  messages
    .filter(message => message.role === 'user')
    .flatMap(message => (Array.isArray(message.content) ? message.content : []).flatMap(block => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])))

// The skill's line in the newest listing among `texts` (oldest first), or
// undefined. Best-effort: the listing is engine text whose form may change;
// a line reading "- name: …" (spaces before the dash allowed) is taken as
// this skill's.
export const listingLine = (texts: readonly string[], name: string): string | undefined => {
  const prefix = `- ${name}: `
  for (const text of [...texts].reverse()) {
    const line = text.split(/\r?\n/).map(one => one.trimStart()).find(one => one.startsWith(prefix))
    if (line) return line.slice(2)
  }

  return undefined
}

// What an unrun skill's viewport says its static number is (T29; owner,
// 2026-12-15: "this plugin hasn't run yet ... does nothing to explain the
// token # being added"), with its listing line shown above it or not.
export const UNRUN_LISTED = 'No run by the Skill tool in this transcript: its static tokens are the listing line above, its name and description, which the engine sends the model with every request.'
export const UNRUN_UNLISTED = "No run by the Skill tool in this transcript. Its static tokens are its line in the skill listing (its name and description), which the engine sends the model with every request; that listing isn't in the transcript to show."

// The skill's document:
//   1. titled by the skill's name, as its table row names it; with more
//      than one run, that they run oldest first (T27)
//   2. its listing line, when the transcript keeps one: the API form's
//      texts first (`apiTexts`, where the listing is), then the rows'
//   3. each run, numbered from the first: its args (if any), its result,
//      its body (markdown, as the model read it)
//   4. no Skill-tool run: a line saying so, and what the static number is
//      (a skill can sit in the listing unrun; a typed `/name` runs it with
//      no Skill call, so isn't counted)
export const skillDocument = (name: string, rows: readonly SessionMessage[], apiTexts: readonly string[] = []): ViewDocument => {
  const listing = listingLine(apiTexts, name) ?? listingLine(userTexts(rows), name)
  const runs = skillRuns(rows, name)
  const sections: Section[] = [
    ...(listing ? [{ heading: 'listing', mode: 'text' as const, body: listing }] : []), //   2
    ...runs.flatMap((run, index): Section[] => [ //                                         3
      ...(run.args ? [{ heading: `run ${index + 1} · args`, mode: 'code' as const, body: run.args }] : []),
      { heading: `run ${index + 1} · result`, mode: 'code', body: run.result },
      { heading: `run ${index + 1} · body`, mode: 'markdown', body: run.body ?? '(not found: no row followed the call)' },
    ]),
  ]
  if (runs.length === 0) sections.push({ mode: 'text', body: listing ? UNRUN_LISTED : UNRUN_UNLISTED }) //  4

  return { title: runs.length > 1 ? oldestFirst(name) : name, sections } //                 1 (its order: T27)
}
