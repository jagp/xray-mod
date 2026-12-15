import { expect, test } from 'claude-code/testing'
import type { SessionMessage } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { PANE } from './register'
import { settle } from './step-view.kit'

// T10 check, end to end through the engine's test kit: on the Window tab a
// skill's table row opens its share of the transcript (its listing line,
// each run's args, result and body) in the item viewport beneath it; once
// the engine has expanded the skill (skill.prompt, which names its file),
// a row under the viewport links to its SKILL.md on the terminal.

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const NAME = 'commit'
const SKILL_ROW = `skill/${NAME}` // its press id: its table key (contributions.ts#childOf)
const SKILL_FILE = 'C:\\Users\\me\\.claude\\skills\\commit\\SKILL.md'

// The window, its Messages row `messages` tokens (a re-measure moves it,
// and with it the scale on every active number).
const breakdown = (messages: number) => ({
  model: 'test-model', totalTokens: 3_000 + messages, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: messages },
  ],
  skills: { includedSkills: 1, totalSkills: 1, tokens: 40, skillFrontmatter: [{ name: NAME, source: 'userSettings', tokens: 40 }] },
  mcpTools: [], memoryFiles: [], agents: [],
})

const row = (fields: Partial<SessionMessage> & Pick<SessionMessage, 'role'>): SessionMessage => ({ text: '', toolUses: [], ...fields })
const LISTING = row({ role: 'user', text: '- commit: Create a git commit' })
// One run of the skill as the transcript keeps it: the call, its result, its body.
const RUN = [
  row({ role: 'assistant', toolUses: [{ tool_use_id: 's1', tool: 'Skill', input: { skill: NAME, args: '-m fix' }, text: 'Launching skill: commit' }] }),
  row({ role: 'user', toolResults: [{ tool_use_id: 's1', text: 'Launching skill: commit' } as never] }),
  row({ role: 'user', text: 'Stage the files, then write the message.' }),
]

// The engine beneath, /xrm run, the main pane mounted on `surface`, the
// skill group opened. `transcript`: what session.messages() answers (null:
// a denied read), and how often it was read; `window.messages`: the
// Messages tokens the next measure counts.
// `api`: what the Messages API form answers ($.session.messages({ as: 'api' })),
// where the engine's reminders, the skill listing among them, are (T29).
const setUp = async ($: Engine, on: On, surface: 'terminal' | 'mobile', api: unknown[] = [], apiReads = { count: 0 }) => {
  const transcript: { rows: SessionMessage[] | null; reads: number } = { rows: [LISTING], reads: 0 }
  const window = { messages: 50_000 }
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: breakdown(window.messages) } } as never }))
  on('session.measure', (_, e) => e as never)
  on('session.messages', (_, e) => (e.as === 'api' ? ((apiReads.count += 1), { value: api }) : ((transcript.reads += 1), { value: transcript.rows ?? { deny: 'compacted' } })) as never)
  on('skill.prompt', (_, e) => ({ text: e.text }))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE,
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  await pressRow(ui, 'skill')

  return { ui, transcript, window }
}

// Everything drawn, the viewports' Client props too (a terminal draws the
// viewport in a Client, whose rows are its props, not text).
const everything = async (ui: Awaited<ReturnType<typeof setUp>>['ui']) => JSON.stringify(await ui.drawn())

const links = async (ui: Awaited<ReturnType<typeof setUp>>['ui']) =>
  (await ui.findAll({ type: 'Link' })).map(link => link.props.href)

for (const surface of ['terminal', 'mobile'] as const) {
  test(`T10 on ${surface}: a skill's row opens its listing, then its runs, and its file once the engine names it`, async ($, on) => {
    const { ui, transcript } = await setUp($, on, surface)

    // Listed, never run, its file unknown: the listing line and a note, no link.
    await pressRow(ui, SKILL_ROW)
    let drawn = await everything(ui)
    expect(drawn).toContain('commit: Create a git commit')
    expect(drawn).toContain('No run by the Skill tool in this transcript: its static tokens are the listing line above')
    expect(await links(ui)).toEqual([])

    // The model runs it: the engine expands it (naming its file) and the
    // transcript gains the run. Reopened, the viewport reads afresh.
    await $.skill.prompt({ skill: NAME, text: 'Stage the files, then write the message.', path: SKILL_FILE })
    transcript.rows = [LISTING, ...RUN]
    await pressRow(ui, SKILL_ROW) // closes
    await pressRow(ui, SKILL_ROW) // opens again
    drawn = await everything(ui)
    expect(drawn).toContain('run 1 · args')
    expect(drawn).toContain('Stage the files, then write the message.')
    expect(await links(ui)).toEqual(surface === 'terminal' ? ['claudectl://open/C:/Users/me/.claude/skills/commit/SKILL.md'] : [])

    await pressRow(ui, SKILL_ROW)
    expect(await everything(ui)).not.toContain('No run by')
    expect(await links(ui)).toEqual([])
    await ui.unmount()
  })
}

test('T10 a transcript that cannot be read says so in the viewport', async ($, on) => {
  const { ui, transcript } = await setUp($, on, 'terminal')
  transcript.rows = null
  await pressRow(ui, SKILL_ROW)
  expect(await everything(ui)).toContain("Can't read the transcript.")
  await ui.unmount()
})

// The run arriving while the viewport is open, its rows stored one by one
// as the transcript stores them (each passes the plugin's session.append
// hook, so the skill's tally grows), then a re-measure that moves Messages.
test("T10 an open skill's viewport shows a new run as it lands, and a re-measure alone reads nothing", async ($, on) => {
  const { ui, transcript, window } = await setUp($, on, 'terminal')
  await pressRow(ui, SKILL_ROW)
  let uuid = 0
  const store = async (message: Record<string, unknown>, door: string, origin: Record<string, unknown>, read: SessionMessage) => {
    await $.session.append({ uuid: `row-${(uuid += 1)}`, door, origin, message } as Parameters<typeof $.session.append>[0])
    transcript.rows = [...(transcript.rows ?? []), read]
    await settle()
  }
  await store({ type: 'assistant', role: 'assistant', content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: NAME, args: '-m fix' } }] }, 'response', { kind: 'model', model: 'm' }, RUN[0]!)
  await store({ type: 'user', role: 'user', content: [{ type: 'tool_result', tool_use_id: 's1', content: 'Launching skill: commit' }] }, 'tool-result', { kind: 'tool', tool: 'Skill' }, RUN[1]!)
  await store({ type: 'user', role: 'user', isMeta: true, content: [{ type: 'text', text: 'Stage the files, then write the message.' }] }, 'tool-message', { kind: 'tool', tool: 'Skill' }, RUN[2]!)
  expect(await everything(ui)).toContain('Stage the files, then write the message.') // no reopen

  // Messages below what the tally counts: every active number is scaled
  // down to fit (contributions.ts#reconcile), by a factor each measure
  // moves. The skill's own chars don't, so its text isn't read again.
  const remeasure = async (messages: number) => {
    window.messages = messages
    await $.session.measure({ changed: ['context'] } as never)
    await settle()
    await ui.drawn()
  }
  await remeasure(20)
  const before = transcript.reads
  await remeasure(10)
  expect(transcript.reads).toBe(before)
  await ui.unmount()
})

// T29: the skill listing is an engine reminder, which the rows form doesn't
// carry (S6: no listing line found), and the API form does. An unrun skill
// shows its line from there, and says that line is its static number.
test('T29 an unrun skill shows its listing line from the API form, and what its static tokens are', async ($, on) => {
  const listing = { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nThe following skills are available:\n- commit: Create a git commit\n</system-reminder>' }] }
  const { ui, transcript } = await setUp($, on, 'terminal', [listing])
  transcript.rows = [] // the rows form holds no listing
  await pressRow(ui, SKILL_ROW)
  const drawn = await everything(ui)
  expect(drawn).toContain('commit: Create a git commit')
  expect(drawn).toContain('its static tokens are the listing line above')
  await ui.unmount()
})

// Review round 2: the listing is kept as the engine stores it (a
// `skill_listing` attachment row, whichever channel it is then sent on), so
// a listing that arrived since load needs no read of the whole API form.
test('T29 a listing row stored since load names the skill, with no API read', async ($, on) => {
  const apiReads = { count: 0 }
  const { ui, transcript } = await setUp($, on, 'terminal', [], apiReads)
  transcript.rows = []
  await $.session.append({
    uuid: 'listing-1', door: 'attachment', origin: { kind: 'engine' },
    message: { type: 'attachment', name: 'skill_listing', role: 'user', content: [{ type: 'text', text: 'The following skills are available:\n- commit: Create a git commit' }] },
  } as never)
  await pressRow(ui, SKILL_ROW)
  const drawn = await everything(ui)
  expect(drawn).toContain('commit: Create a git commit')
  expect(drawn).toContain('its static tokens are the listing line above')
  expect(apiReads.count).toBe(0)
  await ui.unmount()
})
