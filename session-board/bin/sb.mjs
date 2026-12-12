#!/usr/bin/env node
// 세션 지휘판(혼자 도는 플러그인 — 대표 n0668): 서버 없음.
//   훅이 `sb.mjs record` 로 일(지시·도구·팀·오류·끝)을 <프로젝트>/.claude/session-board/events.jsonl 에 한 줄씩 적고,
//   그때마다 같은 폴더 board.html(자료를 품은 HTML 한 장)을 다시 만든다 → 인앱 브라우저가 몇 초마다 다시 읽어 실시간처럼 보임.
//   `sb.mjs start` 세션 시작 알림(세션에 한 줄) · `sb.mjs render` 화면 파일을 만들고 file:// 주소를 찍음.
// 맥·윈도우·리눅스 공통(Node 18 이상 · 외부 라이브러리 없음 · 맥 전용 명령 없음).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import http from 'node:http';

export const KEEP_LINES = 4000; // 기록이 너무 커지지 않게(오래된 줄부터 버림)
export const SHOW_FLOWS = 40;

export function dataDir(projectDir) { return path.join(projectDir, '.claude', 'session-board'); }

/** 도구 이름 → 칸 종류(같은 종류가 이어지면 한 칸으로 묶음). */
export function kindOf(tool = '') {
  if (/^(Read|Glob|Grep|LS|NotebookRead)$/.test(tool)) return 'read';
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return 'edit';
  if (/^(Bash|PowerShell|BashOutput|KillShell)$/.test(tool)) return 'run';
  if (/^(Agent|Task)$/.test(tool)) return 'team';
  if (/^(WebSearch|WebFetch)$/.test(tool)) return 'web';
  if (/^mcp__/.test(tool)) return 'tool';
  return 'etc';
}
export const KINDS = {
  read: { icon: '🔎', name: '살펴보기' }, edit: { icon: '✏️', name: '고치기' }, run: { icon: '⚙️', name: '명령 실행' },
  team: { icon: '👥', name: '팀에 맡김' }, web: { icon: '🌐', name: '웹 찾기' }, tool: { icon: '🧩', name: '연결 도구' }, etc: { icon: '•', name: '기타' },
  sys: { icon: '🔔', name: '알림·보고' },
};

/** 사람이 친 말이 아니라 앱·보조 세션·명령이 넣은 글(알림·보고·슬래시 명령 펼침) → 그 종류 이름(아니면 ''). 지시로 세지 않는다. */
const SYS_TAGS = {
  'task-notification': '할 일 알림', 'agent-message': '보조 세션 보고', 'system-reminder': '시스템 알림',
  'command-message': '명령', 'command-name': '명령', 'local-command-stdout': '명령 결과',
  'cross-session-message': '다른 세션 말', 'side-sessions-event': '보조 세션 소식',
};
export function sysKindOf(prompt = '') {
  const m = /^\s*<([a-z-]+)[\s>]/.exec(String(prompt ?? ''));
  return (m && SYS_TAGS[m[1]]) || '';
}

const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const base = (p) => (p ? String(p).split(/[\\/]/).pop() : '');

/** 도구 입력에서 사람이 읽을 한 줄. 비밀이 섞일 수 있는 명령 본문은 짧게만. */
export function labelOf(tool, input = {}) {
  if (input.description) return cut(input.description, 60);
  if (input.file_path || input.notebook_path) return base(input.file_path || input.notebook_path);
  if (input.pattern) return cut(input.pattern, 50);
  if (input.query) return cut(input.query, 60);
  if (input.url) { try { return new URL(input.url).host; } catch { return cut(input.url, 40); } }
  if (input.command) return cut(String(input.command).split('\n')[0], 50);
  return String(tool).replace(/^mcp__[^_]+__/, '');
}

/** 비밀처럼 보이는 글(열쇠·토큰·비밀번호=…)을 가림 — 명령 한 줄을 적기 전에. */
export function mask(s) {
  return String(s ?? '')
    .replace(/\b(Bearer|Basic)\s+[^\s"']+/gi, '$1 ●●●')
    .replace(/((?:api[_-]?key|token|secret|password|passwd|pwd|auth)[\w-]*\s*[=:]\s*)(?!(?:Bearer|Basic)\b)[^\s"']+/gi, '$1●●●')
    .replace(/\b(sk|pk|ghp|gho|ghs|xox[abp])[-_][A-Za-z0-9_-]{8,}/g, '●●●')
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g, '●●●');
}

/** 훅 입력(JSON) → 적을 한 줄(없으면 null). 보조 에이전트(팀) 안의 일이면 agent 를 붙임. */
export function entryOf(h, now = new Date().toISOString()) {
  const e = { ts: now, sid: String(h.session_id || '').slice(0, 12), ev: h.hook_event_name };
  if (h.agent_id) e.agent = String(h.agent_id).slice(0, 16);
  switch (h.hook_event_name) {
    case 'SessionStart': return { ...e, src: h.source || '' };
    case 'UserPromptSubmit': { const sys = sysKindOf(h.prompt); return sys ? { ...e, text: cut(h.prompt, 160), sys } : { ...e, text: cut(h.prompt, 400) }; }
    case 'PreToolUse': case 'PostToolUse': case 'PostToolUseFailure': {
      const inp = h.tool_input || {};
      const x = { ...e, tool: h.tool_name, id: h.tool_use_id || '', label: mask(labelOf(h.tool_name, inp)) };
      if (kindOf(h.tool_name) === 'edit' && (inp.file_path || inp.notebook_path)) x.file = base(inp.file_path || inp.notebook_path);
      if (h.hook_event_name === 'PreToolUse' && inp.command) x.cmd = mask(cut(String(inp.command).split('\n')[0], 120));
      if (Number.isFinite(h.duration_ms)) x.ms = Math.round(h.duration_ms);
      if (h.hook_event_name === 'PostToolUseFailure') x.err = mask(cut(h.error, 160));
      return x;
    }
    case 'SubagentStart': return { ...e, atype: cut(h.agent_type || '팀', 40) };
    case 'SubagentStop': return { ...e, atype: cut(h.agent_type || '팀', 40) };
    case 'TaskCreated': case 'TaskCompleted': return { ...e, task: String(h.task_id || '').slice(0, 40), subject: mask(cut(h.task_subject, 80)) };
    case 'PermissionRequest': return { ...e, tool: h.tool_name, label: mask(labelOf(h.tool_name, h.tool_input || {})) };
    case 'Notification': return { ...e, text: cut(h.message, 160) };
    case 'Stop': case 'SessionEnd': return e;
    default: return null;
  }
}

export const MAX_ITEMS = 60; // 칸 하나에 남기는 자세한 줄 수

const newFlow = (text, ts) => ({ text, start: ts, nodes: [], done: null, waiting: null, team: [], tasks: [], files: [] });
const newNode = (kind, ts) => ({ kind, count: 0, labels: [], errors: [], running: 0, start: ts, end: ts, items: [] });

/** 기록 줄들 → 세션별 흐름. 지시(UserPromptSubmit) 하나 = 흐름 하나, 그 안 도구는 같은 종류끼리 이어 묶은 칸.
 *  흐름마다: team(보조 에이전트 곁가지) · tasks(할 일) · files(고친 파일) · 칸마다 items(한 번 한 번의 자세한 줄). */
export function buildFlows(lines) {
  const sessions = new Map();
  const ses = (sid, ts) => { if (!sessions.has(sid)) sessions.set(sid, { sid, start: ts, last: ts, flows: [], ended: false }); const s = sessions.get(sid); s.last = ts; return s; };
  for (const L of lines) {
    if (!L || !L.ev) continue;
    const s = ses(L.sid, L.ts);
    let f = s.flows[s.flows.length - 1];
    if (L.ev === 'SessionStart') { s.ended = false; continue; }
    if (L.ev === 'SessionEnd') { s.ended = true; if (f && !f.done) f.done = L.ts; continue; }
    if (L.ev === 'UserPromptSubmit' && L.sys) { // 알림·보고는 새 흐름을 열지 않고 지금 흐름에 한 칸(그 흐름이 다시 일함)
      if (!f) { f = newFlow('(지시 전 일)', L.ts); s.flows.push(f); }
      f.done = null; f.waiting = null;
      let n = f.nodes[f.nodes.length - 1];
      if (!n || n.kind !== 'sys') { n = newNode('sys', L.ts); f.nodes.push(n); }
      n.count++; n.end = L.ts; if (!n.labels.includes(L.sys)) n.labels.push(L.sys);
      continue;
    }
    if (L.ev === 'UserPromptSubmit') { if (f && !f.done) f.done = L.ts; s.flows.push(newFlow(L.text, L.ts)); continue; }
    if (!f) { f = newFlow('(지시 전 일)', L.ts); s.flows.push(f); }
    if (L.ev === 'Stop') { f.done = L.ts; f.waiting = null; for (const n of f.nodes) n.running = 0; for (const t of f.team) if (!t.end) t.end = L.ts; continue; }
    if (L.ev === 'Notification') { f.waiting = L.text; continue; }
    if (L.ev === 'PermissionRequest') { f.waiting = `허락 기다림 — ${L.label || L.tool}`; f.perm = true; continue; }
    if (L.ev === 'SubagentStart') { f.team.push({ agent: L.agent || '', type: L.atype, start: L.ts, end: null, count: 0, errors: 0, labels: [] }); continue; }
    if (L.ev === 'SubagentStop') { const t = [...f.team].reverse().find((x) => !x.end && (!L.agent || x.agent === L.agent)); if (t) t.end = L.ts; continue; }
    if (L.ev === 'TaskCreated') { if (!f.tasks.some((t) => t.id === L.task)) f.tasks.push({ id: L.task, subject: L.subject, done: false }); continue; }
    if (L.ev === 'TaskCompleted') { const t = f.tasks.find((x) => x.id === L.task); if (t) t.done = true; else f.tasks.push({ id: L.task, subject: L.subject, done: true }); continue; }
    if (L.agent) { // 보조 에이전트 안의 도구 → 그 곁가지에 셈(본 흐름 칸에는 안 넣음)
      let t = [...f.team].reverse().find((x) => x.agent === L.agent);
      if (!t) { t = { agent: L.agent, type: '팀', start: L.ts, end: null, count: 0, errors: 0, labels: [] }; f.team.push(t); }
      if (L.ev === 'PreToolUse') { t.count++; if (L.label && !t.labels.includes(L.label)) t.labels.push(L.label); }
      if (L.ev === 'PostToolUseFailure') t.errors++;
      if (L.file && L.ev === 'PostToolUse' && !f.files.includes(L.file)) f.files.push(L.file);
      continue;
    }
    const kind = kindOf(L.tool);
    let n = f.nodes[f.nodes.length - 1];
    if (L.ev === 'PreToolUse') {
      if (!n || n.kind !== kind) { n = newNode(kind, L.ts); f.nodes.push(n); }
      n.count++; n.running++; n.end = L.ts; f.waiting = null; f.perm = false;
      if (L.label && !n.labels.includes(L.label)) n.labels.push(L.label);
      n.items.push({ id: L.id, label: L.label || L.tool, cmd: L.cmd, start: L.ts, end: null, ms: null, err: null });
      if (n.items.length > MAX_ITEMS) n.items.shift();
    } else {
      const m = [...f.nodes].reverse().find((x) => x.kind === kind && x.running > 0) || n;
      if (!m) continue;
      m.running = Math.max(0, m.running - 1); m.end = L.ts; f.waiting = null; f.perm = false;
      const it = (L.id && m.items.find((x) => x.id === L.id)) || [...m.items].reverse().find((x) => !x.end);
      if (it) { it.end = L.ts; it.ms = L.ms ?? (new Date(L.ts) - new Date(it.start)); }
      if (L.ev === 'PostToolUseFailure') { m.errors.push(`${L.label || L.tool}: ${L.err || '실패'}`); if (it) it.err = L.err || '실패'; }
      if (L.file && L.ev === 'PostToolUse' && !f.files.includes(L.file)) f.files.push(L.file);
    }
  }
  return [...sessions.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
}

export function readLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((t) => { try { return JSON.parse(t); } catch { return null; } }).filter(Boolean); } catch { return []; }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hm = (ts) => { const d = new Date(ts); return isNaN(d) ? '' : d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }); };
const dur = (a, b) => { const s = Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000)); return s < 60 ? `${s}초` : s < 3600 ? `${Math.round(s / 60)}분` : `${(s / 3600).toFixed(1)}시간`; };

function flowHtml(f, now) {
  const live = !f.done;
  const state = f.waiting ? ['wait', '⏸ 허락·답 기다림'] : live ? ['live', '● 일하는 중'] : ['done', '✓ 끝'];
  const nodes = f.nodes.map((n) => {
    const k = KINDS[n.kind]; const st = n.errors.length ? 'err' : n.running ? 'live' : 'done';
    const more = n.labels.length > 3 ? ` 외 ${n.labels.length - 3}` : '';
    return `<div class="node ${st}"><div class="nh"><span>${k.icon} ${k.name}</span><b>${n.count}</b></div>`
      + `<div class="nl">${n.labels.slice(-3).map(esc).join('<br>')}${more ? `<i>${more}</i>` : ''}</div>`
      + (n.errors.length ? `<div class="ne">✗ ${esc(n.errors[n.errors.length - 1])}</div>` : '') + `</div>`;
  });
  const head = `<div class="node first"><div class="nh"><span>💬 지시</span><em>${hm(f.start)}</em></div><div class="nl">${esc(f.text)}</div></div>`;
  const tail = `<div class="node last ${state[0]}"><div class="nh"><span>${state[1]}</span><em>${dur(f.start, f.done || now)}</em></div>${f.waiting ? `<div class="nl">${esc(f.waiting)}</div>` : ''}</div>`;
  const team = f.team.map((t) => `<span class="tm ${t.end ? 'done' : 'live'}${t.errors ? ' err' : ''}">👥 ${esc(t.type)} · ${t.count}${t.end ? ` · ${dur(t.start, t.end)}` : ' · 하는 중'}</span>`).join('');
  const todo = f.tasks.length ? `<span class="tk">✅ 할 일 ${f.tasks.filter((t) => t.done).length}/${f.tasks.length}${(() => { const n = f.tasks.find((t) => !t.done); return n ? ` · ▶ ${esc(n.subject)}` : ''; })()}</span>` : '';
  const files = f.files.length ? `<span class="fl">📄 바뀐 파일 ${f.files.slice(0, 6).map(esc).join(' · ')}${f.files.length > 6 ? ` 외 ${f.files.length - 6}` : ''}</span>` : '';
  const extra = team || todo || files ? `<div class="ex">${team ? `<span class="br">↳</span>${team}` : ''}${todo}${files}</div>` : '';
  return `<section class="flow ${state[0]}"><div class="chain">${[head, ...nodes, tail].join('<span class="ar">→</span>')}</div>${extra}</section>`;
}

/** 화면 HTML 한 장(자료를 품음 · 바깥 파일·인터넷 안 씀). */
export function renderHtml(sessions, { project = '', now = new Date().toISOString() } = {}) {
  const live = sessions.some((s) => s.flows.some((f) => !f.done));
  const body = sessions.length ? sessions.slice(0, 6).map((s, i) => {
    const flows = s.flows.slice(-SHOW_FLOWS).reverse();
    return `<details ${i === 0 ? 'open' : ''}><summary>세션 ${esc(s.sid.slice(0, 8))} · 지시 ${s.flows.length} · ${hm(s.start)}~${hm(s.last)}${s.ended ? ' · 닫힘' : ''}</summary>${flows.map((f) => flowHtml(f, now)).join('')}</details>`;
  }).join('') : '<p class="empty">아직 적힌 일이 없어요 — 채팅으로 지시하면 여기에 흐름이 생겨요.</p>';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>세션 지휘판 · ${esc(project)}</title><style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#1d2330;--sub:#6b7280;--line:#dfe3ea;--live:#2563eb;--done:#16a34a;--err:#dc2626;--wait:#d97706}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1d2128;--ink:#e6e8ec;--sub:#9aa3b2;--line:#2d333d}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,"Segoe UI","Malgun Gothic",sans-serif}
header{position:sticky;top:0;background:var(--card);border-bottom:1px solid var(--line);padding:10px 14px;display:flex;gap:10px;align-items:center;z-index:1}
header h1{font-size:15px;margin:0}header small{color:var(--sub)}.dot{width:8px;height:8px;border-radius:50%;background:${live ? 'var(--live)' : 'var(--done)'}}
main{padding:12px 14px}details{margin-bottom:14px}summary{cursor:pointer;color:var(--sub);margin-bottom:8px}
.flow{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--done);border-radius:10px;padding:10px;margin:0 0 10px;overflow-x:auto}
.flow.live{border-left-color:var(--live)}.flow.wait{border-left-color:var(--wait)}
.chain{display:flex;align-items:stretch;gap:6px;min-width:min-content}.ar{align-self:center;color:var(--sub)}
.node{border:1px solid var(--line);border-radius:8px;padding:6px 8px;min-width:120px;max-width:220px;background:var(--bg)}
.node.first{max-width:280px}.node.live{border-color:var(--live)}.node.err{border-color:var(--err)}.node.last.done{border-color:var(--done)}.node.last.wait{border-color:var(--wait)}
.nh{display:flex;justify-content:space-between;gap:8px;font-weight:600;font-size:13px}.nh b,.nh em{color:var(--sub);font-weight:500;font-style:normal}
.nl{color:var(--sub);font-size:12px;margin-top:3px;overflow-wrap:anywhere}.nl i{display:block}.ne{color:var(--err);font-size:12px;margin-top:3px;overflow-wrap:anywhere}
.node.live:not(.last) .nh span::after{content:"";display:inline-block;width:8px;height:8px;margin-left:6px;border:2px solid var(--live);border-right-color:transparent;border-radius:50%;animation:r 1s linear infinite}
@keyframes r{to{transform:rotate(360deg)}}.empty{color:var(--sub)}
.ex{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:8px;font-size:12px;color:var(--sub)}.br{color:var(--sub)}
.tm{border:1px dashed var(--line);border-radius:999px;padding:1px 8px}.tm.live{border-color:var(--live);color:var(--live)}.tm.err{border-color:var(--err);color:var(--err)}
</style></head><body><header><span class="dot"></span><h1>세션 지휘판</h1><small>${esc(project)} · ${hm(now)} 기준 · 보기만(지시·답은 채팅으로)</small></header>
<main>${body}</main>
<script>
// 서버 없이 실시간처럼: 몇 초마다 이 파일을 다시 읽음(훅이 일마다 새로 만듦) · 스크롤·펼침 상태는 유지
const K='sb-ui';try{const u=JSON.parse(sessionStorage.getItem(K)||'{}');document.querySelectorAll('details').forEach((d,i)=>{if(u.o&&i in u.o)d.open=u.o[i]});scrollTo(0,u.y||0)}catch(e){}
setTimeout(()=>{sessionStorage.setItem(K,JSON.stringify({y:scrollY,o:[...document.querySelectorAll('details')].map(d=>d.open)}));location.reload()},${live ? 3000 : 10000});
</script></body></html>`;
}

export function render(projectDir, now) {
  const dir = dataDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const html = renderHtml(buildFlows(readLines(path.join(dir, 'events.jsonl'))), { project: path.basename(projectDir), now });
  const out = path.join(dir, 'board.html');
  fs.writeFileSync(out + '.tmp', html); fs.renameSync(out + '.tmp', out); // 읽는 도중 반쪽 파일이 안 보이게
  return out;
}

export function record(projectDir, hookInput, now) {
  const e = entryOf(hookInput, now);
  if (!e) return null;
  const dir = dataDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'events.jsonl');
  fs.appendFileSync(file, JSON.stringify(e) + '\n');
  try { const t = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); if (t.length > KEEP_LINES * 1.25) fs.writeFileSync(file, t.slice(-KEEP_LINES).join('\n') + '\n'); } catch {}
  return render(projectDir, now);
}

/** 프로젝트마다 늘 같은 번호(7700~7799) — 다시 열어도 같은 주소. */
export function portOf(projectDir) { let h = 0; for (const c of path.resolve(projectDir)) h = (h * 31 + c.codePointAt(0)) >>> 0; return 7700 + (h % 100); }

/** 보기 도우미(대표 n0668): 인앱 브라우저는 PC 파일을 한 번 찍은 사진처럼만 보여 줘서 저절로 새로 고침이 안 됨 →
 *  /open 이 이 작은 도우미를 켜고 http://127.0.0.1:<번호>/ 로 엶. 이 컴퓨터 안에서만(127.0.0.1) · 화면 한 장만 줌 ·
 *  아무도 안 보면 30분 뒤 저절로 꺼짐 — 따로 켜고 끌 것 없음. */
export function serve(projectDir, { port = portOf(projectDir), idleMs = 30 * 60 * 1000 } = {}) {
  let timer; const bump = () => { clearTimeout(timer); timer = setTimeout(() => srv.close(() => process.exit(0)), idleMs); timer.unref?.(); };
  const srv = http.createServer((req, res) => {
    bump();
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/sb-ping') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('session-board ' + path.resolve(projectDir)); }
    if (u.pathname !== '/' && u.pathname !== '/board.html') { res.writeHead(404); return res.end(); }
    const html = renderHtml(buildFlows(readLines(path.join(dataDir(projectDir), 'events.jsonl'))), { project: path.basename(projectDir) });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html);
  });
  bump();
  return new Promise((ok, no) => { srv.once('error', no); srv.listen(port, '127.0.0.1', () => ok(srv)); });
}

/** 이미 켜진 이 프로젝트 도우미가 있으면 그대로, 없으면 뒤에서 새로 켬 → 주소를 돌려줌. */
export async function ensureServer(projectDir, { port = portOf(projectDir), spawnIt = true } = {}) {
  const url = `http://127.0.0.1:${port}/`;
  const ping = async () => { try { const r = await fetch(url + 'sb-ping', { signal: AbortSignal.timeout(800) }); return r.ok && (await r.text()) === 'session-board ' + path.resolve(projectDir); } catch { return false; } };
  if (await ping()) return url;
  if (!spawnIt) return null;
  const { spawn } = await import('node:child_process');
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve'], { cwd: projectDir, env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir }, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 150)); if (await ping()) return url; }
  return null;
}

function readStdin() { try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return {}; } }

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const cmd = process.argv[2];
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (cmd === 'record') { const h = readStdin(); record(h.cwd && !process.env.CLAUDE_PROJECT_DIR ? h.cwd : projectDir, h); }
  else if (cmd === 'start') {
    const h = readStdin(); const out = record(projectDir, { ...h, hook_event_name: 'SessionStart' }) || render(projectDir);
    console.log(`[세션 지휘판] 켜져 있어요 — 이 세션의 일(지시·도구·팀·오류)이 흐름 그림으로 적혀요(서버 없음). 사용자가 '지휘판 열기'·'세션 지휘판'을 말하면 /session-board:open 처럼 ${pathToFileURL(out).href} 를 — 먼저 \`node "\${CLAUDE_PLUGIN_ROOT}/bin/sb.mjs" open\` 으로 나온 주소를 — 내장 브라우저(인앱 브라우저)로 여세요.`);
  } else if (cmd === 'render') { console.log(pathToFileURL(render(projectDir)).href); }
  else if (cmd === 'open') {
    const file = render(projectDir);
    const url = await ensureServer(projectDir);
    console.log(url ? `열 주소: ${url}` : `도우미를 못 켰어요(번호 ${portOf(projectDir)} 를 다른 프로그램이 씀) — 대신 파일: ${pathToFileURL(file).href} (저절로 새로 고침 안 됨)`);
  } else if (cmd === 'serve') { await serve(projectDir); }
  else { console.log('쓰는 법: sb.mjs record|start|render|open|serve (훅·명령이 부름)'); }
}
