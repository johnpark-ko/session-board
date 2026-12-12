import { expect, mock, test } from 'claude-code/testing'
import { answerText, pickText, topicKey, topicOf, screenAnswer, ASK_WAIT_MS } from '../hooks/band'

const BAND = { plugin: 'session-board', surface: 'desktop', component: 'AbovePrompt' } as const
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10 }

test('입력칸 위 한 줄: [지휘판 보기] 를 누르면 기본 브라우저로 바로(Claude 안 거침)', async ($, on) => {
  const ran: string[][] = []
  const sent: string[] = []
  on('process.run', (_, e) => { ran.push([...(e as { argv: string[] }).argv]); return { value: { exitCode: 0, stdout: '', stderr: '' } } as never })
  on('command.run', (_, e) => { sent.push(e.command); return { text: '' } as never })
  on('ui.toast', () => ({ value: undefined }) as never)
  const ui = await $.ui.mount({ ...BAND, props: PROPS })
  expect(JSON.stringify(await ui.find({ type: 'Text' }))).toContain('일하는 중')
  await ui.press({ key: 'open' })
  expect(ran.length).toBe(1)
  expect(ran[0]?.[0]).toBe('node')
  expect(ran[0]?.slice(-1)).toEqual(['browser'])
  expect(sent).toEqual([])
  await ui.unmount()
})

test('브라우저로 못 열면 예전처럼 /session-board:open', async ($, on) => {
  const sent: string[] = []
  on('process.run', () => ({ value: { exitCode: 2, stdout: '', stderr: '' } }) as never)
  on('command.run', (_, e) => { sent.push(e.command); return { text: '' } as never })
  const ui = await $.ui.mount({ ...BAND, props: PROPS })
  await ui.press({ key: 'open' })
  expect(sent).toEqual(['session-board:open'])
  await ui.unmount()
})

test('숨기기를 누르면 한 줄이 사라짐', async $ => {
  const ui = await $.ui.mount({ ...BAND, props: PROPS })
  await ui.press({ key: 'hide' })
  expect(await ui.find({ key: 'open' })).toBeUndefined()
  await ui.unmount()
})

test('알림·보조 세션 보고는 지시 수에 안 들어감', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  await $.prompt.submit({ text: '<task-notification>\n<status>completed</status>' })
  await $.prompt.submit({ text: '로그인 고쳐 줘' })
  const ui = await $.ui.mount({ ...BAND, props: PROPS })
  expect(JSON.stringify(await ui.find({ type: 'Text' }))).toContain('지시 1')
  await ui.unmount()
})

const ASK = {
  plugin: 'session-board', component: 'Pane', requestId: 'session-board-ask',
  props: { title: '⏸ 내 차례', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

test('옆 칸 물음: 도구를 부르면 옆 칸이 열리고, 누른 답이 도구 결과로', async ($, on) => {
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let drawn = ''
  let sent: unknown
  on('ui.close', (_, e) => { sent = (e as { value?: unknown }).value; return { value: undefined } as never })
  on('ui.open', async () => {
    const ui = await $.ui.mount({ ...ASK, surface: 'desktop' })
    drawn = JSON.stringify(await ui.find({ type: 'Text', text: /로그인 확인/ }))
    await ui.press({ key: 'ok0' })
    await ui.press({ key: 'op1' })
    await ui.press({ key: 'send' })
    await ui.unmount()
    return { value: { isPlaced: true, value: sent } } as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({ tool: 'mcp__session-board__ask', title: '로그인 확인', checks: ['빨간 글이 보여요', '첫 화면으로 가요'], options: ['A: 입력칸 아래', 'B: 위 띠'] } as never)
  expect(drawn).toContain('로그인 확인')
  expect(JSON.stringify(r)).toContain('1. 빨간 글이 보여요 → 맞음')
  expect(JSON.stringify(r)).toContain('고른 것: B: 위 띠')
  // 돌려주는 값은 글자 하나(대표 n0032 — 객체면 앱이 '모양이 다름' 오류로 Claude 에게 보냄)
  expect(typeof (r as { result?: unknown }).result).toBe('string')
  expect((r as { result: string }).result).toContain('고른 것: B: 위 띠')
})

test('답을 Claude 가 읽을 글로', () => {
  const t = answerText({ id: 'x', title: 't', checks: ['가', '나', '다'], marks: ['ok', 'no', null], options: ['A: 하나', 'B: 둘'], pick: 1 })
  expect(t).toBe('1. 가 → 맞음\n2. 나 → 다름\n3. 다 → 안 봄\n고른 것: B: 둘')
})

test('자동 분류: 작은 모델이 붙인 주제가 mod.json 에', async ($, on) => {
  const files: Record<string, string> = {}
  const asked: string[] = []
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('model.complete', (_, e) => { asked.push((e as { model: string }).model); return { value: { isAnswered: true, text: '주제: 로그인 고치기', usage: {}, model: 'haiku' } } as never })
  on('fs.read', (_, e) => { const f = files[(e as { path: string }).path]; return (f === undefined ? { deny: 'ENOENT' } : { value: f }) as never })
  on('fs.write', (_, e) => { const x = e as { path: string; text: string }; files[x.path] = x.text; return { value: undefined } as never })
  await $.prompt.submit({ text: '로그인  고쳐 줘' })
  const modOf = () => Object.entries(files).find(([k]) => k.endsWith('.claude/session-board/mod.json'))?.[1]
  for (let i = 0; i < 20 && !modOf(); i++) await new Promise(r => setTimeout(r, 10))
  expect(asked).toEqual(['haiku'])
  expect(JSON.parse(modOf() ?? '{}').topics).toEqual({ [topicKey('로그인 고쳐 줘')]: '로그인 고치기' })
})

test('주제 글 다듬기 · 시안 고르기 글', () => {
  expect(topicOf('"화면 시안".\n설명')).toBe('화면 시안')
  expect(topicOf('')).toBe('')
  expect(topicOf('아주 긴 설명이 붙은 답이라서 주제로 쓰기에는 너무 길어요')).toBe('')
  expect(pickText({ id: '1', file: 'docs/design/a.html', option: 'B: 둘', ts: 'x' })).toContain('「B: 둘」')
})

test('흐름 화면에서 고른 시안이 세션에 전해짐(켜기 전 것은 건너뜀)', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const sent: string[] = []
  const inbox = [
    { id: 'old', file: 'docs/design/a.html', option: 'A: 하나', ts: '2000-01-01T00:00:00.000Z' },
    { id: 'new', file: 'docs/design/a.html', option: 'B: 둘', ts: '2999-01-01T00:00:00.000Z' },
  ]
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => { sent.push(e.text); return { text: e.text } as never })
  on('session.id', () => ({ value: 'any-session' }) as never)
  on('fs.read', (_, e) => { return ((e as { path: string }).path.endsWith('inbox.json') ? { value: JSON.stringify(inbox) } : { deny: 'ENOENT' }) as never })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(3100)
  await clock.advance(3100)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('「B: 둘」')
})

test('지휘판 안 대화: 이 세션 것만 사람 말 그대로 전함', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const sent: { text: string; asUser?: boolean }[] = []
  const inbox = [
    { id: 'a', kind: 'say', sid: 'sess-me-1234', text: '버튼 색을 파랗게 해 줘', ts: '2999-01-01T00:00:01.000Z' },
    { id: 'b', kind: 'say', sid: 'sess-other-9', text: '다른 세션 말', ts: '2999-01-01T00:00:02.000Z' },
  ]
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-me-1234-rest-of-id' }) as never)
  on('prompt.submit', (_, e) => { sent.push({ text: e.text, asUser: (e as { origin?: { asUser?: boolean } }).origin?.asUser }); return { text: e.text } as never })
  const asked: string[] = []
  on('model.complete', (_, e) => { asked.push((e as { prompt: string }).prompt); return { value: { isAnswered: true, text: '주제: 버튼 색', usage: {}, model: 'haiku' } } as never })
  on('fs.read', (_, e) => ((e as { path: string }).path.endsWith('inbox.json') ? { value: JSON.stringify(inbox) } : { deny: 'ENOENT' }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(3100)
  expect(sent.map(x => x.text)).toEqual(['버튼 색을 파랗게 해 줘'])
  // 지휘판에서 보낸 말도 지시로 셈 · 자동 분류(대표 n0018)
  for (let i = 0; i < 20 && !asked.length; i++) await new Promise(r => setTimeout(r, 10))
  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('버튼 색을 파랗게 해 줘')
  const ui = await $.ui.mount({ ...BAND, props: PROPS })
  expect(JSON.stringify(await ui.find({ type: 'Text' }))).toContain('지시 1')
  await ui.unmount()
})

test('지휘판 화면에서 지금 기다리는 물음에 답하면 옆 칸에 들어가 도구 결과로(대표 q29 A)', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  let mod: { open?: { id: string } | null } = {}
  let inbox: unknown[] = []
  let sent: unknown
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-me-1234-rest' }) as never)
  on('fs.read', (_, e) => { const p = (e as { path: string }).path; return (p.endsWith('inbox.json') ? { value: JSON.stringify(inbox) } : p.endsWith('mod.json') ? { value: JSON.stringify(mod) } : { deny: 'ENOENT' }) as never })
  on('fs.write', (_, e) => { const w = e as { path: string; text: string }; if (w.path.endsWith('mod.json')) mod = JSON.parse(w.text); return { value: undefined } as never })
  on('ui.close', (_, e) => { sent = (e as { value?: unknown }).value; return { value: undefined } as never })
  on('ui.open', async () => {
    for (let i = 0; i < 400 && !mod.open; i++) await new Promise(r => setTimeout(r, 5))
    expect(mod.open?.id).toBeTruthy() // 화면에 '열림'으로 보이도록 적힘
    inbox = [{ id: 'x', kind: 'answer', sid: 'sess-me-1234', ask: mod.open!.id, choice: 'B: 위 띠', ts: '2999-01-01T00:00:00.000Z' }]
    await clock.advance(3100)
    for (let i = 0; i < 400 && !sent; i++) await new Promise(r => setTimeout(r, 5))
    return { value: { isPlaced: true, value: sent } } as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({ tool: 'mcp__session-board__ask', title: '어디에 둘까', options: ['A: 입력칸 아래', 'B: 위 띠'] } as never)
  expect(JSON.stringify(r)).toContain('고른 것: B: 위 띠')
  for (let i = 0; i < 400 && mod.open; i++) await new Promise(r => setTimeout(r, 5))
  expect(mod.open ?? null).toBe(null) // 답하면 지움
})

test('밀린 말: 켜기 전에 밀어 둔 말도 아직 아무도 안 전했으면 한 번만 전하고 적어 둠(대표 n0031 ⑤)', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  const sent: string[] = []
  let mod: { delivered?: string[] } = {}
  const inbox = [
    { id: 'q1', kind: 'say', sid: '', queued: true, text: '세션 없을 때 보낸 말', ts: '2000-01-01T00:00:00.000Z' },
    { id: 'q0', kind: 'say', sid: '', queued: true, text: '이미 전한 말', ts: '2000-01-01T00:00:00.000Z' },
    { id: 'old', kind: 'say', sid: 'sess-me-1234', text: '켜기 전 보통 말', ts: '2000-01-01T00:00:00.000Z' },
  ]
  mod.delivered = ['q0']
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-me-1234-rest' }) as never)
  on('prompt.submit', (_, e) => { sent.push(e.text); return { text: e.text } as never })
  on('model.complete', () => ({ value: { isAnswered: false, text: '', usage: {}, model: 'haiku' } }) as never)
  on('fs.read', (_, e) => { const p = (e as { path: string }).path; return (p.endsWith('inbox.json') ? { value: JSON.stringify(inbox) } : p.endsWith('mod.json') ? { value: JSON.stringify(mod) } : { deny: 'ENOENT' }) as never })
  on('fs.write', (_, e) => { const w = e as { path: string; text: string }; if (w.path.endsWith('mod.json')) mod = JSON.parse(w.text); return { value: undefined } as never })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(3100)
  for (let i = 0; i < 400 && !(mod.delivered ?? []).includes('q1'); i++) await new Promise(r => setTimeout(r, 5))
  await clock.advance(3100)
  expect(sent).toEqual(['세션 없을 때 보낸 말'])
  expect(mod.delivered).toContain('q1')
})

test('옆 칸이 오류로 끝나도 Claude 에게는 오류가 아니라 글로 · band.log 에 까닭(대표 n0031 ①)', async ($, on) => {
  let log = ''
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.read', (_, e) => ((e as { path: string }).path.endsWith('band.log') && log ? { value: log } : { deny: 'ENOENT' }) as never)
  on('fs.write', (_, e) => { const w = e as { path: string; text: string }; if (w.path.endsWith('band.log')) log = w.text; return { value: undefined } as never })
  on('ui.open', () => { throw new Error('창이 없어요') })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const r = await $.tool.call({ tool: 'mcp__session-board__ask', title: '어디?', options: ['A: 왼쪽', 'B: 오른쪽'] } as never)
  const t = JSON.stringify(r)
  expect(t).not.toContain('isError')
  expect(t).toContain('채팅으로')
  expect(typeof (r as { result?: unknown }).result).toBe('string')
  expect(log).toContain('ask 옆 칸 오류')
})

test('옆 칸은 끝없이 기다리지 않음: 시간이 지나면 닫고 \'아직 답 없음\' 글 · 물음은 지휘판에 남김(대표 n0032)', async ($, on) => {
  const clock = mock.clock(on, { now: Date.now() })
  let mod: { open?: { id: string; late?: boolean } | null; live?: { sid: string } } = {}
  let closed: (v: unknown) => void = () => {}
  const shut = new Promise(r => { closed = r })
  on('tool.register', (_, e) => ({ value: { name: (e as { name: string }).name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-me-1234-rest' }) as never)
  on('fs.read', (_, e) => ((e as { path: string }).path.endsWith('mod.json') ? { value: JSON.stringify(mod) } : { deny: 'ENOENT' }) as never)
  on('fs.write', (_, e) => { const w = e as { path: string; text: string }; if (w.path.endsWith('mod.json')) mod = JSON.parse(w.text); return { value: undefined } as never })
  on('ui.close', (_, e) => { closed((e as { value?: unknown }).value); return { value: undefined } as never })
  on('ui.open', async () => ({ value: { isPlaced: true, value: await shut } }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(mod.live?.sid).toBe('sess-me-1234') // 켜질 때 세션 번호를 적음(대표 n0038)
  expect(Object.keys((mod as { lives?: Record<string, string> }).lives ?? {})).toEqual(['sess-me-1234']) // 세션마다 따로(대표 q33)
  const call = $.tool.call({ tool: 'mcp__session-board__ask', title: '확인', checks: ['가'] } as never)
  for (let i = 0; i < 400 && !mod.open; i++) await new Promise(r => setTimeout(r, 5))
  await clock.advance(ASK_WAIT_MS + 1000)
  const r = await call as { result?: unknown }
  expect(typeof r.result).toBe('string')
  expect(String(r.result)).toContain('답이 없어')
  expect(mod.open?.late).toBe(true) // 지휘판 '내 차례'에 남음
})

test('지휘판에서 확인 목록에 답함: 모두 맞음 · 메모의 번호 다름 · marks 그대로(대표 n0032)', () => {
  const a = { id: 'x', title: 't', checks: ['가', '나', '다'], marks: [null, null, null] as ('ok' | 'no' | null)[], options: [], pick: null }
  expect(screenAnswer(a, { id: '1', ts: '', choice: '모두 맞음' }).marks).toEqual(['ok', 'ok', 'ok'])
  expect(screenAnswer(a, { id: '1', ts: '', choice: '다른 것 있음 — 메모에', memo: '2 다름, 3번 틀림' }).marks).toEqual(['ok', 'no', 'no'])
  expect(screenAnswer(a, { id: '1', ts: '', marks: ['no', 'ok', null] }).marks).toEqual(['no', 'ok', null])
  const b = { ...a, checks: [], marks: [], options: ['A: 하나', 'B: 둘'] }
  expect(screenAnswer(b, { id: '1', ts: '', choice: 'B' }).pick).toBe(1)
})
