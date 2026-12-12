// 지휘판 화면 그대로(대표 n0015 · q21 B · n0017): 세션 기록 → 지휘판 자료 모양 · /command/ 길
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { entryOf, buildFlows, record, serve } from '../session-board/bin/sb.mjs';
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
  assert.deepEqual(f.steps.map((s) => s.role), ['directive', 'lead', 'lead', 'team', 'ceo']);
  assert.equal(f.steps[2].status, 'failed'); assert.equal(f.steps[2].toolFails, 1);
  assert.equal(f.steps.at(-1).title, '고쳤어요');
  assert.ok(f.edges.some((e) => e.from === 's1' && e.to === f.steps[3].id), '팀은 지시에서 갈라짐');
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
    assert.equal(pm.pending.length, 1); assert.equal(pm.pending[0].tool_name, 'Bash');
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

test('대표 n0031 ②③: 속 도구는 칸이 없고 · 실패 뒤 다시 해서 되면 끝 · 끝나기 전 마지막이 실패면 막힘', () => {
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
  assert.deepEqual(f.steps.map((s) => s.label), ['지시', '⚙️ 명령 실행 2', '⏳ 하는 중'], '도구 찾기·계획 같은 속 도구는 안 보임');
  assert.equal(f.steps[1].status, 'done', '다시 해서 됨'); assert.equal(f.steps[1].toolFails, 1, '실패 수는 남음'); assert.equal(f.status, 'running');
  L.push(entryOf(h('PreToolUse', { tool_name: 'Bash', tool_use_id: 'b3', tool_input: { description: '배포' } }), T(8)), entryOf(h('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'b3', tool_input: { description: '배포' }, error: 'x' }), T(9)));
  f = stateOf(buildFlows(L), { project: 'app', now: T(10) }).flows[0];
  assert.equal(f.status, 'failed', '끝나기 전 마지막이 실패면 막힘');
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
    assert.equal(r.status, 200, '세션이 끝났어도 거절하지 않음'); const j = await r.json(); assert.equal(j.queued, true); assert.match(j.info, /세션을 열면/);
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
