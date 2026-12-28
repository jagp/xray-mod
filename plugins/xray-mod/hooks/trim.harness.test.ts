import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// Trimming end to end through the engine's test kit: the `trim` setting on
// changes what the hooks answer, and off (the default) changes nothing.

type On = Parameters<TestBody>[1]

const TOOLS = ['Bash', 'Workflow', 'ToolSearch', 'mcp__todo__add']
const LISTING = 'Skills:\n\n- sales:forecast: Generate the forecast\n- sales:close-plan: Build the business case\n'
const INSTRUCTIONS = `# MCP Server Instructions\n\n## todo\nTasks. ${'word '.repeat(80)}The last line.`

// The engine beneath the plugin: its tools, and each event's untouched answer.
const engine = (on: On, tools: readonly string[] = TOOLS) => {
  on('tool.list', () => ({ value: tools.map(name => ({ name, description: '', mcp: name.startsWith('mcp__') })) }) as never)
  on('tool.describe', (_, e) => ({ description: e.description }))
  on('prompt.attachment', (_, e) => ({ text: (e as { text?: string }).text ?? null }))
  on('tool.call', (_, e) => ({ result: 'ran', text: `loaded ${JSON.stringify(e)}` }) as never)
}
const describeTool = (tool: string) => ({ tool, description: 'About it.', provider: { plugin: 'engine', tier: 'core' } }) as never
const attachment = (type: string, text: string) => ({ type, text, origin: { kind: 'engine' } }) as never

test('trim is off unless set: nothing is deferred and no list is changed', async ($, on) => {
  engine(on)
  expect(await $.tool.describe(describeTool('Workflow'))).toEqual({ description: 'About it.' })
  expect((await $.prompt.attachment(attachment('skill_listing', LISTING))).text).toBe(LISTING)
})

test('trim on defers a rarely used built-in and keeps Bash in front', { options: { trim: 'on' } }, async ($, on) => {
  engine(on)
  expect((await $.tool.describe(describeTool('Workflow'))).isDeferred).toBe(true)
  expect((await $.tool.describe(describeTool('Bash'))).isDeferred).toBe(undefined)
})

test('trim on defers nothing where there is no ToolSearch to load it back', { options: { trim: 'on' } }, async ($, on) => {
  engine(on, ['Bash', 'Workflow'])
  expect((await $.tool.describe(describeTool('Workflow'))).isDeferred).toBe(undefined)
})

test('trim on shortens the skill list, and find_skill still finds what it held', { options: { trim: 'on' } }, async ($, on) => {
  engine(on)
  expect((await $.prompt.attachment(attachment('skill_listing', LISTING))).text).toContain('- sales:{forecast, close-plan}')
  const found = await $.tool.call({ tool: 'mcp__xray-mod__find_skill', query: 'business' } as never)
  expect(JSON.stringify(found)).toContain('sales:close-plan: Build the business case')
})

test("trim on hands over a server's full instructions once, when its tool loads", { options: { trim: 'on' } }, async ($, on) => {
  engine(on)
  const cut = (await $.prompt.attachment(attachment('mcp_instructions_delta', INSTRUCTIONS))).text
  expect(cut).not.toContain('The last line.')
  const load = { tool: 'ToolSearch', query: 'select:mcp__todo__add' } as never
  expect(JSON.stringify((await $.tool.call(load)).context)).toContain('The last line.')
  expect((await $.tool.call(load)).context).toBe(undefined)
})
