import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { loadConfig } from './config.js'

/**
 * 저장하는 비밀 — **넣을 수는 있고 읽어 갈 수는 없다.**
 *
 * 같은 상자가 두 군데 필요해졌다: 사용자 LLM 키(`llm-key.service.ts`)와 MCP 서버의
 * 헤더·환경값. 상자를 복사하면 한쪽만 고쳐지는 날이 온다 — 여기 하나만 둔다.
 *
 * **용도마다 소금이 다르다.** 열쇠는 `SESSION_SECRET` 에서 파생하는데, 용도가 달라도
 * 같은 열쇠를 쓰면 한쪽에서 새어 나온 봉투를 다른 쪽에 밀어 넣을 수 있다.
 * 새 필수 설정을 만들지 않으려고 `SESSION_SECRET` 을 재료로 쓰는 것이지,
 * 모든 비밀이 한 열쇠를 공유해도 된다는 뜻이 아니다.
 */

const KDF_INFO = 'aes-256-gcm/v1'

function aesKey(purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', loadConfig().SESSION_SECRET, Buffer.from(purpose), KDF_INFO, 32))
}

export function sealSecret(purpose: string, plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', aesKey(purpose), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
}

/** 못 읽으면 `null`. 부르는 쪽이 그 사실을 삼키지 않는다. */
export function openSecret(purpose: string, stored: string): string | null {
  const [version, iv, tag, body] = stored.split('.')
  if (version !== 'v1' || !iv || !tag || !body) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', aesKey(purpose), Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
