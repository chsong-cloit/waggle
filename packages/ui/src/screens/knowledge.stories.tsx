import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, within } from 'storybook/test'
import * as f from '@/preview/fixtures'
import { route } from '@/preview/mock-api'
import { mock } from '@/preview/story'
import { docs, openDoc } from '@/preview/knowledge-story'
import { Knowledge } from './knowledge'

/**
 * 팀 문서 — 화면 상태별. 문서 한 장의 고정 데이터는 `src/preview/knowledge-story.ts`.
 *
 * 아직 스토리가 없는 상태 — 필요할 때 더한다:
 * - 찾기(맞은 자리 한 줄 · «찾지 못했습니다») · 에픽으로 거르기 · «이 상태의 문서가 없습니다»
 * - 목록을 못 읽음(사유와 «다시 시도») · 서버에 닿지 못함(오프라인 띠)
 * - «문서 올리기» 에서 파일을 고른 뒤 · 10MB 를 넘긴 파일 · 서버의 거절 사유
 * - 방금 올리고 들어온 문서의 안내 줄(앞부분만 읽었습니다 · 글을 읽지 못했습니다)
 * - 저장하지 않은 변경 · 남이 먼저 저장해 막힌 저장 · 팀에 반영되지 않은 수정본(옛 승인 절차의 잔재)
 * - 남이 쓴 팀 문서를 팀원이 볼 때(자리 바꾸기 · 삭제 단추 없음) · 볼 수 없는 문서(사유와 목록으로 가는 길)
 * - AI 요약이 읽는 중 / 실패 · 딸린 파일이 읽는 중 · 삭제 확인 창 · 개인 문서의 빈 이력
 */
const meta = {
  title: '화면/팀 문서',
  component: Knowledge,
} satisfies Meta<typeof Knowledge>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기(`preview.html`)와 같은 상태 — 팀 문서 둘(하나는 파일로 올린 것)과 개인 문서 하나. */
export const Default: Story = { name: '목록' }

export const Empty: Story = {
  name: '빈 목록',
  beforeEach: () => mock(route('GET /api/docs', [])),
}

export const NewDocDialog: Story = {
  name: '«문서 올리기» 대화상자',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: '문서 올리기' }))
  },
}

export const PersonalDoc: Story = {
  name: '개인 문서 상세',
  args: { docId: docs.personal.id },
  beforeEach: () => openDoc(docs.personal),
}

export const TeamDoc: Story = {
  name: '팀 문서 상세',
  args: { docId: docs.team.id },
  // 딸린 파일은 미리보기의 넷 — 읽은 것 · 못 읽는 형식이 함께 있다
  beforeEach: () => openDoc(docs.team, { attachments: f.docAttachments, history: f.docHistory }),
}

export const FileDocRead: Story = {
  name: '파일로 올린 문서 — 글을 읽은 것',
  args: { docId: docs.fileRead.id },
  beforeEach: () => openDoc(docs.fileRead, { history: [f.docHistory[0]] }),
}

export const FileDocImage: Story = {
  name: '파일로 올린 문서 — 글을 못 읽은 그림',
  args: { docId: docs.fileImage.id },
  beforeEach: () => openDoc(docs.fileImage, { history: [f.docHistory[0]] }),
}

export const History: Story = {
  name: '저장 이력',
  args: { docId: docs.team.id },
  // 팀에 저장한 판과, 승인 절차가 있던 때의 반려(옛 기록 — «사유 보기» 가 붙는다)
  beforeEach: () => openDoc(docs.team, { attachments: f.docAttachments, history: f.docHistory }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: '저장 이력' }))
  },
}
