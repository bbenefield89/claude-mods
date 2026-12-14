// Shared fixtures for the ticket-checklist tests. Not a test file itself.
import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'
import { STEP_NAMES } from '../hooks/steps'

export const BAND = {
  plugin: 'ticket-checklist',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const
// A band of this many columns, other props as BAND's.
export const bandOf = (bodyColumns: number) => ({ ...BAND, props: { ...BAND.props, bodyColumns } })
export const LABELS = ['pair', 'tasks', 'impl', 'cr', 'pr', 'cab']

export const FSI = 'https://dev.azure.com/corro/Fsi/_git/Fsi.Implementation.UI'
export const NAMES = STEP_NAMES
export const GRAY = 'inactive'
export const BLUE = 'suggestion'
export const GREEN = 'success'
export const NO_TICKET = 'No ticket on this branch'
export const row = (spec: Partial<Record<string, string>>) => NAMES.map(n => spec[n] ?? GRAY)

// The store file that every session of the user shares, kept per test file.
export const shared = new Map<string, { value: unknown; version: number }>()
export const storeHooks: {
  // Runs inside the next store.set, before it is applied (another session writes).
  raceOnce: (() => void) | null
  // Runs after a store.set is applied, before it answers.
  afterSet: ((key: string) => Promise<void>) | null
} = { raceOnce: null, afterSet: null }

export type Setup = {
  branch: string | null
  remote?: string | null
  // 'git': vcs.detect throws and git answers through process.run
  detect?: 'vcs' | 'git'
  registerFails?: boolean
  toolResult?: object
}

export function engine(on: On, setup: Setup) {
  const state = {
    ...setup,
    remote: setup.remote === undefined ? FSI : setup.remote,
    clock: mock.clock(on),
    gitCalls: [] as string[][],
    timeouts: [] as (number | undefined)[],
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/Fsi' }))
  on('command.register', () => {
    if (state.registerFails) throw new Error('name clash')
    return { value: { command: 'checklist' } }
  })
  on('vcs.detect', (_, e) => {
    if (state.detect === 'git') throw new Error('no vcs here')
    return {
      vcs: 'git',
      root: e.path,
      mainRoot: e.path,
      revision: null,
      branch: state.branch,
      defaultBranch: 'main',
      remote: state.remote,
    }
  })
  on('process.run', (_, e) => {
    state.gitCalls.push([...e.argv])
    state.timeouts.push((e.init as { timeoutMs?: number } | undefined)?.timeoutMs)
    const [, a, b] = e.argv
    const stdout =
      a === 'rev-parse' ? `${state.branch ?? 'HEAD'}\n` : a === 'remote' && b === 'get-url' ? `${state.remote ?? ''}\n` : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => (setup.toolResult ?? { result: {} }) as never)
  on('store.get', (_, e) => {
    const held = shared.get(e.key) ?? { value: undefined, version: 0 }
    return (e.isVersioned ? { value: held.value, version: held.version } : { value: held.value }) as never
  })
  on('store.set', async (_, e) => {
    if (storeHooks.raceOnce) {
      const race = storeHooks.raceOnce
      storeHooks.raceOnce = null
      race()
    }
    const held = shared.get(e.key) ?? { value: undefined, version: 0 }
    if (e.ifVersion !== undefined && e.ifVersion !== held.version) {
      return { value: { isSet: false, version: held.version } } as never
    }
    shared.set(e.key, { value: e.value, version: held.version + 1 })
    if (storeHooks.afterSet) await storeHooks.afterSet(e.key)
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: held.version + 1 } } as never
  })
  return state
}

export const start = ($: any) => $.session.start({ cwd: '/work/Fsi', surface: 'desktop', isInteractive: true })

// A slash command typed in the composer.
export const typed = ($: any, name: string, args = '') =>
  $.prompt.submit({ text: `/${name}${args ? ' ' + args : ''}`, wait: false, origin: { kind: 'composer' }, command: { name, args } })

export const skill = ($: any, name: string, extra: object = {}) => $.tool.call({ tool: 'Skill', skill: name, ...extra })

// Colors of the six step dots, in order, from a mounted band.
export async function colorsOf(ui: any): Promise<(string | undefined)[]> {
  const texts = await ui.findAll({ type: 'Text' })
  return texts.filter((t: { text: string }) => t.text.startsWith('●')).map((t: { props: { color?: string } }) => t.props.color)
}

// The band's non-blank texts, and the colors of the dots, mounted fresh.
export async function drawn($: any, surface: 'terminal' | 'desktop' = 'desktop', band: object = BAND) {
  const ui = await $.ui.mount({ ...band, surface })
  const found = (await ui.findAll({ type: 'Text' })).filter((t: { text: string }) => t.text.trim() !== '')
  await ui.unmount()
  return {
    texts: found.map((t: { text: string }) => t.text),
    colors: found.filter((t: { text: string }) => t.text.startsWith('●')).map((t: { props: { color?: string } }) => t.props.color),
  }
}

export async function colors($: any, surface: 'terminal' | 'desktop' = 'desktop') {
  return (await drawn($, surface)).colors
}

export const checklist = ($: any) => $.command.run({ command: 'checklist', args: '', origin: { kind: 'composer' } } as never)
