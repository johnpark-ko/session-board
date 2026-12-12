// 세션 지휘판(혼자 도는 플러그인 — 대표 n0668): standalone/session-board/bin/sb.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { entryOf, buildFlows, record, kindOf, labelOf, sysKindOf, mask, docKind, optionsOf, topicKey, serve, readMod, browserCommand } from '../session-board/bin/sb.mjs';
import { stateOf } from '../session-board/bin/command-api.mjs';

const SB = fileURLToPath(new URL('../session-board/bin/sb.mjs', import.meta.url));
const T = (i) => `2026-12-12T03:00:${String(i).padStart(2, '0')}.000Z`;

test('도구 종류·한 줄 이름', () => {
  assert.equal(kindOf('Read'), 'read'); assert.equal(kindOf('Edit'), 'edit'); assert.equal(kindOf('Bash'), 'run'); assert.equal(kindOf('Agent'), 'team'); assert.equal(kindOf('mcp__x__y'), 'tool');
  assert.equal(labelOf('Read', { file_path: 'C:\\work\\app\\main.js' }), 'main.js'); // 윈도우 경로도
  assert.equal(labelOf('Bash', { command: 'ls', description: '목록 보기' }), '목록 보기');
});

test('지시 하나 = 흐름 하나 · 같은 종류는 한 칸 · 실패·기다림·끝', () => {
  const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '로그인 고쳐 줘' }), T(1)),
    entryOf(h('PreToolUse', { tool_name: 'Read', tool_input: { file_path: '/a/b.js' } }), T(2)),
    entryOf(h('PostToolUse', { tool_name: 'Read', tool_input: { file_path: '/a/b.js' } }), T(3)),
    entryOf(h('PreToolUse', { tool_name: 'Grep', tool_input: { pattern: 'login' } }), T(4)),
    entryOf(h('PostToolUse', { tool_name: 'Grep', tool_input: { pattern: 'login' } }), T(5)),
    entryOf(h('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test', description: '시험' } }), T(6)),
    entryOf(h('PostToolUseFailure', { tool_name: 'Bash', tool_input: { description: '시험' }, error: '1 failed' }), T(7)),
    entryOf(h('Stop'), T(8)),
    entryOf(h('UserPromptSubmit', { prompt: '다음' }), T(9)),
    entryOf(h('Notification', { message: '허락이 필요해요' }), T(10)),
  ];
  const [s] = buildFlows(L);
  assert.equal(s.flows.length, 2);
  const [a, b] = s.flows;
  assert.deepEqual(a.nodes.map((n) => [n.kind, n.count]), [['read', 2], ['run', 1]]);
  assert.match(a.nodes[1].errors[0], /1 failed/); assert.ok(a.done);
  assert.equal(b.done, null); assert.equal(b.waiting, '허락이 필요해요');
});

test('훅처럼 부르면 폴더에 기록 · Node 하나로', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const run = (args, input) => spawnSync(process.execPath, [SB, ...args], { input: JSON.stringify(input), env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8' });
  const st = run(['start'], { session_id: 'abc', hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(st.status, 0); assert.match(st.stdout, /세션 지휘판\] 켜져 있어요/); assert.match(st.stdout, /sb\.mjs" open/);
  run(['record'], { session_id: 'abc', hook_event_name: 'UserPromptSubmit', prompt: '안녕' });
  const lines = fs.readFileSync(path.join(dir, '.claude', 'session-board', 'events.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.equal(lines.at(-1).text, '안녕');
  assert.ok(!fs.existsSync(path.join(dir, '.claude', 'session-board', 'board.html')), '옛 세 칸 화면 파일은 안 만듦(대표 q25 A)');
  assert.equal(record(dir, { hook_event_name: 'Unknown' }), null);
});

test('플러그인 파일: 훅 JSON · Node 없을 때 설치 한 줄 · 명령', () => {
  const root = path.dirname(path.dirname(SB));
  const hooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.match(hooks.SessionStart[0].hooks[0].command, /command -v node[\s\S]*winget install OpenJS\.NodeJS\.LTS/);
  for (const ev of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']) assert.match(hooks[ev][0].hooks[0].command, /\|\| true$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).name, 'session-board');
  assert.match(fs.readFileSync(path.join(root, 'commands', 'open.md'), 'utf8'), /sb\.mjs" open/);
});

test('보기 도우미: 이 컴퓨터 안에서만 화면 한 장 · 다른 길은 404 · 같은 폴더면 같은 번호', async () => {
  const { serve, portOf, ensureServer } = await import('../session-board/bin/sb.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  assert.equal(portOf(dir), portOf(dir)); assert.ok(portOf(dir) >= 7700 && portOf(dir) < 7800);
  const srv = await serve(dir, { port: 0, idleMs: 60000 });
  const { address, port } = srv.address();
  assert.equal(address, '127.0.0.1');
  const u = `http://127.0.0.1:${port}`;
  const r = await fetch(u + '/', { redirect: 'manual' }); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/command/', '화면은 지휘판 화면 하나');
  assert.equal((await fetch(u + '/../etc/passwd')).status, 404);
  assert.equal((await fetch(u + '/events.jsonl')).status, 404, '기록 파일은 안 줌');
  assert.equal(await ensureServer(dir, { port, spawnIt: false }), `${u}/`, '켜진 도우미는 그대로 씀');
  assert.equal(await ensureServer(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-')), { port, spawnIt: false }), null, '다른 폴더 도우미는 안 씀');
  await new Promise((ok) => srv.close(ok));
});

test('알림·보조 세션 보고·슬래시 명령은 지시로 세지 않음 — 지금 흐름에 한 칸', () => {
  assert.equal(sysKindOf('<task-notification>\n<task-id>a1</task-id>'), '할 일 알림');
  assert.equal(sysKindOf('<agent-message from="x">끝났어요'), '보조 세션 보고');
  assert.equal(sysKindOf('  <system-reminder>알림</system-reminder>'), '시스템 알림');
  assert.equal(sysKindOf('<command-message>open</command-message>'), '명령');
  assert.equal(sysKindOf('로그인 고쳐 줘 <system-reminder>'), '', '사람 말 안의 글자는 그대로 지시');
  assert.equal(sysKindOf('<div>이거 고쳐</div>'), '', '모르는 표는 지시');
  const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '<task-notification>앞</task-notification>' }), T(0)),
    entryOf(h('UserPromptSubmit', { prompt: '로그인 고쳐 줘' }), T(1)),
    entryOf(h('PreToolUse', { tool_name: 'Agent', tool_input: { description: '찾기' } }), T(2)),
    entryOf(h('Stop'), T(3)),
    entryOf(h('UserPromptSubmit', { prompt: '<task-notification>\n<status>completed</status>' }), T(4)),
    entryOf(h('UserPromptSubmit', { prompt: '<agent-message from="a">보고</agent-message>' }), T(5)),
  ];
  assert.equal(L[4].sys, '할 일 알림'); assert.ok(L[4].text.length <= 160);
  const [s] = buildFlows(L);
  assert.deepEqual(s.flows.map((f) => f.text), ['(지시 전 일)', '로그인 고쳐 줘'], '알림으로 새 흐름이 안 열림');
  const f = s.flows[1];
  assert.equal(f.done, null, '알림이 오면 그 흐름이 다시 일함');
  assert.deepEqual(f.nodes.map((n) => [n.kind, n.count]), [['team', 1], ['sys', 2]]);
  assert.deepEqual(f.nodes[1].labels, ['할 일 알림', '보조 세션 보고']);
});

test('비밀처럼 보이는 글은 가림', () => {
  assert.equal(mask('curl -H "Authorization: Bearer abc.def"'), 'curl -H "Authorization: Bearer ●●●"');
  assert.match(mask('API_KEY=sk-live-1234567890abcdef npm start'), /API_KEY=●●●/);
  assert.equal(mask('git push origin main'), 'git push origin main');
  const e = entryOf({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'TOKEN=abcdef123 ./deploy.sh', description: '배포' } }, T(1));
  assert.equal(e.label, '배포'); assert.match(e.cmd, /TOKEN=●●●/); assert.doesNotMatch(e.cmd, /abcdef123/);
});

test('팀 곁가지 · 할 일 · 허락 기다림 · 바뀐 파일 · 칸 자세히', () => {
  const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '로그인 고쳐 줘' }), T(1)),
    entryOf(h('TaskCreated', { task_id: 't1', task_subject: '원인 찾기' }), T(2)),
    entryOf(h('TaskCreated', { task_id: 't2', task_subject: '고치기' }), T(2)),
    entryOf(h('SubagentStart', { agent_id: 'ag1', agent_type: 'Explore' }), T(3)),
    entryOf(h('PreToolUse', { agent_id: 'ag1', tool_name: 'Grep', tool_input: { pattern: 'login' } }), T(4)),
    entryOf(h('PostToolUse', { agent_id: 'ag1', tool_name: 'Grep', tool_input: { pattern: 'login' } }), T(5)),
    entryOf(h('SubagentStop', { agent_id: 'ag1', agent_type: 'Explore' }), T(6)),
    entryOf(h('TaskCompleted', { task_id: 't1', task_subject: '원인 찾기' }), T(7)),
    entryOf(h('PreToolUse', { tool_name: 'Edit', tool_use_id: 'u1', tool_input: { file_path: '/x/src/login.js' } }), T(8)),
    entryOf(h('PostToolUse', { tool_name: 'Edit', tool_use_id: 'u1', tool_input: { file_path: '/x/src/login.js' }, duration_ms: 40 }), T(9)),
    entryOf(h('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf build', description: '빌드 지우기' } }), T(10)),
  ];
  const f = buildFlows(L)[0].flows[0];
  assert.deepEqual(f.team.map((t) => [t.type, t.count, !!t.end]), [['Explore', 1, true]]);
  assert.deepEqual(f.nodes.map((n) => n.kind), ['edit'], '팀 안 도구는 본 흐름 칸에 안 들어감');
  assert.deepEqual(f.tasks.map((t) => [t.subject, t.done]), [['원인 찾기', true], ['고치기', false]]);
  assert.deepEqual(f.files, ['login.js'], '파일 이름만(경로 없이)');
  assert.equal(f.nodes[0].items[0].ms, 40);
  assert.match(f.waiting, /허락 기다림 — 빌드 지우기/);
  const g = buildFlows([...L, entryOf(h('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }), T(11))])[0].flows[0];
  assert.equal(g.waiting, null, '허락 뒤 일이 이어지면 기다림이 풀림');
});

test('문서·시안 기록 · 주제 · 대화 · 대표 확인 결과 → 지휘판 자료', () => {
  assert.equal(docKind('docs/design/a.html'), 'mock'); assert.equal(docKind('docs/a.md'), 'doc'); assert.equal(docKind('../x.md'), ''); assert.equal(docKind('src/a.js'), '');
  assert.deepEqual(optionsOf('<meta name="board-options" content="A: 세 칸 | B: 두 칸">'), ['A: 세 칸', 'B: 두 칸']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-doc-'));
  const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });
  record(dir, h('UserPromptSubmit', { prompt: '화면 시안 만들어 줘' }), T(1));
  for (const ev of ['PreToolUse', 'PostToolUse']) record(dir, h(ev, { tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: path.join(dir, 'docs/design/a.html') } }), T(2));
  for (const ev of ['PreToolUse', 'PostToolUse']) record(dir, h(ev, { tool_name: 'Write', tool_use_id: 'w2', tool_input: { file_path: path.join(dir, 'docs/plan.md') } }), T(3));
  record(dir, h('Stop', { last_assistant_message: '시안 두 개를 만들었어요.' }), T(4));
  const L = fs.readFileSync(path.join(dir, '.claude/session-board/events.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  const f = buildFlows(L)[0].flows[0];
  assert.deepEqual(f.docs.map((d) => [d.path, d.kind]), [['docs/design/a.html', 'mock'], ['docs/plan.md', 'doc']]);
  assert.equal(f.reply, '시안 두 개를 만들었어요.');
  const mod = { topics: { [topicKey('화면 시안 만들어 줘')]: '화면 시안' }, asks: [{ ts: T(3), title: '올릴까요', checks: ['글자 크기'], marks: ['ok'], options: ['A: 올리기'], pick: 0, answer: 'A' }] };
  const st = stateOf(buildFlows(L), { project: 'app', mod, now: T(5) });
  assert.equal(st.flows[0].flow, '[화면 시안] 화면 시안 만들어 줘', '자동 분류 주제가 흐름 이름 앞에');
  assert.equal(st.flows[0].steps.find((x) => x.mocks)?.mocks[0].mock, 'docs/design/a.html');
  assert.equal(st.flows[0].steps.find((x) => x.docs)?.docs[0].refs[0], 'docs/plan.md');
  assert.equal(st.notes[0].answer.text, '시안 두 개를 만들었어요.', '대화에 Claude 답');
  assert.equal(st.questions[0].title, '올릴까요'); assert.match(st.questions[0].detail, /글자 크기/, '대표 확인 결과');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('지휘판 보기 → 기본 브라우저(맥·윈도우·리눅스) · 우리 주소만', () => {
  const u = 'http://127.0.0.1:7712/command/';
  assert.deepEqual(browserCommand(u, 'darwin'), ['open', [u]]);
  assert.deepEqual(browserCommand(u, 'win32'), ['rundll32', ['url.dll,FileProtocolHandler', u]]);
  assert.deepEqual(browserCommand(u, 'linux'), ['xdg-open', [u]]);
  assert.throws(() => browserCommand('https://evil.example/', 'darwin'));
  assert.throws(() => browserCommand('http://127.0.0.1:7712/command/ & calc', 'win32'));
  assert.throws(() => browserCommand('http://127.0.0.1:7712/', 'darwin'), '옛 세 칸 주소는 없음');
});
