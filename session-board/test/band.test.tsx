import { expect, test } from 'claude-code/testing'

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
