import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'ticket-checklist',
  component: 'Pane',
  requestId: 'ticket-checklist',
  props: {
    title: 'Checklist',
    isFocused: false,
    bodyColumns: 31,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const STEPS = ['/bb-pair', '/ticket-to-tasks', '/implement-spec', '/cr', '/azure-pr', '/cab']
const NO_TICKET = 'No ticket on this branch'

type Setup = {
  branch: string | null
  remote: string | null
  // 'git': vcs.detect throws and git answers through process.run
  detect?: 'vcs' | 'git'
  registerFails?: boolean
}

const timeouts: (number | undefined)[] = []

function engine(on: On, setup: Setup, opened: unknown[] = [], gitCalls: string[][] = []) {
  const state = { ...setup }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/Fsi.Implementation.UI-FACS-614' }))
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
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
    gitCalls.push([...e.argv])
    timeouts.push((e.init as { timeoutMs?: number } | undefined)?.timeoutMs)
    const [, a, b] = e.argv
    const stdout =
      a === 'rev-parse' ? `${state.branch ?? 'HEAD'}\n` : a === 'remote' && b === 'get-url' ? `${state.remote ?? ''}\n` : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return state
}

const start = ($: { session: { start: (a: never) => Promise<unknown> } }) =>
  $.session.start({ cwd: '/work/Fsi.Implementation.UI-FACS-614', surface: 'desktop', isInteractive: true } as never)

async function drawn($: any, surface: 'terminal' | 'desktop' = 'desktop') {
  const ui = await $.ui.mount({ ...PANE, surface })
  const texts = (await ui.findAll({ type: 'Text' })).map((t: { text: string }) => t.text)
  const colors = (await ui.findAll({ type: 'Text' })).map((t: { props: { color?: string } }) => t.props.color)
  await ui.unmount()
  return { texts, colors }
}

const FSI = 'https://dev.azure.com/corro/Fsi/_git/Fsi.Implementation.UI'

test('listed repo on a ticket branch: pane opens at session start with the key and six gray steps', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'claude/facs-1290-b58974', remote: FSI }, opened)
  await start($)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ id: 'ticket-checklist' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const { texts, colors } = await drawn($, surface)
    expect(texts[0]).toBe('FACS-1290')
    expect(texts.slice(1)).toHaveLength(6)
    STEPS.forEach((name, i) => expect(texts[i + 1]).toBe(`● ${name}`))
    expect(colors.slice(1)).toEqual(Array(6).fill('inactive'))
  }
})

test('a second clone is matched by remote, not folder name', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'FACS-614', remote: 'git@ssh.dev.azure.com:v3/corro/Fsi/Fsi.Implementation.UI' }, opened)
  await start($)
  expect(opened).toHaveLength(1)
})

test('each listed repo opens the pane', async ($, on) => {
  const opened: unknown[] = []
  const state = engine(on, { branch: 'FACS-1', remote: null }, opened)
  await start($)
  expect(opened).toHaveLength(0)
  for (const name of ['Fsi', 'Fsi.Config.Api', 'Fsi.Implementation.UI', 'JwksManager', 'Ccs.Sdk', 'Fsi.FhirDataAnonymizer']) {
    state.remote = `https://dev.azure.com/corro/p/_git/${name}`
    await start($)
  }
  expect(opened).toHaveLength(6)
})

test('listed repo on a branch without a ticket key: no pane by itself', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'main', remote: FSI }, opened)
  await start($)
  expect(opened).toHaveLength(0)
})

test('repo not in the list: no pane by itself, even with a ticket branch and a listed folder name', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'FACS-1290', remote: 'https://dev.azure.com/corro/p/_git/Other.Repo' }, opened)
  await start($)
  expect(opened).toHaveLength(0)
})

test('/checklist opens the pane in any session; no ticket shows the notice', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'main', remote: 'https://x/_git/Other' }, opened)
  await start($)
  const ran = await $.command.run({ command: 'checklist', args: '', origin: { kind: 'composer' } } as never)
  expect(opened).toHaveLength(1)
  expect(ran.text).toContain(NO_TICKET)
  expect((await drawn($)).texts).toEqual([NO_TICKET])
})

test('/checklist on a ticket branch in an unlisted repo shows the steps', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'feature/facs-77-x', remote: 'https://x/_git/Other' }, opened)
  await start($)
  const ran = await $.command.run({ command: 'checklist', args: '', origin: { kind: 'composer' } } as never)
  expect(opened).toHaveLength(1)
  expect(ran.text).not.toContain(NO_TICKET)
  expect((await drawn($)).texts[0]).toBe('FACS-77')
})

test('without $.vcs the branch and remote come from git through process.run with a timeout', async ($, on) => {
  const opened: unknown[] = []
  const gitCalls: string[][] = []
  engine(on, { branch: 'heads/FACS-1148', remote: FSI, detect: 'git' }, opened, gitCalls)
  await start($)
  expect(opened).toHaveLength(1)
  expect(gitCalls.every(call => call[0] === 'git')).toBe(true)
  expect(gitCalls.length).toBeGreaterThan(0)
  expect(timeouts.every(ms => typeof ms === 'number' && ms > 0)).toBe(true)
  expect((await drawn($)).texts[0]).toBe('FACS-1148')
})

test('the pane opens even when command registration fails', async ($, on) => {
  const opened: unknown[] = []
  engine(on, { branch: 'FACS-1290', remote: FSI, registerFails: true }, opened)
  await start($)
  expect(opened).toHaveLength(1)
})

test('the pane follows the session to a different branch, re-read on a timer', async ($, on) => {
  const clock = mock.clock(on)
  const state = engine(on, { branch: 'FACS-1', remote: FSI })
  await start($)
  expect((await drawn($)).texts[0]).toBe('FACS-1')
  state.branch = 'feature/FACS-2-next'
  await clock.advance(6000)
  expect((await drawn($)).texts[0]).toBe('FACS-2')
  state.branch = 'main'
  await clock.advance(6000)
  expect((await drawn($)).texts).toEqual([NO_TICKET])
})
