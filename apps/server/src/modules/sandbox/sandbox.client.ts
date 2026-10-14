import { Injectable } from '@nestjs/common'
import { loadConfig } from '../../config.js'

/** 격리 실행기에 실어 보낼 파일 한 건. 이름은 **바닥 이름**만 쓰인다(경로는 잘린다). */
export interface SandboxFile {
  name: string
  contentBase64: string
}

/** 격리 실행 결과. `timedOut` 은 벽시계 상한에 걸려 죽은 것 — 실패와 구분해야 사람에게 말할 수 있다. */
export interface SandboxResult {
  stdout: string
  stderr: string
  exitCode: number
  timedOut: boolean
  artifacts: unknown[]
  durationMs: number
}

/**
 * 격리 실행기에 말을 거는 **유일한 자리**.
 *
 * 왜 뽑았나
 * ─────────
 * 여기 붙는 호출이 둘이 됐다. 하나는 사람이 «격리 실행»을 누르는 길(`RunService.sandbox`),
 * 다른 하나는 **첨부에서 글을 뽑는 길**(`AttachmentDigestService`)이다. 주소·시간 상한·
 * 실패 해석을 각자 들고 있으면 한쪽만 고쳐지고, 「어떤 실행은 30초에 끊기고 어떤 실행은
 * 안 끊기는」 차이가 생긴다.
 *
 * **격리는 이 코드가 아니라 배포 형상이 한다**(A-15). `sandbox` 컨테이너는 `internal: true`
 * 망에만 붙어 나갈 경로가 구조적으로 없고, 읽기 전용 루트·CPU·메모리·벽시계 상한을 강제한다.
 * 여기서 하는 일은 그쪽에 말을 거는 것뿐이고, **못 걸면 대신 돌리지 않는다** — 「격리된
 * 곳에서만 돈다」는 약속이고, 약속을 못 지키면 실행을 접는다.
 */
@Injectable()
export class SandboxClient {
  /** 첨부에서 글을 뽑는 것처럼 «실패해도 괜찮은» 호출은 이것을 잡아 사유로 남긴다. */
  async execute(code: string, files: SandboxFile[] = []): Promise<SandboxResult> {
    const config = loadConfig()
    const res = await fetch(`${config.SANDBOX_URL}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, files }),
      // 실행기 자신의 상한보다 넉넉히 기다린다 — 여기서 먼저 끊으면 「무엇에 걸렸는지」를 잃는다.
      signal: AbortSignal.timeout((config.SANDBOX_WALL_SECONDS + 10) * 1_000),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`격리 실행기가 거절했습니다 ${res.status} ${body.slice(0, 200)}`)
    }
    const data = (await res.json()) as Record<string, unknown>
    return {
      stdout: String(data.stdout ?? ''),
      stderr: String(data.stderr ?? ''),
      exitCode: Number(data.exitCode ?? 0),
      timedOut: data.timedOut === true,
      artifacts: Array.isArray(data.artifacts) ? data.artifacts : [],
      durationMs: Number(data.durationMs ?? 0),
    }
  }
}
