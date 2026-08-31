import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Injectable, Logger } from '@nestjs/common'
import { loadConfig } from '../../config.js'

/**
 * 파일 보관소 — 첨부의 **내용**이 놓이는 곳.
 *
 * 왜 DB 밖으로 옮겼나
 * ───────────────────
 * 첨부가 DB 안에 있으면 세 가지가 같이 커진다: `pg_dump` 용량, DB 메모리, 미리보기 비용.
 * 이 제품은 기록을 지우지 않으므로 **단조 증가가 전제**다 — 그 전제 위에서 파일까지
 * DB 에 넣으면 백업이 제일 먼저 감당 못 하게 된다.
 *
 * 왜 이름이 해시인가
 * ──────────────────
 * 내용의 sha256 을 파일 이름으로 쓴다. 그래서 **같은 파일을 여럿이 올려도 한 벌만** 남는다.
 * 스크린샷을 여러 이슈에 붙이는 일이 흔한데, 그때마다 복사본이 쌓이지 않는다.
 *
 * 왜 두 글자로 나누나
 * ───────────────────
 * `ab/abcdef…` 처럼 앞 두 글자로 폴더를 가른다. 한 폴더에 파일이 몇 만 개 쌓이면
 * 파일 시스템이 느려지고, 사람이 `ls` 를 칠 수도 없게 된다.
 */
@Injectable()
export class FileStoreService {
  private readonly logger = new Logger(FileStoreService.name)

  private get root(): string {
    return loadConfig().ATTACHMENT_DIR
  }

  /** 내용을 넣고 그 해시를 돌려준다. 이미 있으면 다시 쓰지 않는다. */
  async put(data: Buffer): Promise<string> {
    const sha = createHash('sha256').update(data).digest('hex')
    const path = this.pathFor(sha)
    if (await this.exists(sha)) return sha
    await mkdir(dirname(path), { recursive: true })
    // 같은 파일을 동시에 두 사람이 올려도 내용이 같으므로 덮어써도 안전하다.
    await writeFile(path, data)
    return sha
  }

  async read(sha: string): Promise<Buffer> {
    return readFile(this.pathFor(sha))
  }

  async exists(sha: string): Promise<boolean> {
    try {
      const s = await stat(this.pathFor(sha))
      return s.isFile()
    } catch {
      return false
    }
  }

  /**
   * 지운다. **아무도 참조하지 않을 때만** 부르는 쪽이 판단한다 —
   * 해시가 같으면 다른 첨부와 같은 파일이라, 여기서 무턱대고 지우면 남의 첨부가 사라진다.
   */
  async remove(sha: string): Promise<void> {
    try {
      await rm(this.pathFor(sha), { force: true })
    } catch (err) {
      // 파일이 안 지워졌다고 첨부 삭제를 실패시키지 않는다 — 사람에게는 이미 지워진 일이다.
      this.logger.warn(`첨부 파일 삭제 실패(${sha}): ${String(err)}`)
    }
  }

  /** 파일이 놓이는 절대 경로. 해시 모양이 아니면 거절한다 — 경로 조작을 막는다. */
  pathFor(sha: string): string {
    if (!/^[0-9a-f]{64}$/.test(sha)) {
      throw new Error(`파일 이름이 해시 모양이 아닙니다: ${sha}`)
    }
    return join(this.root, sha.slice(0, 2), sha)
  }
}
