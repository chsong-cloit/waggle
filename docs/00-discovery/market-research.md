---
title: Waggle 시장·경쟁 리서치 (Market/Competitive Research)
status: complete
created: 2026-08-15
updated: 2026-08-15
inputs:
  - ../01-product/PRD.md (§1 비전, §4 기능, §9 Why Now)
  - ./brainstorm-intent.md
method: 웹 검색 기반 경쟁 지형 조사 (2026-08 기준). 출처 URL은 각 절 하단에 표기.
consumer: PRD §9 보강 (문서 말미 "PRD §9 교체용 요약" 절 참조)
---

# Waggle 시장·경쟁 리서치

> 조사 시점: 2026년 8월. Waggle의 5개 경쟁 영역별로 대표 제품의 현재 상태를 확인하고, Waggle과의 중첩/차별점 및 PRD §9 반영 시사점을 정리했습니다.

## 요약 (Executive Summary)

- **"AI가 에픽/스토리를 분해한다"는 이미 포화 상태입니다.** Linear·Jira(Rovo)·Shortcut(Korey)·Notion 모두 2026년 현재 에픽 분해·스프린트 계획 AI를 출시했거나 GA했습니다. Waggle이 이 기능만으로는 차별화할 수 없습니다.
- **반면 "승인 게이트를 거친 팀 문서만 팀원 개인 AI에 MCP로 배포"라는 유통망 모델은 여전히 완제품이 없습니다.** 가장 근접한 것은 GitHub Copilot Spaces(단, Copilot 생태계 종속)와 Packmind(단, 코딩 표준/룰에 한정)이며, "PRD·아키텍처·스토리 문서의 승인 순환 + MCP 배포 + 스토리별 컨텍스트 번들"을 통합한 제품은 확인되지 않았습니다.
- **가장 위협적인 대체재는 (1) Atlassian Rovo + Remote MCP 서버 조합, (2) Linear 에이전트 플랫폼, (3) 셀프호스트 진영의 Plane AI**입니다. 셋 다 Waggle의 개별 조각을 이미 갖고 있고, 통합 방향으로 진화 중입니다.
- **AI 네이티브 PM 단독 스타트업의 생존성은 검증 실패 사례가 있습니다.** Height(자율 PM 도구, $18.3M 투자)는 2025년 9월 서비스를 종료했습니다. "보드 대체"가 아니라 "컨텍스트 유통망"을 본질로 삼은 PRD의 프레이밍이 시장 근거로도 옳습니다.
- **기술 전제는 모두 성숙했습니다.** MCP는 사실상 표준(Atlassian·Glean·Guru·Sourcegraph 전부 채택), vLLM은 온프레미스 서빙의 사실상 표준, CRDT(Automerge 3.0/Yjs)는 프로덕션급, AGENTS.md/Agent Skills는 업계 공통 포맷이 되었습니다. "지금이 적기"라는 §9 주장은 유효하되, 같은 이유로 진입 장벽도 낮아졌습니다.

---

## 영역 1. AI 네이티브 프로젝트 관리 / 스프린트 도구

### 경쟁 지형 (2026-08 현재)

| 제품 | AI 분해/계획 수준 | 팀 문서 → AI 컨텍스트 유통 | 셀프호스트 |
|---|---|---|---|
| **Linear** | 에픽→태스크 분해, Triage Intelligence, Loops(반복 에이전트 워크플로), 로드맵상 Linear Coding Agent까지. 2026-03 CEO가 "Issue tracking is dead" 선언, Agent/Skills/Automations 플랫폼화. 엔터프라이즈 워크스페이스 75%에 에이전트 설치, 신규 이슈의 25%가 에이전트 생성 | 자체 워크스페이스 컨텍스트(로드맵·이슈·코드)에 grounding. 단, 외부 개인 AI 도구로의 문서 배포 개념은 없음 | 불가 (SaaS 전용) |
| **Atlassian Jira + Rovo** | AI Work Breakdown(에픽→서브태스크, Jira Plans), Rovo Chat 캔버스에서 목표 서술→워크아이템 분해 제안(2026-05), Sprint Planning Agent·Work Readiness Checker·회고 준비 에이전트 등 Rovo Agents GA(Team '26) | **Remote MCP 서버 GA(2026-02, Claude 첫 파트너)** — Jira/Confluence 데이터를 Claude·Cursor 등에서 조회/작성. 단, "승인된 문서만 배포"라는 게이트 개념은 없고 권한 모델 그대로 노출 | Data Center는 축소 기조, Rovo/MCP는 Cloud 전용 |
| **Notion 3.x** | 3.0(2025-09)부터 자율 에이전트(20분+ 멀티스텝), 3.3(2026-02) Custom Agents(스케줄/트리거 팀 봇), 2026-05 개발자 플랫폼(호스티드 코드+에이전트 허브). 프로젝트 계획 수립·태스크 배정 가능 | 워크스페이스 내부 컨텍스트 + 커넥터(Slack·Salesforce 등). 외부 AI 도구로의 배포 없음 | 불가 |
| **Shortcut + Korey** | Korey(AI PM 에이전트): 아이디어→수용 기준 딸린 스토리/스펙 변환, 스프린트 리스크 플래그, 2026-06부터 "AI 오케스트레이션 에이전트" 포지셔닝. GitHub·Cursor 커넥터 라이브 | PM·코드리뷰·팀 대화 컨텍스트 종합. 배포 모델 아님 | 불가 |
| **Monday.com** | 자동화·상태 업데이트 중심의 보조적 AI. 분해 AI는 비핵심 | 없음 | 불가 |
| **Height** | "자율 PM 도구" 표방(AI 버그 트리아지·백로그 정리·스펙 자동 갱신) — **2025-09-24 서비스 종료** ($18.3M 투자 후) | — | — |
| **Plane** (오픈소스) | Plane AI가 2026-03-03부터 셀프호스트에 클라우드 동등 제공. BYOK(OpenAI/Anthropic 키) 구조, 프로젝트/사이클 컨텍스트 인지, 기존 권한 모델 준수 | 제품 내 AI에 컨텍스트 제공. 외부 개인 AI로의 배포 없음 | **가능 (AGPL CE + 유료 셀프호스트, air-gapped 지원)** |
| **Huly** (오픈소스) | Linear+Jira+Slack+Notion 통합 대체. MetaBrain 지식 계층 위 AI는 "future work", 현재는 회의 전사 수준 | 없음 | 가능 (EPL-2.0, Docker Compose) |
| **OpenProject** (오픈소스) | 내장 AI 없음. v17.2(2026-03)에서 MCP 서버를 Enterprise 애드온으로 도입 | MCP로 자사 데이터 노출 시작 | 가능 (GPLv3) |

### Waggle과의 중첩 / 차별점

- **중첩(포화)**: AI 에픽/스토리 분해(FR-7), AI 추정 보조(FR-8), 스프린트 요약/회고 준비, 신호 기반 상태 관리(FR-10)는 Linear·Rovo·Korey가 모두 제공하거나 로드맵에 있습니다. "Jira가 AI를 못 한다"는 전제는 2026년 현재 사실이 아닙니다 — Jira는 이제 "Project Management for the AI Era"를 표어로 걸고 있습니다.
- **차별(유효)**: ① 위 제품 어느 것도 "팀이 승인한 방법론 문서가 팀원 각자의 로컬 AI 도구에 흐른다"는 유통 모델이 없습니다(Atlassian MCP는 게이트 없는 원본 데이터 노출). ② 셀프호스트 + AI 네이티브 + 사내 LLM 전용 조합은 Plane AI(BYOK, 단 외부 API 지향)를 제외하면 사실상 공백입니다 — Plane조차 사내 vLLM이 아닌 OpenAI/Anthropic 키를 전제합니다. ③ 파티모드(다중 역할 에이전트 토론)는 어떤 PM 도구에도 없습니다(영역 3·아래 참조).
- **경고 신호**: Height의 폐업은 "AI 네이티브 보드" 단독으로는 Linear/Jira의 중력을 못 이긴다는 실증입니다. Waggle의 보드(L2)는 유통망(L1)의 소비자로 위치시킨 PRD 구조가 방어 논리로 옳습니다.

**출처**: [Linear AI 2026](https://aiagentsquare.com/agents/linear-ai) · [Linear "Issue tracking is dead"](https://www.idlen.io/news/linear-agent-issue-tracking-dead-ai-agents-product-management/) · [Linear Review 2026](https://utilo.io/blog/linear-review-2026-project-management) · [Jira 공식](https://www.atlassian.com/software/jira) · [Atlassian AI 리뷰 2026](https://www.eesel.ai/blog/atlassian-brings-an-ai-assistant-to-jira-and-confluence) · [AI Sprint Planning Tools 비교](https://www.augmentcode.com/tools/ai-sprint-planning-tools-jira-linear-github) · [Notion 3.3 Custom Agents](https://www.notion.com/releases/2026-02-24) · [Notion 개발자 플랫폼 (TechCrunch)](https://techcrunch.com/2026/05/13/notion-just-turned-its-workspace-into-a-hub-for-ai-agents/) · [Shortcut Korey](https://www.shortcut.com/blog/introducing-korey-shortcuts-ai-product-manager) · [Korey 리서치 노트](https://rywalker.com/research/korey) · [Height 폐업](https://alternativeto.net/news/2025/3/height-project-management-tool-to-shut-down-by-september-2025/) · [Height 폐업 상세](https://www.creativerly.com/height-app-is-shutting-down/) · [Plane AI 셀프호스트](https://plane.so/blog/plane-ai-is-coming-to-self-hosted-deployments) · [셀프호스트 Jira 대안 11선](https://plane.so/blog/11-jira-alternatives-you-can-self-host-in-2026) · [Huly](https://openalternative.co/huly) · [OpenProject vs Jira (INNOQ)](https://www.innoq.com/en/blog/2026/06/openproject-besser-als-jira/)

---

## 영역 2. 팀 공유 AI 컨텍스트 / 지식 인프라

### 경쟁 지형

- **GitHub Copilot Spaces** (GA): 팀이 큐레이션한 소스(파일·리포·PR·업로드·지침)를 "Space"로 묶어 조직 구성원에게 공유(admin/editor/viewer 권한). 기존 Copilot knowledge bases는 2025-11-01 폐지되고 Spaces로 전환. **"팀의 집단 두뇌를 Copilot에 고정"이라는 문구 그대로, Waggle L1과 개념적으로 가장 가까운 대기업 제품**입니다. 단, Copilot 생태계 전용이고, 승인 게이트(문서 상태 전이)나 스토리별 번들 개념은 없습니다.
- **Glean** ($7.2B 밸류에이션, ARR $200M): 권한 인지 지식 그래프 + 15개 이상 LLM 지원 + **자체 MCP 서버/MCP Gateway로 IDE·AI 챗에 기업 컨텍스트 공급**. "AI가 일하는 곳에 회사 컨텍스트를 가져간다"는 방향이 Waggle L1과 정면으로 겹칩니다. 차이: Glean은 *색인·검색* 모델(존재하는 모든 문서를 권한 내 검색)이고, Waggle은 *승인·배포* 모델(합의된 문서만 유통)입니다. Glean에는 "이 문서가 팀의 합의본"이라는 등급 개념이 없습니다.
- **Guru**: "검증된 지식(Verified Answers)"이 핵심 — 문서 검증 워크플로 + 소유자 재검증 주기 + 2026년 Federated Search·Slack MCP 통합. **"검증 게이트를 거친 지식만 신뢰"라는 철학이 Waggle의 컨텍스트 계약(FR-2)과 동형**입니다. 단, 대상이 사내 위키/CS 지식이지 개발 방법론 문서·스토리 번들이 아니고, 개발자 로컬 AI 도구로의 배포 모델이 아닙니다.
- **Sourcegraph** (7.0, 2026-02): "개발자와 AI 에이전트 모두를 위한 공유 인텔리전스 계층" 포지셔닝. 코드 그래프 컨텍스트를 Amp(자사 에이전트) 또는 MCP 서버로 Claude Code·Codex 등에 공급. Deep Search로 자연어 코드 탐색. **코드 컨텍스트에서는 Waggle 번들(FR-4)의 "코드 경로" 부분을 압도**하지만, 문서·계획 컨텍스트는 다루지 않습니다.
- **Packmind** (OSS + 상용): 코딩 표준/룰을 버전 관리된 표준으로 정의하고 **각 에이전트가 기대하는 포맷 그대로(Cursor rules, CLAUDE.md 등) 배포 + 드리프트 감지 + 거버넌스**. "governed context — versioned standards, cross-agent distribution"이라는 표현 그대로 Waggle L1의 축소판(코딩 표준 한정)입니다.
- **MCP 레지스트리 생태계**: 공식 modelcontextprotocol/registry(커뮤니티), Smithery(7,000+ 서버), Azure API Center(조직 내 MCP 카탈로그), 엔터프라이즈 사설 레지스트리/허용목록 패턴이 정착. 기업들이 "검토된 MCP 서버만 사내 배포"하는 관행이 이미 형성 — Waggle 컨텍스트 서버가 이 관행에 얹히기 좋은 환경입니다.
- **Claude Code 조직 배포 체계**: Team/Enterprise 플랜에서 스킬 프로비저닝·플러그인 마켓플레이스·managed settings로 조직 전체에 승인된 스킬/플러그인/MCP 서버를 중앙 배포. **"조직이 승인한 컨텍스트 자산을 구성원 AI에 배포"라는 Waggle의 핵심 동작이 개별 벤더 수준에서 이미 구현되고 있습니다** — 단, Claude 생태계 전용이고 문서 승인 순환·워크아이템 연동은 없습니다.
- **AGENTS.md / Agent Skills 표준화**: AGENTS.md는 Linux Foundation 산하 Agentic AI Foundation이 관장하는 사실상 표준(Claude Code·Codex·Cursor·Copilot·Gemini CLI 등이 네이티브 지원). Anthropic의 Agent Skills 포맷(2025-12)도 수주 내 OpenAI·Google·GitHub·Cursor가 채택. **팀 컨텍스트의 "파일 포맷" 계층은 표준화가 끝났고, 비어 있는 것은 그 위의 승인·배포·순환 계층**입니다.

### Waggle과의 중첩 / 차별점

- **중첩**: "기업 컨텍스트를 MCP로 개인 AI에 공급"은 Glean·Sourcegraph·Atlassian·Guru가 모두 하고 있습니다. MCP 컨텍스트 서버(FR-3) 자체는 차별점이 아니라 입장권입니다.
- **차별(실제로 빈 곳)**: ① **승인 게이트(컨텍스트 계약, FR-2)** — Guru의 검증 개념이 유일한 유사물이나 개발 문서 도메인이 아님. ② **스토리별 컨텍스트 번들(FR-4)** — 문서 조각+코드 경로+유사 스토리+수용 기준을 워크아이템 단위로 패키징하는 제품은 확인 안 됨(Copilot Spaces는 수동 큐레이션, Sourcegraph는 코드만). ③ **개인 문서→팀 문서 승격 순환(FR-5)** — 어떤 제품에도 없음. ④ **완전 사내(vLLM) 폐쇄 운영** — Glean·Guru·Copilot은 SaaS.
- **리스크**: 이 영역은 자본이 가장 몰린 곳입니다. Glean이 "승인된 컨텍스트 등급" 기능 하나를 추가하거나, GitHub이 Spaces를 MCP로 개방하면 차별점 ①②가 빠르게 잠식될 수 있습니다.

**출처**: [Copilot Spaces 소개](https://github.blog/ai-and-ml/github-copilot/github-copilot-spaces-bring-the-right-context-to-every-suggestion/) · [Copilot Spaces 문서](https://docs.github.com/en/copilot/concepts/context/spaces) · [knowledge bases→Spaces 전환](https://github.blog/changelog/2025-10-17-copilot-knowledge-bases-can-now-be-converted-to-copilot-spaces/) · [Glean ARR $200M](https://futurumgroup.com/insights/glean-doubles-arr-to-200m-can-its-knowledge-graph-beat-copilot/) · [Glean MCP Gateway](https://www.glean.com/blog/introducing-glean-mcp-gateway) · [Glean MCP 서버](https://www.glean.com/blog/mcp-servers-septdrop-2025) · [Guru 릴리스 노트 2026](https://help.getguru.com/docs/guru-release-notes) · [Guru vs Glean 2026](https://techplustrends.com/guru-vs-glean-2026-enterprise-ai-knowledge-tools/) · [Sourcegraph Agentic Coding 2026](https://sourcegraph.com/blog/agentic-coding) · [Sourcegraph Context Engineering](https://sourcegraph.com/blog/context-engineering) · [Packmind](https://packmind.com/) · [Packmind 컨텍스트 엔지니어링 도구 비교](https://packmind.com/context-engineering-ai-coding/best-context-engineering-tools/) · [MCP 레지스트리 비교 (TrueFoundry)](https://www.truefoundry.com/blog/best-mcp-registries) · [엔터프라이즈 MCP 레지스트리 (InfoWorld)](https://www.infoworld.com/article/4145014/how-to-build-an-enterprise-grade-mcp-registry.html) · [공식 MCP Registry](https://github.com/modelcontextprotocol/registry) · [Claude 조직 스킬 프로비저닝](https://support.claude.com/en/articles/13119606-provision-and-manage-skills-for-your-organization) · [Claude 조직 플러그인 관리](https://support.claude.com/en/articles/13837433-manage-plugins-for-your-organization) · [AGENTS.md 가이드](https://devtk.ai/en/blog/what-is-agents-md-guide/) · [Stack Overflow: AI 공유 코딩 가이드라인](https://stackoverflow.blog/2026/03/26/coding-guidelines-for-ai-agents-and-people-too/) · [Atlassian Remote MCP GA](https://www.mindstudio.ai/blog/atlassian-mcp-server-ga-claude-reads-writes-jira-confluence-compass-oauth)

---

## 영역 3. 문서 주도 AI 개발 방법론의 도구화 (Spec-Driven Development)

### 경쟁 지형

- **GitHub Spec Kit**: 커뮤니티 최대 채택 OSS(93,000+ 스타, v0.8.7 2026-05). Python CLI로 30+ 에이전트 지원. constitution→spec→plan→tasks 흐름. **개인/리포 단위 도구** — 팀 서버·승인·배포 개념 없음.
- **AWS Kiro**: 2026-05-07 GA. VS Code 포크 IDE에 스펙 주도 개발 내장(요구사항 EARS 표기→설계→태스크). Bedrock 경유 Claude 모델. $20~$200/월 크레딧제, 팀 플랜은 AWS 엔터프라이즈 ID 연동. **IDE 안의 개인 워크플로**이지 팀 문서 운영 플랫폼이 아닙니다.
- **BMAD-METHOD**: 12+ 역할 에이전트(Analyst·PM·Architect·SM·Dev·QA…)로 애자일 팀 전체를 시뮬레이션하는 가장 야심적인 OSS 프레임워크. 2026년 SDD 비교 기사들의 단골 1군. **그러나 여전히 "개인이 자기 리포에 설치하는 프레임워크"이며, 팀원 간 문서 합의·배포·순환을 관장하는 서버 제품은 없습니다.**
- **기타**: OpenSpec, GSD 등 경량 SDD 프레임워크 다수. 업계 전반에서 SDD는 "바이브코딩의 실패 모드에 대한 응답"으로 정착 — 초기 도입 보고 기준 비자명 태스크의 AI 1차 성공률 3~10배 주장.
- **시장 신호**: SDD 도구 비교 콘텐츠가 2026년 상반기에 폭증(MarkTechPost, Augment Code, dev.to, Medium 다수). 방법론 자체는 주류화됐지만, 모든 도구가 개인·리포 스코프에 머물러 있습니다.

### Waggle과의 중첩 / 차별점

- **중첩**: 방법론 문서 생성 자체(PRD·아키텍처·스토리 작성)는 BMAD/Kiro/Spec Kit이 이미 잘합니다. Waggle이 문서 *생성*을 재발명할 필요는 없습니다.
- **차별(가장 확실한 공백)**: **"팀이 SDD 문서를 합의·승인·배포·순환시키는 운영 계층"은 제품이 없습니다.** SDD 커뮤니티의 알려진 고통(스펙 드리프트, 팀원 간 스펙 불일치, 스펙과 보드의 이중 관리)이 Waggle의 존재 이유와 정확히 일치합니다. Waggle은 "BMAD류 방법론의 팀 운영체제"로 포지셔닝할 수 있고, 이것이 5개 영역 통틀어 가장 비어 있는 자리입니다.
- **파티모드 관련**: BMAD의 역할 에이전트·party-mode는 개인 세션 안의 시뮬레이션입니다. 이를 *팀 의식(킥오프·플래닝 포커·회고)에 실데이터를 주입해 내장*한 제품은 확인되지 않았습니다(영역 1의 Parabol은 AI 퍼실리테이터·그루핑 수준이지 다중 역할 에이전트 토론이 아님).

**출처**: [9 Best SDD Tools 2026 (MarkTechPost)](https://www.marktechpost.com/2026/05/08/9-best-ai-tools-for-spec-driven-development-in-2026-kiro-bmad-gsd-and-more-compare/) · [SDD Definitive Guide 2026](https://www.thebcms.com/blog/spec-driven-development/) · [BMAD vs Spec Kit vs OpenSpec](https://dev.to/willtorber/spec-kit-vs-bmad-vs-openspec-choosing-an-sdd-framework-in-2026-d3j) · [Kiro/Spec Kit/BMAD 종합 가이드](https://medium.com/@visrow/comprehensive-guide-to-spec-driven-development-kiro-github-spec-kit-and-bmad-method-5d28ff61b9b1) · [Kiro GA·가격](https://pingax.com/kiro-aws-launch-announcement/) · [Kiro 리뷰 2026](https://aiagentsquare.com/agents/kiro) · [Augment Code SDD 도구](https://www.augmentcode.com/tools/best-spec-driven-development-tools) · [Parabol 2026](https://www.teamretro.com/blog/best-planning-poker-tools-for-agile-teams/) · [TeleRetro 회고 도구 2026](https://www.teleretro.com/resources/best-retrospective-tools)

---

## 영역 4. 로컬-퍼스트 / P2P 협업 인프라 (CRDT 생태계)

### 2026년 성숙도

- **Automerge 3.0** (2025-05): Rust 코어로 메모리 약 10배 절감, 대형 문서의 브라우저 사용이 실용화. 문서 수준 CRDT의 표준으로 평가되며 undo/redo·브랜칭·머지 지원 — **Waggle의 "문서 버전 관리 + 승인 머지" 의미론과 잘 맞는 축**입니다.
- **Yjs**: 주간 다운로드 약 92만으로 실시간 텍스트 편집의 프로덕션 기본값(Tiptap·BlockNote 등 바인딩 생태계 최대). **Loro** 등 신생 라이브러리도 성장.
- **동기화 엔진**: ElectricSQL은 "Electric Next"로 피벗해 Postgres→클라이언트 스트리밍(서버 중심) 모델, PowerSync는 RN/Flutter/Web/Kotlin 네이티브 SDK 제공. cr-sqlite, Zero(purpose-built), Apple CloudKit CRDT 등 플랫폼 수준 지원까지 등장.
- **Jazz**: 협업 데이터 구조를 앱의 기반으로 삼는 opinionated 프레임워크. 실시간 협업이 핵심인 앱에 적합하다는 평가.
- **업계 평가**: 2026년 현재 "로컬-퍼스트는 연구 이상(理想)에서 실전 아키텍처로 전환 완료, 프로덕션급 신뢰로 구축 가능"이 중론입니다.

### Waggle과의 중첩 / 현실성 판단

- **경쟁 제품 관점**: 이 영역은 Waggle의 경쟁자가 아니라 부품 공급처입니다. 로컬-퍼스트를 전면에 내세운 *팀 개발 협업 플랫폼*은 아직 없습니다(Huly가 부분적으로 유사 지향이나 CRDT 메시·오프라인 배포 모델은 아님).
- **hybrid 메시(FR-20) 현실성**: 성숙한 생태계 기준으로 "중앙 서버 + 피어 복제 선택형" 구조는 기술적으로 현실적입니다. 실제 업계 관행도 순수 P2P가 아니라 중앙 릴레이/싱크 서버를 둔 hybrid가 지배적이므로, PRD의 "풀 P2P 전용화 안 함(Won't)" 결정은 생태계 방향과 일치합니다.
- **차별 가치**: 온프레미스·보안 민감 조직에서 "컨텍스트 서버 장애 시에도 마지막 승인본으로 동작"(NFR-4)하는 저하 동작은 SaaS 경쟁자(Glean·Copilot·Atlassian)가 구조적으로 제공하기 어려운 속성입니다. 다만 v1.x로 미룬 결정(MVP 제외)은 리스크 관리상 옳습니다 — CRDT 메시는 차별화 요소이지 초기 채택 사유가 아닙니다.

**출처**: [Yjs vs Automerge vs Loro 2026](https://www.pkgpulse.com/guides/yjs-vs-automerge-vs-loro-crdt-libraries-2026) · [Local-First Software 2026 (Verity Research)](https://verity.salient.community/research/local-first-software-in-2026.html) · [Local-First 원칙·패턴·기술](https://wal.sh/research/local-first) · [Local-First 개발자 가이드](https://www.alexcloudstar.com/blog/local-first-software-developer-guide-2026/) · [로컬-퍼스트 SaaS 가이드](https://www.buildmvpfast.com/blog/local-first-software-saas-rxdb-pouchdb-sync-2026)

---

## 영역 5. 사내 / 셀프호스트 LLM 플랫폼

### 경쟁 지형

- **vLLM**: 2026년 온프레미스 LLM 서빙의 사실상 표준(PagedAttention·연속 배칭으로 나이브 서빙 대비 2~4배 처리량). 업계 초점이 2025년 "토큰 처리량"에서 2026년 "운영 효율·데이터 주권"으로 이동. 표준 아키텍처 = vLLM + OpenAI 호환 게이트웨이(SSO·사용자별 감사 로깅) + 선택적 RAG + 모니터링. **Waggle의 "사내 vLLM만 호출" 전제(NFR-1)는 업계 표준 패턴 위에 얹히는 것으로, 인프라 리스크가 낮습니다.**
- **Open WebUI**: Ollama 우선의 폴리시드 UX, 문서 업로드+임베딩 RAG. 개인·소규모 팀 챗 UI로 최다 채택.
- **LibreChat**: 멀티 프로바이더 유연성 + 사용자 역할·프롬프트 템플릿·REST API 등 엔터프라이즈 기능. 사내 vLLM 엔드포인트 연결에 흔히 쓰임.
- **Onyx (구 Danswer)**: 셀프호스트 Glean 대체재의 대표 — 40+ 커넥터, 권한 상속 검색, 인용 딸린 챗, SOC 2, air-gapped 배포. 규제 산업 사내 지식 챗의 1순위 평가.
- **기타**: AnythingLLM, PipesHub 등. "사내 ChatGPT" 카테고리는 OSS만으로도 붐빕니다.

### Waggle과의 중첩 / 차별점

- **중첩**: Waggle 워크스페이스(FR-18 일반 챗)는 이 카테고리와 정면으로 겹칩니다. "사내 LLM 챗 UI"만 보면 Open WebUI/LibreChat이 공짜로 이깁니다. PRD §5 비목표("사내 ChatGPT 대체 자체가 목적이 아니다")가 이미 올바른 선을 그었습니다.
- **차별**: ① 워크아이템·팀 문서와 네이티브로 연결된 챗(분석 결과를 스토리에 첨부, 회의-스토리 연동)은 범용 챗 UI가 못 하는 것. ② 계획 승인→샌드박스 잡 실행→노티로 이어지는 코드인터프리터(FR-19)는 Open WebUI류의 단순 코드 실행과 달리 거버넌스가 내장됨. ③ Onyx는 *지식 검색* 중심이지 *워크플로(보드·의식·잡)* 플랫폼이 아님.
- **포지셔닝 유의점**: 도입 심사에서 "Open WebUI 있는데 왜 Waggle?"이라는 질문을 반드시 받게 됩니다. 답은 챗 품질이 아니라 "보드·문서·의식과의 결합"이어야 하며, 워크스페이스를 독립 셀링 포인트로 내세우면 안 됩니다.

**출처**: [OpenWebUI vs LibreChat vs Onyx](https://onyx.app/insights/openwebui-vs-librechat-vs-onyx) · [오픈소스 Glean 대안](https://neuralchainai.com/blog/top-open-source-glean-alternatives-enterprise-search-ai/) · [OpenWebUI vs LibreChat 2026](https://tokenmix.ai/blog/openwebui-vs-librechat-self-hosted-comparison-2026) · [vLLM 프로덕션 배포 2026 (SitePoint)](https://www.sitepoint.com/vllm-production-deployment-guide-2026/) · [온프레미스 LLM 배포 가이드](https://iternal.ai/how-to-deploy-llm-on-premise) · [vLLM 엔터프라이즈 인프라](https://vdf.ai/resources/where-vllm-fits-enterprise-llm-infrastructure/)

---

## 종합 분석

### 이미 포화인 곳 (차별점으로 내세우면 안 됨)

1. **AI 에픽/스토리 분해·스프린트 계획** — Linear·Rovo·Korey·Notion 전부 보유. Waggle의 FR-7/8은 필수 기능이되 차별점이 아닙니다.
2. **MCP로 업무 데이터를 개인 AI에 노출** — Atlassian·Glean·Guru·Sourcegraph가 GA. "MCP 서버가 있다"는 것 자체는 2026년의 상식입니다.
3. **사내 LLM 챗 UI** — OSS 3강(Open WebUI·LibreChat·Onyx)이 장악.
4. **SDD 방법론·문서 생성** — BMAD·Spec Kit·Kiro가 주류화. 방법론 자체를 만드는 것은 경쟁 무의미.

### 실제로 비어 있는 Waggle의 차별점 (조사로 공백 확인됨)

1. **컨텍스트 계약(승인 게이트) + 배포**: "합의·승인된 문서만 팀원 AI에 유통"이라는 등급/게이트 모델 — Guru(검증)와 Packmind(코딩 표준)가 부분 유사물일 뿐, 개발 방법론 문서 도메인에서는 완제품 부재.
2. **스토리별 컨텍스트 번들**: 워크아이템 단위로 문서 조각+코드 경로+유사 스토리+수용 기준을 자동 패키징해 로컬 AI 세션으로 넘기는 흐름 — 확인된 제품 없음.
3. **개인 문서 → 팀 문서 승격 순환** — 확인된 제품 없음.
4. **SDD의 팀 운영 계층**: BMAD류 방법론을 팀 단위로 합의·운영하는 서버 제품 부재. "BMAD의 팀 운영체제" 포지셔닝 가능.
5. **실데이터 주입 다중 역할 에이전트 의식(파티모드)**: Parabol의 AI 퍼실리테이터가 최근접이나 다중 역할 에이전트 토론은 아님.
6. **완전 사내(vLLM) 폐쇄 + 셀프호스트 + AI 네이티브 보드 조합**: Plane AI가 최근접이나 외부 API(BYOK) 지향이고 컨텍스트 유통망이 없음.

### 가장 위협적인 대체재 (2~3)

1. **Atlassian Rovo + Remote MCP 서버**: 기존 Jira 조직에는 "이미 있는 것"의 조합으로 Waggle 가치의 60%를 흉내낼 수 있습니다(분해 AI + MCP 컨텍스트 노출). 승인 게이트·번들·셀프호스트가 없다는 것이 반격 지점이지만, 관성의 힘이 가장 큽니다.
2. **Linear 에이전트 플랫폼**: 속도·품질 브랜드 + 에이전트 생태계(워크스페이스 75% 침투)로 개발팀 마인드셰어를 선점. 코딩 에이전트까지 내재화하는 로드맵이라 "보드→코딩" 방향의 통합은 Linear가 먼저 완성할 가능성이 높습니다. 단 SaaS 전용이라 사내 폐쇄망 요구와는 비경쟁.
3. **Plane AI (셀프호스트 진영)**: air-gapped 지원 + 2026-03부터 셀프호스트 AI 완전판. 여기에 "사내 vLLM 연결(OpenAI 호환이므로 기술적으로 가능) + MCP 컨텍스트 서버"를 추가하면 Waggle의 설치형 포지션과 정면 충돌합니다. 오픈소스 커뮤니티 속도가 위협 요인.

### 포지셔닝 리스크

- **"Jira의 AI 부재" 논거는 폐기해야 합니다.** 2026년의 Jira/Linear는 AI를 합니다. 논거를 "그들의 AI는 *자사 SaaS 내부*에 갇혀 있고, *팀 합의 문서를 개인 AI에 유통하는 게이트*가 없다"로 옮겨야 합니다.
- **보드 대체를 전면에 세우면 Height의 전철**(AI 네이티브 PM 단독으로 $18.3M 소진 후 폐업)을 밟을 수 있습니다. 유통망(L1)이 본질이고 보드는 소비자라는 PRD 구조를 마케팅에서도 유지해야 합니다.
- **거대 플레이어의 기능 추가 리스크**: GitHub이 Copilot Spaces를 MCP로 개방하거나 Glean이 "승인 등급"을 추가하면 차별점 1·2가 잠식됩니다. 방어는 속도 + 셀프호스트/폐쇄망 틈새 + 방법론(BMAD류) 커뮤니티와의 결합입니다.
- **워크스페이스(FR-18/19)를 독립 가치로 내세우면 OSS 챗 UI와의 소모전**에 빠집니다. 항상 "보드·문서와 결합된" 형태로만 소구해야 합니다.

---

## PRD §9 교체용 요약

문서 기반 AI 개발 방법론(BMAD·Spec Kit·Kiro)은 2026년 주류가 되었지만 전부 개인·리포 단위 도구에 머물러 있어, "팀이 방법론 문서를 합의·승인·배포·순환시키는 운영 계층"은 여전히 제품 공백이다. MCP는 Atlassian·Glean·Guru·Sourcegraph가 모두 채택한 사실상 표준이 되어 팀 컨텍스트를 어떤 AI 도구에든 꽂을 수 있게 되었으나, 이들은 존재하는 데이터를 그대로 노출할 뿐 "승인된 문서만 유통"하는 게이트 모델과 스토리 단위 컨텍스트 번들은 어디에도 없다. 반면 AI 에픽/스토리 분해 자체는 Linear·Jira(Rovo)·Shortcut(Korey)이 이미 제공하는 포화 기능이므로, Waggle의 차별화는 분해 AI가 아니라 게이트를 거친 컨텍스트 유통망과 그 위의 승격 순환에 있다. AI 네이티브 보드 단독 스타트업 Height가 2025년 9월 폐업한 사례는 "보드 대체"가 아닌 "유통망"을 본질로 삼은 이 제품 구조의 방증이다. 시장에서 사내 폐쇄망 요구는 셀프호스트 Jira 대안(Plane·OpenProject)과 사내 LLM 챗(Open WebUI·Onyx)의 성장으로 실증되고 있으나, 이 둘을 관통하는 "사내 vLLM 전용 + AI 네이티브 계획 + 컨텍스트 유통"의 통합 제품은 없다. vLLM이 온프레미스 서빙의 사실상 표준이 되고 CRDT(Automerge 3.0·Yjs)가 프로덕션급으로 성숙한 지금, Waggle의 기술 전제는 전부 검증된 부품 위에 서 있다. 위협은 Atlassian(Rovo+MCP)·Linear(에이전트 플랫폼)·Plane(셀프호스트 AI)이 각자 조각을 통합해 오는 속도이며, 따라서 Waggle은 "팀 합의 문서의 승인·배포·순환"이라는 아직 아무도 점유하지 않은 계층을 가장 빠르게 선점해야 한다.
