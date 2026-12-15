// agent-content.ts: one agent type's row, as a viewport document (T13, the
// Window tab's drill-down for a row in the Agents group).
//
// What the session holds for an agent type's row:
//   - its agents (active): `$.agent.list()`, those spawned as that type,
//     each with where its loop stands (status), its tokens and what it is
//     doing (`label`: its latest progress summary, else the Agent call's
//     description); the engine drops a teammate's entry as it ends or
//     seconds after, a subagent's later (how much later: not documented)
//   - each one's own conversation: `$.session.messages({ agentId, last })`,
//     the private transcript the main one never lists, drawn as a step's
//     rows are (step-content.ts#stepSections)
//   - its definition (static, best-effort): the `.md` file the breakdown's
//     `source` points at, looked for where Claude Code keeps agents
//     (definitionPaths); a plugin's agent is not looked for
//
// Read in register.tsx#readAgents. Pure: no engine calls, unit-tested in
// agent-content.test.ts.

import type { AgentInfo, SessionMessage } from 'claude-code'

import { stepSections } from './step-content'
import { newestFirst } from './viewport-layout'
import type { Section, ViewDocument } from './viewport-layout'

// The newest agents of a type a document shows, and the newest rows of each
// one's conversation: an open row is read again as any row lands.
export const AGENTS_SHOWN = 3
export const AGENT_ROWS = 40

// One agent of the row and its conversation (undefined: refused or gone).
export type AgentRead = { info: AgentInfo; rows: readonly SessionMessage[] | undefined }

// Where an agent type's definition file may be, by the breakdown's `source`:
//   - projectSettings: the session's folder, .claude/agents/<type>.md
//   - userSettings: the home folder's, likewise
//   - anything else (plugin, built-in, policy): nowhere looked
export const definitionPaths = (source: string | undefined, type: string, cwd: string | undefined, home: string | undefined): string[] => {
  const root = source === 'projectSettings' ? cwd : source === 'userSettings' ? home : undefined

  return root === undefined ? [] : [`${root.replace(/[\\/]+$/, '')}/.claude/agents/${type}.md`]
}

// How many of a conversation's rows draw as entries of their own: what the
// model said or called (a row with neither draws nothing), or a user row with text that carries no tool
// result (a tool result draws under its call: step-content.ts#stepSections).
const shownRows = (rows: readonly SessionMessage[]): number =>
  rows.filter(row =>
    row.role === 'assistant' ? row.text.trim() !== '' || row.toolUses.length > 0 // said something or called a tool
    : (row.toolResults?.length ?? 0) === 0 && row.text.trim() !== '').length

// One agent's status line: what it is, where it stands, its tokens and model.
const statusLine = (info: AgentInfo): string =>
  [info.name ?? info.id, info.status, `${info.tokenCount} tokens`, info.model].filter(Boolean).join(' · ')

// The row's document:
//   1. titled by the agent type; with more than one agent shown, or more
//      than one row in an agent's conversation, that they run newest first
//      (T27; T30: an agent's own rows too, its latest work at the top)
//   2. its agents, newest first, at most AGENTS_SHOWN: each a status section
//      (the status line, then what it is doing), then its conversation's
//      newest rows, newest first (each row's own sections keep their
//      order: what it said, then its calls), or a line saying it can't be
//      read
//   3. more agents than that: a line counting the older ones
//   4. none listed: a line saying so (the engine drops an ended agent)
//   5. its definition file's text, or why there is none
export const agentDocument = (
  type: string,
  agents: readonly AgentRead[],
  definition: { path: string; text: string } | undefined,
): ViewDocument => {
  const newest = [...agents].sort((a, b) => b.info.startTime - a.info.startTime).slice(0, AGENTS_SHOWN)
  const older = agents.length - newest.length
  const sections: Section[] = [
    ...newest.flatMap(({ info, rows }): Section[] => [ //                                                         2
      { heading: statusLine(info), mode: 'text', body: info.label },
      ...(rows === undefined ? [{ mode: 'text' as const, body: "Can't read its conversation." }] : stepSections([...rows].reverse())), // T30
    ]),
    ...(older > 0 ? [{ mode: 'text' as const, body: `${older} older agent${older === 1 ? '' : 's'} not shown.` }] : []), // 3
    ...(agents.length === 0 ? [{ mode: 'text' as const, body: 'No agent of this type listed (an ended one is dropped after a while).' }] : []), // 4
    definition //                                                                                                 5
      ? { heading: `definition · ${definition.path}`, mode: 'markdown', body: definition.text }
      : { mode: 'text', body: 'No definition file found (a plugin agent is not looked for).' },
  ]

  const ordered = newest.length > 1 || newest.some(({ rows }) => shownRows(rows ?? []) > 1)

  return { title: ordered ? newestFirst(type) : type, sections } //                                                1 (its order: T27, T30)
}
