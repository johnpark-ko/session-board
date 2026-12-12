#!/usr/bin/env node
// 세션 지휘판(혼자 도는 플러그인 — 대표 n0668): 서버 없음.
//   훅이 `sb.mjs record` 로 일(지시·도구·팀·오류·끝)을 <프로젝트>/.claude/session-board/events.jsonl 에 한 줄씩 적고,
//   그때마다 같은 폴더 board.html(자료를 품은 HTML 한 장)을 다시 만든다 → 인앱 브라우저가 몇 초마다 다시 읽어 실시간처럼 보임.
//   `sb.mjs start` 세션 시작 알림(세션에 한 줄) · `sb.mjs render` 화면 파일을 만들고 file:// 주소를 찍음.
// 맥·윈도우·리눅스 공통(Node 18 이상 · 외부 라이브러리 없음 · 맥 전용 명령 없음).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { stateOf as boardStateOf, projectsOf, emptyOf } from './command-api.mjs';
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

/** 줄바꿈은 살리고 길이만 자름(대화 말풍선용). */
const cutKeep = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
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
    case 'Stop': return typeof h.last_assistant_message === 'string' && h.last_assistant_message.trim() ? { ...e, reply: mask(cutKeep(h.last_assistant_message, 600)) } : e;
    case 'SessionEnd': return e;
    default: return null;
  }
}

const addDoc = (f, L) => { const d = f.docs.find((x) => x.path === L.doc); if (d) d.ts = L.ts; else f.docs.push({ path: L.doc, kind: L.dkind || 'doc', ts: L.ts }); };

/** 문서·시안 파일인가(이 폴더 안 · .md/.html) → 'doc' | 'mock' | ''. 시안 = docs/design 안의 .html 이거나 board-options 를 품은 것. */
export function docKind(rel) {
  if (!rel || /^\.\.|^[\\/]|^[A-Za-z]:/.test(rel)) return '';
  if (/\.html?$/i.test(rel)) return /(^|[\\/])design[\\/]/i.test(rel) ? 'mock' : 'doc';
  return /\.(md|markdown|txt)$/i.test(rel) ? 'doc' : '';
}

export const MAX_ITEMS = 60; // 칸 하나에 남기는 자세한 줄 수

const newFlow = (text, ts) => ({ text, start: ts, nodes: [], done: null, waiting: null, team: [], tasks: [], files: [], docs: [], reply: '' });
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
    if (L.ev === 'Stop') { if (L.reply) f.reply = L.reply; f.done = L.ts; f.waiting = null; for (const n of f.nodes) n.running = 0; for (const t of f.team) if (!t.end) t.end = L.ts; continue; }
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
      if (L.doc && L.ev === 'PostToolUse') addDoc(f, L);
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
      if (L.file && L.ev === 'PostToolUse' && !f.files.includes(L.file)) f.files.push(L.file);
      if (L.doc && L.ev === 'PostToolUse') addDoc(f, L);
      const m = [...f.nodes].reverse().find((x) => x.kind === kind && x.running > 0) || n;
      if (!m) continue;
      m.running = Math.max(0, m.running - 1); m.end = L.ts; f.waiting = null; f.perm = false;
      const it = (L.id && m.items.find((x) => x.id === L.id)) || [...m.items].reverse().find((x) => !x.end);
      if (it) { it.end = L.ts; it.ms = L.ms ?? (new Date(L.ts) - new Date(it.start)); }
      if (L.ev === 'PostToolUseFailure') { m.errors.push(`${L.label || L.tool}: ${L.err || '실패'}`); if (it) it.err = L.err || '실패'; }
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

const stateOf = (f) => (f.waiting ? ['wait', '⏸ 허락·답 기다림'] : !f.done ? ['live', '● 일하는 중'] : ['done', '✓ 끝']);
const nodeState = (n) => (n.errors.length ? 'err' : n.running ? 'live' : 'done');
const fid = (s, i) => `${s.sid.slice(0, 8)}-${i}`;
/** 지시 글 → 주제 열쇠(모드가 같은 열쇠로 mod.json topics 에 적음). */
export const topicKey = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
const inFlow = (f, ts, now) => ts >= f.start && ts <= (f.done || now);

/** 흐름 그림 한 장(가운데): 지시 → 칸들 → 끝 + 팀 곁가지. 칸을 누르면 오른쪽 자세히. */
function chainHtml(f, id, now) {
  const st = stateOf(f);
  const nodes = f.nodes.map((n, j) => {
    const k = KINDS[n.kind]; const more = n.labels.length > 3 ? ` 외 ${n.labels.length - 3}` : '';
    return `<button class="node ${nodeState(n)}" data-n="${id}.${j}"><div class="nh"><span>${k.icon} ${k.name}</span><b>${n.count}</b></div>`
      + `<div class="nl">${n.labels.slice(-3).map(esc).join('<br>')}${more ? `<i>${more}</i>` : ''}</div>`
      + (n.errors.length ? `<div class="ne">✗ ${esc(n.errors[n.errors.length - 1])}</div>` : '') + `</button>`;
  });
  const head = `<button class="node first" data-n="${id}.h"><div class="nh"><span>💬 지시</span><em>${hm(f.start)}</em></div><div class="nl">${esc(f.text)}</div></button>`;
  const tail = `<div class="node last ${st[0]}"><div class="nh"><span>${st[1]}</span><em>${dur(f.start, f.done || now)}</em></div>${f.waiting ? `<div class="nl">${esc(f.waiting)}</div>` : ''}</div>`;
  const team = f.team.length ? `<div class="team"><span class="br">↳</span>${f.team.map((t) => `<span class="tm ${t.end ? 'done' : 'live'}${t.errors ? ' err' : ''}" title="${esc(t.labels.slice(-5).join(' · '))}">👥 ${esc(t.type)} · ${t.count}${t.end ? ` · ${dur(t.start, t.end)}` : ' · 하는 중'}</span>`).join('')}<span class="note">끝나면 본 흐름에 합쳐짐</span></div>` : '';
  return `<div class="chain">${[head, ...nodes, tail].join('<span class="ar">→</span>')}</div>${team}`;
}

/** 시간표(지시 하나): 칸마다 언제부터 언제까지. */
function timeHtml(f, now) {
  const t0 = +new Date(f.start), t1 = Math.max(+new Date(f.done || now), t0 + 1000), span = t1 - t0;
  const pct = (t) => Math.max(0, Math.min(100, ((+new Date(t) - t0) / span) * 100));
  const row = (icon, name, a, b, cls) => `<div class="tr"><span>${icon} ${esc(name)}</span><div class="tt"><i class="${cls}" style="left:${pct(a).toFixed(1)}%;width:${Math.max(1.5, pct(b) - pct(a)).toFixed(1)}%"></i></div></div>`;
  const rows = [
    ...f.nodes.map((n) => row(KINDS[n.kind].icon, KINDS[n.kind].name, n.start, n.running ? now : n.end, n.errors.length ? 'err' : n.kind)),
    ...f.team.map((t) => row('👥', t.type, t.start, t.end || now, 'team')),
  ];
  return rows.length ? `<div class="tl">${rows.join('')}<div class="tr"><span></span><small>${hm(f.start)} ─ ${hm(f.done || now)} · ${dur(f.start, f.done || now)}</small></div></div>` : '<p class="empty">아직 한 일이 없어요.</p>';
}

/** 칸 배지: 🎨 시안 · 📄 문서 · ✅ 확인 — 누르면 그 시안·문서·확인 결과로(대표 q15 A — 지휘판 타임라인과 같게). */
function badgesHtml(docs, asks, id) {
  const m = docs.filter((d) => d.kind === 'mock'), d = docs.filter((x) => x.kind === 'doc'), c = asks.filter((a) => a.checks && a.checks.length);
  return `<span class="bds">${m.length ? `<button class="bdg" data-doc="${esc(m[m.length - 1].path)}" data-kind="mock" title="시안 ${m.length}">🎨${m.length > 1 ? `<sup>${m.length}</sup>` : ''}</button>` : ''}`
    + `${d.length ? `<button class="bdg" data-doc="${esc(d[d.length - 1].path)}" data-kind="doc" title="문서 ${d.length}">📄${d.length > 1 ? `<sup>${d.length}</sup>` : ''}</button>` : ''}`
    + `${c.length ? `<button class="bdg" data-f="${id}" data-tab="det" title="확인 결과">✅</button>` : ''}</span>`;
}

/** 타임라인(세션 전체 — 지휘판 타임라인 보기와 같게): 세로 줄 · 지시마다 점 · 그 아래 일 칸 카드(맨 위가 최근). */
function sessionTimelineHtml(order, asksOf, now) {
  if (!order.length) return '<p class="empty">아직 일이 없어요.</p>';
  return `<ol class="tld">${order.map(({ f, id }) => {
    const st = stateOf(f); const asks = asksOf(f);
    const kids = f.nodes.slice().reverse().map((n) => {
      const k = KINDS[n.kind]; const docs = f.docs.filter((d) => d.ts >= n.start && d.ts <= (n.running ? now : n.end));
      return `<div class="it ${n.errors.length ? 'err' : n.running ? 'run' : 'done'}"><div class="h">${n.running ? '<span class="spin"></span>' : ''}<b>${k.icon} ${k.name} ${n.count}</b><span class="chip ${n.errors.length ? 'err' : n.running ? 'run' : 'done'}">${n.errors.length ? '실패' : n.running ? '하는 중' : '끝'}</span>${badgesHtml(docs, [], id)}</div>`
        + `<p class="sm">${n.labels.slice(-3).map(esc).join(' · ')}</p>${n.errors.length ? `<p class="sm bad">✗ ${esc(n.errors[n.errors.length - 1])}</p>` : ''}<p class="mt"><span>${hm(n.start)} → ${n.running ? '지금' : hm(n.end)}</span></p></div>`;
    }).join('');
    const team = f.team.map((t) => `<div class="it ${t.end ? 'done' : 'run'}"><div class="h"><b>👥 ${esc(t.type)}</b><span class="chip ${t.end ? 'done' : 'run'}">${t.end ? '끝' : '하는 중'}</span></div><p class="mt"><span>${hm(t.start)} → ${t.end ? hm(t.end) : '지금'} · 일 ${t.count}</span></p></div>`).join('');
    const wait = f.waiting && !f.done ? `<button class="act" data-f="${id}">▶ 내 차례 — ${esc(f.waiting)} (채팅 창에서)</button>` : '';
    return `<li class="${st[0]}"><div class="h"><span class="t">${hm(f.start)}</span><button class="lk" data-f="${id}"><b>${esc(cut(f.text, 60))}</b></button><span class="chip ${st[0] === 'live' ? 'run' : st[0]}">${st[1]}</span>${badgesHtml(f.docs, asks, id)}<span class="dur">${f.done ? dur(f.start, f.done) : dur(f.start, now) + '째'}</span></div>`
      + `<div class="kids">${wait}${team}${kids || '<p class="none">아직 일 칸 없음</p>'}</div></li>`;
  }).join('')}</ol>`;
}

/** 오른쪽 칸(대표 q10 A · q11 A · q13 B): 자세히(확인 결과 포함) · 대화 · 문서 탭. */
function sideHtml(f, id, asks, now) {
  const tasks = f.tasks.length ? `<dt>할 일 ${f.tasks.filter((t) => t.done).length}/${f.tasks.length}</dt><dd><ol class="todo">${f.tasks.map((t, i) => `<li class="${t.done ? 'ok' : i === f.tasks.findIndex((x) => !x.done) ? 'now' : ''}">${t.done ? '✓ ' : ''}${esc(t.subject)}</li>`).join('')}</ol></dd>` : '';
  const files = f.files.length ? `<dt>이번 지시에서 바뀐 파일 ${f.files.length}</dt><dd>${f.files.map(esc).join(' · ')}</dd>` : '';
  const checks = asks.filter((a) => a.checks && a.checks.length).map((a) => `<dt>✅ 확인 — ${esc(a.title)}</dt><dd><ul class="cks">${a.checks.map((c, i) => { const m = a.marks ? a.marks[i] : null; return `<li class="${m || 'none'}">${m === 'ok' ? '✓ 맞음' : m === 'no' ? '✗ 다름' : '· 안 봄'} — ${esc(c)}</li>`; }).join('')}</ul>${a.pick != null && a.options ? `<small>고른 것: ${esc(a.options[a.pick])}</small>` : ''}</dd>`).join('');
  const sum = `<div class="det" data-d="${id}.h"><h3>💬 ${esc(f.text)}</h3><dl><dt>상태</dt><dd>${stateOf(f)[1]} · ${dur(f.start, f.done || now)}</dd>`
    + `<dt>한 일</dt><dd>${f.nodes.map((n) => `${KINDS[n.kind].icon} ${n.count}`).join(' · ') || '없음'}${f.team.length ? ` · 👥 ${f.team.length}` : ''}</dd>${checks}${tasks}${files}</dl></div>`;
  const per = f.nodes.map((n, j) => {
    const k = KINDS[n.kind];
    const items = n.items.length ? n.items.slice().reverse().map((it) => `<li class="${it.err ? 'err' : it.end ? '' : 'live'}"><b>${esc(it.label)}</b>${it.cmd && it.cmd !== it.label ? `<code>${esc(it.cmd)}</code>` : ''}<small>${hm(it.start)}${it.end ? ` · ${it.ms != null && it.ms < 60000 ? `${(it.ms / 1000).toFixed(1)}초` : dur(it.start, it.end)}` : ' · 하는 중'}</small>${it.err ? `<em>✗ ${esc(it.err)}</em>` : ''}</li>`).join('') : n.labels.map((l) => `<li><b>${esc(l)}</b></li>`).join('');
    return `<div class="det" data-d="${id}.${j}" hidden><h3>${k.icon} ${k.name} ${n.count}</h3><dl><dt>걸린 시간</dt><dd>${dur(n.start, n.running ? now : n.end)}</dd><dt>한 번씩</dt><dd><ul class="its">${items}</ul></dd>${files && n.kind === 'edit' ? files : ''}</dl></div>`;
  }).join('');
  const talk = [`<div class="bub me">${esc(f.text)}</div>`,
    ...asks.map((a) => `<div class="bub qa"><b>❓ ${esc(a.title)}</b>${a.answer ? `<pre>${esc(a.answer)}</pre>` : '<small>답 기다리는 중</small>'}</div>`),
    f.reply ? `<div class="bub cl"><pre>${esc(f.reply)}</pre></div>` : `<div class="bub cl dim">${f.done ? '(마지막 답 없음)' : '일하는 중…'}</div>`].join('');
  const docs = f.docs.length ? f.docs.slice().reverse().map((d) => `<button class="dl" data-doc="${esc(d.path)}" data-kind="${d.kind}">${d.kind === 'mock' ? '🎨' : '📄'} ${esc(base(d.path))}<small>${hm(d.ts)} · ${esc(d.path)}</small></button>`).join('') : '<p class="empty">이 지시에서 쓴 문서·시안이 없어요.</p>';
  return `<div class="stabs"><button data-tab="det">자세히</button><button data-tab="talk">대화</button><button data-tab="docs">문서 ${f.docs.length || ''}</button></div>`
    + `<div class="sp-det">${sum}${per}</div><div class="sp-talk" hidden>${talk}</div><div class="sp-docs" hidden>${docs}</div>`;
}

/** 알림 띠(대표 q14 B — 맨 위 띠만): 허락 기다림 · 실패 · 방금 끝남. */
function bannerHtml(order, now) {
  const w = order.filter(({ f }) => f.waiting && !f.done);
  const live = order.find(({ f }) => !f.done);
  const failed = live && live.f.nodes.some((n) => n.errors.length) ? live : null;
  const last = order.find(({ f }) => f.done);
  const out = [];
  for (const { f, id } of w) out.push(`<button class="banner b-wait" data-f="${id}">${f.perm ? '🔐' : '⏸'} ${esc(f.waiting)} — 채팅 창에서 답해 주세요 · ${esc(cut(f.text, 40))}</button>`);
  if (failed) { const n = failed.f.nodes.filter((x) => x.errors.length).pop(); out.push(`<button class="banner b-bad" data-f="${failed.id}">✗ 실패 — ${esc(n.errors[n.errors.length - 1])}</button>`); }
  if (!w.length && !live && last && (+new Date(now) - +new Date(last.f.done)) < 10 * 60000) out.push(`<button class="banner b-ok" data-f="${last.id}">✓ 끝 — ${esc(cut(last.f.text, 50))} · ${dur(last.f.start, last.f.done)}</button>`);
  return out.join('');
}

/** 시안 파일의 고르기 보기(`<meta name="board-options" content="A: … | B: …">`). */
export function optionsOf(html) {
  const m = /<meta\s+name=["']board-options["']\s+content=["']([^"']*)["']/i.exec(String(html || ''));
  return m ? m[1].split('|').map((x) => x.trim()).filter(Boolean).slice(0, 8) : [];
}

/** 화면 HTML 한 장(자료를 품음 · 바깥 파일·인터넷 안 씀) — 세 칸(대표 q03 A): 왼쪽 주제별 지시 목록(q08 B) · 가운데 흐름/시간표/타임라인(q05·q15 A)·문서·시안 보기(q11·q12 A) · 오른쪽 자세히·대화·문서(q10 A). */
export function renderHtml(sessions, { project = '', now = new Date().toISOString(), mod = {}, mockOptions = {} } = {}) {
  const topics = mod.topics || {}, allAsks = Array.isArray(mod.asks) ? mod.asks : [];
  const all = sessions.flatMap((s) => s.flows.map((f, i) => ({ s, f, i, id: fid(s, i) }))).sort((a, b) => (a.f.start < b.f.start ? 1 : -1)).slice(0, SHOW_FLOWS);
  const order = [...all.filter((x) => !x.f.done), ...all.filter((x) => x.f.done)];
  const asksOf = (f) => allAsks.filter((a) => a.ts && inFlow(f, a.ts, now));
  const live = order.some((x) => !x.f.done);
  const fails = all.reduce((a, x) => a + x.f.nodes.reduce((b, n) => b + n.errors.length, 0), 0);
  const tools = all.reduce((a, x) => a + x.f.nodes.reduce((b, n) => b + n.count, 0), 0);
  // 주제별 묶음: 하는 중이 있는 주제가 위 · 주제 안은 하는 중 → 최근 순
  const groups = new Map();
  for (const x of order) { const t = topics[topicKey(x.f.text)] || (x.f.done ? '기타' : '분류 중'); if (!groups.has(t)) groups.set(t, []); groups.get(t).push(x); }
  const hasTopics = Object.keys(topics).length > 0;
  let k = 0;
  const list = [...groups.entries()].map(([t, xs]) => `${hasTopics ? `<div class="grp" data-g="${esc(t)}">▾ ${esc(t)} <small>${xs.length}</small></div>` : ''}${xs.map(({ s, f, id }) => {
    const st = stateOf(f); const errs = f.nodes.some((n) => n.errors.length);
    return `<button class="it ${st[0]}${k++ >= 5 && f.done ? ' old' : ''}" data-f="${id}" data-s="${esc(s.sid)}" data-t="${esc(f.start)}" data-end="${f.done ? 1 : 0}"><span class="t">${esc(cut(f.text, 60))}</span><small>${st[1]} · ${hm(f.start)} · ${dur(f.start, f.done || now)}${errs ? ' · <b class="bad">실패</b>' : ''}${f.docs.length ? ` · ${f.docs.some((d) => d.kind === 'mock') ? '🎨' : '📄'}` : ''}</small></button>`;
  }).join('')}`).join('');
  const centers = order.map(({ f, id }) => `<section class="fv" data-f="${id}" hidden><div class="vflow">${chainHtml(f, id, now)}</div><div class="vtime" hidden>${timeHtml(f, now)}</div></section>`).join('');
  const sides = order.map(({ f, id }) => `<section class="fd" data-f="${id}" hidden>${sideHtml(f, id, asksOf(f), now)}</section>`).join('');
  const mopts = `<script type="application/json" id="mopts">${JSON.stringify(mockOptions).replace(/</g, '\\u003c')}</script>`;
  const body = all.length
    ? `<div id="banners">${bannerHtml(order, now)}</div><div class="cols"><nav class="lst"><input id="q" placeholder="지시 찾기">${list}<button id="more" class="more" hidden>▸ 끝난 지시 더 보기</button></nav>`
      + `<div class="mid"><div class="vt"><span id="vtitle">흐름 그림</span><div class="seg"><button data-v="flow" aria-pressed="true">흐름</button><button data-v="time" aria-pressed="false">시간표</button><button data-v="tl" aria-pressed="false">타임라인</button></div></div>`
      + `<div class="vview">${centers}</div><div class="vtl" hidden>${sessionTimelineHtml(order, asksOf, now)}</div>`
      + `<div id="viewer" hidden><div class="vh"><b id="vname"></b><span class="sp"></span><button id="vclose">✕ 닫기</button></div><div id="vbody"></div><div id="vpick" hidden></div></div>`
      + `<p class="note">칸을 누르면 오른쪽에 자세히 · 빨강 = 실패 · 주황 = 허락·답 기다림 · 점 = 아직 안 본 결과 · 🎨 시안 · 📄 문서</p></div><aside class="side">${sides}<div id="say" hidden><textarea id="saytext" rows="3" maxlength="2000" placeholder="Claude 에게 보낼 말 (Ctrl·⌘+Enter 로 보내기)"></textarea><div class="sayb"><small id="saysaid"></small><span class="sp"></span><button id="saysend">보내기</button></div></div></aside></div>${mopts}`
    : '<p class="empty">아직 적힌 일이 없어요 — 채팅으로 지시하면 여기에 흐름이 생겨요.</p>';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>세션 지휘판 · ${esc(project)}</title><style>${CSS}</style></head><body data-live="${live ? 1 : 0}"><header><span class="dot ${live ? 'live' : ''}"></span><h1>세션 지휘판</h1><small>${esc(project)} · ${hm(now)} 기준</small><span class="sp"></span><a class="pill" href="/command/" title="대표님 지휘판과 같은 화면으로">지휘판 모양으로 ↗</a><span class="pill">지시 ${all.length} · 일 ${tools}</span>${fails ? `<span class="pill bad">실패 ${fails}</span>` : ''}</header>
<main id="m">${body}</main>
<script>(${client.toString()})()</script></body></html>`;
}

const CSS = `
:root{--bg:#f6f7f9;--card:#fff;--ink:#1d2330;--sub:#6b7280;--line:#dfe3ea;--live:#2563eb;--done:#16a34a;--err:#dc2626;--wait:#d97706;--team:#7c3aed;--sel:#dbeafe}
@media (prefers-color-scheme:dark){:root{--bg:#14171c;--card:#1d2128;--ink:#e6e8ec;--sub:#9aa3b2;--line:#2d333d;--sel:#1e3a5f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,"Segoe UI","Malgun Gothic",sans-serif}
button{font:inherit;color:inherit;text-align:left;cursor:pointer}
header{position:sticky;top:0;background:var(--card);border-bottom:1px solid var(--line);padding:8px 12px;display:flex;gap:8px;align-items:center;z-index:2}
header h1{font-size:15px;margin:0}header small{color:var(--sub)}.sp{flex:1}.dot{width:8px;height:8px;border-radius:50%;background:var(--done)}.dot.live{background:var(--live)}
.pill{border:1px solid var(--line);border-radius:999px;padding:1px 9px;font-size:12px;font-weight:700}.pill.bad,.bad{color:var(--err);border-color:var(--err)}
main{padding:10px 12px}.empty,.note,.none{color:var(--sub);font-size:12px}
.banner{display:block;width:100%;border-radius:10px;padding:8px 12px;margin:0 0 8px;font-weight:700;font-size:13px;border:1px solid}
.b-wait{border-color:var(--wait);background:color-mix(in srgb,var(--wait) 12%,var(--card))}.b-bad{border-color:var(--err);background:color-mix(in srgb,var(--err) 10%,var(--card))}.b-ok{border-color:var(--done);background:color-mix(in srgb,var(--done) 10%,var(--card))}
.cols{display:grid;grid-template-columns:minmax(150px,220px) 1fr minmax(220px,320px);gap:10px;align-items:start}
@media (max-width:820px){.cols{grid-template-columns:1fr}}
.lst{display:flex;flex-direction:column;gap:6px}.lst input{font:inherit;font-size:13px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.grp{font-size:12px;font-weight:800;color:var(--sub);margin:6px 0 0}.grp small{font-weight:600}
.it{position:relative;border:1px solid var(--line);border-left:4px solid var(--done);border-radius:10px;background:var(--card);padding:6px 8px}.it.live{border-left-color:var(--live)}.it.wait{border-left-color:var(--wait)}
.lst .it.on{outline:2px solid var(--live);background:var(--sel)}.it .t{display:block;font-weight:600;overflow-wrap:anywhere}.it small{color:var(--sub);font-size:11px}
.it.new::after{content:"";position:absolute;top:7px;right:7px;width:8px;height:8px;border-radius:50%;background:var(--err)}
.more{border:0;background:none;color:var(--sub);font-size:12px;padding:2px}
.mid,.side{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px;min-width:0}
.vt{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-weight:700;font-size:13px}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}.seg button{border:0;background:var(--card);padding:3px 12px;font-size:12px;font-weight:700}.seg button[aria-pressed=true]{background:var(--live);color:#fff}
.vflow{overflow-x:auto}.chain{display:flex;align-items:stretch;gap:6px;min-width:min-content}.ar{align-self:center;color:var(--sub)}
.node{border:1px solid var(--line);border-radius:8px;padding:6px 8px;min-width:110px;max-width:220px;background:var(--bg)}
.node.first{min-width:150px;max-width:260px;border-color:var(--team)}.node.live{border-color:var(--live)}.node.err{border-color:var(--err)}.node.last.done{border-color:var(--done)}.node.last.wait{border-color:var(--wait)}
.node.on{outline:2px dashed var(--live);outline-offset:2px}
.nh{display:flex;justify-content:space-between;gap:8px;font-weight:600;font-size:13px}.nh b,.nh em{color:var(--sub);font-weight:500;font-style:normal}
.nl{color:var(--sub);font-size:12px;margin-top:3px;overflow-wrap:anywhere}.nl i{display:block}.ne{color:var(--err);font-size:12px;margin-top:3px;overflow-wrap:anywhere}
.node.live:not(.last) .nh span::after,.spin{content:"";display:inline-block;width:8px;height:8px;margin-left:6px;border:2px solid var(--live);border-right-color:transparent;border-radius:50%;animation:r 1s linear infinite}
@keyframes r{to{transform:rotate(360deg)}}
.team{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0 0 40px;font-size:12px}.br{color:var(--sub)}
.tm{border:1px dashed var(--team);color:var(--team);border-radius:999px;padding:1px 8px}.tm.done{opacity:.75}.tm.err{border-color:var(--err);color:var(--err)}
.tl{font-size:12px}.tr{display:grid;grid-template-columns:110px 1fr;gap:6px;align-items:center;margin:3px 0}.tt{position:relative;height:14px;background:var(--bg);border-radius:4px}
.tt i{position:absolute;top:0;bottom:0;border-radius:4px;background:var(--live)}.tt i.read{background:var(--sub)}.tt i.team{background:var(--team)}.tt i.err{background:var(--err)}.tt i.sys{background:var(--wait)}.tr small{color:var(--sub)}
.tld{position:relative;margin:0;padding:0 0 0 24px}.tld::before{content:"";position:absolute;left:9px;top:6px;bottom:6px;width:2px;background:var(--line)}
.tld>li{list-style:none;position:relative;margin:0 0 14px}.tld>li::before{content:"";position:absolute;left:-20px;top:6px;width:12px;height:12px;border-radius:50%;background:#B39DDB;border:2px solid var(--card)}
.tld>li.wait::before{background:#FFB74D}.tld>li.done::before{background:#9aa5ae}
.tld .h{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.tld .t{font-size:11px;color:var(--sub);min-width:64px}.tld .dur{font-size:11px;color:var(--sub);margin-left:auto}
.tld .lk{border:0;background:none;padding:0}.tld .kids{margin:6px 0 0 70px;display:flex;flex-direction:column;gap:8px}
.tld .it{border-left-width:1px;padding:8px 10px}.tld .it.run{border-color:var(--live);box-shadow:0 0 0 3px var(--sel)}.tld .it.err{border-color:var(--err)}.tld .it.done{opacity:.9}
.tld .sm{margin:4px 0 0;font-size:12.5px;overflow-wrap:anywhere}.tld .mt{margin:6px 0 0;font-size:11px;color:var(--sub)}
.act{border:0;background:none;padding:0;font-size:12px;font-weight:800;color:var(--wait)}
.chip{font-size:11px;font-weight:800;border-radius:999px;padding:0 8px;border:1px solid var(--line)}.chip.run{color:var(--live);border-color:var(--live)}.chip.wait{color:var(--wait);border-color:var(--wait)}.chip.done{color:var(--sub)}.chip.err{color:var(--err);border-color:var(--err)}
.bds{display:inline-flex;gap:4px}.bdg{position:relative;display:inline-grid;place-items:center;width:26px;height:26px;border-radius:8px;border:1px solid var(--line);background:var(--bg);font-size:14px;padding:0}
.bdg sup{position:absolute;top:-5px;right:-5px;font-size:10px;font-weight:800;background:var(--err);color:#fff;border-radius:999px;padding:0 4px;line-height:14px}
@media (max-width:820px){.tld .kids{margin-left:0}}
#viewer{border:1px solid var(--line);border-radius:10px;overflow:hidden}.vh{display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--bg);border-bottom:1px solid var(--line);font-size:13px}.vh button{border:1px solid var(--line);border-radius:999px;background:var(--card);padding:2px 10px;font-size:12px}
#vbody iframe{display:block;width:100%;height:calc(100vh - 230px);min-height:260px;border:0;background:#fff}#vbody pre{margin:0;padding:12px;white-space:pre-wrap;font:13px/1.55 inherit;max-height:70vh;overflow:auto}
#vpick{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;border-top:1px solid var(--line)}#vpick button{border:1px solid var(--line);border-radius:999px;background:var(--card);padding:4px 12px;font-size:12px;font-weight:700}
#vpick button.on{background:var(--live);color:#fff;border-color:var(--live)}#vpick .send{background:var(--live);color:#fff;border-color:var(--live)}
.stabs{display:flex;gap:4px;margin-bottom:8px}.stabs button{border:1px solid var(--line);border-radius:999px;background:var(--card);padding:2px 10px;font-size:12px;font-weight:700}.stabs button.on{background:var(--live);color:#fff;border-color:var(--live)}
.det h3{font-size:14px;margin:0 0 6px;overflow-wrap:anywhere}.det dl{margin:0;font-size:12px}.det dt{color:var(--sub);margin-top:8px}.det dd{margin:2px 0 0;overflow-wrap:anywhere}
.todo,.its,.cks{margin:2px 0 0;padding-left:18px}.todo .ok{color:var(--sub)}.todo .now{font-weight:700;color:var(--live)}.cks .ok{color:var(--done)}.cks .no{color:var(--err)}.cks .none{color:var(--sub)}
.its li{margin:4px 0}.its b{font-weight:600}.its code{display:block;font-size:11px;background:var(--bg);padding:1px 4px;border-radius:4px;overflow-wrap:anywhere}.its small{display:block;color:var(--sub)}.its em{display:block;color:var(--err);font-style:normal}.its li.err b{color:var(--err)}
.bub{border-radius:12px;padding:7px 10px;margin:6px 0;font-size:13px;overflow-wrap:anywhere}.bub pre{margin:4px 0 0;white-space:pre-wrap;font:inherit}.bub.me{background:var(--live);color:#fff;margin-left:20%}.bub.cl{background:var(--bg)}.bub.dim{color:var(--sub)}.bub.qa{border:2px solid var(--wait)}.bub small{display:block;color:var(--sub)}
#say{margin-top:8px;border-top:1px solid var(--line);padding-top:8px}#say textarea{width:100%;font:inherit;font-size:13px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);resize:vertical}
.sayb{display:flex;align-items:center;gap:6px;margin-top:4px}.sayb small{color:var(--sub);font-size:11px}#saysend{border:1px solid var(--live);border-radius:999px;background:var(--live);color:#fff;padding:3px 14px;font-size:12px;font-weight:700}
.dl{display:block;width:100%;border:1px solid var(--line);border-radius:8px;background:var(--card);padding:6px 8px;margin:0 0 6px}.dl small{display:block;color:var(--sub);font-size:11px;overflow-wrap:anywhere}
`;

/** 화면 안 작은 프로그램(서버 없음): 고르기·보기 바꾸기·찾기·안 본 점·오른쪽 탭·문서/시안 보기·시안 고르기 보내기 · 몇 초마다 새 화면을 받아 바꿔 끼움(고른 것 유지). */
function client() {
  var K = 'sb-ui', SEEN = 'sb-seen', http = location.protocol.indexOf('http') === 0;
  var ui = {}; try { ui = JSON.parse(sessionStorage.getItem(K) || '{}'); } catch (e) {}
  var seen = {}; try { seen = JSON.parse(localStorage.getItem(SEEN) || '{}'); } catch (e) {}
  var save = function () { try { sessionStorage.setItem(K, JSON.stringify(ui)); localStorage.setItem(SEEN, JSON.stringify(seen)); } catch (e) {} };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var mopts = {}; var readOpts = function () { try { mopts = JSON.parse((document.getElementById('mopts') || {}).textContent || '{}'); } catch (e) { mopts = {}; } };
  function viewer() {
    var v = document.getElementById('viewer'); if (!v) return;
    var d = ui.doc; v.hidden = !d;
    var vv = document.querySelector('.vview'), vt = document.querySelector('.vtl');
    if (d) { if (vv) vv.hidden = true; if (vt) vt.hidden = true; }
    if (!d) return;
    var name = document.getElementById('vname'); if (name.textContent !== d.path) {
      name.textContent = (d.kind === 'mock' ? '🎨 ' : '📄 ') + d.path;
      var body = document.getElementById('vbody'), url = '/doc?f=' + encodeURIComponent(d.path);
      if (!http) body.innerHTML = '<pre>이 화면(파일로 연 것)에서는 문서를 열 수 없어요 — /session-board:open 으로 열어 주세요.</pre>';
      else { // html 은 잠근 틀(sandbox · 바깥과 못 닿음)에 글로 넣음 — 주소로 넣으면 인앱 브라우저가 안 그리는 일이 있음
        var isHtml = /\.html?$/i.test(d.path); body.innerHTML = '<pre>읽는 중…</pre>';
        fetch(url).then(function (r) { return r.ok ? r.text().then(function (t) { return [true, t]; }) : [false, '열 수 없어요(' + r.status + ')']; }).then(function (x) {
          body.innerHTML = '';
          if (isHtml && x[0]) { var fr = document.createElement('iframe'); fr.setAttribute('sandbox', 'allow-scripts'); fr.srcdoc = x[1]; body.appendChild(fr); }
          else { var p = document.createElement('pre'); p.textContent = x[1]; body.appendChild(p); }
        });
      }
    }
    var pk = document.getElementById('vpick'), opts = d.kind === 'mock' ? (mopts[d.path] || []) : [];
    pk.hidden = !opts.length; if (!opts.length) return;
    pk.innerHTML = '<b>고르기</b>' + opts.map(function (o, i) { return '<button data-opt="' + i + '" class="' + (ui.pick === i ? 'on' : '') + '"></button>'; }).join('') + '<span class="sp"></span><button class="send" id="vsend">보내기</button><small id="vsent"></small>';
    $$('#vpick [data-opt]').forEach(function (b) { b.textContent = opts[+b.dataset.opt]; });
  }
  function apply() {
    readOpts();
    var items = $$('.lst .it'); if (!items.length) return;
    if (ui.follow) { var nf = items.filter(function (b) { return b.dataset.s === ui.follow.s && b.dataset.t > ui.follow.t; })[0]; if (nf) { ui.f = nf.dataset.f; ui.follow = null; } }
    var f = ui.f && document.querySelector('.lst .it[data-f="' + ui.f + '"]') ? ui.f : items[0].dataset.f; ui.f = f;
    var it0 = document.querySelector('.lst .it[data-f="' + f + '"]'); if (it0 && it0.dataset.end === '1') seen[f] = 1;
    var q = (ui.q || '').trim().toLowerCase(), inp = document.getElementById('q'); if (inp && inp.value !== (ui.q || '')) inp.value = ui.q || '';
    var hidOld = 0;
    items.forEach(function (b) {
      var match = !q || b.textContent.toLowerCase().indexOf(q) >= 0;
      var old = b.classList.contains('old') && !ui.more && !q;
      if (old && match) hidOld++;
      b.hidden = !match || old; b.classList.toggle('on', b.dataset.f === f);
      b.classList.toggle('new', b.dataset.end === '1' && !seen[b.dataset.f]);
    });
    var more = document.getElementById('more'); if (more) { more.hidden = !hidOld; more.textContent = '▸ 끝난 지시 ' + hidOld + '개 더 보기'; }
    $$('.fv,.fd').forEach(function (s) { s.hidden = s.dataset.f !== f; });
    var v = ui.v || 'flow';
    var vv = document.querySelector('.vview'), vt = document.querySelector('.vtl');
    if (vv) vv.hidden = v === 'tl'; if (vt) vt.hidden = v !== 'tl';
    $$('.vflow').forEach(function (e) { e.hidden = v !== 'flow'; }); $$('.vtime').forEach(function (e) { e.hidden = v !== 'time'; });
    $$('.seg button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === v && !ui.doc)); });
    var tab = ui.tab || 'det';
    $$('.fd[data-f="' + f + '"] .stabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
    $$('.fd[data-f="' + f + '"] .sp-det,.fd[data-f="' + f + '"] .sp-talk,.fd[data-f="' + f + '"] .sp-docs').forEach(function (e) { e.hidden = e.className !== 'sp-' + tab; });
    var say = document.getElementById('say'); if (say) say.hidden = !(http && tab === 'talk');
    var n = ui.n && ui.n.indexOf(f + '.') === 0 && document.querySelector('.fd[data-f="' + f + '"] [data-d="' + ui.n + '"]') ? ui.n : f + '.h';
    $$('.fd[data-f="' + f + '"] .det').forEach(function (d) { d.hidden = d.dataset.d !== n; });
    $$('.node').forEach(function (x) { x.classList.toggle('on', x.dataset.n === n && n.slice(-2) !== '.h'); });
    viewer();
    save();
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.doc) { ui.doc = { path: b.dataset.doc, kind: b.dataset.kind || 'doc' }; ui.pick = null; var nm = document.getElementById('vname'); if (nm) nm.textContent = ''; }
    else if (b.id === 'vclose') { ui.doc = null; }
    else if (b.dataset.opt != null) { ui.pick = +b.dataset.opt; }
    else if (b.id === 'vsend') {
      var d = ui.doc, o = d && (mopts[d.path] || [])[ui.pick];
      if (!o) { document.getElementById('vsent').textContent = '먼저 하나를 골라 주세요'; return; }
      fetch('/pick', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file: d.path, option: o }) })
        .then(function (r) { document.getElementById('vsent').textContent = r.ok ? '보냈어요 — Claude 에게 전달돼요' : '못 보냈어요(' + r.status + ')'; });
      return;
    }
    else if (b.id === 'saysend') { send(); return; }
    else if (b.dataset.tab) { ui.tab = b.dataset.tab; if (b.dataset.f) ui.f = b.dataset.f; }
    else if (b.dataset.f) { ui.f = b.dataset.f; ui.n = null; if (b.classList.contains('lk') || b.classList.contains('act')) { ui.v = 'flow'; ui.doc = null; } }
    else if (b.dataset.n) ui.n = ui.n === b.dataset.n ? null : b.dataset.n;
    else if (b.dataset.v) { ui.v = b.dataset.v; ui.doc = null; }
    else if (b.id === 'more') ui.more = 1;
    apply();
  });
  function send() { // 지휘판 안 대화(대표 n0014 · q19 A): 고른 지시의 그 세션 Claude 에게
    var ta = document.getElementById('saytext'), said = document.getElementById('saysaid'), it = document.querySelector('.lst .it[data-f="' + ui.f + '"]');
    var text = (ta.value || '').trim(); if (!text || !it) { said.textContent = '보낼 말을 써 주세요'; return; }
    said.textContent = '보내는 중…';
    fetch('/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sid: it.dataset.s, text: text }) }).then(function (r) {
      if (!r.ok) { said.textContent = '못 보냈어요(' + r.status + ')'; return; }
      ta.value = ''; said.textContent = '보냈어요 — Claude 가 받으면 새 지시로 위에 떠요';
      ui.follow = { s: it.dataset.s, t: new Date(Date.now() - 5000).toISOString() }; save();
    }).catch(function () { said.textContent = '못 보냈어요'; });
  }
  document.addEventListener('keydown', function (e) { if (e.target.id === 'saytext' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });
  document.addEventListener('input', function (e) { if (e.target.id === 'q') { ui.q = e.target.value; apply(); } });
  apply();
  if (!http) { setTimeout(function () { save(); location.reload(); }, 10000); return; }
  setInterval(function () {
    if (document.activeElement && (document.activeElement.id === 'q' || document.activeElement.id === 'saytext')) return;
    fetch(location.pathname, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
      var d = new DOMParser().parseFromString(t, 'text/html'), h = d.querySelector('header');
      var keep = document.getElementById('viewer'), nm = keep && keep.parentNode ? keep : null;
      var m = d.getElementById('m'); if (!m) return;
      var nv = m.querySelector('#viewer'); if (nm && nv) nv.replaceWith(nm); // 열어 둔 문서·시안은 그대로
      var ks = document.getElementById('say'), ns = m.querySelector('#say'); if (ks && ns) ns.replaceWith(ks); // 쓰던 말도 그대로
      document.getElementById('m').replaceChildren.apply(document.getElementById('m'), Array.prototype.slice.call(m.childNodes));
      if (h) document.querySelector('header').innerHTML = h.innerHTML;
      apply();
    }).catch(function () {});
  }, document.body.dataset.live === '1' ? 2500 : 8000);
}

/** 모드(입력칸 위 한 줄·옆 칸)가 적는 것: 주제(topics) · 옆 칸 물음(asks). 이 파일은 모드만 씀. */
export function readMod(projectDir) { try { return JSON.parse(fs.readFileSync(path.join(dataDir(projectDir), 'mod.json'), 'utf8')) || {}; } catch { return {}; } }

/** 이 폴더 안에서 세션이 쓴 문서·시안만(기록에 있는 것) → 열어도 되는 상대 경로 모음. */
export function allowedDocs(sessions) { const m = new Map(); for (const s of sessions) for (const f of s.flows) for (const d of f.docs || []) m.set(d.path, d.kind); return m; }

export function page(projectDir, now) {
  const sessions = buildFlows(readLines(path.join(dataDir(projectDir), 'events.jsonl')));
  const mockOptions = {};
  for (const [rel, kind] of allowedDocs(sessions)) if (kind === 'mock') { try { mockOptions[rel] = optionsOf(fs.readFileSync(path.join(projectDir, rel), 'utf8').slice(0, 20000)); } catch {} }
  return { sessions, html: renderHtml(sessions, { project: path.basename(projectDir), now, mod: readMod(projectDir), mockOptions }) };
}

export function render(projectDir, now) {
  const dir = dataDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const { html } = page(projectDir, now);
  const out = path.join(dir, 'board.html');
  fs.writeFileSync(out + '.tmp', html); fs.renameSync(out + '.tmp', out); // 읽는 도중 반쪽 파일이 안 보이게
  return out;
}

export function record(projectDir, hookInput, now) {
  const e = entryOf(hookInput, now);
  if (!e) return null;
  const fp = hookInput.tool_input && (hookInput.tool_input.file_path || hookInput.tool_input.notebook_path);
  if (e.file && fp) { const rel = path.relative(projectDir, path.resolve(projectDir, String(fp))).split(path.sep).join('/'); const k = docKind(rel); if (k) { e.doc = rel; e.dkind = k; } }
  const dir = dataDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'events.jsonl');
  fs.appendFileSync(file, JSON.stringify(e) + '\n');
  try { const t = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); if (t.length > KEEP_LINES * 1.25) fs.writeFileSync(file, t.slice(-KEEP_LINES).join('\n') + '\n'); } catch {}
  return render(projectDir, now);
}

/** 프로젝트마다 늘 같은 번호(7700~7799) — 다시 열어도 같은 주소. */
export function portOf(projectDir) { let h = 0; for (const c of path.resolve(projectDir)) h = (h * 31 + c.codePointAt(0)) >>> 0; return 7700 + (h % 100); }

/** 지휘판 화면 파일이 있는 곳: SB_COMMAND_DIR(만들 때 시험용) · 아니면 플러그인 안 command/. */
export function commandDir() { return process.env.SB_COMMAND_DIR || fileURLToPath(new URL('../command/', import.meta.url)); }

/** 요청 몸(JSON · 8KB 까지) → fn(b) 이 돌려준 상태 번호로 답함. */
function readBody(req, res, fn) {
  let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 8000) req.destroy(); });
  req.on('end', () => {
    let b; try { b = JSON.parse(raw); } catch { res.writeHead(400); return res.end(); }
    const r = fn(b || {}); // 번호 하나 · 또는 [번호, JSON 몸]
    if (Array.isArray(r)) { res.writeHead(r[0], { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(r[1])); }
    res.writeHead(r); res.end();
  });
}
/** 화면 → 세션 우편함(inbox.json): 이 도우미만 씀 · 모드가 읽고 자기 세션 것만 전함. 최근 50개만. */
export function pushInbox(projectDir, item) {
  const file = path.join(dataDir(projectDir), 'inbox.json');
  let list = []; try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  list.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: new Date().toISOString(), ...item });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(list.slice(-50))); fs.renameSync(file + '.tmp', file);
}

/** 보기 도우미(대표 n0668): 인앱 브라우저는 PC 파일을 한 번 찍은 사진처럼만 보여 줘서 저절로 새로 고침이 안 됨 →
 *  /open 이 이 작은 도우미를 켜고 http://127.0.0.1:<번호>/ 로 엶. 이 컴퓨터 안에서만(127.0.0.1) · 화면 한 장만 줌 ·
 *  아무도 안 보면 30분 뒤 저절로 꺼짐 — 따로 켜고 끌 것 없음. */
export function serve(projectDir, { port = portOf(projectDir), idleMs = 30 * 60 * 1000 } = {}) {
  let timer; const bump = () => { clearTimeout(timer); timer = setTimeout(() => srv.close(() => process.exit(0)), idleMs); timer.unref?.(); };
  const srv = http.createServer((req, res) => {
    bump();
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/sb-ping') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('session-board ' + path.resolve(projectDir)); }
    if (u.pathname === '/doc') { // 세션이 쓴 문서·시안 하나(기록에 있고 이 폴더 안 · .md/.html 만) — 읽기만
      const rel = u.searchParams.get('f') || ''; const { sessions } = page(projectDir);
      const full = path.resolve(projectDir, rel);
      if (!allowedDocs(sessions).has(rel) || !docKind(rel) || path.relative(projectDir, full).startsWith('..')) { res.writeHead(404); return res.end(); }
      let body; try { body = fs.readFileSync(full); } catch { res.writeHead(404); return res.end(); }
      const html = /\.html?$/i.test(rel);
      res.writeHead(200, { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:", 'x-content-type-options': 'nosniff' });
      return res.end(body);
    }
    if (u.pathname === '/say' && req.method === 'POST') { // 지휘판 안 대화(대표 q19 A) → 모드가 그 세션에 전달(inbox.json)
      if (req.headers.origin !== `http://127.0.0.1:${srv.address().port}`) { res.writeHead(403); return res.end(); } // 이 화면에서 온 것만(Origin 꼭 있어야)
      return readBody(req, res, (b) => {
        const text = String(b.text ?? '').trim(); const sid = String(b.sid ?? '');
        const { sessions } = page(projectDir);
        if (!text || text.length > 2000 || !sessions.some((x) => x.sid === sid)) return 400;
        pushInbox(projectDir, { kind: 'say', sid, text }); return 204;
      });
    }
    if (u.pathname === '/pick' && req.method === 'POST') { // 시안 고르기 → 모드가 세션에 전달(inbox.json)
      const origin = req.headers.origin; // 다른 웹 페이지가 몰래 보내지 못하게: 이 화면에서 온 것만
      if (origin && origin !== `http://127.0.0.1:${srv.address().port}`) { res.writeHead(403); return res.end(); }
      return readBody(req, res, (b) => {
        const { sessions } = page(projectDir); const rel = String(b.file);
        let opts = []; try { opts = optionsOf(fs.readFileSync(path.join(projectDir, rel), 'utf8').slice(0, 20000)); } catch {}
        if (allowedDocs(sessions).get(rel) !== 'mock' || !opts.includes(b.option)) return 400; // 시안에 적힌 보기만
        const owner = sessions.find((x) => x.flows.some((f) => f.docs.some((d) => d.path === rel))); // 그 시안을 쓴 세션에
        pushInbox(projectDir, { kind: 'pick', sid: owner ? owner.sid : '', file: rel, option: b.option }); return 204;
      });
    }
    if (u.pathname === '/command' || u.pathname.startsWith('/command/')) return command(req, res, u);
    if (u.pathname !== '/' && u.pathname !== '/board.html') { res.writeHead(404); return res.end(); }
    const { html } = page(projectDir);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html);
  });
  // 지휘판 화면 그대로(대표 n0015 · q21 B): /command/ 아래에 지휘판 화면 파일 · 화면이 묻는 자료는 command-api.mjs 가 같은 모양으로
  const own = () => `http://127.0.0.1:${srv.address().port}`;
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const name = path.basename(projectDir);
  const stateNow = () => { const { sessions } = page(projectDir); return { sessions, state: boardStateOf(sessions, { project: name, name: `세션 지휘판 · ${name}`, mod: readMod(projectDir) }) }; };
  function command(req, res, u) {
    if (u.pathname === '/command') { res.writeHead(308, { location: '/command/' }); return res.end(); }
    const sub = u.pathname.slice('/command'.length);
    if (sub === '/api/state') return json(res, 200, stateNow().state);
    if (sub === '/api/projects') return json(res, 200, projectsOf(stateNow().state));
    if (sub === '/api/mockups') {
      const { sessions } = page(projectDir); const list = [];
      for (const [rel, kind] of allowedDocs(sessions)) {
        let st = null, opts = []; try { st = fs.statSync(path.join(projectDir, rel)); if (kind === 'mock') opts = optionsOf(fs.readFileSync(path.join(projectDir, rel), 'utf8').slice(0, 20000)); } catch { continue; }
        list.push({ file: rel, title: path.basename(rel), mtime: st.mtime.toISOString(), dir: kind === 'mock' ? 'design' : 'workflow', url: null, options: opts.map((o) => ({ key: o.split(':')[0].trim(), label: o.split(':').slice(1).join(':').trim() || o })), tabs: [] });
      }
      return json(res, 200, { project: name, mockups: list });
    }
    if (sub === '/api/stream') { // 기록이 바뀌면 'event' 를 알림(화면이 다시 읽음)
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const file = path.join(dataDir(projectDir), 'events.jsonl'), modf = path.join(dataDir(projectDir), 'mod.json');
      const sig = () => [file, modf].map((f) => { try { const t = fs.statSync(f); return t.size + ':' + t.mtimeMs; } catch { return '-'; } }).join('|');
      let last = sig(); res.write(': hi\n\n');
      const t = setInterval(() => { bump(); const now = sig(); if (now !== last) { last = now; res.write('event: event\ndata: {}\n\n'); } else res.write(': ping\n\n'); }, 2000);
      req.on('close', () => clearInterval(t)); return;
    }
    if (sub === '/api/note' && req.method === 'POST') { // 지휘판에서 쓴 말 → 그 흐름의 세션 Claude 에게(지휘판 안 대화와 같은 길)
      if (req.headers.origin && req.headers.origin !== own()) return json(res, 403, { error: '이 화면에서 보낸 것만 받아요' });
      return readBody(req, res, (b) => {
        const text = String(b.text ?? '').trim(); if (!text || text.length > 2000) return [400, { error: '보낼 말이 없거나 너무 길어요' }];
        const { sessions, state } = stateNow();
        const fl = state.flows.find((x) => x.id === b.flow) || state.flows[0];
        const sid = fl ? fl.sid : sessions[0]?.sid; if (!sid) return [400, { error: '받을 세션이 없어요' }];
        pushInbox(projectDir, { kind: 'say', sid, text }); return [200, { ok: true }];
      });
    }
    if (sub.startsWith('/api/') && req.method === 'POST') return json(res, 200, { ok: true }); // 답·닫기 등 — 이 화면에선 남길 곳 없음
    if (sub.startsWith('/api/')) return json(res, 200, emptyOf(sub.slice(5), name));
    const mm = /^\/(mockup|doc)\/[^/]+\/(.+)$/.exec(sub); // 시안·문서: 기록된 이 폴더 안 것만
    if (mm) {
      const { sessions } = page(projectDir); const ok = allowedDocs(sessions);
      let rel = decodeURIComponent(mm[2]); if (!ok.has(rel) && rel.startsWith('docs/reports/') && ok.has(rel.slice(13))) rel = rel.slice(13); // 지휘판이 docs/ 밖 문서에 붙이는 앞붙이
      if (!ok.has(rel) || path.relative(projectDir, path.resolve(projectDir, rel)).startsWith('..')) { res.writeHead(404); return res.end(); }
      let body; try { body = fs.readFileSync(path.join(projectDir, rel)); } catch { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': /\.html?$/i.test(rel) ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return res.end(body);
    }
    // 화면 파일(지휘판 dist) — 그 폴더 밖으로 못 나감
    const dir = commandDir(); const rel = sub === '/' ? 'index.html' : decodeURIComponent(sub.slice(1));
    const full = path.resolve(dir, rel);
    if (!dir || path.relative(dir, full).startsWith('..')) { res.writeHead(404); return res.end(); }
    let body; try { body = fs.readFileSync(full); } catch { res.writeHead(404); return res.end('지휘판 화면 파일이 없어요'); }
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }[path.extname(full).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); return res.end(body);
  }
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

/** 주소를 이 컴퓨터의 기본 브라우저로 엶(맥 open · 윈도우 url.dll · 리눅스 xdg-open). 주소는 늘 우리 127.0.0.1 주소뿐. */
export function browserCommand(url, platform = process.platform) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/(command\/)?$/.test(url)) throw new Error('bad url');
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]]; // 셸 없이 기본 브라우저
  return ['xdg-open', [url]];
}
function openInBrowser(url) {
  const [cmd, args] = browserCommand(url);
  import('node:child_process').then(({ spawn }) => spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref());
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
  } else if (cmd === 'browser') { // 입력칸 위 '지휘판 보기'(대표 n0013 · q17 A): Claude 를 안 거치고 기본 브라우저(크롬 등)로 바로
    render(projectDir);
    const url = await ensureServer(projectDir);
    if (!url) { console.log(`도우미를 못 켰어요(번호 ${portOf(projectDir)} 를 다른 프로그램이 씀)`); process.exit(2); }
    // 기본 = 지휘판 화면 그대로(대표 q21 B · n0017) · 'three' = 세 칸 화면(n0017 Q1 B: 둘 다 열 수 있게)
    const to = process.argv[3] === 'three' || !fs.existsSync(path.join(commandDir(), 'index.html')) ? url : url + 'command/';
    openInBrowser(to); console.log(`열었어요: ${to}`);
  } else if (cmd === 'serve') { await serve(projectDir); }
  else { console.log('쓰는 법: sb.mjs record|start|render|open|browser|serve (훅·명령·단추가 부름)'); }
}
