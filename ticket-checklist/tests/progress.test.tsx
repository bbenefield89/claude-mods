import { expect, test } from 'claude-code/testing'
import { BLUE, GRAY, GREEN, colors, engine, row, shared, skill, start, storeHooks, typed } from './helpers'

test('a typed step command turns that step blue; steps that ran earlier are green', async ($, on) => {
  engine(on, { branch: 'FACS-101' })
  await start($)
  expect(await colors($)).toEqual(row({}))
  await typed($, 'bb-pair')
  expect(await colors($)).toEqual(row({ 'bb-pair': BLUE }))
  await typed($, 'ticket-to-tasks', 'now')
  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await colors($, surface)).toEqual(row({ 'bb-pair': GREEN, 'ticket-to-tasks': BLUE }))
  }
})

test('a Skill tool call for a step gives the same result', async ($, on) => {
  engine(on, { branch: 'FACS-102' })
  await start($)
  await skill($, 'bb-pair')
  await skill($, 'implement-spec')
  expect(await colors($)).toEqual(row({ 'bb-pair': GREEN, 'implement-spec': BLUE }))
})

test('a skill or command that is not a step changes nothing', async ($, on) => {
  engine(on, { branch: 'FACS-103' })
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
  engine(on, { branch: 'FACS-104' })
  await start($)
  await $.prompt.submit({ text: '/cr main', wait: false, origin: { kind: 'composer' } })
  expect(await colors($)).toEqual(row({ cr: BLUE }))
  await $.prompt.submit({ text: '/azure-pr', wait: false, origin: { kind: 'peer' }, isMeta: true })
  await $.prompt.submit({ text: 'The user typed /azure-pr earlier', wait: false, origin: { kind: 'task-notification' } })
  expect(await colors($)).toEqual(row({ cr: BLUE }))
})

test('a leading /name from a peer, a task notification or a trigger does not move the checklist, even without isMeta', async ($, on) => {
  engine(on, { branch: 'FACS-115' })
  await start($)
  for (const kind of ['peer', 'task-notification', 'scheduled-trigger', 'sdk'] as const) {
    await $.prompt.submit({ text: '/cr main', wait: false, origin: { kind } })
  }
  expect(await colors($)).toEqual(row({}))
  expect(shared.has('ticket:FACS-115')).toBe(false)
})

test('a rerun of an earlier step turns it blue; later steps that ran stay green', async ($, on) => {
  engine(on, { branch: 'FACS-105' })
  await start($)
  await typed($, 'azure-pr')
  await skill($, 'cr')
  expect(await colors($)).toEqual(row({ 'azure-pr': GREEN, cr: BLUE }))
  await skill($, 'azure-pr')
  await skill($, 'bb-pair')
  expect(await colors($)).toEqual(row({ 'azure-pr': GREEN, cr: GREEN, 'bb-pair': BLUE }))
})

test('a skipped step stays gray', async ($, on) => {
  engine(on, { branch: 'FACS-106' })
  await start($)
  await typed($, 'bb-pair')
  await typed($, 'cr')
  expect(await colors($)).toEqual(row({ 'bb-pair': GREEN, cr: BLUE }))
})

test('a skill call from a subagent is ignored', async ($, on) => {
  engine(on, { branch: 'FACS-107' })
  await start($)
  await skill($, 'cr', { agentId: 'a1' })
  expect(await colors($)).toEqual(row({}))
  await skill($, 'cr')
  expect(await colors($)).toEqual(row({ cr: BLUE }))
})

test('a denied or failed skill call does not move the step', async ($, on) => {
  engine(on, { branch: 'FACS-108', toolResult: { deny: 'no' } })
  await start($)
  await skill($, 'cr')
  expect(await colors($)).toEqual(row({}))
})

test('no ticket on the branch: nothing is stored and nothing breaks', async ($, on) => {
  engine(on, { branch: 'main' })
  await start($)
  await typed($, 'cr')
  expect([...shared.keys()].every(k => k !== 'ticket:null')).toBe(true)
})

test('the record is stored under ticket:<KEY> with a plain shape', async ($, on) => {
  engine(on, { branch: 'claude/facs-109-abc' })
  await start($)
  await typed($, 'bb-pair')
  await typed($, 'cr')
  expect(shared.get('ticket:FACS-109')?.value).toEqual({ ran: { 'bb-pair': true, cr: true }, current: 'cr' })
})

// Session A and session BLUE on the same ticket: A writes in one test, BLUE starts in the next.
test('session A moves steps on ticket FACS-110', async ($, on) => {
  engine(on, { branch: 'FACS-110' })
  await start($)
  await typed($, 'bb-pair')
  await skill($, 'ticket-to-tasks')
  expect(await colors($)).toEqual(row({ 'bb-pair': GREEN, 'ticket-to-tasks': BLUE }))
})

test('a new session on the same ticket shows the same progress, also from another worktree branch name', async ($, on) => {
  engine(on, { branch: 'claude/facs-110-other-worktree' })
  await start($)
  expect(await colors($)).toEqual(row({ 'bb-pair': GREEN, 'ticket-to-tasks': BLUE }))
})

test('a different ticket starts clean', async ($, on) => {
  engine(on, { branch: 'FACS-111' })
  await start($)
  expect(await colors($)).toEqual(row({}))
})

test('two writers at once: a write that lost the race is retried and merged, not lost', async ($, on) => {
  engine(on, { branch: 'FACS-112' })
  await start($)
  await typed($, 'bb-pair')
  // Another session writes /ticket-to-tasks just before this session's write lands.
  storeHooks.raceOnce = () => {
    shared.set('ticket:FACS-112', { value: { ran: { 'bb-pair': true, 'ticket-to-tasks': true }, current: 'ticket-to-tasks' }, version: 50 })
  }
  await typed($, 'cr')
  expect(shared.get('ticket:FACS-112')?.value).toEqual({
    ran: { 'bb-pair': true, 'ticket-to-tasks': true, cr: true },
    current: 'cr',
  })
  expect(await colors($)).toEqual(row({ 'bb-pair': GREEN, 'ticket-to-tasks': GREEN, cr: BLUE }))
})

test('progress written by another session shows up in this pane on the next poll', async ($, on) => {
  const { clock } = engine(on, { branch: 'FACS-113' })
  await start($)
  shared.set('ticket:FACS-113', { value: { ran: { 'bb-pair': true }, current: 'bb-pair' }, version: 1 })
  await clock.advance(6000)
  expect(await colors($)).toEqual(row({ 'bb-pair': BLUE }))
})

test('a stored record with a bad shape reads as empty', async ($, on) => {
  engine(on, { branch: 'FACS-114' })
  shared.set('ticket:FACS-114', { value: 'garbage', version: 1 })
  await start($)
  expect(await colors($)).toEqual(row({}))
  await typed($, 'cr')
  expect(shared.get('ticket:FACS-114')?.value).toEqual({ ran: { cr: true }, current: 'cr' })
})
