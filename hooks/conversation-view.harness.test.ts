import { expect, test } from 'claude-code/testing'

import { pressRow } from './lines.kit'
import { readThenAnswer, settle, stepViewKit } from './step-view.kit'

// T20 check, end to end through the engine's test kit: on the Window tab a
// Conversation item's row (the person's prompts, the model's text, ...)
// opens the texts that row counts in the item viewport, kept as each row
// was stored (register.tsx#keepSpoken); a compaction keeps only what came
// after it, as the tally does.

for (const surface of ['terminal', 'mobile'] as const) {
  test(`T20 on ${surface}: a Conversation row opens the texts it counts`, async ($, on) => {
    const kit = await stepViewKit($, on)
    await readThenAnswer(kit, $) // a prompt, a Read call and result, then the model's answer
    const ui = await kit.mount(surface)
    const everything = async () => JSON.stringify(await ui.drawn())
    await pressRow(ui, 'conversation')

    await pressRow(ui, 'conversation/prompt')
    let drawn = await everything()
    expect(drawn).toContain('read the plan')
    expect(drawn).not.toContain('The plan has') // the model's words are another row's
    expect(drawn).not.toContain('plan line 1') // a tool's result is its tool's

    await pressRow(ui, 'conversation/assistant text')
    drawn = await everything()
    expect(drawn).toContain('The plan has **20** lines.')

    // A compaction that stands: what came before it is gone from the row
    // (and the next text kept after it shows).
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
    await settle()
    await kit.store(
      { door: 'response', origin: { kind: 'model', model: 'm' }, message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'after the compaction' }] } },
      { role: 'assistant', text: 'after the compaction', toolUses: [] },
    )
    drawn = await everything()
    expect(drawn).toContain('after the compaction')
    expect(drawn).not.toContain('The plan has')
    await ui.unmount()
  })
}
