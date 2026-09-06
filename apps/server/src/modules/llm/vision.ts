import { loadConfig } from '../../config.js'

/**
 * 이미지를 모델에 싣는 일.
 *
 * 왜 따로 두나
 * ────────────
 * 이 저장소의 AI 호출은 지금까지 **글자만** 보냈다(`content` 가 문자열). 이미지는 이미
 * 시스템 안에 들어와 있었는데 — 이슈 첨부, 클립보드로 붙인 스크린샷, 격리 실행이 만든
 * 그래프 — 모델만 못 봤다. 자기가 그린 그래프의 축이 잘려도 몰랐다.
 *
 * 여기서 세 가지를 한 자리에 모은다: **실을 수 있는가 · 어떤 모양으로 · 얼마나 먹는가.**
 * 흩어 두면 부르는 자리마다 다르게 판단하고, 어느 자리가 이미지를 빠뜨렸는지 알 수 없게 된다.
 *
 * 못 싣는 모델일 때 **기능을 끄지 않는다.** 이미지는 첨부로 남고 글자만 간다 —
 * 이 제품의 규칙이 「끄는 대신 낮춘다」이기 때문이다(NFR-4).
 */

/** 모델에 실을 한 장. `label` 은 사람에게 보일 이름이고 근거 표기에도 쓴다. */
export interface VisionImage {
  mimeType: string
  data: Buffer
  label: string
  /** 근거를 되짚을 수 있게 — 어디서 온 그림인가. */
  sourceKind: 'attachment' | 'artifact' | 'file'
  sourceId: string
  /**
   * 내용 해시. **원본 행이 지워져도 근거가 이 그림을 다시 찾게 하는 열쇠다**
   * (`imageGroundRef`). 아직 옮기지 않은 옛 첨부는 없을 수 있어 선택 항목이다.
   */
  sourceSha?: string | null
}

/**
 * 모델이 실제로 읽는 형식만 보낸다.
 *
 * SVG 와 PDF 는 뺀다 — 그림처럼 보이지만 모델 쪽에서는 대개 거절되거나 조용히 무시된다.
 * 「보냈는데 못 봤다」가 제일 나쁜 결과다: 사람은 모델이 봤다고 믿고 답을 읽는다.
 */
const RENDERABLE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export function isRenderableImage(mimeType: string): boolean {
  return RENDERABLE.has(mimeType.split(';')[0].trim().toLowerCase())
}

/**
 * 이미지 한 장이 맥락을 얼마나 먹는지 **넉넉히** 잡는다.
 *
 * 정확한 값은 모델마다 다르고(타일 개수·해상도) 헤더를 뜯어야 알 수 있다. 여기서는
 * 크기에서 어림한다 — **적게 잡는 쪽이 위험**하기 때문이다. 적게 잡으면 「들어갈 줄
 * 알았는데 창이 넘쳐」 요청이 통째로 거부되고, 사람에게는 이유 없는 실패로 보인다.
 */
export function estimateImageTokens(image: { data: Buffer }): number {
  const kb = image.data.length / 1024
  return Math.ceil(1_100 + kb * 2.5)
}

/**
 * OpenAI 호환 `content` 배열을 만든다.
 *
 * 글이 먼저 오고 그림이 뒤에 붙는다 — 「무엇을 보라는 것인지」를 읽은 다음에 보게 하려는 것이다.
 * 각 그림 앞에 이름을 한 줄 붙인다. 여러 장일 때 모델이 「두 번째 그림」을 가리킬 수 있어야
 * 사람이 그 답을 검증할 수 있다.
 */
export function toContentParts(text: string, images: VisionImage[]): unknown[] {
  const parts: unknown[] = [{ type: 'text', text }]
  for (const img of images) {
    parts.push({ type: 'text', text: `[이미지: ${img.label}]` })
    parts.push({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType};base64,${img.data.toString('base64')}` },
    })
  }
  return parts
}

/* ── 실을 수 있는 모델인가 ───────────────────────────────────────────── */

/**
 * 1×1 투명 PNG. 판정용이라 내용은 아무 의미가 없다.
 * 진짜 그림으로 떠보면 토큰을 쓰고 시간이 걸린다 — 여기서 알고 싶은 것은
 * 「이 모델이 `image_url` 이라는 조각을 거절하는가」 하나뿐이다.
 */
const PROBE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** 판정 결과를 들고 있는다. 모델을 바꿨을 때 언젠가는 다시 물어보도록 유효 기간을 둔다. */
let cached: { value: boolean; at: number } | null = null
const CACHE_MS = 10 * 60 * 1000

/** 시험 삼아 물어보는 중인 것 — 동시에 여러 요청이 오면 한 번만 물어본다. */
let inFlight: Promise<boolean> | null = null

/**
 * 이 모델에 이미지를 실을 수 있는가.
 *
 * `on` · `off` 면 사람이 못 박은 값을 그대로 쓴다. `auto` 면 **한 번 떠본다** —
 * `/v1/models` 는 이미지 지원 여부를 알려 주지 않는 서버가 많아서, 답을 지어내는 대신
 * 실제로 작은 요청을 보내 거절당하는지 본다.
 *
 * 판정에 실패하면 «못 싣는다»로 본다. 「될 것 같다」로 두면 진짜 요청이 실패하고,
 * 그 실패는 사람이 큰 그림을 붙인 다음에 온다.
 */
export async function visionAvailable(apiKey: string): Promise<boolean> {
  const config = loadConfig()
  if (config.LLM_VISION === 'off') return false
  if (config.LLM_VISION === 'on') return true

  const now = Date.now()
  if (cached && now - cached.at < CACHE_MS) return cached.value
  if (inFlight) return inFlight

  inFlight = probe(apiKey)
    .then((value) => {
      cached = { value, at: Date.now() }
      return value
    })
    .catch(() => {
      cached = { value: false, at: Date.now() }
      return false
    })
    .finally(() => { inFlight = null })

  return inFlight
}

async function probe(apiKey: string): Promise<boolean> {
  const config = loadConfig()
  const res = await fetch(`${config.LLM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: config.LLM_MODEL_TEXT,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${PROBE_PNG}` } },
          ],
        },
      ],
      max_tokens: 1,
    }),
    signal: AbortSignal.timeout(10_000),
  })
  // 400·422 는 「이런 조각은 모른다」는 뜻이다. 500 은 서버 사정이라 판정이 아니지만,
  // 판정을 못 했으면 못 싣는 쪽으로 본다 — 위 주석의 이유와 같다.
  return res.ok
}

/** 시험용 — 판정을 잊게 한다. */
export function resetVisionCache(): void {
  cached = null
}
