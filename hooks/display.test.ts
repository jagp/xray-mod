import { expect, test } from 'claude-code/testing'

import { autocompactText, clockTime, columnBadges, pathTail, resolveHref, shiftDocument, toCountMode, toJumpTarget } from './display'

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
  expect(pathTail('C:\\Users\\jared\\.claude\\rules\\ASKDONTASS.md')).toBe('…/rules/ASKDONTASS.md')
  expect(pathTail('C:/x/CLAUDE.md', 3)).toBe('C:/x/CLAUDE.md')
})

test('claudectl: a Windows path gets the tui-dashboard address, any other a file URL', () => {
  expect(resolveHref('C:\\Users\\jared\\My Rules\\a#b.md', undefined, 'claudectl')).toBe('claudectl://open/C:/Users/jared/My%20Rules/a%23b.md')
  expect(resolveHref('/home/me/CLAUDE.md', undefined, 'claudectl')).toBe('file:///home/me/CLAUDE.md')
})

test('os: a file URL, the drive colon kept on Windows', () => {
  expect(resolveHref('C:\\Users\\jared\\My Rules\\a#b.md', undefined, 'os')).toBe('file:///C:/Users/jared/My%20Rules/a%23b.md')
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
