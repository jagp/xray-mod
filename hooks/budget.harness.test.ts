import { expect, test } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { PANE } from './register'
import { paneProps, settle, stepViewKit } from './step-view.kit'

// T14 check, end to end through the engine's test kit: a tab whose lines
// outgrow the engine's tree bound (100,000 characters serialized) still
// draws, its top rows and a line counting the rest, rather than nothing.
// Review 1 of T14 found both cases blanking the pane, its tabs included.

const drawnJson = async (ui: { drawn: () => Promise<unknown> }) => JSON.stringify(await ui.drawn())

test('T14 an open group of 800 skills draws its top and counts the rest', async ($, on) => {
  const skills = Array.from({ length: 800 }, (_, index) => ({ name: `skill-number-${index}`, tokens: 40 + index }))
  let now = 0
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.measure', (_, e) => e as never)
  on('session.usage', () => ({ value: { context: { window: 200_000, tokens: 90_000, percent: 45, breakdown: {
    model: 'test-model', totalTokens: 90_000, rawMaxTokens: 200_000, percentage: 45,
    categories: [{ name: 'System prompt', kind: 'used', color: 'x', tokens: 40_000 }, { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 }],
    skills: { includedSkills: 800, totalSkills: 800, tokens: 0, skillFrontmatter: skills },
    mcpTools: [], memoryFiles: [], agents: [],
  } } } as never }))
  await $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(100) })
  await pressRow(ui, 'skill')
  const drawn = await drawnJson(ui)
  expect(drawn).toContain('more lines not drawn')
  expect(drawn).toContain('tab-turns') // the tabs still draw: there is a way out
  expect(drawn.length).toBeLessThan(100_000)
  await ui.unmount()
})

// 900 steps: past where review 1 saw the draw refused (about 820). Each step
// runs the kit's turn.step, so this one takes seconds.
test('T14 an open turn of 900 steps draws its top and counts the rest', { timeoutMs: 30_000 }, async ($, on) => {
  const kit = await stepViewKit($, on)
  await $.turn.start({ text: 'a long unattended run', turnId: 't1' })
  for (let index = 0; index < 900; index += 1) await kit.step('t1', index)
  await settle()
  const ui = await kit.mount('terminal')
  await ui.press({ key: 'tab-turns' })
  const before = await drawnJson(ui)
  expect(before).toContain('tab-window')
  await pressRow(ui, 'turn/t1') // open the turn: its title line's press id
  const drawn = await drawnJson(ui)
  expect(drawn).toContain('more lines not drawn')
  expect(drawn).toContain('tab-window')
  expect(drawn.length).toBeLessThan(100_000)
  await ui.unmount()
})
