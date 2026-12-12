# 세션 지휘판(혼자 도는 플러그인)

이 세션 하나의 일을 흐름 그림으로 보여 줘요 — 지시 → 살펴보기·고치기·명령·팀 → 끝(실패는 빨간 칸, 허락 기다림은 주황 칸).
상황판 서버·Caddy·바깥 주소·로그인 없이, Claude 데스크톱 앱의 인앱 브라우저(Browser 칸)에서 봐요. 보기만 — 지시·답은 채팅으로.

## 필요한 것
- **Node.js 18 이상** — 없으면 세션을 시작할 때 Claude 가 설치 명령 한 줄을 보여 줘요(윈도우 `winget install OpenJS.NodeJS.LTS` · 맥 `brew install node`). 그 줄의 [Run] 을 누르고 Claude 를 다시 켜면 돼요.
- 윈도우: Claude Code 가 쓰는 **Git for Windows**(이미 Claude Code 를 쓰고 있으면 깔려 있음).

## 깔기(윈도우·맥 같음 · 로그인 필요 없음)
**터미널**(윈도우 PowerShell · 맥 터미널)에서:
```
claude plugin marketplace add johnpark-ko/session-board
claude plugin install session-board@qip-session-board
```
(터미널 `claude` 안이라면 `/plugin marketplace add johnpark-ko/session-board` → `/plugin install session-board@qip-session-board`.)
**데스크톱 앱**에서는 입력칸 옆 **+ → 플러그인** → 마켓 더하기에 `johnpark-ko/session-board` → session-board 더하기. (앱 Code 탭 입력칸에서는 `/plugin` 이 돌지 않아요.)
그다음 세션을 새로 열어요(훅·입력칸 위 한 줄은 새 세션부터).

## 새 판 받기
- **저절로 받기 켜기(한 번만 · 추천)**: 남이 만든 마켓은 저절로 받기가 처음에 꺼져 있어요. 터미널 `claude` 에서 `/plugin` → 마켓(Marketplaces) → qip-session-board → 자동 업데이트 켜기. 그 뒤로는 Claude 를 켤 때 새 판을 받아요.
- **바로 받기**: 터미널에서
  ```
  claude plugin marketplace update qip-session-board
  claude plugin update session-board@qip-session-board
  ```
  → 세션을 새로 열거나 그 세션에 `/reload-plugins`.
- 깔린 판 보기: `claude plugin list`(입력칸 위 '📊 세션 지휘판' 한 줄은 0.2.0 부터).

## 쓰기
- 입력칸에 `/session-board:open` (또는 "세션 지휘판 열어 줘") → 인앱 브라우저에 흐름이 떠요. 몇 초마다 저절로 새로 고침.
- 기록은 그 프로젝트 폴더 `.claude/session-board/` 안에만 남아요(밖으로 안 보냄). 지우면 처음부터.
- 화면을 주는 작은 보기 도우미(127.0.0.1 · 이 컴퓨터 안에서만)는 열 때 저절로 켜지고, 아무도 안 보면 30분 뒤 저절로 꺼져요.
