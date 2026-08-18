---
name: story-estimate
kind: skill
description: 유사 완료 스토리를 근거로 스토리 포인트를 제안한다
origin: waggle/builtin
persona: architect
priority_class: batch
params:
  workItemId:
    type: string
    required: true
    label: 작업 항목 ID
    help: '포인트를 제안할 스토리의 식별자입니다 (예: S-42).'
    placeholder: S-42
allowed_tools: [search_similar_stories, propose_estimate]
---

# 지시

1. `search_similar_stories` 로 같은 에픽·라벨을 가진 완료 스토리를 찾는다(AD-14 결정적 신호).
2. 포인트를 제안하고, 근거로 삼은 스토리를 provenance 에 담아 `propose_estimate` 를 호출한다.
3. 근거가 없으면 "근거 없음"을 명시한다 — 칩을 생략해 부재를 숨기지 않는다.
