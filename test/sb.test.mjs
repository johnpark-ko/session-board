// 세션 지휘판(혼자 도는 플러그인 — 대표 n0668): standalone/session-board/bin/sb.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { entryOf, buildFlows, renderHtml, record, kindOf, labelOf, sysKindOf, mask, docKind, optionsOf, topicKey, serve, readMod, browserCommand } from '../session-board/bin/sb.mjs';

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
  const html = renderHtml([s], { project: 'app', now: T(11) });
  assert.match(html, /로그인 고쳐 줘/); assert.match(html, /✗ 시험: 1 failed/); assert.match(html, /허락·답 기다림/);
  assert.doesNotMatch(html, /https?:\/\//, '인터넷에서 아무것도 안 불러옴');
});

test('글은 HTML 로 새지 않음(지시 글에 태그)', () => {
  const [s] = buildFlows([entryOf({ session_id: 'x', hook_event_name: 'UserPromptSubmit', prompt: '<script>alert(1)</script>' }, T(1))]);
  assert.doesNotMatch(renderHtml([s]), /<script>alert/);
});

test('훅처럼 부르면 폴더에 기록·화면 파일 · Node 하나로(서버 없음)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const run = (args, input) => spawnSync(process.execPath, [SB, ...args], { input: JSON.stringify(input), env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: 'utf8' });
  const st = run(['start'], { session_id: 'abc', hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(st.status, 0); assert.match(st.stdout, /세션 지휘판\] 켜져 있어요/); assert.match(st.stdout, /file:\/\//);
  run(['record'], { session_id: 'abc', hook_event_name: 'UserPromptSubmit', prompt: '안녕' });
  const html = fs.readFileSync(path.join(dir, '.claude', 'session-board', 'board.html'), 'utf8');
  assert.match(html, /안녕/); assert.match(html, /location\.reload/);
  const r = run(['render'], {}); assert.match(r.stdout.trim(), /^file:\/\/.*board\.html$/);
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
  const r = await fetch(u + '/'); assert.equal(r.status, 200); assert.match(await r.text(), /세션 지휘판/);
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
  assert.match(renderHtml([s], { project: 'app', now: T(6) }), /🔔 알림·보고/);
  assert.equal((renderHtml([s], { project: 'app', now: T(6) }).match(/💬 지시/g) || []).length, 2);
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

test('세 칸 화면: 목록 · 흐름/시간표 · 자세히 · 맨 위 띠', () => {
  const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '끝난 일' }), T(1)), entryOf(h('Stop'), T(2)),
    entryOf(h('UserPromptSubmit', { prompt: '하는 일' }), T(3)),
    entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'PASSWORD=hunter2 npm test', description: '시험' } }), T(4)),
    entryOf(h('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b', tool_input: { description: '시험' }, error: '1 failed' }), T(5)),
    entryOf(h('PermissionRequest', { tool_name: 'Bash', tool_input: { description: '빌드 지우기' } }), T(6)),
  ];
  const html = renderHtml(buildFlows(L), { project: 'app', now: T(7) });
  assert.match(html, /class="cols"/); assert.match(html, /class="lst"/); assert.match(html, /class="side"/);
  assert.match(html, /class="banner b-wait"/); assert.match(html, /허락 기다림 — 빌드 지우기/);
  assert.match(html, /class="vtime"/); assert.match(html, /data-v="time"/);
  assert.match(html, /PASSWORD=●●●/); assert.doesNotMatch(html, /hunter2/);
  assert.ok(html.indexOf('하는 일') < html.indexOf('끝난 일'), '하는 중인 지시가 목록 위');
  assert.doesNotMatch(renderHtml(buildFlows(L.slice(0, 2)), { now: T(3) }), /class="banner b-wait"/, '기다리는 것 없으면 기다림 띠 없음');
});

test('문서·시안 기록 · 주제 묶음 · 대화 · 대표 확인 결과 · 타임라인 단추', () => {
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
  const html = renderHtml(buildFlows(L), { project: 'app', now: T(5), mod, mockOptions: { 'docs/design/a.html': ['A: 세 칸'] } });
  assert.match(html, /class="grp" data-g="화면 시안"/, '왼쪽 목록이 주제로 묶임');
  assert.match(html, /data-doc="docs\/design\/a.html"/); assert.match(html, /data-kind="mock"/); assert.match(html, /data-doc="docs\/plan.md"/);
  assert.match(html, /시안 두 개를 만들었어요/, '대화 칸에 Claude 답');
  assert.match(html, /글자 크기/, '대표 확인 결과가 자세히에');
  assert.match(html, /data-v="tl"/); assert.match(html, /class="tld"/);
  assert.match(html, /"docs\/design\/a.html":\["A: 세 칸"\]/);
  assert.doesNotMatch(renderHtml(buildFlows(L), { now: T(5) }), /class="grp"/, '주제가 없으면 묶음 줄 없음');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('도우미: 기록된 문서만 열림 · 시안 고르기는 inbox 에', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-srv-'));
  const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });
  fs.mkdirSync(path.join(dir, 'docs/design'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/design/a.html'), '<meta name="board-options" content="A: 하나|B: 둘"><p>시안</p>');
  fs.writeFileSync(path.join(dir, 'docs/secret.md'), '비밀');
  record(dir, h('UserPromptSubmit', { prompt: '시안' }), T(1));
  record(dir, h('PostToolUse', { tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: path.join(dir, 'docs/design/a.html') } }), T(2));
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await fetch(`${base}/doc?f=docs/design/a.html`); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await fetch(`${base}/doc?f=docs/secret.md`)).status, 404, '기록에 없는 문서는 안 열림');
    assert.equal((await fetch(`${base}/doc?f=../etc/passwd`)).status, 404);
    assert.match(await (await fetch(base + '/')).text(), /"A: 하나","B: 둘"/, '시안 고르기 보기가 화면에');
    assert.equal((await fetch(`${base}/pick`, { method: 'POST', body: JSON.stringify({ file: 'docs/secret.md', option: 'A' }) })).status, 400);
    assert.equal((await fetch(`${base}/pick`, { method: 'POST', body: JSON.stringify({ file: 'docs/design/a.html', option: '아무 말이나 시키기' }) })).status, 400, '시안에 없는 보기는 안 받음');
    assert.equal((await fetch(`${base}/pick`, { method: 'POST', headers: { origin: 'http://evil.example' }, body: JSON.stringify({ file: 'docs/design/a.html', option: 'B: 둘' }) })).status, 403, '다른 페이지에서 온 것은 막음');
    assert.equal((await fetch(`${base}/pick`, { method: 'POST', body: JSON.stringify({ file: 'docs/design/a.html', option: 'B: 둘' }) })).status, 204);
    const inbox = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.equal(inbox.length, 1); assert.equal(inbox[0].option, 'B: 둘'); assert.ok(inbox[0].id);
    assert.deepEqual(readMod(dir), {});
    assert.equal(inbox[0].sid, 's1', '고르기는 그 시안을 쓴 세션에');
    const say = (body, headers = { origin: base }) => fetch(`${base}/say`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await say({ sid: 's1', text: '버튼을 파랗게' })).status, 204);
    assert.equal((await say({ sid: 's1', text: '몰래' }, {})).status, 403, 'Origin 없으면 막음');
    assert.equal((await say({ sid: 's1', text: '몰래' }, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await say({ sid: 'nobody', text: '아무' })).status, 400, '모르는 세션은 안 받음');
    assert.equal((await say({ sid: 's1', text: '   ' })).status, 400);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.deepEqual(box.slice(-1).map((x) => [x.kind, x.sid, x.text]), [['say', 's1', '버튼을 파랗게']]);
    assert.match(await (await fetch(base + '/')).text(), /id="saytext"/, '대화 입력칸이 화면에');
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('지휘판 보기 → 기본 브라우저(맥·윈도우·리눅스) · 우리 주소만', () => {
  const u = 'http://127.0.0.1:7712/';
  assert.deepEqual(browserCommand(u, 'darwin'), ['open', [u]]);
  assert.deepEqual(browserCommand(u, 'win32'), ['rundll32', ['url.dll,FileProtocolHandler', u]]);
  assert.deepEqual(browserCommand(u, 'linux'), ['xdg-open', [u]]);
  assert.throws(() => browserCommand('https://evil.example/', 'darwin'));
  assert.throws(() => browserCommand('http://127.0.0.1:7712/ & calc', 'win32'));
});
