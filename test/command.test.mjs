// 지휘판 화면 그대로(대표 n0015 · q21 B · n0017): 세션 기록 → 지휘판 자료 모양 · /command/ 길
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { entryOf, buildFlows, record, serve, docKind, page } from '../session-board/bin/sb.mjs';
import { stateOf, projectsOf, emptyOf } from '../session-board/bin/command-api.mjs';

const T = (i) => `2026-12-12T03:00:${String(i).padStart(2, '0')}.000Z`;
const h = (ev, x = {}) => ({ session_id: 's1', hook_event_name: ev, ...x });

test('세션 기록 → 지휘판 흐름: 지시 → 일 칸 → 팀 곁가지 → 끝', () => {
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '로그인 고쳐 줘' }), T(1)),
    entryOf(h('PreToolUse', { tool_name: 'Edit', tool_use_id: 'e', tool_input: { file_path: '/p/a.js' } }), T(2)),
    entryOf(h('PostToolUse', { tool_name: 'Edit', tool_use_id: 'e', tool_input: { file_path: '/p/a.js' } }), T(3)),
    entryOf(h('SubagentStart', { agent_id: 'g', agent_type: 'Explore' }), T(4)),
    entryOf(h('SubagentStop', { agent_id: 'g', agent_type: 'Explore' }), T(5)),
    entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'npm test', description: '시험' } }), T(6)),
    entryOf(h('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b', tool_input: { description: '시험' }, error: '1 failed' }), T(7)),
    entryOf(h('Stop', { last_assistant_message: '고쳤어요' }), T(8)),
  ];
  const st = stateOf(buildFlows(L), { project: 'app', mod: { asks: [{ ts: T(6), title: '확인', checks: ['빨간 글'], marks: ['ok'], options: ['A: 예'], pick: 0, answer: '1 맞음' }] }, now: T(9) });
  assert.equal(st.project.id, 'app');
  const f = st.flows[0];
  assert.equal(f.ask, '로그인 고쳐 줘'); assert.equal(f.status, 'done', 'Claude 가 답을 마쳤으면 끝 — 중간 실패로 전체 실패 아님(대표 n0031 ③)');
  assert.deepEqual(f.steps.map((s) => s.role), ['directive', 'team', 'ceo'], '기본: 단계 정보도 만든 문서도 없으면 빈 \'✓ 작업\' 칸 없음(대표 n0048) · 도구 칸 없음(대표 n0034)');
  assert.ok(!JSON.stringify(f.steps).match(/Bash|Edit|mcp__|Explore|npm test/), '기본 화면에 도구 이름·명령·종류 이름 없음');
  const fd = stateOf(buildFlows(L), { project: 'app', dev: true, now: T(9) }).flows[0]; // 자세히(개발용)
  assert.deepEqual(fd.steps.map((s) => s.role), ['directive', 'lead', 'lead', 'team', 'ceo']);
  assert.equal(fd.steps[2].status, 'failed'); assert.equal(fd.steps[2].toolFails, 1);
  assert.equal(f.steps.at(-1).title, '고쳤어요');
  assert.ok(f.edges.some((e) => e.from === 's1' && e.to === f.steps.find((x) => x.role === 'team').id), '팀은 지시에서 갈라짐');
  assert.equal(st.questions[0].title, '확인'); assert.equal(st.answers[st.questions[0].id].choice, 'A: 예');
  assert.equal(st.notes[0].text, '로그인 고쳐 줘'); assert.equal(st.notes[0].answer.text, '고쳤어요');
  // 화면은 흐름 번호로 찾음(대표 n0018): 말·답·물음 모두 f.id · 답 있는 말은 '끝 · Claude 답' 칸에
  assert.equal(st.notes[0].flow, f.id); assert.equal(st.notes[0].step, f.steps.at(-1).id);
  assert.equal(st.noteAnswers[st.notes[0].id].flow, f.id);
  assert.equal(st.questions[0].node.flow, f.id); assert.equal(st.questions[0].flow, f.id);
  assert.equal(projectsOf(st).projects[0].id, 'app');
  assert.deepEqual(emptyOf('permissions', 'app').pending, []);
});

test('기다리는 흐름: 내 차례 · 아직 답 없는 말은 지시 칸에', () => {
  const L = [entryOf(h('UserPromptSubmit', { prompt: '지워도 돼?' }), T(1)), entryOf(h('PermissionRequest', { tool_name: 'Bash' }), T(2))].filter(Boolean);
  const st = stateOf(buildFlows(L), { project: 'app', now: T(3) });
  const f = st.flows[0];
  assert.equal(st.notes[0].flow, f.id); assert.equal(st.notes[0].step, 's1');
  for (const w of st.ceo.waiting) assert.equal(w.flow, f.id);
});

test('도우미 /command/: 화면 파일 · 자료 · 시안 · 지휘판에서 쓴 말은 그 세션 우편함에', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cmd-'));
  const cmd = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cmd-ui-'));
  fs.writeFileSync(path.join(cmd, 'index.html'), '<!doctype html><head><title>지휘판</title></head>');
  fs.mkdirSync(path.join(dir, 'docs/design'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/design/a.html'), '<meta name="board-options" content="A: 하나|B: 둘"><p>시안</p>');
  fs.writeFileSync(path.join(dir, 'secret.md'), '비밀');
  record(dir, h('UserPromptSubmit', { prompt: '시안 만들어 줘' }), T(1));
  for (const ev of ['PreToolUse', 'PostToolUse']) record(dir, h(ev, { tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: path.join(dir, 'docs/design/a.html') } }), T(2));
  const old = process.env.SB_COMMAND_DIR; process.env.SB_COMMAND_DIR = cmd;
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const idx = await (await fetch(base + '/command/')).text();
    assert.match(idx, /<title>지휘판/); assert.match(idx, /<style id="sb-fit">/, '좁은 화면 손질(대표 n0019 ⑤)');
    assert.equal((await fetch(base + '/command/../../secret.md')).status, 404);
    assert.equal((await fetch(base + '/command/%2e%2e/%2e%2e/secret.md')).status, 404, '화면 폴더 밖으로 못 나감');
    const st = await (await fetch(base + '/command/api/state?project=x')).json();
    assert.equal(st.flows[0].ask, '시안 만들어 줘');
    assert.equal(st.flows[0].steps[1].mocks[0].mock, 'docs/design/a.html', '시안이 쓴 칸에 걸림');
    const ms = await (await fetch(base + '/command/api/mockups')).json();
    assert.deepEqual(ms.mockups[0].options.map((o) => o.key), ['A', 'B']);
    const mr = await fetch(base + '/command/mockup/x/' + encodeURIComponent('docs/design/a.html'));
    assert.equal(mr.status, 200); assert.match(mr.headers.get('content-security-policy'), /^sandbox allow-scripts;/, '시안 안 프로그램은 샌드박스(대표 n0019 ③)');
    assert.equal((await fetch(base + '/command/doc/x/secret.md')).status, 404, '기록에 없는 문서는 안 열림');
    const note = (body, headers = { origin: base, 'content-type': 'application/json' }) => fetch(base + '/command/api/note?project=x', { method: 'POST', headers, body: JSON.stringify(body) });
    const r = await note({ flow: st.flows[0].id, text: '파란색으로' });
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /json/);
    assert.equal((await note({ text: '몰래' }, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await note({ text: 'Origin 없음' }, { 'content-type': 'application/json' })).status, 403, 'Origin 없는 것도 안 받음');
    assert.equal((await note({ text: '문서 안에서' }, { origin: 'null', 'content-type': 'application/json' })).status, 403, '샌드박스 문서(null)도 안 받음');
    // 첨부(대표 n0019 ④): 올리면 이름 · 말과 함께 보내면 Claude 에게 파일 위치로
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    const upr = await fetch(base + '/command/api/upload?project=x', { method: 'POST', headers: { origin: base, 'content-type': 'image/png' }, body: png });
    const { name } = await upr.json(); assert.match(name, /\.png$/);
    assert.equal((await fetch(base + '/command/api/upload?project=x', { method: 'POST', headers: { origin: base, 'content-type': 'text/html' }, body: '<script>' })).status, 415);
    assert.equal((await fetch(base + '/command/api/upload/' + name)).status, 200);
    assert.equal((await fetch(base + '/command/api/upload/' + encodeURIComponent('../events.jsonl'))).status, 404);
    assert.equal((await note({ flow: st.flows[0].id, text: '이 그림처럼', images: [name, '../../x.png'] })).status, 200);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.deepEqual(box.map((x) => [x.kind, x.sid]), [['say', 's1'], ['say', 's1']]);
    assert.equal(box[0].text, '파란색으로');
    assert.match(box[1].text, /^이 그림처럼\n\n\[지휘판에서 붙인 파일 1개/); assert.ok(box[1].text.endsWith(path.join(dir, '.claude/session-board/uploads', name)), '붙인 파일 위치 · 이상한 이름은 버림');
    // 대표 n0682: 긴 지시(글자 제한 없음 · 10만 자) · 글 파일(txt·md) 첨부 — 바른 UTF-8 이고 NUL 없을 때만 · 보여 줄 때는 글로만
    const up = (type, body) => fetch(base + '/command/api/upload?project=x', { method: 'POST', headers: { origin: base, 'content-type': type }, body });
    const long = '가'.repeat(50000);
    assert.equal((await note({ flow: st.flows[0].id, text: long })).status, 200, '5만 자 지시도 받음');
    assert.equal((await note({ flow: st.flows[0].id, text: 'x'.repeat(100001) })).status, 400, '10만 자 넘으면 안 받음');
    const md = await up('text/markdown; charset=utf-8', '# 메모\n- 하나'); assert.equal(md.status, 200); const mdName = (await md.json()).name; assert.match(mdName, /\.md$/);
    const txt = await up('text/plain', '그냥 글'); assert.equal(txt.status, 200); assert.match((await txt.json()).name, /\.txt$/);
    assert.equal((await up('text/plain', Buffer.from([0x61, 0x00, 0x62]))).status, 415, 'NUL 이 든 것은 글이 아님');
    assert.equal((await up('text/markdown', Buffer.from([0xff, 0xfe, 0x41]))).status, 415, '바른 UTF-8 이 아니면 안 받음');
    const shown = await fetch(base + '/command/api/upload/' + mdName);
    assert.equal(shown.headers.get('content-type'), 'text/plain; charset=utf-8'); assert.equal(shown.headers.get('x-content-type-options'), 'nosniff'); assert.equal(await shown.text(), '# 메모\n- 하나');
    assert.equal((await note({ flow: st.flows[0].id, text: '이 메모대로', images: [mdName] })).status, 200);
    const box2 = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.equal(box2.find((x) => x.text.length > 40000).text, long, '긴 지시는 자르지 않고 그대로');
    assert.ok(box2.at(-1).text.endsWith(path.join(dir, '.claude/session-board/uploads', mdName)), '글 파일도 위치로 전함');
    assert.deepEqual((await (await fetch(base + '/command/api/permissions')).json()).pending, []);
  } finally {
    srv.close(); if (old === undefined) delete process.env.SB_COMMAND_DIR; else process.env.SB_COMMAND_DIR = old;
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(cmd, { recursive: true, force: true });
  }
});

// 대표 q212 A: ① Host 머리 확인 · ② 성공인 척 안 함(답·흐름 끝내기는 세션에게 · 나머지는 501) · ③ 번호가 쓰는 중이면 다음 번호 · 쓴 번호 기억
test('도우미: Host 가 이 주소가 아니면 403 (DNS 리바인딩 막기)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-host-'));
  const srv = await serve(dir, { port: 0 }); const port = srv.address().port;
  const get = (host) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: '/command/api/state', headers: { host } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));
  try {
    assert.equal(await get(`evil.example:${port}`), 403, '다른 이름으로 이 번호를 가리켜도 못 읽음');
    assert.equal(await get('127.0.0.1:1'), 403, '번호가 달라도 안 됨');
    assert.equal(await get(`127.0.0.1:${port}`), 200);
    assert.equal(await get(`localhost:${port}`), 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/sb-ping`)).status, 200);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('도우미: 답·흐름 끝내기는 그 세션에게 말로 · 못 하는 일은 501 과 까닭', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-post-'));
  record(dir, h('UserPromptSubmit', { prompt: '고쳐 줘' }), T(1));
  fs.writeFileSync(path.join(dir, '.claude/session-board/mod.json'), JSON.stringify({ asks: [{ ts: T(2), title: '어느 색?', checks: [], options: ['A: 빨강', 'B: 파랑'] }] }));
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (k, body) => fetch(`${base}/command/api/${k}?project=x`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const st = await (await fetch(base + '/command/api/state')).json();
    assert.equal((await post('answer', { id: st.questions[0].id, choice: 'B: 파랑', memo: '진하게' })).status, 200);
    assert.equal((await post('answer', { id: 'q99', choice: 'A' })).status, 404);
    assert.equal((await post('flow-close', { flow: st.flows[0].id })).status, 200);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.deepEqual(box.map((x) => x.sid), ['s1', 's1']);
    assert.match(box[0].text, /어느 색\?\n고른 것: B: 파랑\n메모: 진하게/); assert.match(box[1].text, /흐름을 끝내 주세요/);
    for (const k of ['flow-keyword', 'question-close', 'session-restart', 'usage-refresh', 'zzz']) {
      const r = await post(k, {}); assert.equal(r.status, 501, k); assert.ok((await r.json()).error, k + ' 까닭');
    }
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('도우미 번호: 쓰는 중이면 다음 번호 · 쓴 번호를 적어 다음에 먼저 씀', async () => {
  const { portOf, hashPort, nextPort, portFile, ensureServer } = await import('../session-board/bin/sb.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-port-'));
  assert.equal(portOf(dir), hashPort(dir), '적힌 번호가 없으면 늘 같은 번호');
  assert.equal(nextPort(7799, 1), 7700, '끝 다음은 처음');
  // 이 컴퓨터에서 이미 쓰는 번호(다른 도우미 등)와 겹치지 않게: 비어 있는 번호 하나를 잡아 '쓰는 중'으로 만들고 그 번호부터 켬
  const tryListen = (srv, p) => new Promise((ok) => { srv.once('error', () => ok(false)); srv.listen(p, '127.0.0.1', () => ok(true)); });
  const busy = http.createServer(); let first = 0;
  for (let p = 7700; p <= 7799 && !first; p++) if (await tryListen(busy, p)) first = p;
  assert.ok(first, '7700~7799 에 빈 번호가 하나는 있어야 시험할 수 있어요');
  let srv;
  try {
    srv = await serve(dir, { port: first, idleMs: 60000 });
    const p = srv.address().port; assert.notEqual(p, first, '쓰는 중인 번호는 건너뜀'); assert.ok(p >= 7700 && p <= 7799);
    assert.equal(fs.readFileSync(portFile(dir), 'utf8'), String(p)); assert.equal(portOf(dir), p, '쓴 번호를 다음에 먼저');
    assert.equal(await ensureServer(dir, { spawnIt: false }), `http://127.0.0.1:${p}/`, '옮긴 번호에서도 찾음');
  } finally { srv?.close(); busy.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 대표 n0047: 업데이트 뒤 예전 판 도우미가 남아 예전 화면이 나오던 것 — 판 번호도 비교해 다르면 끄고 새로
test('대표 n0047: 도우미 판 번호 — 같은 폴더라도 판이 다르면 예전 도우미를 끔 · 남의 부탁으로는 안 꺼짐', async () => {
  const { parsePing, ensureServer, VERSION } = await import('../session-board/bin/sb.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ver-'));
  assert.equal(parsePing('session-board ' + path.resolve(dir), dir).version, '', '0.9.0 이전 답은 판 번호 없음');
  assert.deepEqual(parsePing(`session-board ${path.resolve(dir)}\nv=1.2.3\npid=42`, dir), { version: '1.2.3', pid: 42 });
  assert.equal(parsePing('session-board /somewhere/else', dir), null, '다른 폴더 도우미는 모른 척');
  let srv;
  try {
    srv = await serve(dir, { idleMs: 60000 }); const p = srv.address().port;
    assert.match(await (await fetch(`http://127.0.0.1:${p}/sb-ping`)).text(), new RegExp(`\\nv=${VERSION.replace(/\./g, '\\.')}\\n`));
    assert.equal(await ensureServer(dir, { spawnIt: false }), `http://127.0.0.1:${p}/`, '같은 판이면 그대로 씀');
    assert.equal((await fetch(`http://127.0.0.1:${p}/sb-quit`, { method: 'POST' })).status, 404, '열쇠 없는 끄기 부탁은 안 받음');
    assert.equal(await ensureServer(dir, { spawnIt: false, version: '99.0.0' }), null, '판이 다르면 쓰지 않음');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(srv.listening, false, '예전 판 도우미는 꺼짐');
    assert.match(fs.readFileSync(path.join(dir, '.claude/session-board/helper.log'), 'utf8'), /새 판이 부탁/);
  } finally { srv?.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('대표 n0047: 결과·문서에 수정 요청 단추 — 무엇에 대한 요청인지 붙여 보냄', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-'));
  const cmd = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-ui-'));
  fs.writeFileSync(path.join(cmd, 'index.html'), '<!doctype html><head></head><body></body>');
  let srv; const old = process.env.SB_COMMAND_DIR; process.env.SB_COMMAND_DIR = cmd;
  try {
    srv = await serve(dir, { idleMs: 60000 }); const p = srv.address().port;
    const html = await (await fetch(`http://127.0.0.1:${p}/command/`)).text();
    assert.match(html, /id="sb-fix"/); assert.match(html, /✏️ 수정 요청 — "\+f\.dataset\.what/, '무엇에 대한 요청인지 글 앞에');
    assert.match(html, /kind:"문서"/); assert.match(html, /kind:"결과"/);
  } finally { if (old === undefined) delete process.env.SB_COMMAND_DIR; else process.env.SB_COMMAND_DIR = old; srv?.close(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(cmd, { recursive: true, force: true }); }
});

// 대표 q29 A(0.7.0): 이 컴퓨터에서 될 수 있는 것은 다 — 열린 물음 · 다시 분류·옮기기 · 허락 기다림 · 보기 설정 · 모니터링 · 위 막대 · 일지
test('0.7.0: 열린 물음 · 다시 분류·옮기기 · 허락 기다림 · 보기 설정 · 모니터링 · 위 막대 · 일지', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-070-'));
  const cmd = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-070-ui-'));
  fs.writeFileSync(path.join(cmd, 'index.html'), '<!doctype html><head></head>');
  fs.mkdirSync(path.join(cmd, 'assets')); fs.writeFileSync(path.join(cmd, 'assets/a.js'), 'x="🖥️ 맥 mini"');
  record(dir, h('UserPromptSubmit', { prompt: '첫 일' }), T(1)); record(dir, h('Stop', { last_assistant_message: '끝' }), T(2));
  record(dir, h('UserPromptSubmit', { prompt: '지우기 해 줘' }), T(3));
  record(dir, h('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }), new Date().toISOString());
  fs.writeFileSync(path.join(dir, '.claude/session-board/mod.json'), JSON.stringify({ open: { id: 'toolu_1', ts: T(4), title: '어느 쪽?', checks: [], options: ['A: 왼쪽', 'B: 오른쪽'] } }));
  const old = process.env.SB_COMMAND_DIR; process.env.SB_COMMAND_DIR = cmd;
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (k, body) => fetch(`${base}/command/api/${k}?project=x`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const state = async () => (await fetch(base + '/command/api/state')).json();
  try {
    let st = await state();
    const q = st.questions.find((x) => x.status === 'open'); assert.ok(q, '기다리는 물음은 열림으로'); assert.equal(q.title, '어느 쪽?');
    assert.equal((await post('answer', { id: q.id, choice: 'B: 오른쪽' })).status, 200);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.deepEqual(box.at(-1), { ...box.at(-1), kind: 'answer', ask: 'toolu_1', choice: 'B: 오른쪽' }, '그 옆 칸으로 바로');
    // 다시 분류 · 옮기기: 말 없이 와도 400 아님
    const n = st.notes.find((x) => x.text === '첫 일');
    assert.equal((await post('note', { retriage: n.id, keyword: '#로그인' })).status, 200);
    assert.equal((await post('note', { move: n.id, label: '지시' })).status, 200);
    assert.equal((await post('note', { move: 'n9999', label: '지시' })).status, 404);
    st = await state(); const f1 = st.flows.find((x) => x.ask === '첫 일');
    assert.match(f1.flow, /^\[로그인\] /); assert.equal(st.notes.find((x) => x.flow === f1.id).step, 's1', '옮긴 칸에');
    // 허락 기다림(보기만 · 입력은 가린 한 줄)
    const pm = await (await fetch(base + '/command/api/permissions')).json();
    assert.equal(pm.pending.length, 1); assert.equal(pm.pending[0].tool_name, '명령 실행', '기본: 도구 이름 대신 쉬운 말(대표 n0034)');
    assert.equal((await (await fetch(base + '/command/api/projects')).json()).projects[0].perm, 1);
    // 보기 설정: 도우미에 남아 다른 브라우저에서도
    assert.equal((await post('ui-view', { at: T(5), view: 'flow', tab: { a: 1 } })).status, 200);
    assert.deepEqual((await (await fetch(base + '/command/api/ui-view')).json()).tab, { a: 1 });
    // 모니터링: 이 컴퓨터 것
    const host = await (await fetch(base + '/command/api/host')).json();
    assert.ok(host.spec.cores > 0); assert.ok(host.now.memPct >= 0 && host.now.memPct <= 100); assert.ok(host.at);
    const sv = await (await fetch(base + '/command/api/servers')).json(); assert.equal(sv.list[0].scope, 'mac'); assert.equal(sv.list[0].status, 'ok');
    assert.match(await (await fetch(base + '/command/assets/a.js')).text(), /이 컴퓨터/, '맥 mini → 이 컴퓨터');
    // 위 막대: 프로젝트 고르기·더하기 숨기고 이 프로젝트 이름만
    const idx = await (await fetch(base + '/command/')).text();
    assert.match(idx, /header \.proj select\{display:none!important\}/); assert.match(idx, new RegExp(`content:"세션 지휘판 · ${path.basename(dir)}"`));
    // 일지: 켬이 적힘
    assert.match(fs.readFileSync(path.join(dir, '.claude/session-board/helper.log'), 'utf8'), /켬 — 127\.0\.0\.1:/);
  } finally {
    srv.close(); if (old === undefined) delete process.env.SB_COMMAND_DIR; else process.env.SB_COMMAND_DIR = old;
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(cmd, { recursive: true, force: true });
  }
});

test('복사본 맞추기 도구: dist 를 통째로 바꿔 넣고 NOTICE.md 판 번호를 새로', async () => {
  const { syncCommand } = await import('../tools/sync-command.mjs');
  const from = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-sync-from-')), to = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-sync-to-'));
  try {
    fs.mkdirSync(path.join(from, 'dist/assets'), { recursive: true });
    fs.writeFileSync(path.join(from, 'dist/index.html'), 'new'); fs.writeFileSync(path.join(from, 'dist/assets/b.js'), 'b');
    fs.writeFileSync(path.join(to, 'NOTICE.md'), '— 판 9eb2862 에서 가져옴(2026-12-12).'); fs.writeFileSync(path.join(to, 'old.js'), 'old');
    assert.equal(syncCommand(from, to, { rev: 'abc1234', date: '2026-12-13' }), 2);
    assert.ok(!fs.existsSync(path.join(to, 'old.js')), '옛 파일은 지움');
    assert.equal(fs.readFileSync(path.join(to, 'assets/b.js'), 'utf8'), 'b');
    assert.match(fs.readFileSync(path.join(to, 'NOTICE.md'), 'utf8'), /판 abc1234 에서 가져옴\(2026-12-13\)/);
    assert.throws(() => syncCommand(to, from), /npm run build/);
  } finally { fs.rmSync(from, { recursive: true, force: true }); fs.rmSync(to, { recursive: true, force: true }); }
});

test('모니터링 메모리: 맥은 파일 캐시를 빼고 셈', async () => {
  const { memPctOf } = await import('../session-board/bin/sb.mjs');
  const total = os.totalmem(), page = 16384, n = Math.round((total * 0.5) / page);
  const vm = `Mach Virtual Memory Statistics: (page size of ${page} bytes)\nPages wired down: ${Math.round(n / 5)}.\nPages purgeable: 0.\nAnonymous pages: ${n - Math.round(n / 5)}.\nPages occupied by compressor: 0.\n`;
  assert.equal(memPctOf('darwin', vm), 50);
  const other = memPctOf('linux'); assert.ok(other >= 0 && other <= 100);
});

test('대표 n0031 ②③ · n0035: 속 도구는 칸이 없고 · 실패 뒤 다시 해서 되면 끝 · 답 없이 끊기면 멈춤', () => {
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '시험 고쳐 줘' }), T(1)),
    entryOf(h('PreToolUse', { tool_name: 'ToolSearch', tool_use_id: 't', tool_input: { query: 'x' } }), T(2)),
    entryOf(h('PostToolUse', { tool_name: 'ToolSearch', tool_use_id: 't', tool_input: { query: 'x' } }), T(2)),
    entryOf(h('PreToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_use_id: 'u', tool_input: {} }), T(2)),
    entryOf(h('PostToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_use_id: 'u', tool_input: {} }), T(2)),
    entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'npm test', description: '시험' } }), T(3)),
    entryOf(h('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b1', tool_input: { description: '시험' }, error: '1 failed' }), T(4)),
    entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b2', tool_input: { command: 'npm test', description: '시험 다시' } }), T(5)),
    entryOf(h('PostToolUse', { tool_name: 'Bash', tool_use_id: 'b2', tool_input: { description: '시험 다시' } }), T(6)),
  ];
  let f = stateOf(buildFlows(L), { project: 'app', now: T(7) }).flows[0];
  assert.deepEqual(f.steps.map((s) => s.label), ['지시', '🔍 확인하는 중', '⏳ 하는 중'], '단계 정보가 없으면 지금 하는 일 한 줄');
  assert.equal(f.status, 'running');
  const fd = stateOf(buildFlows(L), { project: 'app', dev: true, now: T(7) }).flows[0];
  assert.deepEqual(fd.steps.map((s) => s.label), ['지시', '⚙️ 명령 실행 2', '⏳ 하는 중'], '자세히: 도구 찾기·계획 같은 속 도구는 여전히 안 보임');
  assert.equal(fd.steps[1].status, 'done', '다시 해서 됨'); assert.equal(fd.steps[1].toolFails, 1, '실패 수는 자세히에 남음');
  L.push(entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b3', tool_input: { description: '배포' } }), T(8)), entryOf(h('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b3', tool_input: { description: '배포' }, error: 'x' }), T(9)));
  f = stateOf(buildFlows(L), { project: 'app', now: T(10) }).flows[0];
  assert.equal(f.status, 'running', '실패는 자세히에만 — 상태는 진행 중 · 내 차례 · 끝 · 멈춤 넷(대표 n0035)');
  L.push(entryOf(h('UserPromptSubmit', { prompt: '다른 일' }), T(11)));
  assert.equal(stateOf(buildFlows(L), { project: 'app', now: T(12) }).flows.find((x) => x.ask === '시험 고쳐 줘').status, 'stopped', '답 없이 다음 지시 = 멈춤');
});

test('대표 n0031 ④: 문서는 어두운 화면 · .md 는 읽기 좋게 · 문서 안 HTML 은 글자로', async () => {
  const { mdBody, mdPage, darkHtml } = await import('../session-board/bin/md.mjs');
  const b = mdBody('# 제목\n\n- [x] 됨\n- 안 됨 **굵게** `코드`\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[링크](https://example.com) [나쁜](javascript:alert(1))\n\n```\na < b\n```');
  assert.match(b, /<h1>제목<\/h1>/); assert.match(b, /<input type="checkbox" disabled checked>됨/); assert.match(b, /<b>굵게<\/b>/); assert.match(b, /<code>코드<\/code>/);
  assert.match(b, /<th>가<\/th>/); assert.match(b, /<td>2<\/td>/); assert.ok(!b.includes('<script>'), '문서 안 HTML 은 글자로'); assert.match(b, /&lt;script&gt;/);
  assert.match(b, /<a href="https:\/\/example.com"/); assert.ok(!b.includes('href="javascript'), '위험한 링크는 안 만듦'); assert.match(b, /<pre><code>a &lt; b<\/code><\/pre>/);
  assert.match(mdPage('x'), /color-scheme:dark/);
  assert.match(darkHtml('<html><head><title>t</title></head><body></body></html>'), /<head><meta name="color-scheme" content="dark light"><style id="sb-dark">:where\(html\)/);
  assert.match(darkHtml('<p>맨 글</p>'), /^<meta name="color-scheme"/);
  // 도우미가 .md 를 어두운 HTML 로(샌드박스 그대로)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-md-'));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true }); fs.writeFileSync(path.join(dir, 'docs/r.md'), '# 보고\n\n끝');
  record(dir, h('UserPromptSubmit', { prompt: '보고서' }), T(1));
  for (const ev of ['PreToolUse', 'PostToolUse']) record(dir, h(ev, { tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: path.join(dir, 'docs/r.md') } }), T(2));
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await fetch(base + '/command/doc/x/docs/r.md');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/); assert.match(r.headers.get('content-security-policy'), /^sandbox/);
    const t = await r.text(); assert.match(t, /<h1>보고<\/h1>/); assert.match(t, /color-scheme:dark/);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('대표 n0031 ⑤: 받을 세션이 없으면 밀어 두고 맨 위 \'밀린 말\'로 · 전해지면 사라짐', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-q-'));
  record(dir, h('UserPromptSubmit', { prompt: '첫 일' }), T(1)); record(dir, h('Stop', { last_assistant_message: '끝' }), T(2)); record(dir, h('SessionEnd', {}), T(3));
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  const note = (body) => fetch(base + '/command/api/note', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    let st = await (await fetch(base + '/command/api/state')).json();
    const r = await note({ flow: st.flows[0].id, text: '이어서 해 줘' });
    assert.equal(r.status, 200, '세션이 끝났어도 거절하지 않음'); const j = await r.json(); assert.equal(j.queued, true); assert.match(j.info, /아직 연결된 세션이 없어요.*아무 말이나 한 번 보내면 연결/, '다음에 할 일을 알려 줌(대표 n0038)');
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.equal(box[0].sid, ''); assert.equal(box[0].queued, true);
    st = await (await fetch(base + '/command/api/state')).json();
    assert.match(st.flows[0].flow, /📮 밀린 말 1개/, '맨 위에'); assert.equal(st.flows[0].status, 'waiting');
    assert.ok(st.notes.some((n) => n.flow === st.flows[0].id && /이어서 해 줘/.test(n.text)), '그 말이 대화 탭에');
    assert.ok(!st.ceo.waiting.some((w) => w.flow === st.flows[0].id), '대표님 차례로 세지 않음');
    fs.writeFileSync(path.join(dir, '.claude/session-board/mod.json'), JSON.stringify({ delivered: [box[0].id] }));
    st = await (await fetch(base + '/command/api/state')).json();
    assert.ok(!st.flows.some((f) => /밀린 말/.test(f.flow)), '전해지면 사라짐');
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('대표 n0033·n0034: 계획 단계(update_plan)가 타임라인 · 진행률 · 마무리 요약 먼저 · 답 전체는 펼치면', () => {
  const plan = (inp, t) => [entryOf(h('PreToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_use_id: 'p' + t, tool_input: inp }), T(t)), entryOf(h('PostToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_use_id: 'p' + t, tool_input: inp }), T(t))];
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '플러그인 먼저 업데이트해줘' }), T(1)),
    ...plan({ items: [{ content: '새 버전 확인', status: 'in_progress' }, { content: '플러그인 업데이트', status: 'pending' }, { content: '결과 확인', status: 'pending' }], scope: 'first_task' }, 2),
    entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'claude plugin list' } }), T(3)),
    ...plan({ advance: true }, 4),
  ];
  let f = stateOf(buildFlows(L), { project: 'app', now: T(5) }).flows[0];
  assert.deepEqual(f.steps.map((s) => s.label), ['지시', '✓ 새 버전 확인', '● 플러그인 업데이트', '○ 결과 확인', '⏳ 하는 중 · 1/3']);
  assert.deepEqual(f.progress, { done: 1, all: 3, now: '플러그인 업데이트' }); assert.match(f.steps.at(-1).title, /지금: 플러그인 업데이트/);
  assert.ok(!JSON.stringify(f.steps).match(/mcp__|Bash|claude plugin/), '도구 이름·명령 없음');
  const long = '다 했어요. **0.7.0** 으로 올렸어요.\n- 앱을 다시 켜야 해요\n' + '긴 설명 '.repeat(300);
  L.push(entryOf(h('PreToolUse', { tool_name: 'mcp__ccd_turn__wrap_up', tool_use_id: 'w', tool_input: { recap: '0.7.0으로 업데이트했어요. 앱을 다시 시작해야 적용돼요.' } }), T(6)), entryOf(h('Stop', { last_assistant_message: long }), T(7)));
  f = stateOf(buildFlows(L), { project: 'app', now: T(8) }).flows[0];
  assert.equal(f.status, 'done'); assert.equal(f.steps.at(-1).label, '✅ 결과');
  assert.equal(f.steps.at(-1).title, '0.7.0으로 업데이트했어요. 앱을 다시 시작해야 적용돼요.', '요약 먼저');
  const sum = f.steps.at(-1).summary;
  assert.ok(sum.length > 1500 && sum.includes('긴 설명 긴 설명'), '펼치면 답 전체(600자에서 안 자름)');
  assert.ok(sum.includes('0.7.0 으로 올렸어요') && sum.includes('• 앱을 다시 켜야 해요') && !sum.includes('**'), '서식 기호는 읽기 좋게');
  assert.ok(f.steps.slice(1, 3).every((s) => s.status === 'done'), '하던 단계는 마무리 때 ✓'); assert.equal(f.steps[3].status, 'pending', '손대지 않은 단계는 ○ 그대로');
});

test('대표 n0032·n0036: 남은 질문은 맨 위 내 차례에 — 마무리 질문 · 앱 창 묻기 · 맞음/다름 물음도 고를 수 있게', () => {
  const L = [
    entryOf(h('UserPromptSubmit', { prompt: '올릴까?' }), T(1)),
    entryOf(h('PreToolUse', { tool_name: 'mcp__ccd_turn__wrap_up', tool_use_id: 'w', tool_input: { recap: '다 고쳤어요', ask: '명령줄 도구를 먼저 올릴까요?', actions: [{ label: '올리고 진행' }, { label: '직접 할게' }] } }), T(2)),
    entryOf(h('Stop', { last_assistant_message: '다 고쳤어요' }), T(3)),
  ];
  let st = stateOf(buildFlows(L), { project: 'app', now: T(4) });
  let q = st.questions.find((x) => x.status === 'open');
  assert.equal(q.title, '명령줄 도구를 먼저 올릴까요?'); assert.deepEqual(q.options, ['올리고 진행', '직접 할게']);
  assert.equal(st.flows[0].status, 'waiting', '남은 질문이 있으면 내 차례'); assert.match(st.ceo.waiting[0].label, /명령줄 도구/);
  // 화면에서 답을 보내면(세션이 받기 전) 물음은 닫히고 '전달 대기'
  const sent = { id: 'a1', ts: T(4), kind: 'say', sid: st.flows[0].sid, text: '[지휘판에서 물음에 답함] 명령줄 도구를 먼저 올릴까요?\n고른 것: 올리고 진행' };
  const st2 = stateOf(buildFlows(L), { project: 'app', inbox: [sent], now: T(4) });
  assert.ok(!st2.questions.some((x) => x.status === 'open'), '두 번 보내지 않게 닫힘'); assert.equal(st2.ceo.waiting.length, 0);
  assert.ok(st2.notes.some((n) => /전달 대기/.test(n.text)));
  assert.match(q.id, /^q\d\d$/, '짧은 번호');
  L.push(entryOf(h('UserPromptSubmit', { prompt: '올리고 진행' }), T(5)));
  st = stateOf(buildFlows(L), { project: 'app', now: T(6) });
  assert.ok(!st.questions.some((x) => x.kind === 'wrap' && x.status === 'open'), '다음 말을 하면 질문은 닫힘');
  assert.equal(st.flows.find((x) => x.ask === '올릴까?').status, 'done');
  const A = [entryOf(h('UserPromptSubmit', { prompt: '고를래' }), T(1)), entryOf(h('PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'a', tool_input: { questions: [{ question: '어느 쪽?', options: [{ label: '왼쪽' }, { label: '오른쪽' }] }] } }), T(2))];
  st = stateOf(buildFlows(A), { project: 'app', now: T(3) });
  q = st.questions.find((x) => x.kind === 'auq'); assert.equal(q.title, '어느 쪽?'); assert.deepEqual(q.options, ['왼쪽', '오른쪽']); assert.equal(st.flows[0].status, 'waiting');
  A.push(entryOf(h('PostToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'a', tool_input: {} }), T(4)));
  assert.ok(!stateOf(buildFlows(A), { project: 'app', now: T(5) }).questions.some((x) => x.kind === 'auq'), '앱 창에서 답하면 닫힘');
  st = stateOf(buildFlows([entryOf(h('UserPromptSubmit', { prompt: '봐 줘' }), T(1))]), { project: 'app', mod: { open: { id: 'tu1', ts: T(2), title: '확인', checks: ['빨강', '파랑'] } }, now: T(3) });
  q = st.questions.find((x) => x.ask === 'tu1'); assert.equal(q.options.length, 2, '맞음/다름 물음도 화면에서 고를 수 있게'); assert.equal(q.flow, st.flows[0].id);
});

test('대표 n0036: 명령으로 만든 파일도 나온 것에 · PDF·워드·그림도 문서', () => {
  assert.equal(docKind('out/a.pdf'), 'doc'); assert.equal(docKind('a.docx'), 'doc'); assert.equal(docKind('b.pptx'), 'doc'); assert.equal(docKind('c.xlsx'), 'doc'); assert.equal(docKind('d.png'), 'doc'); assert.equal(docKind('e.js'), '');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-out-'));
  fs.mkdirSync(path.join(dir, 'node_modules/x'), { recursive: true }); fs.writeFileSync(path.join(dir, 'node_modules/x/r.md'), 'x');
  fs.writeFileSync(path.join(dir, 'old.md'), 'old'); const past = new Date(Date.now() - 3600e3); fs.utimesSync(path.join(dir, 'old.md'), past, past);
  record(dir, h('UserPromptSubmit', { prompt: '보고서 만들어 줘' }), new Date(Date.now() - 1000).toISOString());
  fs.mkdirSync(path.join(dir, 'out')); fs.writeFileSync(path.join(dir, 'out/report.pdf'), '%PDF');
  record(dir, h('Stop', { last_assistant_message: '만들었어요' }), new Date().toISOString());
  const f = stateOf(page(dir).sessions, { project: 'app' }).flows[0];
  assert.deepEqual(f.docs.map((d) => d.path), ['out/report.pdf'], '이번에 생긴 것만 · node_modules·예전 파일 빼고');
  assert.ok(f.steps.some((s) => (s.docs || []).some((d) => d.doc === 'report.pdf')));
});

test('대표 n0038·n0034·n0036: 켜질 때 적은 세션에 첫 말 · 전달 대기→전달됨 · 자세히 스위치 · 문서 종류별 열기', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-live-'));
  const cmd = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-live-ui-'));
  fs.writeFileSync(path.join(cmd, 'index.html'), '<!doctype html><head><title>지휘판</title></head><body></body>');
  fs.mkdirSync(path.join(dir, '.claude/session-board'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude/session-board/mod.json'), JSON.stringify({ live: { sid: 'livesess0001', at: new Date().toISOString() } }));
  const old = process.env.SB_COMMAND_DIR; process.env.SB_COMMAND_DIR = cmd;
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (k, b) => fetch(base + '/command/api/' + k, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(b) });
  const state = async () => (await fetch(base + '/command/api/state')).json();
  try {
    // 지시 기록이 하나도 없어도 켜질 때 적어 둔 세션에 보냄(밀어 두지 않음)
    const r = await post('note', { flow: '', text: '안녕 첫 말' }); const j = await r.json();
    assert.equal(r.status, 200); assert.ok(!j.queued, '살아 있는 세션이 있으면 밀어 두지 않음'); assert.match(j.info, /전달 대기/);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.equal(box.at(-1).sid, 'livesess0001');
    let st = await state(); assert.ok(st.notes.some((n) => /안녕 첫 말/.test(n.text) && /전달 대기/.test(n.text)), '전달 대기로 보임');
    // 그 세션이 받으면(지시로 기록) → 전달됨
    record(dir, { session_id: 'livesess0001', hook_event_name: 'UserPromptSubmit', prompt: '안녕 첫 말' }, new Date(Date.now() + 1000).toISOString());
    st = await state();
    assert.ok(!st.notes.some((n) => /전달 대기/.test(n.text)), '받으면 대기 표시는 사라짐');
    const f = st.flows.find((x) => x.ask === '안녕 첫 말'); assert.equal(f.delivered, '전달됨'); assert.match(f.steps[0].title, /^📨/);
    // 자세히 스위치: 기본 꺼짐 · 켜면 도구 칸
    let html = await (await fetch(base + '/command/')).text(); assert.match(html, /🛠 자세히 꺼짐/);
    record(dir, { session_id: 'livesess0001', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'ls' } });
    record(dir, { session_id: 'livesess0001', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'b', tool_input: { command: 'ls' } });
    assert.ok(!JSON.stringify((await state()).flows).includes('Bash'));
    assert.equal((await post('dev', { on: true })).status, 200);
    html = await (await fetch(base + '/command/')).text(); assert.match(html, /🛠 자세히 켜짐/);
    assert.ok((await state()).flows.some((x) => x.steps.some((y) => /명령 실행/.test(y.label))), '자세히: 도구 칸이 보임');
    await post('dev', { on: false });
    // 문서 종류: .txt 어두운 화면 · 그림·PDF 원본 · 워드는 내려받기 카드
    record(dir, { session_id: 'livesess0001', hook_event_name: 'UserPromptSubmit', prompt: '파일 만들어 줘' }, new Date(Date.now() - 1000).toISOString());
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x < y'); fs.writeFileSync(path.join(dir, 'b.png'), 'PNG'); fs.writeFileSync(path.join(dir, 'c.pdf'), '%PDF'); fs.writeFileSync(path.join(dir, 'd.docx'), 'PK');
    record(dir, { session_id: 'livesess0001', hook_event_name: 'Stop', last_assistant_message: '끝' }, new Date(Date.now() + 5000).toISOString());
    const g = (p) => fetch(base + '/command/doc/x/' + p);
    let x = await g('a.txt'); assert.match(x.headers.get('content-type'), /text\/html/); assert.match(await x.text(), /color-scheme:dark[\s\S]*x &lt; y/);
    x = await g('b.png'); assert.equal(x.headers.get('content-type'), 'image/png');
    x = await g('c.pdf'); assert.equal(x.headers.get('content-type'), 'application/pdf');
    x = await g('d.docx'); assert.match(await x.text(), /워드 문서[\s\S]*내려받기/); assert.match(x.headers.get('content-security-policy'), /^sandbox allow-downloads/);
    x = await g('d.docx?dl=1'); assert.match(x.headers.get('content-disposition'), /attachment/);
    fs.mkdirSync(path.join(dir, 'out')); fs.writeFileSync(path.join(dir, 'out/e.pdf'), '%PDF');
    record(dir, { session_id: 'livesess0001', hook_event_name: 'UserPromptSubmit', prompt: 'pdf' }, new Date(Date.now() - 1000).toISOString());
    record(dir, { session_id: 'livesess0001', hook_event_name: 'Stop', last_assistant_message: '끝' }, new Date(Date.now() + 6000).toISOString());
    assert.equal((await g('e.pdf')).headers.get('content-type'), 'application/pdf', '화면이 이름만 보내도(docs/ 밖) 찾음');
  } finally { srv.close(); if (old === undefined) delete process.env.SB_COMMAND_DIR; else process.env.SB_COMMAND_DIR = old; }
});

test('대표 q33: ＋ 세션 — 열린 세션에 부탁 · 새 세션이 나타나면 그 이름 · 없으면 까닭 · 세션마다 따로 살아 있음', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-new-'));
  const cmd = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-new-ui-'));
  fs.writeFileSync(path.join(cmd, 'index.html'), '<!doctype html><head></head><body></body>');
  const old = process.env.SB_COMMAND_DIR; process.env.SB_COMMAND_DIR = cmd;
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (k, b) => fetch(base + '/command/api/' + k, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(b) });
  const state = async () => (await fetch(base + '/command/api/state')).json();
  const modf = path.join(dir, '.claude/session-board/mod.json');
  try {
    assert.match(await (await fetch(base + '/command/')).text(), /＋ 세션/);
    let r = await post('session-new', { name: '로그인', text: '로그인 고쳐 줘' }); assert.equal(r.status, 409); assert.match((await r.json()).error, /열린 Claude 세션이 없어요/);
    assert.equal((await post('session-new', { name: '', text: 'x' })).status, 400);
    fs.mkdirSync(path.dirname(modf), { recursive: true });
    const t = new Date().toISOString(), t0 = new Date(Date.now() - 5000).toISOString();
    fs.writeFileSync(modf, JSON.stringify({ lives: { olderses0001: t0, mainsess0001: t, gone0000001: '2000-01-01T00:00:00Z' } }));
    record(dir, { session_id: 'mainsess0001', hook_event_name: 'UserPromptSubmit', prompt: '하던 일' }, t0);
    r = await post('session-new', { name: '로그인 화면', text: '로그인 고쳐 줘' }); assert.equal(r.status, 200); assert.match((await r.json()).info, /카드를 눌러야 열려요/);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8')).at(-1);
    assert.equal(box.sid, 'mainsess0001', '가장 최근에 살아 있던 세션에'); assert.match(box.text, /제안 카드[\s\S]*작업 이름\(제목\): 로그인 화면[\s\S]*첫 지시: 로그인 고쳐 줘/);
    let st = await state(); assert.ok(st.notes.some((n) => /새 세션 '로그인 화면' — 앱에 뜬 '새 세션' 카드를 눌러야 열려요/.test(n.text)));
    assert.ok(!JSON.stringify(st).includes('start_session') && !st.notes.some((n) => /\[지휘판 ＋ 세션\]/.test(n.text)), '부탁 글 원문·도구 이름은 화면에 없음');
    record(dir, { session_id: 'mainsess0001', hook_event_name: 'UserPromptSubmit', prompt: box.text }, new Date(Date.now() + 1000).toISOString());
    assert.ok((await state()).flows.some((x) => x.ask === "🪟 새 세션 '로그인 화면' 열기(지휘판에서 부탁)"), '받은 부탁은 쉬운 한 줄로');
    record(dir, { session_id: 'newsess00001', hook_event_name: 'UserPromptSubmit', prompt: '로그인 고쳐 줘' }, new Date(Date.now() + 2000).toISOString());
    st = await state();
    const f = st.flows.find((x) => x.ask === '로그인 고쳐 줘'); assert.match(f.flow, /^🪟 로그인 화면 · /); assert.equal(f.session, '로그인 화면');
    assert.ok(!st.notes.some((n) => /카드를 눌러야/.test(n.text)), '나타나면 안내는 사라짐');
    assert.ok(!st.flows.find((x) => x.ask === '하던 일').flow.startsWith('🪟'), '부탁한 세션은 이름이 안 붙음');
  } finally { srv.close(); if (old === undefined) delete process.env.SB_COMMAND_DIR; else process.env.SB_COMMAND_DIR = old; }
});

// 대표 n0048: 결과 글 — 오른쪽 칸은 표 그대로 · 카드는 표 빼고 요약 · 폴더 문서 링크는 파일 이름(오른쪽 칸은 누르면 열리는 D 번호) · 빈 '✓ 작업' 칸 없음
test('대표 n0048: 결과 글의 표·링크 · 문서 번호 · 빈 작업 칸', async () => {
  const { plainMd } = await import('../session-board/bin/command-api.mjs');
  const md = '## 정리\n| 이름 | 값 |\n|---|---:|\n| **가** | `1` |\n| 나 | 2 |\n\n자세한 것은 [보고서](docs/보고서.md) · [누리집](https://example.com) 참고';
  const card = plainMd(md);
  assert.ok(!card.includes('|'), '카드는 표 기호 없음'); assert.match(card, /【정리】/); assert.match(card, /자세한 것은 보고서\.md · 누리집 참고/, '카드는 이름만');
  const panel = plainMd(md, { tables: true, docUid: (h) => (h === 'docs/보고서.md' ? 'D001' : null) });
  assert.match(panel, /^\| 이름 \| 값 \|\n\|---\|---:\|\n\| 가 \| 1 \|\n\| 나 \| 2 \|$/m, '오른쪽 칸은 표 줄 그대로(굵게·코드 기호만 뺌)');
  assert.match(panel, /\[보고서\.md\]\(D001\)/, '폴더 문서 → [파일 이름](D 번호)'); assert.match(panel, /\[누리집\]\(https:\/\/example\.com\)/);
  assert.match(plainMd('[x](docs/없는.md)', { tables: true, docUid: () => null }), /^없는\.md$/, '모르는 문서는 이름만');

  const dir = '/proj', t = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
  const L = [
    entryOf({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: '보고서 써 줘' }, t(1)),
    { ...entryOf({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: dir + '/docs/보고서.md' } }, t(2)), doc: 'docs/보고서.md', dkind: 'doc' },
    { ...entryOf({ session_id: 'a', hook_event_name: 'PostToolUse', tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: dir + '/docs/보고서.md' } }, t(3)), doc: 'docs/보고서.md', dkind: 'doc' },
    entryOf({ session_id: 'a', hook_event_name: 'Stop', last_assistant_message: md }, t(4)),
  ];
  const st = stateOf(buildFlows(L), { project: 'p', now: t(9) });
  const f = st.flows[0], made = f.steps.find((x) => x.role === 'lead');
  assert.match(made.label, /^✓ 만든 문서 · 보고서\.md/, '단계 기록이 없으면 만든 문서 이름');
  assert.equal(made.docs[0].uid, 'D001', '문서 번호는 숫자 꼴(화면이 링크로 잡음)');
  const end = f.steps.at(-1); assert.ok(!end.title.includes('|'), '카드 제목에 표 없음');
  const ans = st.notes.find((n) => n.answer).answer.text;
  assert.match(ans, /\| 가 \| 1 \|/, '오른쪽 칸 답에는 표'); assert.match(ans, /\[보고서\.md\]\(D001\)/, '그 문서로 열리는 링크');
});
