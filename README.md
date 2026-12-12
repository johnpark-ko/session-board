# 세션 지휘판(혼자 도는 플러그인)

이 세션 하나의 일을 흐름 그림으로 보여 줘요 — 지시 → 살펴보기·고치기·명령·팀 → 끝(실패는 빨간 칸, 허락 기다림은 주황 칸).
상황판 서버·Caddy·바깥 주소·로그인 없이, Claude 데스크톱 앱의 인앱 브라우저(Browser 칸)에서 봐요. 보기만 — 지시·답은 채팅으로.

## 필요한 것
- **Node.js 18 이상** — 없으면 세션을 시작할 때 Claude 가 설치 명령 한 줄을 보여 줘요(윈도우 `winget install OpenJS.NodeJS.LTS` · 맥 `brew install node`). 그 줄의 [Run] 을 누르고 Claude 를 다시 켜면 돼요.
- 윈도우: Claude Code 가 쓰는 **Git for Windows**(이미 Claude Code 를 쓰고 있으면 깔려 있음).

## 깔기(윈도우·맥 같음 · 비공개 저장소라 GitHub 로그인 필요)
Claude 데스크톱 앱 Code 탭(또는 터미널 `claude`)의 입력칸에:
1. `/plugin marketplace add johnpark-ko/session-board`
2. `/plugin install session-board@session-board-kit`
3. 세션을 새로 열어요(훅은 새 세션부터 동작).

## 새 판 받기
`/plugin marketplace update session-board-kit` → `/plugin` 에서 session-board 업데이트 → 새 세션.

## 쓰기
- 입력칸에 `/session-board:open` (또는 "세션 지휘판 열어 줘") → 인앱 브라우저에 흐름이 떠요. 몇 초마다 저절로 새로 고침.
- 기록은 그 프로젝트 폴더 `.claude/session-board/` 안에만 남아요(밖으로 안 보냄). 지우면 처음부터.
- 화면을 주는 작은 보기 도우미(127.0.0.1 · 이 컴퓨터 안에서만)는 열 때 저절로 켜지고, 아무도 안 보면 30분 뒤 저절로 꺼져요.
