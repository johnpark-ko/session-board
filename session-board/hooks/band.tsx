// 세션 지휘판 — 입력칸 위 한 줄(대표 q210 A): 지금 상태 + [지휘판 보기] 단추.
// 단추를 누르면 /session-board:open 명령을 돌림 → Claude 가 인앱 브라우저에 흐름 화면을 엶.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Ask, Tally } from '../types'

const tally = atom({ plugin: 'session-board', key: 'tally' } as const, { prompts: 0, tools: 0, fails: 0 } as Tally)
// 앱·보조 세션·명령이 넣은 글(알림·보고·슬래시 명령 펼침)은 지시로 세지 않음 — sb.mjs sysKindOf 와 같은 표
const SYS = /^\s*<(task-notification|agent-message|system-reminder|command-message|command-name|local-command-stdout|cross-session-message|side-sessions-event)[\s>]/
const isHidden = atom({ plugin: 'session-board', key: 'isHidden' } as const, false)
// 옆 칸 물음(대표 n0009 · q04 A '내 차례 카드'): 한 번에 하나 · 모양이 바뀌면 shape 를 올림
const asking = atom({ plugin: 'session-board', key: 'ask' } as const, null as Ask | null, { shape: 'ask-1' })
const PANE = 'session-board-ask'
const TOOL = 'mcp__session-board__ask'

/** 사람이 누른 것 → Claude 가 읽을 한 줄씩. */
export function answerText(a: Ask): string {
  const lines: string[] = []
  a.checks.forEach((c, i) => lines.push(`${i + 1}. ${c} → ${a.marks[i] === 'ok' ? '맞음' : a.marks[i] === 'no' ? '다름' : '안 봄'}`))
  if (a.options.length) lines.push(`고른 것: ${a.pick === null ? '(고르지 않음)' : a.options[a.pick]}`)
  return lines.join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'ask',
      title: '옆 칸에 묻기',
      description:
        '사용자에게 확인 체크리스트(항목마다 맞음/다름)나 고르기(A/B…)를 데스크톱 앱 옆 칸에 띄우고, 사용자가 단추로 답하면 그 답을 돌려받는다. ' +
        '채팅으로 묻는 대신 쓴다. 옆 칸을 못 띄우는 곳(터미널이 좁음 등)이면 그렇다고 돌려주니 그때는 채팅으로 물어라. 항목·보기는 쉬운 말로 짧게.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '물음 제목 한 줄' },
          checks: { type: 'array', items: { type: 'string' }, description: '확인할 것 — 항목마다 맞음/다름' },
          options: { type: 'array', items: { type: 'string' }, description: '고를 보기(A: …, B: …)' },
        },
        required: ['title'],
      },
      isDeferred: false,
      whenToUse: '사용자에게 확인·고르기를 받아야 할 때',
    })
    return next(e)
  })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    const inp = e as unknown as { title?: string; checks?: string[]; options?: string[] } // 도구 입력은 e 에 바로 펼쳐져 옴
    const checks = (inp.checks ?? []).map(String).slice(0, 12)
    const options = (inp.options ?? []).map(String).slice(0, 8)
    if (!checks.length && !options.length) return { deny: 'checks 나 options 가 하나는 있어야 해요' }
    const a: Ask = { id: e.tool_use_id, title: String(inp.title ?? '확인해 주세요').slice(0, 120), checks, marks: checks.map(() => null), options, pick: null }
    await update($, asking, () => a)
    const r = await $.ui.open({ id: PANE, title: '⏸ 내 차례', wait: true })
    await update($, asking, () => null)
    if (!r.isPlaced) return { result: { placed: false }, content: [{ type: 'text', text: '옆 칸을 띄울 수 없어요 — 채팅으로 물어 주세요.' }] }
    const v = r.value as Ask | undefined
    if (!v) return { result: { answered: false }, content: [{ type: 'text', text: '사용자가 답하지 않고 옆 칸을 닫았어요.' }] }
    return { result: { answered: true, marks: v.marks, pick: v.pick }, content: [{ type: 'text', text: answerText(v) }] }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const a = await read($, asking)
    if (!a) return <Text dimColor>지금 기다리는 물음이 없어요.</Text>
    const mark = (i: number, m: 'ok' | 'no') => update($, asking, x => (x ? { ...x, marks: x.marks.map((v, j) => (j === i ? m : v)) } : x))
    const pick = (i: number) => update($, asking, x => (x ? { ...x, pick: i } : x))
    const send = async () => { const x = await read($, asking); await $.ui.close({ id: PANE, value: x }) }
    return (
      <Box flexDirection="column">
        <Text bold>{a.title}</Text>
        {a.checks.map((c, i) => (
          <Box>
            <Text>{a.marks[i] === 'ok' ? '✓' : a.marks[i] === 'no' ? '✗' : '·'} {i + 1}. {c} </Text>
            <Button key={`ok${i}`} label="맞음" onPress={() => mark(i, 'ok')} />
            <Button key={`no${i}`} label="다름" onPress={() => mark(i, 'no')} />
          </Box>
        ))}
        {a.options.length > 0 && (
          <Box>
            {a.options.map((o, i) => (
              <Button key={`op${i}`} label={a.pick === i ? `● ${o}` : o} onPress={() => pick(i)} />
            ))}
          </Box>
        )}
        <Button key="send" label="보내기" onPress={send} />
      </Box>
    )
  })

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
    const waiting = await read($, asking)

    return (
      <Box>
        <Text dimColor>
          📊 세션 지휘판 · {waiting ? '⏸ 내 차례 1' : state} · 지시 {t.prompts} · 일 {t.tools}{fails}{' '}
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
