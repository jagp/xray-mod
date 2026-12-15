// T3 · The contribution model: one table of what fills the context window,
// split into STATIC overhead (paid on every request) and ACTIVE contributions
// (what each source has added to the conversation).
//
// Two inputs, both already collected elsewhere:
//   - the engine's breakdown ($.session.usage({ breakdown })): the window by
//     category, plus per-item lists (skills, MCP tools, memory files, agents)
//     -> the STATIC column
//   - the attribution tally (attribution.ts via register.tsx#recordRow):
//     characters per source:item since the mod loaded -> the ACTIVE column
//
// The flow of buildTable():
//   1. read the window's used total and its Messages row
//   2. static: itemize skills / MCP servers / memory files / agents from the
//      breakdown's lists; whatever used, non-Messages tokens remain are the
//      system prompt and built-in tool schemas
//   3. active: convert tally chars to tokens, then reconcile against Messages
//      (reconcile(), below): scale DOWN if the estimates overshoot, never up
//   4. whatever Messages holds beyond the tally is its own honest row,
//      "Untraced earlier rows" (rows from before xray-mod loaded, or kept
//      by a compaction), instead of being smeared over every item
//   5. group into nodes, largest first
// By construction static + active + unattributed = the used total, so the
// columns add up to what /context reports.
//
// Pure: no engine calls, so every rule is unit-tested (contributions.test.ts).

import type { BreakdownInput, Source, Tally } from '../types'
import { mcpServerOf } from './attribution'

// The slice of SessionContextBreakdown this model reads. It is declared in the
// state contract (types/index.d.ts) because the stored snapshot carries one.
export type { BreakdownInput }

// The estimate T2 uses for the active column (every count since T19 is the
// full one, which counts the static column exactly).
export const CHARS_PER_TOKEN = 4

// The table's top-level rows. Order here is display order.
export type Group =
  | 'system'
  | 'skill'
  | 'mcp'
  | 'memory'
  | 'agent'
  | 'tool'
  | 'injection'
  | 'conversation'
  | 'unattributed'

export type Node = {
  key: string
  label: string
  static: number
  active: number
  calls: number
  isInferred: boolean // some of `active` was linked by arrival order (`~`)
  isRest?: boolean //   a stored snapshot's folded remainder (window-history.ts#windowTable)
  children: Node[]
}

export type Table = {
  nodes: Node[]
  total: number // the window's used tokens, which the columns sum to
  scale: number // 1, or < 1 when active estimates were scaled down to fit
}

const LABELS: Record<Group, string> = {
  system: 'System prompt & tools',
  skill: 'Skills',
  mcp: 'MCP servers',
  memory: 'Memory files',
  agent: 'Agents',
  tool: 'Built-in tools',
  injection: 'Engine injections',
  conversation: 'Conversation',
  unattributed: 'Untraced earlier rows', // before xray-mod loaded, or kept by a compaction (T18)
}

// Which table row a tally source lands in. The conversation row gathers the
// person's prompts, the model's own text, hook context and notices.
const GROUP_OF_SOURCE: Record<Source, Group> = {
  skill: 'skill',
  mcp: 'mcp',
  agent: 'agent',
  tool: 'tool',
  injection: 'injection',
  prompt: 'conversation',
  assistant: 'conversation',
  hook: 'conversation',
  other: 'conversation',
}

// A Conversation source's row label: the source named too ("assistant
// text", "other command"), except where the two are the same word
// ("prompt", not "prompt prompt"). Undefined for a source that isn't
// Conversation's. Shared with the Conversation rows' kept texts (T20,
// register.tsx#keepSpoken), so a row and its texts are found by one name.
export const conversationLabel = (source: Source, item: string): string | undefined =>
  GROUP_OF_SOURCE[source] !== 'conversation' ? undefined : item === source ? source : `${source} ${item}`

// Reconcile estimated active tokens against the real Messages row:
//   - estimates within Messages: keep them (scale 1); the rest is unattributed
//   - estimates above Messages: shrink every item by the same factor so they
//     fit exactly, leaving nothing unattributed
// Never scale up: a tally that started late must not be inflated to cover
// conversation it never saw.
export const reconcile = (knownTokens: number, messages: number): number =>
  knownTokens > messages && knownTokens > 0 ? messages / knownTokens : 1

const emptyNode = (key: string, label: string): Node => ({
  key,
  label,
  static: 0,
  active: 0,
  calls: 0,
  isInferred: false,
  children: [],
})

// Each MCP server's wire name -> its name as /mcp lists it. The tally files
// a call under the wire name (attribution.ts#mcpServerOf), the breakdown its
// schema under the listed one; mapped, a server's schema and its calls share
// one row:
//   1. a stored snapshot: the map measure kept from every tool, loaded or
//      not, so a server with no tool loaded (its calls a subagent's, or made
//      before the next measure) still maps
//   2. the engine's own breakdown (/xray-mod-attribution): from its tools,
//      each of which carries both names
// A snapshot stored before either was kept maps nothing.
export const mcpServerNames = (breakdown: Pick<BreakdownInput, 'mcpTools' | 'mcpServers'>): Record<string, string> =>
  breakdown.mcpServers ?? //                                                    1
  Object.fromEntries(breakdown.mcpTools.flatMap(tool => { //                    2
    const wire = tool.name === undefined ? undefined : mcpServerOf(tool.name)
    return wire === undefined ? [] : [[wire, tool.serverName]]
  }))

// Find the child with this label, creating it on first use, so static and
// active amounts for the same skill (or server, or agent) share one row.
const childOf = (parent: Node, label: string): Node => {
  let child = parent.children.find(one => one.label === label)
  if (!child) {
    child = emptyNode(`${parent.key}/${label}`, label)
    parent.children.push(child)
  }

  return child
}

// A group's own numbers are the sum of its children, largest child first.
const rollUp = (node: Node): Node => {
  if (node.children.length === 0) return node
  node.children.sort((a, b) => b.static + b.active - (a.static + a.active))
  node.static = node.children.reduce((sum, child) => sum + child.static, 0)
  node.active = node.children.reduce((sum, child) => sum + child.active, 0)
  node.calls = node.children.reduce((sum, child) => sum + child.calls, 0)
  node.isInferred = node.children.some(child => child.isInferred)

  return node
}

export const buildTable = (breakdown: BreakdownInput, tally: Readonly<Record<string, Tally>>): Table => {
  // 1. The window: used tokens in all, and the Messages row within them.
  //    Rows carry no kind for "messages", so this one row is found by name.
  const used = breakdown.categories.filter(row => row.kind === 'used')
  const total = used.reduce((sum, row) => sum + row.tokens, 0)
  const messages = used.find(row => /^messages$/i.test(row.name))?.tokens ?? 0

  const groups = new Map<Group, Node>()
  const group = (name: Group) => {
    let node = groups.get(name)
    if (!node) {
      node = emptyNode(name, LABELS[name])
      groups.set(name, node)
    }

    return node
  }

  // 2. Static, itemized from the breakdown's own lists.
  for (const skill of breakdown.skills?.skillFrontmatter ?? []) {
    childOf(group('skill'), skill.name).static += skill.tokens
  }
  for (const tool of breakdown.mcpTools) {
    if (tool.isLoaded) childOf(group('mcp'), tool.serverName).static += tool.tokens // deferred schemas sit outside the window
  }
  for (const file of breakdown.memoryFiles) childOf(group('memory'), file.path).static += file.tokens
  for (const agent of breakdown.agents) childOf(group('agent'), agent.agentType).static += agent.tokens
  for (const node of groups.values()) rollUp(node)

  const itemized = [...groups.values()].reduce((sum, node) => sum + node.static, 0)
  group('system').static = Math.max(0, total - messages - itemized) // system prompt + built-in tool schemas

  // 3. Active, from the tally, reconciled against Messages.
  const entries = Object.values(tally)
  const knownTokens = entries.reduce((sum, entry) => sum + entry.chars / CHARS_PER_TOKEN, 0)
  const scale = reconcile(knownTokens, messages)
  const servers = mcpServerNames(breakdown)
  let attributed = 0
  for (const entry of entries) {
    const tokens = Math.round((entry.chars / CHARS_PER_TOKEN) * scale)
    const target = GROUP_OF_SOURCE[entry.source]
    // Conversation rows name their source too (conversationLabel). An MCP
    // call lands on its server's listed name when the breakdown knows it.
    const label =
      target === 'mcp' ? servers[entry.item] ?? entry.item
      : conversationLabel(entry.source, entry.item) ?? entry.item
    const child = childOf(group(target), label)
    child.active += tokens
    child.calls += entry.calls
    child.isInferred = child.isInferred || entry.isInferred
    attributed += tokens
  }

  // 4. What Messages holds beyond the tally: its own row, never smeared.
  const unattributed = Math.max(0, messages - attributed)
  if (unattributed > 0) group('unattributed').active = unattributed

  // 5. Roll groups up and order them as LABELS lists them.
  const order = Object.keys(LABELS) as Group[]
  const nodes = order.flatMap(name => {
    const node = groups.get(name)
    return node ? [rollUp(node)] : []
  })

  return { nodes, total, scale }
}

// The tally after a compaction (T18): what landed since the compaction began,
// `current` less `before` key by key (chars and calls), entries left with
// nothing dropped. The compacted conversation is the summary row and what
// follows it, so what came before no longer stands in the window; reading
// `before` ahead of the compaction keeps this right wherever its summary
// row lands (before or after the compaction hook's `next` resolves).
export const rebaseTally = (current: Readonly<Record<string, Tally>>, before: Readonly<Record<string, Tally>>): Record<string, Tally> =>
  Object.fromEntries(Object.entries(current).flatMap(([key, entry]) => {
    const chars = entry.chars - (before[key]?.chars ?? 0)
    const calls = entry.calls - (before[key]?.calls ?? 0)
    return chars > 0 || calls > 0 ? [[key, { ...entry, chars: Math.max(0, chars), calls: Math.max(0, calls) }]] : []
  }))
