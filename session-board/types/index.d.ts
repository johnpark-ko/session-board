export type Tally = { prompts: number; tools: number; fails: number }
/** 옆 칸 물음(대표 확인 체크리스트 · 고르기) — Claude 가 ask 도구로 올리고 사람이 단추로 답함. */
export type Ask = {
  id: string
  title: string
  checks: string[]
  marks: ('ok' | 'no' | null)[]
  options: string[]
  pick: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'session-board': { tally: Tally; isHidden: boolean; ask: Shaped<Ask | null> }
  }
}
