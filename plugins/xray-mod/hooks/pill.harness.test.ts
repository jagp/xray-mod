import { expect, test } from 'claude-code/testing'

import { settle } from './step-view.kit'

// T16 check, end to end through the engine's test kit: the footer's opener
// is the lens pill; its wave inverts while a measurement is out, and holds
// still with the window's percentage once it lands.

const BREAKDOWN = {
  model: 'test-model', totalTokens: 53_000, rawMaxTokens: 200_000, percentage: 27,
  categories: [
    { name: 'System prompt', kind: 'used', color: 'x', tokens: 3_000 },
    { name: 'Messages', kind: 'used', color: 'x', tokens: 50_000 },
  ],
  mcpTools: [], memoryFiles: [], agents: [],
}

test('T16 the footer pill inverts its wave while a measurement runs, then shows the percentage', async ($, on) => {
  // The engine's count, held until `land()` answers it.
  let land = () => {}
  on('session.usage', () => new Promise(done => {
    land = () => done({ value: { context: { window: 200_000, tokens: 53_000, percent: 27, breakdown: BREAKDOWN } } } as never)
  }) as never)
  on('command.register', () => ({ value: { command: 'xrm' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  let now = 0
  on('clock.now', () => ({ value: (now += 1_000) }))
  on('session.measure', (_, e) => e as never)

  void $.command.run({ command: 'xrm', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  await settle()
  const ui = await $.ui.mount({ plugin: 'xray-mod', surface: 'terminal', component: 'SessionMode', props: {} as never })
  const label = async () => JSON.stringify(await ui.drawn())
  expect(await label()).toContain('⋐∽⋑ context') // measuring, nothing measured yet

  // The opening count is exact (a full breakdown), and the first of its
  // kind takes a summary alongside it (register.tsx#settleCount): two to land.
  land()
  await settle()
  land()
  await settle()
  expect(await label()).toContain('⋐∿⋑ 27%')
  await ui.unmount()
})
