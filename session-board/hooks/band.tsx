// 세션 지휘판 — 입력칸 위 한 줄(대표 q210 A): 지금 상태 + [지휘판 보기] 단추.
// 단추를 누르면 /session-board:open 명령을 돌림 → Claude 가 인앱 브라우저에 흐름 화면을 엶.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Tally } from '../types'

const tally = atom({ plugin: 'session-board', key: 'tally' } as const, { prompts: 0, tools: 0, fails: 0 } as Tally)
// 앱·보조 세션·명령이 넣은 글(알림·보고·슬래시 명령 펼침)은 지시로 세지 않음 — sb.mjs sysKindOf 와 같은 표
const SYS = /^\s*<(task-notification|agent-message|system-reminder|command-message|command-name|local-command-stdout|cross-session-message|side-sessions-event)[\s>]/
const isHidden = atom({ plugin: 'session-board', key: 'isHidden' } as const, false)

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta && !SYS.test(e.text ?? '')) await update($, tally, t => ({ ...t, prompts: t.prompts + 1 }))
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    const failed = ran.deny === undefined && ran.isError === true
    await update($, tally, t => ({ ...t, tools: t.tools + 1, fails: t.fails + (failed ? 1 : 0) }))
    return ran
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)
    const t = await read($, tally)
    const { Box, Button, Text } = $.ui.resolve(e)
    const state = e.props.isWorking ? '● 일하는 중' : '○ 쉬는 중'
    const fails = t.fails ? ` · 실패 ${t.fails}` : ''

    return (
      <Box>
        <Text dimColor>
          📊 세션 지휘판 · {state} · 지시 {t.prompts} · 일 {t.tools}{fails}{' '}
        </Text>
        <Button
          key="open"
          label="지휘판 보기"
          onPress={() => void $.command.run({ command: 'session-board:open' })}
        />
        <Button key="hide" label="숨기기" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
