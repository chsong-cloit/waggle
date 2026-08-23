/**
 * v2 초기 시드 — 서버 구축 시점에 1회 실행.
 *
 * A-18: 팀·계정·역할은 서버 구축 시점에 고정된다. 앱에 만드는 화면이 없다.
 *
 * 시드 내용:
 *  - 팀 1개 (singleton)
 *  - 계정 3개 (관리자·팀장·팀원)
 *  - 프로젝트 1개 (WGL)
 *  - 기본 상태 3개 (할 일·진행 중·완료)
 *  - 기본 이슈 타입 4개 (story·task·bug·subtask)
 *  - 기본 제외 경로 (.git, node_modules, .env)
 *
 * 실행: npx prisma db seed (또는 직접 npx tsx prisma/seed.ts)
 */
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../node_modules/.prisma/client/index.js'
import { ulid } from 'ulid'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL ?? 'postgresql://waggle:waggle_dev_only@localhost:5432/waggle?schema=public',
  }),
})

async function main(): Promise<void> {
  const now = new Date()
  const teamId = ulid()
  const projectId = ulid()

  // ── 팀 (1개, singleton)
  await prisma.team.create({
    data: { id: teamId, name: 'Waggle 팀', singleton: true },
  })
  console.log('✓ 팀 생성')

  // ── 계정 3개
  const passwordHash = await bcrypt.hash('waggle-dev', 12)
  const adminId = ulid()
  const leadId = ulid()
  const memberId = ulid()

  await prisma.user.createMany({
    data: [
      { id: adminId, loginId: 'admin', passwordHash, name: '관리자', role: 'admin', active: true },
      { id: leadId, loginId: 'lead', passwordHash, name: '팀장', role: 'lead', active: true },
      { id: memberId, loginId: 'member', passwordHash, name: '팀원', role: 'member', active: true },
    ],
  })
  console.log('✓ 계정 3개 생성 (admin / lead / member, 비밀번호: waggle-dev)')

  // ── 프로젝트 1개
  await prisma.project.create({
    data: { id: projectId, key: 'WGL', name: 'Waggle 프로젝트' },
  })
  console.log('✓ 프로젝트 생성 (WGL)')

  // ── 기본 상태 3개
  const todoId = ulid()
  const doingId = ulid()
  const doneId = ulid()
  await prisma.status.createMany({
    data: [
      { id: todoId, projectId, name: '할 일', category: 'todo', order: 0 },
      { id: doingId, projectId, name: '진행 중', category: 'doing', order: 1 },
      { id: doneId, projectId, name: '완료', category: 'done', order: 2 },
    ],
  })
  console.log('✓ 기본 상태 3개 생성 (할 일·진행 중·완료)')

  // ── 기본 이슈 타입 4개
  await prisma.issueTypeDef.createMany({
    data: [
      { id: ulid(), projectId, key: 'story', name: '스토리', level: 'standard', builtin: true },
      { id: ulid(), projectId, key: 'task', name: '태스크', level: 'standard', builtin: true },
      { id: ulid(), projectId, key: 'bug', name: '버그', level: 'standard', builtin: true },
      { id: ulid(), projectId, key: 'subtask', name: '하위태스크', level: 'subtask', builtin: true },
    ],
  })
  console.log('✓ 기본 이슈 타입 4개 생성 (story·task·bug·subtask)')

  // ── 이슈 카운터
  await prisma.issueCounter.create({
    data: { projectId, next: 1 },
  })
  console.log('✓ 이슈 카운터 생성')

  // ── 보드 설정
  await prisma.boardConfig.create({
    data: { id: ulid(), projectId, swimlaneBy: 'epic' },
  })
  console.log('✓ 보드 설정 생성')

  // ── 권한 스킴 (기본: 전원 모든 행위 가능)
  await prisma.permissionScheme.create({
    data: {
      id: ulid(),
      projectId,
      grants: {
        issue_create: ['admin', 'lead', 'member'],
        issue_edit: ['admin', 'lead', 'member'],
        issue_delete: ['admin', 'lead', 'member'],
        issue_transition: ['admin', 'lead', 'member'],
        sprint_manage: ['admin', 'lead'],
        workflow_edit: ['admin', 'lead'],
        board_config: ['admin', 'lead'],
      },
    },
  })
  console.log('✓ 권한 스킴 생성')

  // ── 알림 스킴 (기본: 멘션·할당 → 담당자, 상태 변경 → 워치)
  await prisma.notificationScheme.create({
    data: {
      id: ulid(),
      projectId,
      routes: {
        mentioned: ['assignee'],
        assigned: ['assignee'],
        transitioned: ['watchers'],
        comment_added: ['watchers', 'assignee'],
      },
    },
  })
  console.log('✓ 알림 스킴 생성')

  // ── 기본 제외 경로 (전역, builtin)
  const exclusions = ['.git', 'node_modules', '.env', '.env.*', 'dist', 'build', '.turbo', '.cache']
  await prisma.grantExclusion.createMany({
    data: exclusions.map((pattern) => ({
      id: ulid(),
      sessionId: null,
      pattern,
      builtin: true,
    })),
  })
  console.log(`✓ 기본 제외 경로 ${exclusions.length}개 생성`)

  console.log('\n시드 완료 — 로그인: admin / lead / member, 비밀번호: waggle-dev')
}

main()
  .catch((e) => {
    console.error('시드 실패:', e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
