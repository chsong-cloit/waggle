---
name: epic-decompose
kind: skill
description: 에픽을 팀 문서 근거가 딸린 역할별 스토리 초안으로 분해한다
origin: waggle/builtin
priority_class: ceremony
params:
  epicId:
    type: string
    required: true
    label: 에픽 ID
    help: '분해할 에픽의 식별자입니다 (예: E-3).'
    placeholder: E-3
  targetRoles:
    type: array
    default: [backend, frontend, qa]
    label: 대상 역할
    help: '각 역할별로 스토리 초안을 생성합니다. 쉼표로 구분하세요.'
    placeholder: backend,frontend,qa
steps:
  - id: gather
    kind: step
    persona: analyst
    allowed_tools: [read_team_doc, search_similar_stories]

  - id: draft
    kind: fanout
    over: params.targetRoles
    as: role
    persona: "{role}"
    allowed_tools: [read_team_doc, create_draft_story]

  - id: check
    kind: verify
    rules: [every_draft_has_provenance, no_duplicate_titles]
    on_fail: retry_previous
    retry_limit: 1
    on_exhausted: abort

  - id: publish
    kind: approval
    action: attach_drafts_to_backlog
---

# 지시

## step:gather
에픽이 참조하는 팀 문서 절을 읽고 분해에 필요한 제약을 목록화한다.

## step:draft
배정된 역할(`{role}`) 관점의 스토리 초안만 만든다. **각 초안에 근거 절을 붙인다** —
근거 없는 초안은 verify 에서 걸린다.
