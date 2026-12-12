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

/** 흐름 화면에서 시안 하나를 고른 것(보기 도우미가 inbox.json 에 적음). */
export type Pick = { id: string; file: string; option: string; ts: string }
/** 모드가 적고 흐름 화면이 읽는 mod.json. */
export type ModFile = {
  topics?: Record<string, string>
  asks?: { ts: string; title: string; checks: string[]; marks: ('ok' | 'no' | null)[]; options: string[]; pick: number | null; answer: string }[]
}

declare module 'claude-code' {
  interface PluginState {
    'session-board': { tally: Tally; isHidden: boolean; ask: Shaped<Ask | null>; pickedUpTo: string }
  }
}
