import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

export interface Member {
  userId: string
  username: string
  name: string
  addedAt: string
}

/**
 * 프로젝트 구성원 — 담당자 선택에 쓴다.
 *
 * 담당자를 자유 텍스트로 두면 오타가 곧 "담당자 없음"이 된다. 목록에서 고르게 하고
 * 서버에는 `assigneeId`(불변 식별자)와 표시용 `assignee`(이름)를 함께 보낸다.
 */
export function useMembers(): Member[] {
  const projectId = useActiveProjectId()
  const [members, setMembers] = useState<Member[]>([])

  useEffect(() => {
    if (!projectId) {
      setMembers([])
      return
    }
    let cancelled = false
    void api
      .get<Member[]>(`/api/projects/${projectId}/members`)
      .then((rows) => {
        if (!cancelled) setMembers(rows)
      })
      .catch(() => {
        // 담당자 목록을 못 읽어도 나머지 편집은 되어야 한다.
      })
    return () => {
      cancelled = true
    }
  }, [projectId])

  return members
}
