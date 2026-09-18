## Waggle 에서 이 스킬을 돌리는 법

아래 본문은 BMad Method 의 원문이다(MIT · BMad Code, LLC). BMad 설치 폴더(`_bmad/`)와 Claude Code 를 전제로 쓰여 있으므로, 이 절대로 옮겨 읽는다. **원문과 이 절이 부딪히면 이 절이 이긴다.**

### 경로

- `{skill-root}/…` 와 맨 경로(`discover-inputs.md`, `steps/step-01-init.md`, `customize.toml`)는 **이 스킬에 딸린 파일**이다. 작업 폴더에는 없다.
  - 도구가 있는 세션이면 `read_skill_file` 로 읽는다 — `skill` 은 이 스킬 이름, `path` 는 스킬 폴더 기준 경로.
  - 도구가 없는 세션이면 아래 «이 스킬에 딸린 파일»에 실려 있다. 실리지 못한 파일이 필요한 대목에서는 내용을 지어내지 않고 그렇다고 말한다.
- `{skill-name}` 은 이 스킬의 이름이다.
- `{project-root}` 는 세션의 작업 폴더다. 작업 폴더가 없는 세션이면 파일을 쓰지 않고 산출물을 **답변 본문**으로 낸다.
- 다른 BMad 스킬의 절차가 필요하면(`bmad-help`, `skill:…`) `read_skill_file` 로 그 스킬의 `SKILL.md` 를 읽어 따른다. 도구가 없으면 사람에게 `/그-스킬-이름` 을 쳐 달라고 안내한다.

### 활성화 단계

- `uv run …/resolve_customization.py`, `resolve_config.py`, `memlog.py` 같은 **BMad 스크립트는 돌리지 않는다.** Waggle 에는 없다. 원문의 「스크립트가 실패하면 직접 읽어라」 대목으로 곧장 간다.
- 기본값은 딸린 `customize.toml` 에서 읽는다. `{project-root}/_bmad/custom/{skill-name}.toml`·`.user.toml` 은 작업 폴더에 있으면 읽고 없으면 건너뛴다.
- `{project-root}/_bmad/…/config.yaml` 이 **있으면 그 파일이 이긴다.** 없으면 아래 값을 쓴다 — 없다는 이유로 멈추거나 사람에게 설치를 요구하지 않는다.

| 이름 | 값 |
|------|----|
| `user_name` | 세션 사용자 |
| `project_name` | 세션이 붙은 프로젝트 이름. 모르면 작업 폴더 이름 |
| `communication_language` · `document_output_language` | 한국어 |
| `user_skill_level` | intermediate |
| `output_folder` | `_bmad-output` |
| `planning_artifacts` | `{project-root}/_bmad-output/planning-artifacts` |
| `implementation_artifacts` | `{project-root}/_bmad-output/implementation-artifacts` |
| `project_knowledge` | `{project-root}/docs` |
| `date` | 오늘 날짜 |

### Waggle 의 규칙이 앞선다

- **파일 쓰기와 명령 실행은 Waggle 의 도구로만 한다.** 제안은 사람의 승인을 거친다. 원문이 「묻지 말고 진행하라」·「자동으로 끝까지」라고 해도 승인 경계를 넘지 않는다.
- **공유 상태는 사람이 바꾼다.** 원문이 `sprint-status.yaml` 이나 스토리 상태를 고치라고 하면 파일은 제안으로 내고, Waggle 의 이슈 상태는 전이 제안으로만 올린다.
- **근거를 밝힌다.** 읽은 파일·이슈·팀 문서를 근거로 대고, 근거가 없는 대목은 없다고 적는다.
- 「서브에이전트를 써라」는 `probe` 가 있으면 그것으로 갈래를 나누고, 없으면 차례로 직접 한다.
- 세션에 이미 실린 팀 맥락(에픽·이슈·승인된 팀 문서)은 원문이 찾으라는 PRD·아키텍처·에픽 문서의 **첫 후보**다. 작업 폴더에서 같은 파일을 찾기 전에 거기부터 본다.

---
