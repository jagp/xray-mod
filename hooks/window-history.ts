// window-history.ts: turn snapshots (T5c). The two-column table as it stood
// at the end of each recent main-loop turn, so the pane can scrub back to it.
//
// What is stored is the BUILT table (contributions.ts#buildTable's output),
// not its inputs: the attribution tally keeps growing, so rebuilding a past
// turn from today's tally would show today's numbers.
//
// The flow, driven by register.tsx:
//   1. a mid-turn or after-turn count builds the table (register.tsx#measure)
//   2. captureWindow folds it into a compact WindowSnapshot for that turn
//   3. recordWindow files it: the after-turn count freezes it (isFinal), so a
//      later count (compaction, opening the pane, the count toggle) never
//      overwrites a finished turn's window
//   4. the pane's Window tab scrubs with stepScrub, rebuilds the table with
//      windowTable, and draws it with the same table-view.ts rows as live
//
// Pure: no engine calls, unit-tested in window-history.test.ts.

import type { TurnEntry, WindowGroup, WindowItem, WindowSnapshot } from '../types'
import type { Node, Table } from './contributions'
import { TURN_CAP, fitLine } from './ledger'

// Items kept per group; the rest fold into one "N more" row. This user's
// skill list alone runs to hundreds, and 20 turns of it would bloat $.state.
export const WINDOW_ITEM_CAP = 30

// The header numbers a snapshot carries beside its table.
export type WindowMeta = Pick<WindowSnapshot, 'turnId' | 'at' | 'detail' | 'model' | 'total' | 'max' | 'percent' | 'isFinal'>

// Fold a built table into a snapshot:
//   1. each group keeps its own sums and its first WINDOW_ITEM_CAP items
//      (buildTable already sorted them, largest first)
//   2. the items past the cap are summed into `rest`
//   3. items become [label, static, active, calls, inferred] tuples
export const captureWindow = (table: Table, meta: WindowMeta): WindowSnapshot => ({
  ...meta,
  used: table.total,
  scale: table.scale,
  groups: table.nodes.map((group): WindowGroup => {
    const kept = group.children.slice(0, WINDOW_ITEM_CAP) //                        1
    const dropped = group.children.slice(WINDOW_ITEM_CAP) //                        2
    const sum = (pick: (node: Node) => number) => dropped.reduce((total, node) => total + pick(node), 0)

    return {
      key: group.key,
      label: group.label,
      static: group.static,
      active: group.active,
      calls: group.calls,
      isInferred: group.isInferred,
      items: kept.map((item): WindowItem => [item.label, item.static, item.active, item.calls, item.isInferred ? 1 : 0]), // 3
      ...(dropped.length > 0
        ? { rest: { count: dropped.length, static: sum(node => node.static), active: sum(node => node.active), calls: sum(node => node.calls) } }
        : {}),
    }
  }),
})

// The snapshot back as a Table that table-view.ts#visibleRows draws.
// Item keys are rebuilt the way contributions.ts#childOf makes them
// (`group/label`), so the `expanded` atom opens the same rows live and past.
// The folded remainder comes back as one item marked isRest.
export const windowTable = (snapshot: WindowSnapshot): Table => ({
  total: snapshot.used,
  scale: snapshot.scale,
  nodes: snapshot.groups.map((group): Node => ({
    key: group.key,
    label: group.label,
    static: group.static,
    active: group.active,
    calls: group.calls,
    isInferred: group.isInferred,
    children: [
      ...group.items.map(([label, staticTokens, active, calls, inferred]): Node => ({
        key: `${group.key}/${label}`,
        label,
        static: staticTokens,
        active,
        calls,
        isInferred: inferred === 1,
        children: [],
      })),
      ...(group.rest
        ? [{
            key: `${group.key}#rest`,
            label: `… ${group.rest.count} more`,
            static: group.rest.static,
            active: group.rest.active,
            calls: group.rest.calls,
            isInferred: false,
            isRest: true,
            children: [],
          }]
        : []),
    ],
  })),
})

// File a snapshot under its turn:
//   1. a turn whose window is already final keeps it: drop the newcomer
//   2. otherwise replace that turn's entry, or add one at the end
//   3. keep only turns the ledger still holds, and at most TURN_CAP
export const recordWindow = (
  list: readonly WindowSnapshot[],
  snapshot: WindowSnapshot,
  ledgerIds: readonly string[],
): WindowSnapshot[] => {
  const existing = list.find(one => one.turnId === snapshot.turnId)
  if (existing?.isFinal) return [...list] //                                       1
  const next = existing
    ? list.map(one => (one.turnId === snapshot.turnId ? snapshot : one)) //        2
    : [...list, snapshot]

  return next.filter(one => ledgerIds.includes(one.turnId)).slice(-TURN_CAP) //   3
}

// The scrub position after one press:
//   - older from live: the newest snapshot; older again: the one before it,
//     stopping at the oldest
//   - newer: the next snapshot; past the newest, back to live (null)
// A position whose snapshot was dropped (capped out) counts as live.
export const stepScrub = (
  list: readonly WindowSnapshot[],
  current: string | null,
  direction: 'older' | 'newer',
): string | null => {
  const index = list.findIndex(one => one.turnId === current)
  if (direction === 'older') {
    if (index === -1) return list.at(-1)?.turnId ?? null

    return list[Math.max(0, index - 1)]?.turnId ?? null
  }
  if (index === -1) return null

  return list[index + 1]?.turnId ?? null
}

// The snapshot the Window tab should draw, or undefined for live.
export const scrubbed = (list: readonly WindowSnapshot[], current: string | null): WindowSnapshot | undefined =>
  current === null ? undefined : list.find(one => one.turnId === current)

// The scrub bar's label for a past turn:
// "turn 3 of 5 · 16:02 · +15.0k · now fix the bug". The change is against
// the snapshot before it, left out for the oldest; the prompt comes from
// the ledger and is the part a narrow pane cuts.
export const scrubLabel = (
  list: readonly WindowSnapshot[],
  turns: readonly TurnEntry[],
  snapshot: WindowSnapshot,
  fmt: (n: number) => string,
  width = Infinity,
): string => {
  const index = list.indexOf(snapshot)
  const before = list[index - 1]
  const change = before ? snapshot.total - before.total : undefined
  const changeText = change === undefined ? '' : ` · ${change >= 0 ? '+' : '-'}${fmt(Math.abs(change))}`
  const prompt = turns.find(turn => turn.turnId === snapshot.turnId)?.prompt
  const clock = new Date(snapshot.at).toTimeString().slice(0, 5)

  return fitLine(`turn ${index + 1} of ${list.length} · ${clock}${changeText} · ${prompt || '(continuation)'}`, width)
}
