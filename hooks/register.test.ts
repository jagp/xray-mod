import { expect, test } from 'claude-code/testing'

import type { Snapshot } from '../types'
import { describe } from './attribution'
import { addShift, advanceBaselines, settleCount, DEMO_PANE, diffRows, fmt, PANE, summarize } from './register'

// $.ui.open rejects any other id at runtime, which neither validate nor tsc
// sees: a colon in the demo pane's id once made its command hook fail.
test('every pane id is one $.ui.open accepts', () => {
  for (const id of [PANE, DEMO_PANE]) expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
})

const prev = {
  rows: [
    { name: 'Skills', kind: 'used', tokens: 3000, delta: 0 },
    { name: 'Messages', kind: 'used', tokens: 10000, delta: 0 },
    { name: 'Free space', kind: 'free', tokens: 50000, delta: 0 },
  ],
} as unknown as Snapshot

test('a skill call is named by the skill it loads', () => {
  expect(describe('Skill', { skill: 'plugin-authoring' })).toBe('Skill(plugin-authoring)')
  expect(describe('ToolSearch', { query: 'select:WebFetch' })).toBe('ToolSearch(select:WebFetch)')
  expect(describe('Read', { file_path: 'C:\\a\\b\\CLAUDE.md' })).toBe('Read(CLAUDE.md)')
  expect(describe('Bash', { command: 'ls' })).toBe('Bash')
})

test('deltas are per row against the previous snapshot', () => {
  const rows = diffRows(
    [
      { name: 'Skills', kind: 'used', tokens: 4200 },
      { name: 'Messages', kind: 'used', tokens: 10050 },
      { name: 'Free space', kind: 'free', tokens: 48750 },
      { name: 'MCP tools', kind: 'deferred', tokens: 900 },
    ],
    prev,
  )
  expect(rows.map(r => r.delta)).toEqual([1200, 50, -1250, 0])
})

test('the shift summary keeps used rows past the noise floor', () => {
  const rows = diffRows(
    [
      { name: 'Skills', kind: 'used', tokens: 4200 },
      { name: 'Messages', kind: 'used', tokens: 10050 },
      { name: 'Free space', kind: 'free', tokens: 48750 },
    ],
    prev,
  )
  expect(summarize(rows)).toBe('Skills +1.2k')
})

test('a first snapshot has no deltas', () => {
  const rows = diffRows([{ name: 'Skills', kind: 'used', tokens: 4200 }], null)
  expect(summarize(rows)).toBe('')
  expect(fmt(950)).toBe('950')
})

test("one subagent's steps fold into one shift entry; another's or a count's are new ones (T18)", () => {
  const step = (agentId: string, index: number) => ({ at: index, cause: `subagent step ${index}`, changes: `${index} msgs, own window`, agentId })
  const one = [0, 1, 2].reduce((list, index) => addShift(list, step('a', index)), [] as ReturnType<typeof addShift>)
  expect(one.map(entry => entry.cause)).toEqual(['subagent step 2'])
  const mixed = addShift(addShift(one, step('b', 0)), { at: 9, cause: 'turn end', changes: 'Messages +1.0k' })
  expect(mixed.map(entry => entry.cause)).toEqual(['subagent step 2', 'subagent step 0', 'turn end'])
})

// advanceBaselines (T18, final review F3): a count's own baseline becomes its
// rows, and the other detail's moves by the deltas just logged, so the other
// detail's next count doesn't report the same change again.
test('a count advances its own baseline and moves the other by its deltas (T18)', () => {
  const row = (name: string, tokens: number, delta = 0) => ({ name, kind: 'used' as const, tokens, delta })
  const baselines = { summary: [row('System prompt', 40_600), row('Messages', 10_000)] }
  // A full count, Messages +1,000 against a full baseline of 40,000 / 10,000.
  const full = [row('System prompt', 40_000, 0), row('Messages', 11_000, 1_000)]
  expect(advanceBaselines({ ...baselines, full: [] }, 'full', full)).toEqual({
    full: [row('System prompt', 40_000), row('Messages', 11_000)],
    summary: [row('System prompt', 40_600), row('Messages', 11_000)],
  })
  // No baseline for the other detail yet: it stays absent.
  expect(advanceBaselines({}, 'summary', [row('Messages', 5_000)])).toEqual({ summary: [row('Messages', 5_000)] })
})

// settleCount (T18, re-review F3): both baselines are seeded at one moment.
test('a full count missing a baseline seeds both from one moment; a summary one waits for it (T18)', () => {
  const row = (name: string, tokens: number, delta = 0) => ({ name, kind: 'used' as const, tokens, delta })
  const bare = (name: string, tokens: number) => ({ name, kind: 'used' as const, tokens })
  const full = [bare('Messages', 21_000)]
  const companion = [bare('Messages', 21_000)]
  // Only a summary baseline (10k earlier): the summary side's growth is logged.
  expect(settleCount({ summary: [row('Messages', 20_000)] }, 'full', full, companion)).toEqual({
    rows: [row('Messages', 21_000, 1_000)],
    baselines: { full: [row('Messages', 21_000)], summary: [row('Messages', 21_000)] },
  })
  // Only a full baseline: diffed against it, and the summary seeded now.
  expect(settleCount({ full: [row('Messages', 20_500)] }, 'full', full, companion).rows).toEqual([row('Messages', 21_000, 500)])
  // Neither: nothing logged, both seeded.
  expect(settleCount({}, 'full', full, companion).rows).toEqual([row('Messages', 21_000)])
  // A summary count with no baseline of its own while a full one exists:
  // nothing logged, nothing seeded.
  const before = { full: [row('Messages', 20_500)] }
  expect(settleCount(before, 'summary', companion)).toEqual({ rows: [row('Messages', 21_000)], baselines: before })
})
