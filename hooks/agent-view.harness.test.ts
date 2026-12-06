import { expect, test } from 'claude-code/testing'
import type { AgentInfo, SessionMessage } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { PANE } from './register'
import { paneProps, settle } from './step-view.kit'

// T13 check, end to end through the engine's test kit: on the Window tab an
// agent type's row (a project agent, "reviewer") opens its agents' status,
// each one's own conversation as it grows, and its definition file.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const DEFINITION = '/repo/.claude/agents/reviewer.md'
const USER_DEFINITION = 'Users/me/.claude/agents/reviewer.md'
const breakdown = (source: string) => ({
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [], memoryFiles: [],
  agents: [{ agentType: 'reviewer', source, tokens: 200 }],
})
const REVIEWER = {
  id: 'agent-1', type: 'reviewer', description: 'review T13', status: 'running', kind: 'local_agent', taskStatus: 'running',
  label: 'reading the diff', startTime: 1, cwd: '/repo', tokenCount: 4_200, tokenSamples: [],
} as unknown as AgentInfo

// The engine beneath, /xrm run, the pane mounted. `own`: the agent's private
// conversation, as messages({ agentId }) reads it; `step` stores one of its
// rows through the plugin's session.append hook (its own window: agentId).
// `source`: where the breakdown says the type is defined; HOME is unset, so
// a user agent's file is looked for under USERPROFILE. `reads`: definition reads.
const setUp = async ($: Engine, on: On, source = 'projectSettings') => {
  let reads = 0
  const own: SessionMessage[] = [{ role: 'user', text: 'Review the branch.', toolUses: [] }]
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: breakdown(source) } } as never }))
  on('session.measure', (_, e) => e as never)
  on('agent.list', () => ({ value: [REVIEWER] }) as never)
  on('session.messages', (_, e) => ({ value: (e as { agentId?: string }).agentId === 'agent-1' ? own : [] }) as never)
  on('session.cwd', () => ({ value: '/repo' }) as never)
  // The engine hands the path on in the platform's own form (C:\repo\... here).
  const isDefinition = (path: string) =>
    [DEFINITION.slice(1), USER_DEFINITION].some(end => path.replace(/\\/g, '/').endsWith(end))
  on('fs.read', (_, e) => (isDefinition((e as { path: string }).path) ? ((reads += 1), { value: '# reviewer\nReviews a branch.' }) : { deny: 'no file' }) as never)
  on('env.get', (_, e) => ({ value: (e as { name: string }).name === 'USERPROFILE' ? 'C:\\Users\\me' : undefined }) as never)
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(100) })

  let uuid = 0
  const step = async (text: string) => {
    await $.session.append({
      uuid: `row-${(uuid += 1)}`, door: 'response', origin: { kind: 'model', model: 'm' }, agentId: 'agent-1',
      message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text }] },
    } as Parameters<typeof $.session.append>[0])
    own.push({ role: 'assistant', text, toolUses: [] })
    await settle()
  }

  return { ui, step, reads: () => reads }
}

test("T13 an agent type's row opens its agent's status, its own conversation as it grows, and its definition", async ($, on) => {
  const { ui, step } = await setUp($, on)
  await pressRow(ui, 'agent')
  await pressRow(ui, 'agent/reviewer')
  let drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toContain('agent-1 · running · 4200 tokens')
  expect(drawn).toContain('reading the diff')
  expect(drawn).toContain('Review the branch.')
  expect(drawn).toContain(`definition · ${DEFINITION}`)

  // A row of the agent's own lands: the open row reads it without a reopen.
  await step('The diff looks sound.')
  drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toContain('The diff looks sound.')
  await ui.unmount()
})

test("T13 a user agent's definition is found under USERPROFILE when HOME is unset, and read once per open", async ($, on) => {
  const { ui, step, reads } = await setUp($, on, 'userSettings')
  await pressRow(ui, 'agent')
  await pressRow(ui, 'agent/reviewer')
  expect(JSON.stringify(await ui.drawn())).toContain('definition · C:\\\\Users\\\\me/.claude/agents/reviewer.md') // JSON doubles each \
  await step('Still reading.')
  expect(JSON.stringify(await ui.drawn())).toContain('Still reading.') // read again
  expect(reads()).toBe(1) //                                              but not its definition
  await ui.unmount()
})
