// Pure helpers: no engine calls, so tasks 2 and 3 can reuse them.

const TICKET_PATTERN = /[A-Z][A-Z0-9]+-\d+/i

// The ticket key found anywhere in a branch name, uppercase, or null.
export function ticketKey(branch: string | null | undefined): string | null {
  const found = branch?.match(TICKET_PATTERN)
  return found ? found[0].toUpperCase() : null
}

// The last segment of a remote URL, without a trailing slash or `.git`.
export function remoteName(remote: string | null | undefined): string | null {
  if (!remote) return null
  const last = remote
    .trim()
    .replace(/[\\/]+$/, '')
    .split(/[\\/:]/)
    .pop()
    ?.replace(/\.git$/i, '')
  return last ? last : null
}
