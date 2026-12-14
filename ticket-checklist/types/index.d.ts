declare module 'claude-code' {
  interface PluginState {
    'ticket-checklist': {
      branch: string | null
      steps: Shaped<{ ran: Partial<Record<string, true>>; current: string | null }>
    }
  }
}
