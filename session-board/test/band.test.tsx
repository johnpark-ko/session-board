import { expect, test } from 'claude-code/testing'
import { answerText } from '../hooks/band'

const BAND = { plugin: 'session-board', surface: 'desktop', component: 'AbovePrompt' } as const
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10 }

test('입력칸 위 한 줄: 상태와 [지휘판 보기] — 누르면 /session-board:open', async ($, on) => {
  const sent: string[] = []
  on('command.run', (_, e) => {
    sent.push(e.command)
    return { text: '' } as never
  })
  const ui = await $.ui.mount({ ...BAND, props: PROPS })
  expect(JSON.stringify(await ui.find({ type: 'Text' }))).toContain('일하는 중')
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
})

test('답을 Claude 가 읽을 글로', () => {
  const t = answerText({ id: 'x', title: 't', checks: ['가', '나', '다'], marks: ['ok', 'no', null], options: ['A: 하나', 'B: 둘'], pick: 1 })
  expect(t).toBe('1. 가 → 맞음\n2. 나 → 다름\n3. 다 → 안 봄\n고른 것: B: 둘')
})
