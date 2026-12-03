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

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  skills: { includedSkills: 1, totalSkills: 1, tokens: 40, skillFrontmatter: [{ name: NAME, source: 'userSettings', tokens: 40 }] },
  mcpTools: [], memoryFiles: [], agents: [],
}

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
// a denied read).
const setUp = async ($: Engine, on: On, surface: 'terminal' | 'mobile') => {
  const transcript: { rows: SessionMessage[] | null } = { rows: [LISTING] }
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } as never }))
  on('session.messages', () => ({ value: transcript.rows ?? { deny: 'compacted' } }) as never)
  on('skill.prompt', (_, e) => ({ text: e.text }))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({
    plugin: 'xray-mod', surface, component: 'Pane', requestId: PANE,
    props: { title: 'Context', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  await pressRow(ui, 'skill')

  return { ui, transcript }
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
    expect(drawn).toContain('No run by the Skill tool in this transcript.')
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
