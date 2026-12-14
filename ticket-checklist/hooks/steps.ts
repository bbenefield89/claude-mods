// Pure step-tracking logic: no engine calls except through the small store
// interface, so the click handler (task 3) can reuse every function here.

export const STEP_NAMES = ['bb-pair', 'ticket-to-tasks', 'implement-spec', 'cr', 'azure-pr', 'cab'] as const
export type StepName = (typeof STEP_NAMES)[number]

// What is kept per ticket: which steps ran, and the one that is blue now.
export type StepRecord = { ran: Partial<Record<string, boolean>>; current: string | null }
export type StepStatus = 'current' | 'done' | 'todo'

export const emptyRecord = (): StepRecord => ({ ran: {}, current: null })

export function asStepName(name: unknown): StepName | null {
  return typeof name === 'string' && (STEP_NAMES as readonly string[]).includes(name) ? (name as StepName) : null
}

// Anything stored that is not a record of this shape reads as empty.
export function parseRecord(value: unknown): StepRecord {
  if (typeof value !== 'object' || value === null) return emptyRecord()
  const raw = value as { ran?: unknown; current?: unknown }
  const ran: Record<string, true> = {}
  if (typeof raw.ran === 'object' && raw.ran !== null) {
    for (const name of STEP_NAMES) if ((raw.ran as Record<string, unknown>)[name] === true) ran[name] = true
  }
  return { ran, current: asStepName(raw.current) }
}

// A step starts: it turns blue, and it counts as run.
export function applyStart(record: StepRecord, name: StepName): StepRecord {
  return { ran: { ...record.ran, [name]: true }, current: name }
}

// A click corrects a step: gray -> green, green -> gray, blue -> green. A click
// never makes a step blue, and it leaves the blue step alone unless it is the
// one clicked (then no step is blue).
export function applyClick(record: StepRecord, name: StepName): StepRecord {
  if (stepStatus(record, name) === 'done') {
    const ran = { ...record.ran }
    delete ran[name]
    return { ran, current: record.current }
  }
  return { ran: { ...record.ran, [name]: true }, current: record.current === name ? null : record.current }
}

export function stepStatus(record: StepRecord, name: StepName): StepStatus {
  if (record.current === name) return 'current'
  return record.ran[name] ? 'done' : 'todo'
}

export const sameRecord = (a: StepRecord, b: StepRecord): boolean => JSON.stringify(a) === JSON.stringify(b)

export function stepFromSkill(skill: unknown): StepName | null {
  return asStepName(skill)
}

// The step a submitted prompt starts. Prefer the engine's e.command; without
// it, a leading /name in the text. Text that is not a typed command (for
// example "please run /cr") is not a step.
export function stepFromSubmit(e: { text?: string; command?: { name: string; args?: string } | null }): StepName | null {
  if (e.command) return asStepName(e.command.name)
  const found = e.text?.match(/^\s*\/([A-Za-z0-9_:-]+)(?:\s|$)/)
  return found ? asStepName(found[1]) : null
}

export const storeKey = (ticket: string): string => `ticket:${ticket}`

type VersionedStore = {
  get(key: string, options: { isVersioned: true }): Promise<{ value: unknown; version: number }>
  set(key: string, value: unknown, options: { ifVersion: number }): Promise<{ isSet: boolean; version: number }>
}

const WRITE_TRIES = 8

// Read, change and write with ifVersion. A conflict does not throw; it
// resolves isSet:false, so read again and redo the change on what is there.
export async function storeUpdate<T>(store: VersionedStore, key: string, change: (current: T | undefined) => T): Promise<T> {
  for (let i = 0; i < WRITE_TRIES; i++) {
    const held = await store.get(key, { isVersioned: true })
    const next = change(held.value as T | undefined)
    if ((await store.set(key, next, { ifVersion: held.version })).isSet) return next
  }
  throw new Error(`store ${key}: too many concurrent writes`)
}

// Start a step for a ticket in the shared store; resolves the stored record.
export function startStep(store: VersionedStore, ticket: string, name: StepName): Promise<StepRecord> {
  return storeUpdate<StepRecord>(store, storeKey(ticket), current => applyStart(parseRecord(current), name))
}

// Click a step for a ticket in the shared store; resolves the stored record.
export function clickStep(store: VersionedStore, ticket: string, name: StepName): Promise<StepRecord> {
  return storeUpdate<StepRecord>(store, storeKey(ticket), current => applyClick(parseRecord(current), name))
}
