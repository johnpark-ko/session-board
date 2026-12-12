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
- 입력칸 위 **[지휘판 보기]** 단추 → 이 컴퓨터의 기본 브라우저(크롬 등)로 바로 열려요(Claude 를 거치지 않음). 안 열리면 앱 안 브라우저로.
  입력칸에 `/session-board:open` (또는 "세션 지휘판 열어 줘") 해도 앱 안 브라우저에 떠요.
- 화면(0.6.0~)은 **지휘판 화면 그대로** — 타임라인 · 노드 그림 · 타임노드 · 오른쪽 대화/문서/진행 · 아래 지시 칸. 몇 초마다 저절로 바뀌어요.
  - 세션의 지시 하나 = 흐름 하나. 지시 → 일 노드(살펴보기 · 고치기 · 명령 실행 …, 실패는 빨강) → 팀(보조 에이전트) 곁가지 → 끝(Claude 답).
  - 허락·답을 기다리면 그 흐름 끝 노드가 **⏸ 내 차례** 로 빛나요.
  - **아래 지시 칸**에 쓰면 그 흐름의 세션 Claude 에게 가요(이 컴퓨터의 그 화면에서 보낸 것만 받음).
  - 그 지시가 쓴 문서(.md · .html)와 시안(`design/` 폴더 안 .html)이 그 일 노드의 문서·시안 탭에 걸려요(이 폴더 안 · 기록된 것만 열림).
  - **자동 분류**: 지시마다 작은 모델(haiku)이 짧은 주제를 붙여 흐름 이름 앞에 `[주제]` 로 보여요(쓴 만큼 사용량에 들어가요 · 짧은 한 번).
  - 지시 칸의 📎 첨부(그림 · PDF, 8MB 까지)는 그 프로젝트 `.claude/session-board/uploads/` 에 저장되고, Claude 에게는 파일 위치로 전해져요.
  - 문서·시안은 샌드박스로 열려서, 그 안의 프로그램이 이 화면인 척 Claude 에게 말을 보낼 수 없어요. 보내기는 이 화면에서만 받아요.
  - 앱 안 브라우저처럼 좁은 창(761~1100px)에서는 양쪽 칸을 좁혀 가운데 흐름이 가려지지 않게 해요.
  - 여러 프로젝트 · 휴대폰 · 서버 살피기 · 앱 업데이트처럼 상황판 서버만 하는 것은 비어 있어요([앱 업데이트] 단추는 숨김).
- **옆 칸에 묻기**(0.3.0~): Claude 가 확인 체크리스트(맞음/다름)나 고르기(A/B)를 데스크톱 앱 옆 칸에 띄우고, 단추로 답하면 그 답이 Claude 에게 바로 가요(도구 `ask`). 답은 지휘판 화면의 물음에도 남아요.
- 명령 속 비밀처럼 보이는 글(열쇠·토큰·비밀번호=…)은 ●●● 로 가려 적어요.
- 지휘판 화면 파일은 `session-board/command/`(지휘판 화면을 만든 결과 그대로 — `NOTICE.md`).
- 기록은 그 프로젝트 폴더 `.claude/session-board/` 안에만 남아요(밖으로 안 보냄). 지우면 처음부터.
- 화면을 주는 작은 보기 도우미(127.0.0.1 · 이 컴퓨터 안에서만)는 열 때 저절로 켜지고, 아무도 안 보면 30분 뒤 저절로 꺼져요.
