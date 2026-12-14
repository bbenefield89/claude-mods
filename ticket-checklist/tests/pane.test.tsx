import { expect, test } from 'claude-code/testing'
import { FSI, GRAY, NO_TICKET, drawn, engine, start } from './helpers'
import { STEP_NAMES } from '../hooks/steps'

test('listed repo on a ticket branch: pane opens at session start with the key and six gray steps', async ($, on) => {
  const { opened } = engine(on, { branch: 'claude/facs-1290-b58974', remote: FSI })
  await start($)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ id: 'ticket-checklist' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const { texts, colors } = await drawn($, surface)
    expect(texts[0]).toBe('FACS-1290')
    expect(texts.slice(1)).toHaveLength(6)
    STEP_NAMES.forEach((name, i) => expect(texts[i + 1]).toBe(`● /${name}`))
    expect(colors.slice(1)).toEqual(Array(6).fill(GRAY))
  }
})

test('a second clone is matched by remote, not folder name', async ($, on) => {
  const { opened } = engine(on, { branch: 'FACS-614', remote: 'git@ssh.dev.azure.com:v3/corro/Fsi/Fsi.Implementation.UI' })
  await start($)
  expect(opened).toHaveLength(1)
})

test('each listed repo opens the pane', async ($, on) => {
  const state = engine(on, { branch: 'FACS-1', remote: null })
  const { opened } = state
  await start($)
  expect(opened).toHaveLength(0)
  for (const name of ['Fsi', 'Fsi.Config.Api', 'Fsi.Implementation.UI', 'JwksManager', 'Ccs.Sdk', 'Fsi.FhirDataAnonymizer']) {
    state.remote = `https://dev.azure.com/corro/p/_git/${name}`
    await start($)
  }
  expect(opened).toHaveLength(6)
})

test('listed repo on a branch without a ticket key: no pane by itself', async ($, on) => {
  const { opened } = engine(on, { branch: 'main', remote: FSI })
  await start($)
  expect(opened).toHaveLength(0)
})

test('repo not in the list: no pane by itself, even with a ticket branch and a listed folder name', async ($, on) => {
  const { opened } = engine(on, { branch: 'FACS-1290', remote: 'https://dev.azure.com/corro/p/_git/Other.Repo' })
  await start($)
  expect(opened).toHaveLength(0)
})

test('/checklist opens the pane in any session; no ticket shows the notice', async ($, on) => {
  const { opened } = engine(on, { branch: 'main', remote: 'https://x/_git/Other' })
  await start($)
  const ran = await $.command.run({ command: 'checklist', args: '', origin: { kind: 'composer' } } as never)
  expect(opened).toHaveLength(1)
  expect(ran.text).toContain(NO_TICKET)
  expect((await drawn($)).texts).toEqual([NO_TICKET])
})

test('/checklist on a ticket branch in an unlisted repo shows the steps', async ($, on) => {
  const { opened } = engine(on, { branch: 'feature/facs-77-x', remote: 'https://x/_git/Other' })
  await start($)
  const ran = await $.command.run({ command: 'checklist', args: '', origin: { kind: 'composer' } } as never)
  expect(opened).toHaveLength(1)
  expect(ran.text).not.toContain(NO_TICKET)
  expect((await drawn($)).texts[0]).toBe('FACS-77')
})

test('without $.vcs the branch and remote come from git through process.run with a timeout', async ($, on) => {
  const { opened, gitCalls, timeouts } = engine(on, { branch: 'heads/FACS-1148', remote: FSI, detect: 'git' })
  await start($)
  expect(opened).toHaveLength(1)
  expect(gitCalls.every(call => call[0] === 'git')).toBe(true)
  expect(gitCalls.length).toBeGreaterThan(0)
  expect(timeouts.every(ms => typeof ms === 'number' && ms > 0)).toBe(true)
  expect((await drawn($)).texts[0]).toBe('FACS-1148')
})

test('the pane opens even when command registration fails', async ($, on) => {
  const { opened } = engine(on, { branch: 'FACS-1290', remote: FSI, registerFails: true })
  await start($)
  expect(opened).toHaveLength(1)
})

test('the pane follows the session to a different branch, re-read on a timer', async ($, on) => {
  const state = engine(on, { branch: 'FACS-1', remote: FSI })
  const { clock } = state
  await start($)
  expect((await drawn($)).texts[0]).toBe('FACS-1')
  state.branch = 'feature/FACS-2-next'
  await clock.advance(6000)
  expect((await drawn($)).texts[0]).toBe('FACS-2')
  state.branch = 'main'
  await clock.advance(6000)
  expect((await drawn($)).texts).toEqual([NO_TICKET])
})

test('session.start opens the pane before it reads the store', async ($, on) => {
  const { log } = engine(on, { branch: 'FACS-1290', remote: FSI })
  await start($)
  expect(log.indexOf('store.get')).toBeGreaterThanOrEqual(0)
  expect(log.indexOf('ui.open')).toBeGreaterThanOrEqual(0)
  expect(log.indexOf('ui.open')).toBeLessThan(log.indexOf('store.get'))
})

test('/checklist reports why the pane was not placed instead of saying it opened', async ($, on) => {
  engine(on, { branch: 'FACS-77', remote: FSI, unplacedReason: 'the window is too narrow' })
  await start($)
  const ran = await $.command.run({ command: 'checklist', args: '', origin: { kind: 'composer' } } as never)
  expect(ran.text).not.toContain('Checklist opened.')
  expect(ran.text).toContain('the window is too narrow')
})
