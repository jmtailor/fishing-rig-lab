# Fishing Rig Lab — 목업 앱

원투채비 시뮬레이션 기획안 v2의 화면 4개(장소 선택 → 채비 조립 → 시뮬레이션 → 비교·현장 기록)를 안드로이드에서 직접 눌러보기 위한 **목업 APK**입니다.

- 화면: `app/src/main/assets/www/index.html` (웹 파일 하나, 그대로 모바일 웹 베타로도 사용 가능)
- 앱: WebView로 위 파일을 띄우는 껍데기 (`MainActivity.java`)
- 데이터: 물때·조류·바람·파고 값은 API 연동 전이라 `[유속]` 같은 빈칸, 안정도 등급은 **예시 데이터**

## APK 받기

`main`에 푸시하면 GitHub Actions가 디버그 APK를 빌드합니다.

1. 저장소의 **Releases**에서 최신 `Mockup build N`을 열고 `FishingRigLab-mockup-N.apk`를 휴대폰으로 받습니다.
2. 설치할 때 "출처를 알 수 없는 앱" 허용이 필요할 수 있습니다.
3. Actions 탭의 실행 결과(Artifacts)에서도 받을 수 있습니다(zip).

디버그 서명 APK라 테스트용이며, Play 스토어 등록에는 별도 릴리스 서명이 필요합니다.

## 해양 데이터 게이트웨이

- 주소: `https://marine-gateway.jmtailor.workers.dev` (Cloudflare Worker, 코드는 `gateway/`)
- 요청 헤더 `X-App-Id`가 `gateway/wrangler.toml`의 `ALLOWED_APPS`에 있어야 함 (상태 확인 `/v1`은 제외)
- `GET /v1/spot?lat=&lon=` : 가장 가까운 조류·조석 예보지점, TideBED 조위, 기상청 단기예보, Open-Meteo 모델값을 한 번에 반환
- 그 밖에 `/v1/stations`, `/v1/current`, `/v1/tide`, `/v1/tidebed`, `/v1/weather`
- 공공데이터포털 인증키는 GitHub 시크릿 `DATA_GO_KR_KEY` → Worker secret으로만 전달, 앱에는 넣지 않음
- 예보지점 목록은 `Build station list` 워크플로가 매년 1월 갱신
