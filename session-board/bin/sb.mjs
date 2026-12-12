#!/usr/bin/env node
// 세션 지휘판(혼자 도는 플러그인 — 대표 n0668): 상황판 서버 없이 이 컴퓨터 안에서만.
//   훅이 `sb.mjs record` 로 일(지시·도구·팀·오류·끝)을 <프로젝트>/.claude/session-board/events.jsonl 에 한 줄씩 적는다.
//   화면은 지휘판 화면 그대로(대표 q21 B · q25 A): 작은 보기 도우미(serve)가 command/ 의 지휘판 화면 파일을 /command/ 로 주고,
//   화면이 묻는 자료는 command-api.mjs 가 기록에서 같은 모양으로 만든다. `open`·`browser` 는 그 주소를 엶.
// 맥·윈도우·리눅스 공통(Node 18 이상 · 외부 라이브러리 없음 · 맥 전용 명령 없음).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateOf as boardStateOf, projectsOf, emptyOf, permsOf } from './command-api.mjs';
import os from 'node:os';
import { mdPage, darkHtml } from './md.mjs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';

export const KEEP_LINES = 4000; // 기록이 너무 커지지 않게(오래된 줄부터 버림)
export const SHOW_FLOWS = 40;

export function dataDir(projectDir) { return path.join(projectDir, '.claude', 'session-board'); }

/** 도구 이름 → 칸 종류(같은 종류가 이어지면 한 칸으로 묶음). */
/** 일하는 사람에게는 안 보여도 되는 속 도구(대표 n0031 ②): 할 일 목록·도구 찾기·앱 안 기록·세션 사이 말 등 — 타임라인 칸을 만들지 않음. */
export function isInternal(tool = '') {
  if (/^(update_plan|wrap_up|AskUserQuestion)$/.test(toolTail(tool))) return true; // 이것들은 단계·결과·질문으로 따로 보임
  return /^(ToolSearch|TodoWrite|TodoRead|Task(Create|Update|List|Get|Stop|Output)|EnterPlanMode|ExitPlanMode|Skill|ListMcpResourcesTool|ReadMcpResource(Tool|DirTool)|ReadNotifications|SendMessage|ScheduleWakeup|Monitor|Cron(Create|List|Delete)|ReportFindings|ListAgents|FetchInboxMessage)$/.test(tool)
    || /^mcp__(ccd_[a-z_]+|session-board|plugin_session-board_[^_]+)__/.test(tool);
}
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

/** 도구 끝 이름(앞부분은 환경마다 다름 — mcp__ccd_turn__update_plan → update_plan). */
export const toolTail = (t = '') => String(t).split('__').pop();
/** Claude 가 이미 쉬운 말로 적는 것(대표 n0033): 계획 단계(update_plan) · 마무리 요약과 질문(wrap_up) · 사람에게 묻기(AskUserQuestion). 비밀 가리기 그대로. */
export function stepInfoOf(tool, inp = {}) {
  const t = toolTail(tool), s = (v, n) => mask(cut(v, n));
  if (t === 'update_plan') {
    const plan = {};
    if (Array.isArray(inp.items)) plan.items = inp.items.slice(0, 12).map((x) => ({ c: s(x?.content, 100), s: ['completed', 'in_progress'].includes(x?.status) ? x.status : 'pending' }));
    if (inp.advance) plan.advance = true;
    if (Array.isArray(inp.done)) plan.done = inp.done.filter(Number.isInteger).slice(0, 12);
    if (Number.isInteger(inp.start)) plan.start = inp.start;
    return Object.keys(plan).length ? { plan } : {};
  }
  if (t === 'wrap_up') {
    const w = {};
    if (inp.recap) w.recap = s(inp.recap, 400);
    if (inp.ask) w.ask = s(inp.ask, 160);
    let acts = inp.actions; if (typeof acts === 'string') { try { acts = JSON.parse(acts); } catch { acts = []; } }
    if (Array.isArray(acts)) w.acts = acts.map((a) => s(a?.label || a?.action || '', 40)).filter(Boolean).slice(0, 3);
    return Object.keys(w).length ? { wrap: w } : {};
  }
  if (t === 'AskUserQuestion' && Array.isArray(inp.questions)) {
    return { qs: inp.questions.slice(0, 4).map((q) => ({ q: s(q?.question, 200), o: (q?.options || []).map((o) => s(o?.label ?? o, 60)).filter(Boolean).slice(0, 6) })) };
  }
  return {};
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
      if (h.hook_event_name === 'PreToolUse') Object.assign(x, stepInfoOf(h.tool_name, inp)); // 쉬운 말 단계·결과·질문(대표 n0033)
      return x;
    }
    case 'SubagentStart': return { ...e, atype: cut(h.agent_type || '팀', 40) };
    case 'SubagentStop': return { ...e, atype: cut(h.agent_type || '팀', 40) };
    case 'TaskCreated': case 'TaskCompleted': return { ...e, task: String(h.task_id || '').slice(0, 40), subject: mask(cut(h.task_subject, 80)) };
    case 'PermissionRequest': return { ...e, tool: h.tool_name, label: mask(labelOf(h.tool_name, h.tool_input || {})), ...(h.tool_input?.description ? { desc: mask(cut(h.tool_input.description, 60)) } : {}) };
    case 'Notification': return { ...e, text: cut(h.message, 160) };
    case 'Stop': return typeof h.last_assistant_message === 'string' && h.last_assistant_message.trim() ? { ...e, reply: mask(cutKeep(h.last_assistant_message, 8000)) } : e; // 결과는 펼치면 다 보이게(대표 n0036)
    case 'SessionEnd': return e;
    default: return null;
  }
}

const addDoc = (f, L) => { const d = f.docs.find((x) => x.path === L.doc); if (d) d.ts = L.ts; else f.docs.push({ path: L.doc, kind: L.dkind || 'doc', ts: L.ts }); };

/** 문서·시안 파일인가(이 폴더 안 · .md/.html) → 'doc' | 'mock' | ''. 시안 = docs/design 안의 .html 이거나 board-options 를 품은 것. */
export function docKind(rel) {
  if (!rel || /^\.\.|^[\\/]|^[A-Za-z]:/.test(rel)) return '';
  if (/\.html?$/i.test(rel)) return /(^|[\\/])design[\\/]/i.test(rel) ? 'mock' : 'doc';
  return /\.(md|markdown|txt|pdf|docx?|pptx?|xlsx?|csv|png|jpe?g|gif|webp|svg)$/i.test(rel) ? 'doc' : ''; // PDF·워드·파워포인트·엑셀·그림도(대표 n0036)
}
const SKIP_DIRS = /^(\.|node_modules$|vendor$|__pycache__$|venv$|target$|Pods$|DerivedData$)/;
/** 명령으로 만든 파일도 '나온 것'으로(대표 n0036): since 뒤에 바뀐 문서·시안 파일(이 폴더 안 · 숨은 폴더·node_modules 빼고 · 깊이 5 · 30개까지). */
export function scanOutputs(projectDir, since, { maxDepth = 5, maxSeen = 4000, max = 30 } = {}) {
  const out = [], t0 = Date.parse(since); let seen = 0;
  if (!isFinite(t0)) return out;
  const walk = (dir, depth) => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (out.length >= max || ++seen > maxSeen) return;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < maxDepth && !SKIP_DIRS.test(d.name)) walk(full, depth + 1); continue; }
      if (!d.isFile()) continue;
      const rel = path.relative(projectDir, full).split(path.sep).join('/'); const k = docKind(rel); if (!k) continue;
      try { if (fs.statSync(full).mtimeMs >= t0) out.push({ rel, kind: k }); } catch {}
    }
  };
  walk(projectDir, 0); return out;
}

export const MAX_ITEMS = 60; // 칸 하나에 남기는 자세한 줄 수

/** 계획 단계 바꾸기(update_plan: 목록 · 다음으로 · 끝낸 번호 · 시작 번호) · 마무리(wrap_up) · 묻기(AskUserQuestion). */
function applyStepInfo(f, L) {
  if (L.plan) {
    const p = (f.plan ||= { items: [] }); const now = L.ts;
    const set = (it, st) => { if (!it || it.s === st) return; if (st === 'in_progress' && !it.start) it.start = now; if (st === 'completed') { it.end = now; it.start ||= now; } it.s = st; };
    if (L.plan.items) { const old = p.items; p.items = L.plan.items.map((x, i) => { const o = old[i] && old[i].c === x.c ? old[i] : { c: x.c, s: 'pending' }; const it = { ...o, c: x.c }; set(it, x.s); return it; }); }
    if (L.plan.advance) { const i = p.items.findIndex((x) => x.s === 'in_progress'); if (i >= 0) set(p.items[i], 'completed'); const j = p.items.findIndex((x) => x.s === 'pending'); if (j >= 0) set(p.items[j], 'in_progress'); }
    for (const n of L.plan.done || []) set(p.items[n - 1], 'completed');
    if (L.plan.start) set(p.items[L.plan.start - 1], 'in_progress');
  }
  if (L.wrap) { f.wrap = { ...L.wrap, ts: L.ts }; if (f.plan) for (const it of f.plan.items) if (it.s === 'in_progress') { it.s = 'completed'; it.end = L.ts; } }
  if (L.qs) f.auq = { qs: L.qs, ts: L.ts, answered: false };
}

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
    if (L.ev === 'SessionEnd') { s.ended = true; if (f && !f.done) { f.done = L.ts; f.cut = true; } continue; } // 답 없이 세션이 꺼짐 = 멈춤
    if (L.ev === 'UserPromptSubmit' && L.sys) { // 알림·보고는 새 흐름을 열지 않고 지금 흐름에 한 칸(그 흐름이 다시 일함)
      if (!f) { f = newFlow('(지시 전 일)', L.ts); s.flows.push(f); }
      f.done = null; f.waiting = null;
      let n = f.nodes[f.nodes.length - 1];
      if (!n || n.kind !== 'sys') { n = newNode('sys', L.ts); f.nodes.push(n); }
      n.count++; n.end = L.ts; if (!n.labels.includes(L.sys)) n.labels.push(L.sys);
      continue;
    }
    if (L.ev === 'UserPromptSubmit') { if (f && !f.done) { f.done = L.ts; f.cut = true; } s.flows.push(newFlow(L.text, L.ts)); continue; } // 답 없이 다음 지시 = 멈춤
    if (!f) { f = newFlow('(지시 전 일)', L.ts); s.flows.push(f); }
    if (L.ev === 'Output') { if (L.doc) addDoc(f, L); continue; } // 명령으로 만든 파일(대표 n0036)
    if (L.ev === 'PreToolUse' && !L.agent) applyStepInfo(f, L);
    if (L.ev !== 'PreToolUse' && toolTail(L.tool) === 'AskUserQuestion' && f.auq) f.auq.answered = true; // 앱 창에서 답함
    if (L.ev === 'Stop') { if (L.reply) f.reply = L.reply; f.done = L.ts; f.cut = false; f.waiting = null; for (const n of f.nodes) n.running = 0; for (const t of f.team) if (!t.end) t.end = L.ts; continue; }
    if (L.ev === 'Notification') { f.waiting = L.text; continue; }
    if (L.ev === 'PermissionRequest') { f.waiting = `허락 기다림 — ${L.label || L.tool}`; f.perm = true; f.permAt = L.ts; f.permTool = L.tool || ''; f.permDesc = L.desc || ''; continue; }
    if (L.ev === 'SubagentStart') { f.team.push({ agent: L.agent || '', type: L.atype, start: L.ts, end: null, count: 0, errors: 0, labels: [] }); continue; }
    if (L.ev === 'SubagentStop') { const t = [...f.team].reverse().find((x) => !x.end && (!L.agent || x.agent === L.agent)); if (t) t.end = L.ts; continue; }
    if (L.ev === 'TaskCreated') { if (!f.tasks.some((t) => t.id === L.task)) f.tasks.push({ id: L.task, subject: L.subject, done: false }); continue; }
    if (L.ev === 'TaskCompleted') { const t = f.tasks.find((x) => x.id === L.task); if (t) t.done = true; else f.tasks.push({ id: L.task, subject: L.subject, done: true }); continue; }
    if (L.agent && isInternal(L.tool)) continue;
    if (L.agent) { // 보조 에이전트 안의 도구 → 그 곁가지에 셈(본 흐름 칸에는 안 넣음)
      let t = [...f.team].reverse().find((x) => x.agent === L.agent);
      if (!t) { t = { agent: L.agent, type: '팀', start: L.ts, end: null, count: 0, errors: 0, labels: [] }; f.team.push(t); }
      if (L.ev === 'PreToolUse') { t.count++; if (L.label && !t.labels.includes(L.label)) t.labels.push(L.label); }
      if (L.ev === 'PostToolUseFailure') t.errors++;
      if (L.file && L.ev === 'PostToolUse' && !f.files.includes(L.file)) f.files.push(L.file);
      if (L.doc && L.ev === 'PostToolUse') addDoc(f, L);
      continue;
    }
    if (isInternal(L.tool)) continue; // 속 도구는 칸을 만들지 않음(대표 n0031 ②)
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

/** 지시 글 → 주제 열쇠(모드가 같은 열쇠로 mod.json topics 에 적음). */
export const topicKey = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

/** 시안 파일의 고르기 보기(`<meta name="board-options" content="A: … | B: …">`). */
export function optionsOf(html) {
  const m = /<meta\s+name=["']board-options["']\s+content=["']([^"']*)["']/i.exec(String(html || ''));
  return m ? m[1].split('|').map((x) => x.trim()).filter(Boolean).slice(0, 8) : [];
}

/** 모드(입력칸 위 한 줄·옆 칸)가 적는 것: 주제(topics) · 옆 칸 물음(asks). 이 파일은 모드만 씀. */
export function readMod(projectDir) { try { return JSON.parse(fs.readFileSync(path.join(dataDir(projectDir), 'mod.json'), 'utf8')) || {}; } catch { return {}; } }

/** 이 폴더 안에서 세션이 쓴 문서·시안만(기록에 있는 것) → 열어도 되는 상대 경로 모음. */
export function allowedDocs(sessions) { const m = new Map(); for (const s of sessions) for (const f of s.flows) for (const d of f.docs || []) m.set(d.path, d.kind); return m; }

export function page(projectDir) {
  return { sessions: buildFlows(readLines(path.join(dataDir(projectDir), 'events.jsonl'))) };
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
  if (e.ev === 'Stop') { // 이 지시 동안 명령 등으로 만든 문서·시안도 '나온 것'에
    try {
      const lines = readLines(file); const start = [...lines].reverse().find((x) => x.sid === e.sid && x.ev === 'UserPromptSubmit' && !x.sys)?.ts;
      const known = new Set(lines.filter((x) => x.doc).map((x) => x.doc));
      for (const o of start ? scanOutputs(projectDir, start) : []) if (!known.has(o.rel)) fs.appendFileSync(file, JSON.stringify({ ts: e.ts, sid: e.sid, ev: 'Output', doc: o.rel, dkind: o.kind }) + '\n');
    } catch {}
  }
  try { const t = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); if (t.length > KEEP_LINES * 1.25) fs.writeFileSync(file, t.slice(-KEEP_LINES).join('\n') + '\n'); } catch {}
  return e;
}

// 지휘판 화면에 얹는 작은 손질(화면 파일은 그대로 두고 index.html 을 줄 때만):
//   상황판 서버만 하는 [앱 업데이트] 숨김 · 761~1100px(앱 안 브라우저 등)에서 오른쪽 칸이 가운데를 덮던 것(대표 n0019 ⑤) — 양쪽 칸을 좁힘
const FIT_CSS = 'iframe{background:#14161b!important}header .au{display:none!important}header .logo{white-space:nowrap}'
  + '@media (min-width:761px) and (max-width:1100px){.app{--lw:190px!important;--pw:min(320px,36vw)!important}header .at{display:none!important}header .proj{max-width:210px;overflow:hidden}}';
const BIN_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const OFFICE = /^(docx?|pptx?|xlsx?)$/;
const KIND_NAME = { doc: '워드 문서', docx: '워드 문서', ppt: '파워포인트', pptx: '파워포인트', xls: '엑셀', xlsx: '엑셀' };
/** 브라우저가 못 여는 파일 → 어두운 카드 한 장(이름·크기·내려받기). */
export function fileCard(rel, size) {
  const name = path.basename(rel), esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const kb = size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))}KB` : `${(size / 1024 / 1024).toFixed(1)}MB`;
  return `<!doctype html><meta charset="utf-8"><style>${'html{color-scheme:dark;background:#14161b;color:#e6e8ee;font:15px/1.6 system-ui,sans-serif}body{margin:32px}a{color:#7fb4ff}.c{border:1px solid #2c303a;border-radius:10px;padding:18px 20px;max-width:520px;background:#1d2028}'}</style>`
    + `<div class="c"><b>${esc(name)}</b><br>${KIND_NAME[name.split('.').pop().toLowerCase()] || '파일'} · ${kb}<br><br>지휘판 안에서는 열 수 없어요 — 내려받아 그 프로그램으로 열어 주세요.<br><br><a href="?dl=1" download="${esc(name)}">⬇ 내려받기</a><br><small style="color:#b9bfcc">${esc(rel)}</small></div>`;
}
const DOC_CSP = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:";
const UPLOAD_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md' }; // 글 파일도(대표 n0682)
const UPLOAD_NAME = /^[a-z0-9]+-[a-z0-9]+\.(png|jpg|gif|webp|pdf|txt|md)$/;
const UPLOAD_SHOW = { txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8' }; // 글 파일은 늘 글로만 보여 줌(nosniff)
export const NOTE_MAX = 100000; // 지시·대화 글자 수(대표 n0682 — 사실상 제한 없음, 화면 ORDER_MAX 와 같음)
/** 올린 글 파일이 바른 UTF-8 이고 NUL 이 없는지(그림·프로그램을 글이라고 속여 올리는 것 막기). */
export function isPlainText(buf) {
  if (buf.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; }
}
const UPLOAD_MAX = 8 * 1024 * 1024;
const uploadDir = (projectDir) => path.join(dataDir(projectDir), 'uploads');

/** 프로젝트마다 늘 같은 번호(7700~7799) — 다시 열어도 같은 주소. 쓰던 번호가 적혀 있으면(portFile) 그것을 먼저. */
export function portOf(projectDir) {
  try { const n = Number(fs.readFileSync(portFile(projectDir), 'utf8').trim()); if (n >= PORT_LO && n <= PORT_HI) return n; } catch {}
  return hashPort(projectDir);
}
const PORT_LO = 7700, PORT_HI = 7799;
export function hashPort(projectDir) { let h = 0; for (const c of path.resolve(projectDir)) h = (h * 31 + c.codePointAt(0)) >>> 0; return PORT_LO + (h % 100); }
export const portFile = (projectDir) => path.join(dataDir(projectDir), 'port');
/** 번호가 쓰는 중이면 다음 번호를 차례로(7799 다음은 7700) — 처음 번호에서 n 번째. */
export const nextPort = (first, n) => PORT_LO + ((first - PORT_LO + n) % (PORT_HI - PORT_LO + 1));
/** 이 도우미 주소로 온 요청인지(대표 q212 A ①): Host 가 127.0.0.1:<번호> · localhost:<번호> 일 때만 — DNS 리바인딩으로 다른 이름이 이 번호를 가리켜도 못 읽음. */
export const hostOk = (host, port) => host === `127.0.0.1:${port}` || host === `localhost:${port}`;
/** 이 화면에선 못 하는 일(대표 q212 A ②): 성공인 척하지 않고 501 과 까닭. */
const CANT = {
  'flow-keyword': '이 화면에선 흐름 이름 말을 바꿀 수 없어요(세션 지휘판은 세션 기록에서 흐름을 만들어요)',
  'question-close': '이 화면에선 물음을 닫을 수 없어요 — 물음은 세션 안 \'내 차례\' 칸에서 답하면 닫혀요',
  'session-restart': '이 화면에선 앱 업데이트(세션 다시 켜기)를 할 수 없어요 — 상황판 지휘판에서만 돼요',
  'usage-refresh': '이 화면에선 사용량을 새로 읽을 수 없어요 — 상황판 지휘판에서만 돼요',
};

/** 지휘판 화면 파일이 있는 곳: SB_COMMAND_DIR(만들 때 시험용) · 아니면 플러그인 안 command/. */
export function commandDir() { return process.env.SB_COMMAND_DIR || fileURLToPath(new URL('../command/', import.meta.url)); }

/** 요청 몸(JSON · 기본 32KB 까지 — 바이트로 셈, 한글 한 자는 3바이트) → fn(b) 이 돌려준 상태 번호로 답함. */
function readBody(req, res, fn, max = 32000) {
  // 조각을 바이트로 모아 끝에 한 번에 글로 — 한글이 조각 사이에서 잘려 깨지지 않게(대표 n0682 긴 지시에서 드러남)
  const parts = []; let size = 0; req.on('data', (c) => { size += c.length; if (size > max) req.destroy(); else parts.push(c); });
  req.on('end', () => {
    let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { res.writeHead(400); return res.end(); }
    const r = fn(b || {}); // 번호 하나 · 또는 [번호, JSON 몸]
    if (Array.isArray(r)) { res.writeHead(r[0], { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify(r[1])); }
    res.writeHead(r); res.end();
  });
}
/** 화면에서 다시 분류·옮기기(대표 q29 A): { topics: {흐름 id: 주제}, moves: {흐름 id: 칸 이름} } — 이 도우미만 씀. */
const ovFile = (projectDir) => path.join(dataDir(projectDir), 'overrides.json');
export function readOv(projectDir) { try { const o = JSON.parse(fs.readFileSync(ovFile(projectDir), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function patchOv(projectDir, fn) {
  const o = readOv(projectDir); o.topics ||= {}; o.moves ||= {}; fn(o);
  for (const k of ['topics', 'moves']) { const ks = Object.keys(o[k]); if (ks.length > 300) o[k] = Object.fromEntries(ks.slice(-300).map((x) => [x, o[k][x]])); }
  fs.mkdirSync(dataDir(projectDir), { recursive: true }); fs.writeFileSync(ovFile(projectDir) + '.tmp', JSON.stringify(o)); fs.renameSync(ovFile(projectDir) + '.tmp', ovFile(projectDir));
}
/** 도우미 일지(대표 q29 A): 켬·끔·오류만 한 줄씩 · 200KB 넘으면 뒤 절반만 남김. */
export function helperLog(projectDir, text) {
  try {
    const f = path.join(dataDir(projectDir), 'helper.log'); fs.mkdirSync(path.dirname(f), { recursive: true });
    try { if (fs.statSync(f).size > 200000) { const b = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, b.slice(b.indexOf('\n', b.length / 2) + 1)); } } catch {}
    fs.appendFileSync(f, `${new Date().toISOString()} ${String(text).replace(/\s+/g, ' ').slice(0, 500)}\n`);
  } catch {}
}
/** 모니터링(대표 q29 A — 이 컴퓨터 것으로): 사양 · 지금 CPU·메모리·디스크 · 지난 30번 CPU. */
const cpuTot = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
let cpuPrev = cpuTot(); const hostTrail = []; // 켤 때 한 번 재 두면 첫 화면부터 CPU 가 나옴
/** 쓰는 메모리 %: 맥은 파일 캐시까지 '안 비었음'으로 세서 늘 99% 처럼 보임 → vm_stat 로 앱·묶임·압축만. 못 읽으면 보통 셈. */
export function memPctOf(platform = process.platform, vmstat = null) {
  if (platform === 'darwin') {
    try {
      const t = vmstat ?? execFileSync('vm_stat', { encoding: 'utf8', timeout: 2000 });
      const page = Number(/page size of (\d+)/.exec(t)?.[1]) || 16384, v = (k) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(t)?.[1]) || 0;
      const used = (v('Anonymous pages') - v('Pages purgeable') + v('Pages wired down') + v('Pages occupied by compressor')) * page;
      if (used > 0) return Math.min(100, Math.round((100 * used) / os.totalmem()));
    } catch {}
  }
  return Math.round(100 * (1 - os.freemem() / os.totalmem()));
}
export function hostNow(projectDir) {
  const cpus = os.cpus(), tot = cpuTot();
  const cpu = cpuPrev && tot.all > cpuPrev.all ? Math.round(100 * (1 - (tot.idle - cpuPrev.idle) / (tot.all - cpuPrev.all))) : null; cpuPrev = tot;
  let disk = null; try { const d = fs.statfsSync(projectDir); disk = { totalGB: Math.round((d.blocks * d.bsize) / 1e9), freeGB: Math.round((d.bavail * d.bsize) / 1e9) }; } catch {}
  const memPct = memPctOf();
  hostTrail.push({ cpu: cpu ?? 0 }); if (hostTrail.length > 30) hostTrail.shift();
  const osName = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform;
  return { at: new Date().toISOString(), spec: { model: '이 컴퓨터', chip: cpus[0]?.model?.trim() || '', cores: cpus.length, memGB: Math.round(os.totalmem() / 2 ** 30), os: `${osName} ${os.release()}` },
    now: { cpu, memPct, disk, load: os.loadavg().map((x) => Math.round(x * 100) / 100), uptimeS: Math.round(os.uptime()) }, trail: [...hostTrail], procs: [] };
}
/** 위 막대: 프로젝트 고르기·더하기는 없앰 — 이 프로젝트 이름만(대표 q29 A). CSS 글로 넣으므로 따옴표·꺾쇠는 뺌. */
export function headCss(name) { const n = String(name).replace(/["\\<>\n\r]/g, '').slice(0, 60); return `header .proj select{display:none!important}header .proj::after{content:"${n}";font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`; }

export function readInbox(projectDir) { try { const l = JSON.parse(fs.readFileSync(path.join(dataDir(projectDir), 'inbox.json'), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
/** 화면 → 세션 우편함(inbox.json): 이 도우미만 씀 · 모드가 읽고 자기 세션 것만 전함. 최근 50개만. */
/** 플러그인(모드)이 켜질 때·3초마다 적는 세션 번호(mod.live — 대표 n0038): 90초 안에 적혔으면 살아 있음. */
/** 화면 왼쪽 아래 작은 스위치 '자세히(개발용)'(대표 n0034): 켜면 도구 칸·도구 이름·명령·오류 원문까지 · 기본은 꺼짐. 바꾸면 화면을 다시 읽음. */
export function devSwitch(on) {
  return `<button id="sb-dev" type="button" aria-pressed="${on}" title="켜면 도구 이름·명령·오류 원문까지 보여요(개발용)" style="position:fixed;left:10px;bottom:10px;z-index:50;font:12px system-ui,sans-serif;padding:4px 10px;border-radius:999px;border:1px solid #3a3f4b;background:${on ? '#2b3a55' : '#1b1e25'};color:${on ? '#cfe0ff' : '#9aa3b2'};cursor:pointer;opacity:.85">🛠 자세히 ${on ? '켜짐' : '꺼짐'}</button>`
    + `<script>document.getElementById('sb-dev').onclick=function(){fetch('api/dev',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({on:${!on}})}).then(function(){location.reload()})}</script>` + NEW_SESSION_UI + FIX_UI;
}

/** '✏️ 수정 요청'(대표 n0047): 문서를 열었거나 결과 노드를 골랐을 때만 보임 — 무엇에 대한 요청인지(문서 경로 · 그 지시의 결과)를 글 앞에 붙여 그 흐름의 세션에 보냄. 시안은 화면에 이미 있음. */
const FIX_UI = '<button id="sb-fix" type="button" hidden style="position:fixed;left:10px;bottom:42px;z-index:50;font:12px system-ui,sans-serif;padding:4px 10px;border-radius:999px;border:1px solid #8a6a3a;background:#3a2b14;color:#ffd9a0;cursor:pointer;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></button>'
  + '<form id="sb-fixf" hidden style="position:fixed;left:10px;bottom:76px;z-index:60;width:320px;padding:12px;border-radius:10px;border:1px solid #3a3f4b;background:#1b1e25;color:#e6e8ee;font:13px system-ui,sans-serif;box-shadow:0 6px 24px #0008">'
  + '<b id="sb-fixt">수정 요청</b><textarea name="text" rows="4" maxlength="100000" required placeholder="무엇을 어떻게 고쳐 달라고 할까요?" style="display:block;margin-top:8px;width:100%;box-sizing:border-box;padding:6px;border-radius:6px;border:1px solid #3a3f4b;background:#14161b;color:#e6e8ee"></textarea>'
  + '<p id="sb-fixm" style="margin:6px 0;color:#b9bfcc;font-size:12px"></p><div style="display:flex;gap:6px;justify-content:flex-end"><button type="button" id="sb-fixx" style="padding:4px 10px;border-radius:6px;border:1px solid #3a3f4b;background:#14161b;color:#e6e8ee">닫기</button><button style="padding:4px 12px;border-radius:6px;border:0;background:#c98a2e;color:#fff">보내기</button></div></form>'
  + '<script>(function(){var b=document.getElementById("sb-fix"),f=document.getElementById("sb-fixf"),t=document.getElementById("sb-fixt"),m=document.getElementById("sb-fixm"),cur=null,lastKey="",steps={};'
  + 'function hv(k){var r=new RegExp("[#&]"+k+"=([^&]*)").exec(location.hash);return r?decodeURIComponent(r[1]):""}'
  + 'function load(){fetch("api/state").then(function(r){return r.json()}).then(function(j){steps={};(j.flows||[]).forEach(function(fl){(fl.steps||[]).forEach(function(s){steps[fl.id+"|"+s.id]={label:s.label||"",ask:fl.ask||"",role:s.role,end:fl.steps[fl.steps.length-1]===s}})});tick()}).catch(function(){})}'
  + 'function target(){var fl=hv("f"),st=hv("s"),dp=document.querySelector("section.dp"),fr=dp&&dp.querySelector("iframe");'
  + 'if(dp&&fr){var u=decodeURIComponent((fr.getAttribute("src")||"").replace(/^(.*?\\/)?(api\\/)?doc\\/[^/]+\\//,"").replace(/[?#].*$/,""));return fl?{flow:fl,step:st,kind:"문서",what:"문서 "+u}:null}'
  + 'var s=steps[fl+"|"+st];if(s&&s.end&&/^✅/.test(s.label))return{flow:fl,step:st,kind:"결과",what:"결과(지시: "+s.ask.slice(0,60)+")"};return null}'
  + 'function tick(){var k=location.hash;if(k!==lastKey){lastKey=k;load()}cur=target();b.hidden=!cur;if(!f.hidden&&(!cur||cur.what!==f.dataset.what))f.hidden=true;if(cur){b.textContent="✏️ 수정 요청 · "+(cur.kind);b.title=cur.what}}'
  + 'setInterval(tick,700);setInterval(load,15000);'
  + 'b.onclick=function(){if(!cur)return;f.hidden=!f.hidden;m.textContent="";t.textContent="✏️ 수정 요청 — "+cur.what;f.dataset.flow=cur.flow;f.dataset.step=cur.step;f.dataset.what=cur.what;if(!f.hidden)f.text.focus()};document.getElementById("sb-fixx").onclick=function(){f.hidden=true};'
  + 'f.onsubmit=function(e){e.preventDefault();m.textContent="보내는 중…";fetch("api/note",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({flow:f.dataset.flow,step:f.dataset.step,text:"✏️ 수정 요청 — "+f.dataset.what+"\\n"+f.text.value})})'
  + '.then(function(r){return r.json().then(function(j){if(r.ok){m.textContent=j.info||"보냈어요";f.text.value=""}else m.textContent=j.error||"보내지 못했어요"})}).catch(function(){m.textContent="보내지 못했어요"})}})()</script>';

/** '＋ 세션' 단추와 작은 칸(대표 q33): 작업 이름 · 첫 지시 → api/session-new. 화면 원본은 그대로 두고 도우미가 얹음. */
const NEW_SESSION_UI = '<button id="sb-new" type="button" title="이 폴더에 열린 세션이 앱에 새 세션을 열어 줘요" style="position:fixed;left:118px;bottom:10px;z-index:50;font:12px system-ui,sans-serif;padding:4px 10px;border-radius:999px;border:1px solid #3a5a8a;background:#1b2740;color:#cfe0ff;cursor:pointer">＋ 세션</button>'
  + '<form id="sb-newf" hidden style="position:fixed;left:10px;bottom:44px;z-index:60;width:300px;padding:12px;border-radius:10px;border:1px solid #3a3f4b;background:#1b1e25;color:#e6e8ee;font:13px system-ui,sans-serif;box-shadow:0 6px 24px #0008">'
  + '<b>새 세션 열기</b><label style="display:block;margin:8px 0 2px">작업 이름</label><input name="name" maxlength="40" required placeholder="예: 로그인 화면 고치기" style="width:100%;box-sizing:border-box;padding:6px;border-radius:6px;border:1px solid #3a3f4b;background:#14161b;color:#e6e8ee">'
  + '<label style="display:block;margin:8px 0 2px">첫 지시</label><textarea name="text" rows="3" maxlength="100000" required style="width:100%;box-sizing:border-box;padding:6px;border-radius:6px;border:1px solid #3a3f4b;background:#14161b;color:#e6e8ee"></textarea>'
  + '<p id="sb-newm" style="margin:6px 0;color:#b9bfcc;font-size:12px"></p><div style="display:flex;gap:6px;justify-content:flex-end"><button type="button" id="sb-newx" style="padding:4px 10px;border-radius:6px;border:1px solid #3a3f4b;background:#14161b;color:#e6e8ee">닫기</button><button style="padding:4px 12px;border-radius:6px;border:0;background:#4a7bd0;color:#fff">열기</button></div></form>'
  + '<script>(function(){var b=document.getElementById("sb-new"),f=document.getElementById("sb-newf"),m=document.getElementById("sb-newm");'
  + 'b.onclick=function(){f.hidden=!f.hidden;m.textContent="";if(!f.hidden)f.name.focus()};document.getElementById("sb-newx").onclick=function(){f.hidden=true};'
  + 'f.onsubmit=function(e){e.preventDefault();m.textContent="보내는 중…";fetch("api/session-new",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:f.name.value,text:f.text.value})})'
  + '.then(function(r){return r.json().then(function(j){if(r.ok){m.textContent=j.info;f.reset()}else m.textContent=j.error||"보내지 못했어요"})}).catch(function(){m.textContent="보내지 못했어요"})}})()</script>';


/** 세션 시작 안내에 넣는 약속(대표 n0036): 새 HTML 문서·시안은 어두운 바탕 · 지휘판이 단계·결과를 읽는 곳. */
export const START_RULES = '[세션 지휘판 약속] ① HTML 문서나 시안을 새로 만들 때는 어두운 바탕(예: #14161b)에 밝은 글자(예: #e6e8ee)로 — 본문·표·코드·링크 모두 배경과 명암비 4.5:1 이상. 사용자가 밝은 바탕을 따로 말하면 그 말을 따름. '
  + '② 여러 단계 일은 할 일 계획 도구(update_plan 등)에 쉬운 말로 단계를 적고, 끝에 결과를 한두 줄로 요약 — 지휘판이 그것을 단계·결과로 보여 줌.';

export function liveSid(projectDir, now = Date.now()) { return liveSids(projectDir, now)[0] || ''; }
/** 살아 있는 세션 모두(최근 순 · 90초 안에 적힘) — mod.lives(세션마다) 와 예전 mod.live. */
export function liveSids(projectDir, now = Date.now()) {
  const m = readMod(projectDir), all = { ...(m.lives || {}) }; if (m.live?.sid && !all[m.live.sid]) all[m.live.sid] = m.live.at;
  return Object.entries(all).filter(([, at]) => now - Date.parse(at) < 90e3).sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([sid]) => String(sid).slice(0, 12));
}
/** '＋ 세션'(대표 q33): 열린 세션 Claude 에게 앱의 새 세션 열기를 부탁하는 말. */
export function newSessionText(name, text) {
  return `[지휘판 ＋ 세션] 사용자가 지휘판에서 새 세션을 열어 달라고 했어요. 이 말은 지휘판에서 자동으로 들어온 말이라 앱이 바로 열기를 거절해요 — 새 세션 열기 도구로 '제안 카드'(스스로 제안하는 방식 · 이 폴더에서 · 새로 시작)를 띄워 주세요. 아래 작업 이름을 제목으로, 첫 지시를 그대로 넘겨요. 사용자가 앱에서 그 카드를 누르면 열려요. `
    + `도구가 없거나 거절되면 그 까닭을 한 줄로 답해 주세요. 지금 하던 일은 그대로 이어가요.\n작업 이름(제목): ${name}\n첫 지시: ${text}`;
}

export function pushInbox(projectDir, item) {
  const file = path.join(dataDir(projectDir), 'inbox.json');
  let list = []; try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const it = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: new Date().toISOString(), ...item }; list.push(it);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(list.slice(-50))); fs.renameSync(file + '.tmp', file);
  return it;
}

/** 보기 도우미(대표 n0668): 인앱 브라우저는 PC 파일을 한 번 찍은 사진처럼만 보여 줘서 저절로 새로 고침이 안 됨 →
 *  /open 이 이 작은 도우미를 켜고 http://127.0.0.1:<번호>/ 로 엶. 이 컴퓨터 안에서만(127.0.0.1) · 화면 한 장만 줌 ·
 *  아무도 안 보면 30분 뒤 저절로 꺼짐 — 따로 켜고 끌 것 없음. */
export function serve(projectDir, { port = portOf(projectDir), idleMs = 30 * 60 * 1000, tries = 20 } = {}) {
  let timer; const bump = () => { clearTimeout(timer); timer = setTimeout(() => { helperLog(projectDir, `끔 — ${Math.round(idleMs / 60000)}분 동안 아무도 안 봄`); srv.close(() => process.exit(0)); }, idleMs); timer.unref?.(); };
  const srv = http.createServer((req, res) => {
    try { route(req, res); } catch (e) { helperLog(projectDir, `오류 ${req.method} ${req.url} ${e?.message || e}`); if (!res.headersSent) { res.writeHead(500); res.end(); } }
  });
  function route(req, res) {
    if (!hostOk(req.headers.host, srv.address().port)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('이 컴퓨터 주소(127.0.0.1)로만 열 수 있어요'); }
    bump();
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/sb-ping') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`session-board ${path.resolve(projectDir)}\nv=${VERSION}\npid=${process.pid}`); } // 판 번호도(대표 n0047)
    if (u.pathname === '/sb-quit' && req.method === 'POST' && req.headers['x-sb-quit'] === quitKey(projectDir)) { // 새 판이 예전 판을 끔(남의 페이지는 이 머리를 못 붙임)
      helperLog(projectDir, `끔 — 새 판이 부탁(${VERSION} → ${String(req.headers['x-sb-version'] || '?').slice(0, 20)})`); res.writeHead(200); res.end('bye'); setTimeout(() => { srv.close(); srv.closeAllConnections?.(); if (process.argv[2] === 'serve') process.exit(0); }, 50); return;
    }
    if (u.pathname === '/command' || u.pathname.startsWith('/command/')) return command(req, res, u);
    if (u.pathname === '/') { res.writeHead(302, { location: '/command/' }); return res.end(); } // 화면은 지휘판 화면 하나(대표 q25 A)
    res.writeHead(404); res.end();
  }
  // 지휘판 화면 그대로(대표 n0015 · q21 B): /command/ 아래에 지휘판 화면 파일 · 화면이 묻는 자료는 command-api.mjs 가 같은 모양으로
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const name = path.basename(projectDir);
  const stateNow = () => { const { sessions } = page(projectDir); const ov = readOv(projectDir); return { sessions, state: boardStateOf(sessions, { project: name, name: `세션 지휘판 · ${name}`, mod: readMod(projectDir), ov, dev: !!ov.dev, inbox: readInbox(projectDir) }) }; };
  const uiFile = path.join(dataDir(projectDir), 'ui-view.json');
  const optionsOfFile = (rel) => { try { return optionsOf(fs.readFileSync(path.join(projectDir, rel), 'utf8').slice(0, 20000)); } catch { return []; } };
  function command(req, res, u) {
    if (u.pathname === '/command') { res.writeHead(308, { location: '/command/' }); return res.end(); }
    const sub = u.pathname.slice('/command'.length);
    if (sub === '/api/state') return json(res, 200, stateNow().state);
    if (sub === '/api/projects') return json(res, 200, projectsOf(stateNow().state));
    if (sub === '/api/mockups') {
      const { sessions } = page(projectDir); const list = [];
      for (const [rel, kind] of allowedDocs(sessions)) {
        let st = null; try { st = fs.statSync(path.join(projectDir, rel)); } catch { continue; } const opts = kind === 'mock' ? optionsOfFile(rel) : [];
        list.push({ file: rel, title: path.basename(rel), mtime: st.mtime.toISOString(), dir: kind === 'mock' ? 'design' : 'workflow', url: null, options: opts.map((o) => ({ key: o.split(':')[0].trim(), label: o.split(':').slice(1).join(':').trim() || o })), tabs: [] });
      }
      return json(res, 200, { project: name, mockups: list });
    }
    if (sub === '/api/permissions' && req.method === 'GET') return json(res, 200, permsOf(page(projectDir).sessions, { project: name, cwd: projectDir, dev: !!readOv(projectDir).dev }));
    if (sub === '/api/host' && req.method === 'GET') return json(res, 200, hostNow(projectDir));
    if (sub === '/api/servers' && req.method === 'GET') { // 모니터링: 이 컴퓨터의 세션 지휘판 도우미 하나(바깥 서버 없음)
      return json(res, 200, { ...emptyOf('servers', name), now: new Date().toISOString(), on: true, list: [{ id: 'sb-helper', scope: 'mac', name: '세션 지휘판 도우미', host: `127.0.0.1:${srv.address().port}`, status: 'ok', ms: 0, trail: ['ok'] }] });
    }
    if (sub === '/api/ui-view' && req.method === 'GET') { try { return json(res, 200, JSON.parse(fs.readFileSync(uiFile, 'utf8'))); } catch { return json(res, 200, emptyOf('ui-view', name)); } }
    if (sub === '/api/stream') { // 기록이 바뀌면 'event' 를 알림(화면이 다시 읽음)
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const file = path.join(dataDir(projectDir), 'events.jsonl'), modf = path.join(dataDir(projectDir), 'mod.json'), boxf = path.join(dataDir(projectDir), 'inbox.json'), ovf = ovFile(projectDir);
      const sig = () => [file, modf, boxf, ovf].map((f) => { try { const t = fs.statSync(f); return t.size + ':' + t.mtimeMs; } catch { return '-'; } }).join('|');
      let last = sig(); res.write(': hi\n\n');
      const t = setInterval(() => { const now = sig(); // 핑만으로는 꺼짐 시계를 다시 맞추지 않음(대표 q29 A) — 바뀐 것이 있을 때만
        if (now !== last) bump(); if (now !== last) { last = now; res.write('event: event\ndata: {}\n\n'); } else res.write(': ping\n\n'); }, 2000);
      req.on('close', () => clearInterval(t)); return;
    }
    // 보내기는 이 화면에서만(대표 n0019 ③): Origin 이 꼭 이 도우미 주소여야 — 문서·시안(샌드박스라 Origin 이 null)이나 다른 곳은 못 보냄
    if (req.method === 'POST' && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: '이 화면에서 보낸 것만 받아요' });
    if (sub === '/api/upload' && req.method === 'POST') { // 첨부(대표 n0019 ④): 그림·PDF 를 이 프로젝트 기록 폴더 안에 — 이름만 돌려줌
      const ext = UPLOAD_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
      if (!ext) return json(res, 415, { error: '그림(png·jpg·gif·webp)·PDF·글 파일(txt·md)만 올릴 수 있어요' });
      const parts = []; let size = 0, over = false;
      req.on('data', (c) => { size += c.length; if (size > UPLOAD_MAX) { over = true; req.destroy(); } else parts.push(c); });
      req.on('close', () => { if (over && !res.headersSent) json(res, 413, { error: '8MB 까지만 올릴 수 있어요' }); });
      req.on('end', () => {
        if (over || !size) return json(res, over ? 413 : 400, { error: over ? '8MB 까지만 올릴 수 있어요' : '빈 파일이에요' });
        if ((ext === 'txt' || ext === 'md') && !isPlainText(Buffer.concat(parts))) return json(res, 415, { error: '글 파일(UTF-8)이 아니에요' });
        const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        fs.mkdirSync(uploadDir(projectDir), { recursive: true }); fs.writeFileSync(path.join(uploadDir(projectDir), name), Buffer.concat(parts));
        json(res, 200, { ok: true, name });
      });
      return;
    }
    if (sub === '/api/note' && req.method === 'POST') { // 지휘판에서 쓴 말 → 그 흐름의 세션 Claude 에게(지휘판 안 대화와 같은 길)
      return readBody(req, res, (b) => {
        if (b.retriage || b.move) { // 다시 분류(주제 바꾸기 · 칸 고르기)·옮기기(대표 q29 A): 말이 없어도 됨 — 그 말의 흐름에 적어 둠
          const { state } = stateNow(); const n = state.notes.find((x) => x.id === (b.retriage || b.move));
          if (!n) return [404, { error: '그 말을 찾지 못했어요' }];
          const kw = String(b.keyword ?? '').replace(/^#/, '').trim().slice(0, 20), label = String(b.move ? b.label ?? '' : b.step ?? '').trim().slice(0, 80);
          if (b.retriage && !kw) return [400, { error: '주제가 비어 있어요' }]; if (b.move && !label) return [400, { error: '옮길 칸이 비어 있어요' }];
          patchOv(projectDir, (o) => { if (kw) o.topics[n.flow] = kw; if (label) o.moves[n.flow] = label; }); return [200, { ok: true }];
        }
        const files = (Array.isArray(b.images) ? b.images : []).map(String).filter((n) => UPLOAD_NAME.test(n) && fs.existsSync(path.join(uploadDir(projectDir), n))).slice(0, 10);
        let text = String(b.text ?? '').trim(); if ((!text && !files.length) || text.length > NOTE_MAX) return [400, { error: '보낼 말이 없거나 너무 길어요' }];
        if (files.length) text += `\n\n[지휘판에서 붙인 파일 ${files.length}개 — Read 로 열어 보세요]\n` + files.map((n) => path.join(uploadDir(projectDir), n)).join('\n');
        const { sessions, state } = stateNow();
        const fl = state.flows.find((x) => x.id === b.flow && x.sid) || state.flows.find((x) => x.sid);
        const ses = sessions.find((x) => x.sid === (fl ? fl.sid : sessions[0]?.sid));
        if (!ses || ses.ended) {
          // 지시 기록이 없어도 플러그인이 켜질 때 적어 둔 세션(대표 n0038)이 살아 있으면 그 세션에
          const live = liveSid(projectDir); if (live) { pushInbox(projectDir, { kind: 'say', sid: live, text }); return [200, { ok: true, info: '보냄 · 전달 대기 — Claude 가 받으면 지시로 보여요' }]; }
          // 받을 세션이 없으면(대표 n0031 ⑤): 버리지 않고 밀어 둠 — 다음에 이 폴더에서 Claude 세션이 열리면 그 세션이 받음 · 화면에 '밀린 말'로 보임
          pushInbox(projectDir, { kind: 'say', sid: '', queued: true, text }); return [200, { ok: true, queued: true, info: '아직 연결된 세션이 없어요 — 밀어 뒀어요. 이 폴더의 Claude 세션(앱)에서 아무 말이나 한 번 보내면 연결되고, 그때 전해져요' }];
        }
        pushInbox(projectDir, { kind: 'say', sid: ses.sid, text }); return [200, { ok: true, info: '보냄 · 전달 대기 — Claude 가 받으면 지시로 보여요' }];
      }, 1024 * 1024); // 긴 지시(대표 n0682) — 본문 1MB 까지
    }
    const up = /^\/api\/upload\/([^/]+)$/.exec(sub); // 올린 그림 다시 보기(화면의 작은 그림)
    if (up) {
      const n = decodeURIComponent(up[1]); let body;
      if (!UPLOAD_NAME.test(n)) { res.writeHead(404); return res.end(); }
      try { body = fs.readFileSync(path.join(uploadDir(projectDir), n)); } catch { res.writeHead(404); return res.end(); }
      const type = UPLOAD_SHOW[n.split('.').pop()] || Object.keys(UPLOAD_TYPES).find((t) => UPLOAD_TYPES[t] === n.split('.').pop());
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" }); return res.end(body);
    }
    // 답·흐름 끝내기(대표 q212 A ②): 남길 곳이 없으니 그 흐름의 세션 Claude 에게 말로 전함(지휘판에서 보낸 말과 같은 길)
    if (sub === '/api/answer' && req.method === 'POST') {
      return readBody(req, res, (b) => {
        const { sessions, state } = stateNow(); const q = state.questions.find((x) => x.id === b.id);
        const choice = String(b.choice ?? '').trim().slice(0, 300), memo = String(b.memo ?? '').trim().slice(0, 5000);
        if (!q) return [404, { error: '그 물음을 찾지 못했어요' }]; if (!choice && !memo) return [400, { error: '고른 것이나 메모가 없어요' }];
        const fl = state.flows.find((x) => x.id === q.flow); const sid = (fl && fl.sid) || liveSid(projectDir) || sessions[0]?.sid; if (!sid) return [400, { error: '아직 연결된 세션이 없어요 — 이 폴더의 Claude 세션(앱)에서 아무 말이나 한 번 보내면 연결돼요' }];
        if (q.status === 'open' && q.ask) { pushInbox(projectDir, { kind: 'answer', sid, ask: q.ask, choice, memo }); return [200, { ok: true }]; } // 지금 옆 칸에서 기다리는 물음 → 그 칸에 바로
        pushInbox(projectDir, { kind: 'say', sid, text: `[지휘판에서 물음에 답함] ${q.title}\n고른 것: ${choice || '(없음)'}${memo ? `\n메모: ${memo}` : ''}` }); return [200, { ok: true }];
      });
    }
    if (sub === '/api/flow-close' && req.method === 'POST') {
      return readBody(req, res, (b) => {
        const { state } = stateNow(); const fl = state.flows.find((x) => x.id === b.flow || x.flow === b.flow);
        if (!fl) return [404, { error: '그 흐름을 찾지 못했어요' }];
        pushInbox(projectDir, { kind: 'say', sid: fl.sid, text: `[지휘판] '${fl.flow}' 흐름을 끝내 주세요 — 남은 일이 있으면 알려 주고, 없으면 끝났다고 답해 주세요.` }); return [200, { ok: true }];
      });
    }
    if (sub === '/api/ui-view' && req.method === 'POST') { // 보기 설정(펼침·탭)을 이 도우미에도 — 다른 브라우저에서 열어도 같게(대표 q29 A)
      return readBody(req, res, (b) => { if (!b.at) return [400, { error: '모양이 달라요' }]; fs.mkdirSync(dataDir(projectDir), { recursive: true }); fs.writeFileSync(uiFile, JSON.stringify(b)); return [200, { ok: true }]; }, 64000);
    }
    if (sub === '/api/session-new' && req.method === 'POST') { // '＋ 세션'(대표 q33): 열린 세션이 앱에 새 세션을 열게 부탁
      return readBody(req, res, (b) => {
        const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), text = String(b.text ?? '').trim().slice(0, NOTE_MAX);
        if (!name || !text) return [400, { error: '작업 이름과 첫 지시를 둘 다 적어 주세요' }];
        const via = liveSids(projectDir)[0];
        if (!via) return [409, { error: '지금 이 폴더에 열린 Claude 세션이 없어요 — 앱에서 이 폴더로 세션을 하나 열면, 그 세션이 새 세션을 열어 줘요' }];
        const it = pushInbox(projectDir, { kind: 'say', sid: via, text: newSessionText(name, text) });
        patchOv(projectDir, (o) => { o.newSessions = [...(o.newSessions || []), { id: it?.id || String(Date.now()), name, text: text.slice(0, 200), via, at: new Date().toISOString() }].slice(-30); });
        return [200, { ok: true, info: `'${name}' 새 세션 카드를 부탁했어요 — 앱에 뜬 '새 세션' 카드를 눌러야 열려요. 열리면 지휘판에 그 이름으로 보여요` }];
      }, 1024 * 1024);
    }
    if (sub === '/api/dev' && req.method === 'POST') { // '자세히(개발용)' 켜고 끄기(대표 n0034) — 기본은 꺼짐
      return readBody(req, res, (b) => { patchOv(projectDir, (o) => { o.dev = !!b.on; }); return [200, { ok: true, dev: !!b.on }]; });
    }
    if (sub.startsWith('/api/') && req.method === 'POST') { const k = sub.slice(5); return json(res, 501, { error: CANT[k] || '이 화면에선 할 수 없는 일이에요' }); }
    if (sub.startsWith('/api/')) return json(res, 200, emptyOf(sub.slice(5), name));
    const mm = /^\/(mockup|doc)\/[^/]+\/(.+)$/.exec(sub); // 시안·문서: 기록된 이 폴더 안 것만
    if (mm) {
      const { sessions } = page(projectDir); const ok = allowedDocs(sessions);
      let rel = decodeURIComponent(mm[2]); if (!ok.has(rel) && rel.startsWith('docs/reports/') && ok.has(rel.slice(13))) rel = rel.slice(13); // 지휘판이 docs/ 밖 문서에 붙이는 앞붙이
      if (!ok.has(rel)) { const b = rel.replace(/^docs\/reports\//, ''); if (!b.includes('/')) { const hit = [...ok.keys()].reverse().find((k) => k.split('/').pop() === b); if (hit) rel = hit; } } // docs/ 밖(out/ 등) 문서는 화면이 이름만 보냄 — 기록된 것 중 같은 이름
      if (!ok.has(rel) || path.relative(projectDir, path.resolve(projectDir, rel)).startsWith('..')) { res.writeHead(404); return res.end(); }
      let body; try { body = fs.readFileSync(path.join(projectDir, rel)); } catch { res.writeHead(404); return res.end(); }
      // 문서·시안 안 프로그램은 샌드박스(남의 출처)로만 — 이 화면인 척 말을 보내지 못함(대표 n0019 ③ · 0.5.0 /doc 과 같은 머리)
      // 어두운 화면으로(대표 n0031 ④): .md 는 읽기 좋은 한 장으로 · .html 은 어두운 바탕을 기본값으로만
      const md = /\.(md|markdown)$/i.test(rel), html = /\.html?$/i.test(rel), ext = rel.split('.').pop().toLowerCase();
      const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
      // 그림·PDF 는 원본 그대로(대표 n0036 — 색을 억지로 바꾸지 않음) · 워드·파워포인트·엑셀은 브라우저가 못 여니 내려받기 카드
      if (BIN_TYPES[ext]) {
        if (u.searchParams.get('dl') === '1' || OFFICE.test(ext)) {
          if (u.searchParams.get('dl') !== '1') { res.writeHead(200, { ...head, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "sandbox allow-downloads; default-src 'none'; style-src 'unsafe-inline'" }); return res.end(fileCard(rel, body.length)); }
          res.writeHead(200, { ...head, 'content-type': BIN_TYPES[ext], 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(rel))}`, 'content-security-policy': "sandbox; default-src 'none'" }); return res.end(body);
        }
        res.writeHead(200, { ...head, 'content-type': BIN_TYPES[ext], 'content-security-policy': ext === 'pdf' ? "default-src 'none'; frame-ancestors 'self'" : "sandbox; default-src 'none'; style-src 'unsafe-inline'" }); return res.end(body);
      }
      if (md) body = Buffer.from(mdPage(body.toString('utf8'), path.basename(rel)));
      else if (html) body = Buffer.from(darkHtml(body.toString('utf8')));
      else body = Buffer.from(mdPage('```\n' + body.toString('utf8').replace(/```/g, '``\u200b`') + '\n```', path.basename(rel))); // .txt·.csv: 어두운 바탕에 글자 그대로
      res.writeHead(200, { ...head, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': DOC_CSP });
      return res.end(body);
    }
    // 화면 파일(지휘판 dist) — 그 폴더 밖으로 못 나감
    const dir = commandDir(); const rel = sub === '/' ? 'index.html' : decodeURIComponent(sub.slice(1));
    const full = path.resolve(dir, rel);
    if (!dir || path.relative(dir, full).startsWith('..')) { res.writeHead(404); return res.end(); }
    let body; try { body = fs.readFileSync(full); } catch { res.writeHead(404); return res.end('지휘판 화면 파일이 없어요'); }
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }[path.extname(full).toLowerCase()] || 'application/octet-stream';
    if (rel === 'index.html') body = Buffer.from(body.toString('utf8').replace('</head>', `<style id="sb-fit">${FIT_CSS}${headCss(`세션 지휘판 · ${name}`)}</style></head>`).replace('</body>', `${devSwitch(!!readOv(projectDir).dev)}</body>`));
    else if (/\.js$/.test(rel)) body = Buffer.from(body.toString('utf8').replaceAll('맥 mini', '이 컴퓨터')); // 모니터링은 이 컴퓨터(맥·윈도우) 것
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); return res.end(body);
  }
  bump();
  // 번호가 쓰는 중이면 다음 번호를 차례로(대표 q212 A ③) · 쓴 번호는 portFile 에 적어 다음에도 그 번호부터 · port 0 은 시험용(아무 번호)
  const listen = (p) => new Promise((ok, no) => { const err = (e) => { srv.off('listening', hi); no(e); }; const hi = () => { srv.off('error', err); ok(srv); }; srv.once('error', err); srv.once('listening', hi); srv.listen(p, '127.0.0.1'); });
  return (async () => {
    if (!port) { await listen(0); helperLog(projectDir, `켬 — 127.0.0.1:${srv.address().port} (시험용 아무 번호)`); return srv; }
    for (let n = 0; n < tries; n++) {
      const p = nextPort(port, n);
      try { await listen(p); } catch (e) { if (e.code === 'EADDRINUSE' || e.code === 'EACCES') continue; throw e; }
      try { fs.mkdirSync(dataDir(projectDir), { recursive: true }); fs.writeFileSync(portFile(projectDir), String(p)); } catch {}
      helperLog(projectDir, `켬 — 127.0.0.1:${p}${n ? ` (${port}번부터 ${n}개는 쓰는 중이라 건너뜀)` : ''}`);
      return srv;
    }
    helperLog(projectDir, `못 켬 — ${port}번부터 ${tries}개 번호를 다 쓰는 중`);
    throw Object.assign(new Error('빈 번호가 없어요'), { code: 'EADDRINUSE' });
  })();
}

/** 이미 켜진 이 프로젝트 도우미가 있으면 그대로, 없으면 뒤에서 새로 켬 → 주소를 돌려줌. */
export async function ensureServer(projectDir, { port, spawnIt = true, version = VERSION } = {}) {
  const ports0 = () => [...new Set(port ? [port] : [portOf(projectDir), hashPort(projectDir)])]; // 다시 읽음 — 새 도우미가 다른 번호를 portFile 에 적을 수 있음
  const ports = ports0();
  const at = async () => { for (const p of ports0()) { const x = await pingHelper(p, projectDir); if (x && x.version === version) return `http://127.0.0.1:${p}/`; } return null; };
  let url = await at(); if (url) return url;
  // 이 폴더의 도우미가 예전 판이면 끄고 새로 켬(대표 n0047 — 업데이트 뒤 예전 화면이 나오던 것)
  for (const p of ports) { const x = await pingHelper(p, projectDir); if (x && x.version !== version) await stopOld(projectDir, p, x, version); }
  if (!spawnIt) return null;
  const { spawn } = await import('node:child_process');
  spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve'], { cwd: projectDir, env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir }, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 150)); if ((url = await at())) return url; } // 도우미가 다른 번호를 썼으면 portFile 에 적혀 있음
  return null;
}

/** 도우미 판 번호(plugin.json). */
export const VERSION = (() => { try { return JSON.parse(fs.readFileSync(fileURLToPath(new URL('../.claude-plugin/plugin.json', import.meta.url)), 'utf8')).version || '?'; } catch { return '?'; } })();
const quitKey = (projectDir) => 'sb-' + hashPort(projectDir) + '-' + path.resolve(projectDir).length;
/** /sb-ping 답 → { version, pid } (예전 판은 판 번호가 없어 version '') · 이 폴더 도우미가 아니면 null. */
export function parsePing(text, projectDir) {
  const [head, ...rest] = String(text).split('\n');
  if (head !== 'session-board ' + path.resolve(projectDir)) return null;
  const kv = Object.fromEntries(rest.map((l) => l.split('=')).filter((x) => x.length === 2));
  return { version: kv.v || '', pid: Number(kv.pid) || 0 };
}
async function pingHelper(p, projectDir) { try { const r = await fetch(`http://127.0.0.1:${p}/sb-ping`, { signal: AbortSignal.timeout(800) }); return r.ok ? parsePing(await r.text(), projectDir) : null; } catch { return null; } }
/** 그 번호에서 듣는 프로그램 번호(맥·리눅스 lsof · 윈도우 netstat). */
async function listenerPid(p) {
  const { execFileSync } = await import('node:child_process');
  try {
    if (process.platform === 'win32') { const out = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true }); const m = out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((c) => c[1] === `127.0.0.1:${p}` && /LISTEN/i.test(c[3] || '')); return m ? Number(m[4]) : 0; }
    return Number(execFileSync('lsof', ['-nP', `-iTCP:${p}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim().split('\n')[0]) || 0;
  } catch { return 0; }
}
/** 그 프로그램이 우리 도우미(sb.mjs serve)인지 — 남의 프로그램은 절대 끄지 않음. */
async function isOurHelper(pid) {
  const { execFileSync } = await import('node:child_process');
  try {
    const cmd = process.platform === 'win32'
      ? execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`], { encoding: 'utf8', windowsHide: true })
      : execFileSync('ps', ['-o', 'command=', '-p', String(Number(pid))], { encoding: 'utf8' });
    return /sb\.mjs["']?\s+serve\b/.test(cmd);
  } catch { return false; }
}
/** 예전 판 도우미 끄기: 새 판은 /sb-quit · 그 전 판은 번호로 찾아 우리 도우미일 때만 끔. 꺼질 때까지 잠깐 기다림. */
async function stopOld(projectDir, p, x, version) {
  try { await fetch(`http://127.0.0.1:${p}/sb-quit`, { method: 'POST', headers: { 'x-sb-quit': quitKey(projectDir), 'x-sb-version': version }, signal: AbortSignal.timeout(800) }); } catch {}
  for (let i = 0; i < 10 && (await pingHelper(p, projectDir)); i++) await new Promise((r) => setTimeout(r, 100));
  if (await pingHelper(p, projectDir)) {
    const pid = x.pid || (await listenerPid(p));
    if (pid && pid !== process.pid && (await isOurHelper(pid))) { try { process.kill(pid); } catch {} }
    for (let i = 0; i < 20 && (await pingHelper(p, projectDir)); i++) await new Promise((r) => setTimeout(r, 100));
  }
  helperLog(projectDir, `예전 판 도우미(${x.version || '0.9.0 이전'}) ${(await pingHelper(p, projectDir)) ? '못 끔 — 다른 번호로 새로 켬' : '끔'} → ${version}`);
}

/** 주소를 이 컴퓨터의 기본 브라우저로 엶(맥 open · 윈도우 url.dll · 리눅스 xdg-open). 주소는 늘 우리 127.0.0.1 주소뿐. */
export function browserCommand(url, platform = process.platform) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/command\/$/.test(url)) throw new Error('bad url');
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
    const h = readStdin(); record(projectDir, { ...h, hook_event_name: 'SessionStart' });
    console.log(START_RULES);
    console.log(`[세션 지휘판] 켜져 있어요 — 이 세션의 일(지시·도구·팀·오류)이 지휘판 흐름으로 적혀요. 사용자가 '지휘판 열기'·'세션 지휘판'을 말하면 /session-board:open 처럼 \`node "\${CLAUDE_PLUGIN_ROOT}/bin/sb.mjs" open\` 으로 나온 주소를 내장 브라우저(인앱 브라우저)로 여세요.`);
  } else if (cmd === 'open' || cmd === 'browser') { // browser = 입력칸 위 [지휘판 보기](대표 q17 A): Claude 를 안 거치고 기본 브라우저(크롬 등)로 바로
    const url = await ensureServer(projectDir);
    if (!url) { console.log(`도우미를 못 켰어요(${portOf(projectDir)}번부터 20개 번호를 다른 프로그램이 다 씀)`); process.exit(2); }
    const to = url + 'command/'; // 지휘판 화면 그대로(대표 q21 B · q25 A — 화면은 하나)
    if (cmd === 'browser') { openInBrowser(to); console.log(`열었어요: ${to}`); } else console.log(`열 주소: ${to}`);
  } else if (cmd === 'serve') { await serve(projectDir); }
  else { console.log('쓰는 법: sb.mjs record|start|open|browser|serve (훅·명령·단추가 부름)'); }
}
