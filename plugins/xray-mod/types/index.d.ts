export type Row = {
  name: string
  kind: 'used' | 'free' | 'buffer' | 'deferred'
  // color: stored before T18 and never read; no longer kept
  tokens: number
  delta: number
}

export type Snapshot = {
  at: number
  detail: 'summary' | 'full'
  model: string
  total: number
  max: number
  percent: number
  autoCompactAt?: number
  rows: Row[]
  // Each detail's baseline (T18): what has been reported, as that detail
  // counts it; a count is diffed against its own (register.tsx#advanceBaselines).
  // Absent before T18.
  baselines?: { summary?: Row[]; full?: Row[] }
  // 'full' when the breakdown's item lists (skills, MCP tools, memory files,
  // agents) are a full count's: one, or a summary count that kept the last
  // full count's lists (T19, register.tsx#measure). Absent: a summary
  // count's own estimates (no full count yet), or a snapshot from before.
  itemsDetail?: 'full'
  // The breakdown slice the two-column table is built from, kept so the pane
  // rebuilds the table on every redraw without asking the engine to count
  // again (contributions.ts#buildTable). MCP tools: loaded ones only.
  breakdown: BreakdownInput
}

// The slice of SessionContextBreakdown that contributions.ts#buildTable reads.
export type BreakdownInput = {
  categories: { name: string; kind: 'used' | 'free' | 'buffer' | 'deferred'; tokens: number }[]
  skills?: { skillFrontmatter: { name: string; tokens: number }[] }
  // `name`: the tool's wire name (mcp__<server>__<tool>), which ties the
  // server as /mcp lists it to the calls' server (contributions.ts#mcpServerNames).
  // The engine's breakdown carries it; the stored snapshot keeps `mcpServers`
  // instead (below), so it is absent there.
  mcpTools: { name?: string; serverName: string; tokens: number; isLoaded: boolean }[]
  // Each MCP server's wire name -> its name as /mcp lists it, built from every
  // tool, loaded or not (register.tsx#measure), so a server whose tools are all
  // deferred still maps. Absent on the engine's breakdown and on a snapshot
  // stored before it was kept.
  mcpServers?: Record<string, string>
  memoryFiles: { path: string; tokens: number }[]
  // source: where the agent type is defined (projectSettings, userSettings,
  // plugin, ...), where T13 looks for its definition file; absent in a
  // snapshot stored before T13.
  agents: { agentType: string; tokens: number; source?: string }[]
}

export type Shift = {
  at: number
  cause: string
  changes: string
  agentId?: string
}

// The state contract must be self-contained (no imports), so the attribution
// types stored in $.state are declared here and hooks/attribution.ts imports
// them from this file.

// Where a contribution came from; the table's top-level categories (T3).
export type Source =
  | 'prompt' //    what the person typed
  | 'assistant' // the model's own text and thinking
  | 'tool' //      a built-in tool's call input and result
  | 'skill' //     a Skill call, its result, and the skill body it loads
  | 'agent' //     an Agent call and the subagent's report
  | 'mcp' //       an MCP tool's call and result, grouped by server
  | 'injection' // an engine attachment: memory, reminders, tool deltas, ...
  | 'hook' //      context a settings hook added
  | 'other' //     notices, commands, deliveries, compaction rows

// What attribution.ts#classify remembers between rows: each call's identity,
// and the call whose result landed most recently.
export type Ledger = {
  calls: Record<string, { source: Source; item: string; tool: string }>
  lastResultId?: string
}

// One source:item's running total of what it put into the window.
export type Tally = { source: Source; item: string; chars: number; calls: number; isInferred: boolean }

// column: the sideways pan; follow: keeps to the end as it grows (T12) (viewport-model.ts)
export type ViewportState = { offset: number; collapsed: boolean; column?: number; follow?: boolean }

// --- T5a turn ledger (hooks/ledger.ts) ---------------------------------------

// What one model request cost, as the API reported it (TurnUsage, renamed).
export type StepUsage = {
  uncached: number //   input read neither from nor into the prompt cache
  cacheWrite: number // input written to the cache
  cacheRead: number //  input the cache served
  output: number
}

// One model request inside a turn.
export type StepEntry = {
  index: number
  startedAt: number
  endedAt?: number //   absent while the request is in flight
  usage: StepUsage | null // null: no response, or one without usage
  tools: string[] //    the tool calls the response asked for, by name
  tallyAtStart: number // the attribution tally's chars when the step began
  startUuid?: string // the newest stored row's uuid then (step-content.ts)
}

// One main-loop turn: a prompt, its steps, how it ended.
export type TurnEntry = {
  turnId: string
  startedAt: number
  prompt: string //     the first words of what started it ("" for a continuation)
  steps: StepEntry[]
  durationMs?: number // absent while the turn runs
  reason?: string //    answer | aborted | refusal | error
  tallyAtEnd?: number // the tally's chars when the turn completed
  endUuid?: string //   the newest stored row's uuid then: the last step's end
}

// --- T5c turn snapshots (hooks/window-history.ts) ----------------------------

// One item of a stored table group, as a tuple to keep 20 turns of it small:
// [label, static, active, calls, isInferred (1) or not (0)].
export type WindowItem = [string, number, number, number, 0 | 1]

// One top-level row of the two-column table (contributions.ts#Node), with
// its items. Past WINDOW_ITEM_CAP items, the rest are folded into `rest`
// so the group's sums still hold.
export type WindowGroup = {
  key: string
  label: string
  static: number
  active: number
  calls: number
  isInferred: boolean
  items: WindowItem[]
  rest?: { count: number; static: number; active: number; calls: number; isInferred: boolean }
}

// The window as the after-turn count found it for one main-loop turn: the
// built table, plus the header numbers the pane shows above it. A turn still
// running holds what a mid-turn count that moved the context found so far
// (the pane labels it running); its own after-turn count replaces that.
export type WindowSnapshot = {
  turnId: string
  at: number
  detail: 'summary' | 'full'
  model: string
  total: number //   the window's tokens, as the header shows them
  max: number
  percent: number
  used: number //    the table's own total, which its columns sum to
  scale: number //   contributions.ts#Table.scale
  isSealed: boolean // a compaction followed the turn; no later count replaces it
  groups: WindowGroup[]
}

declare module 'claude-code' {
  interface PluginState {
    'xray-mod': {
      // Shaped: register.tsx tags it ('snapshot-2') so an older stored value is declined.
      snapshot: Shaped<Snapshot | null>
      log: Shift[]
      // lastUuid: the newest row session.append stored, the ledger's anchor (T6).
      // total: every char the main loop's rows ever added, never rebased (the
      // turn ledger diffs it: a compaction rebases the tally, not this);
      // agentRows: how many rows subagents' own loops stored, which the tally
      // leaves out (T18). Both absent in what was stored before T18.
      attribution: { ledger: Ledger; tally: Record<string, Tally>; lastUuid?: string; total?: number; agentRows?: number }
      viewports: Record<string, ViewportState>
      // Which table rows are open in the pane, keyed by contributions.ts Node.key.
      expanded: Record<string, boolean>
      // The last turns of the main loop, oldest first (hooks/ledger.ts#TURN_CAP).
      turns: TurnEntry[]
      // Which tab the main pane shows (T5b; messages T12).
      tab: 'window' | 'turns' | 'messages'
      // One window snapshot per recent turn, oldest first (T5c).
      // Shaped: register.tsx tags it ('windows-1').
      windows: Shaped<WindowSnapshot[]>
      // The turn the Window tab shows, or null for the live window (T5c).
      scrub: string | null
      // The one step whose rows the Turns tab shows in a viewport (T6), by
      // its turn and its position in the turn's steps; null for none.
      stepView: { turnId: string; position: number } | null
      // The one table item whose text the Window tab shows in a viewport
      // (a memory file T9, a skill T10, a tool T11, an agent type T13), by its row key; null for none.
      itemView: string | null
      // Each skill's SKILL.md (or a command's .md), by the skill's name, as
      // the engine named it when it expanded the skill (T10, skill.prompt).
      // Paths only, never the text: the text stays in the transcript.
      skillFiles: Record<string, string>
      // Bumped by each pop-out (T7), so an open pop-out pane draws again
      // with the document just popped; the document itself is module memory.
      popout: number
      // Bumped as a document opens in the Context pane or its back control
      // closes it (T32), so the pane draws again; the document itself is
      // module memory.
      reading: number
      // How far the Turns tab's lines are panned sideways (lines.tsx).
      linesPan: number
      // How far the Window tab's table is panned sideways (T8b): its own
      // column, so panning one tab leaves the other where it was.
      tablePan: number
      // The table's name column width a divider drag set (T8b), or null for
      // auto (table-view.ts#fitLabelWidth); clamped when drawn (labelWidthFor).
      labelWidth: number | null
    }
  }
}
