import { expect, test } from 'claude-code/testing'

import { columnBadges, pathTail, sourceHref, toCountMode } from './display'

test('the active column is never labelled exact', () => {
  expect(columnBadges('exact')).toEqual({ static: 'exact', active: '≈ chars÷4' })
  expect(columnBadges('estimate')).toEqual({ static: '≈ est.', active: '≈ chars÷4' })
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

test('a source link matches the tui-dashboard address', () => {
  expect(sourceHref('C:\\Users\\jared\\My Rules\\a#b.md')).toBe('claudectl://open/C:/Users/jared/My%20Rules/a%23b.md')
  expect(sourceHref('/home/me/CLAUDE.md')).toBe('file:///home/me/CLAUDE.md')
})
