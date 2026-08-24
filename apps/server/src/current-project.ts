import type { PrismaService } from './prisma.service.js'

/**
 * 「지금 보고 있는 프로젝트」의 **단일 결정 지점**.
 *
 * 이전에는 `project.findFirst()` 를 네 곳이 각자 불렀다. 정렬 없는 `findFirst` 는
 * 어느 행이 올지 정해져 있지 않으므로, 프로젝트가 둘 이상이 되는 순간
 * `/api/me` 가 말하는 프로젝트와 목록이 읽는 프로젝트가 **말없이 갈라진다**.
 * 화면은 「설정에서 본 상태가 목록에 없다」로 그 어긋남을 만난다.
 *
 * 그래서 여기 하나로 모으고 **가장 먼저 만들어진 프로젝트**로 고정한다.
 * 프로젝트 전환이 생기면 그때 세션이 고른 값을 이 함수가 읽게 하면 되고,
 * 부르는 쪽은 한 줄도 고치지 않는다.
 */
export async function currentProjectId(prisma: PrismaService): Promise<string> {
  const project = await prisma.project.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  return project?.id ?? ''
}
