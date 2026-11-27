export type Row = {
  name: string
  kind: 'used' | 'free' | 'buffer' | 'deferred'
  color: string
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
  // The breakdown slice the two-column table is built from, kept so the pane
  // rebuilds the table on every redraw without asking the engine to count
  // again (contributions.ts#buildTable). MCP tools: loaded ones only.
  breakdown: BreakdownInput
}

// The slice of SessionContextBreakdown that contributions.ts#buildTable reads.
export type BreakdownInput = {
  categories: { name: string; kind: 'used' | 'free' | 'buffer' | 'deferred'; tokens: number }[]
  skills?: { skillFrontmatter: { name: string; tokens: number }[] }
  mcpTools: { serverName: string; tokens: number; isLoaded: boolean }[]
  memoryFiles: { path: string; tokens: number }[]
  agents: { agentType: string; tokens: number }[]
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

export type ViewportState = { offset: number; collapsed: boolean }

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
}

declare module 'claude-code' {
  interface PluginState {
    'xray-mod': {
      // Shaped: register.tsx tags it ('snapshot-2') so an older stored value is declined.
      snapshot: Shaped<Snapshot | null>
      log: Shift[]
      attribution: { ledger: Ledger; tally: Record<string, Tally> }
      viewports: Record<string, ViewportState>
      // Which table rows are open in the pane, keyed by contributions.ts Node.key.
      expanded: Record<string, boolean>
      // The last turns of the main loop, oldest first (hooks/ledger.ts#TURN_CAP).
      turns: TurnEntry[]
      // Which tab the main pane shows (T5b).
      tab: 'window' | 'turns'
    }
  }
}
