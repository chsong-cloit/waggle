import { Injectable } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { FileStoreService } from './file-store.service.js'
import { ATTACHMENT_KIND, IMAGE_KIND } from '../llm/grounding.js'

/**
 * 첨부 **내용**을 읽고 쓰는 자리 — 하나뿐이다.
 *
 * 왜 따로 뽑았나
 * ──────────────
 * 첨부는 세 곳에 붙는다: 이슈(`work`) · 팀 문서(`knowledge`) · 문서 세션(`session`).
 * 내용을 어디에 두는지(파일이냐 DB 냐)를 세 곳이 각자 알고 있으면 **세 곳이 서로 다른
 * 시점에 갈아탄다.** 실제로 그랬다 — 이슈 첨부는 T6 에서 파일로 나갔는데, 문서 첨부와
 * 세션 데이터는 그대로 DB 안에 바이트로 들어가고 있었다. 「첨부를 DB 밖으로」라고 적힌
 * 문서가 있는 채로.
 *
 * 그래서 읽기·쓰기·지우기를 여기 한 곳에 두고, 붙는 자리마다의 **규칙**(누가 올릴 수
 * 있나·무엇을 상한으로 두나)만 각 모듈이 갖는다.
 *
 * 저장 방식은 `FileStoreService` 안에서만 안다 — 밖에서는 「해시를 주면 내용이 나온다」
 * 만 보이고, 나중에 볼륨을 오브젝트 스토어로 바꿔도 부르는 쪽이 바뀌지 않는다.
 */
@Injectable()
export class AttachmentStoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FileStoreService,
  ) {}

  /** 내용을 보관하고 해시를 돌려준다. 같은 내용이면 한 벌만 남는다. */
  put(data: Buffer): Promise<string> {
    return this.files.put(data)
  }

  /**
   * 내용을 읽는다 — 새 방식(파일) 먼저, 없으면 옛 방식(DB).
   *
   * **두 경로를 함께 두는 것이 핵심**이다. 한쪽으로 갈아타면서 옮기기를 강제하면 옮기는
   * 동안 내려받기가 멈춘다. 여기서는 멈추는 구간이 없다
   * (옮기기는 `scripts/migrate-attachments.mjs` 가 한다).
   */
  async read(row: { sha256: string | null; data: Uint8Array | null }): Promise<Buffer | null> {
    if (row.sha256) {
      try {
        return await this.files.read(row.sha256)
      } catch {
        // 파일이 사라졌는데 DB 에 옛 내용이 남아 있으면 그걸로 답한다.
      }
    }
    return row.data ? Buffer.from(row.data) : null
  }

  /**
   * **해시로** 읽는다 — 첨부 행이 없어도 나와야 하는 자리가 있다.
   *
   * 근거로 쓰인 그림이 그렇다: 첨부를 지워도 「그때 이것을 봤다」는 기록은 남고,
   * 그 기록이 가리키는 파일은 `releaseIfUnused` 가 지우지 않는다.
   */
  readByHash(sha256: string): Promise<Buffer> {
    return this.files.read(sha256)
  }

  /** 첨부 한 건을 id 로. 없거나 내용이 보관되어 있지 않으면 null. */
  async readById(attachmentId: string): Promise<{ filename: string; mimeType: string; data: Buffer } | null> {
    const row = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!row) return null
    const data = await this.read(row)
    return data ? { filename: row.filename, mimeType: row.mimeType, data } : null
  }

  /**
   * **아무도 참조하지 않을 때만** 파일을 지운다.
   *
   * 해시가 같으면 다른 첨부와 같은 파일이라, 세지 않고 지우면 남의 첨부가 사라진다.
   * 그리고 **근거로 쓰인 내용은 첨부가 없어도 지우지 않는다** — 근거는 「그때 이것을
   * 보고 만들었다」는 기록이고, 파일을 지우면 그 기록이 가리키는 곳이 빈다.
   * 「근거 없는 산출물은 없다」(A-12)가 첨부 삭제 한 번으로 깨지는 것을 막는다.
   */
  async releaseIfUnused(sha256: string | null): Promise<void> {
    if (!sha256) return
    const stillUsed = await this.prisma.attachment.count({ where: { sha256 } })
    if (stillUsed > 0) return
    if (await this.usedAsGround(sha256)) return
    await this.files.remove(sha256)
  }

  /**
   * 이 내용이 **AI 산출물의 근거**로 쓰였는가.
   *
   * 판정은 refId 로 한다 — 그림 근거도 요약 근거도 `첨부id#해시` 표기라 해시가 뒤에 붙는다
   * (`imageGroundRef`). 두 종류를 함께 보는 이유: 요약만 읽고 쓴 산출물도 되짚을 때
   * 「무엇을 읽었나」를 열 수 있어야 한다.
   */
  private async usedAsGround(sha256: string): Promise<boolean> {
    const hit = await this.prisma.provenance.findFirst({
      where: { kind: { in: [IMAGE_KIND, ATTACHMENT_KIND] }, refId: { endsWith: `#${sha256}` } },
      select: { id: true },
    })
    return hit !== null
  }
}
