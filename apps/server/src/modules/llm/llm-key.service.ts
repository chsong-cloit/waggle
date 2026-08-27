import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'

/**
 * 사용자별 LLM API 키.
 *
 * **모델을 내주는 쪽이 키로 사용량을 잰다.** 그래서 이 키는 자격증명이기 이전에
 * «누가 썼는지»를 가리키는 이름표다. 서버 공용 키 하나로 전부 나가면 그쪽 집계에는
 * 팀 전체가 한 사람으로 보이고, 그 사실은 여기서는 보이지도 않는다.
 *
 * 기본값은 `{로그인아이디}-waggle` 이며 **저장하지 않는다.** 계정이 생기는 순간부터
 * 이름표가 있어야 하는데, 그 값은 로그인 아이디에서 언제든 다시 만들 수 있기
 * 때문이다. DB 에 값이 있다는 건 **사람이 직접 바꿨다**는 뜻이고, 그때만 암호화해
 * 넣는다 — 그래야 화면이 「기본값」과 「직접 넣은 키」를 구별해 말할 수 있다.
 */

/** 키 재료는 `SESSION_SECRET` 에서 파생한다 — 새 필수 설정을 만들지 않기 위해서다. */
const KDF_SALT = Buffer.from('waggle/llm-api-key')
const KDF_INFO = 'aes-256-gcm/v1'

/**
 * 키가 그대로 HTTP 헤더에 실린다. 공백·개행이 섞이면 **헤더가 쪼개진다** —
 * 그래서 넓게 받고 나중에 거르지 않고, 넣는 자리에서 좁게 막는다.
 */
const KEY_SHAPE = /^[\x21-\x7e]{1,200}$/

function aesKey(): Buffer {
  return Buffer.from(hkdfSync('sha256', loadConfig().SESSION_SECRET, KDF_SALT, KDF_INFO, 32))
}

function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', aesKey(), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
}

/** 못 읽으면 `null`. 부르는 쪽이 그 사실을 삼키지 않는다. */
function decrypt(stored: string): string | null {
  const [version, iv, tag, body] = stored.split('.')
  if (version !== 'v1' || !iv || !tag || !body) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', aesKey(), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** 계정이 생기는 순간부터 갖는 이름표. */
export function defaultLlmKey(loginId: string): string {
  return `${loginId}-waggle`
}

export interface LlmKeyView {
  source: 'default' | 'custom'
  /** 기본값은 비밀이 아니므로 그대로 보여 준다. 직접 넣은 키는 절대 돌려주지 않는다. */
  value: string | null
  masked: string
}

@Injectable()
export class LlmKeyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 이 사람 이름으로 모델을 부를 때 쓸 키.
   *
   * **공용 키로 흘려보내지 않는다.** 못 구하면 던진다 — 여기서 `LLM_API_KEY` 로
   * 물러서면 그 사람의 사용량이 조용히 공용 버킷에 섞이고, 그건 나중에 갈라낼 수
   * 없다(어느 호출이 누구 것이었는지 저쪽에는 남지 않으므로).
   */
  async keyFor(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { loginId: true, llmApiKey: true },
    })
    if (!user) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.', detail: '사용자를 찾을 수 없습니다.' })

    if (user.llmApiKey) {
      const key = decrypt(user.llmApiKey)
      // `SESSION_SECRET` 이 바뀌면 여기로 온다. 기본값으로 조용히 물러서면 그 사람의
      // 사용량이 **엉뚱한 이름표로** 집계된다 — 틀린 값을 내는 대신 멈춘다.
      if (key === null) {
        throw new UnprocessableEntityException({
          code: 'llm_key_missing',
          message: '내 AI 키가 없습니다. 내 설정에서 등록해 주세요.',
          detail: '저장된 AI 키를 읽을 수 없습니다. 내 설정에서 다시 등록해 주세요.',
        })
      }
      if (key.trim()) return key
    }

    const fallback = defaultLlmKey(user.loginId)
    if (!KEY_SHAPE.test(fallback)) {
      throw new UnprocessableEntityException({
        code: 'llm_key_missing',
        message: '내 AI 키가 없습니다. 내 설정에서 등록해 주세요.',
        detail: `기본 키를 만들 수 없습니다(로그인 아이디: ${user.loginId}). 내 설정에서 직접 등록해 주세요.`,
      })
    }
    return fallback
  }

  /** `GET /api/me/llm-key` — 화면에 보여 줄 상태. 직접 넣은 키의 원문은 나가지 않는다. */
  async describe(userId: string): Promise<LlmKeyView> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { loginId: true, llmApiKey: true },
    })
    if (!user) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.', detail: '사용자를 찾을 수 없습니다.' })

    if (!user.llmApiKey) {
      const value = defaultLlmKey(user.loginId)
      return { source: 'default', value, masked: value }
    }
    const key = decrypt(user.llmApiKey)
    // 못 읽는 키를 「등록됨」으로 보여 주면 사람은 멀쩡한 줄 알고 그냥 지나간다.
    if (key === null) return { source: 'custom', value: null, masked: '읽을 수 없음 — 다시 등록해 주세요' }
    return { source: 'custom', value: null, masked: `${'•'.repeat(Math.max(0, key.length - 4))}${key.slice(-4)}` }
  }

  /** `PATCH /api/me/llm-key` — 빈 값이면 기본값(`{로그인아이디}-waggle`)으로 되돌린다. */
  async set(userId: string, raw: string | null): Promise<LlmKeyView> {
    const key = (raw ?? '').trim()
    if (key && !KEY_SHAPE.test(key)) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '입력을 확인해 주세요.',
        detail: 'AI 키는 공백 없는 1~200자여야 합니다.',
      })
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { llmApiKey: key ? encrypt(key) : null },
    })
    return this.describe(userId)
  }
}
