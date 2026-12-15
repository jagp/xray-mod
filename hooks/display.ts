// Display helpers shared by the text preview (/xray-mod-attribution) and the
// T5 pane. Pure: unit-tested in display.test.ts.

import type { Shift } from '../types'
import { newestFirst } from './viewport-layout'
import type { ViewDocument } from './viewport-layout'

// How the numbers were counted, from the countMode setting (plugin.json
// userConfig): `estimate` sends no API calls; `exact` asks the engine for a
// full breakdown, which counts each tool schema and memory file exactly.
export type CountMode = 'estimate' | 'exact'

export const COUNT_MODES: readonly CountMode[] = ['estimate', 'exact']

// A timestamp as the pane shows it: local "HH:MM" (the shift log, the scrub bar).
export const clockTime = (at: number): string => new Date(at).toTimeString().slice(0, 5)

// The shift log (register.tsx#pushShift, the last LOG_SIZE) as a viewport
// document (T8c): one text section, a line per shift, newest first. (A
// subagent's shift names itself in its cause: "subagent step N".)
export const shiftDocument = (shifts: readonly Shift[]): ViewDocument => ({
  title: newestFirst('shifts'), // T27
  sections: [
    {
      mode: 'text',
      body: [...shifts]
        .reverse()
        .map(shift => `${clockTime(shift.at)} ${shift.cause} → ${shift.changes}`)
        .join('\n'),
    },
  ],
})

// A memory file (CLAUDE.md, a rules file) as a viewport document (T9):
//   1. titled by the path's tail, as its table row names it (pathTail)
//   2. one section, markdown for a .md file (headings bold, fences dim),
//      plain text for anything else; a Windows line end (CR LF) and tabs
//      are left to the layout, which turns both into plain rows
//      (viewport-layout.ts#layout)
//   3. a file longer than one read takes (register.tsx#MEMORY_READ_BYTES)
//      ends with a dim note saying where it was cut
export const memoryDocument = (path: string, text: string, cutAt?: number): ViewDocument => ({
  title: pathTail(path), //                                                    1
  sections: [
    { mode: /\.md$/i.test(path) ? 'markdown' : 'text', body: text }, //       2
    ...(cutAt === undefined ? [] : [{ mode: 'text' as const, body: `(cut at ${Math.round(cutAt / 1024)} KiB: open the file for the rest)` }]), // 3
  ],
})

// Read the setting defensively: anything unexpected falls back to estimate,
// the mode that costs nothing.
export const toCountMode = (value: unknown): CountMode => (value === 'exact' ? 'exact' : 'estimate')

// The signpost over each column, so nobody mistakes an estimate for a count:
//   - static: exact only when the engine counted it (full breakdown)
//   - active: always an estimate; no per-item count exists for a tool's
//     output or a skill's body, so it is never labelled exact
// Each badge is at most 8 wide: a column is 9 (table-view.ts#CELL_WIDTH),
// and a 9-wide badge would touch the one before it ("≈ est.≈ chars÷4").
export const columnBadges = (mode: CountMode): { static: string; active: string } => ({
  static: mode === 'exact' ? 'exact' : '≈ est.',
  active: '≈ char÷4',
})

// The autocompact text in the pane's head, fitted to the `room` its row has
// once the count button (and the cell between them) is drawn (register.tsx,
// the pane head). Two tiers, never cut inside the number (a cut "967…"
// misreads as a number):
//   1. the long form, "autocompact at 967.0k" ("autocompact off")
//   2. a short form, "auto 967.0k" ("auto off")
//   3. nothing, when even that won't fit: the count button keeps the row
// `at`: the threshold already formatted (fmt), or undefined when off.
export const autocompactText = (at: string | undefined, room: number): string => {
  const forms = at === undefined ? ['autocompact off', 'auto off'] : [`autocompact at ${at}`, `auto ${at}`]

  return forms.find(form => form.length <= room) ?? ''
}

// The pane's tab labels, fitted to `columns` (register.tsx, the pane head),
// so the tab row stays one row: a terminal Button draws as `[ label ]`
// (label + 4 cells) and the gap between two is a cell. Three tiers:
//   1. Window, Turns (N), Messages
//   2. the turn count dropped
//   3. Messages shortened to Msgs
// The last tier is kept below that (about 29 cells): nothing shorter reads.
export const tabLabels = (columns: number, turns: number): [string, string, string] => {
  const tiers: [string, string, string][] = [
    ['Window', `Turns (${turns})`, 'Messages'],
    ['Window', 'Turns', 'Messages'],
    ['Window', 'Turns', 'Msgs'],
  ]
  const width = (labels: readonly string[]) => labels.reduce((sum, label) => sum + label.length + 4, 0) + labels.length - 1

  return tiers.find(labels => width(labels) <= columns) ?? tiers[tiers.length - 1]!
}

// The footer pill that opens the pane (T16): the lens barrel `⋐∿⋑` and
// the window's percentage. The wave inverts (∿ to ∽) while a measurement
// runs, and holds still once settled. No snapshot yet: "context" in place
// of the percentage.
export const pillLabel = (percent: number | undefined, isMeasuring: boolean): string =>
  `⋐${isMeasuring ? '∽' : '∿'}⋑ ${percent === undefined ? 'context' : `${percent}%`}`

// Long paths share their beginnings (every rules file starts
// C:\Users\...\.claude\rules), so cutting from the right hides the part that
// differs. Keep the tail instead: the last `segments` parts, prefixed "…".
export const pathTail = (path: string, segments = 2): string => {
  const parts = path.split(/[\\/]+/).filter(Boolean)

  return parts.length <= segments ? path : `…/${parts.slice(-segments).join('/')}`
}

// Where a jump-to-definition link sends a local file (the jumpTarget
// setting, plugin.json userConfig):
//   - os: a file:/// URL, which the terminal hands the OS to open
//   - claudectl: the claude-tui-dashboard's address, which that plugin's
//     registered handler opens as Explorer with the file selected (Windows
//     only: it needs that handler; elsewhere it links as os does)
//   - vscode: declared, not built yet; it links as os does
export type JumpTarget = 'os' | 'claudectl' | 'vscode'
export const JUMP_TARGETS: readonly JumpTarget[] = ['os', 'claudectl', 'vscode']

// The setting as stored; anything unexpected means os, which works anywhere.
export const toJumpTarget = (value: unknown): JumpTarget =>
  JUMP_TARGETS.find(target => target === value) ?? 'os'

// A link that opens the file at `path` per `target` (above). `line` is for
// a target that can open at a line; none built yet does (a file URL has no
// place for one), so it is accepted and unused.
//   1. backslashes to slashes; a Windows drive ("C:") kept apart
//   2. each segment percent-encoded (a space or # stops the terminal
//      treating it as a link), the drive colon kept, since encoding it
//      breaks the link too; a segment that can't be encoded (a lone UTF-16
//      half) becomes U+FFFD: that one link goes dead, nothing throws
//   3. claudectl on a Windows path: claudectl://open/C:/a%20b/c.md, the same
//      address the tui-dashboard statusline builds (statusline.js#localUrl)
//   4. otherwise a file URL: file:///C:/a%20b/c.md, or file:///home/a.md
export const resolveHref = (path: string, line: number | undefined, target: JumpTarget): string => {
  const slashed = path.replace(/\\/g, '/') //                                  1
  const drive = /^[A-Za-z]:/.exec(slashed)?.[0] ?? ''
  const encoded = slashed //                                                   2
    .slice(drive.length)
    .split('/')
    .map(segment => {
      try {
        return encodeURIComponent(segment)
      } catch {
        return encodeURIComponent(segment.replace(/[\uD800-\uDFFF]/g, '\uFFFD'))
      }
    })
    .join('/')
  if (target === 'claudectl' && drive) return `claudectl://open/${drive}${encoded}` // 3

  return drive ? `file:///${drive}${encoded}` : `file://${encoded}` //          4
}
