import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, within } from 'storybook/test'
import { cards, openSession } from '@/preview/code-session-story'
import { CodeSession } from './code-session'

/**
 * 코딩 세션의 승인 카드 — 종류마다 대기 / 사람이 누른 뒤 / 건너뜀 / 카드 아래 오류.
 *
 * 승인 카드는 데스크탑 앱이 붙은 턴에서만 생겨, 화면 시험(`e2e/code-session.spec.ts`)이 «자동화 못 함» 으로
 * 비워 둔 자리다. 여기서는 세션 한 장에 그 카드를 세워 화면 코드 그대로 그린다.
 *
 * **«대기» 스토리의 단추는 눌린다** — 누르면 가짜 서버가 그 카드만 «누른 뒤» 로 바꾼다(결과는 고정 데이터).
 * «카드 아래 오류» 스토리는 서버가 앱에 닿지 못해 422 로 거절한 모습이고, 단추를 스토리가 대신 누른다.
 *
 * 고정 데이터는 `src/preview/code-session-story.ts` — `payload` 칸은 서버가 짓는 모양 그대로다.
 */
const meta = {
  title: '화면/코딩 세션/승인 카드',
  component: CodeSession,
} satisfies Meta<typeof CodeSession>

export default meta
type Story = StoryObj<typeof meta>

/** 그 이름의 단추를 누른다 — 서버의 거절 사유가 카드 바로 아래에 뜨는 것을 띄워 두려고. */
const press = (name: string): Story['play'] => async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name }))
}

// ────────────────────────── 한 턴에 여러 장 ──────────────────────────

export const AllPending: Story = {
  name: '승인 대기 — 카드 여섯 장',
  // 계획 · 편집 · 명령 · 되돌릴 수 없는 명령 · MCP · 프로세스가 한 턴에 선 모습. 하나씩 눌러 볼 수 있다.
  beforeEach: () => openSession({
    cards: [cards.plan.pending, cards.edit.pending, cards.command.pending, cards.irreversible.pending, cards.mcp.pending, cards.process.pending],
  }),
}

// ────────────────────────── 편집 제안 ──────────────────────────

export const EditPending: Story = {
  name: '편집 제안 — 대기',
  beforeEach: () => openSession({ cards: [cards.edit.pending] }),
}

export const EditGuarded: Story = {
  name: '편집 제안 — 대기 (보호 경로)',
  beforeEach: () => openSession({ cards: [cards.edit.guarded] }),
}

export const EditApplied: Story = {
  name: '편집 제안 — 반영됨',
  beforeEach: () => openSession({ cards: [cards.edit.applied] }),
}

export const EditDeclined: Story = {
  name: '편집 제안 — 건너뜀',
  beforeEach: () => openSession({ cards: [cards.edit.declined] }),
}

export const EditRefused: Story = {
  name: '편집 제안 — 카드 아래 오류',
  beforeEach: () => openSession({
    cards: [cards.edit.pending],
    refuse: 'README.md 에 쓰지 못했습니다 — 앱이 이 세션의 승인 폴더를 열고 있지 않습니다',
  }),
  play: press('반영'),
}

// ────────────────────────── 명령 ──────────────────────────

export const CommandPending: Story = {
  name: '명령 — 대기',
  beforeEach: () => openSession({ cards: [cards.command.pending] }),
}

export const CommandRan: Story = {
  name: '명령 — 실행됨 (종료 코드 0 · 출력)',
  beforeEach: () => openSession({ cards: [cards.command.ran] }),
}

export const CommandRanFailed: Story = {
  name: '명령 — 실행됨 (종료 코드 2 · 오류 출력)',
  beforeEach: () => openSession({ cards: [cards.command.ranFailed] }),
}

export const CommandDeclined: Story = {
  name: '명령 — 건너뜀',
  beforeEach: () => openSession({ cards: [cards.command.declined] }),
}

export const CommandRefused: Story = {
  name: '명령 — 카드 아래 오류',
  beforeEach: () => openSession({
    cards: [cards.command.pending],
    refuse: '명령을 돌리지 못했습니다 — spawn pnpm ENOENT',
  }),
  play: press('실행'),
}

// ────────────────────────── 되돌릴 수 없는 명령 ──────────────────────────

export const IrreversiblePending: Story = {
  name: '되돌릴 수 없는 명령 — 대기',
  beforeEach: () => openSession({ cards: [cards.irreversible.pending] }),
}

export const IrreversibleGuarded: Story = {
  name: '되돌릴 수 없는 명령 — 대기 (권한 규칙 사유)',
  beforeEach: () => openSession({ cards: [cards.irreversible.guarded] }),
}

export const IrreversibleRan: Story = {
  name: '되돌릴 수 없는 명령 — 실행됨',
  beforeEach: () => openSession({ cards: [cards.irreversible.ran] }),
}

export const IrreversibleDeclined: Story = {
  name: '되돌릴 수 없는 명령 — 건너뜀',
  beforeEach: () => openSession({ cards: [cards.irreversible.declined] }),
}

// ────────────────────────── MCP 호출 ──────────────────────────

export const McpPending: Story = {
  name: 'MCP 호출 — 대기',
  beforeEach: () => openSession({ cards: [cards.mcp.pending] }),
}

export const McpCalled: Story = {
  name: 'MCP 호출 — 호출됨 (결과)',
  beforeEach: () => openSession({ cards: [cards.mcp.called] }),
}

export const McpDeclined: Story = {
  name: 'MCP 호출 — 건너뜀',
  beforeEach: () => openSession({ cards: [cards.mcp.declined] }),
}

export const McpFailed: Story = {
  name: 'MCP 호출 — 실패 (카드 안 사유 · 다시 누를 수 있음)',
  beforeEach: () => openSession({ cards: [cards.mcp.failed] }),
}

// ────────────────────────── 프로세스 ──────────────────────────

export const ProcessPending: Story = {
  name: '프로세스 — 대기',
  beforeEach: () => openSession({ cards: [cards.process.pending] }),
}

export const ProcessStarted: Story = {
  name: '프로세스 — 시작됨',
  beforeEach: () => openSession({ cards: [cards.process.started] }),
}

export const ProcessDeclined: Story = {
  name: '프로세스 — 건너뜀',
  beforeEach: () => openSession({ cards: [cards.process.declined] }),
}

export const ProcessRefused: Story = {
  name: '프로세스 — 카드 아래 오류',
  beforeEach: () => openSession({
    cards: [cards.process.pending],
    refuse: '띄우지 못했습니다 — 앱이 이 세션의 승인 폴더를 열고 있지 않습니다',
  }),
  play: press('시작'),
}

// ────────────────────────── 계획 ──────────────────────────

export const PlanPending: Story = {
  name: '계획 — 대기',
  beforeEach: () => openSession({ cards: [cards.plan.pending], answer: '고치기 전에 계획부터 세웠습니다.' }),
}

export const PlanApproved: Story = {
  name: '계획 — 승인됨',
  beforeEach: () => openSession({ cards: [cards.plan.approved], answer: '고치기 전에 계획부터 세웠습니다.' }),
}

export const PlanRejected: Story = {
  name: '계획 — 다시 계획',
  beforeEach: () => openSession({ cards: [cards.plan.rejected], answer: '고치기 전에 계획부터 세웠습니다.' }),
}
