import { expect, test } from 'claude-code/testing'
import { BLUE, GREEN, NAMES, BAND, colors, colorsOf, engine, row, shared, start, storeHooks, typed } from './helpers'

test('every step is a Button with its own stable key', async ($, on) => {
  engine(on, { branch: 'FACS-301' })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map((b: { key?: string }) => b.key)).toEqual(NAMES.map(n => `step-${n}`))
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`click gray: the step turns green (${surface})`, async ($, on) => {
    engine(on, { branch: 'FACS-302' })
    await start($)
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'step-cab' })
    expect(await colorsOf(ui)).toEqual(row({ cab: GREEN }))
    expect(shared.get('ticket:FACS-302')?.value).toEqual({ ran: { cab: true }, current: null })
    await ui.unmount()
    shared.delete('ticket:FACS-302')
  })

  test(`click green: the step turns gray (${surface})`, async ($, on) => {
    engine(on, { branch: 'FACS-303' })
    await start($)
    await typed($, 'bb-pair')
    await typed($, 'cr')
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await colorsOf(ui)).toEqual(row({ 'bb-pair': GREEN, cr: BLUE }))
    await ui.press({ key: 'step-bb-pair' })
    expect(await colorsOf(ui)).toEqual(row({ cr: BLUE }))
    expect(shared.get('ticket:FACS-303')?.value).toEqual({ ran: { cr: true }, current: 'cr' })
    await ui.unmount()
    shared.delete('ticket:FACS-303')
  })

  test(`click blue: the step turns green and no step is blue (${surface})`, async ($, on) => {
    engine(on, { branch: 'FACS-304' })
    await start($)
    await typed($, 'bb-pair')
    await typed($, 'cr')
    const ui = await $.ui.mount({ ...BAND, surface })
    await ui.press({ key: 'step-cr' })
    expect(await colorsOf(ui)).toEqual(row({ 'bb-pair': GREEN, cr: GREEN }))
    expect(shared.get('ticket:FACS-304')?.value).toEqual({ ran: { 'bb-pair': true, cr: true }, current: null })
    await ui.unmount()
    shared.delete('ticket:FACS-304')
  })
}

test('no click ever makes a step blue', async ($, on) => {
  engine(on, { branch: 'FACS-305' })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  for (let round = 0; round < 3; round++) {
    for (const name of NAMES) {
      await ui.press({ key: `step-${name}` })
      expect(await colorsOf(ui)).not.toContain(BLUE)
    }
  }
  await ui.unmount()
})

test('click gray while another step is blue: only the clicked step changes', async ($, on) => {
  engine(on, { branch: 'FACS-306' })
  await start($)
  await typed($, 'cr')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'step-cab' })
  expect(await colorsOf(ui)).toEqual(row({ cr: BLUE, cab: GREEN }))
  await ui.unmount()
})

test('session A clicks on ticket FACS-307', async ($, on) => {
  engine(on, { branch: 'FACS-307' })
  await start($)
  await typed($, 'bb-pair')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'step-bb-pair' })
  await ui.press({ key: 'step-cab' })
  await ui.unmount()
})

test('a new session on the same ticket shows the clicked state', async ($, on) => {
  engine(on, { branch: 'claude/facs-307-other' })
  await start($)
  expect(await colors($)).toEqual(row({ 'bb-pair': GREEN, cab: GREEN }))
})

test('two fast clicks both take effect', async ($, on) => {
  engine(on, { branch: 'FACS-308' })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await Promise.all([ui.press({ key: 'step-cab' }), ui.press({ key: 'step-cr' })])
  expect(await colorsOf(ui)).toEqual(row({ cr: GREEN, cab: GREEN }))
  expect(shared.get('ticket:FACS-308')?.value).toEqual({ ran: { cr: true, cab: true }, current: null })
  await ui.unmount()
})

test('two overlapping writes leave the band showing the latest stored record', async ($, on) => {
  engine(on, { branch: 'FACS-310' })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // The first write is stored at once, but its answer comes back only after the second write has finished.
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  let held = false
  storeHooks.afterSet = async () => {
    if (held) return
    held = true
    await gate
  }
  const first = ui.press({ key: 'step-cab' })
  await ui.press({ key: 'step-cr' })
  release()
  await first
  storeHooks.afterSet = null
  expect(shared.get('ticket:FACS-310')?.value).toEqual({ ran: { cab: true, cr: true }, current: null })
  expect(await colorsOf(ui)).toEqual(row({ cr: GREEN, cab: GREEN }))
  await ui.unmount()
})

test('a click that loses the write race to another session is retried, not lost', async ($, on) => {
  engine(on, { branch: 'FACS-309' })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  storeHooks.raceOnce = () => {
    shared.set('ticket:FACS-309', { value: { ran: { 'bb-pair': true }, current: 'bb-pair' }, version: 40 })
  }
  await ui.press({ key: 'step-cab' })
  expect(shared.get('ticket:FACS-309')?.value).toEqual({ ran: { 'bb-pair': true, cab: true }, current: 'bb-pair' })
  expect(await colorsOf(ui)).toEqual(row({ 'bb-pair': BLUE, cab: GREEN }))
  await ui.unmount()
})

test('with no ticket on the branch there are no step buttons', async ($, on) => {
  engine(on, { branch: 'main' })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
  await ui.unmount()
})
