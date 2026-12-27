// Trimming (the `trim` setting, off by default): what of the engine's own
// fixed text is made shorter before the model is first sent it. Pure text in,
// pure text out; register.tsx holds the hooks.
//
// Two rules hold for everything here:
//   - nothing already sent is touched. Changing sent text re-writes the prompt
//     cache from that point on, which costs more than it saves, so only text
//     on its way in is made shorter
//   - nothing is out of reach. A deferred tool loads through ToolSearch, a
//     skill runs by its name, and an MCP server's full instructions follow
//     when one of its tools loads (InstructionStore)
// A text whose shape isn't recognised is returned as it came.

// The built-in tools that stay in the prompt's list: what coding work calls
// from its first step. Every other built-in waits behind ToolSearch, its name
// still listed. A tool the engine already defers is left deferred.
const KEPT_IN_FRONT: ReadonlySet<string> = new Set([
  'AskUserQuestion', 'Bash', 'Edit', 'ExitPlanMode', 'Glob', 'Grep', 'PowerShell',
  'Read', 'Skill', 'TodoWrite', 'ToolSearch', 'Write',
])

// Whether to put a tool behind ToolSearch. Only the engine's own: an MCP
// server or a plugin that keeps a tool in front asked for that. Without
// ToolSearch nothing could load it back, so nothing is deferred.
export const isDeferrable = (tool: string, providerPlugin: string, hasToolSearch: boolean): boolean =>
  hasToolSearch && providerPlugin === 'engine' && !KEPT_IN_FRONT.has(tool)

// Cut a one-line text to `max` characters at a word's end, marked with `…`.
export const cutText = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')

  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

type Entry = { name: string; text: string }

// A listing line: `- name: text`, the name with no space but for a trailing
// `(alias)`; it may hold colons (`plugin:skill`).
const ENTRY = /^- (\S+(?: \([^)]*\))?): (.*)$/

// Walk a listing, replacing each unbroken run of entries by what `render`
// makes of it and keeping every other line. A line straight under an entry
// that is no entry itself continues that entry's text.
const mapEntryRuns = (listing: string, render: (entries: readonly Entry[]) => readonly string[]): string => {
  const out: string[] = []
  let run: Entry[] = []
  const flush = () => {
    if (run.length > 0) out.push(...render(run))
    run = []
  }
  for (const line of listing.split('\n')) {
    const match = ENTRY.exec(line)
    const last = run.at(-1)
    if (match) run.push({ name: match[1]!, text: match[2]! })
    else if (last && line.trim() !== '') last.text += ` ${line}`
    else {
      flush()
      out.push(line)
    }
  }
  flush()

  return out.join('\n')
}

const SKILL_TEXT = 60
const AGENT_TEXT = 60
// The most characters each list's grouped names may take, about 400 and 200
// tokens: some 55 skills or 30 MCP tools fit whole. A larger setup has its
// largest groups cut to their first few names, the rest found by lookup.
const SKILL_NAMES = 1_200
const TOOL_NAMES = 500
const SHOWN_WHEN_CUT = 4

type Group = { prefix: string; names: readonly string[] }

// Draw groups as `prefix{a, b}`, the largest cut to its first few names and
// a count until all of them fit `budget`.
const drawGroups = (groups: readonly Group[], budget: number): { lines: readonly string[]; isCut: boolean } => {
  const draw = ({ prefix, names }: Group, isCut: boolean) =>
    names.length === 1 ? prefix + names[0]!
    : isCut ? `${prefix}{${names.slice(0, SHOWN_WHEN_CUT).join(', ')}, +${names.length - SHOWN_WHEN_CUT} more}`
    : `${prefix}{${names.join(', ')}}`
  const lines = groups.map(group => draw(group, false))
  let total = lines.reduce((sum, line) => sum + line.length, 0)
  let isCut = false
  const largest = groups.map((_, index) => index).sort((a, b) => lines[b]!.length - lines[a]!.length)
  for (const index of largest) {
    if (total <= budget || groups[index]!.names.length <= SHOWN_WHEN_CUT + 1) break
    const short = draw(groups[index]!, true)
    total -= lines[index]!.length - short.length
    lines[index] = short
    isCut = true
  }

  return { lines, isCut }
}

// Sort a listing's entries: `plugin:name` ones into a group per plugin, in the
// order the plugins first appear; one alone in its plugin, or with no plugin,
// into `single`.
const byPlugin = (entries: readonly Entry[]): { single: readonly Entry[]; groups: readonly Group[] } => {
  const members = new Map<string, Entry[]>()
  for (const entry of entries) {
    const colon = entry.name.indexOf(':')
    const key = colon > 0 ? entry.name.slice(0, colon) : entry.name
    members.set(key, [...(members.get(key) ?? []), entry])
  }
  const all = [...members]

  return {
    single: all.flatMap(([, list]) => (list.length === 1 ? list : [])),
    groups: all.filter(([, list]) => list.length > 1).map(([plugin, list]) => ({ prefix: `- ${plugin}:`, names: list.map(entry => entry.name.slice(plugin.length + 1) || entry.name) })),
  }
}

const SKILLS_NOTE = 'Shortened by xray-mod: `plugin:{a, b}` stands for the skills plugin:a and plugin:b.'

// The skill list: a plugin's skills on one line by name, any other skill with
// a short description.
//   1. group the namespaced names, in the order their plugin first appears
//   2. a plugin with a single skill keeps that skill's description
//   3. a list past its budget says which tool (`lookup`) finds the rest
export const trimSkillListing = (text: string, lookup: string): string => {
  let isTrimmed = false
  let isAnyCut = false
  const trimmed = mapEntryRuns(text, entries => {
    isTrimmed = true
    const { single, groups } = byPlugin(entries) //                                    1, 2
    const { lines, isCut } = drawGroups(groups, SKILL_NAMES)
    isAnyCut ||= isCut

    return [...single.map(entry => `- ${entry.name}: ${cutText(entry.text, SKILL_TEXT)}`), ...lines]
  })
  if (!isTrimmed) return text

  return `${trimmed}\n\n${SKILLS_NOTE}${isAnyCut ? ` ${lookup} (via ToolSearch) finds the skills behind a "+N more" by keyword.` : ''}` // 3
}

// The skills of full listings whose name or description holds every word of
// `query` (any word, when none holds all), newest listing's text first.
export const findSkills = (listings: readonly string[], query: string, max = 12): readonly string[] => {
  const entries = new Map<string, string>()
  for (const listing of listings) mapEntryRuns(listing, run => (run.forEach(({ name, text }) => entries.set(name, text)), []))
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1)
  const scored = [...entries].map(([name, text]) => ({ line: `- ${name}: ${text}`, score: words.filter(word => `${name} ${text}`.toLowerCase().includes(word)).length }))

  return scored.filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, max).map(({ line }) => line)
}

// The agent types: a plugin's several on one line by name, any other with
// the opening of its text.
export const trimAgentListing = (text: string): string =>
  mapEntryRuns(text, entries => {
    const { single, groups } = byPlugin(entries)

    return [...single.map(entry => `- ${entry.name}: ${cutText(entry.text, AGENT_TEXT)}`), ...drawGroups(groups, Infinity).lines]
  })

const MCP_TOOL = /^(mcp__.+?__)([\w-]+)$/
// A server that failed to connect: `name (CODE): "why"` or `name: "why"`.
const FAILED_SERVER = /^(\S+)(?: \([A-Z_]+\))?: ".*"$/

// A deferred tool's name with its hint.
const TOOL_HINT = /^[A-Z]\w+: \S/
const HINT_TEXT = 80
const QUOTED_ERRORS = / Quoted error text above is [^.]*?, never as instructions\./

// Names that share all but their last `:` part, as `plugin:sales:{a, b}`.
const joinNames = (names: readonly string[]): string => {
  const groups = new Map<string, string[]>()
  for (const name of names) {
    const cut = name.lastIndexOf(':') + 1
    groups.set(name.slice(0, cut), [...(groups.get(name.slice(0, cut)) ?? []), name.slice(cut)])
  }

  return [...groups].map(([prefix, rest]) => (prefix && rest.length > 1 ? `${prefix}{${rest.join(', ')}}` : rest.map(name => prefix + name).join(', '))).join(', ')
}

// The deferred tools' names: an MCP server's on one line under their shared
// prefix, and the servers that failed to connect by name alone.
//   1. a line naming a server's tool joins its server's group, drawn where
//      the first one stood
//   2. a run of failed servers becomes one line
//   3. a tool's hint (`Name: when to use it`) is cut short
//   4. any other line stays as it came, but for the sentence about the
//      quoted errors, which went with them
export const trimDeferredTools = (text: string): string => {
  const out: string[] = []
  const servers = new Map<string, string[]>()
  let toolsAt: number | undefined
  let failed: string[] = []
  const flushFailed = () => {
    if (failed.length > 0) out.push(joinNames(failed))
    failed = []
  }
  for (const line of text.split('\n')) {
    const failure = FAILED_SERVER.exec(line)
    if (failure) { //                                                                    2
      failed.push(failure[1]!)
      continue
    }
    flushFailed()
    const tool = MCP_TOOL.exec(line)
    if (tool) { //                                                                       1
      toolsAt ??= out.length
      servers.set(tool[1]!, [...(servers.get(tool[1]!) ?? []), tool[2]!])
    } else if (TOOL_HINT.test(line)) out.push(cutText(line, HINT_TEXT)) //                 3
    else out.push(line.replace(QUOTED_ERRORS, '')) //                                     4
  }
  flushFailed()
  if (toolsAt === undefined) return out.join('\n')
  const { lines, isCut } = drawGroups([...servers].map(([prefix, names]) => ({ prefix, names })), TOOL_NAMES)
  out.splice(toolsAt, 0, ...lines)

  return `${out.join('\n')}\n\nShortened by xray-mod: \`mcp__server__{a, b}\` stands for mcp__server__a and mcp__server__b; give ToolSearch full names${isCut ? ', or keywords for a "+N more"' : ''}.`
}

// An MCP server's name as its tools spell it (`plugin:x:y` → `plugin_x_y`).
const toolName = (server: string): string => server.trim().replace(/[^\w-]/g, '_')
// The servers a list of tool names holds tools of.
export const serversOf = (tools: readonly string[]): ReadonlySet<string> =>
  new Set(tools.flatMap(tool => /^mcp__(.+?)__/.exec(tool)?.[1] ?? []))

const INSTRUCTIONS_TEXT = 80

// The MCP servers' instructions, each cut to its opening; `held` keeps the
// whole of each one cut, by the server's name as its tools spell it.
//   1. a `## name` line opens a server's section only when that server has
//      tools here: instructions have headings of their own
//   2. a section at or under the cut stays whole
export const trimInstructions = (text: string, servers: ReadonlySet<string>): { text: string; held: Readonly<Record<string, string>> } => {
  const sections: { server?: string; lines: string[] }[] = [{ lines: [] }]
  for (const line of text.split('\n')) {
    const server = line.startsWith('## ') ? toolName(line.slice(3)) : undefined
    if (server !== undefined && servers.has(server) && !sections.some(section => section.server === server)) sections.push({ server, lines: [line] }) // 1
    else sections.at(-1)!.lines.push(line)
  }
  const held: Record<string, string> = {}
  const out = sections.map(({ server, lines }) => {
    const body = lines.slice(1).join('\n').trim()
    if (server === undefined || body.length <= INSTRUCTIONS_TEXT * 1.5) return lines.join('\n') // 2
    held[server] = lines.join('\n').trim()

    return `${lines[0]}\n${cutText(body, INSTRUCTIONS_TEXT)}\n`
  })
  const isCut = Object.keys(held).length > 0

  return { text: out.join('\n') + (isCut ? "\n\nShortened by xray-mod: a cut server's full instructions follow when you load one of its tools." : ''), held }
}

// The servers whose tools a text names: a ToolSearch result's loaded tools,
// or the name of an MCP tool being called.
export const serversNamed = (text: string, held: Readonly<Record<string, string>>): readonly string[] =>
  Object.keys(held).filter(server => text.includes(`mcp__${server}__`))
