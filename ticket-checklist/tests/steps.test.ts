import { expect, test } from 'claude-code/testing'
import { applyStart, asStepName, emptyRecord, stepFromSubmit, stepStatus, storeUpdate } from '../hooks/steps'
import type { StepRecord } from '../types/index'

test('applyStart marks the step ran and current, keeping earlier runs', async () => {
  const one = applyStart(emptyRecord(), 'bb-pair')
  expect(one).toEqual({ ran: { 'bb-pair': true }, current: 'bb-pair' })
  const two = applyStart(one, 'cr')
  expect(two).toEqual({ ran: { 'bb-pair': true, cr: true }, current: 'cr' })
  expect(one.current).toBe('bb-pair')
})

test('stepStatus: one blue, ran green, never ran gray', async () => {
  const rec: StepRecord = { ran: { 'azure-pr': true, cr: true }, current: 'cr' }
  expect(stepStatus(rec, 'cr')).toBe('current')
  expect(stepStatus(rec, 'azure-pr')).toBe('done')
  expect(stepStatus(rec, 'cab')).toBe('todo')
})

test('asStepName and stepFromSubmit only know the six steps', async () => {
  expect(asStepName('cr')).toBe('cr')
  expect(asStepName('tdd')).toBeNull()
  expect(stepFromSubmit({ text: '/cab', command: { name: 'cab', args: '' } })).toBe('cab')
  expect(stepFromSubmit({ text: '/implement-spec x', origin: { kind: 'composer' } })).toBe('implement-spec')
  expect(stepFromSubmit({ text: 'hello /cr' })).toBeNull()
  expect(stepFromSubmit({ text: '/crx', origin: { kind: 'composer' } })).toBeNull()
  expect(stepFromSubmit({ text: '/cr', origin: { kind: 'peer' } })).toBeNull()
  expect(stepFromSubmit({ text: '/cr' })).toBeNull()
})

test('storeUpdate retries on a miss and gives up after too many', async () => {
  let version = 1
  let value: unknown = { n: 0 }
  let misses = 2
  const store = {
    get: async () => ({ value, version }),
    set: async (_k: string, v: unknown, o: { ifVersion: number }) => {
      if (misses > 0) {
        misses--
        value = { n: 10 }
        version++
        return { isSet: false, version }
      }
      value = v
      version++
      return { isSet: o.ifVersion === version - 1, version }
    },
  }
  const out = await storeUpdate(store, 'k', (v: any) => ({ n: v.n + 1 }))
  expect(out).toEqual({ n: 11 })
  const never = { get: async () => ({ value: 1, version: 1 }), set: async () => ({ isSet: false, version: 2 }) }
  await expect(storeUpdate(never, 'k', v => v)).rejects.toThrow()
})
