export type Tally = { prompts: number; tools: number; fails: number }

declare module 'claude-code' {
  interface PluginState {
    'session-board': { tally: Tally; isHidden: boolean }
  }
}
