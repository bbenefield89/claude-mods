import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'ticket-checklist',
  component: 'Pane',
  requestId: 'ticket-checklist',
  props: { title: 'Checklist', isFocused: false, bodyColumns: 31, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const FSI = 'https://dev.azure.com/corro/Fsi/_git/Fsi.Implementation.UI'
const NAMES = ['bb-pair', 'ticket-to-tasks', 'implement-spec', 'cr', 'azure-pr', 'cab']

// The store shared by every test in this file, standing for the user's one
// store file that all sessions use.
const shared = new Map<string, { value: unknown; version: number }>()
const writes: { key: string; value: unknown }[] = []
let raceOnce: (() => void) | null = null

function engine(on: On, branch: string, toolResult: object = { result: {} }) {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/Fsi' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'checklist' } }))
  on('vcs.detect', (_, e) => ({ vcs: 'git', root: e.path, mainRoot: e.path, revision: null, branch, defaultBranch: 'main', remote: FSI }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => toolResult as never)
  on('store.get', (_, e) => {
    const held = shared.get(e.key) ?? { value: undefined, version: 0 }
    return (e.isVersioned ? { value: held.value, version: held.version } : { value: held.value }) as never
  })
  on('store.set', (_, e) => {
    if (raceOnce) {
      const race = raceOnce
      raceOnce = null
      race()
    }
    const held = shared.get(e.key) ?? { value: undefined, version: 0 }
    if (e.ifVersion !== undefined && e.ifVersion !== held.version) {
      return { value: { isSet: false, version: held.version } } as never
    }
    shared.set(e.key, { value: e.value, version: held.version + 1 })
    writes.push({ key: e.key, value: e.value })
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: held.version + 1 } } as never
  })
}

const start = ($: any) => $.session.start({ cwd: '/work/Fsi', surface: 'desktop', isInteractive: true })
const typed = ($: any, name: string, args = '') =>
  $.prompt.submit({ text: `/${name}${args ? ' ' + args : ''}`, wait: false, origin: { kind: 'composer' }, command: { name, args } })
const skill = ($: any, name: string, extra: object = {}) => $.tool.call({ tool: 'Skill', skill: name, ...extra })

// Colors of the six step rows, in order.
async function colors($: any, surface: 'terminal' | 'desktop' = 'desktop') {
  const ui = await $.ui.mount({ ...PANE, surface })
  const texts = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return texts.slice(1).map((t: { props: { color?: string } }) => t.props.color)
}
const G = 'inactive'
const B = 'suggestion'
const OK = 'success'
const row = (spec: Partial<Record<string, string>>) => NAMES.map(n => spec[n] ?? G)

test('a typed step command turns that step blue; steps that ran earlier are green', async ($, on) => {
  engine(on, 'FACS-101')
  await start($)
  expect(await colors($)).toEqual(row({}))
  await typed($, 'bb-pair')
  expect(await colors($)).toEqual(row({ 'bb-pair': B }))
  await typed($, 'ticket-to-tasks', 'now')
  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await colors($, surface)).toEqual(row({ 'bb-pair': OK, 'ticket-to-tasks': B }))
  }
})

test('a Skill tool call for a step gives the same result', async ($, on) => {
  engine(on, 'FACS-102')
  await start($)
  await skill($, 'bb-pair')
  await skill($, 'implement-spec')
  expect(await colors($)).toEqual(row({ 'bb-pair': OK, 'implement-spec': B }))
})

test('a skill or command that is not a step changes nothing', async ($, on) => {
  engine(on, 'FACS-103')
  await start($)
  await skill($, 'tdd')
  await skill($, 'code-review')
  await typed($, 'checklist')
  await typed($, 'cab-extra')
  await $.prompt.submit({ text: 'please run /cr', wait: false, origin: { kind: 'composer' } })
  expect(await colors($)).toEqual(row({}))
  expect(shared.has('ticket:FACS-103')).toBe(false)
})

test('without e.command, a leading /name in the text still counts; system text does not', async ($, on) => {
  engine(on, 'FACS-104')
  await start($)
  await $.prompt.submit({ text: '/cr main', wait: false, origin: { kind: 'composer' } })
  expect(await colors($)).toEqual(row({ cr: B }))
  await $.prompt.submit({ text: '/azure-pr', wait: false, origin: { kind: 'peer' }, isMeta: true })
  await $.prompt.submit({ text: 'The user typed /azure-pr earlier', wait: false, origin: { kind: 'task-notification' } })
  expect(await colors($)).toEqual(row({ cr: B }))
})

test('a rerun of an earlier step turns it blue; later steps that ran stay green', async ($, on) => {
  engine(on, 'FACS-105')
  await start($)
  await typed($, 'azure-pr')
  await skill($, 'cr')
  expect(await colors($)).toEqual(row({ 'azure-pr': OK, cr: B }))
  await skill($, 'azure-pr')
  await skill($, 'bb-pair')
  expect(await colors($)).toEqual(row({ 'azure-pr': OK, cr: OK, 'bb-pair': B }))
})

test('a skipped step stays gray', async ($, on) => {
  engine(on, 'FACS-106')
  await start($)
  await typed($, 'bb-pair')
  await typed($, 'cr')
  expect(await colors($)).toEqual(row({ 'bb-pair': OK, cr: B }))
})

test('a skill call from a subagent is ignored', async ($, on) => {
  engine(on, 'FACS-107')
  await start($)
  await skill($, 'cr', { agentId: 'a1' })
  expect(await colors($)).toEqual(row({}))
  await skill($, 'cr')
  expect(await colors($)).toEqual(row({ cr: B }))
})

test('a denied or failed skill call does not move the step', async ($, on) => {
  engine(on, 'FACS-108', { deny: 'no' })
  await start($)
  await skill($, 'cr')
  expect(await colors($)).toEqual(row({}))
})

test('no ticket on the branch: nothing is stored and nothing breaks', async ($, on) => {
  engine(on, 'main')
  await start($)
  await typed($, 'cr')
  expect([...shared.keys()].every(k => k !== 'ticket:null')).toBe(true)
})

test('the record is stored under ticket:<KEY> with a plain shape', async ($, on) => {
  engine(on, 'claude/facs-109-abc')
  await start($)
  await typed($, 'bb-pair')
  await typed($, 'cr')
  expect(shared.get('ticket:FACS-109')?.value).toEqual({ ran: { 'bb-pair': true, cr: true }, current: 'cr' })
})

// Session A and session B on the same ticket: A writes in one test, B starts in the next.
test('session A moves steps on ticket FACS-110', async ($, on) => {
  engine(on, 'FACS-110')
  await start($)
  await typed($, 'bb-pair')
  await skill($, 'ticket-to-tasks')
  expect(await colors($)).toEqual(row({ 'bb-pair': OK, 'ticket-to-tasks': B }))
})

test('a new session on the same ticket shows the same progress, also from another worktree branch name', async ($, on) => {
  engine(on, 'claude/facs-110-other-worktree')
  await start($)
  expect(await colors($)).toEqual(row({ 'bb-pair': OK, 'ticket-to-tasks': B }))
})

test('a different ticket starts clean', async ($, on) => {
  engine(on, 'FACS-111')
  await start($)
  expect(await colors($)).toEqual(row({}))
})

test('two writers at once: a write that lost the race is retried and merged, not lost', async ($, on) => {
  engine(on, 'FACS-112')
  await start($)
  await typed($, 'bb-pair')
  // Another session writes /ticket-to-tasks just before this session's write lands.
  raceOnce = () => {
    shared.set('ticket:FACS-112', { value: { ran: { 'bb-pair': true, 'ticket-to-tasks': true }, current: 'ticket-to-tasks' }, version: 50 })
  }
  await typed($, 'cr')
  expect(shared.get('ticket:FACS-112')?.value).toEqual({
    ran: { 'bb-pair': true, 'ticket-to-tasks': true, cr: true },
    current: 'cr',
  })
  expect(await colors($)).toEqual(row({ 'bb-pair': OK, 'ticket-to-tasks': OK, cr: B }))
})

test('progress written by another session shows up in this pane on the next poll', async ($, on) => {
  const clock = mock.clock(on)
  engine(on, 'FACS-113')
  await start($)
  shared.set('ticket:FACS-113', { value: { ran: { 'bb-pair': true }, current: 'bb-pair' }, version: 1 })
  await clock.advance(6000)
  expect(await colors($)).toEqual(row({ 'bb-pair': B }))
})

test('a stored record with a bad shape reads as empty', async ($, on) => {
  engine(on, 'FACS-114')
  shared.set('ticket:FACS-114', { value: 'garbage', version: 1 })
  await start($)
  expect(await colors($)).toEqual(row({}))
  await typed($, 'cr')
  expect(shared.get('ticket:FACS-114')?.value).toEqual({ ran: { cr: true }, current: 'cr' })
})
