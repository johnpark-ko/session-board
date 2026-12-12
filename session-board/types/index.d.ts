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

/** 흐름 화면 → 세션(보기 도우미가 inbox.json 에 적음): 시안 고르기(pick) 또는 화면에 쓴 말(say). sid = 받을 세션(12자). */
export type Pick = { id: string; ts: string; kind?: 'pick' | 'say'; sid?: string; file?: string; option?: string; text?: string }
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
