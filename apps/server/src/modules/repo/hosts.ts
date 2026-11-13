import type { RepoProvider } from '@waggle/contracts'
import type { RepoHost } from './host.js'
import type { RepoWriteHost } from './host-write.js'
import { github } from './github.js'
import { githubWrite } from './github-write.js'
import { gitlab } from './gitlab.js'
import { gitlabWrite } from './gitlab-write.js'

/** 호스트 이름 → 어댑터. 호스트를 더하면 여기 한 줄과 계약의 `RepoProvider` 를 고친다. */
const HOSTS: Record<RepoProvider, RepoHost> = { github, gitlab }
/** 쓰는 어댑터 — 「AI에게 맡기기」 만 쓴다(T-20). */
const WRITE_HOSTS: Record<RepoProvider, RepoWriteHost> = { github: githubWrite, gitlab: gitlabWrite }

export function hostFor(provider: string): RepoHost {
  const host = HOSTS[provider as RepoProvider]
  if (!host) throw new Error(`모르는 코드 저장소 호스트입니다. ${provider}`)
  return host
}

export function writeHostFor(provider: string): RepoWriteHost {
  const host = WRITE_HOSTS[provider as RepoProvider]
  if (!host) throw new Error(`모르는 코드 저장소 호스트입니다. ${provider}`)
  return host
}
