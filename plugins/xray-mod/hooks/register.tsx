import { atom, read, update } from 'claude-code'
import type { EngineInterface, Hook, Register, SessionMessage, ToolInfo, UiOpenResult } from 'claude-code'

import type { Row, Shift, Snapshot, TurnEntry } from '../types'
import { classify, describe, EMPTY_LEDGER, toRow } from './attribution'
import { ensureHandler } from './claudectl-install'
import { buildTable, conversationLabel, mcpServerNames, rebaseTally } from './contributions'
import { conversationDocument, keep, sinceSeq, textOf } from './conversation-content'
import type { Spoken } from './conversation-content'
import { autocompactText, pillLabel, tabLabels, memoryDocument, pathTail, resolveHref, shiftDocument, toJumpTarget } from './display'
import type { JumpTarget } from './display'
import type { Contribution, Row as AttributionRow } from './attribution'
import { cutName, deferredLine, fitLabelWidth, formatRow, headerLine, isStaticEstimate, labelWidthFor, sumLine, visibleRows } from './table-view'
import type { ViewRow } from './table-view'
import { completeTurn, finishStep, formatLedger, startStep, startTurn, fitLine, STEP_HEAD, stepLine, totalLine, turnTitle } from './ledger'
import { bodyRows, cachedViewport, forgetViewport, laidOut, nextState, sliceProps } from './viewport-host'
import { cutAtEnd, noteDocument, stepDocument, stepRows } from './step-content'
import { apiUserTexts, listingLine, skillDocument } from './skill-content'
import { MESSAGES_READ, messagesDocument } from './messages-content'
import { AGENT_ROWS, AGENTS_SHOWN, agentDocument, definitionPaths } from './agent-content'
import type { AgentRead } from './agent-content'
import { rowCalls, rowTools, toolDocument, wireNames } from './tool-content'
import type { ToolGroup } from './tool-content'
import { documentText, frameFoot, framed, framedWidth, INDENT, layout, rowText, withinBudget } from './viewport-layout'
import type { LineRow, ViewDocument } from './viewport-layout'
import { clampColumn, FOLLOWING, INITIAL, isOverViewport, titleBar } from './viewport-model'
import { maxColumnOf, withinLinesBudget } from './lines-model'
import type { LineSpec, LinesIntent } from './lines-model'
import { captureWindow, recordWindow, scrubbed, scrubLabel, sealWindows, stepScrub, windowTable } from './window-history'
import type { Intent, ViewportProps, ViewportState } from './viewport-model'
import { findSkills, isDeferrable, serversNamed, serversOf, trimAgentListing, trimDeferredTools, trimInstructions, trimSkillListing } from './trim'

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
// Which table groups are open in the pane, keyed by contributions.ts Node.key.
const expanded = atom({ plugin: 'xray-mod', key: 'expanded' } as const, {})
// The turn ledger (ledger.ts): the last main-loop turns, oldest first.
const turns = atom({ plugin: 'xray-mod', key: 'turns' } as const, [])
// Which tab the pane shows: the window's table, the turn ledger (T5b) or
// the transcript (T12).
const tab = atom({ plugin: 'xray-mod', key: 'tab' } as const, 'window')
// The window as it stood at each recent turn (window-history.ts), and which
// one the Window tab shows: null for the live window (T5c).
const windows = atom({ plugin: 'xray-mod', key: 'windows' } as const, [], { shape: 'windows-1' })
const scrub = atom({ plugin: 'xray-mod', key: 'scrub' } as const, null)
// The step whose rows the Turns tab shows in a viewport, or null (T6).
const stepView = atom({ plugin: 'xray-mod', key: 'stepView' } as const, null)
// The table item whose text the Window tab shows in a viewport, by its row
// key (`memory/<path>` T9, `skill/<name>` T10), or null. T9 kept a memory
// file's path under `memoryView`; that stored value is left unread.
const itemView = atom({ plugin: 'xray-mod', key: 'itemView' } as const, null)
// Where each skill invoked this session was loaded from, by name (T10): the
// file a skill's viewport links to. Filled by the skill.prompt observer, the
// only place the engine names a skill's file; a skill never invoked has none.
const skillFiles = atom({ plugin: 'xray-mod', key: 'skillFiles' } as const, {})
// Each pop-out's sequence number (T7): the pop-out pane reads it to redraw.
const popout = atom({ plugin: 'xray-mod', key: 'popout' } as const, 0)
// Bumped as a document page opens in the Context pane or closes (T32), so
// the pane draws again; the page's document is module memory (`reading`).
const readingView = atom({ plugin: 'xray-mod', key: 'reading' } as const, 0)
// How far the Turns tab's lines are panned sideways (lines.tsx): one column
// for every block of them, so the step table moves as one.
const linesPan = atom({ plugin: 'xray-mod', key: 'linesPan' } as const, 0)
// The Window tab's table, drawn in lines Clients too (T8b): how far it is
// panned (a column of its own), and the name column's width a divider drag
// set, null for auto (both clamped when drawn: table-view.ts#labelWidthFor).
const tablePan = atom({ plugin: 'xray-mod', key: 'tablePan' } as const, 0)
const labelWidth = atom({ plugin: 'xray-mod', key: 'labelWidth' } as const, null)

// The tally's total size in chars.
const totalChars = (tally: Readonly<Record<string, { chars: number }>>): number =>
  Object.values(tally).reduce((sum, entry) => sum + entry.chars, 0)
// What the turn ledger diffs to find what a step added (T18): every char
// the main loop ever added, which a compaction's rebase of the tally leaves
// alone (else a step across it would add a negative amount); seeded from the
// tally where an older store has no total.
const runningTotal = (stored: { tally: Readonly<Record<string, { chars: number }>>; total?: number }): number =>
  stored.total ?? totalChars(stored.tally)

// Run an observer's work (a clock read, a tally read, a ledger or log write)
// and swallow any failure, so it can never fail the turn or the model request
// it rides on. Its reads go inside too: a read can reject as well as a write.
const quietly = async (work: () => Promise<unknown>): Promise<void> => {
  try {
    await work()
  } catch {
    // dropped: a missing ledger line beats a failed turn
  }
}

// --- Viewports (T1 spike, finished in T6) -----------------------------------
// Every viewport is drawn through viewport-host.ts, which keeps its document
// laid out (viewport-layout.ts); its scroll offset and collapsed flag live
// in the `viewports` atom, keyed by its Client key.

// A viewport's stored state, or where it starts: the Messages tab's at its
// end, following (T12); every other at its top.
const stateOf = (all: Readonly<Record<string, ViewportState>>, key: string): ViewportState =>
  all[key] ?? (key === MESSAGES_KEY ? FOLLOWING : INITIAL)

// Fold one Intent into a viewport's stored state, against its laid-out
// document, and return the Client's next props (undefined: not a viewport
// drawn since this module loaded). The atom write also redraws the pane.
const applyToViewport = async ($: EngineInterface, key: string, intent: Intent): Promise<ViewportProps | undefined> => {
  const entry = cachedViewport(key)
  if (!entry) return undefined
  let state = INITIAL
  await update($, viewports, all => {
    state = nextState(entry, stateOf(all, key), intent)
    return { ...all, [key]: state }
  })

  return sliceProps(entry, state)
}

// Copy a viewport's whole document, not just the slice in view.
// A surface a pane draws on, as $.ui.copy names it.
type Surface = Parameters<EngineInterface['ui']['copy']>[0]['surface']

const copyViewport = async ($: EngineInterface, key: string, surface: Surface) => {
  const entry = cachedViewport(key)
  if (!entry) return
  const copied = await $.ui.copy({ text: entry.text, surface })
  $.ui.toast(copied.isCopied ? `Copied ${entry.lineCount} lines` : `Copy failed: ${copied.reason}`)
}

// --- The pop-out (T7) -------------------------------------------------------
// A viewport's [open] (or, with no Client, its "open" button) shows its
// whole document in a pane of its own, which scrolls natively; Escape, or
// the pane's own close, closes it. One pop-out at a time: another replaces it.
export const POP_PANE = 'xray-mod-view'
// What the pop-out draws at most. Every tree keeps the engine's bounds
// (20,000 nodes, 32 deep, 100,000 characters serialized, the
// plugin-authoring reference) or is refused, and a large tool result lays
// out to thousands of rows. So the rows stop at a character budget under
// that bound, each row also costing what its Text adds serialized (type,
// key, props: measured by popout.harness.test.ts's one-character rows at
// about 32 a row, 72 back when false style props were drawn), and at a row count well
// under the node bound. The rest are in the pane's own copy
// (viewport-layout.ts#withinBudget).
const POP_BUDGET = { chars: 80_000, rows: 2_000, rowCost: 80 }
// The document popped out, kept at press time (a step's cached document is
// dropped when another step is picked). Module memory: a reload empties it,
// and the pane then says so.
let popped: ViewDocument | undefined

// The document a pop-out that opened behind was shown in the Context pane
// instead (T32), until its back control, and the viewport it was opened
// from, so back can bring that viewport into view again. Module memory, as
// `popped` is; closing or reopening the Context pane drops them.
let reading: ViewDocument | undefined
let readingFrom: string | undefined

// Pop the viewport `key` out:
//   1. keep its document, and bump the `popout` atom so an open pop-out
//      pane draws again with it (an open id only retitles)
//   2. open (or retitle) the pane, asking for the keyboard and for Escape
//      to close it; a pane the surface won't place yet says why
//   3. placed and shown: done
//   4. placed but behind another (T26, owner 2026-12-15: "the open button
//      appears to do nothing"): `focus` is a request the surface refuses
//      while the person holds a pane, as a click in the main pane's viewport
//      gives it them, and then the pop-out opens as a tab behind. No call
//      raises a pane, and none says beforehand that `focus` will be refused.
//      So (T32, owner: "yes try the back control") close that tab again and
//      show the document in the Context pane itself, with a back control
//      (documentPage), its title line at the top of the pane's window. The
//      demo pane's viewport has no Context pane behind
//      it: there a toast says where the pop-out went
const popOut = async ($: EngineInterface, key: string) => {
  const entry = cachedViewport(key)
  if (!entry) return
  popped = entry.document //                                                  1
  await update($, popout, sequence => sequence + 1)
  const opened = await $.ui.open({ id: POP_PANE, title: entry.title, focus: true, closeOnEscape: true }) // 2
  if (!opened.isPlaced) return $.ui.toast(`Pop-out not drawn: ${opened.reason}`)
  const panes = await $.ui.panes().catch(() => [])
  if (!panes.some(pane => pane.id === POP_PANE && !pane.isShown)) return //    3 (a refused list: as shown)
  if (key === DEMO_KEY) return $.ui.toast(`Opened in the "${entry.title}" tab, behind this one`) // 4
  await $.ui.close({ id: POP_PANE }).catch(() => undefined) // a refused close leaves the tab: the page still shows
  // (popped is left to the ui.close hook: a close a later hook keeps the
  // tab up through raises none, and the tab then keeps its document)
  reading = entry.document
  readingFrom = key
  await update($, readingView, sequence => sequence + 1)
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined) // the window stayed where the viewport was
}

// Leave the Context pane's document page (T32's back control) for the tab
// it was opened from, which kept its state (tab, open rows, viewports):
//   1. forget the page and redraw the tab
//   2. scroll the window back to the viewport [open] was pressed in (its
//      Client, or its fallback's Box, carries the viewport's key), since
//      back is pressed with the window at the page's top; `nearest` moves
//      the least that shows it, so the row it opens from stays in view. A
//      refusal (the tab not drawn yet, say) is logged: whether the window
//      lands there is OWNER-CHECKS #15's
const stopReading = async ($: EngineInterface) => {
  const from = readingFrom
  forgetReading() //                                                          1
  await update($, readingView, sequence => sequence + 1)
  if (!from) return
  const moved = await $.ui.scroll({ in: PANE, to: { key: from } }).catch((error: unknown) => ({ deny: String(error) })) // 2
  if (moved.deny) $.ui.log(`xray-mod: back: the window stayed at the top (${moved.deny})`)
}

// Drop the page: the Context pane closing or opening anew (a stale page
// must not stand in for the table). Says whether there was one, for a
// caller whose pane is still drawn and must draw again.
const forgetReading = (): boolean => {
  const wasReading = reading !== undefined
  reading = undefined
  readingFrom = undefined

  return wasReading
}

// A whole document as a page, for the pop-out pane and the Context pane's
// document page alike, top to bottom:
//   1. a title line: the document's title, cut to leave room for the
//      controls beside it (the pop-out's close and copy; the page's back
//      and copy: T24, the controls on the title line)
//   2. the rows within POP_BUDGET, framed as a viewport's are (T23,
//      viewport-layout.ts#framed; no indent: no row above it), every row a
//      plain Text (no Client: the pane scrolls itself)
//   3. the frame's foot, and a line for the rows past the budget
const documentPage = (
  { Box, Text, Button }: Elements,
  prefix: string,
  document: ViewDocument,
  columns: number,
  controls: { label: string; onPress: () => unknown }[],
) => {
  const { rows, gutterWidth } = layout(document, framedWidth(columns, 0))
  const shownRows = withinBudget(rows, gutterWidth, POP_BUDGET)
  const hidden = rows.length - shownRows.length
  const controlsWidth = controls.reduce((width, control) => width + control.label.length + 5, 1) // "[ x ] " each

  return (
    <Box flexDirection="column">
      <Box gap={1}>{/* a cell apart: the terminal draws Buttons touching                     1 */}
        <Text key={`${prefix}/title`} bold>{fitLine(document.title, Math.max(1, columns - controlsWidth))}</Text>
        {controls.map(control => <Button key={`${prefix}/${control.label}`} label={control.label} onPress={control.onPress} />)}
      </Box>
      {rowTexts(Text, prefix, shownRows, gutterWidth) /*                                       2 */}
      <Text key={`${prefix}/foot`} dimColor wrap="truncate-end" maxLines={1}>{frameFoot(columns > 0 ? columns : 40) /* 3 */}</Text>
      {hidden > 0 && <Text dimColor>{`… ${hidden} more rows: copy has them all.`}</Text>}
    </Box>
  )
}

// Copy a page's whole document, and say how it went.
const copyDocument = async ($: EngineInterface, document: ViewDocument, surface: Surface) => {
  const text = documentText(document)
  const copied = await $.ui.copy({ text, surface })
  $.ui.toast(copied.isCopied ? `Copied ${text.split('\n').length} lines` : `Copy failed: ${copied.reason}`)
}

// The surfaces that draw a Client; mobile and vscode have none (the
// plugin-authoring reference), and get a plain fallback instead.
const drawsClient = (surface: Surface) => surface === 'terminal' || surface === 'desktop'

// Viewport Clients that failed, as "surface/key" (the ui.fault hook in
// register()): drawn as the plain fallback from then on, until a reload.
const faulted = new Set<string>()

type Elements = ReturnType<EngineInterface['ui']['resolve']>
// A ui.scroll hook's input (wheelScrollsViewport, below).
type WheelInput = Parameters<Hook<'ui.scroll'>>[1]

// A viewport the wheel may scroll: its Client key, and the pane tree row its
// body starts at (undefined when it isn't drawn: another tab, none open).
type WheelTarget = { key: string; bodyTop: () => Promise<number | undefined> }

// One pane's wheel around the viewports drawn in it; each pane's ui.scroll
// hook asks this, then passes the tick on (next) unless it is taken. (The
// engine wants each hook a literal with $ and next used in place, so the
// shared part is this question, not a hook.)
//   1. where the pane stands now, read once: the offset its last draw was
//      at (paneOffsets). Not `e.offset`, which is where the tick would move
//      the pane (UiScrollInput.offset: "the row it shows now plus `by`")
//   2. a person's tick whose pointer is over a target's body, with
//      somewhere to scroll to: scroll that viewport and answer true (the
//      hook then leaves the pane where it is); a document that fits passes
//      it on. The body spans only the rows drawn: fewer than its height
//      for a short document (viewport-host.ts#bodyRows), none when collapsed
//   3. over none: remember where the pane goes, and answer false
// Every target is tested against the same pane offset (final review F4: a
// first miss used to write the moved offset before the second was tested).
const wheelScrollsViewport = async ($: EngineInterface, e: WheelInput, targets: readonly WheelTarget[]): Promise<boolean> => {
  const row = e.origin.kind === 'person' ? e.pointer?.row : undefined
  const paneAt = paneOffsets[e.requestId] ?? 0 //                                     1
  for (const { key, bodyTop } of row === undefined ? [] : targets) {
    const top = await bodyTop()
    const isCollapsed = ((await read($, viewports))[key] ?? INITIAL).collapsed
    const entry = cachedViewport(key)
    const canScroll = entry !== undefined && entry.layout.rows.length > entry.height // a document that fits can't move
    if (top !== undefined && !isCollapsed && canScroll && isOverViewport(paneAt, row as number, top, bodyRows(key))) {
      await applyToViewport($, key, { type: 'scroll', by: e.by }) //                   2

      return true
    }
  }
  paneOffsets[e.requestId] = e.offset //                                               3

  return false
}

// Does the viewport `key` draw as its Client here (else drawViewport's
// plain fallback): a surface with Clients, and that instance not faulted.
const drawsClientHere = (elements: Elements, surface: Surface, key: string): elements is Extract<Elements, { Client: unknown }> =>
  drawsClient(surface) && 'Client' in elements && !faulted.has(`${surface}/${key}`)

// The pressable lines of the tab in view (Turns: turn titles and step
// lines; Window: group and closing rows), by press id, as the last draw
// made them. A click in a lines Client arrives as a message (the
// ui.message hook in register()), which runs the press found here, as a
// fallback Button's onPress would. Every main-pane draw empties it and
// fills it for its own tab, so a press left from the other tab can't run.
// The ids can't collide: a table row's is its group's key (`skill`,
// `agent#close`), a Turns line's starts `turn/`.
const linePresses = new Map<string, () => unknown>()
// The Client key every block of lines starts with: how ui.message tells them from viewports.
const LINES_PREFIX = 'lines/'
// The Window table's blocks start with this (inside LINES_PREFIX): their
// pans go to `tablePan`, and only they carry a divider to resize.
const TABLE_PREFIX = `${LINES_PREFIX}table/`

// A block of lines (lines-model.ts#LineSpec) under the Client key `key`:
//   - terminal / desktop: one lines.tsx Client, a row per line, drawn from
//     `pan.column` (it pans: a drag, or ←/→ once a click focuses it, as
//     far as `pan.maxColumn`, the whole table's reach)
//   - anywhere else, or after that Client failed there: each line cut to
//     the pane (fitLine), a pressable one as a plain Button keyed by its
//     press id, the rest as Text
// `pan` may carry the Window table's `divider` (lines-model.ts#LinesProps),
// which lets a drag from it resize the name column.
type Pan = { column: number; maxColumn: number; divider?: number }
const drawLines = (elements: Elements, surface: Surface, key: string, lines: LineSpec[], pan: Pan, columns: number): JSX.Element[] => {
  const { Text, Button } = elements
  if (drawsClientHere(elements, surface, key)) {
    return [<elements.Client key={key} module="./lines.tsx" props={{ rows: lines, ...pan }} height={lines.length} />]
  }

  return lines.map((line, index) => {
    const label = fitLine(line.text, columns)
    const press = line.press === undefined ? undefined : linePresses.get(line.press)

    return press ? <Button key={line.press} plain label={label} onPress={press} /> : <Text key={`${key}/${index}`} bold={line.bold} dimColor={line.dim}>{label}</Text>
  })
}

// A tab drawn top to bottom as items: a line (whole, not cut: it pans), or
// an element that is no line (a viewport, a Button, a linked row).
type PaneItem = { line: LineSpec } | { element: JSX.Element }

// The items within the lines' size budget (lines-model.ts#withinLinesBudget),
// so a tab past the engine's tree bound draws its top rather than nothing:
//   1. all the lines fit: the items unchanged
//   2. else the items up to the last line that fits (an element among them
//      stays), then the line counting the rest; whatever follows, elements
//      too, is left out with them
// `isClient`: the lines draw as rows of a lines Client, else each as a Button
// or Text of its own (the fallback): what a line weighs depends on it.
const budgeted = (items: readonly PaneItem[], isClient: boolean): readonly PaneItem[] => {
  const lines = linesOf(items)
  const kept = withinLinesBudget(lines, undefined, isClient)
  if (kept.length === lines.length) return items //                               1
  const fitting = kept.length - 1 // the last kept line is the count
  const out: PaneItem[] = []
  let seen = 0
  for (const item of items) { //                                                   2
    if ('line' in item && (seen += 1) > fitting) break
    out.push(item)
  }

  return [...out, { line: kept[fitting]! }]
}

// The items as drawn: each run of lines between two elements becomes one
// block (drawLines), keyed `prefix` + its place, since a Client can't hold
// another Client (a viewport) or a row the pane must draw itself. Every
// block draws from the one `pan`, so the lines move as one table.
//   1. a line joins the open run
//   2. an element closes the run (drawn as a block) and is drawn itself
//   3. the last run closes at the end
// The items are first held to the lines' size budget (budgeted, below).
const drawBlocks = (elements: Elements, surface: Surface, prefix: string, items: readonly PaneItem[], pan: Pan, columns: number): JSX.Element[] => {
  const drawn: JSX.Element[] = []
  let block: LineSpec[] = []
  const closeBlock = () => {
    if (block.length > 0) drawn.push(...drawLines(elements, surface, `${prefix}${drawn.length}`, block, pan, columns))
    block = []
  }
  for (const item of budgeted(items, drawsClientHere(elements, surface, `${prefix}0`))) {
    if ('line' in item) block.push(item.line) //                                    1
    else (closeBlock(), drawn.push(item.element)) //                                2
  }
  closeBlock() //                                                                    3

  return drawn
}

// The table's title line with its name|static divider shown (T8b): the cell
// at `width`, the static column's first, is a space there (the column name
// is right-aligned in its 9-wide cell), so a │ takes it without moving a column.
const markDivider = (title: string, width: number): string => `${title.slice(0, width)}│${title.slice(width + 1)}`

// The lines among the items: what the pan's reach is measured over (maxColumnOf).
const linesOf = (items: readonly PaneItem[]): LineSpec[] => items.flatMap(item => ('line' in item ? [item.line] : []))

// Laid-out rows as Text rows, each styled as its layout says (a heading
// bold, a fence or quote dim; a style a row lacks is left out, not drawn
// false, which keeps a long pop-out's tree small), keyed under `key`: the fallback's body and
// the pop-out's (viewport.tsx draws the same for the Client), each behind
// the frame's rule (viewport-layout.ts#framed).
const rowTexts = (Text: Elements['Text'], key: string, rows: readonly LineRow[], gutterWidth: number) =>
  rows.map((row, index) => (
    <Text key={`${key}/row-${index}`} bold={row.style === 'heading' || undefined} dimColor={row.style === 'dim' || undefined}>
      {framed(rowText(row, gutterWidth))}
    </Text>
  ))

// The rows a drawn viewport adds to its body's (viewport.tsx): the title
// row above, the frame's foot below.
const FRAME_ROWS = 2

// Draw one viewport from its props (viewport-host.ts#sliceProps):
//   - terminal / desktop: the Client (viewport.tsx), title row + body rows
//     + the frame's foot, INDENT columns in (viewport-layout.ts#framed)
//   - anywhere else, or after that Client failed there (faulted): the same title and slice as plain rows, framed, then buttons
//     for what the Client's keys and title controls do there: a page up or
//     down, collapse, copy (each runs applyToViewport / copyViewport)
// `columns`: the pane's width; the title row is fitted to the region the
// indent leaves of it (0, not laid out yet: no cut).
const drawViewport = ($: EngineInterface, elements: Elements, surface: Surface, key: string, props: ViewportProps, columns: number) => {
  const { Box, Text, Button } = elements
  // The region the viewport draws in: the pane less its indent (T28).
  const region = columns > 0 ? Math.max(1, columns - INDENT) : 0
  if (drawsClientHere(elements, surface, key)) {
    // Title row + body + the frame's foot; a document shorter than the body
    // takes only its rows; collapsed, the title row alone (viewport.tsx).
    const bodyRows = Math.min(props.height, props.total)
    return (
      // A column, as the fallback's is: in a row Box (Ink's default) the
      // Client would be as wide as it last drew, and a collapsed one would
      // reopen at its title's width (review, finding 3).
      <Box key={`${key}/frame`} flexDirection="column" marginLeft={INDENT}>
        <elements.Client key={key} module="./viewport.tsx" props={props} height={props.collapsed ? 1 : bodyRows + FRAME_ROWS} />
      </Box>
    )
  }
  // The title row up to its first control: "▾ demo  1–12/540".
  // Its controls are Buttons on a row of their own, so the title row needs
  // no room for them: built whole, then fitted to the region.
  const bar = titleBar(props.title, props.startLine, props.rows.length, props.total, props.collapsed)
  const title = fitLine(bar.text.slice(0, bar.hits[1]?.from ?? bar.text.length).trimEnd(), region > 0 ? region : Infinity)
  const scroll = (by: number) => applyToViewport($, key, { type: 'scroll', by })
  // Page buttons only when there is somewhere to page to: open, and longer
  // than the viewport. The toggle is a word (a Button draws its own frame).
  const canPage = !props.collapsed && props.total > props.height

  return (
    <Box key={key} flexDirection="column" marginLeft={INDENT}>
      <Text bold>{title}</Text>
      {!props.collapsed && rowTexts(Text, key, props.rows, props.gutterWidth)}
      {/* one row on every surface: the wheel counts on it (shiftRowsBelow) */}
      {!props.collapsed && <Text key={`${key}/foot`} dimColor wrap="truncate-end" maxLines={1}>{frameFoot(region > 0 ? region : 40)}</Text>}
      {/* A cell apart: the terminal draws Buttons touching (a faulted Client lands here). */}
      <Box gap={1}>
        {canPage && <Button key={`${key}/up`} label="▲ page" onPress={() => scroll(-props.height)} />}
        {canPage && <Button key={`${key}/down`} label="▼ page" onPress={() => scroll(props.height)} />}
        <Button key={`${key}/toggle`} label={props.collapsed ? 'expand' : 'collapse'} onPress={() => applyToViewport($, key, { type: 'toggle' })} />
        <Button key={`${key}/open`} label="open" onPress={() => popOut($, key)} />
        <Button key={`${key}/copy`} label="copy" onPress={() => copyViewport($, key, surface)} />
      </Box>
    </Box>
  )
}

// --- The demo pane: one viewport over a document in all three modes -------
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
// A markdown section, a text one, and 500 lines of code: the three modes.
export const DEMO_DOCUMENT: ViewDocument = {
  title: 'demo',
  sections: [
    {
      heading: 'About',
      mode: 'markdown',
      body: [
        '# Viewport demo',
        '- the wheel over it scrolls it; anywhere else scrolls the pane',
        '- click it, then up / down / page up / page down / home / end',
        '- the ▾ marker collapses it; [copy] copies the whole document',
        '```',
        'a fenced block: dim, and cut like code',
        '```',
      ].join('\n'),
    },
    {
      heading: 'Notes',
      mode: 'text',
      body: 'Text mode wraps each line to the width of the pane, so a long paragraph like this one takes as many rows as it needs and never runs off the edge.',
    },
    {
      heading: 'demo.txt',
      mode: 'code',
      body: Array.from({ length: 500 }, (_, index) => `demo line ${index + 1}: ${'·'.repeat(index % 40)}|`).join('\n'),
    },
  ],
}
// Each pane's own scroll offset (by requestId): the window's first row as
// the pane last drew (its render props' scroll.offset) or as ui.scroll last
// moved it. The wheel pointer's row is relative to what the pane shows, so
// we need it to find the row in the pane's full tree
// (viewport-model.ts#isOverViewport, wheelScrollsViewport).
const paneOffsets: Record<string, number> = {}

// --- The Window tab's shift log viewport (T8c) ------------------------------
// The live window's last LOG_SIZE shifts, newest first, in a viewport this
// many rows high, so the log scrolls in place instead of with the pane.
const SHIFT_KEY = 'shifts'
const SHIFT_HEIGHT = 6
// The pane tree rows under the log viewport's body as last drawn: 1 for the
// Client (the frame's foot), 2 for the fallback (the foot, its button row); undefined while it isn't drawn
// (Turns tab, a past window, an empty log). The log is the pane's last
// thing, so the wheel finds its body from the tree's bottom. Module memory
// like paneOffsets and stepBodyTop: with a Client surface and a fallback
// one both drawing the pane, the last draw wins (ui.scroll names no surface).
let shiftRowsBelow: number | undefined

// --- The Turns tab's step viewport (T6) ------------------------------------
// One viewport, under the step line it opens from, over that step's rows.
const STEP_KEY = 'step'
const STEP_HEIGHT = 12
// Why a step's "added" can exceed what its viewport shows.
const STEP_NOTE = '"added" also counts engine injections the transcript does not list.'
// The main pane's rows above either tab's own: the header, the autocompact
// row, the tabs, a blank (the 'Pane' ui.render hook, below).
const PANE_HEAD_ROWS = 4
// The main pane's tree row where the open step viewport's body starts, set
// as the pane draws (undefined: none open): the wheel routing's input.
let stepBodyTop: number | undefined

// --- The Messages tab's transcript viewport (T12) ---------------------------
// One viewport, the tab's whole body, over the main transcript's newest rows
// (messages-content.ts); it follows the end as rows land (stateOf).
const MESSAGES_KEY = 'messages'
const MESSAGES_HEIGHT = 20
// The main pane's tree row where its body starts: the pane's head, then the
// viewport's title row.
const MESSAGES_BODY_TOP = PANE_HEAD_ROWS + 1

// The transcript's newest rows as a document; a read denied or failing: a note.
const readMessages = async ($: EngineInterface): Promise<ViewDocument> => {
  try {
    const rows = await $.session.messages({ last: MESSAGES_READ })

    return Array.isArray(rows) ? messagesDocument(rows) : noteDocument('transcript', "Can't read the transcript.")
  } catch {
    return noteDocument('transcript', "Can't read the transcript.")
  }
}

// --- The Window tab's item viewport (T9 memory, T10 skills, T11 tools, T13 agents, T20 conversation)
// One viewport, under the table item row it opens from, over that item's
// text: a memory file's, read from disk; a skill's runs, or an MCP server's
// or a built-in tool's calls, read from the transcript. The text lives in the viewport cache (viewport-host.ts),
// module memory, never in an atom: it can be long.
const ITEM_KEY = 'item'
const ITEM_HEIGHT = 12
// The table groups whose items open a viewport (contributions.ts LABELS keys).
const OPENS = new Set(['memory', 'skill', 'mcp', 'tool', 'agent', 'conversation'])
// The most of a memory file one read takes; a longer file shows this much
// and a note (display.ts#memoryDocument). Memory files run a few KiB.
const MEMORY_READ_BYTES = 256 * 1024
// The main pane's tree row where the open item viewport's body starts, set
// as the pane draws (undefined: none drawn): the wheel routing's input, as
// stepBodyTop is the Turns tab's.
let itemBodyTop: number | undefined
// The open tool row's `$.tool.list()`, listed once per open (readTools): the
// descriptions don't change in a session, and a list runs every plugin's
// tool.list hooks. Dropped with the viewport's text when a row is picked.
let itemToolList: ToolInfo[] | undefined
// The open agent row's definition file (readDefinition), read once per open;
// null: looked for, none found. Dropped with the tool list on a pick.
let itemDefinition: { path: string; text: string } | null | undefined

// A memory file's text as a document:
//   1. its size, to know whether one read takes all of it
//   2. the text, at most MEMORY_READ_BYTES of it (fs.read rejects past 4 MiB)
//   3. a read refused or failing (moved, deleted, a hook said no): a note
const readMemory = async ($: EngineInterface, path: string): Promise<ViewDocument> => {
  try {
    const { size } = await $.fs.stat(path) //                                    1
    const text = await $.fs.read(path, { length: MEMORY_READ_BYTES }) //        2

    return memoryDocument(path, typeof text === 'string' ? text : '', size > MEMORY_READ_BYTES ? MEMORY_READ_BYTES : undefined)
  } catch {
    return noteDocument(pathTail(path), "Can't read it: moved, deleted or refused since it was counted.") // 3
  }
}

// A document built from the main transcript:
//   1. its rows, as a read with no arguments lists them: the newest 4096
//   2. built into the document by `build`
//   3. a read denied or failing: a note
const readTranscript = async (
  $: EngineInterface,
  title: string,
  build: (rows: readonly SessionMessage[]) => ViewDocument | Promise<ViewDocument>,
): Promise<ViewDocument> => {
  const gone = noteDocument(title, "Can't read the transcript.")
  try {
    const rows = await $.session.messages() //                                   1

    return Array.isArray(rows) ? await build(rows) : gone //                     2
  } catch {
    return gone //                                                               3
  }
}

// An MCP server's or a built-in tool's calls as a document
// (tool-content.ts#toolDocument):
//   1. the names its calls are filed under (`names`: the row's label, and a
//      server's wire names: tool-content.ts#wireNames)
//   2. its calls in the transcript, and what its tools say they do from
//      `$.tool.list()`; a refused list shows the calls alone
const readTools = ($: EngineInterface, row: ViewRow, names: ReadonlySet<string>): Promise<ViewDocument> =>
  readTranscript($, row.label, async rows => {
    const group = row.groupKey as ToolGroup
    // 2, listed once per open; a refused list isn't kept, so the next re-read tries again
    itemToolList ??= await $.tool.list().catch(() => undefined)
    const listed = itemToolList ?? []

    return toolDocument(row.label, group, rowCalls(rows, group, names), rowTools(listed, group, names))
  })

// An agent type's row as a document (agent-content.ts#agentDocument):
//   1. the session's agents of that type, newest first (a refused list: none)
//   2. the newest AGENTS_SHOWN's own conversations, AGENT_ROWS rows each
//      (a read denied or failing: that agent's "can't read")
//   3. its definition file, best-effort (readDefinition), read once per
//      open (`itemDefinition`): it doesn't change while the row is open
const readAgents = async ($: EngineInterface, type: string, source: string | undefined): Promise<ViewDocument> => {
  const listed = await $.agent.list().catch(() => []) //                                            1
  const mine = listed.filter(info => info.type === type).sort((a, b) => b.startTime - a.startTime)
  const agents: AgentRead[] = await Promise.all(mine.map(async (info, index) => { //                2
    if (index >= AGENTS_SHOWN) return { info, rows: undefined } // not shown: not read
    const rows = await $.session.messages({ agentId: info.id, last: AGENT_ROWS }).catch(() => undefined)
    return { info, rows: Array.isArray(rows) ? rows : undefined }
  }))
  if (itemDefinition === undefined) itemDefinition = (await readDefinition($, type, source)) ?? null // 3, once per open

  return agentDocument(type, agents, itemDefinition ?? undefined)
}

// An agent type's definition file, best-effort: the first of definitionPaths
// that reads. Only a settings source (projectSettings: the session's folder;
// userSettings: HOME, else USERPROFILE) is looked up at all.
const readDefinition = async ($: EngineInterface, type: string, source: string | undefined) => {
  if (source !== 'projectSettings' && source !== 'userSettings') return undefined
  const cwd = source === 'projectSettings' ? await $.session.cwd().catch(() => undefined) : undefined
  const home = source === 'userSettings'
    ? (await $.env.get('HOME').catch(() => undefined)) ?? (await $.env.get('USERPROFILE').catch(() => undefined))
    : undefined
  for (const path of definitionPaths(source, type, cwd, home)) {
    const text = await $.fs.read(path, { length: MEMORY_READ_BYTES }).catch(() => undefined)
    if (typeof text === 'string') return { path, text }
  }

  return undefined
}

// The skill listings stored since this module loaded (T29): each
// `skill_listing` attachment row's text as session.append hands it over,
// newest last, the last LISTINGS_KEPT. The engine's own record of what it
// listed, whichever channel the request then sends it on. Module memory: a
// reload empties it (readSkill then falls back to the API form).
const LISTINGS_KEPT = 8
let listings: string[] = []

// A skill's row as a document (skill-content.ts#skillDocument): its runs
// from the rows, its listing line from (review round 2):
//   1. the listings stored since load (listings), when one names it
//   2. else the Messages API form, where reminders are text blocks: a listing
//      attached before the module loaded. Not always there: "reminders
//      promoted to system turns" are in no message (ApiMessage.content), nor
//      is a listing behind a compaction. Read only when 1 found nothing, as
//      it is the whole conversation
//   3. else the rows' texts (in live use they held none: S6)
const readSkill = ($: EngineInterface, name: string): Promise<ViewDocument> =>
  readTranscript($, name, async rows => {
    if (listingLine(listings, name) !== undefined) return skillDocument(name, rows, listings) //  1
    const api = await $.session.messages({ as: 'api' }).catch(() => undefined) //              2

    return skillDocument(name, rows, Array.isArray(api) ? apiUserTexts(api) : []) //           3 (skillDocument's own fallback)
  })

// An openable item row's document, by its group: a memory file's text (its
// path is the row's source), a skill's runs (its name is the label), an
// agent type's agents (`agentSource`: its breakdown source), a
// Conversation item's kept texts (T20: spoken), else a tool row's calls
// (`names`, as readTools takes them).
const readItem = ($: EngineInterface, row: ViewRow, names: ReadonlySet<string>, agentSource?: string): Promise<ViewDocument> =>
  row.groupKey === 'memory' && row.source ? readMemory($, row.source)
  : row.groupKey === 'skill' ? readSkill($, row.label)
  : row.groupKey === 'agent' ? readAgents($, row.label, agentSource)
  : row.groupKey === 'conversation' ? Promise.resolve(conversationDocument(row.label, spoken.get(row.label) ?? []))
  : readTools($, row, names)

// Where a step ends:
//   - the next step's start anchor
//   - its turn's end, for the turn's last step
//   - a turn that never ended (a killed session, a reload before
//     turn.complete): the following turn's first step start, so the step
//     doesn't run on through every later turn (it does take in that turn's
//     prompt, stored before its first step)
//   - undefined: the turn is still running
const stepEnd = (turn: TurnEntry, position: number, following?: TurnEntry): string | undefined =>
  turn.steps[position + 1]?.startUuid ?? turn.endUuid ?? following?.steps[0]?.startUuid

// A step's rows as a document (step-content.ts explains the reads):
//   1. no start anchor: the step ran before anchors were kept
//   2. every row since its start; no end yet (still running): all of them
//   3. the end anchor listed among them: cut there
//   4. not listed: every row since the end, and the difference is the step's
//   5. a read denied, or failing: the rows are gone (compaction, rewind)
const readStep = async ($: EngineInterface, turn: TurnEntry, position: number, following?: TurnEntry): Promise<ViewDocument> => {
  const step = turn.steps[position]
  const title = `step ${step?.index ?? position} · what it added`
  if (!step?.startUuid) return noteDocument(title, 'Not recorded: this step ran before xray-mod kept its anchors.') // 1
  const gone = noteDocument(title, 'No longer in the transcript: compacted or rewound since.')
  try {
    const sinceStart = await $.session.messages({ after: step.startUuid })
    if (!Array.isArray(sinceStart)) return gone //                                                                5
    const end = stepEnd(turn, position, following)
    if (end === undefined) return stepDocument(title, sinceStart) //                                              2
    const cut = cutAtEnd(sinceStart, end) //                                                                      3
    if (cut) return stepDocument(title, cut)
    const sinceEnd = await $.session.messages({ after: end }) //                                                  4
    if (!Array.isArray(sinceEnd)) return gone //                                                                  5

    return stepDocument(title, stepRows(sinceStart, sinceEnd))
  } catch {
    return gone
  }
}

export const fmt = (n: number): string =>
  Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)

const signed = (n: number): string => (n > 0 ? `+${fmt(n)}` : `-${fmt(-n)}`)

// --- Attribution (T2): tally each source's share of the window ---------------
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
//   5. remember the stored row's uuid: the turn ledger's anchor (ledger.ts);
//      a row stored without one leaves the last anchor standing; and add
//      its chars to the running total (runningTotal)
// Main-loop rows only (T18): a subagent's rows are in its own window, not
// the main one this tally reconciles against (the append hook keeps them out).
// Resolves to the row's contributions (the Conversation rows keep its text
// by them: keepSpoken).
const recordRow = async ($: EngineInterface, row: AttributionRow, uuid: string | undefined): Promise<Contribution[]> => {
  let contributions: Contribution[] = []
  await update($, attribution, stored => {
    const { ledger, tally, lastUuid } = stored
    const out = classify(row, ledger) //                                      1
    contributions = out.contributions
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

    const added = out.contributions.reduce((sum, part) => sum + part.chars, 0)

    return { ...stored, ledger: out.ledger, tally: next, lastUuid: uuid ?? lastUuid, total: runningTotal(stored) + added } // 5
  })

  return contributions
}

// --- The Conversation rows' kept texts (T20, conversation-content.ts) ------
// By the row's label, newest last; module memory, as the viewport cache is.
const spoken = new Map<string, Spoken[]>()
// The last sequence number given out: a compaction keeps what came after
// the number it read as it began (sinceSeq).
let spokenSeq = 0

// Keep a stored row's text under each Conversation item its contributions
// went to (a row goes to one at most: classify() files a row's text once).
const keepSpoken = (contributions: readonly Contribution[], text: string) => {
  for (const part of contributions) {
    const label = conversationLabel(part.source, part.item)
    if (label === undefined || text === '') continue
    spokenSeq += 1
    spoken.set(label, keep(spoken.get(label) ?? [], spokenSeq, text))
  }
}

// The two details' baselines (T18): stored, or for a snapshot from before
// them, its own rows as its detail's.
type Baselines = NonNullable<Snapshot['baselines']>
const baselinesOf = (previous: Snapshot | null): Baselines =>
  previous?.baselines ?? (previous ? { [previous.detail]: previous.rows } : {})

// The baselines after a count at `detail` took `rows` (deltas against its
// own baseline): its own becomes those rows; the other's, where there is
// one, moves by the same deltas, so the change just logged isn't logged
// again when the other detail next counts. With no baseline of its own a
// count logs nothing (its deltas are 0), and the other's stays put.
export const advanceBaselines = (baselines: Baselines, detail: 'summary' | 'full', rows: readonly Row[]): Baselines => {
  const other = detail === 'full' ? 'summary' : 'full'
  const delta = new Map(rows.map(row => [row.name, row.delta]))
  const theirs = baselines[other]

  return {
    [detail]: rows.map(row => ({ ...row, delta: 0 })),
    ...(theirs ? { [other]: theirs.map(row => ({ ...row, tokens: row.tokens + (delta.get(row.name) ?? 0), delta: 0 })) } : {}),
  }
}

// A count's logged rows and the baselines after it (T18, re-review F3).
// Both baselines must be seeded at one moment: seeded apart, whatever the
// window grew in between bounces from one to the other on every later pair
// of counts (a mid-turn entry 10k low, the turn's end 10k high, for ever).
// A summary count sends no requests, so a full count that finds either
// baseline missing takes one too (`companion`, the same moment's summary):
//   1. a full count with a companion: its deltas are against the full
//      baseline if there is one, else the summary side's (companion against
//      the summary baseline), else none; both baselines become this moment
//   2. a summary count with no baseline of its own while a full one exists
//      (a snapshot from before T18): logs nothing and seeds nothing, so the
//      next full count seeds both together (1)
//   3. otherwise: diffed against its own baseline, which advances the
//      other's too (advanceBaselines)
type Counted = Omit<Row, 'delta'>[]
export const settleCount = (
  baselines: Baselines,
  detail: 'summary' | 'full',
  counted: Counted,
  companion?: Counted,
): { rows: Row[]; baselines: Baselines } => {
  const still = (rows: Counted) => rows.map(row => ({ ...row, delta: 0 }))
  if (detail === 'full' && companion) { //                                      1
    const side = baselines.full
      ? diffRows(counted, { rows: baselines.full })
      : diffRows(companion, baselines.summary ? { rows: baselines.summary } : null)
    const delta = new Map(side.map(row => [row.name, row.delta]))

    return {
      rows: counted.map(row => ({ ...row, delta: delta.get(row.name) ?? 0 })),
      baselines: { full: still(counted), summary: still(companion) },
    }
  }
  if (detail === 'summary' && !baselines.summary && baselines.full) return { rows: still(counted), baselines } // 2
  const rows = diffRows(counted, baselines[detail] ? { rows: baselines[detail] } : null) // 3

  return { rows, baselines: advanceBaselines(baselines, detail, rows) }
}

// Each row's change against `previous`'s rows (none: no change anywhere).
export const diffRows = (
  rows: Omit<Row, 'delta'>[],
  previous: Pick<Snapshot, 'rows'> | null,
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

// Does `shift` update the log's newest entry rather than add one (T18, final
// review F3): a subagent's step following the same agent's last step, so one
// agent's run is one updating line rather than a dozen that push everything
// else out of the LOG_SIZE entries kept.
const isFold = (list: readonly Shift[], shift: Shift): boolean =>
  shift.agentId !== undefined && list[list.length - 1]?.agentId === shift.agentId

// The log with `shift` added, or folded into the newest entry (isFold).
export const addShift = (list: readonly Shift[], shift: Shift): Shift[] =>
  (isFold(list, shift) ? [...list.slice(0, -1), shift] : [...list, shift]).slice(-LOG_SIZE)

// Log a shift (addShift). A new entry puts the log's viewport (T8c) back at
// its top, where it is drawn, so a scrolled log never hides the newest; a
// fold leaves the view where it is.
const pushShift = async ($: EngineInterface, shift: Shift) => {
  if (!isFold(await read($, log), shift)) await update($, viewports, all => ({ ...all, [SHIFT_KEY]: { ...(all[SHIFT_KEY] ?? INITIAL), offset: 0 } }))
  await update($, log, entries => addShift(entries, shift))
}

// How a measurement is run beyond its detail and cause:
//   - isForced:  log a shift even when nothing moved
//   - captureTurnId: file the window under this turn (T5c, window-history.ts).
//     Bound when the measurement is queued, since by the time it runs the
//     next turn may have started. Only the session.measure hook sets it
//     (after a turn, or mid-turn when a tick moved the context).
type MeasureOptions = { isForced?: boolean; captureTurnId?: string }

const measure = async (
  $: EngineInterface,
  detail: 'summary' | 'full',
  cause: string,
  { isForced = false, captureTurnId }: MeasureOptions = {},
) => {
  const usage = await $.session.usage({ breakdown: detail })
  const b = usage.context.breakdown
  if (!b) return

  // Diff like against like (T18, final review F3): a summary count and a
  // full one read the same window differently (Checkpoint B: hundreds to
  // thousands of tokens apart), and the counts alternate them, mid-turn
  // and at the turn's end. So each detail keeps a baseline of its own
  // (Snapshot.baselines, advanceBaselines above), meaning "what has been reported, as this detail
  // counts it"; a count is diffed against its own, and the deltas it logs
  // advance the other's too, so a change is reported once. Both are seeded
  // at one moment (settleCount): a full count missing either takes a
  // summary count alongside.
  const previous = await read($, snapshot)
  const baselines = baselinesOf(previous)
  const categoriesOf = (counted: typeof b) => counted.categories.map(c => ({ name: c.name, kind: c.kind, tokens: c.tokens }))
  const isSeeding = detail === 'full' && !(baselines.full && baselines.summary)
  const alongside = isSeeding ? (await $.session.usage({ breakdown: 'summary' })).context.breakdown : undefined
  const { rows, baselines: settled } = settleCount(baselines, detail, categoriesOf(b), alongside && categoriesOf(alongside))

  // The static rows mid-turn (T19, review rounds 2 and 3): a summary
  // count's item lists are local estimates, and T19 promised exact static
  // numbers. So a summary count:
  //   1. while no static category moved against its own baseline (`rows`:
  //      every used row but Messages within NOISE), keeps the last full
  //      count's breakdown whole, its Messages row alone set to the
  //      summary's: the static rows and the System row (total less Messages
  //      less the items) stay exactly as last counted, Messages is live.
  //      A full count is that (detail), or a summary that kept one
  //      (itemsDetail), so it chains through a turn's steps
  //   2. once one moved (a ToolSearch loading schemas, a nested memory file):
  //      its own breakdown, so the new row shows at once, unmarked as exact
  //      (itemsDetail absent; the sum line says so until the turn's full
  //      count: table-view.ts#sumLine). Kept, the growth would have landed
  //      on the System row instead
  //      A row new since the baseline (a category the engine first lists
  //      mid-turn) has no delta (diffRows: 0), so it counts as moved by its
  //      size (review round 4)
  const isMessages = (name: string) => /^messages$/i.test(name)
  const isNew = (name: string) => !(baselines[detail] ?? []).some(one => one.name === name)
  const staticMoved = rows.some(row =>
    row.kind === 'used' && !isMessages(row.name) && (Math.abs(row.delta) >= NOISE || (isNew(row.name) && row.tokens >= NOISE)))
  const exactItems = detail === 'summary' && !staticMoved && previous && (previous.detail === 'full' || previous.itemsDetail === 'full') ? previous.breakdown : undefined
  const liveMessages = b.categories.find(c => c.kind === 'used' && isMessages(c.name))?.tokens ?? 0
  const keptTotal = exactItems?.categories.reduce((sum, c) => sum + (c.kind !== 'used' ? 0 : isMessages(c.name) ? liveMessages : c.tokens), 0)
  const at = await $.clock.now()
  const next: Snapshot = {
    at,
    detail,
    model: b.model,
    // Kept (1, above), the header reads what the table sums, the last full
    // count's statics and live Messages, not the summary's own total, so
    // the two never disagree by the summary/full gap (review round 4)
    total: keptTotal ?? b.totalTokens,
    max: b.rawMaxTokens,
    percent: keptTotal !== undefined && b.totalTokens > 0 ? Math.round((b.percentage * keptTotal) / b.totalTokens) : b.percentage,
    autoCompactAt: b.autoCompactThreshold,
    rows,
    baselines: settled,
    ...(detail === 'full' || exactItems ? { itemsDetail: 'full' as const } : {}),
    // Just what buildTable reads, copied field by field so the stored value
    // stays small: deferred MCP schemas sit outside the window and are dropped,
    // but every server's two names are kept first (mcpServers), loaded or not.
    breakdown: exactItems ? { ...exactItems, categories: exactItems.categories.map(c => (c.kind === 'used' && isMessages(c.name) ? { ...c, tokens: liveMessages } : c)) } : {
      categories: b.categories.map(c => ({ name: c.name, kind: c.kind, tokens: c.tokens })),
      skills: b.skills && {
        skillFrontmatter: b.skills.skillFrontmatter.map(s => ({ name: s.name, tokens: s.tokens })),
      },
      mcpTools: b.mcpTools
        .filter(tool => tool.isLoaded)
        .map(tool => ({ serverName: tool.serverName, tokens: tool.tokens, isLoaded: true })),
      mcpServers: mcpServerNames(b),
      memoryFiles: b.memoryFiles.map(file => ({ path: file.path, tokens: file.tokens })),
      agents: b.agents.map(agent => ({ agentType: agent.agentType, tokens: agent.tokens, source: agent.source })),
    },
  }
  await update($, snapshot, () => next)

  // File this window under its turn (T5c): the table as the pane would draw
  // it now, folded small. Its own failure must not cost the shift log below.
  if (captureTurnId) {
    await quietly(async () => {
      const { tally } = await read($, attribution)
      const ledgerIds = (await read($, turns)).map(turn => turn.turnId)
      const window = captureWindow(buildTable(next.breakdown, tally), {
        turnId: captureTurnId,
        at,
        detail,
        model: next.model,
        total: next.total,
        max: next.max,
        percent: next.percent,
        isSealed: false,
      })
      await update($, windows, list => recordWindow(list, window, ledgerIds))
    })
  }

  const changes = summarize(rows)
  if (changes !== '' || isForced) {
    await pushShift($, { at, cause, changes: changes || 'no change' })
  }
}

// Measurements run one at a time, in order, so each diff is against the last.
let queue: Promise<void> = Promise.resolve()
// The detail of every settled count (on open, at a turn's end, after a
// compaction, /xray-mod-attribution): the full breakdown, which counts each
// tool schema and memory file exactly. There was an `estimate` count mode
// (summary counts, no requests) until T19 (owner, 2026-12-15: "no reason to
// have estimated at all anymore"). Mid-turn counts stay summary: they cost
// nothing, and the baselines diff each detail against its own (settleCount).
const SETTLED_DETAIL = 'full'
// The jumpTarget setting (plugin.json userConfig), set by register() at each
// load: where a source link sends a file (display.ts#resolveHref).
let jumpTarget: JumpTarget = 'os'
// Main-thread tool calls since the last measurement, named for the shift log.
const causes: string[] = []

// Run `job` after every measurement queued so far, failures swallowed.
const later = (job: () => Promise<unknown>) => {
  queue = queue.then(job).then(() => {}, () => {})
}

// Measurements running now (T16): the footer pill's wave inverts while it
// is above 0. Module memory, as the queue is: a reload starts both over.
let measuring = 0
// Why the last measurement failed, cleared by the next that lands (M4); the
// pane says it while it has no count to draw.
let measureError: string | undefined

// Queue a measurement. While it runs it is counted in `measuring`, and the
// footer redrawn, so the pill's wave inverts meanwhile (T16):
//   1. its turn in the queue: counted, the pill redrawn
//   2. measured (a failure is the queue's to swallow)
//   3. done either way: uncounted, the pill redrawn
const enqueue = (
  $: EngineInterface,
  detail: 'summary' | 'full',
  cause: string,
  options: MeasureOptions = {},
) =>
  later(async () => {
    measuring += 1 //                                                                       1
    await quietly(async () => $.ui.invalidate('ui.render'))
    try {
      await measure($, detail, cause, options) //                                           2
      measureError = undefined
    } catch (error) {
      measureError = error instanceof Error ? error.message : String(error)
      throw error // the queue swallows it (later)
    } finally {
      measuring = Math.max(0, measuring - 1) //                                             3
      await quietly(async () => $.ui.invalidate('ui.render'))
    }
  })

// A command's reply after opening a pane: the success line only when the pane
// is actually drawn; otherwise the engine's own reason it waits undrawn
// (UiOpenResult.reason: no surface attached, one that places no panes, ...).
const openedText = (opened: UiOpenResult, okText: string): string =>
  opened.isPlaced ? okText : `Open but not drawn: ${opened.reason}`

const openPane = async ($: EngineInterface) => {
  // An open from the pill or /xrm shows the tabs, not a page left up (T32).
  if (forgetReading()) await update($, readingView, sequence => sequence + 1)
  const opened = await $.ui.open({ id: PANE, title: TITLE })
  enqueue($, SETTLED_DETAIL, 'opened')

  return opened
}

// What both /xray-mod and /xrm do: open the pane (which starts a count).
// The engine prefixes command output with the plugin name, so the text omits it.
// --- Trimming (trim.ts), off unless the `trim` setting is on ----------------
// Each MCP server's full instructions, cut in the prompt and still to be
// handed over, by the server's name as its tools spell it. Module memory: a
// reload mid-session drops them, and the cut text stands.
let heldInstructions: Record<string, string> = {}

// The tool that finds a skill a very long list left out, as the model names it.
const FIND_SKILL = 'mcp__xray-mod__find_skill'

const toolNames = async ($: EngineInterface): Promise<readonly string[]> => (await $.tool.list()).map(tool => tool.name)

const openCommand = async ($: EngineInterface) => ({
  text: openedText(await openPane($), 'Opened; count running.'),
})

export const register: Register = (on, options) => {
  // The jumpTarget setting (plugin.json userConfig). Changing it in /config
  // reloads this module, so reading it once here is enough.
  jumpTarget = toJumpTarget(options.jumpTarget)
  // The trim setting: read here once too. Off, no trimming hook does anything
  // but pass its event on, so xray-mod stays the observer it is by default.
  const isTrimming = options.trim === 'on'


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
      name: 'xray-mod-turns',
      description: 'The turn ledger: what each recent turn and step cost and added',
    })
    // Trimming's lookup, itself behind ToolSearch (the engine's placement).
    if (isTrimming) {
      await $.tool.register({
        name: 'find_skill',
        description: 'Find installed skills by a word or two of the task. Returns matching skill names with their descriptions; run one with the Skill tool.',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        isReadOnly: true,
      }).catch(error => $.ui.log(`xray-mod: find_skill not registered: ${error}`, { to: 'debug' }))
    }
    const started = await next(e)
    // claudectl:// links need a registered handler: register our temporary
    // copy if none is there (claudectl-install.ts). Not awaited, so a slow
    // reg or powershell never holds the session's start; a failure is logged.
    void ensureHandler(
      {
        run: argv => $.process.run(argv),
        exists: path => $.fs.exists(path),
        log: (text, to) => $.ui.log(text, { to }),
      },
      { pluginRoot: $.plugin.root, jumpTarget, isInteractive: e.isInteractive },
    ).catch(error => $.ui.log(`xray-mod: claudectl:// check failed: ${error}`, { to: 'debug' }))

    return started
  })

  on('command.run', { command: 'xray-mod-viewport-demo' }, async $ => {
    const opened = await $.ui.open({ id: DEMO_PANE, title: 'Viewport spike' })

    return {
      text: openedText(opened, 'Viewport spike opened: wheel over it, click it then use arrows, try [copy].'),
    }
  })

  // Draw the demo pane: hint, the viewport, then filler.
  //   1. its document, laid out to the framed width of the pane (cached: viewport-host.ts)
  //   2. its state (offset, collapsed) -> the slice in view
  //   3. the viewport itself (drawViewport: a Client, or plain rows)
  on('ui.render', { component: 'Pane', requestId: DEMO_PANE }, async ($, e) => {
    paneOffsets[e.requestId] = e.props.scroll.offset // where this draw's window starts (wheelScrollsViewport)
    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    const entry = await laidOut(DEMO_KEY, 'demo', e.props.bodyColumns, DEMO_HEIGHT, () => DEMO_DOCUMENT) // 1
    const state = (await read($, viewports))[DEMO_KEY] ?? INITIAL //                                      2

    return (
      <Box flexDirection="column">
        <Text dimColor>Wheel over the viewport scrolls it; elsewhere scrolls the pane.</Text>
        <Text> </Text>
        {drawViewport($, elements, e.surface, DEMO_KEY, sliceProps(entry, state), e.props.bodyColumns)}
        {Array.from({ length: 30 }, (_, index) => (
          <Text key={`filler-${index}`} dimColor>
            pane filler {index + 1}
          </Text>
        ))}
      </Box>
    )
  })

  // A Client posted (the engine takes one ui.message hook per plugin).
  // A block of lines (lines.tsx), by its key's LINES_PREFIX:
  //   - pan: every block's column moves (the atom write redraws them all):
  //     the table's (`tablePan`) for a TABLE_PREFIX block, else the Turns
  //     tab's (`linesPan`); the far edge is clamped where the lines are
  //     drawn, which knows the width
  //   - width: the table's name column (`labelWidth`; null, auto),
  //     clamped where it is drawn too (table-view.ts#labelWidthFor)
  //   - press: run what the last draw registered for that id (linePresses)
  // A viewport (viewport.tsx), from any pane, found by its Client key in
  // the viewport-host.ts cache:
  //   - copy: the whole document (not just the slice) goes to the clipboard
  //   - scroll / pan / toggle: fold into the atom, and answer with the next
  //     slice at once ({ props }), so the Client moves without waiting for
  //     the pane's redraw (which the atom write also brings)
  on('ui.message', async ($, e, next) => {
    if (e.element.startsWith(LINES_PREFIX)) {
      const posted = e.data as LinesIntent
      // (Each atom named at its own update: the engine's scan lists what a module writes.)
      const isTable = e.element.startsWith(TABLE_PREFIX)
      if (posted.type === 'pan' && isTable) await update($, tablePan, () => Math.max(0, posted.to))
      else if (posted.type === 'pan') await update($, linesPan, () => Math.max(0, posted.to))
      else if (posted.type === 'width') await update($, labelWidth, () => posted.to)
      else await linePresses.get(posted.press)?.()

      return {}
    }
    if (!cachedViewport(e.element)) return next(e)
    const intent = e.data as Intent
    if (intent.type === 'copy') {
      await copyViewport($, e.element, e.surface)

      return {}
    }
    if (intent.type === 'popout') {
      await popOut($, e.element)

      return {}
    }
    const props = await applyToViewport($, e.element, intent)

    return props ? { props } : {}
  })

  // The pop-out pane (T7): the popped document laid out at this pane's own
  // width as a page (documentPage), up to POP_BUDGET. Reading `popout`
  // redraws it at each pop-out. Its own close and copy matter: the keyboard
  // may stay with the main pane the [open] click was in (a focus the person
  // holds is refused), so Escape is not the only way out.
  on('ui.render', { component: 'Pane', requestId: POP_PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Text } = elements
    await read($, popout)
    if (!popped) return <Text dimColor>Nothing popped out: press [open] on a viewport.</Text>
    const document = popped
    // This close forgets the document itself, once the close went through
    // (a refusal rejects), as well as the ui.close hook below hearing it: the
    // test kit raises no ui.close. (popOut's own close of a tab behind
    // leaves that to the hook, and overwrites `popped` at its next press.)
    const closePopout = async () => {
      await $.ui.close({ id: POP_PANE })
      popped = undefined
    }

    return documentPage(elements, 'pop', document, e.props.bodyColumns, [
      { label: 'close', onPress: closePopout },
      { label: 'copy', onPress: () => copyDocument($, document, e.surface) },
    ])
  })

  // Closed (Escape, the close mark, its close button): forget the document,
  // once the close went through (a later hook may refuse it and keep the
  // pane up). The close button also forgets it itself (closePopout, above).
  on('ui.close', async ($, e, next) => {
    const done = await next(e)
    if (e.id === POP_PANE) popped = undefined
    if (e.id === PANE) forgetReading() // T32's page goes with the pane

    return done
  })

  // A viewport Client that fails (loading, drawing, running) is drawn as
  // the plain fallback on that surface from its next draw (drawViewport):
  // the risk table's answer to a Client the desktop can't run.
  on('ui.fault', async ($, e, next) => {
    if (e.module.endsWith('viewport.tsx') || e.module.endsWith('lines.tsx')) {
      faulted.add(`${e.surface}/${e.element}`)
      $.ui.log(`xray-mod: Client ${e.element} failed on ${e.surface} (${e.phase}), drawing plain rows`)
    }

    return next(e)
  })

  // The wheel reaches the pane, never the Client (wheelScrollsViewport).
  on('ui.scroll', { component: 'Pane', requestId: DEMO_PANE }, async ($, e, next) =>
    (await wheelScrollsViewport($, e, [{ key: DEMO_KEY, bodyTop: async () => DEMO_BODY_TOP }])) ? {} : next(e),
  )

  // Every row on its way into the transcript: let it be stored, then:
  //   1. a queue record (door `queue`): no row of the conversation; nothing
  //   2. another loop's row (a subagent's, a fork's: agentId set): counted
  //      only (`agentRows`, which refreshes an open agent row), since it
  //      sits in that agent's own window, not the main one the tally
  //      reconciles against, and must not share the main loop's call links
  //      (T18)
  //   3. a main-loop row: classified into the tally, its uuid the turn
  //      ledger's anchor (the one $.session.messages({ after }) reads on from),
  //      and its text kept when it went to a Conversation item (keepSpoken)
  // Observe only; a failure here must never cost the session a row.
  on('session.append', async ($, e, next) => {
    const stored = await next(e)
    if (e.door === 'queue') return stored //                                                    1
    if (!isTrimming && !e.agentId && e.message.name === 'skill_listing') listings = [...listings, textOf(e.message.content)].slice(-LISTINGS_KEPT) // T29: readSkill
    if (e.agentId) await update($, attribution, all => ({ ...all, agentRows: (all.agentRows ?? 0) + 1 })) // 2
    else keepSpoken(await recordRow($, toRow(e), stored.uuid), textOf(e.message.content)) //    3

    return stored
  }).catch(($, e, next) => next(e))

  // The two-column table as text, from a fresh count (the pane, below, draws
  // the same rows from the stored snapshot instead).
  //   1. read a full breakdown (the engine counts each tool schema and
  //      memory file exactly: SETTLED_DETAIL)
  //   2. build the table and show every group open, top 3 items each
  //      (table-view.ts#visibleRows, the same lines the pane draws)
  //   3. head the columns; close with the sum check
  on('command.run', { command: 'xray-mod-attribution' }, async $ => {
    const { tally } = await read($, attribution)
    const breakdown = (await $.session.usage({ breakdown: SETTLED_DETAIL })).context.breakdown //  1
    if (!breakdown) return { text: 'No breakdown yet: the window has no measured response.' }

    const table = buildTable(breakdown, tally) //                                                   2
    const rows = visibleRows(table, () => true, 3).map(row => formatRow(row, fmt))
    const lines = [headerLine('tokens'), ...rows, sumLine(table, fmt)] // 3

    return { text: lines.join('\n') }
  })

  // /xray-mod-turns: the turn ledger as text, newest turn first (the pane's
  // Turns tab draws the same data). Numbers are the API's
  // own usage per request; "added" is the tally's estimate (chars÷4).
  on('command.run', { command: 'xray-mod-turns' }, async $ => {
    const list = await read($, turns)
    if (list.length === 0) return { text: 'No turns recorded yet: the ledger starts with the next turn.' }

    return { text: formatLedger(list, fmt).join('\n').trimEnd() }
  })

  // /xray-mod and its short alias /xrm share one handler (openCommand, above).
  on('command.run', { command: 'xray-mod' }, openCommand)
  on('command.run', { command: 'xrm' }, openCommand)

  // --- Trimming (trim.ts): the engine's own fixed text, made shorter on its
  // way in. Every hook fails open: the text goes out as the engine made it.
  // A built-in tool coding work rarely calls waits behind ToolSearch.
  on('tool.describe', async ($, e, next) => {
    const described = await next(e)
    if (!isTrimming || described.isDeferred !== undefined || e.isDeferred) return described
    const hasToolSearch = (await toolNames($)).includes('ToolSearch')

    return isDeferrable(e.tool, e.provider.plugin, hasToolSearch) ? { ...described, isDeferred: true } : described
  }).catch(($, e, next) => next(e))

  // find_skill reads the lists kept below and nothing else, so it answers
  // here, ahead of the permission check: a prompt to look up a name would
  // only push the model to guess one.
  on('tool.call', { tool: 'mcp__xray-mod__find_skill' }, async ($, e) => {
    const found = findSkills(listings, String((e as unknown as { query?: unknown }).query ?? ''))

    return { result: found.length > 0 ? found.join('\n') : 'No installed skill matches.' }
  })

  // The lists the engine injects: skills, agent types, deferred tools and MCP
  // servers' instructions. The skill list is kept whole for the Window tab's
  // skill rows (`listings`), since the row stored is the short one.
  on('prompt.attachment', async ($, e, next) => {
    const made = await next(e)
    if (!isTrimming || made.text === null) return made
    if (e.type === 'skill_listing') {
      if (!e.agentId) listings = [...listings, made.text].slice(-LISTINGS_KEPT)
      return { text: trimSkillListing(made.text, FIND_SKILL) }
    }
    if (e.type === 'agent_listing_delta') return { text: trimAgentListing(made.text) }
    if (e.type === 'deferred_tools_delta') return { text: trimDeferredTools(made.text) }
    if (e.type === 'mcp_instructions_delta') {
      const { text, held } = trimInstructions(made.text, serversOf(await toolNames($)))
      heldInstructions = { ...heldInstructions, ...held }
      return { text }
    }

    return made
  }).catch(($, e, next) => next(e))

  // Note which main-thread tools ran; the next model step measures what they
  // added. A skill's body or a searched tool's schema enters the window after
  // the tool result, so measuring at the result would miss it.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId) {
      // A tool's arguments sit on the event itself (e.skill, e.query, ...).
      causes.push(describe(e.tool, e as unknown as Record<string, unknown>))
    }
    // Trimming: a ToolSearch that loaded a server's tools, or a first call of
    // one, brings that server's full instructions, once.
    if (!e.agentId && ran.deny === undefined) {
      const servers = serversNamed(e.tool === 'ToolSearch' ? (ran.text ?? '') : `${e.tool}`, heldInstructions)
      if (servers.length > 0) {
        const context = servers.map(server => heldInstructions[server]!)
        for (const server of servers) delete heldInstructions[server]
        return { ...ran, context: [...(ran.context ?? []), ...context] }
      }
    }

    return ran
  }).catch(($, e, next) => next(e)) // an observer never blocks a tool

  // A skill expanded for the model (`/name`, the Skill tool, a subagent's
  // preload): note where its file is, so its viewport can link to it (T10).
  //   1. let the engine (and any plugin beneath) compute the text untouched
  //   2. a skill with a file on this machine: remember the path by name
  //      (no file: a built-in, an MCP server's; nothing to link)
  on('skill.prompt', async ($, e, next) => {
    const prompt = await next(e) //                                                       1
    const path = e.path
    if (path) await quietly(() => update($, skillFiles, all => (all[e.skill] === path ? all : { ...all, [e.skill]: path }))) // 2

    return prompt
  }).catch(($, e, next) => next(e)) // an observer never changes a skill's text

  // --- T5a turn ledger (ledger.ts): main-loop turns only ---------------------
  // A turn opens an entry; its steps and its end fill it in.
  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (!e.agentId) {
      await quietly(async () => {
        const at = await $.clock.now()
        await update($, turns, list => startTurn(list, { turnId: e.turnId, at, prompt: e.text }))
      })
    }

    return started
  }).catch(($, e, next) => next(e)) // an observer never blocks a turn

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (!e.agentId) {
      await quietly(async () => {
        const stored = await read($, attribution)
        await update($, turns, list =>
          completeTurn(list, e.turnId, { durationMs: e.durationMs, reason: e.reason, tallyChars: runningTotal(stored), uuid: stored.lastUuid }),
        )
      })
    }

    return done
  }).catch(($, e, next) => next(e))

  // turn.step streams, so its hook is an async generator forwarding the chunks.
  // Main thread, each step:
  //   1. mid-turn (index > 0): measure, since everything since the last
  //      request is in the window now
  //   2. ledger: note the step and the tally's size before the request
  //   3. forward the request; its result arrives once the stream ends
  //   4. ledger: the step's usage and the tools its response asked for
  // Subagents run in windows of their own: log their steps, don't measure them.
  // Everything but the request itself runs `quietly`: this hook has no .catch,
  // so an unguarded throw here would fail the model request.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId) {
      await quietly(async () =>
        pushShift($, {
          at: await $.clock.now(),
          cause: `subagent step ${e.index}`,
          changes: `${e.messageCount} msgs, own window`,
          agentId: e.agentId,
        }),
      )

      return yield* next(e)
    }

    if (e.index > 0) {
      const cause = causes.splice(0).join(', ') || 'between requests' //                    1
      enqueue($, 'summary', cause)
    }
    await quietly(async () => { //                                                          2
      const startedAt = await $.clock.now()
      const stored = await read($, attribution)
      await update($, turns, list => startStep(list, e.turnId, { index: e.index, at: startedAt, tallyChars: runningTotal(stored), uuid: stored.lastUuid }))
    })

    const result = yield* next(e) //                                                          3

    await quietly(async () => { //                                                          4
      const endedAt = await $.clock.now()
      const tools = result.toolUses.map(use => use.name)
      await update($, turns, list => finishStep(list, e.turnId, e.index, { at: endedAt, usage: result.usage, tools }))
    })

    return result
  })

  // After each main turn, when the context fill moved: the exact count, and
  // the turn's window (T5c), filed under the ledger's newest turn (the
  // ledger is $.state, so a reload mid-turn keeps it). Rate-limit and cost
  // ticks fire this too; a full count there would be waste. A rate-limit
  // tick that also moved the context mid-turn files the turn so far, which
  // its after-turn count replaces.
  //   1. find the turn, guarded: this hook has no .catch, and a failed read
  //      must not cost the count
  //   2. queue the count, the turn bound now (the next may start first)
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('context')) {
      let captureTurnId: string | undefined
      await quietly(async () => { //                                              1
        captureTurnId = (await read($, turns)).at(-1)?.turnId
      })
      enqueue($, SETTLED_DETAIL, causes.splice(0).join(', ') || 'turn end', { captureTurnId }) // 2
    }

    return next(e)
  })

  // A main-loop compaction: count again, then seal the windows of every
  // completed turn (window-history.ts#sealWindows), so a count after the
  // compaction can't refile one as its compacted self. The seal is queued
  // behind the counts, so a pending after-turn count lands first. A turn
  // still running (auto-compaction mid-turn) stays open for its own end.
  // A main-loop compaction that stands (not a `precompute` dispatch, not one
  // answered `{ skip }`: M1):
  //   1. the tally rebased to what landed since it began (contributions.ts#
  //      rebaseTally, T18): what came before is summarized away, and left in
  //      it would scale every later row down
  //   2. the open viewports read afresh, a count queued, the windows sealed
  on('session.compact', async ($, e, next) => {
    const before = e.agentId ? undefined : (await read($, attribution)).tally
    const seqBefore = spokenSeq
    const done = await next(e)
    if (!e.agentId && e.trigger !== 'precompute' && done.skip === undefined && before) {
      await quietly(() => update($, attribution, all => ({ ...all, tally: rebaseTally(all.tally, before) }))) // 1
      for (const [label, list] of spoken) spoken.set(label, sinceSeq(list, seqBefore)) // the kept texts likewise (T20)
      forgetViewport(STEP_KEY) // an open step's rows were read before: read it afresh
      forgetViewport(ITEM_KEY) //  so were an open skill's or tool's calls: renumbered from what is kept
      forgetViewport(MESSAGES_KEY) // and the Messages tab's rows
      // counted as the turn's end is (SETTLED_DETAIL), so it has a baseline
      // of its own to show the drop against (re-review F3)
      enqueue($, SETTLED_DETAIL, `compaction (${e.trigger})`, { isForced: true })
      later(async () => {
        const completed = (await read($, turns)).filter(turn => turn.durationMs !== undefined).map(turn => turn.turnId)
        await update($, windows, list => sealWindows(list, completed))
      })
    }

    return done
  }).catch(($, e, next) => next(e))

  // The main pane's wheel: on the Turns tab the open step viewport (its body
  // top as drawn), on the Messages tab its transcript, on the Window tab the open item's (a memory file, a skill, a tool), then the shift
  // log (its body the tree's last rows, above any fallback buttons:
  // ui.scroll's contentRows).
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (reading) return next(e) // a document page (T32) is plain rows: the pane scrolls itself
    const view = await read($, tab)
    // The Window tab has two: the open item's (its body top as drawn), then
    // the shift log's, found from the tree's bottom.
    const shiftBodyTop = async () => (shiftRowsBelow === undefined ? undefined : e.contentRows - shiftRowsBelow - bodyRows(SHIFT_KEY))
    const targets: WheelTarget[] =
      view === 'turns' ? [{ key: STEP_KEY, bodyTop: async () => stepBodyTop }]
      : view === 'messages' ? [{ key: MESSAGES_KEY, bodyTop: async () => MESSAGES_BODY_TOP }]
      : [{ key: ITEM_KEY, bodyTop: async () => itemBodyTop }, { key: SHIFT_KEY, bodyTop: shiftBodyTop }]

    return (await wheelScrollsViewport($, e, targets)) ? {} : next(e)
  })

  // The opener (T16): the lens pill, `⋐∿⋑ 71%`, beside the footer's mode
  // labels; its wave inverts while a measurement runs (display.ts#pillLabel).
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const { Box, Button } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const own = await next(e)
    const label = pillLabel(snap?.percent, measuring > 0)

    return (
      <Box>
        {own}
        <Button key="xray-mod" label={label} onPress={() => openPane($)} />
      </Box>
    )
  })

  // The main pane, top to bottom:
  //   0. a document page in place of everything below, while one a pop-out
  //      couldn't bring to the front is shown here (T32, popOut's 4)
  //   1. header: used / max (percent) · model, then autocompact
  //   2. tabs (T5b): Window | Turns | Messages (T12), the one in view kept
  //      in the `tab` atom; Messages is the transcript's newest rows in one
  //      viewport that follows the end as rows land (messagesView)
  //   Window tab:
  //   2b. the scrub bar (T5c): step back through past turns' windows
  //      (window-history.ts) and return to live; a past turn draws its
  //      stored table and header numbers in place of the live ones,
  //      and the deferred rows and shift log (live only) give way to a note
  //   3. the two-column table (T5), rebuilt on every redraw from the stored
  //      snapshot's breakdown slice + the live tally (no engine count here):
  //        - on terminal and desktop the table is lines Clients (T8b): it
  //          pans sideways (`tablePan`), and a drag from the name|static
  //          divider sets the name column's width (`labelWidth`; else the
  //          pane's fit, fitLabelWidth); elsewhere it is Buttons and Text
  //        - a group with items, and the closing row at the foot of a long
  //          open list, are pressable (a click on the line, or the
  //          fallback's Button); either flips the group's open state in the
  //          `expanded` atom, and that write redraws the pane
  //        - items show under an open group; in the live window a memory
  //          file's, a skill's, an MCP server's, a built-in tool's or an
  //          agent type's is pressable too, and opens its text in a viewport
  //          beneath it (`itemView`, readItem: T9 the file, T10 the skill's
  //          runs, T11 the tool's calls, T13 the agents and their
  //          conversations), with a link under that which opens its file
  //          itself when there is one (terminal only; display.ts#resolveHref,
  //          per jumpTarget); the sum line closes the table
  //   4. deferred rows: counted, but outside the window; the table's last lines
  //   5. the shift log, newest first
  //   Turns tab:
  //   3. the ledger's turns, newest first, each title a Button that opens the
  //      turn's step table (ledger.ts line pieces, the same /xray-mod-turns
  //      prints); open state in `expanded`, keyed "turn/<turnId>"; an open
  //      turn with a stored window has a button that shows it in Window
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    paneOffsets[e.requestId] = e.props.scroll.offset // where this draw's window starts (wheelScrollsViewport)
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Link } = elements
    // A document a pop-out couldn't bring to the front (T32, popOut's 4):
    // drawn as a page in place of the tabs, until its back control.
    await read($, readingView)
    if (reading) {
      const document = reading
      return documentPage(elements, 'read', document, e.props.bodyColumns, [
        { label: 'back', onPress: () => stopReading($) },
        { label: 'copy', onPress: () => copyDocument($, document, e.surface) },
      ])
    }
    const snap = await read($, snapshot)
    const shifts = await read($, log)

    // No count yet: one is running, or the last one failed (M4: why, not a
    // "Measuring…" that never ends).
    if (!snap) return <Text dimColor>{measureError ? `Couldn't count the window: ${measureError}` : 'Measuring…'}</Text>

    const stored = await read($, attribution)
    const { tally } = stored
    const open = await read($, expanded)
    const view = await read($, tab)
    const ledger = await read($, turns)
    const history = await read($, windows)
    // The past turn on view, or undefined for live (2b). Only the Window tab
    // scrubs; the Turns tab's header always shows the live window, since
    // its own "past ·" label is in the Window tab alone.
    const past = view === 'window' ? scrubbed(history, await read($, scrub)) : undefined
    const shown = past ?? snap // whose header numbers to draw
    const table = past ? windowTable(past) : buildTable(snap.breakdown, tally) //             3
    const rows = visibleRows(table, key => open[key] === true)
    const columns = e.props.bodyColumns
    // The name column (T8b): as a divider drag left it, where the table is
    // drawn in lines Clients; else (mobile, vscode, a faulted Client) the
    // pane's fit, since nothing there can drag or reset it.
    const isTablePannable = drawsClientHere(elements, e.surface, `${TABLE_PREFIX}0`)
    const width = isTablePannable ? labelWidthFor(await read($, labelWidth), columns) : fitLabelWidth(columns)
    const scrubTo = (turnId: string | null) => update($, scrub, () => turnId)
    const toggle = (key: string) => update($, expanded, all => ({ ...all, [key]: !all[key] }))

    // An item's row (a memory file, a skill, a tool) opens (or closes) its text in a
    // viewport beneath it; one item at a time, kept in the `itemView` atom by
    // the row's key. As a step does (pickStep), a pick puts the viewport's
    // scroll and collapse back to the start and drops the cached text, so a
    // reopened item reads afresh.
    const openItem = await read($, itemView)
    const files = await read($, skillFiles)
    const pickItem = async (key: string) => {
      forgetViewport(ITEM_KEY)
      itemToolList = undefined
      itemDefinition = undefined
      await update($, viewports, all => ({ ...all, [ITEM_KEY]: INITIAL }))
      await update($, itemView, () => (openItem === key ? null : key))
    }
    // The open item's viewport, its text read (readItem) only when what it
    // shows can have changed, or the width does (viewport-host.ts):
    //   - its static count (a memory file counted anew)
    //   - its raw tally chars (a skill run again, a tool called: its call,
    //     result and body land in the tally as they are stored), summed over
    //     the names it is filed under (an MCP server's wire names:
    //     tool-content.ts#wireNames). Not the row's active number: that is
    //     scaled to Messages, which moves every measure
    const servers = mcpServerNames(snap.breakdown)
    const itemViewport = async (row: ViewRow) => {
      const names = wireNames(row.groupKey, row.label, servers)
      // An agent's own rows aren't tallied (they're in its own window): its
      // row reads again as one of them lands (agentRows), or a main-loop row
      // does (the running total: its Agent call's result among them).
      // A Conversation row reads again as a text is kept for it (its last
      // sequence number), or a compaction drops some (their count).
      const kept = spoken.get(row.label) ?? []
      const chars = row.groupKey === 'agent'
        ? `${runningTotal(stored)}+${stored.agentRows ?? 0}`
        : row.groupKey === 'conversation' ? `${kept.at(-1)?.seq ?? 0}/${kept.length}`
        : [...names].reduce((sum, name) => sum + (tally[`${row.groupKey}:${name}`]?.chars ?? 0), 0)
      const agentSource = snap.breakdown.agents.find(agent => agent.agentType === row.label)?.source
      const entry = await laidOut(ITEM_KEY, `${row.key}/${row.static}/${chars}`, columns, ITEM_HEIGHT, () => readItem($, row, names, agentSource))
      const state = (await read($, viewports))[ITEM_KEY] ?? INITIAL

      return drawViewport($, elements, e.surface, ITEM_KEY, sliceProps(entry, state), columns)
    }

    // One table row as items (drawBlocks draws them):
    //   1. a group with items, or a closing row: a line whose press flips
    //      the group (its id is the row's key, the fallback Button's key)
    //   2. a memory file, a skill, a tool, an agent type or a Conversation item (T20) in the live window: a line (it pans with
    //      the table) whose press opens its text beneath it; open, the
    //      viewport follows, then on the terminal, when the item has a file
    //      (a memory file's path; a skill's SKILL.md once it has run:
    //      `skillFiles`), a row with a Link that opens it. That Link is a
    //      row of its own, outside any Client: whether a Link inside a
    //      Client that holds the pointer still opens is unknown (LIVE-ONLY),
    //      so it stays out of the viewport's title bar. The remote surfaces
    //      open https: alone, so there is no Link there. A past window shows
    //      the row plain: the item now may not be the item then. Its line
    //      is marked ▸/▾ and full bright, as opening (T25)
    //   3. any other: a plain line, an item dim behind "·"
    // A row whose name its column cuts reveals the whole name on hover (T17).
    const revealName = (row: ViewRow) => {
      const name = cutName(row, width)
      return name === undefined ? {} : { reveal: name }
    }
    const rowItems = async (row: ViewRow): Promise<PaneItem[]> => {
      if (row.hasChildren || row.kind === 'close') { //                                 1
        linePresses.set(row.key, () => toggle(row.groupKey))
        return [{ line: { text: formatRow(row, fmt, width), press: row.key, ...revealName(row) } }]
      }
      // An item a press opens (live only: a past window's rows open nothing)
      // is drawn as one (T25): its own ▸/▾ marker and full brightness; the
      // rest stay dim behind "·" (table-view.ts#formatParts).
      const isOpenable = row.kind === 'item' && OPENS.has(row.groupKey) && (row.groupKey !== 'memory' || row.source !== undefined) && !past
      const drawn: ViewRow = isOpenable ? { ...row, opens: true, isOpen: openItem === row.key } : row
      const line: LineSpec = { text: formatRow(drawn, fmt, width), ...(row.kind === 'item' && !isOpenable ? { dim: true as const } : {}), ...revealName(drawn) }
      if (!isOpenable) return [{ line }] //                                             3
      linePresses.set(row.key, () => pickItem(row.key)) //                              2
      if (openItem !== row.key) return [{ line: { ...line, press: row.key } }]
      const file = row.groupKey === 'memory' ? row.source : row.groupKey === 'skill' ? files[row.label] : undefined // a tool has no file

      return [
        { line: { ...line, press: row.key } },
        { element: await itemViewport(row) },
        ...(file && e.surface === 'terminal'
          ? [{ element: (
              <Box key={`${row.key}/open`}>
                <Text dimColor>  open the file: </Text>
                <Link href={resolveHref(file, undefined, jumpTarget)} label={pathTail(file)} />
              </Box>
            ) }]
          : []),
      ]
    }
    const deferred = snap.rows.filter(row => row.kind === 'deferred')

    // The scrub bar (2b): "◂ older" steps back a turn (from live, to the
    // newest snapshot); "newer ▸" steps forward, and past the newest returns
    // to live, as "live" does at once. Each button shows only when it moves.
    const pastIndex = past ? history.indexOf(past) : -1
    const scrubBar = history.length === 0 ? null : (
      <Box flexDirection="column">
        <Box gap={1}>{/* a cell apart: the terminal draws Buttons touching */}
          {(past ? pastIndex > 0 : true) && (
            <Button key="scrub-older" label="◂ older" onPress={() => scrubTo(stepScrub(history, past?.turnId ?? null, 'older'))} />
          )}
          {past && <Button key="scrub-newer" label="newer ▸" onPress={() => scrubTo(stepScrub(history, past.turnId, 'newer'))} />}
          {past && <Button key="scrub-live" label="live" onPress={() => scrubTo(null)} />}
          {!past && <Text dimColor>live window</Text>}
        </Box>
        {past && (() => {
          // The scrub label, cut to the pane; cut, its whole text shows in a
          // box under it while the pointer is on it (T17): an engine hover
          // reveal, no hook runs (BoxHoverProps)
          const label = scrubLabel(history, ledger, past, fmt, columns)
          const whole = scrubLabel(history, ledger, past, fmt)
          return (
            <Box key="scrub-label" flexDirection="column">
              <Text bold>{label}</Text>
              {label !== whole && (
                <Box position="absolute" top={1} left={0} width={columns > 0 ? columns : undefined} display="none" borderStyle="round" hover={{ display: 'flex' }}>
                  <Text>{whole}</Text>
                </Box>
              )}
            </Box>
          )
        })()}
      </Box>
    )

    // What only the live window shows: the deferred rows and the shift log
    // (neither is stored per turn). A past turn shows a note in their place.
    // The shift log (T8c): a viewport of its own, last in the pane, drawn
    // only on the live Window tab with a shift to show. Its document's own
    // text names it, so a new shift lays it out again even when a full log
    // keeps its length or two shifts share a time.
    shiftRowsBelow = undefined
    const isShiftLogShown = view === 'window' && !past && shifts.length > 0
    let shiftLog: JSX.Element = <Text dimColor>None yet.</Text>
    if (isShiftLogShown) {
      const document = shiftDocument(shifts)
      const entry = await laidOut(SHIFT_KEY, documentText(document), columns, SHIFT_HEIGHT, () => document)
      const state = (await read($, viewports))[SHIFT_KEY] ?? INITIAL
      shiftLog = drawViewport($, elements, e.surface, SHIFT_KEY, sliceProps(entry, state), columns)
      shiftRowsBelow = drawsClientHere(elements, e.surface, SHIFT_KEY) ? 1 : 2 // the frame's foot, then the fallback's buttons
    }
    const liveOnly = past ? (
      <Text dimColor>{fitLine('Deferred rows and shifts show in the live window.', columns)}</Text>
    ) : (
      <Box flexDirection="column">
        <Text bold>{'\n'}Shifts</Text>
        {shiftLog}
      </Box>
    )

    // The table (T8b), only while the Window tab shows, as items top to
    // bottom, drawn in lines Clients (drawBlocks) that pan together and
    // whose name|static divider drags:
    //   1. the heading line, its divider cell marked where it drags
    //      (markDivider: a pane-only mark, kept out of table-view.ts, which
    //      /xray-mod-attribution shares)
    //   2. the rows (rowItems), their presses put in linePresses afresh
    //      (emptied just before, so no press is left from the Turns tab);
    //      the sum line closes the table. Where nothing pans (the fallback)
    //      the sum stays a wrapping Text, as before T8b, so a phone keeps
    //      its "active scaled" note rather than cut it
    //   3. live only: the deferred rows, on the table's grid
    //      (table-view.ts#deferredLine); the fallback cuts them to the pane
    //   4. the pan, clamped to how far the longest line overhangs the pane
    const tableItems: PaneItem[] = []
    itemBodyTop = undefined
    if (view === 'window') {
      const title = headerLine('tokens', width) //                                         1
      tableItems.push({ line: { text: isTablePannable ? markDivider(title, width) : title, bold: true } })
      linePresses.clear() //                                                              2
      for (const row of rows) {
        const items = await rowItems(row)
        // The open item's row brings more than its line: the
        // viewport is its second item. Where the viewport's body starts in
        // the pane's tree, for the wheel: the pane's head, the scrub bar's
        // one row (a live window has no label row under it), the items
        // above the viewport, its title row.
        if (items.length > 1) itemBodyTop = PANE_HEAD_ROWS + (history.length > 0 ? 1 : 0) + tableItems.length + 1 + 1
        tableItems.push(...items)
      }
      const sum = sumLine(table, fmt, !past && isStaticEstimate(snap)) // live only: a past window is drawn as filed
      tableItems.push(isTablePannable ? { line: { text: sum, dim: true } } : { element: <Text key="sum" dimColor>{sum}</Text> })
      for (const row of past ? [] : deferred) { //                                        3
        tableItems.push({ line: { text: deferredLine(row.name, row.tokens, fmt, width), dim: true } })
      }
    }
    const tableReach = maxColumnOf(linesOf(tableItems), columns) //                        4
    const tableView = { column: clampColumn(await read($, tablePan), tableReach), maxColumn: tableReach, divider: width }

    // The Window tab: the scrub bar, the table, then the live-only rows.
    const windowView = (
      <Box flexDirection="column">
        {scrubBar}
        {drawBlocks(elements, e.surface, TABLE_PREFIX, tableItems, tableView, columns)}
        {liveOnly}
      </Box>
    )

    // The Turns tab: newest turn first; an open turn shows its step table.
    // Lines are never wrapped: on terminal and desktop they pan sideways in
    // lines Clients (drawBlocks); elsewhere they are cut to the pane (fitLine).
    // A turn with a stored window ends with a button that shows it (T5c).
    const hasWindow = (turnId: string) => history.some(one => one.turnId === turnId)
    const showWindow = async (turnId: string) => {
      await scrubTo(turnId)
      await update($, tab, () => 'window')
    }
    // A step line opens (or closes) that step's rows in a viewport beneath
    // it (T6); one step at a time, kept in the `stepView` atom. Every step
    // shares the one viewport key, so a pick also puts its scroll and
    // collapse back to the start: each step opens at its own top. It drops
    // the cached document too, so a reopened step reads again (a read
    // denied for a moment shows "gone" only until then).
    const openStep = await read($, stepView)
    const isStepOpen = (turnId: string, position: number) => openStep?.turnId === turnId && openStep.position === position
    const pickStep = async (turnId: string, position: number) => {
      forgetViewport(STEP_KEY)
      await update($, viewports, all => ({ ...all, [STEP_KEY]: INITIAL }))
      await update($, stepView, () => (isStepOpen(turnId, position) ? null : { turnId, position }))
    }
    const { lastUuid } = await read($, attribution)
    // The open step's viewport, its document read from the transcript
    // (readStep) only when its anchors or the width change (viewport-host.ts).
    const stepViewport = async (turn: TurnEntry, position: number) => {
      const following = ledger[ledger.indexOf(turn) + 1] // the turn after it, if any (stepEnd)
      const end = stepEnd(turn, position, following) ?? `open:${lastUuid ?? ''}` // a running step grows
      const entry = await laidOut(STEP_KEY, `${turn.turnId}/${position}/${end}`, columns, STEP_HEIGHT, () => readStep($, turn, position, following))
      const state = (await read($, viewports))[STEP_KEY] ?? INITIAL

      return drawViewport($, elements, e.surface, STEP_KEY, sliceProps(entry, state), columns)
    }

    // The Turns tab, built in two passes. Only while the Turns tab shows:
    // an open step reads the transcript whenever its anchors move (a running
    // step, on every stored row).
    //   1. the items, top to bottom, each one drawn row: a line (whole, not
    //      cut: it pans), or an element (the step viewport, a window button).
    //      A pressable line's action goes into linePresses under its id. The
    //      open step viewport's place in the pane is its index here plus the
    //      PANE_HEAD_ROWS above the tab: the wheel needs it (stepBodyTop).
    //      linePresses is emptied first, so no table press is left in it
    //   2. runs of lines become blocks (drawBlocks), all drawn from one
    //      column, clamped to how far the longest line overhangs the pane
    const items: PaneItem[] = []
    const line = (spec: LineSpec) => items.push({ line: spec })
    const isTurnsView = view === 'turns'
    stepBodyTop = undefined
    if (isTurnsView) linePresses.clear()
    if (isTurnsView && ledger.length === 0) line({ text: 'No turns yet: the ledger starts with the next turn.', dim: true })
    if (isTurnsView && ledger.length > 1) line({ text: 'newest turn first', dim: true }) // its order (T27)
    for (const turn of isTurnsView ? [...ledger].reverse() : []) { //               1
      const key = `turn/${turn.turnId}`
      const isOpen = open[key] === true
      linePresses.set(key, () => toggle(key))
      line({ text: turnTitle(turn, isOpen ? '▾' : '▸'), press: key })
      if (!isOpen) continue
      line({ text: STEP_HEAD, bold: true, dim: true })
      for (const [position] of turn.steps.entries()) {
        const isPicked = isStepOpen(turn.turnId, position)
        const stepKey = `${key}/${position}`
        linePresses.set(stepKey, () => pickStep(turn.turnId, position))
        line({ text: stepLine(turn, position, fmt, Infinity, isPicked ? '▾ ' : '▸ '), press: stepKey })
        if (!isPicked) continue
        stepBodyTop = PANE_HEAD_ROWS + items.length + 1 // under the viewport's title row
        items.push({ element: await stepViewport(turn, position) })
        line({ text: `${' '.repeat(INDENT)}${STEP_NOTE}`, dim: true }) // under the indented viewport it closes (T28)
      }
      line({ text: totalLine(turn, fmt), dim: true })
      if (hasWindow(turn.turnId)) {
        items.push({ element: <Button key={`${key}/window`} label="window at this turn" onPress={() => showWindow(turn.turnId)} /> })
      }
    }
    const maxColumn = maxColumnOf(linesOf(items), columns) //                        2
    const pan = { column: clampColumn(await read($, linesPan), maxColumn), maxColumn }
    const turnsView = <Box flexDirection="column">{drawBlocks(elements, e.surface, LINES_PREFIX, items, pan, columns)}</Box>

    // The Messages tab (T12): the transcript viewport alone. It stands at
    // the end while it follows (stateOf), and is read and laid out again
    // (viewport-host.ts) only while the tab shows and:
    //   - it follows, and a main-transcript row has landed since (lastUuid)
    //   - or the width changed
    // A view scrolled up (let go) keeps the document it was reading: a
    // re-read of the newest rows drops the oldest off its top once the read
    // is full, and the text would slide under the reader. Scrolled back to
    // the end, it follows, and the next draw reads the rows landed since.
    const messagesView = async () => {
      const state = stateOf(await read($, viewports), MESSAGES_KEY)
      const held = state.follow === false ? cachedViewport(MESSAGES_KEY)?.id : undefined
      const entry = await laidOut(MESSAGES_KEY, held ?? `messages/${lastUuid ?? ''}`, columns, MESSAGES_HEIGHT, () => readMessages($))

      return drawViewport($, elements, e.surface, MESSAGES_KEY, sliceProps(entry, state), columns)
    }
    // Into the Messages tab: following again from the end, whatever was
    // left scrolled up (the rows have moved on since).
    const showMessages = async () => {
      if (view !== 'messages') await update($, viewports, all => ({ ...all, [MESSAGES_KEY]: FOLLOWING }))
      await update($, tab, () => 'messages')
    }

    // The pane's head: PANE_HEAD_ROWS rows (header, autocompact, tabs, a
    // blank), each kept to one row at any width the pane is read at (the
    // tabs down to about 29 columns):
    //   - the header is cut to the pane (fitLine)
    //   - the autocompact text fitted by hand to the pane
    //     (display.ts#autocompactText), so it shortens a word at a time and
    //     never cuts its number; truncate-end and maxLines={1} still hold it
    //     to one row where text isn't measured in cells (desktop, mobile).
    //     Too narrow for even its short form: a blank, so the row stays
    //     (the head is PANE_HEAD_ROWS rows; the wheel's math counts on it).
    //     The count-mode button that shared this row went with T19
    const autoText = autocompactText(snap.autoCompactAt ? fmt(snap.autoCompactAt) : undefined, columns > 0 ? columns : Infinity)
    //   - the tab labels shorten a tier at a time to keep their row one row
    //     (display.ts#tabLabels)
    const [windowLabel, turnsLabel, messagesLabel] = tabLabels(columns > 0 ? columns : Infinity, ledger.length)
    return (
      <Box flexDirection="column">
        <Text bold>{fitLine(`${fmt(shown.total)} / ${fmt(shown.max)} (${shown.percent}%) · ${shown.model}`, columns)}</Text>
        <Text dimColor wrap="truncate-end" maxLines={1}>
          {autoText || ' '}
        </Text>

        {/* The tabs: the one in view is the primary button; a cell apart, as
            the terminal draws Buttons touching. */}
        <Box gap={1}>
          <Button
            key="tab-window"
            label={windowLabel}
            variant={view === 'window' ? 'primary' : 'secondary'}
            onPress={() => update($, tab, () => 'window')}
          />
          <Button
            key="tab-turns"
            label={turnsLabel}
            variant={view === 'turns' ? 'primary' : 'secondary'}
            onPress={() => update($, tab, () => 'turns')}
          />
          <Button
            key="tab-messages"
            label={messagesLabel}
            variant={view === 'messages' ? 'primary' : 'secondary'}
            onPress={showMessages}
          />
        </Box>
        <Text> </Text>
        {view === 'turns' ? turnsView : view === 'messages' ? await messagesView() : windowView}
      </Box>
    )
  })
}
