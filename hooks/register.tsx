import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, UiOpenResult } from 'claude-code'

import type { Row, Shift, Snapshot } from '../types'
import { classify, describe, EMPTY_LEDGER, toRow } from './attribution'
import { buildTable } from './contributions'
import { columnBadges, COUNT_MODES, pathTail, toCountMode } from './display'
import type { CountMode } from './display'
import type { Node } from './contributions'
import type { Row as AttributionRow } from './attribution'
import { apply, INITIAL, isOverViewport } from './viewport-model'
import type { Intent, ViewportProps } from './viewport-model'

export const PANE = 'xray-mod'
const TITLE = 'Context'
const LOG_SIZE = 12
// Ignore estimate jitter below this many tokens when logging a shift.
const NOISE = 100

// The shape tag declines a snapshot stored before it carried `breakdown` (T5):
// an old value reads as null, i.e. "Measuring…", until the next measure.
const snapshot = atom({ plugin: 'xray-mod', key: 'snapshot' } as const, null, { shape: 'snapshot-2' })
const log = atom({ plugin: 'xray-mod', key: 'log' } as const, [])
// Each viewport's scroll offset and collapsed flag, keyed by its Client key.
const viewports = atom({ plugin: 'xray-mod', key: 'viewports' } as const, {})

// --- T1 viewport spike: a demo pane holding one viewport over 500 lines -----
// The demo pane's tree, top to bottom (row numbers matter for the wheel math):
//   row 0      hint text
//   row 1      blank
//   row 2      viewport title row
//   rows 3..   viewport body (DEMO_HEIGHT rows)
//   then       filler rows, so the pane itself has something to scroll
// Pane ids allow only letters, digits, `_` and `-` (PaneOpenArgs.id); any
// other character makes $.ui.open reject and the hook calling it fail.
export const DEMO_PANE = 'xray-mod-viewport-demo'
const DEMO_KEY = 'demo'
const DEMO_BODY_TOP = 3
const DEMO_HEIGHT = 12
const DEMO_LINES = Array.from(
  { length: 500 },
  (_, index) => `demo line ${index + 1}: ${'·'.repeat(index % 40)}|`,
)
// The pane's own scroll offset as last passed through ui.scroll; the wheel
// pointer's row is relative to what the pane shows, so we need it to find the
// row in the pane's full tree (viewport-model.ts#isOverViewport).
let demoPaneOffset = 0

// Fold one Intent into the demo viewport's stored state; the atom write
// redraws the pane, which hands the Client its new slice.
const applyToDemo = (
  $: EngineInterface,
  intent: Intent,
) =>
  update($, viewports, all => ({
    ...all,
    [DEMO_KEY]: apply(all[DEMO_KEY] ?? INITIAL, intent, DEMO_LINES.length, DEMO_HEIGHT),
  }))

export const fmt = (n: number): string =>
  Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)

const signed = (n: number): string => (n > 0 ? `+${fmt(n)}` : `-${fmt(-n)}`)

// --- T2 attribution spike: tally each source's share of the window ----------
// Every transcript row passes through the session.append hook below and is
// classified (attribution.ts); the running tally lives in $.state, so a
// module reload keeps it. Keyed "source:item", e.g. "skill:plugin-authoring".
const attribution = atom(
  { plugin: 'xray-mod', key: 'attribution' } as const,
  { ledger: EMPTY_LEDGER, tally: {} },
)

// Fold one row's contributions into the stored tally:
//   1. classify the row against the stored ledger (links results to calls)
//   2. add each contribution's chars to its source:item total
//   3. count a call once, on its first contribution (the tool_use itself)
//   4. remember whether any of an item's chars were linked by arrival order
const recordRow = ($: EngineInterface, row: AttributionRow) =>
  update($, attribution, ({ ledger, tally }) => {
    const out = classify(row, ledger) //                                      1
    const next = { ...tally }
    for (const part of out.contributions) {
      const key = `${part.source}:${part.item}`
      const before = next[key] ?? { source: part.source, item: part.item, chars: 0, calls: 0, isInferred: false }
      next[key] = {
        ...before,
        chars: before.chars + part.chars, //                                  2
        calls: before.calls + (part.callId && !ledger.calls[part.callId] ? 1 : 0), // 3
        isInferred: before.isInferred || part.isInferred === true, //        4
      }
    }

    return { ledger: out.ledger, tally: next }
  })

export const diffRows = (
  rows: Omit<Row, 'delta'>[],
  previous: Snapshot | null,
): Row[] =>
  rows.map(row => {
    const before = previous?.rows.find(one => one.name === row.name)

    return { ...row, delta: before ? row.tokens - before.tokens : 0 }
  })

export const summarize = (rows: Row[]): string =>
  rows
    .filter(row => (row.kind === 'used' || row.kind === 'deferred') && Math.abs(row.delta) >= NOISE)
    .map(row => `${row.name} ${signed(row.delta)}`)
    .join(', ')

const pushShift = ($: EngineInterface, shift: Shift) =>
  update($, log, list => [...list, shift].slice(-LOG_SIZE))

const measure = async (
  $: EngineInterface,
  detail: 'summary' | 'full',
  cause: string,
  isForced = false,
) => {
  const usage = await $.session.usage({ breakdown: detail })
  const b = usage.context.breakdown
  if (!b) return

  const previous = await read($, snapshot)
  const rows = diffRows(
    b.categories.map(c => ({ name: c.name, kind: c.kind, color: c.color, tokens: c.tokens })),
    previous,
  )

  const servers = new Map<string, { loaded: number; deferred: number; tokens: number }>()
  for (const tool of b.mcpTools) {
    const s = servers.get(tool.serverName) ?? { loaded: 0, deferred: 0, tokens: 0 }
    if (tool.isLoaded) s.loaded += 1
    else s.deferred += 1
    s.tokens += tool.tokens
    servers.set(tool.serverName, s)
  }

  const at = await $.clock.now()
  const next: Snapshot = {
    at,
    detail,
    model: b.model,
    total: b.totalTokens,
    max: b.rawMaxTokens,
    percent: b.percentage,
    autoCompactAt: b.autoCompactThreshold,
    rows,
    memory: [...b.memoryFiles].sort((x, y) => y.tokens - x.tokens),
    mcp: [...servers].map(([server, s]) => ({ server, ...s })).sort((x, y) => y.tokens - x.tokens),
    skills: b.skills && {
      included: b.skills.includedSkills,
      total: b.skills.totalSkills,
      tokens: b.skills.tokens,
      top: [...b.skills.skillFrontmatter]
        .sort((x, y) => y.tokens - x.tokens)
        .slice(0, 5)
        .map(s => ({ name: s.name, tokens: s.tokens })),
    },
    agents: b.agents.map(a => ({ name: a.agentType, tokens: a.tokens })),
    // Just what buildTable reads, copied field by field so the stored value
    // stays small: deferred MCP schemas sit outside the window and are dropped.
    breakdown: {
      categories: b.categories.map(c => ({ name: c.name, kind: c.kind, tokens: c.tokens })),
      skills: b.skills && {
        skillFrontmatter: b.skills.skillFrontmatter.map(s => ({ name: s.name, tokens: s.tokens })),
      },
      mcpTools: b.mcpTools
        .filter(tool => tool.isLoaded)
        .map(tool => ({ serverName: tool.serverName, tokens: tool.tokens, isLoaded: true })),
      memoryFiles: b.memoryFiles.map(file => ({ path: file.path, tokens: file.tokens })),
      agents: b.agents.map(agent => ({ agentType: agent.agentType, tokens: agent.tokens })),
    },
  }
  await update($, snapshot, () => next)

  const changes = summarize(rows)
  if (changes !== '' || isForced) {
    await pushShift($, { at, cause, changes: changes || 'no change' })
  }
}

// Measurements run one at a time, in order, so each diff is against the last.
let queue: Promise<void> = Promise.resolve()
// The countMode setting (plugin.json userConfig), set by register() at each
// load. It governs the on-open and after-turn counts: exact -> a full
// breakdown, estimate -> a summary one. Mid-turn counts are always summary.
let countMode: CountMode = 'exact'
const settledDetail = () => (countMode === 'exact' ? 'full' : 'summary')
// Main-thread tool calls since the last measurement, named for the shift log.
const causes: string[] = []

const enqueue = (
  $: EngineInterface,
  detail: 'summary' | 'full',
  cause: string,
  isForced = false,
) => {
  queue = queue.then(() => measure($, detail, cause, isForced)).catch(() => {})
}

// A command's reply after opening a pane: the success line only when the pane
// is actually drawn; otherwise the engine's own reason it waits undrawn
// (UiOpenResult.reason: no surface attached, one that places no panes, ...).
const openedText = (opened: UiOpenResult, okText: string): string =>
  opened.isPlaced ? okText : `Open but not drawn: ${opened.reason}`

const openPane = async ($: EngineInterface) => {
  const opened = await $.ui.open({ id: PANE, title: TITLE })
  enqueue($, settledDetail(), 'opened') // the count mode decides estimate vs exact (T4)

  return opened
}

// What both /xray-mod and /xrm do: open the pane (which starts an exact count).
// The engine prefixes command output with the plugin name, so the text omits it.
const openCommand = async ($: EngineInterface) => ({
  text: openedText(await openPane($), 'Opened; exact count running.'),
})

export const register: Register = (on, options) => {
  // The countMode setting (plugin.json userConfig). Changing it, in /config or
  // with /xray-mod-count, reloads this module, so reading it once here is enough.
  countMode = toCountMode(options.countMode)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'xray-mod',
      description: 'Open the context x-ray: every token, traced to its source',
    })
    await $.command.register({ name: 'xrm', description: 'Same as /xray-mod' })
    await $.command.register({
      name: 'xray-mod-attribution',
      description: 'Preview the context table: static vs active, per source',
    })
    await $.command.register({
      name: 'xray-mod-viewport-demo',
      description: 'T1 spike: open a pane with one scrollable viewport over 500 lines',
    })
    await $.command.register({
      name: 'xray-mod-count',
      description: 'Show or set how xray-mod counts tokens: estimate | exact',
    })

    return next(e)
  })

  // /xray-mod-count [estimate|exact]: shows the mode, or sets it through the
  // engine's config row (xray-mod.countMode), the same one /config shows, so
  // the setting stays the single source of truth. Setting it reloads the mod.
  on('command.run', { command: 'xray-mod-count' }, async ($, e) => {
    const wanted = e.args.trim().toLowerCase()
    const badges = columnBadges(countMode)
    if (wanted === '') {
      return { text: `Count mode: ${countMode} (static ${badges.static}, active ${badges.active}).` }
    }
    if (!COUNT_MODES.includes(wanted as CountMode)) {
      return { text: `Unknown mode "${wanted}". Use: /xray-mod-count ${COUNT_MODES.join(' | ')}` }
    }
    await $.config.set({ key: 'xray-mod.countMode', value: wanted })

    return {
      text:
        wanted === 'exact'
          ? 'Count mode: exact. Tool schemas and memory files are counted by the token-count API (one request each); per-call activity stays estimated.'
          : 'Count mode: estimate. Local estimates only, no API calls.',
    }
  })

  on('command.run', { command: 'xray-mod-viewport-demo' }, async $ => {
    const opened = await $.ui.open({ id: DEMO_PANE, title: 'Viewport spike' })

    return {
      text: openedText(opened, 'Viewport spike opened: wheel over it, click it then use arrows, try [copy].'),
    }
  })

  // Draw the demo pane: hint, the viewport (a Client), then filler.
  //   1. read this viewport's state (offset, collapsed)
  //   2. hand the Client only the visible slice of DEMO_LINES
  //   3. size the Client: title row + body, or the title row alone when collapsed
  on('ui.render', { component: 'Pane', requestId: DEMO_PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    const state = (await read($, viewports))[DEMO_KEY] ?? INITIAL
    const props: ViewportProps = {
      title: 'demo.txt',
      lines: DEMO_LINES.slice(state.offset, state.offset + DEMO_HEIGHT),
      startLine: state.offset,
      total: DEMO_LINES.length,
      height: DEMO_HEIGHT,
      collapsed: state.collapsed,
    }

    return (
      <Box flexDirection="column">
        <Text dimColor>Wheel over the viewport scrolls it; elsewhere scrolls the pane.</Text>
        <Text> </Text>
        {'Client' in elements ? (
          <elements.Client
            key={DEMO_KEY}
            module="./viewport.tsx"
            props={props}
            height={state.collapsed ? 1 : DEMO_HEIGHT + 1}
          />
        ) : (
          // Mobile draws no Client: show the same slice as plain text.
          props.lines.map((line, index) => <Text key={`line-${index}`}>{line}</Text>)
        )}
        {Array.from({ length: 30 }, (_, index) => (
          <Text key={`filler-${index}`} dimColor>
            pane filler {index + 1}
          </Text>
        ))}
      </Box>
    )
  })

  // The viewport posted an Intent (viewport.tsx). Act on it:
  //   - copy:   the FULL text (not just the slice) goes to the clipboard
  //   - expand: pop-out lands in T7; say so instead of doing nothing
  //   - scroll / toggle: fold into the atom, which redraws the pane
  on('ui.message', async ($, e, next) => {
    if (e.requestId !== DEMO_PANE || e.element !== DEMO_KEY) return next(e)
    const intent = e.data as Intent

    if (intent.type === 'copy') {
      const copied = await $.ui.copy({ text: DEMO_LINES.join('\n'), surface: e.surface })
      $.ui.toast(copied.isCopied ? `Copied ${DEMO_LINES.length} lines` : `Copy failed: ${copied.reason}`)
    } else if (intent.type === 'expand') {
      $.ui.toast('Pop-out arrives in T7')
    } else {
      await applyToDemo($, intent)
    }

    return {}
  })

  // The wheel reaches the pane, never the Client. A person's tick whose
  // pointer is over the viewport body scrolls the viewport and the pane stays
  // put (returning without next() leaves the pane where it is); any other
  // scroll moves the pane as usual, and we remember where it went.
  on('ui.scroll', { component: 'Pane', requestId: DEMO_PANE }, async ($, e, next) => {
    const state = (await read($, viewports))[DEMO_KEY] ?? INITIAL
    const isOnViewport =
      e.origin.kind === 'person' &&
      e.pointer !== undefined &&
      !state.collapsed &&
      isOverViewport(demoPaneOffset, e.pointer.row, DEMO_BODY_TOP, DEMO_HEIGHT)

    if (isOnViewport) {
      await applyToDemo($, { type: 'scroll', by: e.by })

      return {}
    }
    demoPaneOffset = e.offset

    return next(e)
  })

  // Every row on its way into the transcript: let it be stored, then classify
  // it. Observe only; a failure here must never cost the session a row.
  on('session.append', async ($, e, next) => {
    const stored = await next(e)
    await recordRow($, toRow(e))

    return stored
  }).catch(($, e, next) => next(e))

  // T3 preview: the two-column table (contributions.ts) built from the live
  // window and the stored tally, as text until the T5 pane draws it.
  //   1. read a breakdown: summary (local estimate) or, in exact mode, full
  //      (the engine counts each tool schema and memory file exactly)
  //   2. build the table: static | active | calls per group, top 3 children;
  //      memory files show their path's tail (display.ts#pathTail)
  //   3. head each column with its badge; close with the sum check
  on('command.run', { command: 'xray-mod-attribution' }, async $ => {
    const { tally } = await read($, attribution)
    const detail = countMode === 'exact' ? 'full' : 'summary'
    const breakdown = (await $.session.usage({ breakdown: detail })).context.breakdown
    if (!breakdown) return { text: 'No breakdown yet: the window has no measured response.' }

    const table = buildTable(breakdown, tally)
    const badges = columnBadges(countMode)
    const cell = (tokens: number) => (tokens ? fmt(tokens) : '—').padStart(9)
    const line = (label: string, row: Node, indent: string) =>
      `${indent}${label.slice(0, 30 - indent.length).padEnd(30 - indent.length)}${cell(row.static)}${cell(row.active)}` +
      `${row.calls ? ` ×${row.calls}` : ''}${row.isInferred ? ' ~' : ''}`
    const lines = table.nodes.flatMap(group => [
      line(group.label, group, ''),
      ...group.children
        .slice(0, 3)
        .map(child => line(group.key === 'memory' ? pathTail(child.label) : child.label, child, '  ')),
    ])
    const sum = table.nodes.reduce((total, group) => total + group.static + group.active, 0)

    return {
      text:
        `${`tokens · ${countMode} mode`.padEnd(30)}${'static'.padStart(9)}${'active'.padStart(9)}\n` +
        `${''.padEnd(30)}${badges.static.padStart(9)}${badges.active.padStart(9)}\n${lines.join('\n')}\n` +
        `sum ${fmt(sum)} of ${fmt(table.total)} used` +
        `${table.scale < 1 ? ` · active scaled ×${table.scale.toFixed(2)} to fit Messages` : ''}`,
    }
  })

  // /xray-mod and its short alias /xrm share one handler (openCommand, above).
  on('command.run', { command: 'xray-mod' }, openCommand)
  on('command.run', { command: 'xrm' }, openCommand)

  // Note which main-thread tools ran; the next model step measures what they
  // added. A skill's body or a searched tool's schema enters the window after
  // the tool result, so measuring at the result would miss it.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId) {
      // A tool's arguments sit on the event itself (e.skill, e.query, ...).
      causes.push(describe(e.tool, e as unknown as Record<string, unknown>))
    }

    return ran
  }).catch(($, e, next) => next(e)) // an observer never blocks a tool

  // turn.step streams, so its hook is an async generator forwarding the chunks.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId) {
      // Subagents run in windows of their own: log their steps, don't measure them.
      await pushShift($, {
        at: await $.clock.now(),
        cause: `subagent step ${e.index}`,
        changes: `${e.messageCount} msgs, own window`,
        agentId: e.agentId,
      })
    } else if (e.index > 0) {
      // Main thread, mid-turn: everything since the last request is in the window now.
      const cause = causes.splice(0).join(', ') || 'between requests'
      enqueue($, 'summary', cause)
    }

    return yield* next(e)
  })

  // After each main turn, when the context fill moved: the exact count.
  // Rate-limit and cost ticks fire this too; a full count there would be waste.
  on('session.measure', ($, e, next) => {
    if (e.changed.includes('context')) {
      enqueue($, settledDetail(), causes.splice(0).join(', ') || 'turn end')
    }

    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    if (!e.agentId) enqueue($, 'summary', `compaction (${e.trigger})`, true)

    return done
  }).catch(($, e, next) => next(e))

  // The opener: a live percentage pill beside the footer's mode labels.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const { Box, Button } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const own = await next(e)
    const label = snap ? `◧ ${snap.percent}%` : '◧ context'

    return (
      <Box>
        {own}
        <Button key="xray-mod" label={label} onPress={() => openPane($)} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const shifts = await read($, log)

    if (!snap) return <Text dimColor>Measuring…</Text>

    const used = snap.rows.filter(row => row.kind !== 'deferred')
    const deferred = snap.rows.filter(row => row.kind === 'deferred')

    return (
      <Box flexDirection="column">
        <Text bold>
          {fmt(snap.total)} / {fmt(snap.max)} ({snap.percent}%) · {snap.model}
        </Text>
        <Text dimColor>
          {snap.detail === 'full' ? 'exact count' : 'estimate'}
          {snap.autoCompactAt ? ` · autocompact at ${fmt(snap.autoCompactAt)}` : ' · autocompact off'}
        </Text>

        <Text> </Text>
        {used.map(row => (
          <Text key={row.name}>
            <Text color={row.color}>■ </Text>
            {row.name.padEnd(22)} {fmt(row.tokens).padStart(7)}{' '}
            {Math.abs(row.delta) >= NOISE && <Text color={row.delta > 0 ? 'warning' : 'success'}>{signed(row.delta)}</Text>}
          </Text>
        ))}
        {deferred.map(row => (
          <Text key={row.name} dimColor>
            □ {row.name.padEnd(22)} {fmt(row.tokens).padStart(7)} (outside window)
          </Text>
        ))}

        {snap.memory.length > 0 && <Text bold>{'\n'}Memory files</Text>}
        {snap.memory.slice(0, 6).map(m => (
          <Text key={m.path} dimColor>
            {fmt(m.tokens).padStart(6)} {m.type.padEnd(8)} {m.path}
          </Text>
        ))}

        {snap.skills && (
          <Text bold>
            {'\n'}Skills {snap.skills.included}/{snap.skills.total} listed · {fmt(snap.skills.tokens)}
          </Text>
        )}
        {snap.skills?.top.map(s => (
          <Text key={s.name} dimColor>
            {fmt(s.tokens).padStart(6)} {s.name}
          </Text>
        ))}

        {snap.mcp.length > 0 && <Text bold>{'\n'}MCP servers</Text>}
        {snap.mcp.slice(0, 6).map(s => (
          <Text key={s.server} dimColor>
            {fmt(s.tokens).padStart(6)} {s.server} ({s.loaded} loaded, {s.deferred} deferred)
          </Text>
        ))}

        <Text bold>{'\n'}Shifts</Text>
        {shifts.length === 0 && <Text dimColor>None yet.</Text>}
        {[...shifts].reverse().map((s, i) => (
          <Text key={`${s.at}-${i}`} dimColor={!!s.agentId}>
            {new Date(s.at).toTimeString().slice(0, 5)} {s.cause} → {s.changes}
          </Text>
        ))}
      </Box>
    )
  })
}
