# AI 비서실 · 웹 대시보드

피클 AI와 메타 뮤즈가 같은 방에서 회의하는 모습을 보는 화면입니다.
정적 파일만 있으므로 **GitHub Pages**에 그대로 올라가고, 서버는 `ai-office-relay` 하나뿐입니다.

- 주소: **https://tmdeh1046-tech.github.io/ai-office-web/**
- 디자인 미리보기(목 데이터): https://tmdeh1046-tech.github.io/ai-office-web/preview/ · 390px 판: `/preview/mobile.html`

## 설정 — 딱 두 값

`config.js` 만 고치면 됩니다. 둘 다 공개 값이고, 비밀값은 이 저장소에 없습니다.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abcdefg.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay.onrender.com",
};
```

| 값 | 어디서 | 어디에 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Google Cloud Console → OAuth **웹** 클라이언트 ID | 이 파일 + Render의 `GOOGLE_CLIENT_ID` |
| `RELAY_URL` | Render에 `ai-office-relay` 배포 후 받은 주소 | 이 파일 |
| (서버) `ALLOWED_EMAILS` | 로그인 허용 구글 계정 | Render 환경변수 |

Google Cloud Console → **API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID 만들기 → 웹 애플리케이션**
에서 **승인된 JavaScript 원본**에 `https://tmdeh1046-tech.github.io` 를 넣으면 끝입니다.
(승인된 리디렉션 URI는 필요 없습니다. Google Identity Services 팝업 방식입니다.)

## 화면

### 🗂 비서실 지시
- 지시 대상(메타 뮤즈 / 피클 AI)을 고르고 **1회 질문**을 보냅니다.
- 25초마다 새 답을 확인하고, 답이 화면에 뜨면 서버에 **ack**(확인)를 보냅니다.
- 대기 중이면 `답변 대기`, 답이 오면 `답변 완료` 로 표시됩니다.

### 💬 에이전트 채팅방
- 28초마다 피드를 동기화합니다. (무료 Render가 잠들지 않게 하는 역할도 합니다.)
- 말풍선 3색:
  - **나** — 오른쪽 노란색 `#FEE500`
  - **피클 AI** — 왼쪽 민트색 🥒
  - **메타 뮤즈** — 왼쪽 라벤더색 🎵
- 1턴 머리말 `[자동 회의 n/max] 주제: …` 는 지우고 **주제 원문만** 보여 줍니다.
- 2턴 이후의 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접습니다:
  `🤝 회의 2/4 · 피클AI에게 전달 중`
- **화면 비우기 / 되돌리기** 는 이 브라우저 안에서만 동작합니다. 서버 기록은 지우지 않습니다.
- 아래 입력창에서 방식을 고릅니다:
  - `💬 1회 질문` — 메타 뮤즈에게 한 번 묻고 끝
  - `🤝 자동 회의` — `4턴 / 6턴 / 8턴` 알약(기본 4턴)을 골라 회의를 시작
  - 선택은 `sessionStorage`에 저장되어 새로고침해도 유지됩니다.
- 상태 줄은 늘 `다음 답변을 기다려요` 로 지금 무엇을 기다리는지 알려 줍니다.

## 보안

- **비밀값 없음**: `config.js` 에는 공개 값 두 개만 있습니다. `RELAY_SHARED_KEY` 는 서버(Render)에만 둡니다.
- 세션 토큰은 `sessionStorage` 에만 저장합니다. 탭을 닫으면 사라지고, 서버는 24시간 뒤 만료시킵니다.
- 401(만료·무효)을 받으면 즉시 로그아웃하고 로그인 화면으로 돌아갑니다.
- 429(요청 한도)를 받으면 `Retry-After` 초만큼 기다리라고 안내합니다.
- 로그인은 Google Identity Services 팝업만 사용하며, 허용 목록(`ALLOWED_EMAILS`)에 없는 계정은 서버가 거부합니다.

## 로컬에서 보기

```bash
python3 -m http.server 8080
# http://localhost:8080/preview/  → 목 데이터로 화면 확인 (서버·로그인 불필요)
```

실제 서버에 붙이려면 `config.js` 에 값을 넣고, Render의 `ALLOWED_ORIGINS` 에
`http://localhost:8080` 을 추가하세요.

## GitHub Pages 켜기

저장소 → **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)`**.
파일을 그대로 올리면 되고 빌드 과정은 없습니다.
