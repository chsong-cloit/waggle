/**
 * 에픽 «AI로 채우기»의 **칸 계약** — 무엇을 쓰고, 무엇은 쓰면 안 되는가.
 *
 * 예전에는 목표·범위·완료 조건을 각각 **따로** 호출했고, 세 프롬프트의 차이는 칸
 * 이름 한 단어뿐이었다. 근거 목록도 지시문도 같았으니 모델 입장에서는 같은 질문을
 * 세 번 받은 것이고, 답도 세 번 같았다 — 사용자가 적어 준 「…고도화합니다」 한
 * 줄이 어미만 바뀐 채 세 칸에 그대로 앉았다.
 *
 * 그래서 두 가지를 바꾼다. **한 번에 세 칸을 함께 내게 하고**(서로를 보고 쓰게
 * 된다), 칸마다 **못 쓰는 문장이 무엇인지**를 박아 둔다 — 옆 `split-prompt.ts` 가
 * 쪼개기에 하는 것과 같은 방식이다. 「고도화한다」는 목표가 아니다: 무엇이 얼마나
 * 달라졌는지를 아무도 잴 수 없기 때문이다.
 *
 * 덤으로 LLM 호출이 3회에서 1회로 준다 — 30초 기다리던 자리가 10초대가 된다.
 *
 * 인용 규칙(`CITE_RULE`)은 **받아서 싣는다.** 여기서 직접 가져오면 이 파일이 잎이
 * 아니게 되고, 스택 없이 도는 단위 테스트(`draft-guard.unit.ts`)가 못 읽는다 —
 * 규칙 자체는 `grounding` 에 하나로 남는다.
 */

export interface DraftField {
  key: string
  label: string
  /** 프롬프트에 그대로 실리는 한 줄. **금지 문장을 반드시 포함한다.** */
  rule: string
  /** 문장이 아니라 항목 배열로 받는 칸 — 완료 조건이 그렇다. */
  list?: boolean
}

/**
 * 칸별 계약.
 *
 * 완료 조건만 배열이다. 화면의 완료 조건은 체크박스 목록인데 예전에는 문자열 하나를
 * 받아 통째로 한 줄에 밀어 넣었고, 그래서 「…고도화되어야 한다」처럼 **아무도 체크할
 * 수 없는 항목**이 생겼다. 판정할 수 없는 줄은 전이 검증에서 영원히 안 끝난다.
 */
export const DRAFT_FIELDS: Record<string, DraftField> = {
  goal: {
    key: 'goal',
    label: '목표',
    rule:
      '- goal: 1~2문장. **무엇이 어떻게 달라지면 성공인가**를 쓰세요. 근거에 숫자·기간·빈도가 있으면 그대로 담고, 없으면 «무엇을 재서 판단할지» 한 가지를 적으세요.\n' +
      '  「개선한다」·「고도화한다」·「최적화한다」·「효율화한다」만 있는 문장은 목표가 아닙니다 — 달라진 것을 아무도 잴 수 없습니다.',
  },
  scope: {
    key: 'scope',
    label: '범위',
    rule:
      '- scope: 2~4문장. **손대는 것**과 **손대지 않는 것**을 나눠 쓰고, 「범위 밖:」으로 시작하는 문장을 반드시 한 줄 넣으세요.\n' +
      '  목표를 다시 쓰지 마세요 — 목표는 «왜 하는가»이고 범위는 «어디까지 하는가»입니다.',
  },
  dod: {
    key: 'dod',
    label: '완료 조건',
    list: true,
    rule:
      '- dod: 문자열 2~5개의 배열. 각 줄은 **누가 봐도 끝났는지 판정할 수 있는 결과**여야 합니다. 「~하면 ~가 보인다」·「~가 N초 안에 끝난다」처럼 쓰세요.\n' +
      '  「구현한다」·「테스트한다」·「확인한다」·「고도화되어야 한다」는 완료 조건이 아닙니다 — 끝났는지 판정할 수 없습니다.',
  },
}

/** 모델이 낼 JSON 의 모양 — 요청받은 칸만 싣는다. 안 물은 칸을 형식에 넣으면 채워 온다. */
function shapeOf(fields: DraftField[]): string {
  const parts = fields.map((f) =>
    f.list ? `"${f.key}":{"items":["...","..."],"cites":[1]}` : `"${f.key}":{"text":"...","cites":[1]}`,
  )
  return `{${parts.join(',')}}`
}

/** 한 번의 호출로 여러 칸을 함께 받는 프롬프트. */
export function draftPrompt(opts: {
  fields: DraftField[]
  epicTitle: string
  context: string
  /** `grounding.CITE_RULE` — 절을 싣는 모든 프롬프트가 같은 문장을 쓴다. */
  citeRule: string
  instruction?: string
}): string {
  const { fields, epicTitle, context, citeRule } = opts
  const said = opts.instruction?.trim()
  const names = fields.map((f) => `«${f.label}»`).join(' · ')

  return `다음 에픽의 ${names}을(를) **한 번에** 작성하세요.

${citeRule}
${
  said
    ? `\n사용자가 이 에픽에 대해 이렇게 적었습니다.\n"""${said}"""\n` +
      '이 문장을 **옮겨 쓰지 마세요.** 여기 적힌 뜻을 근거로 삼되 칸마다 다른 말을 쓰세요 — ' +
      '지시문을 그대로 되풀이한 칸은 버려집니다.\n'
    : ''
}
에픽 제목: ${epicTitle}

각 칸에 요구하는 것:
${fields.map((f) => f.rule).join('\n')}
- cites: 그 칸의 근거로 삼은 번호. 쓸 근거가 없으면 빈 배열로 두세요.

${names} 은(는) **서로 다른 것을 말해야 합니다** — 목표는 «무엇이 달라지는가», 범위는 «어디까지 하고 어디부터는 안 하는가», 완료 조건은 «무엇을 보면 끝났다고 하는가»입니다.
한 문장을 어미만 바꿔 여러 칸에 나눠 넣으면 그 칸들은 모두 버려집니다.
근거에 없는 기술 스택·일정·담당자·수치를 지어내지 마세요.

근거 목록:
${context}

JSON 만 출력하세요.
형식: ${shapeOf(fields)}`
}

/**
 * 칸 하나를 읽어 낸다 — 모델은 `{"text":"…","cites":[1]}` 로도, 문자열 하나로도,
 * (완료 조건이면) 배열 통째로도 낸다. 형식이 조금 어긋났다고 응답을 통째로 버리면
 * **나머지 칸까지 같이 죽는다.** 한 번만 부르는 대신 읽을 수 있는 모양은 다 읽는다.
 */
export function readFieldText(node: unknown): string {
  if (typeof node === 'string') return node.trim()
  if (node && typeof node === 'object' && typeof (node as { text?: unknown }).text === 'string') {
    return (node as { text: string }).text.trim()
  }
  return ''
}

/** 항목 배열 — `{"items":[…]}` · 배열 통째 · 줄바꿈으로 나눈 문자열 순으로 본다. */
export function readFieldItems(node: unknown): unknown {
  if (Array.isArray(node)) return node
  if (node && typeof node === 'object' && Array.isArray((node as { items?: unknown }).items)) {
    return (node as { items: unknown[] }).items
  }
  const text = readFieldText(node)
  // 「- 」·「1. 」 같은 목록 기호는 떼어 낸다 — 체크박스 앞에 또 붙으면 두 번 찍힌다.
  return text ? text.split('\n').map((l) => l.replace(/^[-*·•\d.)\s]+/, '').trim()) : []
}

/** 인용 번호. 칸이 배열로 오면 여기엔 없다 — 부르는 쪽이 최상위 `cites` 로 받쳐 준다. */
export function readFieldCites(node: unknown): unknown {
  if (node && typeof node === 'object' && !Array.isArray(node)) return (node as { cites?: unknown }).cites
  return undefined
}
