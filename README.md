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
- 화면(0.3.0~): **세 칸** — 왼쪽 지시 목록(하는 중 위 · 찾기 · 끝난 것 접기 · 안 본 결과에 빨간 점) · 가운데 흐름 그림/시간표 · 오른쪽 자세히(칸을 누르면 한 번 한 번의 명령·걸린 시간·실패 글, 할 일, 바뀐 파일). 팀(보조 에이전트)에 맡긴 일은 곁가지로. 허락·답을 기다리거나 실패하면 맨 위 **알림 띠**(0.4.0~).
- **옆 칸에 묻기**(0.3.0~): Claude 가 확인 체크리스트(맞음/다름)나 고르기(A/B)를 데스크톱 앱 옆 칸에 띄우고, 단추로 답하면 그 답이 Claude 에게 바로 가요(도구 `ask`). 옆 칸을 못 띄우는 곳에서는 채팅으로 물어요.
- **0.4.0 에 더한 것**
  - 자동 분류: 지시마다 작은 모델(haiku)이 짧은 주제를 붙여 왼쪽 목록을 주제별로 묶어요(쓴 만큼 사용량에 들어가요 · 짧은 한 번).
  - 타임라인: 가운데 '타임라인' 단추 — 지시마다 한 줄, 그 아래 일 칸들, 칸마다 🎨 시안 · 📄 문서 · ✅ 확인 단추.
  - 대화: 오른쪽 '대화' 탭 — 지시와 Claude 의 마지막 답, 옆 칸 물음과 답.
  - 지휘판 안에서 말하기(0.5.0~): '대화' 탭 아래 입력칸에 쓰고 [보내기](Ctrl·⌘+Enter) → 고른 지시의 그 세션 Claude 에게 가요. 답은 일이 끝나면 같은 탭에. 이 컴퓨터의 그 화면에서 보낸 것만 받아요.
  - 문서: 오른쪽 '문서' 탭 — 이 지시에서 쓴 문서(.md · .html)를 누르면 가운데에서 읽어요(이 폴더 안 · 기록된 것만).
  - 시안: `design/` 폴더 안 .html 은 시안으로 가운데에 띄우고, 시안에 `<meta name="board-options" content="A: … | B: …">` 가 있으면 고르기 단추 → [보내기] 하면 그 고르기가 Claude 에게 전해져요.
  - 대표 확인: 옆 칸 물음의 답(맞음/다름 · 고른 것)이 오른쪽 자세히에 남아요.
- 명령 속 비밀처럼 보이는 글(열쇠·토큰·비밀번호=…)은 ●●● 로 가려 적어요.
- 입력칸 위 **[지휘판 보기]** 단추(0.5.0~) → 이 컴퓨터의 기본 브라우저(크롬 등)로 바로 열려요(Claude 를 거치지 않음). 안 열리면 예전처럼 앱 안 브라우저로.
- 입력칸에 `/session-board:open` (또는 "세션 지휘판 열어 줘") → 앱 안 브라우저에 흐름이 떠요. 몇 초마다 저절로 새로 고침.
- 기록은 그 프로젝트 폴더 `.claude/session-board/` 안에만 남아요(밖으로 안 보냄). 지우면 처음부터.
- 화면을 주는 작은 보기 도우미(127.0.0.1 · 이 컴퓨터 안에서만)는 열 때 저절로 켜지고, 아무도 안 보면 30분 뒤 저절로 꺼져요.
