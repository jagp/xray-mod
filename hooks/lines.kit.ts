// lines.kit.ts: test helpers for the line blocks (lines.tsx): the Turns tab's and the Window table's.
// On terminal and desktop a turn title, step line or table row is a row inside a
// lines Client, not a Button, so a test reaches it the way a person does:
//   - pressRow: click the row whose press id is `press` (down then up, no
//     move: lines-model.ts#pointerStep calls that a click); where no Client
//     holds it (mobile, a faulted Client, or a real Button such as
//     "window at this turn"), press the Button keyed `press` instead
//   - linesText: every lines Client's drawing as text, one row per line,
//     as its module drew it (panned and cut to its width)
//   - drawnText: the whole pane as text: every Text and Button label, then
//     linesText, so a check that something is NOT drawn can't pass just
//     because it sits inside a Client the plain find can't see into

import type { LinesProps } from './lines-model'

type Found = { type: string; key: string | undefined; props: Record<string, unknown>; text?: string }
// A mounted pane, as much of it as these helpers use. `pointer` is a
// Client act: a mobile mount has none (and no Clients to point at).
type Mounted = {
  findAll: (query: { type: string }) => Promise<Found[]>
  pointer?: (event: { type: 'down' | 'up'; x: number; y: number; button: 'left'; in: string }) => Promise<unknown>
  press: (query: { key: string }) => Promise<unknown>
  drawn: (scope?: { in?: string }) => Promise<unknown>
}

// The lines Clients drawn now, with the props each was handed.
const linesClients = async (ui: Mounted) =>
  (await ui.findAll({ type: 'Client' }))
    .filter(found => String(found.props.module).endsWith('lines.tsx') && found.key !== undefined)
    .map(found => ({ key: found.key as string, props: found.props.props as LinesProps }))

export const pressRow = async (ui: Mounted, press: string): Promise<void> => {
  for (const client of ui.pointer ? await linesClients(ui) : []) {
    const y = client.props.rows.findIndex(row => row.press === press)
    if (y < 0 || !ui.pointer) continue
    await ui.pointer({ type: 'down', x: 0, y, button: 'left', in: client.key })
    await ui.pointer({ type: 'up', x: 0, y, button: 'left', in: client.key })

    return
  }
  await ui.press({ key: press })
}

// A drawn tree's strings, depth first: a Text's children are its text.
const stringsOf = (node: unknown): string[] => {
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(stringsOf)
  if (node && typeof node === 'object' && 'children' in node) return stringsOf((node as { children: unknown }).children)

  return []
}

export const linesText = async (ui: Mounted): Promise<string> => {
  const blocks = await Promise.all((await linesClients(ui)).map(async client => stringsOf(await ui.drawn({ in: client.key })).join('\n')))

  return blocks.join('\n')
}

export const drawnText = async (ui: Mounted): Promise<string> =>
  [...(await ui.findAll({ type: 'Text' })), ...(await ui.findAll({ type: 'Button' }))]
    .map(one => one.text ?? '')
    .concat(await linesText(ui))
    .join('\n')

// The lines Clients' keys, for a test that drives one (keys, a drag).
export const linesKeys = async (ui: Mounted): Promise<string[]> => (await linesClients(ui)).map(client => client.key)

// A found Client that is a viewport (viewport.tsx), not a block of lines:
// both tabs now draw lines Clients, so a test counting viewports filters.
export const isViewport = (found: Found): boolean => String(found.props.module).endsWith('viewport.tsx')
