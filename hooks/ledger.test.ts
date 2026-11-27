import { expect, test } from 'claude-code/testing'

import type { TurnEntry } from '../types'
import { addedTokens, completeTurn, finishStep, formatLedger, promptLabel, startStep, startTurn, stepLine, TURN_CAP, turnTitle, turnUsage } from './ledger'

const usage = (uncached: number, write: number, read: number, out: number) => ({
  input_tokens: uncached,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
  output_tokens: out,
})

// One turn of two steps, run through the four moments in the order the hooks see them:
//   step 0 asks for Bash and Read; its response and their results add 800 chars
//   step 1 answers; the turn ends 400 chars later
const twoSteps = (): TurnEntry[] => {
  let turns = startTurn([], { turnId: 't1', at: 1_000, prompt: 'fix the thing' })
  turns = startStep(turns, 't1', { index: 0, at: 1_000, tallyChars: 4_000 })
  turns = finishStep(turns, 't1', 0, { at: 3_000, usage: usage(100, 2_000, 30_000, 50), tools: ['Bash', 'Read'] })
  turns = startStep(turns, 't1', { index: 1, at: 4_000, tallyChars: 4_800 })
  turns = finishStep(turns, 't1', 1, { at: 6_000, usage: usage(40, 900, 32_000, 120), tools: [] })
  return completeTurn(turns, 't1', { durationMs: 5_500, reason: 'answer', tallyChars: 5_200 })
}

test('a turn records each step with its usage and the tools it asked for', () => {
  const [turn] = twoSteps()
  expect(turn?.steps.map(step => step.tools)).toEqual([['Bash', 'Read'], []])
  expect(turn?.steps[0]?.usage).toEqual({ uncached: 100, cacheWrite: 2_000, cacheRead: 30_000, output: 50 })
  expect(turn).toMatchObject({ durationMs: 5_500, reason: 'answer', tallyAtEnd: 5_200 })
})

test('a step adds what the tally grew until the next step, or the turn end', () => {
  const [turn] = twoSteps()
  expect(addedTokens(turn!, 0)).toBe(200) // 800 chars ÷ 4
  expect(addedTokens(turn!, 1)).toBe(100) // 400 chars ÷ 4, to the turn's end
})

test("the last step of a running turn doesn't know what it added yet", () => {
  let turns = startTurn([], { turnId: 't1', at: 0, prompt: '' })
  turns = startStep(turns, 't1', { index: 0, at: 0, tallyChars: 10 })
  expect(addedTokens(turns[0]!, 0)).toBe(undefined)
})

test("a turn's usage is its steps' summed", () => {
  expect(turnUsage(twoSteps()[0]!)).toEqual({ uncached: 140, cacheWrite: 2_900, cacheRead: 62_000, output: 170 })
})

test('a turn is labelled by its slash command, or its prompt without markup', () => {
  const expanded = '<command-message>cc-gitflow-regulator:finish-feature</command-message>\n<command-name>/cc-gitflow-regulator:finish-feature</command-name>'
  expect(promptLabel(expanded)).toBe('/cc-gitflow-regulator:finish-feature')
  expect(promptLabel('fix <b>the</b>\n  thing')).toBe('fix the thing')
  expect(promptLabel('x'.repeat(100))).toHaveLength(60)
})

test('a narrow pane cuts the prompt and the tool list, never the numbers', () => {
  const [turn] = twoSteps()
  expect(turnTitle(turn!, '▸', 20)).toBe('▸ 5.5s · answer · f…')
  expect(turnTitle(turn!, '▸', 20)).toHaveLength(20)
  const line = stepLine(turn!, 0, String, 62)
  expect(line).toHaveLength(62)
  expect(line.endsWith('…')).toBe(true)
  expect(line).toContain('30000') // the usage columns come before the cut
  expect(stepLine(turn!, 0, String)).toMatch(/Bash, Read$/) // no width: whole
})

test('a step for a turn never seen starting changes nothing', () => {
  expect(startStep([], 'unknown', { index: 0, at: 0, tallyChars: 0 })).toEqual([])
})

test('the ledger keeps only the last TURN_CAP turns', () => {
  let turns: TurnEntry[] = []
  for (let n = 0; n < TURN_CAP + 3; n += 1) turns = startTurn(turns, { turnId: `t${n}`, at: n, prompt: '' })
  expect(turns).toHaveLength(TURN_CAP)
  expect(turns[0]?.turnId).toBe('t3')
})

test('the text lists the newest turn first, each step, and the total', () => {
  const lines = formatLedger(twoSteps(), String)
  expect(lines[0]).toBe('▸ 5.5s · answer · fix the thing')
  expect(lines[2]).toBe(`0     ${'100'.padStart(9)}${'2000'.padStart(8)}${'30000'.padStart(8)}${'50'.padStart(7)}${'+200'.padStart(8)}${'2.0s'.padStart(7)}  Bash, Read`)
  expect(lines[4]).toBe(`total ${'140'.padStart(9)}${'2900'.padStart(8)}${'62000'.padStart(8)}${'170'.padStart(7)}`)
})
