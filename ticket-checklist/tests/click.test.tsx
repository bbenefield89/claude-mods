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
const G = 'inactive'
const B = 'suggestion'
const OK = 'success'
const row = (spec: Partial<Record<string, string>>) => NAMES.map(n => spec[n] ?? G)

// The one store file all sessions share.
const shared = new Map<string, { value: unknown; version: number }>()
let raceOnce: (() => void) | null = null

function engine(on: On, branch: string) {
  mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/Fsi' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'checklist' } }))
  on('vcs.detect', (_, e) => ({ vcs: 'git', root: e.path, mainRoot: e.path, revision: null, branch, defaultBranch: 'main', remote: FSI }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }) as never)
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
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: held.version + 1 } } as never
  })
}

const start = ($: any) => $.session.start({ cwd: '/work/Fsi', surface: 'desktop', isInteractive: true })
const typed = ($: any, name: string) =>
  $.prompt.submit({ text: `/${name}`, wait: false, origin: { kind: 'composer' }, command: { name, args: '' } })

async function colorsOf(ui: any) {
  const texts = await ui.findAll({ type: 'Text' })
  return texts.slice(1).map((t: { props: { color?: string } }) => t.props.color)
}
async function colors($: any) {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const out = await colorsOf(ui)
  await ui.unmount()
  return out
}

test('every step is a Button with its own stable key', async ($, on) => {
  engine(on, 'FACS-301')
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map((b: { key?: string }) => b.key)).toEqual(NAMES.map(n => `step-${n}`))
  await ui.unmount()
})

test('click gray: the step turns green', async ($, on) => {
  engine(on, 'FACS-302')
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'step-cab' })
  expect(await colorsOf(ui)).toEqual(row({ cab: OK }))
  expect(shared.get('ticket:FACS-302')?.value).toEqual({ ran: { cab: true }, current: null })
  await ui.unmount()
})

test('click green: the step turns gray', async ($, on) => {
  engine(on, 'FACS-303')
  await start($)
  await typed($, 'bb-pair')
  await typed($, 'cr')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await colorsOf(ui)).toEqual(row({ 'bb-pair': OK, cr: B }))
  await ui.press({ key: 'step-bb-pair' })
  expect(await colorsOf(ui)).toEqual(row({ cr: B }))
  expect(shared.get('ticket:FACS-303')?.value).toEqual({ ran: { cr: true }, current: 'cr' })
  await ui.unmount()
})

test('click blue: the step turns green and no step is blue', async ($, on) => {
  engine(on, 'FACS-304')
  await start($)
  await typed($, 'bb-pair')
  await typed($, 'cr')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'step-cr' })
  expect(await colorsOf(ui)).toEqual(row({ 'bb-pair': OK, cr: OK }))
  expect(shared.get('ticket:FACS-304')?.value).toEqual({ ran: { 'bb-pair': true, cr: true }, current: null })
  await ui.unmount()
})

test('no click ever makes a step blue', async ($, on) => {
  engine(on, 'FACS-305')
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let round = 0; round < 3; round++) {
    for (const name of NAMES) {
      await ui.press({ key: `step-${name}` })
      expect(await colorsOf(ui)).not.toContain(B)
    }
  }
  await ui.unmount()
})

test('click gray while another step is blue: only the clicked step changes', async ($, on) => {
  engine(on, 'FACS-306')
  await start($)
  await typed($, 'cr')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'step-cab' })
  expect(await colorsOf(ui)).toEqual(row({ cr: B, cab: OK }))
  await ui.unmount()
})

test('session A clicks on ticket FACS-307', async ($, on) => {
  engine(on, 'FACS-307')
  await start($)
  await typed($, 'bb-pair')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'step-bb-pair' })
  await ui.press({ key: 'step-cab' })
  await ui.unmount()
})

test('a new session on the same ticket shows the clicked state', async ($, on) => {
  engine(on, 'claude/facs-307-other')
  await start($)
  expect(await colors($)).toEqual(row({ 'bb-pair': OK, cab: OK }))
})

test('two fast clicks both take effect', async ($, on) => {
  engine(on, 'FACS-308')
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await Promise.all([ui.press({ key: 'step-cab' }), ui.press({ key: 'step-cr' })])
  expect(await colorsOf(ui)).toEqual(row({ cr: OK, cab: OK }))
  expect(shared.get('ticket:FACS-308')?.value).toEqual({ ran: { cr: true, cab: true }, current: null })
  await ui.unmount()
})

test('a click that loses the write race to another session is retried, not lost', async ($, on) => {
  engine(on, 'FACS-309')
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  raceOnce = () => {
    shared.set('ticket:FACS-309', { value: { ran: { 'bb-pair': true }, current: 'bb-pair' }, version: 40 })
  }
  await ui.press({ key: 'step-cab' })
  expect(shared.get('ticket:FACS-309')?.value).toEqual({ ran: { 'bb-pair': true, cab: true }, current: 'bb-pair' })
  expect(await colorsOf(ui)).toEqual(row({ 'bb-pair': B, cab: OK }))
  await ui.unmount()
})

test('with no ticket on the branch there are no step buttons', async ($, on) => {
  engine(on, 'main')
  await start($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
  await ui.unmount()
})
