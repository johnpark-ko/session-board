// 지휘판 화면 그대로(대표 n0015 · q21 B): 지휘판(command-board) 화면 파일을 그대로 띄우고,
// 그 화면이 상황판 서버에 묻는 자료(api/state 등)를 세션 지휘판 기록에서 같은 모양으로 만들어 준다.
// 이 컴퓨터 한 프로젝트용이라 상황판 서버만 하는 것(여러 프로젝트·서버 살피기·권한 카드·앱 업데이트 등)은 빈 자료로 답한다.
import { KINDS } from './sb.mjs';

const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/** 세션 지휘판 흐름 하나(지시 하나) → 지휘판 흐름 하나: 지시 → 일 칸들(팀 곁가지) → 끝. */
export function flowOf(s, f, i, now) {
  const id = `${s.sid.slice(0, 8)}-${i}`;
  const steps = [], edges = [], log = [];
  let n = 0; const sid = () => `s${++n}`;
  const add = (st, after) => { steps.push(st); if (after) edges.push({ from: after, to: st.id }); for (const l of st.log) log.push({ ...l, step: st.label }); return st.id; };
  const mk = (o) => ({ cut: null, tasks: [], source: 'hook', toolCount: 0, toolFails: 0, tools: [], runs: [], seen: o.end || o.start, heard: o.end || o.start, ...o });
  const head = add(mk({ id: sid(), label: '지시', team: 'ceo', role: 'directive', start: f.start, end: f.start, fin: 'done', status: 'done', title: cut(f.text, 120), summary: f.text,
    log: [{ ts: f.start, kind: 'start', team: 'ceo', title: cut(f.text, 120) }, { ts: f.start, kind: 'done', team: 'ceo' }] }));
  let prev = head;
  for (const node of f.nodes) {
    const k = KINDS[node.kind] || KINDS.etc; const running = node.running > 0 && !f.done;
    // 한 번 실패가 있어도 뒤에 다시 해서 되면 '끝'(대표 n0031 ③): 그 칸의 마지막 것이 실패일 때만 '실패' · 실패 수는 그대로 보임
    const lastErr = !!node.items[node.items.length - 1]?.err;
    const status = running ? 'running' : lastErr ? 'failed' : 'done';
    const tools = new Map(); for (const it of node.items) { const t = tools.get(it.label) || { name: it.label, count: 0, fails: 0, first: it.start }; t.count++; if (it.err) t.fails++; tools.set(it.label, t); }
    prev = add(mk({ id: sid(), label: `${k.icon} ${k.name}${node.count > 1 ? ` ${node.count}` : ''}`, team: node.kind === 'sys' ? 'system' : 'lead', role: 'lead', start: node.start, end: running ? null : node.end, fin: running ? null : status, status,
      title: cut(node.labels.join(' · '), 120), summary: node.errors.length ? node.errors.join('\n') : node.labels.join(' · '), toolCount: node.count, toolFails: node.errors.length, tools: [...tools.values()],
      log: [{ ts: node.start, kind: 'start', team: 'lead', title: cut(node.labels[0] || k.name, 80) }, ...(running ? [] : [{ ts: node.end, kind: lastErr ? 'fail' : 'done', team: 'lead', summary: cut(node.errors[0] || node.labels.join(' · '), 160) }])] }), prev);
  }
  for (const d of f.docs || []) { // 이 흐름이 쓴 문서·시안 → 그때 일하던 칸(없으면 끝 칸 앞 마지막 칸)에 걸기
    const work = steps.filter((x) => x.role === 'lead');
    const st = work.find((x) => x.start <= d.ts && (!x.end || d.ts <= x.end)) || work[work.length - 1] || steps[0];
    const name = d.path.split('/').pop();
    if (d.kind === 'mock') (st.mocks ||= []).push({ mock: d.path, at: d.ts });
    else (st.docs ||= []).push({ doc: name, refs: [d.path], at: d.ts, uid: 'D' + id + '-' + name });
  }
  for (const t of f.team) { // 팀(보조 에이전트) = 곁가지: 지시에서 갈라짐
    add(mk({ id: sid(), label: `👥 ${t.type}`, team: t.type, role: 'team', start: t.start, end: t.end, fin: t.end ? (t.errors ? 'failed' : 'done') : null, status: t.end ? (t.errors ? 'failed' : 'done') : 'running',
      title: cut(t.labels.join(' · '), 120), summary: t.labels.join(' · '), toolCount: t.count, toolFails: t.errors,
      runs: [{ agent_id: t.agent, agent_type: t.type, team: t.type, start: t.start, end: t.end, tools: t.count, toolFails: t.errors }],
      log: [{ ts: t.start, kind: 'start', team: t.type }, ...(t.end ? [{ ts: t.end, kind: 'done', team: t.type }] : [])] }), head);
  }
  const waitingNow = f.waiting && !f.done;
  add(mk({ id: sid(), label: f.done ? '✅ 결과 · Claude 답' : waitingNow ? '⏸ 내 차례' : '⏳ 하는 중', team: 'ceo', role: 'ceo', start: f.done || f.start, end: f.done, fin: f.done ? 'done' : null,
    status: f.done ? 'done' : waitingNow ? 'waiting' : 'running', title: f.done ? cut(f.reply || '끝', 120) : waitingNow ? cut(f.waiting, 120) : '', summary: f.reply || f.waiting || '',
    log: f.done ? [{ ts: f.done, kind: 'done', team: 'ceo', summary: cut(f.reply, 200) }] : [] }), prev);
  // 지시 전체는 Claude 가 답을 마쳤으면 '끝' — 중간 실패 한 번으로 '실패'가 되지 않음(대표 n0031 ③). 끝나기 전 마지막 일 칸이 실패면 '막힘'
  const lastWork = steps.filter((x) => x.role === 'lead').pop();
  const status = f.done ? 'done' : waitingNow ? 'waiting' : lastWork?.status === 'failed' ? 'failed' : 'running';
  return { id, flow: cut(f.text, 60) || '(지시 전 일)', status, first: f.start, last: f.done || steps.reduce((a, x) => (x.end && x.end > a ? x.end : a), f.start),
    ended: f.done, ask: f.text, teams: [...new Set(steps.map((x) => x.team))], steps, edges, log: log.sort((a, b) => (a.ts < b.ts ? -1 : 1)), tokens: 0, uid: 'F' + id, sid: s.sid, docs: f.docs };
}

/** api/state — 지휘판 화면이 한 번에 읽는 자료. */
export function stateOf(sessions, { project = '', name = '', mod = {}, ov = {}, inbox = [], now = new Date().toISOString() } = {}) {
  const flows = [];
  // 밀린 말(대표 n0031 ⑤): 세션이 없어 아직 Claude 에게 안 간 말 → 맨 위 '📮 밀린 말' 흐름 하나(기다림)로 보임
  const done = new Set(Array.isArray(mod.delivered) ? mod.delivered : []);
  const queued = inbox.filter((x) => x && x.queued && x.kind === 'say' && !done.has(x.id));
  if (queued.length) {
    const qf = { text: `📮 밀린 말 ${queued.length}개 — 이 폴더에서 Claude 세션을 열면 전해져요`, start: queued[0].ts, nodes: [], team: [], tasks: [], files: [], docs: [], reply: '', done: null, waiting: '받을 세션을 기다리는 중' };
    const fl = flowOf({ sid: 'queue000' }, qf, 0, now); fl.sid = ''; fl.queued = queued.map((x) => ({ id: x.id, at: x.ts, text: x.text }));
    flows.push({ ...fl, _f: { ...qf, reply: '' } });
  }
  const topics = mod.topics || {}; // 자동 분류(대표 q08 B): 작은 모델이 붙인 주제를 흐름 이름 앞에
  const ovTopics = ov.topics || {}, ovMoves = ov.moves || {}; // 화면에서 다시 분류·옮기기(대표 q29 A) — 도우미가 overrides.json 에 적음
  for (const s of sessions) s.flows.forEach((f, i) => { const fl = flowOf(s, f, i, now); const t = ovTopics[fl.id] || topics[String(f.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)]; if (t) fl.flow = `[${t}] ${fl.flow}`; flows.push({ ...fl, _f: f }); });
  flows.sort((a, b) => (!!b.queued - !!a.queued) || (a.first < b.first ? 1 : -1)); // 밀린 말은 늘 맨 위
  const asks = Array.isArray(mod.asks) ? mod.asks : [];
  const inFlow = (fl, ts) => ts >= fl.first && (!fl.ended || ts <= fl.ended);
  const questions = [], answers = {};
  asks.forEach((a, i) => {
    const id = 'q' + String(i + 1).padStart(2, '0'); const fl = flows.find((x) => inFlow(x, a.ts));
    const answered = a.answer && a.answer !== '(답하지 않음)';
    questions.push({ id, title: a.title, detail: (a.checks || []).map((c, j) => `${j + 1}. ${c}`).join('\n'), options: a.options || [], recommended: null, team: 'lead', taskId: null,
      status: 'closed', createdAt: a.ts, closedAt: a.ts, flow: fl ? fl.id : null, step: null, node: fl ? { flow: fl.id, step: fl.steps[fl.steps.length - 1].id, by: 'explicit' } : null });
    if (answered) answers[id] = { id, choice: a.pick != null ? a.options[a.pick] : '', memo: a.answer, at: a.ts, source: 'mac', count: 1, edited: false, read: true };
  });
  // 지금 옆 칸에서 기다리는 물음(대표 q29 A — '물음이 모두 닫힘' 고침): 모드가 mod.open 에 적고, 답하면 지움 · 화면에서 답하면 그 칸에 바로 들어감
  const o = mod.open && typeof mod.open === 'object' && mod.open.id ? mod.open : null;
  if (o) {
    const fl = flows.find((x) => !x.ended) || flows.find((x) => inFlow(x, o.ts));
    questions.push({ id: 'q' + String(asks.length + 1).padStart(2, '0'), ask: String(o.id), title: o.title, detail: (o.checks || []).map((c, j) => `${j + 1}. ${c}`).join('\n'), options: o.options || [], recommended: null, team: 'lead', taskId: null,
      status: 'open', createdAt: o.ts, closedAt: null, flow: fl ? fl.id : null, step: null, node: fl ? { flow: fl.id, step: fl.steps[fl.steps.length - 1].id, by: 'explicit' } : null });
  }
  const notes = [], noteAnswers = {};
  for (const fl of flows.filter((x) => x.queued)) fl.queued.forEach((q, j) => notes.push({ id: 'nq' + String(j + 1).padStart(3, '0'), at: q.at, flow: fl.id, step: 's1', order: true, auto: false, text: `${q.text}\n\n(아직 Claude 에게 안 감 — 세션을 기다리는 중)`, read: true, readAt: q.at }));
  flows.forEach((fl, i) => { // 지시 = 대표 말(대화) · Claude 마지막 답 = 그 말의 답 — 화면은 흐름 번호(id)로 찾음(대표 n0018)
    if (fl.queued) return;
    const nid = 'n' + String(flows.length - i).padStart(4, '0');
    const moved = ovMoves[fl.id] && fl.steps.find((x) => x.label === ovMoves[fl.id] || x.id === ovMoves[fl.id]); // 화면에서 옮긴 칸
    const step = moved ? moved.id : fl._f.reply ? fl.steps[fl.steps.length - 1].id : 's1'; // 답이 있으면 '끝 · Claude 답' 칸에, 아직이면 지시 칸에
    notes.push({ id: nid, at: fl.first, flow: fl.id, step, order: true, auto: false, text: fl.ask, read: true, readAt: fl.first, ...(fl._f.reply ? { answer: { text: fl._f.reply, at: fl.ended } } : {}) });
    if (fl._f.reply) noteAnswers[nid] = { text: fl._f.reply, at: fl.ended, flow: fl.id, step };
  });
  const steps = flows.flatMap((x) => x.steps);
  const count = (st) => steps.filter((x) => x.status === st).length;
  const waiting = flows.filter((x) => x._f.waiting && !x.ended && !x.queued).map((x) => ({ flow: x.id, title: x.flow, step: x.steps[x.steps.length - 1].id, label: x._f.waiting, since: x.last }));
  const out = flows.map(({ _f, ...x }) => x);
  return {
    now, project: { id: project, name: name || project, pno: '세션' },
    tasks: { updated: {}, board: {}, byStatus: {}, items: [] }, teamCounts: {}, teams: { lead: 'Claude', ceo: '나', system: '알림' },
    ceo: { waiting }, questions, answers, triagePending: 0, perms: permsOf(sessions, { now }).pending.length, notes, noteAnswers, seq: steps.length, noEndMs: 0,
    summary: { running: count('running'), done: count('done'), noEnd: 0, failures: count('failed'), flowsRunning: out.filter((x) => x.status === 'running').length, sessions: sessions.length, internalStops: 0, badLines: 0,
      steps: { running: count('running'), done: count('done'), failed: count('failed'), noend: 0, waiting: count('waiting') } },
    runs: [], flows: out, sessions: sessions.map((s) => ({ session: s.sid, first: s.start, last: s.last, end: s.ended ? s.last : null, source: 'startup', stops: s.flows.filter((f) => f.done).length, stopFailures: 0, agents: 0, lead: { tools: 0, toolFails: 0, byTool: {} } })),
    health: [], failures: [], recent: [],
  };
}

/** api/projects — 이 프로젝트 하나. */
export function projectsOf(state) {
  const p = state.project;
  const last = state.flows.reduce((m, f) => (f.last && f.last > m ? f.last : m), '') || null; // 마지막 움직임(모니터링 연결 색)
  return { now: state.now, projects: [{ id: p.id, name: p.name, pno: p.pno, dir: p.id, icon: false, running: state.summary.flowsRunning, ceo: state.ceo.waiting.length, miss: 0, perm: state.perms || 0, srv: 0, sess: { state: state.summary.flowsRunning ? 'busy' : 'idle', last, remote: false } }] };
}

/** api/permissions — 허락 기다림(보기만 · 대표 q29 A): 아직 끝나지 않은 흐름의 마지막 허락 물음. 입력은 적지 않으므로 가린 한 줄만. */
export function permsOf(sessions, { project = '', cwd = '', now = new Date().toISOString(), ttlMs = 600000 } = {}) {
  const pending = [];
  for (const s of sessions) s.flows.forEach((f, i) => {
    if (!f.perm || f.done || !f.waiting) return;
    const at = f.permAt || f.start;
    pending.push({ id: `${s.sid.slice(0, 8)}-${i}-perm`, session: s.sid, tool_name: f.permTool || '', tool_input: { 요약: String(f.waiting).replace(/^허락 기다림 — /, '') }, cwd, at, expiresAt: new Date(Date.parse(at) + ttlMs).toISOString() });
  });
  return { now, project, ttlMs, pending: pending.filter((r) => Date.parse(r.expiresAt) > Date.parse(now)) };
}

/** 상황판 서버만 하는 것 — 빈 자료(화면이 '없음'으로 그림). */
export function emptyOf(name, project, now = new Date().toISOString()) {
  switch (name) {
    case 'servers': return { now, on: false, list: [], gaps: [], session: { tmux: false, tmuxName: null, state: 'idle', kind: null, ask: null, bg: null, restart: null, remote: null } };
    case 'permissions': return { now, project, ttlMs: 600000, pending: [] };
    case 'orders': return { project, lastSeen: now, health: [], session: { tmux: false, state: 'idle' }, orders: [] };
    case 'ui-view': return { project, at: now, view: 'flow', flows: {}, steps: {} };
    case 'app-updates': return { now, projects: [] };
    case 'flowdocs': return { project, schema: null, flows: [] };
    case 'project-candidates': return { candidates: [] };
    default: return {};
  }
}
