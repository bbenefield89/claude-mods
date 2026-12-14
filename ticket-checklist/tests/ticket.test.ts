import { expect, test } from 'claude-code/testing'
import { remoteName, ticketKey } from '../hooks/ticket'

test('ticket key is found at any position, in any case, stored uppercase', async () => {
  expect(ticketKey('claude/facs-1290-b58974')).toBe('FACS-1290')
  expect(ticketKey('heads/FACS-1148')).toBe('FACS-1148')
  expect(ticketKey('FACS-7')).toBe('FACS-7')
  expect(ticketKey('feature/Ab2-55-thing')).toBe('AB2-55')
})

test('no ticket key in the branch name gives null', async () => {
  expect(ticketKey('main')).toBeNull()
  expect(ticketKey('feature/no-ticket-here')).toBeNull()
  expect(ticketKey(null)).toBeNull()
})

test('remote name is the last segment of the URL', async () => {
  expect(remoteName('https://dev.azure.com/org/proj/_git/Fsi.Config.Api')).toBe('Fsi.Config.Api')
  expect(remoteName('https://dev.azure.com/org/proj/_git/Fsi/')).toBe('Fsi')
  expect(remoteName('git@github.com:org/JwksManager.git')).toBe('JwksManager')
  expect(remoteName('org@vs-ssh.visualstudio.com:v3/org/proj/Ccs.Sdk')).toBe('Ccs.Sdk')
  expect(remoteName(null)).toBeNull()
})
