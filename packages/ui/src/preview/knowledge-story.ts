/**
 * 팀 문서 스토리의 고정 데이터 — 문서 한 장의 여러 모습.
 *
 * 미리보기의 문서 한 장(`fixtures.docDetail`)을 바탕으로 자리(개인 / 팀)와 파일만 바꾼다.
 * 모양은 `GET /api/docs/:id` 가 주는 그대로다 — 개인 문서는 게시본이 없어 `currentSnapshotId` · `approvedBody` 가 비고
 * 절 · AI 요약이 없다(`DocService`).
 */
import * as f from './fixtures'
import { route } from './mock-api'
import { mock } from './story'

/** 미리보기의 로그인한 사람 — 이 사람이 쓴 문서라야 자리를 바꾸는 단추가 선다. */
const ME = f.me.user.id

const SECTIONS = [
  { anchor: 's1', heading: '재개 규칙', order: 0, summary: '재개할 때 앞 턴의 근거를 그대로 잇는다.' },
  { anchor: 's2', heading: '예외', order: 1, summary: '체크포인트로 되돌렸으면 그 지점의 근거를 쓴다.' },
]

export const docs = {
  /** 개인 문서 — 내가 쓴 것. 나만 보고, 게시본 · AI 요약 · 이력이 없다. */
  personal: {
    ...f.docDetail,
    id: 'd-3', title: '내 디버깅 메모', state: 'personal' as const, epicId: null, authorId: ME,
    version: 2, currentSnapshotId: null, lastApprovedAt: null, updatedAt: '2026-08-21T07:30:00.000Z',
    body: '레일 권한 숨김이 새로고침 후 되돌아오는 건 bootstrap이 /api/me보다 먼저 렌더하기 때문.',
    approvedBody: null, approvedSections: [], approvedAt: null, digest: null, file: null,
  },

  /** 팀 문서 — 글로 쓴 것. 남이 썼어도 본문은 팀 누구나 고친다. 목차 · AI 요약 · 딸린 파일이 선다. */
  team: { ...f.docDetail, file: null, approvedSections: SECTIONS },

  /** 파일로 올린 문서 — 글을 읽은 것. 본문은 그 파일에서 꺼낸 글이다. */
  fileRead: {
    ...f.docDetail,
    id: 'd-2', title: '상태 교체 안전 절차', epicId: 'ep-2', authorId: ME, fileName: '상태 교체 안전 절차.pdf',
    body: '상태를 삭제하기 전에 영향 미리보기를 본다.\n고립 이슈가 1건이라도 있으면 교체를 막는다.',
    approvedBody: '상태를 삭제하기 전에 영향 미리보기를 본다.\n고립 이슈가 1건이라도 있으면 교체를 막는다.',
    approvedSections: [{ anchor: 's1', heading: '상태 교체 안전 절차', order: 0 }],
    digest: { summary: '상태를 삭제하기 전에 영향 미리보기를 보고, 고립 이슈가 있으면 교체를 막는 절차.', keywords: '상태 교체, 영향 미리보기, 고립 이슈', state: 'ready' as const, by: 'waggle-text', at: '2026-08-20T23:40:10.000Z' },
    file: {
      id: 'da-2', filename: '상태 교체 안전 절차.pdf', mimeType: 'application/pdf', bytes: 412_880, createdAt: '2026-08-20T23:40:00.000Z',
      summary: 'PDF · 3쪽 · 412,880바이트 (파이썬이 뽑은 글)\n상태를 삭제하거나 교체하기 전의 확인 절차입니다. 영향 미리보기, 고립 이슈 판정, 되돌리기 순서를 다룹니다.',
      summaryState: 'ready' as const, summaryBy: 'waggle-text',
    },
  },

  /** 파일로 올린 문서 — 글을 못 읽은 그림. 본문은 비고, AI 는 파일 요약으로 안다. */
  fileImage: {
    ...f.docDetail,
    id: 'd-4', title: '결제-취소-흐름', epicId: null, authorId: ME, fileName: '결제-취소-흐름.png',
    body: '', approvedBody: '', approvedSections: [],
    // 문서 요약은 본문을 읽는다 — 본문이 비면 요약은 없고 제목에서 온 핵심어만 남는다(`DocDigestService`)
    digest: { summary: null, keywords: '결제-취소-흐름', state: 'ready' as const, by: 'plain', at: '2026-08-19T05:42:20.000Z' },
    file: {
      id: 'da-3', filename: '결제-취소-흐름.png', mimeType: 'image/png', bytes: 486_233, createdAt: '2026-08-19T05:42:00.000Z',
      summary: f.docAttachments[2].summary, summaryState: 'ready' as const, summaryBy: 'waggle-text',
    },
  },
}

/** 문서 한 장을 그 모습으로 연다 — 딸린 파일과 이력은 따로 주지 않으면 비어 있다. */
export function openDoc(
  doc: (typeof docs)[keyof typeof docs],
  { attachments = [], history = [] }: { attachments?: unknown[]; history?: unknown[] } = {},
): void {
  mock(
    route('GET /api/docs/:id', doc),
    route('GET /api/docs/:id/attachments', attachments),
    route('GET /api/docs/:id/history', history),
    // 목차의 절을 누르면 팀에 나가 있는 판의 그 절이 펴진다
    route('GET /api/docs/snapshot/:snapshot/section/:anchor', (m: RegExpMatchArray) => {
      const sec = SECTIONS.find((s) => s.anchor === decodeURIComponent(m[2]))
      return { anchor: sec?.anchor ?? m[2], heading: sec?.heading ?? '', body: sec?.anchor === 's2' ? '체크포인트로 되돌린 경우 되돌린 지점의 근거를 쓴다.' : '재개 시 이전 턴의 근거 목록을 그대로 잇는다.\n근거 없이 이어붙이지 않는다.' }
    }),
  )
}
