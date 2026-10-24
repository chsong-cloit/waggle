/**
 * v2 초기 시드 — 서버 구축 시점에 1회 실행.
 *
 * A-18: 팀·계정·역할은 서버 구축 시점에 고정된다. 앱에 만드는 화면이 없다.
 *
 * 시드 내용:
 *  - 팀 1개 (singleton)
 *  - 계정 3개 (admin·lead·member 로 로그인, **이름은 사람 이름**)
 *  - 프로젝트 1개 (WGL)
 *  - 기본 상태 3개 (할 일·진행 중·완료)
 *  - 기본 이슈 타입 4개 (story·task·bug·subtask)
 *  - 기본 제외 경로 (.git, node_modules, .env)
 *
 * 실행: npx prisma db seed (prisma.config.ts 의 migrations.seed 가 이 파일을 가리킨다)
 */
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../node_modules/.prisma/client/index.js'
import { ulid } from 'ulid'
import bcrypt from 'bcryptjs'

/**
 * 연결 롤은 `prisma.config.ts` 와 **같은 순서**로 고른다 — 시드는 마이그레이션과 같은
 * 구축 시점 스텝이고, 같은 컨테이너(`migrate`)에서 돈다. 그 컨테이너에는
 * `DATABASE_URL_OWNER` 만 들어 있어서, 예전처럼 `DATABASE_URL` 만 보면
 * 아무도 넘겨주지 않은 기본값(localhost)으로 붙으려다 ECONNREFUSED 로 끝났다.
 */
const connectionString =
  process.env.DATABASE_URL_OWNER ??
  process.env.DATABASE_URL ??
  'postgresql://waggle:waggle_dev_only@localhost:5432/waggle?schema=public'

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })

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
  /**
   * 초기 비밀번호는 **주입할 수 있어야 한다.** 박아 두면 운영 서버가 공개된 기본값으로
   * 뜨고, 바꾸는 화면이 없으므로(A-18) 그 값이 그대로 남는다.
   * 라운드 수는 서버 설정과 같은 이름을 쓴다 — 시드와 런타임이 다르면 안 된다.
   */
  const seedPassword = process.env.SEED_PASSWORD ?? 'waggle-dev'
  const rounds = Number(process.env.BCRYPT_ROUNDS ?? 12)
  const passwordHash = await bcrypt.hash(seedPassword, rounds)
  const adminId = ulid()
  const leadId = ulid()
  const memberId = ulid()

  await prisma.user.createMany({
    data: [
      // 이름은 **사람 이름**이다. 예전엔 «관리자·팀장·팀원»이라 담당 고르는 칸이
      // 사람 목록이 아니라 역할 목록처럼 보였다 — 역할은 `role` 이 이미 들고 있다.
      { id: adminId, loginId: 'admin', passwordHash, name: '홍길동', role: 'admin', active: true },
      { id: leadId, loginId: 'lead', passwordHash, name: '김서연', role: 'lead', active: true },
      { id: memberId, loginId: 'member', passwordHash, name: '박도현', role: 'member', active: true },
    ],
  })
  console.log(
    process.env.SEED_PASSWORD
      ? '✓ 계정 3개 생성 (admin / lead / member, 비밀번호: SEED_PASSWORD 로 주입한 값)'
      : '✓ 계정 3개 생성 (admin / lead / member, 비밀번호: waggle-dev — 운영이면 지금 바꾸세요)',
  )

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

  /**
   * ── 기본 전이 (상태 사이를 잇는 선)
   *
   * 상태만 만들고 전이를 안 만들면 **보드에서 카드를 옮길 수 없다.** 전이 정의가
   * 없는 이동은 「정의되지 않은 전이」로 걸려 매번 사유를 요구하기 때문이다 —
   * 갓 설치한 서버에서 관리자가 상태를 못 바꾸는 이유가 정확히 이것이었다.
   *
   * 기본은 **어디서든 어디로든** 이다. 팀이 제약을 원하면 워크플로 편집기에서
   * 줄이면 된다 — 없는 것을 만들게 하는 것보다 있는 것을 줄이는 편이 쉽다.
   */
  const statuses = [
    { id: todoId, name: '할 일' },
    { id: doingId, name: '진행 중' },
    { id: doneId, name: '완료' },
  ]
  /**
   * **완료로 가는 선에는 완료 조건 검증을 건다.**
   *
   * 화면은 이미 약속하고 있다 — 보드는 「완료 이동 시 완료 조건 자동 대조」를 한다고
   * 적혀 있고(SURFACES §3.6), 이슈 한 장은 완료 조건 «0 / 3» 을 눈앞에 띄운다.
   * 그런데 시드가 만드는 전이는 검증이 비어 있어서, 갓 설치한 서버에서는 0/3 짜리
   * 이슈가 아무 저항 없이 완료로 넘어갔다. **약속이 기본값에 없었다.**
   *
   * 완료 조건이 **한 줄도 없는** 이슈는 이 검증에 걸리지 않는다(`workflow.service`
   * 가 `dod.length > 0` 일 때만 본다). 그래서 조건을 안 쓰는 팀은 아무 영향이 없다.
   *
   * 제약이 싫으면 워크플로 편집기에서 뺀다 — 없는 것을 만들게 하는 것보다
   * 있는 것을 줄이는 편이 쉽다는 위의 원칙 그대로다.
   */
  await prisma.transition.createMany({
    data: statuses.flatMap((from) =>
      statuses
        .filter((to) => to.id !== from.id)
        .map((to) => ({
          id: ulid(), projectId, fromStatusId: from.id, toStatusId: to.id, name: to.name,
          validators: to.id === doneId
            ? [{ type: 'dod_checked', message: '완료 조건을 다 채워야 완료로 옮길 수 있습니다.' }]
            : [],
        })),
    ),
  })
  console.log('✓ 기본 전이 6개 생성 (완료로 가는 2개에는 완료 조건 검증)')

  // ── 기본 이슈 타입 4개
  await prisma.issueTypeDef.createMany({
    data: [
      { id: ulid(), projectId, key: 'story', name: '스토리', level: 'standard', builtin: true },
      { id: ulid(), projectId, key: 'task', name: '태스크', level: 'standard', builtin: true },
      { id: ulid(), projectId, key: 'bug', name: '버그', level: 'standard', builtin: true },
      { id: ulid(), projectId, key: 'subtask', name: '하위 이슈', level: 'subtask', builtin: true },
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

  // ── 알림 스킴 — contracts `DEFAULT_NOTIFICATION_ROUTES` 와 같은 표(시드는 contracts 를 import 하지 않는다).
  //    예전 이름(`assigned` · `comment_added` …)은 알림 탭 표와 갈라져 있었다 — 서버가 읽을 때 접는다.
  await prisma.notificationScheme.create({
    data: {
      id: ulid(),
      projectId,
      routes: {
        'issue.assigned': ['assignee'],
        'issue.transitioned': ['watchers'],
        'issue.commented': ['assignee', 'watchers'],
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
