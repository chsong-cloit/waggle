import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type {
  Bundle,
  BundleExport,
  BundleItem,
  Principal,
  Provenance,
  UnfitReason,
  UnfitRate,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from '../work-graph/project.service.js'
import { AuditService } from '../safety/audit.service.js'

interface Candidate {
  section: 'team_doc' | 'code_path' | 'similar_story' | 'acceptance'
  title: string
  provenanceKind: 'doc_anchor' | 'work_item' | 'code_path'
  provenanceRef: string
  signal: string
  content: string
}

/** 본문에 등장하는 코드 경로처럼 보이는 토큰. */
const CODE_PATH = /(?:^|\s|`)((?:src|apps|packages|infra)\/[\w./-]+\.\w+)/g

/** 스토리 본문의 수용 기준 — `- [ ]` 또는 `## 수용 기준` 아래 목록. */
const ACCEPTANCE = /^\s*[-*]\s+(?:\[[ xX]\]\s*)?(.+)$/gm

/**
 * 컨텍스트 번들 구성 (FR-4, AD-14).
 *
 * **v1 은 결정적 신호만 쓴다** — 임베딩·ML 랭킹을 도입하지 않는다. 그래서 항목마다
 * "어떤 신호로 뽑혔는지"(`signal`)가 남고, 결과가 재현 가능하며 사용자에게 설명된다.
 *
 * 팀 가시 표면의 번들에는 **승인 팀 스냅샷·공개 데이터만** 담는다 — 개인 문서가 섞이면
 * AD-8 의 "승격 승인 전 타인 노출 금지"가 번들 경로로 뚫린다.
 */
/**
 * 저장 형태 → **계약 형태** 투영.
 *
 * DB 는 `provenance_kind` / `provenance_ref` 로 평면 저장하고 계약은 `provenance: {kind, ref}`
 * 중첩이다. 평면 컬럼을 그대로 내보내면 계약과 응답이 갈라지고, 클라이언트는 계약을 믿고
 * 짠 코드가 런타임에 깨진다 — 실제로 상세 화면이 `provenance.ref` 에서 죽었다.
 * 저장 형태를 계약에 맞춰 바꾸지 않는 이유는 컬럼 단위 인덱스·중복 판정 때문이다.
 */
function itemToContract(row: {
  provenanceKind: string
  provenanceRef: string
  [key: string]: unknown
}): BundleItem {
  const { provenanceKind, provenanceRef, ...rest } = row
  return {
    ...rest,
    provenance: { kind: provenanceKind as Provenance['kind'], ref: provenanceRef },
  } as BundleItem
}

/** 반환 타입을 **계약 타입으로 못 박는다** — 그래야 호출부가 계약을 믿고 짤 수 있다. */
function toContract(bundle: {
  items: Array<{ provenanceKind: string; provenanceRef: string }>
}): Bundle {
  return { ...bundle, items: bundle.items.map(itemToContract) } as unknown as Bundle
}

@Injectable()
export class BundleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly audit: AuditService,
  ) {}

  async build(workItemId: string, actor: Principal) {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)

    const candidates: Candidate[] = []

    // ① 승인 팀 문서 — 제목·본문 텍스트 검색(Postgres FTS 대용 contains, v1 결정적 신호).
    const terms = item.title.split(/\s+/).filter((w) => w.length >= 2).slice(0, 5)
    const teamDocs = await this.prisma.doc.findMany({
      where: {
        projectId: item.projectId,
        status: 'team',
        visibility: 'team',
        approvedRevision: { not: null },
      },
      take: 20,
    })
    for (const doc of teamDocs) {
      const snapshot = await this.prisma.docVersion.findUnique({
        where: { docId_revision: { docId: doc.id, revision: doc.approvedRevision as number } },
      })
      if (!snapshot) continue
      const hay = `${doc.title}\n${snapshot.content}`.toLowerCase()
      const hit = terms.find((t) => hay.includes(t.toLowerCase()))
      if (!hit) continue
      // 문서 앵커는 절 단위다 — 매치된 절만 싣는다(청킹 단위 = 문서 절).
      const section = this.sectionContaining(snapshot.content, hit)
      candidates.push({
        section: 'team_doc',
        title: `${doc.title}${section.heading ? ` ${section.heading}` : ''}`,
        provenanceKind: 'doc_anchor',
        provenanceRef: `${doc.title}${section.heading ? ` ${section.heading}` : ''}`,
        signal: 'text_search',
        content: section.text.slice(0, 4000),
      })
    }

    // ② 코드 경로 — 본문에 명시된 참조만. 추측하지 않는다.
    for (const match of `${item.title}\n${item.body}`.matchAll(CODE_PATH)) {
      const path = match[1]
      if (candidates.some((c) => c.provenanceRef === path)) continue
      candidates.push({
        section: 'code_path',
        title: path,
        provenanceKind: 'code_path',
        provenanceRef: path,
        signal: 'code_path',
        content: '',
      })
    }

    // ③ 유사 완료 스토리 — 같은 에픽 + 라벨 중첩(결정적 신호).
    const siblings = await this.prisma.workItem.findMany({
      where: {
        projectId: item.projectId,
        id: { not: item.id },
        status: 'done',
        draft: false,
        OR: [
          ...(item.parentId ? [{ parentId: item.parentId }] : []),
          ...(item.labels.length > 0 ? [{ labels: { hasSome: item.labels } }] : []),
        ],
      },
      take: 5,
    })
    const project = await this.projects.get(item.projectId)
    for (const s of siblings) {
      candidates.push({
        section: 'similar_story',
        title: s.title,
        provenanceKind: 'work_item',
        provenanceRef: `${project.key}-${s.number}`,
        signal: s.parentId && s.parentId === item.parentId ? 'same_epic' : 'label_overlap',
        content: s.body.slice(0, 1000),
      })
    }

    // ④ 수용 기준 — 스토리 본문에서 뽑는다.
    for (const m of item.body.matchAll(ACCEPTANCE)) {
      candidates.push({
        section: 'acceptance',
        title: m[1].trim(),
        provenanceKind: 'work_item',
        provenanceRef: `${project.key}-${item.number}`,
        signal: 'acceptance',
        content: '',
      })
    }

    // 재구성이므로 기존 번들을 대체한다 — 부적합 표시는 항목 키가 같으면 승계한다.
    const previous = await this.prisma.bundle.findUnique({
      where: { workItemId },
      include: { items: true },
    })
    const carriedUnfit = new Map(
      (previous?.items ?? [])
        .filter((i) => i.unfitReason)
        .map((i) => [`${i.section}|${i.provenanceRef}`, i]),
    )

    const bundle = await this.prisma.$transaction(async (tx) => {
      // **트랜잭션 안에서** 지운다. 위의 `previous` 읽기는 부적합 표시 승계용이고, 그 값으로
      // 삭제를 판단하면 동시에 들어온 두 재구성이 모두 "이전 것 없음"을 보고 각자 생성해
      // `work_item_id` 유니크 제약에 걸린다(상세 화면을 두 번 열면 실제로 난다).
      await tx.bundle.deleteMany({ where: { workItemId } })
      const created = await tx.bundle.create({
        data: {
          id: ulid(),
          projectId: item.projectId,
          workItemId,
          scope: 'team',
          items: {
            create: candidates.map((c) => {
              const carried = carriedUnfit.get(`${c.section}|${c.provenanceRef}`)
              return {
                id: ulid(),
                section: c.section,
                title: c.title,
                provenanceKind: c.provenanceKind,
                provenanceRef: c.provenanceRef,
                signal: c.signal,
                content: c.content,
                unfitReason: carried?.unfitReason ?? null,
                unfitBy: carried?.unfitBy ?? null,
                unfitAt: carried?.unfitAt ?? null,
              }
            }),
          },
        },
        include: { items: true },
      })
      await this.audit.record(tx, {
        projectId: item.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `컨텍스트 번들 구성 — ${project.key}-${item.number}`,
        subjectType: 'work_item',
        subjectId: workItemId,
        evidence: { items: candidates.length, signals: [...new Set(candidates.map((c) => c.signal))] },
      })
      return created
    })

    return toContract(bundle)
  }

  async get(workItemId: string, actor: Principal) {
    const bundle = await this.prisma.bundle.findUnique({
      where: { workItemId },
      include: { items: { orderBy: { section: 'asc' } } },
    })
    if (!bundle) return null
    await this.projects.assertMember(bundle.projectId, actor.id)
    return toContract(bundle)
  }

  /** 부적합 표시는 항목 단위이며 부적합률로 집계된다(SM-1 견제). */
  async markUnfit(itemId: string, reason: UnfitReason | null, actor: Principal) {
    const item = await this.prisma.bundleItem.findUnique({
      where: { id: itemId },
      include: { bundle: true },
    })
    if (!item) throw new NotFoundException('번들 항목을 찾을 수 없습니다')
    await this.projects.assertMember(item.bundle.projectId, actor.id)

    const updated = await this.prisma.bundleItem.update({
      where: { id: itemId },
      data: {
        unfitReason: reason,
        unfitBy: reason ? actor.id : null,
        unfitAt: reason ? new Date() : null,
      },
    })
    return itemToContract(updated)
  }

  async unfitRate(projectId: string, actor: Principal): Promise<UnfitRate> {
    await this.projects.assertMember(projectId, actor.id)
    const [total, unfit] = await Promise.all([
      this.prisma.bundleItem.count({ where: { bundle: { projectId } } }),
      this.prisma.bundleItem.count({ where: { bundle: { projectId }, unfitReason: { not: null } } }),
    ])
    return { total, unfit, rate: total === 0 ? 0 : unfit / total }
  }

  /**
   * 내보내기 2형태 (FR-4).
   * 부적합 표시된 항목은 내보내기에서 제외한다 — 담당자가 무관하다고 판단한 것을
   * AI 컨텍스트에 실어 보내면 표시의 의미가 없다.
   */
  async exportBundle(workItemId: string, apiOrigin: string, actor: Principal): Promise<BundleExport> {
    const bundle = await this.get(workItemId, actor)
    if (!bundle) throw new NotFoundException('번들이 아직 구성되지 않았습니다')
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    const project = await this.projects.get(bundle.projectId)
    const displayId = item ? `${project.key}-${item.number}` : workItemId

    const usable = bundle.items.filter((i) => i.unfitReason === null)
    const sections: Record<string, string> = {
      team_doc: '팀 문서 조각',
      code_path: '코드 경로',
      similar_story: '유사 완료 스토리',
      acceptance: '수용 기준',
    }

    let markdown = `# 컨텍스트 번들 — ${displayId} ${item?.title ?? ''}\n\n`
    markdown += `> 이 번들의 모든 항목은 출처를 가집니다. 팀이 승인한 문서만 포함됩니다.\n\n`
    for (const [key, label] of Object.entries(sections)) {
      const group = usable.filter((i) => i.section === key)
      if (group.length === 0) continue
      markdown += `## ${label}\n\n`
      for (const i of group) {
        markdown += `### ${i.title}\n\n출처: \`${i.provenance.ref}\` (신호: ${i.signal})\n\n`
        if (i.content) markdown += `${i.content}\n\n`
      }
    }

    return {
      mcpUri: `waggle://bundles/${bundle.id}`,
      // 로컬 AI 세션을 여는 한 줄 — 별도 CLI 를 만들지 않는다(AD-10).
      snippet: `curl -s -H "Authorization: Bearer $WAGGLE_TOKEN" ${apiOrigin}/api/work-items/${workItemId}/bundle/export.md | claude -`,
      markdown,
    }
  }

  /** 문서에서 검색어가 포함된 `##` 절만 잘라낸다 — 청킹 단위는 문서 절이다. */
  private sectionContaining(content: string, term: string): { heading: string | null; text: string } {
    const lines = content.split('\n')
    let heading: string | null = null
    let current: string[] = []
    let matched: { heading: string | null; text: string } | null = null

    const flush = () => {
      if (matched) return
      const text = current.join('\n')
      if (text.toLowerCase().includes(term.toLowerCase())) matched = { heading, text }
    }

    for (const line of lines) {
      if (/^#{1,6}\s/.test(line)) {
        flush()
        heading = `§${line.replace(/^#{1,6}\s*/, '').trim()}`
        current = [line]
      } else {
        current.push(line)
      }
    }
    flush()
    return matched ?? { heading: null, text: content }
  }
}
