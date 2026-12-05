// ledger.ts: the turn ledger (T5a). What each main-loop turn and each model
// request (step) inside it cost and added to the window.
//
// The hooks in register.tsx feed it at four moments:
//   turn.start     -> startTurn    a new entry; the oldest drops past TURN_CAP
//   turn.step, before the request -> startStep   notes the tally's size and
//                                                the newest row (an anchor)
//   turn.step, after the response -> finishStep  usage + tools asked for
//   turn.complete  -> completeTurn  duration, why it ended, the tally's size,
//                                   the newest row (the last step's end)
// The anchors let the Turns tab read back a step's own rows (step-content.ts).
//
// "Added" for a step is the tally's growth from its start to the next step's
// start (or the turn's end), so it counts the step's own response and the
// tool results it set off, all of which land before the next request.
//
// Pure: each function returns a new list for $.state; unit-tested in
// ledger.test.ts. Subagent turns are not recorded, and their rows are not
// in a step's "added": they run in windows of their own (register.tsx's
// append hook leaves them out of the tally and its running total, T18).

import type { StepUsage, TurnEntry } from '../types'
import { CHARS_PER_TOKEN } from './contributions'

// How many turns the ledger keeps.
export const TURN_CAP = 20
// How much of a turn's prompt it keeps, to tell turns apart.
const PROMPT_CHARS = 60
// What stands in for the prompt of a turn that had none (a continuation).
export const CONTINUATION = '(continuation)'

// Apply `change` to the turn with this id; a turn we never saw start (the mod
// loaded mid-turn) is left alone rather than invented.
const withTurn = (turns: readonly TurnEntry[], turnId: string, change: (turn: TurnEntry) => TurnEntry): TurnEntry[] =>
  turns.map(turn => (turn.turnId === turnId ? change(turn) : turn))

// A turn's label from its prompt text:
//   - a slash command's expansion carries <command-name>x</command-name>:
//     show it as "/x", the way the person typed it
//   - any other markup is dropped, whitespace collapsed
//   - cut to PROMPT_CHARS
export const promptLabel = (text: string): string => {
  const command = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/.exec(text)?.[1]
  const plain = command ? `/${command}` : text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

  return plain.slice(0, PROMPT_CHARS)
}

export const startTurn = (
  turns: readonly TurnEntry[],
  turn: { turnId: string; at: number; prompt: string },
): TurnEntry[] =>
  [
    ...turns,
    { turnId: turn.turnId, startedAt: turn.at, prompt: promptLabel(turn.prompt), steps: [] },
  ].slice(-TURN_CAP)

export const startStep = (
  turns: readonly TurnEntry[],
  turnId: string,
  step: { index: number; at: number; tallyChars: number; uuid?: string },
): TurnEntry[] =>
  withTurn(turns, turnId, turn => ({
    ...turn,
    steps: [
      ...turn.steps,
      { index: step.index, startedAt: step.at, usage: null, tools: [], tallyAtStart: step.tallyChars, ...(step.uuid ? { startUuid: step.uuid } : {}) },
    ],
  }))

// The API's usage names, as TurnUsage carries them.
type ApiUsage = {
  input_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
  output_tokens: number
}

export const finishStep = (
  turns: readonly TurnEntry[],
  turnId: string,
  index: number,
  result: { at: number; usage: ApiUsage | null; tools: readonly string[] },
): TurnEntry[] =>
  withTurn(turns, turnId, turn => ({
    ...turn,
    steps: turn.steps.map(step =>
      step.index !== index ? step : {
        ...step,
        endedAt: result.at,
        tools: [...result.tools],
        usage: result.usage && {
          uncached: result.usage.input_tokens,
          cacheWrite: result.usage.cache_creation_input_tokens,
          cacheRead: result.usage.cache_read_input_tokens,
          output: result.usage.output_tokens,
        },
      },
    ),
  }))

export const completeTurn = (
  turns: readonly TurnEntry[],
  turnId: string,
  end: { durationMs: number; reason: string; tallyChars: number; uuid?: string },
): TurnEntry[] =>
  withTurn(turns, turnId, turn => ({
    ...turn,
    durationMs: end.durationMs,
    reason: end.reason,
    tallyAtEnd: end.tallyChars,
    ...(end.uuid ? { endUuid: end.uuid } : {}),
  }))

// What a step added to the window, in estimated tokens: the tally's growth to
// the next step's start, or to the turn's end for the last step. Undefined
// while that end isn't known yet (the step is the last of a running turn).
export const addedTokens = (turn: TurnEntry, position: number): number | undefined => {
  const step = turn.steps[position]
  const end = turn.steps[position + 1]?.tallyAtStart ?? turn.tallyAtEnd
  if (!step || end === undefined) return undefined

  return Math.round((end - step.tallyAtStart) / CHARS_PER_TOKEN)
}

// A turn's usage summed over its steps (steps without usage add nothing).
export const turnUsage = (turn: TurnEntry): StepUsage =>
  turn.steps.reduce(
    (sum, step) => ({
      uncached: sum.uncached + (step.usage?.uncached ?? 0),
      cacheWrite: sum.cacheWrite + (step.usage?.cacheWrite ?? 0),
      cacheRead: sum.cacheRead + (step.usage?.cacheRead ?? 0),
      output: sum.output + (step.usage?.output ?? 0),
    }),
    { uncached: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
  )

// --- The ledger as text ----------------------------------------------------------
// Line pieces shared by /xray-mod-turns (formatLedger, below) and the pane's
// Turns tab (register.tsx), so the two never disagree. `fmt` is
// register.tsx#fmt (1.2k); a dash stands for a number not known yet.

// A number right-aligned in its column, or a dash.
const num = (n: number | undefined, width: number, fmt: (n: number) => string) =>
  (n === undefined ? '—' : fmt(n)).padStart(width)

// The four usage columns: uncached, cache write, cache read, output.
const usageCells = (usage: StepUsage | null, fmt: (n: number) => string) =>
  `${num(usage?.uncached, 9, fmt)}${num(usage?.cacheWrite, 8, fmt)}${num(usage?.cacheRead, 8, fmt)}${num(usage?.output, 7, fmt)}`

// The step table's column heads, aligned with stepLine and totalLine.
export const STEP_HEAD =
  `${'step'.padEnd(6)}${'uncached'.padStart(9)}${'write'.padStart(8)}${'read'.padStart(8)}` +
  `${'out'.padStart(7)}${'added'.padStart(8)}${'time'.padStart(7)}  tools`

// Cut a line to `width` columns, ending in "…" when anything was dropped, so
// a narrow pane shows one row per line instead of wrapping. The command
// passes no width and keeps every line whole.
export const fitLine = (line: string, width = Infinity): string =>
  line.length <= width ? line : `${line.slice(0, Math.max(0, width - 1))}…`

// A turn's one-line title: "▸ 12.4s · answer · fix the thing". The marker is
// the caller's: ▸ / ▾ in the pane, where the title opens and closes the turn.
// The prompt is the part a narrow pane cuts.
export const turnTitle = (turn: TurnEntry, marker = '▸', width = Infinity): string => {
  const seconds = turn.durationMs === undefined ? 'running' : `${(turn.durationMs / 1000).toFixed(1)}s`

  return fitLine(`${marker} ${seconds} · ${turn.reason ?? '…'} · ${turn.prompt || CONTINUATION}`, width)
}

// One step: its usage, what it added, its wall time (request sent to
// response read), and the tools it asked for. The tool list is last, so it
// is the part a narrow pane cuts. `marker` leads the step's number: the
// pane's ▸ / ▾, where the line opens the step's rows (register.tsx).
export const stepLine = (turn: TurnEntry, position: number, fmt: (n: number) => string, width = Infinity, marker = ''): string => {
  const step = turn.steps[position]
  if (!step) return ''
  const added = addedTokens(turn, position)
  const addedCell = (added === undefined ? '—' : `+${fmt(added)}`).padStart(8)
  const time = (step.endedAt === undefined ? '—' : `${((step.endedAt - step.startedAt) / 1000).toFixed(1)}s`).padStart(7)
  const line = `${`${marker}${step.index}`.padEnd(6)}${usageCells(step.usage, fmt)}${addedCell}${time}  ${step.tools.join(', ')}`

  return fitLine(line.trimEnd(), width)
}

// The turn's usage summed over its steps.
export const totalLine = (turn: TurnEntry, fmt: (n: number) => string): string =>
  `${'total'.padEnd(6)}${usageCells(turnUsage(turn), fmt)}`

// The ledger, newest turn first, for /xray-mod-turns: each turn's title, the
// column heads, one line per step, the total, then a blank line.
export const formatLedger = (turns: readonly TurnEntry[], fmt: (n: number) => string, limit = 5): string[] =>
  [...turns]
    .reverse()
    .slice(0, limit)
    .flatMap(turn => [
      turnTitle(turn),
      STEP_HEAD,
      ...turn.steps.map((_, position) => stepLine(turn, position, fmt)),
      totalLine(turn, fmt),
      '',
    ])
