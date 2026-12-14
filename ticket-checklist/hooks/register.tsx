import type { EngineInterface, Register } from 'claude-code'
import { atom, read, update } from 'claude-code'
import { remoteName, ticketKey } from './ticket'

// Repositories where the pane opens by itself. Matched against the last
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

const PANE_ID = 'ticket-checklist'
const PANE_TITLE = 'Checklist'
const NO_TICKET = 'No ticket on this branch'
const STEPS = ['/bb-pair', '/ticket-to-tasks', '/implement-spec', '/cr', '/azure-pr', '/cab']

// How often the branch is re-read, and how long a git call may take.
const BRANCH_POLL_MS = 5000
const GIT_TIMEOUT_MS = 5000

type Engine = EngineInterface

const branchAtom = atom({ plugin: 'ticket-checklist', key: 'branch' } as const, null as string | null)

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

// The branch and remote of the session's checkout. $.vcs exists only on newer
// engines, so it is called inside a try and git is the fallback.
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

async function refreshBranch($: Engine): Promise<Checkout> {
  const checkout = await readCheckout($)
  if ((await read($, branchAtom)) !== checkout.branch) {
    await update($, branchAtom, () => checkout.branch)
  }
  return checkout
}

function isListed(remote: string | null): boolean {
  const name = remoteName(remote)
  return name !== null && LISTED_REPOS.includes(name)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      const checkout = await refreshBranch($)
      // First, so a later failure cannot hide it.
      if (isListed(checkout.remote) && ticketKey(checkout.branch)) {
        await $.ui.open({ id: PANE_ID, title: PANE_TITLE })
      }
    } catch {
      // The pane is optional; never block the session.
    }
    try {
      await $.command.register({ name: 'checklist', description: 'Show the ticket checklist pane' })
    } catch {
      // A clash with another command only loses /checklist.
    }
    $.clock.every(BRANCH_POLL_MS, () => {
      void refreshBranch($).catch(() => {})
    })
    return next(e)
  })

  on('command.run', { command: 'checklist' }, async $ => {
    const { branch } = await refreshBranch($)
    await $.ui.open({ id: PANE_ID, title: PANE_TITLE })
    return { text: ticketKey(branch) ? 'Checklist opened.' : NO_TICKET }
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const key = ticketKey(await read($, branchAtom))
    if (!key) {
      return (
        <Box flexDirection="column">
          <Text dimColor>{NO_TICKET}</Text>
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        <Text bold>{key}</Text>
        {STEPS.map(name => (
          <Text key={name} color="inactive">{`● ${name}`}</Text>
        ))}
      </Box>
    )
  })
}
