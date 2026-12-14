// The six workflow steps the checklist tracks, in band order.
export type StepName = 'bb-pair' | 'ticket-to-tasks' | 'implement-spec' | 'cr' | 'azure-pr' | 'cab'

// What is kept per ticket: which steps ran, and the one that is blue now.
export type StepRecord = { ran: { [name in StepName]?: true }; current: StepName | null }

declare module 'claude-code' {
  interface PluginState {
    'ticket-checklist': {
      branch: string | null
      // The checkout's remote is a listed repository.
      listed: boolean
      // The person typed /checklist in this session.
      shown: boolean
      steps: Shaped<StepRecord>
    }
  }
}
