import { expect, test } from 'claude-code/testing'

import { layout } from './viewport-layout'
import { autocompactText, clockTime, pillLabel, tabLabels, columnBadges, memoryDocument, pathTail, resolveHref, shiftDocument, toCountMode, toJumpTarget } from './display'

test('the active column is never labelled exact', () => {
  expect(columnBadges('exact')).toEqual({ static: 'exact', active: '≈ char÷4' })
  expect(columnBadges('estimate')).toEqual({ static: '≈ est.', active: '≈ char÷4' })
})

test('an unexpected setting falls back to the free mode', () => {
  expect(toCountMode('exact')).toBe('exact')
  expect(toCountMode('EXACT')).toBe('estimate')
  expect(toCountMode(undefined)).toBe('estimate')
})

test('paths keep the part that differs', () => {
  expect(pathTail('C:\\Users\\me\\.claude\\rules\\ASKDONTASS.md')).toBe('…/rules/ASKDONTASS.md')
  expect(pathTail('C:/x/CLAUDE.md', 3)).toBe('C:/x/CLAUDE.md')
})

test('claudectl: a Windows path gets the tui-dashboard address, any other a file URL', () => {
  expect(resolveHref('C:\\Users\\me\\My Rules\\a#b.md', undefined, 'claudectl')).toBe('claudectl://open/C:/Users/me/My%20Rules/a%23b.md')
  expect(resolveHref('/home/me/CLAUDE.md', undefined, 'claudectl')).toBe('file:///home/me/CLAUDE.md')
})

test('os: a file URL, the drive colon kept on Windows', () => {
  expect(resolveHref('C:\\Users\\me\\My Rules\\a#b.md', undefined, 'os')).toBe('file:///C:/Users/me/My%20Rules/a%23b.md')
  expect(resolveHref('/home/me/CLAUDE.md', 12, 'os')).toBe('file:///home/me/CLAUDE.md') // no line in a file URL
})

test('vscode is declared but not built yet: it links as os does', () => {
  expect(resolveHref('C:\\x\\a.md', 3, 'vscode')).toBe(resolveHref('C:\\x\\a.md', 3, 'os'))
})

test('an unexpected jump target falls back to os', () => {
  expect(toJumpTarget('claudectl')).toBe('claudectl')
  expect(toJumpTarget('vscode')).toBe('vscode')
  expect(toJumpTarget('Explorer')).toBe('os')
  expect(toJumpTarget(undefined)).toBe('os')
})

test('the shift log as a document: newest first, a line each', () => {
  const document = shiftDocument([
    { at: 0, cause: 'opened', changes: 'Messages +1.0k' },
    { at: 60_000, cause: 'Bash', changes: 'Messages +2.0k', agentId: 'agent-1' },
  ])
  expect(document.sections).toHaveLength(1)
  expect(document.sections[0]?.body.split('\n')).toEqual([
    `${clockTime(60_000)} Bash → Messages +2.0k`,
    `${clockTime(0)} opened → Messages +1.0k`,
  ])
})

test('the autocompact text fits the room the count button leaves, never cut mid-number', () => {
  // room = what the row has left once the count button and the gap are drawn
  expect(autocompactText('967.0k', 40)).toBe('autocompact at 967.0k')
  expect(autocompactText('967.0k', 21)).toBe('autocompact at 967.0k')
  expect(autocompactText('967.0k', 20)).toBe('auto 967.0k')
  expect(autocompactText('967.0k', 11)).toBe('auto 967.0k')
  expect(autocompactText('967.0k', 10)).toBe('')
  expect(autocompactText(undefined, 15)).toBe('autocompact off')
  expect(autocompactText(undefined, 14)).toBe('auto off')
  expect(autocompactText(undefined, 7)).toBe('')
})

test('a memory file as a document: its tail for a title, markdown for .md, a Windows file laid out clean', () => {
  const document = memoryDocument('C:\\Users\\me\\.claude\\CLAUDE.md', '# Rules\r\n\tindented\r\nplain')
  expect(document.title).toBe('…/.claude/CLAUDE.md')
  expect(document.sections.map(section => section.mode)).toEqual(['markdown'])
  // The layout drops each "\r" and widens each tab (viewport-layout.ts#layout).
  const texts = layout(document, 40).rows.map(row => row.text)
  expect(texts.some(text => text.includes('\r') || text.includes('\t'))).toBe(false)
  expect(texts).toContain('  indented')
  expect(memoryDocument('/x/notes.txt', 'a').sections[0]?.mode).toBe('text')
})

test('a memory file cut at the read limit ends with a note saying so', () => {
  const document = memoryDocument('/x/CLAUDE.md', 'a', 256 * 1024)
  expect(document.sections.at(-1)?.body).toBe('(cut at 256 KiB: open the file for the rest)')
})

test("the tab labels shorten a tier at a time to keep the tab row one row (T12)", () => {
  expect(tabLabels(100, 12)).toEqual(['Window', 'Turns (12)', 'Messages']) // 10 + 14 + 12 + 2 = 38
  expect(tabLabels(37, 12)).toEqual(['Window', 'Turns', 'Messages']) //      10 + 9 + 12 + 2 = 33
  expect(tabLabels(32, 12)).toEqual(['Window', 'Turns', 'Msgs']) //          10 + 9 + 8 + 2 = 29
  expect(tabLabels(10, 12)).toEqual(['Window', 'Turns', 'Msgs'])
})

test('the footer pill: the lens barrel and the percentage; the wave inverts while measuring (T16)', () => {
  expect(pillLabel(71, false)).toBe('⋐∿⋑ 71%')
  expect(pillLabel(71, true)).toBe('⋐∽⋑ 71%')
  expect(pillLabel(undefined, false)).toBe('⋐∿⋑ context')
})
