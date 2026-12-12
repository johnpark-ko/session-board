// 지휘판 화면 그대로(대표 n0015 · q21 B): 지휘판(command-board) 화면 파일을 그대로 띄우고,
// 그 화면이 상황판 서버에 묻는 자료(api/state 등)를 세션 지휘판 기록에서 같은 모양으로 만들어 준다.
// 이 컴퓨터 한 프로젝트용이라 상황판 서버만 하는 것(여러 프로젝트·서버 살피기·권한 카드·앱 업데이트 등)은 빈 자료로 답한다.
import { KINDS } from './sb.mjs';

const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

const NEW_HEAD = '[지휘판 ＋ 세션]';

/** Claude 답의 마크다운 기호를 읽기 좋은 글로(대표 n0036 — 화면은 글자 그대로 그리므로): **굵게**·`코드`·# 제목·- 목록·[글](주소). */
export function plainMd(t = '', { tables = false, docUid = null } = {}) {
  // 대표 n0048: 표 — 오른쪽 칸(tables)은 표 줄을 그대로(화면이 표로 그림) · 카드는 표를 빼고 요약만
  //   링크 — https 는 [이름](주소) 그대로(화면이 이름만 보이는 링크로) · 카드는 이름만
  //   폴더 안 문서 — 이름만 · 오른쪽 칸은 [파일 이름](D012) 로(누르면 그 문서가 열림)
  let fence = false;
  const lines = String(t ?? '').split('\n'), out = [];
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l), isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    if (/^\s*```/.test(l)) { fence = !fence; out.push(''); continue; }
    if (fence) { out.push('    ' + l); continue; }
    if (isRow(l) && isSep(lines[k + 1] ?? '')) { // 표 한 덩어리
      let e = k + 2; while (e < lines.length && isRow(lines[e])) e++;
      if (tables) out.push('', ...lines.slice(k, e).map((x) => inline(x.trim(), true)), ''); else out.push('');
      k = e - 1; continue;
    }
    out.push(inline(l.replace(/^\s{0,3}#{1,6}\s+(.*)$/, '【$1】').replace(/^(\s*)[-*+]\s+\[( |x|X)\]\s+/, (_, sp, x) => `${sp}${x === ' ' ? '☐' : '☑'} `).replace(/^(\s*)[-*+]\s+/, '$1• ')
      .replace(/^\s*(---|\*\*\*)\s*$/, '────────'), false));
  }
  function inline(l, inTable) {
    return l.replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
        if (/^https?:/i.test(href)) return tables ? `[${label}](${href})` : label;
        const file = decodeURIComponent(href.replace(/[?#].*$/, '')).split('/').pop() || label;
        const uid = docUid?.(href);
        return tables && uid ? `[${file}](${uid})` : file;
      })
      .replace(/`([^`]+)`/g, inTable ? '$1' : '‘$1’');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 일 단계가 없을 때 한 줄(대표 n0034): 도구 이름 대신 지금 하는 일. */
const PHASE = { read: '🔎 살펴보는 중', edit: '✏️ 만드는 중', run: '🔍 확인하는 중', web: '🌐 찾아보는 중', team: '👥 팀이 하는 중', tool: '⏳ 하는 중', etc: '⏳ 하는 중', sys: '⏳ 하는 중' };

/** 지시 하나의 상태(대표 n0035): 진행 중 running · 내 차례 waiting · 끝 done · 멈춤 stopped. 중간 실패는 '자세히'에만. */
export function statusOf(f, { openQ = false, ended = false } = {}) {
  if (f.done) { if (f.cut) return 'stopped'; return openQ ? 'waiting' : 'done'; }
  if (f.waiting || openQ) return 'waiting';
  return ended ? 'stopped' : 'running';
}

/** 세션 지휘판 흐름 하나(지시 하나) → 지휘판 흐름 하나: 지시 → 일 단계(Claude 계획) → 끝(결과).
 *  dev(자세히): 예전처럼 도구 묶음 칸까지 · 기본은 사람이 읽는 단계만(대표 n0033·n0034). */
export function flowOf(s, f0, i, now, { dev = false, openQ = false } = {}) {
  if (String(f0.text ?? '').startsWith(NEW_HEAD)) { const nm = /작업 이름\(제목\): (.*?)(?:\s+첫 지시:|\n|$)/.exec(f0.text)?.[1]?.trim() || ''; f0 = { ...f0, text: `🪟 새 세션 '${nm}' 열기(지휘판에서 부탁)` }; } // 부탁 글 대신 쉬운 한 줄
  const f = !dev && f0.perm && f0.waiting && /^허락 기다림/.test(f0.waiting) ? { ...f0, waiting: `허락 기다림 — ${permName(f0.permTool)}${f0.permDesc ? ` · ${f0.permDesc}` : ''}` } : f0; // 기본: 도구 이름·명령 대신 쉬운 말
  const id = `${s.sid.slice(0, 8)}-${i}`;
  const steps = [], edges = [], log = [];
  let n = 0; const sid = () => `s${++n}`;
  const add = (st, after) => { steps.push(st); if (after) edges.push({ from: after, to: st.id }); for (const l of st.log) log.push({ ...l, step: st.label }); return st.id; };
  const mk = (o) => ({ cut: null, tasks: [], source: 'hook', toolCount: 0, toolFails: 0, tools: [], runs: [], seen: o.end || o.start, heard: o.end || o.start, ...o });
  const head = add(mk({ id: sid(), label: '지시', team: 'ceo', role: 'directive', start: f.start, end: f.start, fin: 'done', status: 'done', title: cut(f.text, 120), summary: f.text,
    log: [{ ts: f.start, kind: 'start', team: 'ceo', title: cut(f.text, 120) }, { ts: f.start, kind: 'done', team: 'ceo' }] }));
  let prev = head;
  const status = statusOf(f, { openQ, ended: s.ended });
  const live = status === 'running' || status === 'waiting';
  const plan = f.plan?.items?.length ? f.plan.items : null;
  const tasks = !plan && f.tasks.length ? f.tasks : null;
  let progress = null;
  if (dev) { // 자세히(개발용): 도구 묶음 칸 · 도구 이름·명령·오류 원문
    for (const node of f.nodes) {
      const k = KINDS[node.kind] || KINDS.etc; const running = node.running > 0 && !f.done;
      const lastErr = !!node.items[node.items.length - 1]?.err;
      const st = running ? 'running' : lastErr ? 'failed' : 'done';
      const tools = new Map(); for (const it of node.items) { const t = tools.get(it.label) || { name: it.label, count: 0, fails: 0, first: it.start }; t.count++; if (it.err) t.fails++; tools.set(it.label, t); }
      prev = add(mk({ id: sid(), label: `${k.icon} ${k.name}${node.count > 1 ? ` ${node.count}` : ''}`, team: node.kind === 'sys' ? 'system' : 'lead', role: 'lead', start: node.start, end: running ? null : node.end, fin: running ? null : st, status: st,
        title: cut(node.labels.join(' · '), 120), summary: node.errors.length ? node.errors.join('\n') : node.labels.join(' · '), toolCount: node.count, toolFails: node.errors.length, tools: [...tools.values()],
        log: [{ ts: node.start, kind: 'start', team: 'lead', title: cut(node.labels[0] || k.name, 80) }, ...(running ? [] : [{ ts: node.end, kind: lastErr ? 'fail' : 'done', team: 'lead', summary: cut(node.errors[0] || node.labels.join(' · '), 160) }])] }), prev);
    }
  } else if (plan || tasks) { // Claude 가 쉬운 말로 적은 단계(계획 · 할 일)
    const items = plan ? plan.map((x) => ({ c: x.c, s: x.s, start: x.start, end: x.end })) : tasks.map((t) => ({ c: t.subject, s: t.done ? 'completed' : 'in_progress' }));
    const doneN = items.filter((x) => x.s === 'completed').length; progress = { done: doneN, all: items.length, now: items.find((x) => x.s === 'in_progress')?.c || '' };
    for (const it of items) { // 시작 전 단계는 시작 시각 없음(화면이 '시작 전'으로)
      const st = it.s === 'completed' ? 'done' : it.s === 'in_progress' ? (live ? 'running' : 'done') : 'pending';
      const mark = st === 'done' ? '✓' : st === 'running' ? '●' : '○';
      const t0 = it.start || f.start, t1 = st === 'done' ? (it.end || f.done || t0) : null;
      prev = add(mk({ id: sid(), label: `${mark} ${cut(it.c, 40)}`, team: 'lead', role: 'lead', start: st === 'pending' ? undefined : t0, end: t1, seen: t0, heard: t0, fin: st === 'done' ? 'done' : null, status: st, title: cut(it.c, 120), summary: it.c,
        log: st === 'pending' ? [] : [{ ts: t0, kind: 'start', team: 'lead', title: cut(it.c, 80) }, ...(t1 ? [{ ts: t1, kind: 'done', team: 'lead' }] : [])] }), prev);
    }
  } else if (f.nodes.some((x) => x.kind !== 'sys')) { // 단계 정보가 없으면(터미널 등) 한 줄만
    const work = f.nodes.filter((x) => x.kind !== 'sys'); const last = work[work.length - 1];
    const made = (f.docs || []).map((d) => d.path.split('/').pop());
    const label = live ? PHASE[last.kind] || '⏳ 하는 중' : made.length ? `✓ 만든 문서 · ${cut(made.join(', '), 34)}` : '';
    if (label) prev = add(mk({ id: sid(), label, team: 'lead', role: 'lead', start: work[0].start, end: live ? null : last.end, fin: live ? null : 'done', status: live ? 'running' : 'done', title: label, summary: '',
      log: [{ ts: work[0].start, kind: 'start', team: 'lead', title: label }, ...(live ? [] : [{ ts: last.end, kind: 'done', team: 'lead' }])] }), prev);
  }
  for (const d of f.docs || []) { // 이 흐름이 만든 문서·시안 → 그때 하던 단계(없으면 마지막 단계)에 걸기
    const work = steps.filter((x) => x.role === 'lead');
    const st = work.find((x) => x.start <= d.ts && (!x.end || d.ts <= x.end)) || work[work.length - 1] || steps[0];
    const name = d.path.split('/').pop();
    if (d.kind === 'mock') (st.mocks ||= []).push({ mock: d.path, at: d.ts });
    else (st.docs ||= []).push({ doc: name, refs: [d.path], at: d.ts, uid: '' }); // 고유번호는 stateOf 가 프로젝트 전체에서 D001… 로(화면이 숫자 꼴만 링크로 잡음)
  }
  for (const t of f.team) { // 팀(보조 에이전트) = 곁가지 — 기본은 '팀'만, 자세히는 종류 이름까지
    const lb = dev ? `👥 ${t.type}` : '👥 팀에게 맡김';
    add(mk({ id: sid(), label: lb, team: dev ? t.type : 'team', role: 'team', start: t.start, end: t.end, fin: t.end ? 'done' : null, status: t.end ? 'done' : live ? 'running' : 'done',
      title: dev ? cut(t.labels.join(' · '), 120) : lb, summary: dev ? t.labels.join(' · ') : '', toolCount: dev ? t.count : 0, toolFails: dev ? t.errors : 0,
      runs: dev ? [{ agent_id: t.agent, agent_type: t.type, team: t.type, start: t.start, end: t.end, tools: t.count, toolFails: t.errors }] : [],
      log: [{ ts: t.start, kind: 'start', team: 'team' }, ...(t.end ? [{ ts: t.end, kind: 'done', team: 'team' }] : [])] }), head);
  }
  const recap = f.wrap?.recap || '';
  const reply = plainMd(f.reply);
  const result = recap ? `${plainMd(recap)}${reply && reply !== recap ? `\n\n— 답 전체 —\n${reply}` : ''}` : reply; // 요약 먼저 · 펼치면 답 전체(대표 n0036)
  const prog = progress ? ` · ${progress.done}/${progress.all}` : '';
  const endLabel = { done: '✅ 결과', stopped: '■ 멈춤', waiting: '⏸ 내 차례', running: '⏳ 하는 중' }[status] + (live ? prog : '');
  const endTitle = status === 'done' || (status === 'waiting' && f.done) ? cut(plainMd(recap) || reply || '끝', 160) : status === 'stopped' ? (reply ? cut(reply, 160) : '답 없이 끊겼어요 — 이어서 할지 세션에 말해 주세요') : status === 'waiting' ? cut(f.waiting || '답을 기다려요', 120) : progress?.now ? cut(`지금: ${progress.now}`, 120) : '';
  add(mk({ id: sid(), label: endLabel, team: 'ceo', role: 'ceo', start: f.done || f.start, end: f.done, fin: f.done ? (status === 'stopped' ? 'stopped' : 'done') : null,
    status: status === 'stopped' ? 'stopped' : status, title: endTitle, summary: result || f.waiting || '',
    log: f.done ? [{ ts: f.done, kind: status === 'stopped' ? 'stopped' : 'done', team: 'ceo', summary: cut(recap || f.reply, 200) }] : [] }), prev);
  // 남은 질문이 있으면 ended 를 비움 → 화면이 '끝난 흐름'이 아니라 위에 둠
  return { id, flow: cut(f.text, 60) || '(지시 전 일)', status, first: f.start, last: f.done || steps.reduce((a, x) => (x.end && x.end > a ? x.end : a), f.start),
    ended: status === 'waiting' ? null : f.done, ask: f.text, teams: [...new Set(steps.map((x) => x.team))], steps, edges, log: log.sort((a, b) => (a.ts < b.ts ? -1 : 1)), tokens: 0, uid: 'F' + id, sid: s.sid, docs: f.docs, progress };
}

/** api/state — 지휘판 화면이 한 번에 읽는 자료. */
export function stateOf(sessions, { project = '', name = '', mod = {}, ov = {}, inbox = [], dev = false, now = new Date().toISOString() } = {}) {
  const flows = [];
  // 밀린 말(대표 n0031 ⑤): 세션이 없어 아직 Claude 에게 안 간 말 → 맨 위 '📮 밀린 말' 흐름 하나(기다림)로 보임
  const done = new Set(Array.isArray(mod.delivered) ? mod.delivered : []);
  const queued = inbox.filter((x) => x && x.queued && x.kind === 'say' && !done.has(x.id));
  if (queued.length) {
    const qf = { text: `📮 밀린 말 ${queued.length}개 — 이 폴더에서 Claude 세션을 열면 전해져요`, start: queued[0].ts, nodes: [], team: [], tasks: [], files: [], docs: [], reply: '', done: null, waiting: '받을 세션을 기다리는 중' };
    const fl = flowOf({ sid: 'queue000' }, qf, 0, now); fl.sid = ''; fl.queued = queued.map((x) => ({ id: x.id, at: x.ts, text: x.text }));
    flows.push({ ...fl, _f: { ...qf, reply: '' } });
  }
  // '＋ 세션'(대표 q33): 부탁한 뒤 처음 나타난 새 세션 = 그 이름 · 아직 안 나타났으면 부탁한 세션의 흐름에 '여는 중'
  const named = new Map(), waitingNew = [];
  for (const r of (Array.isArray(ov.newSessions) ? ov.newSessions : [])) {
    const s = sessions.filter((x) => x.sid !== r.via && x.start >= r.at && !named.has(x.sid)).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
    if (s) named.set(s.sid, r.name); else if (Date.parse(now) - Date.parse(r.at) < 30 * 60e3) waitingNew.push(r);
  }
  const topics = mod.topics || {}; // 자동 분류(대표 q08 B): 작은 모델이 붙인 주제를 흐름 이름 앞에
  const ovTopics = ov.topics || {}, ovMoves = ov.moves || {}; // 화면에서 다시 분류·옮기기(대표 q29 A) — 도우미가 overrides.json 에 적음
  // 남은 질문(대표 n0032·n0036): 옆 칸 물음(mod.open) · 마무리 질문(wrap_up ask — 그 세션 마지막 지시가 끝났고 아직 다음 말이 없을 때) · 앱 창 묻기(AskUserQuestion)
  const o = mod.open && typeof mod.open === 'object' && mod.open.id ? mod.open : null;
  const live = sessions.flatMap((s) => s.flows.map((f) => ({ s, f }))).filter((x) => !x.f.done && (!o || x.f.start <= o.ts)).sort((a, b) => (a.f.start < b.f.start ? 1 : -1))[0];
  // 화면에서 이미 답을 보낸 물음은(세션이 받기 전이라도) 다시 열지 않음 — 두 번 보내지 않게 · 그동안은 '전달 대기' 말로 보임
  const sentFor = (title, ts) => inbox.some((x) => x && x.kind === 'say' && x.ts >= ts && typeof x.text === 'string' && x.text.startsWith(`[지휘판에서 물음에 답함] ${title}\n`));
  const openKinds = (s, f, i) => [...(o && live && live.f === f ? ['mod'] : []), ...(i === s.flows.length - 1 && f.done && !f.cut && f.wrap?.ask && !sentFor(f.wrap.ask, f.wrap.ts) ? ['wrap'] : []),
    ...(f.auq && !f.auq.answered && !f.done && !f.auq.qs.every((q) => sentFor(q.q, f.auq.ts)) ? ['auq'] : [])];
  for (const s of sessions) s.flows.forEach((f, i) => { const oq = openKinds(s, f, i); const fl = flowOf(s, f, i, now, { dev, openQ: oq.length > 0 }); fl._open = oq; const t = ovTopics[fl.id] || topics[String(f.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)]; if (t) fl.flow = `[${t}] ${fl.flow}`; if (named.has(s.sid)) { fl.flow = `🪟 ${named.get(s.sid)} · ${fl.flow}`; fl.session = named.get(s.sid); } flows.push({ ...fl, _f: f }); });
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
  const openQ = (fl, q) => questions.push({ recommended: null, team: 'lead', taskId: null, status: 'open', closedAt: null, step: null, flow: fl ? fl.id : null, node: fl ? { flow: fl.id, step: fl.steps[fl.steps.length - 1].id, by: 'explicit' } : null, ...q });
  // 지금 옆 칸에서 기다리는 물음: 화면에서 답하면 그 칸에 바로 · 맞음/다름만 있는 물음은 '모두 맞음'·'다른 것 있음'으로 고를 수 있게(대표 n0032)
  if (o) {
    const fl = flows.find((x) => x._open?.includes('mod')) || flows.find((x) => !x.ended) || flows.find((x) => inFlow(x, o.ts));
    const opts = (o.options || []).length ? o.options : (o.checks || []).length ? ['모두 맞음', '다른 것 있음 — 메모에 번호와 다름을 적어 주세요(예: 2 다름)'] : [];
    openQ(fl, { id: 'q' + String(asks.length + 1).padStart(2, '0'), ask: String(o.id), title: o.title, detail: (o.checks || []).map((c, j) => `${j + 1}. ${c}`).join('\n'), options: opts, createdAt: o.ts });
  }
  let qn = asks.length + (o ? 1 : 0); const qid = () => 'q' + String(++qn).padStart(2, '0'); // 짧은 번호(화면에 보임)
  for (const fl of flows) {
    if (fl._open?.includes('wrap')) openQ(fl, { id: qid(), kind: 'wrap', title: fl._f.wrap.ask, detail: fl._f.wrap.recap || '', options: fl._f.wrap.acts?.length ? fl._f.wrap.acts : ['네', '아니요'], createdAt: fl._f.wrap.ts });
    if (fl._open?.includes('auq')) fl._f.auq.qs.forEach((q, k) => openQ(fl, { id: qid(), kind: 'auq', title: q.q, detail: '앱 창에서도 같은 질문을 기다려요', options: q.o, createdAt: fl._f.auq.ts }));
  }
  // 문서 고유번호(대표 n0048): 처음 나온 차례대로 D001… — 결과 글의 폴더 문서 링크가 이 번호로 열림
  const allDocs = flows.flatMap((fl) => fl.steps.flatMap((st) => st.docs || [])).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const byPath = new Map();
  for (const d of allDocs) { const key = d.refs[0]; if (!byPath.has(key)) byPath.set(key, 'D' + String(byPath.size + 1).padStart(3, '0')); d.uid = byPath.get(key); }
  const docUid = (href) => {
    const h = decodeURIComponent(String(href).replace(/^file:\/\//, '').replace(/[?#].*$/, ''));
    for (const [p, u] of byPath) if (p === h || p.endsWith('/' + h.replace(/^\.?\//, '')) || h.endsWith('/' + p)) return u;
    const nm = h.split('/').pop(); const same = [...byPath].filter(([p]) => p.split('/').pop() === nm); return same.length ? same[same.length - 1][1] : null;
  };
  const panelMd = (t) => plainMd(t, { tables: true, docUid });
  const notes = [], noteAnswers = {};
  for (const fl of flows.filter((x) => x.queued)) fl.queued.forEach((q, j) => notes.push({ id: 'nq' + String(j + 1).padStart(3, '0'), at: q.at, flow: fl.id, step: 's1', order: true, auto: false, text: `${q.text}\n\n(아직 Claude 에게 안 감 — 세션을 기다리는 중)`, read: true, readAt: q.at }));
  flows.forEach((fl, i) => { // 지시 = 대표 말(대화) · Claude 마지막 답 = 그 말의 답 — 화면은 흐름 번호(id)로 찾음(대표 n0018)
    if (fl.queued) return;
    const nid = 'n' + String(flows.length - i).padStart(4, '0');
    const moved = ovMoves[fl.id] && fl.steps.find((x) => x.label === ovMoves[fl.id] || x.id === ovMoves[fl.id]); // 화면에서 옮긴 칸
    const step = moved ? moved.id : fl._f.reply ? fl.steps[fl.steps.length - 1].id : 's1'; // 답이 있으면 '끝 · Claude 답' 칸에, 아직이면 지시 칸에
    const ans = fl._f.wrap?.recap ? `${panelMd(fl._f.wrap.recap)}\n\n${panelMd(fl._f.reply)}`.trim() : panelMd(fl._f.reply), at = fl._f.done || fl.last; // 요약 먼저 · 그 아래 답 전체(서식 기호는 읽기 좋게)
    notes.push({ id: nid, at: fl.first, flow: fl.id, step, order: true, auto: false, text: fl.ask, read: true, readAt: fl.first, ...(fl._f.reply ? { answer: { text: ans, at } } : {}) });
    if (fl._f.reply) noteAnswers[nid] = { text: ans, at, flow: fl.id, step };
  });
  // 지휘판에서 보낸 말의 전달 상태(대표 n0038): 그 세션에 같은 지시가 기록되면 '전달됨', 아직이면 그 세션 마지막 흐름에 '전달 대기'
  const key = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  inbox.filter((x) => x && x.kind === 'say' && x.sid && !x.queued && typeof x.text === 'string' && !x.text.startsWith(NEW_HEAD)).slice(-30).forEach((p, j) => { // ＋ 세션 부탁은 '여는 중' 말로 따로
    const mine = flows.filter((x) => x.sid === p.sid && !x.queued);
    const got = mine.find((x) => x.first >= p.ts && key(x._f.text) === key(p.text));
    if (got) { const d = got.steps[0]; d.title = `📨 ${d.title}`; d.summary = `${d.summary}\n\n(지휘판에서 보냄 · 전달됨)`; got.delivered = '전달됨'; return; }
    if (Date.parse(now) - Date.parse(p.ts) > 6 * 3600e3) return; // 오래된 것은 그만 보임
    const fl = mine.sort((a, b) => (a.first < b.first ? 1 : -1))[0];
    notes.push({ id: 'np' + String(j + 1).padStart(3, '0'), at: p.ts, flow: fl ? fl.id : null, step: fl ? fl.steps[fl.steps.length - 1].id : 's1', order: true, auto: false, read: true, readAt: p.ts,
      text: `${p.text}\n\n(⏳ 전달 대기 — Claude 가 하던 일을 마치면 받아요)` });
  });
  waitingNew.forEach((r, j) => { const fl = flows.filter((x) => x.sid === r.via).sort((a, b) => (a.first < b.first ? 1 : -1))[0];
    notes.push({ id: 'ns' + String(j + 1).padStart(3, '0'), at: r.at, flow: fl ? fl.id : null, step: fl ? fl.steps[fl.steps.length - 1].id : 's1', order: true, auto: false, read: true, readAt: r.at,
      text: `🪟 새 세션 '${r.name}' — 앱에 뜬 '새 세션' 카드를 눌러야 열려요(이 세션 Claude 가 카드를 띄워요). 열리면 지휘판에 그 이름으로 보여요\n첫 지시: ${r.text}` }); });
  const steps = flows.flatMap((x) => x.steps);
  const count = (st) => steps.filter((x) => x.status === st).length;
  // 맨 위 '내 차례'(대표 n0036): 답을 기다리는 질문·허락 — 그 흐름 끝 칸으로 가서 바로 답함
  const waiting = flows.filter((x) => x.status === 'waiting' && !x.queued).map((x) => { const q = questions.find((y) => y.status === 'open' && y.flow === x.id); return { flow: x.id, title: x.flow, step: x.steps[x.steps.length - 1].id, label: q ? `❓ ${q.title}` : x.steps[x.steps.length - 1].title || '답을 기다려요', since: q?.createdAt || x.last }; });
  const out = flows.map(({ _f, _open, ...x }) => x);
  return {
    now, project: { id: project, name: name || project, pno: '세션' },
    tasks: { updated: {}, board: {}, byStatus: {}, items: [] }, teamCounts: {}, teams: { lead: 'Claude', ceo: '나', system: '알림' },
    ceo: { waiting }, questions, answers, triagePending: 0, perms: permsOf(sessions, { now, dev }).pending.length, notes, noteAnswers, seq: steps.length, noEndMs: 0,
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
/** 허락 카드의 도구 이름 → 쉬운 말(대표 n0034 — 기본 화면에 Bash·mcp__ 같은 이름 없음). */
export const permName = (t = '') => /^(Bash|PowerShell|BashOutput|KillShell)$/.test(t) ? '명령 실행' : /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(t) ? '파일 고치기'
  : /^(Read|Glob|Grep|LS)$/.test(t) ? '파일 읽기' : /^(WebSearch|WebFetch)$/.test(t) ? '인터넷 보기' : /^(Agent|Task)$/.test(t) ? '팀에게 맡기기' : /^mcp__/.test(t) ? '연결된 앱 쓰기' : '작업';

export function permsOf(sessions, { project = '', cwd = '', dev = false, now = new Date().toISOString(), ttlMs = 600000 } = {}) {
  const pending = [];
  for (const s of sessions) s.flows.forEach((f, i) => {
    if (!f.perm || f.done || !f.waiting) return;
    const at = f.permAt || f.start;
    pending.push({ id: `${s.sid.slice(0, 8)}-${i}-perm`, session: s.sid, tool_name: dev ? f.permTool || '' : permName(f.permTool), tool_input: { 요약: dev ? String(f.waiting).replace(/^허락 기다림 — /, '') : f.permDesc || permName(f.permTool) }, cwd, at, expiresAt: new Date(Date.parse(at) + ttlMs).toISOString() });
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
