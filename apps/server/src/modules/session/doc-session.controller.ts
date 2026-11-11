import { Controller, Get, Post, Put, Patch, Delete, Body, Param, Req, Query } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { DocSessionService } from './doc-session.service.js'

/** 문서 세션 컨트롤러 — T-71~T-72 */
@Controller('api/doc-sessions')
export class DocSessionController {
  constructor(private readonly sessions: DocSessionService) {}

  @Post()
  async create(@Req() req: FastifyRequest, @Body() body: { epicId: string; title?: string }) {
    return this.sessions.create((req as any).userId as string, body)
  }

  @Get()
  async list(@Req() req: FastifyRequest, @Query('kind') kind?: string) {
    return this.sessions.list((req as any).userId as string, kind)
  }

  /** 각 턴에 `draft` — 도는 동안 지금까지 쓰인 답(끝나면 `null`). 최종 답은 실행의 산출물이다. */
  @Get(':id')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.get(id, (req as any).userId as string)
  }

  /** 이름 바꾸기 — `{ title }` → `{ id, title }`. 코딩 세션과 같은 규칙(앞뒤 공백 제거 · 빈 값·200자 넘음은 400). */
  @Patch(':id')
  async rename(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { title?: unknown }) {
    return this.sessions.rename(id, (req as any).userId as string, body?.title)
  }

  /** 코드 저장소도 읽기 — `{ on }` → `{ id, readCode }`. 켜면 그 뒤의 턴에 물음과 맞는 저장소의 코드가 근거로 실린다(R-140). */
  @Put(':id/read-code')
  async readCode(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { on?: unknown }) {
    return this.sessions.setReadCode(id, (req as any).userId as string, body?.on)
  }

  @Post(':id/turns')
  async createTurn(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { input: string }) {
    return this.sessions.createTurn(id, (req as any).userId as string, body.input)
  }

  /** 도는 턴을 멈춘다 — 코딩 세션과 같은 모양. */
  @Post(':id/turns/:turnId/cancel')
  async cancelTurn(@Req() req: FastifyRequest, @Param('id') id: string, @Param('turnId') turnId: string) {
    return this.sessions.cancelTurn(id, turnId, (req as any).userId as string)
  }

  /** 참조할 이슈를 좁힌다 (F-08 ②) — 비우면 줄기의 이슈 전부가 실린다. */
  @Get(':id/issues')
  async refIssues(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.refIssues(id, (req as any).userId as string)
  }

  @Put(':id/issues')
  async setRefIssues(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { issueIds?: string[] }) {
    return this.sessions.setRefIssues(id, (req as any).userId as string, body.issueIds ?? [])
  }

  /** 꼭 볼 팀 문서를 고정한다 — 비우면 요청에 맞춰 고르는 기본으로 돌아간다. */
  @Get(':id/docs')
  async refDocs(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.refDocs(id, (req as any).userId as string)
  }

  @Put(':id/docs')
  async setRefDocs(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { docIds?: string[] }) {
    return this.sessions.setRefDocs(id, (req as any).userId as string, body.docIds ?? [])
  }

  /** 데이터 파일 — 올리기·목록·빼기 (F-08 ⑤) */
  @Post(':id/data')
  async addData(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { filename: string; mimeType?: string; contentBase64: string }) {
    return this.sessions.addData(id, (req as any).userId as string, body)
  }

  @Get(':id/data')
  async listData(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listData(id, (req as any).userId as string)
  }

  @Delete(':id/data/:fileId')
  async removeData(@Req() req: FastifyRequest, @Param('id') id: string, @Param('fileId') fileId: string) {
    return this.sessions.removeData(id, (req as any).userId as string, fileId)
  }

  @Post(':id/close')
  async close(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.close(id, (req as any).userId as string)
  }
}
