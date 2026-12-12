// 지휘판 화면 그대로(대표 n0015 · q21 B · n0017): 세션 기록 → 지휘판 자료 모양 · /command/ 길
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  assert.equal(f.ask, '로그인 고쳐 줘'); assert.equal(f.status, 'failed');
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
  fs.writeFileSync(path.join(cmd, 'index.html'), '<!doctype html><title>지휘판</title>');
  fs.mkdirSync(path.join(dir, 'docs/design'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/design/a.html'), '<meta name="board-options" content="A: 하나|B: 둘"><p>시안</p>');
  fs.writeFileSync(path.join(dir, 'secret.md'), '비밀');
  record(dir, h('UserPromptSubmit', { prompt: '시안 만들어 줘' }), T(1));
  for (const ev of ['PreToolUse', 'PostToolUse']) record(dir, h(ev, { tool_name: 'Write', tool_use_id: 'w', tool_input: { file_path: path.join(dir, 'docs/design/a.html') } }), T(2));
  const old = process.env.SB_COMMAND_DIR; process.env.SB_COMMAND_DIR = cmd;
  const srv = await serve(dir, { port: 0 }); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.match(await (await fetch(base + '/command/')).text(), /<title>지휘판/);
    assert.equal((await fetch(base + '/command/../../secret.md')).status, 404);
    assert.equal((await fetch(base + '/command/%2e%2e/%2e%2e/secret.md')).status, 404, '화면 폴더 밖으로 못 나감');
    const st = await (await fetch(base + '/command/api/state?project=x')).json();
    assert.equal(st.flows[0].ask, '시안 만들어 줘');
    assert.equal(st.flows[0].steps[1].mocks[0].mock, 'docs/design/a.html', '시안이 쓴 칸에 걸림');
    const ms = await (await fetch(base + '/command/api/mockups')).json();
    assert.deepEqual(ms.mockups[0].options.map((o) => o.key), ['A', 'B']);
    assert.equal((await fetch(base + '/command/mockup/x/' + encodeURIComponent('docs/design/a.html'))).status, 200);
    assert.equal((await fetch(base + '/command/doc/x/secret.md')).status, 404, '기록에 없는 문서는 안 열림');
    const note = (body, headers = { origin: base, 'content-type': 'application/json' }) => fetch(base + '/command/api/note?project=x', { method: 'POST', headers, body: JSON.stringify(body) });
    const r = await note({ flow: st.flows[0].id, text: '파란색으로' });
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /json/);
    assert.equal((await note({ text: '몰래' }, { origin: 'http://evil.example' })).status, 403);
    const box = JSON.parse(fs.readFileSync(path.join(dir, '.claude/session-board/inbox.json'), 'utf8'));
    assert.deepEqual(box.map((x) => [x.kind, x.sid, x.text]), [['say', 's1', '파란색으로']]);
    assert.deepEqual((await (await fetch(base + '/command/api/permissions')).json()).pending, []);
  } finally {
    srv.close(); if (old === undefined) delete process.env.SB_COMMAND_DIR; else process.env.SB_COMMAND_DIR = old;
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(cmd, { recursive: true, force: true });
  }
});
