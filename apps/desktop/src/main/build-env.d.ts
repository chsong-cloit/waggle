/**
 * 빌드 시점에 박히는 값들 — `electron.vite.config.ts` 의 `define` 이 채운다.
 * 런타임 환경변수가 «아니다»: 패키징된 앱에는 그걸 넣어 줄 셸이 없다(A-18).
 */

/** 앱이 바라볼 서버(`https://waggle.사내주소`). 개발 빌드에서는 빈 문자열. */
declare const __WAGGLE_SERVER_URL__: string
