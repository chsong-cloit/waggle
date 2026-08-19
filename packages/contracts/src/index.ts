/**
 * `@waggle/contracts` — DTO·도메인 이벤트·에러·정책 카탈로그의 **zod 단일 출처**.
 *
 * 서버는 이 스키마로 입력을 검증하고 클라이언트는 **같은 스키마로 파싱**한다.
 * Prisma 스키마는 여기서 파생하지 않고 수동 정합으로 맞춘다(컨벤션).
 */
export * from './common.js'
export * from './policy.js'
export * from './project.js'
export * from './doc.js'
export * from './approval.js'
export * from './audit.js'
export * from './notification.js'
export * from './events.js'

// `./desktop-bridge` 는 여기서 재수출하지 않는다 — `Window` 를 참조하므로 DOM lib 이
// 필요하고, 서버(Node, DOM 없음)가 index 를 임포트할 때 깨진다.
// 클라이언트는 `@waggle/contracts/desktop` 서브패스로 가져간다.
export * from './work-item.js'
export * from './involvement.js'
export * from './lifecycle.js'
export * from './bundle.js'
export * from './calendar.js'
export * from './run.js'
export * from './skill.js'
export * from './workspace.js'
export * from './coding.js'
