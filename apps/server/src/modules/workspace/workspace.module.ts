import { Global, Module } from '@nestjs/common'
import { WorkspaceClient } from './workspace.client.js'

/**
 * 서버 작업 공간 모듈(T-20) — 작업 공간 컨테이너에 **말을 거는 길** 하나다.
 *
 * `@Global` 인 이유: 브로커 교환대(`BrokerHub`, 역시 전역)가 이 길을 쓴다 — 코딩 세션의 작업 폴더가
 * 서버 작업 공간이면 명령을 사람의 앱이 아니라 여기로 보낸다.
 */
@Global()
@Module({
  providers: [WorkspaceClient],
  exports: [WorkspaceClient],
})
export class WorkspaceModule {}
