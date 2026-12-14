import { expect, test } from 'claude-code/testing'
import { BAND, FSI, GRAY, LABELS, NO_TICKET, bandOf, checklist, colorsOf, drawn, engine, start } from './helpers'

const OTHER = 'https://x/_git/Other'

test('listed repo on a ticket branch: the row shows by itself with the key and six gray steps', async ($, on) => {
  engine(on, { branch: 'claude/facs-1290-b58974', remote: FSI })
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const { texts, colors } = await drawn($, surface)
    expect(texts[0]).toBe('FACS-1290')
    expect(texts.slice(1)).toEqual(LABELS.map(l => `● ${l}`))
    expect(colors).toEqual(Array(6).fill(GRAY))
  }
})

test('a second clone is matched by remote, not folder name', async ($, on) => {
  engine(on, { branch: 'FACS-614', remote: 'git@ssh.dev.azure.com:v3/corro/Fsi/Fsi.Implementation.UI' })
  await start($)
  expect((await drawn($)).texts[0]).toBe('FACS-614')
})

test('each listed repo shows the row', async ($, on) => {
  const state = engine(on, { branch: 'FACS-1', remote: null })
  await start($)
  expect((await drawn($)).texts).toEqual([])
  for (const name of ['Fsi', 'Fsi.Config.Api', 'Fsi.Implementation.UI', 'JwksManager', 'Ccs.Sdk', 'Fsi.FhirDataAnonymizer']) {
    state.remote = `https://dev.azure.com/corro/p/_git/${name}`
    await start($)
    expect((await drawn($)).texts[0]).toBe('FACS-1')
  }
})

test('listed repo on a branch without a ticket key: no row', async ($, on) => {
  engine(on, { branch: 'main', remote: FSI })
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) expect((await drawn($, surface)).texts).toEqual([])
})

test('repo not in the list: no row, even with a ticket branch', async ($, on) => {
  engine(on, { branch: 'FACS-1290', remote: OTHER })
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    expect(await ui.find({ type: 'Text' })).toBeUndefined()
    await ui.unmount()
  }
})

test('a survey holds the band: the row yields', async ($, on) => {
  engine(on, { branch: 'FACS-1290', remote: FSI })
  await start($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('/checklist shows the row in an unlisted repo; the reply fits the band', async ($, on) => {
  engine(on, { branch: 'feature/facs-77-x', remote: OTHER })
  await start($)
  expect((await drawn($)).texts).toEqual([])
  const ran = await checklist($)
  expect(ran.text).not.toContain(NO_TICKET)
  expect(ran.text).not.toMatch(/pane/i)
  expect((await drawn($)).texts[0]).toBe('FACS-77')
})

test('/checklist with no ticket on the branch shows the notice, in any repo', async ($, on) => {
  engine(on, { branch: 'main', remote: OTHER })
  await start($)
  const ran = await checklist($)
  expect(ran.text).toContain(NO_TICKET)
  for (const surface of ['terminal', 'desktop'] as const) expect((await drawn($, surface)).texts).toEqual([NO_TICKET])
})

test('without $.vcs the branch and remote come from git through process.run with a timeout', async ($, on) => {
  const { gitCalls, timeouts } = engine(on, { branch: 'heads/FACS-1148', remote: FSI, detect: 'git' })
  await start($)
  expect(gitCalls.every(call => call[0] === 'git')).toBe(true)
  expect(gitCalls.length).toBeGreaterThan(0)
  expect(timeouts.every(ms => typeof ms === 'number' && ms > 0)).toBe(true)
  expect((await drawn($)).texts[0]).toBe('FACS-1148')
})

test('the row shows even when command registration fails', async ($, on) => {
  engine(on, { branch: 'FACS-1290', remote: FSI, registerFails: true })
  await start($)
  expect((await drawn($)).texts[0]).toBe('FACS-1290')
})

test('the row follows the session to a different branch, re-read on a timer', async ($, on) => {
  const state = engine(on, { branch: 'FACS-1', remote: FSI })
  const { clock } = state
  await start($)
  expect((await drawn($)).texts[0]).toBe('FACS-1')
  state.branch = 'feature/FACS-2-next'
  await clock.advance(6000)
  expect((await drawn($)).texts[0]).toBe('FACS-2')
  state.branch = 'main'
  await clock.advance(6000)
  expect((await drawn($)).texts).toEqual([])
})

// 'FACS-1290' (9) + six steps of two spaces, '● ' and the label (20 letters): 9 + 12 + 12 + 20 = 53.
test('narrow band: key and six dots only, still pressable; wide enough keeps the labels', async ($, on) => {
  engine(on, { branch: 'FACS-1290', remote: FSI })
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const wide = await drawn($, surface, bandOf(53))
    expect(wide.texts.slice(1)).toEqual(LABELS.map(l => `● ${l}`))
    const narrow = await drawn($, surface, bandOf(52))
    expect(narrow.texts).toEqual(['FACS-1290', ...Array(6).fill('●')])
    const ui = await $.ui.mount({ ...bandOf(20), surface })
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(6)
    const step = surface === 'terminal' ? 'cr' : 'cab'
    await ui.press({ key: `step-${step}` })
    expect((await colorsOf(ui))[surface === 'terminal' ? 3 : 5]).toBe('success')
    await ui.unmount()
  }
})
