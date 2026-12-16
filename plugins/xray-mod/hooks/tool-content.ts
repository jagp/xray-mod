// tool-content.ts: one tool row's share of the transcript, as a viewport
// document (T11, the Window tab's drill-down for an MCP server's row or a
// built-in tool's).
//
// What the session holds for a tool row:
//   - its calls (active): each assistant row's tool_use blocks, each with its
//     input and, once answered, the result as the model read it
//     (ToolUseSummary). A call is on the row the tally files it under
//     (attribution.ts#sourceFor), so the viewport and the table agree
//   - what each tool says it does (static): `$.tool.list()`'s description.
//     Not its input schema: the engine gives that to no plugin (`ToolInfo.
//     inputSchema` is "never on a tool the session lists"; `tool.describe`
//     carries the description alone)
//
// Read in register.tsx#readTools; the transcript is the main conversation's
// newest rows (a read with no arguments: at most 4096), so a subagent's calls,
// and any the read no longer lists (a compaction's), count in the table but
// are not among them.
//
// Pure: no engine calls, unit-tested in tool-content.test.ts.

import type { SessionMessage, ToolInfo, ToolUseSummary } from 'claude-code'

import { sourceFor } from './attribution'
import { callSections } from './step-content'
import { newestFirst } from './viewport-layout'
import type { Section, ViewDocument } from './viewport-layout'

// The newest calls a document shows; older ones are counted in a line. A
// busy built-in (Read, Bash) runs to hundreds of calls, each result whole.
export const CALLS_SHOWN = 20

// The table groups whose rows this module reads (contributions.ts Group).
export type ToolGroup = 'mcp' | 'tool'

// The names a row's traffic is filed under in the tally: the row's own label,
// and for an MCP server listed under another name ("claude.ai Todoist"), every
// wire name that maps to it (contributions.ts#mcpServerNames). Any other
// group's row is filed under its label alone.
export const wireNames = (group: string, label: string, servers: Readonly<Record<string, string>>): Set<string> =>
  new Set([label, ...(group === 'mcp' ? Object.keys(servers).filter(wire => servers[wire] === label) : [])])

// Is a tool, as the tally would file it, on this row?
const isOnRow = (tool: string, input: Record<string, unknown>, group: ToolGroup, names: ReadonlySet<string>): boolean => {
  const { source, item } = sourceFor(tool, input)
  return source === group && names.has(item)
}

// Every call on the row, in transcript order: the tool_use blocks of every
// assistant row, kept where the tally would file them on this row.
export const rowCalls = (rows: readonly SessionMessage[], group: ToolGroup, names: ReadonlySet<string>): ToolUseSummary[] =>
  rows
    .flatMap(row => (row.role === 'assistant' ? row.toolUses : []))
    .filter(use => isOnRow(use.tool, use.input, group, names))

// The listed tools on the row: a server's tools, or the one built-in.
export const rowTools = (listed: readonly ToolInfo[], group: ToolGroup, names: ReadonlySet<string>): ToolInfo[] =>
  listed.filter(tool => isOnRow(tool.name, {}, group, names))

// An MCP tool's own part of its wire name (mcp__server__find-tasks ->
// find-tasks), so a server's headings say which of its tools; a built-in's
// name is the row's, so its headings leave it out.
const shortName = (tool: string): string => tool.replace(/^mcp__.+?__/, '')

// The row's document:
//   1. titled by the row's label; with more than one call, that they run
//      newest first (T27)
//   2. its calls, newest first, at most CALLS_SHOWN, each numbered by its
//      place among all the read lists (call 1 the oldest listed): input,
//      then result
//   3. more calls than that: a line counting the older ones left out
//   4. none in the main transcript: a line saying so (a subagent's calls,
//      and any the read no longer lists, count in the table but aren't here)
//   5. after the calls, what each of the row's tools says it does
export const toolDocument = (
  title: string,
  group: ToolGroup,
  calls: readonly ToolUseSummary[],
  tools: readonly ToolInfo[],
): ViewDocument => {
  const label = (use: ToolUseSummary, number: number) =>
    group === 'mcp' ? `call ${number} · ${shortName(use.tool)}` : `call ${number}`
  const newest = calls.slice(-CALLS_SHOWN).reverse()
  const older = calls.length - newest.length
  const sections: Section[] = [
    ...newest.flatMap((use, index) => callSections(use, label(use, calls.length - index))), //          2
    ...(older > 0 ? [{ mode: 'text' as const, body: `${older} older call${older === 1 ? '' : 's'} not shown.` }] : []), // 3
    ...(calls.length === 0 ? [{ mode: 'text' as const, body: 'No call in the main transcript.' }] : []), // 4
    ...tools.map((tool): Section => ({ //                                                              5
      heading: group === 'mcp' ? `about · ${shortName(tool.name)}` : 'about',
      mode: 'markdown',
      body: tool.description,
    })),
  ]

  return { title: calls.length > 1 ? newestFirst(title) : title, sections } //                          1 (its order: T27)
}
