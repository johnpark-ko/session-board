#!/usr/bin/env node
// 지휘판 화면 복사본 맞추기(대표 q29 A): 지휘판(command-board)을 만든 결과(dist)를 session-board/command/ 에 통째로 바꿔 넣고
// NOTICE.md 의 '판 … 에서 가져옴(날짜)' 을 새로 적음. 화면 파일은 고치지 않고 그대로 — 고칠 것은 도우미(sb.mjs)가 보낼 때 덧붙임.
// 쓰는 법: node tools/sync-command.mjs <command-board 폴더>   (먼저 그 폴더에서 npm run build)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** from/dist → to(NOTICE.md 는 남기고 나머지를 바꿈) · 판 번호·날짜를 NOTICE.md 에. 바꾼 파일 수를 돌려줌. */
export function syncCommand(fromDir, toDir, { rev, date = new Date().toISOString().slice(0, 10) } = {}) {
  const dist = path.join(fromDir, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error(`${dist}/index.html 이 없어요 — 그 폴더에서 먼저 npm run build`);
  const notice = path.join(toDir, 'NOTICE.md');
  const keep = fs.existsSync(notice) ? fs.readFileSync(notice, 'utf8') : '# 지휘판 화면 파일\n\n이 폴더는 지휘판(command-board) 화면을 만든 결과(dist) 그대로예요 — 판 ? 에서 가져옴(?).\n';
  for (const n of fs.readdirSync(toDir, { withFileTypes: true })) if (n.name !== 'NOTICE.md') fs.rmSync(path.join(toDir, n.name), { recursive: true, force: true });
  let count = 0;
  const copy = (a, b) => { for (const n of fs.readdirSync(a, { withFileTypes: true })) { const s = path.join(a, n.name), d = path.join(b, n.name); if (n.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copy(s, d); } else if (!n.isSymbolicLink()) { fs.copyFileSync(s, d); count++; } } };
  fs.mkdirSync(toDir, { recursive: true }); copy(dist, toDir);
  fs.writeFileSync(notice, keep.replace(/판 \S+ 에서 가져옴\([^)]*\)/, `판 ${rev || '?'} 에서 가져옴(${date})`));
  return count;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const from = process.argv[2];
  if (!from) { console.log('쓰는 법: node tools/sync-command.mjs <command-board 폴더>'); process.exit(1); }
  let rev = ''; try { rev = execFileSync('git', ['-C', from, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
  const to = fileURLToPath(new URL('../session-board/command/', import.meta.url));
  const n = syncCommand(path.resolve(from), to, { rev });
  console.log(`맞춤: 파일 ${n}개 · 판 ${rev || '?'} — 시험(node --test test/)을 돌리고 화면을 한 번 열어 보세요`);
}
