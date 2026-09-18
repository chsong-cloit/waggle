import { Module } from '@nestjs/common'
import { McpClient } from './mcp.client.js'
import { McpServerService } from './mcp-server.service.js'
import { McpController } from './mcp.controller.js'

/**
 * 바깥 도구(MCP) 모듈.
 *
 * 클라이언트는 전에 `code-session` 안에 있었다. 등록이 화면으로 나오면서 **부르는 쪽이
 * 둘**이 됐다(세션의 에이전트, 등록 화면의 «붙나 보기») — 한 모듈이 다른 모듈의 속살을
 * 주입받지 않도록 여기로 옮긴다(A-1).
 */
@Module({
  controllers: [McpController],
  providers: [McpClient, McpServerService],
  exports: [McpClient, McpServerService],
})
export class McpModule {}
