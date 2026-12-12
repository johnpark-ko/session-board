// 세션 지휘판 — 입력칸 위 한 줄(대표 q210 A): 지금 상태 + [지휘판 보기] 단추.
// 단추를 누르면 보기 도우미를 켜고 기본 브라우저(크롬 등)로 지휘판 화면을 바로 엶(대표 q17 A · q21 B · q25 A) — 안 되면 /session-board:open(인앱 브라우저).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ask, ModFile, Pick, Tally } from '../types'

const tally = atom({ plugin: 'session-board', key: 'tally' } as const, { prompts: 0, tools: 0, fails: 0 } as Tally)
// 앱·보조 세션·명령이 넣은 글(알림·보고·슬래시 명령 펼침)은 지시로 세지 않음 — sb.mjs sysKindOf 와 같은 표
const SYS = /^\s*<(task-notification|agent-message|system-reminder|command-message|command-name|local-command-stdout|cross-session-message|side-sessions-event)[\s>]/
const isHidden = atom({ plugin: 'session-board', key: 'isHidden' } as const, false)
// 옆 칸 물음(대표 n0009 · q04 A '내 차례 카드'): 한 번에 하나 · 모양이 바뀌면 shape 를 올림
const asking = atom({ plugin: 'session-board', key: 'ask' } as const, null as Ask | null, { shape: 'ask-1' })
const PANE = 'session-board-ask'
const TOOL = 'mcp__session-board__ask'
// 흐름 화면(sb.mjs)과 나누는 파일 — 작업 폴더 기준. mod.json 은 이 모드만 씀 · inbox.json 은 보기 도우미만 씀
const MOD = '.claude/session-board/mod.json'
const BAND_LOG = '.claude/session-board/band.log'
const INBOX = '.claude/session-board/inbox.json'
// 시안 고르기를 어디까지 전했는지(이 시각보다 뒤에 고른 것만 전함)
const pickedUpTo = atom({ plugin: 'session-board', key: 'pickedUpTo' } as const, '' as string)

/** sb.mjs topicKey 와 같은 열쇠(지시 글 → 주제 자리). */
export const topicKey = (t: string) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)

/** 작은 모델 답 → 주제 한 줄(2~4 낱말 · 따옴표·마침표 뺌). 못 쓰면 ''. */
export function topicOf(reply: string): string {
  const t = String(reply ?? '').split('\n')[0]!.replace(/^주제\s*[:：]\s*/, '').replace(/["'`.。「」]/g, '').trim()
  return t.length >= 1 && t.length <= 20 ? t : ''
}

/** 시안 고르기 → Claude 에게 보낼 글. */
export const pickText = (p: Pick) => `[세션 지휘판] 사용자가 시안 ${p.file} 에서 「${p.option}」 을 골랐어요. 이 고르기대로 이어서 해 주세요.`

let chain: Promise<unknown> = Promise.resolve() // mod.json 쓰기를 한 줄로 세움(같은 세션 안에서 겹치지 않게)
function patchMod($: EngineInterface, fn: (m: ModFile) => void) {
  chain = chain.then(async () => {
    let m: ModFile = {}
    try { m = JSON.parse(await $.fs.read(MOD)) as ModFile } catch {}
    fn(m)
    await $.fs.write(MOD, JSON.stringify(m))
  }).catch(() => {})
  return chain
}

/** 모드 일지(대표 n0031 ①): 옆 칸 오류 등 — .claude/session-board/band.log 에 한 줄씩(최근 100줄). */
async function logBand($: EngineInterface, text: string) {
  try {
    let old = ''
    try { old = await $.fs.read(BAND_LOG) } catch {}
    const lines = (old + `${new Date().toISOString()} ${text.replace(/\s+/g, ' ').slice(0, 400)}\n`).split('\n').filter(Boolean).slice(-100)
    await $.fs.write(BAND_LOG, lines.join('\n') + '\n')
  } catch {}
}

/** 사람이 누른 것 → Claude 가 읽을 한 줄씩. */
/** 옆 칸을 끝없이 기다리지 않음(대표 n0032) — 10분. */
export const ASK_WAIT_MS = 10 * 60 * 1000
const LATE = '__sb_late__'

/** 지휘판에서 온 답 → 고른 보기·맞음/다름(대표 n0032): 보기면 그 보기 · 확인 목록이면 marks 그대로, 또는 '모두 맞음' · 메모 속 '2 다름' 같은 번호. */
export function screenAnswer(a: Ask, p: Pick): { marks: Ask['marks']; pick: number | null } {
  const head = (x: string) => x.split(/[:—]/)[0]!.trim()
  const i = a.options.findIndex(o => o === p.choice || head(o) === head(String(p.choice ?? '')))
  let marks = a.marks
  if (Array.isArray(p.marks) && p.marks.length === a.checks.length) marks = p.marks.map(m => (m === 'ok' || m === 'no' ? m : null))
  else if (a.checks.length && !a.options.length) {
    const c = String(p.choice ?? '')
    if (c.startsWith('모두 맞음')) marks = a.checks.map(() => 'ok' as const)
    else if (c.startsWith('다른 것')) {
      const bad = new Set([...String(p.memo ?? '').matchAll(/(\d+)\s*(번)?\s*(다름|틀림|아님|no)/g)].map(m => Number(m[1]) - 1))
      if (bad.size) marks = a.checks.map((_, j) => (bad.has(j) ? 'no' as const : 'ok' as const))
    }
  }
  return { marks, pick: i >= 0 ? i : a.pick }
}

export function answerText(a: Ask): string {
  const lines: string[] = []
  a.checks.forEach((c, i) => lines.push(`${i + 1}. ${c} → ${a.marks[i] === 'ok' ? '맞음' : a.marks[i] === 'no' ? '다름' : '안 봄'}`))
  if (a.options.length) lines.push(`고른 것: ${a.pick === null ? '(고르지 않음)' : a.options[a.pick]}`)
  return lines.join('\n')
}

async function classify($: EngineInterface, text: string) {
  let known: string[] = []
  try { known = [...new Set(Object.values((JSON.parse(await $.fs.read(MOD)) as ModFile).topics ?? {}))].slice(-30) } catch {}
  const r = await $.model.complete({
    model: 'haiku',
    maxTokens: 30,
    timeoutMs: 20000,
    system: '너는 일 지시를 주제로 묶는다. 답은 주제 한 줄만: 2~4 낱말의 쉬운 한국어. 설명·따옴표 없이.',
    prompt: `이미 있는 주제: ${known.length ? known.join(', ') : '(없음)'}\n맞는 것이 있으면 그 이름을 그대로, 없으면 새 주제.\n\n지시: ${text.slice(0, 600)}`,
  }).catch(() => null)
  const topic = r && r.isAnswered ? topicOf(r.text) : ''
  if (!topic) return
  await patchMod($, m => {
    const t = { ...(m.topics ?? {}), [topicKey(text)]: topic }
    const keys = Object.keys(t)
    m.topics = keys.length > 300 ? Object.fromEntries(keys.slice(-300).map(k => [k, t[k] ?? ''])) : t
  })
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
    // 흐름 화면에서 시안을 고르면(보기 도우미가 inbox.json 에 적음) → 이 세션에 전함. 처음 켤 때는 지금까지 것은 건너뜀
    if (!(await read($, pickedUpTo))) await update($, pickedUpTo, () => new Date().toISOString())
    // 켜질 때 세션 번호를 적어 둠(대표 n0038): 아직 지시 기록이 없어도 지휘판이 이 세션에 첫 말을 보낼 수 있게 · 30초마다 '살아 있음'
    const live = async () => { try { const sid = (await $.session.id()).slice(0, 12); const at = new Date().toISOString(); await patchMod($, m => { m.live = { sid, at }; const old = Date.now() - 86400e3; m.lives = Object.fromEntries([...Object.entries(m.lives ?? {}).filter(([k, t]) => k !== sid && Date.parse(t) > old), [sid, at]].slice(-20)) }) } catch {} } // 세션마다 따로(대표 q33 — 여러 세션 중 고르기)
    await live()
    let beat = 0
    $.clock.every(3000, async () => {
      if (++beat % 10 === 0) await live()
      let list: Pick[] = []
      try { list = JSON.parse(await $.fs.read(INBOX)) as Pick[] } catch { return }
      const me = (await $.session.id()).slice(0, 12) // 기록(sb.mjs)과 같은 12자 — 같은 폴더의 다른 세션 것은 건너뜀
      const since = await read($, pickedUpTo)
      // 밀린 말(대표 n0031 ⑤): 세션이 없을 때 보낸 말은 켜기 전 것이라도 아직 아무도 안 전했으면 받음
      let delivered: string[] = []
      try { delivered = (JSON.parse(await $.fs.read(MOD)) as ModFile).delivered ?? [] } catch {}
      const fresh = list.filter(p => p && typeof p.ts === 'string' && (p.ts > since || (p.queued && !delivered.includes(p.id)))).sort((x, y) => (x.ts < y.ts ? -1 : 1))
      if (!fresh.length) return
      const newest = fresh.reduce((m, p) => (p.ts > m ? p.ts : m), since)
      await update($, pickedUpTo, () => newest)
      const said = fresh.filter(p => p.kind === 'say' && (!p.sid || p.sid === me)).map(p => p.id)
      if (said.length) await patchMod($, m => { m.delivered = [...(m.delivered ?? []), ...said].slice(-200) })
      for (const p of fresh) {
        if (p.sid && p.sid !== me) continue
        // 지휘판 안 대화(대표 q19 A): 사람이 화면에 쓴 말 그대로 · 시안 고르기는 알림 글로
        if (p.kind === 'say' && typeof p.text === 'string') {
          // 지휘판에서 보낸 말도 지시: 횟수 · 자동 분류(대표 n0018) — 플러그인이 넣은 말이라 prompt.submit 훅에서는 빠지므로 여기서
          const text = p.text.slice(0, 100000) // 긴 지시도 그대로(대표 n0682)
          await update($, tally, t => ({ ...t, prompts: t.prompts + 1 }))
          if (topicKey(text)) void classify($, text)
          void $.prompt.submit({ text, asUser: true })
        }
        // 지휘판 화면에서 지금 기다리는 물음에 답함(대표 q29 A): 그 옆 칸에 고른 것을 넣고 닫음 → 도구가 그 답을 Claude 에게
        else if (p.kind === 'answer' && typeof p.ask === 'string') {
          const a = await read($, asking)
          if (!a || a.id !== p.ask) { // 시간이 지나 옆 칸은 닫혔지만 지휘판에 남은 물음 → 답을 새 말로
            let o: ModFile['open'] = null
            try { o = (JSON.parse(await $.fs.read(MOD)) as ModFile).open ?? null } catch {}
            if (!o || !o.late || o.id !== p.ask) continue
            const late: Ask = { id: o.id, title: o.title, checks: o.checks, options: o.options, ...screenAnswer({ id: o.id, title: o.title, checks: o.checks, options: o.options, marks: o.checks.map(() => null), pick: null }, p) }
            await patchMod($, m => { m.open = null; m.asks = [...(m.asks ?? []), { ts: new Date().toISOString(), title: o!.title, checks: o!.checks, marks: late.marks, options: o!.options, pick: late.pick, answer: answerText(late) }].slice(-100) })
            void $.prompt.submit({ text: `[지휘판에서 아까 물음에 답함] ${o.title}\n${answerText(late)}${p.memo ? `\n메모: ${String(p.memo).slice(0, 5000)}` : ''}`, asUser: true })
            continue
          }
          await $.ui.close({ id: PANE, value: { ...a, ...screenAnswer(a, p) } })
          if (p.memo) void $.prompt.submit({ text: `[지휘판에서 물음에 단 메모] ${a.title}\n${String(p.memo).slice(0, 5000)}`, asUser: true })
        }
        else if (p.file && p.option) void $.prompt.submit({ text: pickText(p) })
      }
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
    await patchMod($, m => { m.open = { id: a.id, ts: new Date().toISOString(), title: a.title, checks, options } })
    // 옆 칸이 어떻게 끝나든(앱이 닫음·오류) Claude 에게는 오류가 아니라 '무슨 일이 있었는지' 글로 돌려줌(대표 n0031 ①) — 까닭은 band.log 에
    let r: { isPlaced: boolean; value?: unknown }
    // 끝없이 기다리지 않음(대표 n0032): 정한 시간이 지나면 옆 칸을 닫고 '아직 답 없음' — 질문은 지휘판에 남김
    let timer: { cancel: () => void } | undefined
    try { timer = await $.clock.after(ASK_WAIT_MS, async () => { await $.ui.close({ id: PANE, value: LATE }) }) as unknown as { cancel: () => void } } catch {}
    try { r = await $.ui.open({ id: PANE, title: '⏸ 내 차례', wait: true }) as typeof r }
    catch (err) {
      await logBand($, `ask 옆 칸 오류: ${String((err as Error)?.message ?? err)}`)
      r = { isPlaced: false }
    }
    finally {
      await update($, asking, () => null)
      await patchMod($, m => { if (m.open?.id === a.id) m.open = null })
    }
    timer?.cancel()
    // 돌려주는 값은 글자 하나(대표 n0032 — 앱은 글자·목록·빈 값만 받음. 객체를 넣으면 Claude 에게 오류로 감)
    if (r.value === LATE) {
      await patchMod($, m => { m.open = { id: a.id, ts: new Date().toISOString(), title: a.title, checks, options, late: true } })
      return { result: `${Math.round(ASK_WAIT_MS / 60000)}분 동안 답이 없어 옆 칸을 닫았어요(오류 아님). 질문은 지휘판 '내 차례'에 남아 있고, 답하면 새 말로 전해져요 — 그동안 다른 일을 이어가도 돼요.` }
    }
    if (!r.isPlaced) return { result: '옆 칸을 띄울 수 없어요 — 채팅으로 물어 주세요.' }
    const v = r.value as Ask | undefined
    const ts = new Date().toISOString()
    await patchMod($, m => { m.asks = [...(m.asks ?? []), { ts, title: a.title, checks, marks: v ? v.marks : a.marks, options, pick: v ? v.pick : null, answer: v ? answerText(v) : '(답하지 않음)' }].slice(-100) })
    if (!v) return { result: '사용자가 답하지 않고 옆 칸을 닫았어요.' }
    return { result: answerText(v) }
  }).catch(() => ({ result: '옆 칸이 멈췄어요(오류는 아님) — 채팅으로 다시 물어 주세요.' }))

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
    const text = e.text ?? ''
    if (!e.command && !e.isMeta && !SYS.test(text) && e.origin?.kind !== 'plugin') {
      await update($, tally, t => ({ ...t, prompts: t.prompts + 1 }))
      if (topicKey(text)) void classify($, text) // 자동 분류(대표 q08 B): 작은 모델이 주제를 붙임 — 기다리지 않음
    }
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
          onPress={async () => {
            // 대표 q17 A: Claude 를 안 거치고 이 컴퓨터의 기본 브라우저(크롬 등)로 바로 — 지휘판 화면 그대로(q21 B). 안 되면 예전처럼 명령으로(앱 안 브라우저)
            const r = await $.process.run(['node', `${$.plugin.root}/bin/sb.mjs`, 'browser'], { timeoutMs: 15000 }).catch(() => null)
            if (r && r.exitCode === 0) $.ui.toast('세션 지휘판을 브라우저로 열었어요')
            else await $.command.run({ command: 'session-board:open' })
          }}
        />
        <Button key="hide" label="숨기기" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
