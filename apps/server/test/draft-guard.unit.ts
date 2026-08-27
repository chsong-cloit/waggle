/**
 * 초안 되뱉기 단위 테스트 — 스택 없이 돈다.
 *
 * 여기서 지키는 것은 하나다: **AI 가 낸 초안이 사실은 내가 방금 적어 준 문장이면
 * 화면에 올라가지 않는다.** 이게 깨지면 사용자는 자기 문장을 자기 에픽에 옮겨 적고도
 * AI 가 써 준 줄 안다 — 근거 칩까지 정상으로 보이므로 구분할 방법이 없다.
 *
 * 임계는 취향이 아니라 **실제로 신고된 문장**으로 정했다. 그래서 그 문장들이
 * 그대로 표본으로 남아 있다 — 임계를 건드리면 여기서 먼저 깨진다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { echoesInstruction, tooSimilar } from '../src/modules/work/echo-guard.ts'
import { DRAFT_FIELDS, readFieldCites, readFieldItems, readFieldText } from '../src/modules/work/draft-prompt.ts'

/** 신고된 그 입력 — 세 칸이 어미만 바뀐 채 같은 문장으로 돌아왔다. */
const SAID = [
  '지금 무엇이 문제인가: 전체적인 프로세스를 개선하고, 실제 팀원들이 사용할 수 있도록 고도화합니다.',
].join('\n')

test('신고된 되뱉기 — 세 칸 모두 떨어진다', () => {
  for (const echoed of [
    '전체적인 프로세스를 개선하고, 실제 팀원들이 사용할 수 있도록 고도화합니다.',
    '전체적인 프로세스를 개선하고 실제 팀원들이 사용할 수 있도록 고도화합니다',
    '전체적인 프로세스가 개선되고, 실제 팀원들이 사용할 수 있게 고도화되어야 한다.',
  ]) {
    assert.equal(echoesInstruction(echoed, SAID), true, echoed)
  }
})

test('지시문에서 제대로 뽑아낸 답은 통과한다', () => {
  const said = [
    '지금 무엇이 문제인가: 검색이 3초 걸려서 결과를 보기 전에 나갑니다. 지난달 이탈이 40%였습니다.',
    '무엇을 바꾸려는가: 색인을 형태소 기반으로 바꿉니다. 검색 화면 자체는 손대지 않습니다.',
  ].join('\n')

  assert.equal(
    echoesInstruction('검색 응답이 3초에서 0.5초로 줄어 결과를 보기 전에 나가는 사람이 20% 아래가 된다.', said),
    false,
  )
  assert.equal(
    echoesInstruction('색인과 질의 파서를 손본다. 범위 밖: 검색 결과 화면과 랭킹 규칙은 건드리지 않는다.', said),
    false,
  )
})

test('라벨을 단 줄에서도 알맹이 베끼기를 잡는다', () => {
  // 라벨을 붙인 채로만 재면 그 글자들이 유사도를 희석시켜 통과한다 — 실제로 그랬다.
  const said = '무엇이 되면 끝인가: 팀원 모두가 매일 이 도구로 하루를 시작할 수 있어야 합니다.'
  assert.equal(echoesInstruction('팀원 모두가 매일 이 도구로 하루를 시작할 수 있어야 한다.', said), true)
})

test('칸끼리 베끼는 것도 되뱉기다', () => {
  const goal = '검색 응답이 3초에서 0.5초로 줄어 결과를 보기 전에 나가는 사람이 20% 아래가 된다.'
  assert.equal(tooSimilar(goal, '검색 응답이 3초에서 0.5초로 줄어들어 결과를 보기 전에 나가는 사람이 20% 아래로 내려간다.'), true)
  assert.equal(tooSimilar(goal, '색인을 형태소 기반으로 바꾸고 질의 파서를 손본다. 범위 밖: 결과 화면은 건드리지 않는다.'), false)
})

test('짧은 문장은 판정하지 않는다 — 우연히도 닮는다', () => {
  assert.equal(tooSimilar('색인 교체', '색인 교체'), false)
  assert.equal(echoesInstruction('끝', '무엇이 되면 끝인가: 검색이 빨라지면 끝입니다.'), false)
})

test('지시문이 비면 아무것도 떨어뜨리지 않는다', () => {
  assert.equal(echoesInstruction('무슨 말이든', ''), false)
  assert.equal(echoesInstruction('무슨 말이든', '   \n  '), false)
})

/*
  모델이 형식을 조금 어긋나게 내도 **나머지 칸까지 같이 죽지는 않는다.**
  한 번만 부르기 때문에, 한 칸의 모양이 다르다고 응답을 통째로 버리면 세 칸이 날아간다.
*/
test('칸 하나를 여러 모양으로 읽는다', () => {
  assert.equal(readFieldText({ text: ' 가 ', cites: [1] }), '가')
  assert.equal(readFieldText('가'), '가')
  assert.equal(readFieldText({ items: ['가'] }), '')

  assert.deepEqual(readFieldItems({ items: ['가', '나'] }), ['가', '나'])
  assert.deepEqual(readFieldItems(['가', '나']), ['가', '나'])
  assert.deepEqual(readFieldItems({ text: '- 가\n- 나' }), ['가', '나'])
  assert.deepEqual(readFieldItems({ text: '1. 가\n2. 나' }), ['가', '나'])

  assert.deepEqual(readFieldCites({ text: '가', cites: [1, 2] }), [1, 2])
  assert.equal(readFieldCites(['가']), undefined)
})

test('칸 계약은 금지 문장을 프롬프트에 싣는다', () => {
  // 「무엇을 쓰라」만 있고 「무엇은 못 쓴다」가 없으면 모델은 늘 안전한 동어반복으로 간다.
  assert.match(DRAFT_FIELDS.goal.rule, /고도화한다/)
  assert.match(DRAFT_FIELDS.scope.rule, /범위 밖/)
  assert.match(DRAFT_FIELDS.dod.rule, /구현한다/)
  assert.equal(DRAFT_FIELDS.dod.list, true)
  assert.ok(!DRAFT_FIELDS.goal.list)
})
