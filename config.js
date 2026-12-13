/*
 * AI 비서실 대시보드 설정
 * ------------------------------------------------------------------
 * 아래 두 값만 채우면 됩니다. 둘 다 공개 값이고 비밀값이 아닙니다.
 *
 * 1) GOOGLE_CLIENT_ID
 *    Google Cloud Console > API 및 서비스 > 사용자 인증 정보
 *    > OAuth 클라이언트 ID 만들기 > 애플리케이션 유형: 웹 애플리케이션
 *    > 승인된 JavaScript 원본: https://tmdeh1046-tech.github.io
 *    형식: 1234567890-abcdefg.apps.googleusercontent.com
 *    (Render의 GOOGLE_CLIENT_ID 환경변수와 같은 값을 넣습니다.)
 *
 * 2) RELAY_URL
 *    Render에 ai-office-relay를 배포한 뒤 받은 주소.
 *    끝에 / 를 붙이지 마세요.  예) https://ai-office-relay.onrender.com
 *
 * RELAY_SHARED_KEY 같은 비밀값은 절대 이 파일에 넣지 마세요.
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "50876695689-qs95ol6au4klrenhdmrud2app4asdlnm.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay-oaib.onrender.com",
};
