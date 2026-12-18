import { expect, test } from 'claude-code/testing'

// T5a check, end to end through the engine's test kit: a two-step main-loop
// turn raised as the engine raises it passes through register.tsx's
// turn.start / turn.step / turn.complete hooks, and /xray-mod-turns prints it.
//
// The turn:
//   step 0: the model asks for Bash; the tool result (2,000 chars) then lands
//   step 1: the model answers
// A subagent's step in between must not reach the ledger.

const usage = (uncached: number, write: number, read: number, out: number) => ({
  input_tokens: uncached,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
  output_tokens: out,
  model: 'test-model',
})

test('T5a ledger: a main-loop turn and its steps reach /xray-mod-turns', async ($, on) => {
  // The engine beneath: a clock that ticks a second per read, and a model
  // whose response depends on the step (tools on step 0, an answer on step 1).
  let now = 0
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: e.index === 0 ? '' : 'done',
      toolUses: e.index === 0 ? [{ name: 'Bash', input: { command: 'ls' }, model: 'test-model' }] : [],
      stopReason: (e.index === 0 ? 'tool_use' : 'end_turn') as never,
      usage: e.index === 0 ? usage(100, 2_000, 30_000, 50) : usage(40, 900, 32_000, 120),
    }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))

  // Read a step's stream to its end, as the engine does, so the hook's
  // after-the-response half runs.
  const step = async (fields: { index: number; agentId?: string }) => {
    const stream = $.turn.step({ turnId: 't1', model: 'test-model', messageCount: 3, ...fields })
    for await (const _chunk of stream) {
      // chunks pass through; only the result matters here
    }
    return stream.result
  }

  await $.turn.start({ text: 'list the files', turnId: 't1' })
  await step({ index: 0 })
  await step({ index: 0, agentId: 'sub-1' }) // a subagent's own window: not ledgered
  await $.session.append({
    uuid: 'row-1',
    door: 'tool-result',
    origin: { kind: 'tool', tool: 'Bash' },
    message: { type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'x'.repeat(2_000) }] },
  } as never)
  await step({ index: 1 })
  await $.turn.complete({ turnId: 't1', answer: 'done', durationMs: 4_200, isAborted: false, reason: 'answer' })

  const reply = await $.command.run({
    command: 'xray-mod-turns',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 100 },
  })
  const lines = String((reply as { text?: string }).text ?? '').split('\n')

  expect(lines[0]).toBe('▸ 4.2s · answer · list the files')
  // Step 0: its usage, Bash, and the 2,000-char tool result it set off (+500).
  // Its time: the clock read once before the request and once after (1s apart).
  expect(lines[2]).toMatch(/^0\s+100\s+2\.0k\s+30\.0k\s+50\s+\+500\s+1\.0s\s+Bash$/)
  // Step 1: nothing landed between it and the turn's end.
  expect(lines[3]).toMatch(/^1\s+40\s+900\s+32\.0k\s+120\s+\+0\s+1\.0s$/)
  expect(lines[4]).toMatch(/^total\s+140\s+2\.9k\s+62\.0k\s+170$/)
  expect(lines).toHaveLength(5) // one turn, two main-loop steps: the subagent's isn't there
})

test("a failing observer never fails the model request it rides on", async ($, on) => {
  // A clock that fails: the step's result must still come back, on the main
  // loop and a subagent's.
  // What this cannot prove: that register.tsx#quietly is what saves it. The
  // engine skips a hook that throws and runs what is beneath it instead (a
  // throwing clock.now hook here, or a throwing turn.step hook in the mod), so
  // this passes with the guard removed too (checked 2026-11-19). The guard's
  // own job is to keep the rest of the hook running: the step stays in the
  // ledger and the shift log even when one read fails.
  on('clock.now', () => {
    throw new Error('clock down')
  })
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as never, usage: null }
  })

  for (const agentId of [undefined, 'sub-1']) {
    const stream = $.turn.step({ turnId: 't1', index: 0, model: 'test-model', messageCount: 1, ...(agentId ? { agentId } : {}) })
    // Drain by hand: the generator's final next() carries its return value.
    let step = await stream.next()
    while (!step.done) step = await stream.next()
    expect(step.value.answer).toBe('ok')
  }
})
