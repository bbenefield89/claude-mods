import type { EngineInterface, Register } from 'claude-code'
import { atom, read, update } from 'claude-code'
import { remoteName, ticketKey } from './ticket'
import {
  STEP_NAMES,
  clickStep,
  emptyRecord,
  parseRecord,
  sameRecord,
  startStep,
  asStepName,
  stepFromSubmit,
  stepStatus,
  storeKey,
} from './steps'
import type { StepName, StepRecord } from './steps'

// Repositories where the band row shows by itself. Matched against the last
// segment of the remote URL, never the folder name (a second clone lives in
// a folder such as Fsi.Implementation.UI-FACS-614).
const LISTED_REPOS = [
  'Fsi',
  'Fsi.Config.Api',
  'Fsi.Implementation.UI',
  'JwksManager',
  'Ccs.Sdk',
  'Fsi.FhirDataAnonymizer',
]

// Short button labels, in step order.
const SHORT_LABEL = {
  'bb-pair': 'pair',
  'ticket-to-tasks': 'tasks',
  'implement-spec': 'impl',
  cr: 'cr',
  'azure-pr': 'pr',
  cab: 'cab',
} as const satisfies Record<StepName, string>
const SEPARATOR = '  '

// Width of the full row for a ticket key: the key, then for each step two
// spaces, the dot, a space and the label. Without room for that, dots only.
const fullWidth = (key: string): number =>
  key.length + STEP_NAMES.reduce((sum, name) => sum + SEPARATOR.length + 2 + SHORT_LABEL[name].length, 0)
const NO_TICKET = 'No ticket on this branch'
const STATUS_COLOR = { current: 'suggestion', done: 'success', todo: 'inactive' } as const

// How often the branch is re-read, and how long a git call may take.
const BRANCH_POLL_MS = 5000
const GIT_TIMEOUT_MS = 5000

type Engine = EngineInterface

const branchAtom = atom({ plugin: 'ticket-checklist', key: 'branch' } as const, null as string | null)
// Whether the checkout's remote is a listed repository, and whether the person
// typed /checklist in this session (which shows the row in any repository).
const listedAtom = atom({ plugin: 'ticket-checklist', key: 'listed' } as const, false)
const shownAtom = atom({ plugin: 'ticket-checklist', key: 'shown' } as const, false)
// The band's copy of the ticket's stored record. The store is the truth.
const stepsAtom = atom({ plugin: 'ticket-checklist', key: 'steps' } as const, emptyRecord() as StepRecord, { shape: 'steps-1' })

type Checkout = { branch: string | null; remote: string | null }

async function git($: Engine, root: string, args: string[]): Promise<string | null> {
  try {
    const ran = await $.process.run(['git', ...args], { cwd: root, timeoutMs: GIT_TIMEOUT_MS })
    const out = ran.stdout.trim()
    return ran.exitCode === 0 && out ? out : null
  } catch {
    return null
  }
}

// The branch and remote of the session's checkout. $.vcs.detect is tried
// first; if it throws (the engine has no $.vcs, as CLI 2.1.282 does not), git
// through process.run gives the branch and remote instead.
async function readCheckout($: Engine): Promise<Checkout> {
  const root = await $.session.root()
  let branch: string | null = null
  let remote: string | null = null
  try {
    const copy = await $.vcs.detect({ path: root })
    branch = copy?.branch ?? null
    remote = copy?.remote ?? null
    if (!copy) return { branch, remote }
  } catch {
    branch = await git($, root, ['rev-parse', '--abbrev-ref', 'HEAD'])
  }
  remote ??= await git($, root, ['remote', 'get-url', 'origin'])
  return { branch, remote }
}

// Read the checkout and keep the branch atom current. Does not touch the store.
async function refreshBranch($: Engine): Promise<Checkout> {
  const checkout = await readCheckout($)
  if ((await read($, branchAtom)) !== checkout.branch) {
    await update($, branchAtom, () => checkout.branch)
  }
  const listed = isListed(checkout.remote)
  if ((await read($, listedAtom)) !== listed) await update($, listedAtom, () => listed)
  return checkout
}

// Mirror the stored record of the current branch's ticket into the atom. The
// store is read inside a queue, one run at a time, so the last run to start
// always shows the latest stored record, whichever write answered last.
let syncing: Promise<void> = Promise.resolve()

function syncSteps($: Engine): Promise<void> {
  syncing = syncing.then(async () => {
    try {
      const ticket = ticketKey(await read($, branchAtom))
      const stored = ticket ? parseRecord(await $.store.get(storeKey(ticket))) : emptyRecord()
      if (!sameRecord(await read($, stepsAtom), stored)) await update($, stepsAtom, () => stored)
    } catch {
      // An unreadable store leaves the band as it was.
    }
  })
  return syncing
}

// Apply one change (startStep or clickStep) to the session's ticket in the
// shared store, then show what is stored. Never blocks or fails the caller.
async function changeStep($: Engine, change: typeof startStep | typeof clickStep, name: StepName): Promise<void> {
  try {
    let ticket = ticketKey(await read($, branchAtom))
    if (!ticket) ticket = ticketKey((await refreshBranch($)).branch)
    if (!ticket) return
    await change(
      {
        get: (key, options) => $.store.get(key, options),
        set: (key, value, options) => $.store.set(key, value, options),
      },
      ticket,
      name,
    )
    await syncSteps($)
  } catch {
    // Progress is optional; the prompt, the skill or the click goes on.
  }
}

function isListed(remote: string | null): boolean {
  const name = remoteName(remote)
  return name !== null && LISTED_REPOS.includes(name)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await refreshBranch($)
    } catch {
      // The band is optional; never block the session.
    }
    await syncSteps($)
    try {
      await $.command.register({ name: 'checklist', description: 'Show the ticket checklist above the prompt' })
    } catch {
      // A clash with another command only loses /checklist.
    }
    $.clock.every(BRANCH_POLL_MS, () => {
      void refreshBranch($)
        .then(() => syncSteps($))
        .catch(() => {})
    })
    return next(e)
  })

  on('command.run', { command: 'checklist' }, async $ => {
    const { branch } = await refreshBranch($)
    await update($, shownAtom, () => true)
    await syncSteps($)
    return { text: ticketKey(branch) ? 'Checklist shown above the prompt.' : NO_TICKET }
  })

  on('prompt.submit', async ($, e, next) => {
    const name = e.isMeta ? null : stepFromSubmit(e)
    if (name) await changeStep($, startStep, name)
    return next(e)
  })

  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const name = e.agentId === undefined ? asStepName(e.skill) : null
    const ran = await next(e)
    if (name && !('deny' in ran) && ran.isError !== true) await changeStep($, startStep, name)
    return ran
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.plugin !== 'ticket-checklist' || e.props.hasSurvey) return next(e)
    const key = ticketKey(await read($, branchAtom))
    const isShown = (await read($, shownAtom)) || ((await read($, listedAtom)) && key !== null)
    if (!isShown) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    if (!key) {
      return (
        <Box>
          <Text dimColor>{NO_TICKET}</Text>
        </Box>
      )
    }
    const record = await read($, stepsAtom)
    const isDotsOnly = e.props.bodyColumns < fullWidth(key)
    return (
      <Box>
        <Text bold>{key}</Text>
        {STEP_NAMES.flatMap(name => [
          <Text>{SEPARATOR}</Text>,
          <Button key={`step-${name}`} plain onPress={() => changeStep($, clickStep, name)}>
            <Text color={STATUS_COLOR[stepStatus(record, name)]}>{isDotsOnly ? '●' : `● ${SHORT_LABEL[name]}`}</Text>
          </Button>,
        ])}
      </Box>
    )
  })
}
