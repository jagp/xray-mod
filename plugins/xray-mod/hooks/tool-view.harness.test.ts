import { expect, test } from 'claude-code/testing'
import type { SessionMessage, ToolInfo } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { PANE } from './register'
import { settle } from './step-view.kit'

// T11 check, end to end through the engine's test kit: on the Window tab an
// MCP server's table row (listed by /mcp as "claude.ai Todoist", calling as
// mcp__claude_ai_Todoist__…) and a built-in tool's row open their calls and
// what their tools say they do in the item viewport beneath them.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const SERVER = 'claude.ai Todoist'
const FIND = 'mcp__claude_ai_Todoist__find-tasks'
const SERVER_ROW = `mcp/${SERVER}` // its press id: its table key (contributions.ts#childOf)

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [
    { name: FIND, serverName: SERVER, tokens: 400, isLoaded: true },
    // A server none of whose tools is loaded (deferred): measure must map it too.
    { name: 'mcp__linear__create', serverName: 'Linear', tokens: 300, isLoaded: false },
  ],
  memoryFiles: [], agents: [],
}
const LISTED: ToolInfo[] = [
  { name: 'Bash', description: 'Runs a shell command.', mcp: false },
  { name: FIND, description: 'Finds tasks by filter.', mcp: true },
]

const row = (fields: Partial<SessionMessage> & Pick<SessionMessage, 'role'>): SessionMessage => ({ text: '', toolUses: [], ...fields })

// The engine beneath, /xrm run, the main pane mounted on the terminal.
// `transcript.rows`: what session.messages() answers; `tools`: what
// tool.list answers (null: refused).
const setUp = async ($: Engine, on: On) => {
  const transcript: { rows: SessionMessage[] } = { rows: [] }
  const tools: { list: ToolInfo[] | null } = { list: LISTED }
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  on('session.measure', (_, e) => e as never)
  on('session.messages', () => ({ value: transcript.rows }) as never)
  on('tool.list', () => (tools.list ? { value: tools.list } : { deny: 'no' }) as never)
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE,
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })

  // One call stored as the transcript stores it: the call, then its result,
  // each through the plugin's session.append hook (so the tally counts it),
  // and the read gaining the call with its answer.
  let uuid = 0
  const call = async (id: string, tool: string, input: Record<string, unknown>, answer: string) => {
    const append = (message: Record<string, unknown>, door: string, origin: Record<string, unknown>) =>
      $.session.append({ uuid: `row-${(uuid += 1)}`, door, origin, message } as Parameters<typeof $.session.append>[0])
    await append({ type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id, name: tool, input }] }, 'response', { kind: 'model', model: 'm' })
    await append({ type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: answer }] }, 'tool-result', { kind: 'tool', tool })
    transcript.rows = [
      ...transcript.rows,
      row({ role: 'assistant', toolUses: [{ tool_use_id: id, tool, input, text: answer }] }),
      row({ role: 'user', toolResults: [{ tool_use_id: id, text: answer } as never] }),
    ]
    await settle()
  }

  return { ui, tools, call }
}

// Everything drawn, the viewport's Client props too.
const everything = async (ui: Awaited<ReturnType<typeof setUp>>['ui']) => JSON.stringify(await ui.drawn())

test("T11 an MCP server's row (listed under its /mcp name) opens its tools' words, then its calls as they land", async ($, on) => {
  const { ui, call } = await setUp($, on)
  await pressRow(ui, 'mcp')
  await pressRow(ui, SERVER_ROW)
  let drawn = await everything(ui)
  expect(drawn).toContain('No call in the main transcript.')
  expect(drawn).toContain('Finds tasks by filter.')
  expect(drawn).not.toContain('Runs a shell command.') // a built-in is not the server's

  // A call under the wire name lands on the same row, and shows without a
  // reopen: the cache key sums the tally over the server's wire names.
  await call('t1', FIND, { filter: 'today' }, 'found 3 tasks')
  drawn = await everything(ui)
  expect(drawn).toContain('call 1 · find-tasks · input')
  expect(drawn).toContain('found 3 tasks')
  expect(drawn).not.toContain('No call in')
  expect((await ui.findAll({ type: 'Link' })).length).toBe(0) // a tool has no file to open
  await ui.unmount()
})

test("T11 a built-in tool's row opens its calls; a refused tool list shows the calls alone", async ($, on) => {
  const { ui, tools, call } = await setUp($, on)
  tools.list = null
  await call('b1', 'Bash', { command: 'git status' }, 'clean')
  await pressRow(ui, 'tool')
  await pressRow(ui, 'tool/Bash')
  const drawn = await everything(ui)
  expect(drawn).toContain('call 1 · input')
  expect(drawn).toContain('git status')
  expect(drawn).not.toContain('Runs a shell command.')
  await ui.unmount()
})

test("T11 a server with no loaded tool still takes its /mcp name (measure maps every tool's server)", async ($, on) => {
  const { ui, call } = await setUp($, on)
  await call('l1', 'mcp__linear__create', { title: 'x' }, 'created')
  await pressRow(ui, 'mcp')
  await pressRow(ui, 'mcp/Linear') // under its wire name ("linear") this row would not exist
  expect(await everything(ui)).toContain('call 1 · create · input')
  await ui.unmount()
})
