import pathlib, json

W, H = 1440, 900

CSS = """
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
    a { color: #52525b; } a:hover { color: #27272a; }
    .win { width: %dpx; height: %dpx; background: #fafafa; box-sizing: border-box; border: 1px solid #d4d4d8; display: flex; }
    .rail { width: 176px; flex: none; background: #fff; border-right: 1px solid #e4e4e7; padding: 14px 10px; display: flex; flex-direction: column; gap: 2px; }
    .rg { font-size: 9px; color: #a1a1aa; padding: 10px 8px 4px; letter-spacing: .05em; }
    .ri { font-size: 12px; color: #52525b; padding: 6px 8px; border-radius: 5px; }
    .ri.on { background: #f4f4f5; color: #27272a; border: 1px solid #d4d4d8; }
    .main { flex-grow: 1; display: flex; flex-direction: column; min-width: 0; }
    .top { height: 46px; flex: none; border-bottom: 1px solid #e4e4e7; background: #fff; display: flex; align-items: center; gap: 12px; padding: 0 18px; }
    .search { flex-grow: 1; max-width: 320px; height: 28px; border: 1px solid #e4e4e7; border-radius: 6px; display: flex; align-items: center; padding: 0 10px; font-size: 11px; color: #a1a1aa; }
    .chip { border: 1px solid #d4d4d8; border-radius: 11px; padding: 2px 9px; font-size: 10px; color: #3f3f46; }
    .body { flex-grow: 1; padding: 20px 24px; display: flex; flex-direction: column; gap: 16px; overflow: hidden; }
    .h1 { font-size: 18px; color: #27272a; }
    .h2 { font-size: 13px; color: #27272a; }
    .sub { font-size: 11px; color: #71717a; }
    .hint { font-size: 9px; color: #a1a1aa; }
    .card { border: 1px solid #e4e4e7; border-radius: 8px; background: #fff; }
    .btn { border: 1.5px solid #52525b; border-radius: 6px; background: #f4f4f5; padding: 6px 12px; font-size: 11px; color: #27272a; display: inline-flex; align-items: center; }
    .btn2 { border: 1px solid #d4d4d8; border-radius: 6px; background: #fff; padding: 6px 12px; font-size: 11px; color: #52525b; display: inline-flex; align-items: center; }
    .in { border: 1.5px solid #a1a1aa; border-radius: 6px; background: #fff; height: 32px; display: flex; align-items: center; padding: 0 10px; font-size: 12px; color: #3f3f46; }
    .note { border: 1px dashed #d4d4d8; border-radius: 6px; padding: 9px 11px; font-size: 9px; color: #a1a1aa; line-height: 1.7; }
    .row { display: flex; gap: 8px; align-items: center; }
    .col { display: flex; flex-direction: column; }
    .tag { border: 1px solid #d4d4d8; border-radius: 3px; padding: 1px 5px; font-size: 9px; color: #52525b; }
    .k { font-size: 10px; color: #71717a; font-variant-numeric: tabular-nums; }
""" % (W, H)

RAIL = [
    ("일", [("epics","에픽"),("issues","이슈"),("board","판"),("flow","흐름"),("releases","내보내기")]),
    ("지식", [("knowledge","팀이 아는 것"),("skills","만드는 법")]),
    ("만들기", [("code-session","짓는 자리"),("craft-session","만드는 자리")]),
    ("되돌아보기", [("trace","되짚기")]),
    ("일정", [("calendar","캘린더")]),
    ("설정", [("project-settings","프로젝트 설정"),("team-skills","공통 만드는 법")]),
]

def rail(active):
    out = ['<div class="rail">',
           '<div class="row" style="padding:2px 8px 12px;gap:8px;"><div style="width:22px;height:22px;border:1.5px dashed #a1a1aa;border-radius:6px;"></div><div style="font-size:13px;color:#3f3f46;">Waggle</div></div>',
           '<div class="ri%s">오늘</div>' % (" on" if active=="today" else "")]
    for g, items in RAIL:
        out.append('<div class="rg">%s</div>' % g)
        for sid, name in items:
            extra = ""
            if sid == "team-skills":
                extra = ' <span class="hint">관리자</span>'
            out.append('<div class="ri%s">%s%s</div>' % (" on" if active==sid else "", name, extra))
    out.append('<div style="margin-top:auto;padding:8px;font-size:10px;color:#a1a1aa;">홍길동 · 팀원</div>')
    out.append('</div>')
    return "".join(out)

def top(extra=""):
    return ('<div class="top"><div class="search">검색 &nbsp;<span style="margin-left:auto">/</span></div>'
            '<div style="flex-grow:1"></div>%s'
            '<div class="chip">실행 1</div><div class="chip">대기 3</div>'
            '<div style="width:24px;height:24px;border-radius:50%%;border:1px solid #d4d4d8;"></div></div>' % extra)

def page(active, body, chrome=True, topextra=""):
    inner = (rail(active) + '<div class="main">' + top(topextra) + '<div class="body">' + body + '</div></div>') if chrome else body
    return ('<!doctype html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <script src="./support.js"></script>\n</head>\n<body>\n<x-dc>\n'
            '<helmet>\n  <style>%s</style>\n</helmet>\n<div class="win">%s</div>\n</x-dc>\n'
            '<script data-dc-script data-props=\'{}\'>\nclass Component extends DCLogic {\n  renderVals() { return {}; }\n}\n</script>\n</body>\n</html>\n' % (CSS, inner))

def tbl(cols, rows, head=True):
    g = "grid-template-columns: %s;" % " ".join(cols)
    out = ['<div class="card">']
    if head:
        out.append('<div style="display:grid;%s gap:10px;padding:9px 12px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;">%s</div>' %
                   (g, "".join('<div class="hint">%s</div>' % c for c in rows[0])))
        rows = rows[1:]
    for r in rows:
        out.append('<div style="display:grid;%s gap:10px;padding:10px 12px;border-bottom:1px solid #f4f4f5;font-size:11px;color:#3f3f46;align-items:center;">%s</div>' %
                   (g, "".join('<div>%s</div>' % c for c in r)))
    out.append('</div>')
    return "".join(out)

P = pathlib.Path

# ── 1. 관문
P("Entry.dc.html").write_text(page("", '''
<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">
  <div class="col" style="width:400px;gap:24px;align-items:center;">
    <div class="col" style="align-items:center;gap:8px;">
      <div style="width:40px;height:40px;border:1.5px dashed #a1a1aa;border-radius:9px;"></div>
      <div style="font-size:16px;color:#3f3f46;">Waggle</div>
    </div>
    <div class="card" style="width:100%;">
      <div style="min-height:50px;padding:12px 18px;border-bottom:1px dashed #e4e4e7;" class="col">
        <div class="hint">상태 영역 — 오류가 떠도 카드가 흔들리지 않게 자리를 항상 차지</div>
      </div>
      <div class="col" style="padding:20px 18px;gap:16px;">
        <div class="h2">로그인</div>
        <div class="col" style="gap:5px;"><div class="hint">아이디</div><div class="in">hong</div></div>
        <div class="col" style="gap:5px;"><div class="hint">비밀번호</div>
          <div class="in" style="justify-content:space-between;">••••••••<span class="tag">표시</span></div></div>
        <div class="btn" style="justify-content:center;padding:9px;">로그인</div>
      </div>
    </div>
    <div class="note" style="width:100%;">
      <strong style="color:#71717a;">묻지 않는 것</strong> — 서버 주소 · 팀 · AI 설정 · 모델 · 계정 · 프로젝트.<br>
      전부 서버 구축 시점에 정해져 배포된다. 받은 계정으로 열면 바로 「오늘」이다.<br>
      컨트롤 4개 · Tab + Enter로 완주
    </div>
  </div>
</div>''', chrome=False))

# ── 2. 오늘
P("Today.dc.html").write_text(page("today", '''
<div class="row" style="justify-content:space-between;align-items:baseline;">
  <div class="h1">오늘</div><div class="hint">2026년 8월 19일</div>
</div>
<div class="col" style="gap:7px;">
  <div class="row"><div class="h2">나를 기다리는 것</div><div class="hint">3</div></div>
  <div class="card">
    <div class="row" style="padding:11px 12px;border-bottom:1px solid #f4f4f5;border-left:3px solid #52525b;">
      <div class="tag">승격</div><div style="flex-grow:1;font-size:11px;">홍길동 · «API 컨벤션»을 팀에 올렸습니다</div>
      <div class="btn2" style="padding:4px 9px;">반려</div><div class="btn" style="padding:4px 9px;">승인</div></div>
    <div class="row" style="padding:11px 12px;border-bottom:1px solid #f4f4f5;border-left:3px solid #52525b;">
      <div class="tag">되묻기</div><div class="col" style="flex-grow:1;">
        <div style="font-size:11px;">«회고 정리» 실행이 질문을 기다립니다</div>
        <div class="hint">답하지 않으면 실행이 대기 상태로 남습니다.</div></div><div class="hint">→</div></div>
    <div class="row" style="padding:11px 12px;border-left:3px solid #52525b;">
      <div class="tag">멘션</div><div style="flex-grow:1;font-size:11px;">WGL-142 코멘트에서 나를 언급했습니다</div><div class="hint">→</div></div>
  </div>
  <div class="hint">처리 전까지 상단에 남는다 — 읽어도 내려가지 않는다</div>
</div>
<div class="col" style="gap:7px;">
  <div class="row"><div class="h2">내 이슈</div><div class="hint">3</div></div>
''' + tbl(["80px","1fr","90px","1fr","90px"], [
    ["키","제목","상태","에픽","마감"],
    ['<span class="k">WGL-142</span>','로그인 착지 판정','진행 중','온보딩 개선','—'],
    ['<span class="k">WGL-138</span>','상태 정의 영향 요약','할 일','온보딩 개선','<span class="row" style="gap:4px;"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:50%;"></span>마감 지남</span>'],
    ['<span class="k">WGL-131</span>','전이 조건 편집','할 일','워크플로','8/25'],
]) + '''
</div>
<div class="row" style="gap:14px;align-items:flex-start;">
  <div class="col" style="gap:7px;flex-grow:1;">
    <div class="h2">오늘 일정</div>
''' + tbl(["70px","1fr","70px"], [
    ["시각","일정","출처"],
    ['10:00','주기 계획','<span class="hint">팀</span>'],
    ['17:00','주기 종료 · 회고','<span class="hint">팀</span>'],
], head=True) + '''
    <div class="hint">팀 일정 한 겹 — 회사 일정 연동 없음</div>
  </div>
  <div class="col" style="gap:7px;width:360px;">
    <div class="h2">이번 주기</div>
    <div class="card" style="padding:12px;"><div class="row" style="justify-content:space-between;">
      <div class="col"><div style="font-size:11px;">2026-08 2주차 · 남은 4일</div><div class="hint">담긴 크기 21 · 완료 8</div></div>
      <div class="btn2" style="padding:4px 9px;">판으로</div></div></div>
  </div>
</div>
<div class="note">섹션 순서 고정 — 기다리는 것이 맨 위 · 한 섹션이 실패해도 나머지는 보인다 · 담당 배정 전에는 «지금 맡은 이슈가 없습니다»</div>'''))

# ── 3. 에픽
P("Epics.dc.html").write_text(page("epics", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">에픽</div><div class="sub">AI가 볼 맥락의 단위입니다. 에픽이 없으면 AI를 켤 수 없습니다.</div></div>
  <div class="row"><div class="btn2">분기</div><div class="btn2">반기</div><div class="btn">새 에픽</div></div>
</div>
<div class="card" style="padding:10px 12px;">
  <div class="row"><div class="hint">기간 미정 2</div><div class="tag">결제 개편</div><div class="tag">알림 정리</div></div>
</div>
<div class="card" style="padding:0;overflow:hidden;">
  <div class="row" style="padding:8px 12px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;">
    <div class="hint" style="flex:1">8월</div><div class="hint" style="flex:1">9월</div><div class="hint" style="flex:1">10월</div><div class="hint" style="flex:1">11월</div></div>
  <div style="position:relative;padding:14px 12px;height:190px;">
    <div style="position:absolute;left:38%;top:0;bottom:0;width:1px;background:#a1a1aa;"></div>
    <div style="position:absolute;left:38%;top:2px;font-size:8px;color:#a1a1aa;">오늘</div>
    <div style="position:absolute;left:2%;top:26px;width:34%;height:34px;border:1.5px solid #52525b;border-radius:5px;background:#fff;display:flex;align-items:center;padding:0 10px;gap:10px;">
      <div style="font-size:11px;color:#27272a;">온보딩 개선</div>
      <div style="flex-grow:1;height:5px;background:#e4e4e7;border-radius:3px;overflow:hidden;"><div style="width:40%;height:100%;background:#a1a1aa;"></div></div>
      <div class="k">12/30 (40%)</div></div>
    <div style="position:absolute;left:22%;top:76px;width:40%;height:34px;border:1.5px solid #52525b;border-radius:5px;background:#fff;display:flex;align-items:center;padding:0 10px;gap:10px;">
      <div style="font-size:11px;color:#27272a;">검색 고도화</div>
      <div style="flex-grow:1;height:5px;background:#e4e4e7;border-radius:3px;overflow:hidden;"><div style="width:17%;height:100%;background:#a1a1aa;"></div></div>
      <div class="k">3/18 (17%)</div>
      <div class="row" style="gap:3px;"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:50%;"></span><span class="hint" style="color:#3f3f46;">지연</span></div></div>
    <div style="position:absolute;left:62%;top:70px;font-size:11px;color:#a1a1aa;">→</div>
    <div style="position:absolute;left:66%;top:126px;width:28%;height:34px;border:1.5px dashed #a1a1aa;border-radius:5px;background:#fff;display:flex;align-items:center;padding:0 10px;gap:10px;">
      <div style="font-size:11px;color:#71717a;">리포트 v2</div><div class="hint">하위 이슈 없음</div></div>
    <div style="position:absolute;left:78%;top:168px;" class="hint">▽ 릴리스 마커</div>
  </div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;">
  <div class="card" style="flex-grow:1;padding:14px;">
    <div class="row" style="justify-content:space-between;margin-bottom:10px;">
      <div class="h2">온보딩 개선</div>
      <div class="row"><div class="btn2">AI로 채우기</div><div class="btn">이슈로 쪼개기</div></div></div>
    <div class="col" style="gap:8px;">
      <div class="row" style="align-items:flex-start;gap:8px;"><div class="hint" style="width:60px;">목표</div>
        <div style="flex-grow:1;font-size:11px;">첫 로그인 후 30분 안에 산출물 하나를 만든다</div><div class="tag">근거</div></div>
      <div class="row" style="align-items:flex-start;gap:8px;"><div class="hint" style="width:60px;">범위</div>
        <div style="flex-grow:1;font-size:11px;">관문 · 오늘 · 팀 지식 안내</div><div class="tag">근거</div></div>
      <div class="row" style="align-items:flex-start;gap:8px;"><div class="hint" style="width:60px;">완료의 뜻</div>
        <div style="flex-grow:1;font-size:11px;">신규 인원이 «컨벤션 문서 어디 있어요»를 묻지 않는다</div><div class="hint">근거 없음</div></div>
      <div class="row" style="gap:8px;padding-top:6px;border-top:1px dashed #e4e4e7;">
        <div class="hint">하위 이슈 30 · 할 일 12 · 진행 6 · 완료 12</div></div>
    </div>
  </div>
  <div class="col" style="width:330px;gap:8px;">
    <div class="note"><strong style="color:#71717a;">근거 없으면 만들지 않는다</strong><br>팀 문서 0건이면 «AI로 채우기»가 비활성 + 사유.<br>근거 못 채운 항목은 «근거 없음»을 반환하고 문장을 지어내지 않는다.</div>
    <div class="note"><strong style="color:#71717a;">진척</strong><br>색 채움 단독 금지 — 숫자 동반.<br>하위 이슈 0건은 0%가 아니라 «하위 이슈 없음».<br>기간 경과율 − 진척률 &gt; 25%p → 지연 표식.</div>
  </div>
</div>'''))

# ── 4. 이슈 목록
P("Issues.dc.html").write_text(page("issues", '''
<div class="row" style="justify-content:space-between;">
  <div class="h1">이슈</div>
  <div class="row"><div class="btn2">내보내기</div><div class="btn">새 이슈</div></div>
</div>
<div class="card" style="padding:11px 12px;">
  <div class="row" style="flex-wrap:wrap;gap:6px;">
    <div class="tag">에픽 = 온보딩 개선 ×</div><div class="tag">상태 ≠ 완료 ×</div><div class="tag">담당 = 나 ×</div>
    <div class="btn2" style="padding:3px 9px;">조건 추가</div>
    <div style="flex-grow:1"></div>
    <div class="hint">텍스트로 보기</div><div class="btn2" style="padding:3px 9px;">자연어로 조건 만들기</div><div class="btn2" style="padding:3px 9px;">조건 저장</div>
  </div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;">
  <div class="col" style="width:170px;gap:6px;">
    <div class="hint">내 조건</div>
    <div class="card" style="padding:0;">
      <div style="padding:8px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;background:#f4f4f5;">내 미완료</div>
      <div style="padding:8px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">마감 임박</div>
      <div style="padding:8px 10px;font-size:11px;">버그만</div></div>
    <div class="hint">팀 공유</div>
    <div class="card" style="padding:8px 10px;font-size:11px;">리뷰 대기 <span class="hint">구독 중</span></div>
  </div>
  <div class="col" style="flex-grow:1;gap:8px;">
    <div class="row"><div class="hint">24건 중 7건</div><div style="flex-grow:1"></div>
      <div class="hint">정렬: 순위</div><div class="hint">·</div><div class="hint">열 구성</div></div>
''' + tbl(["24px","76px","60px","1fr","80px","90px","60px","70px"], [
    ["","키","타입","제목","상태","담당","크기","마감"],
    ['☑','<span class="k">WGL-142</span>','스토리','로그인 착지 판정 구현','진행 중','홍길동','3','—'],
    ['☑','<span class="k">WGL-138</span>','버그','상태 삭제 시 이동 대상 누락','할 일','—','2','8/20'],
    ['☐','<span class="k">WGL-131</span>','태스크','전이 조건 편집기','할 일','김철수','5','8/25'],
    ['☐','<span class="k">WGL-129</span>','스토리','근거 칩 → 문단 앵커','검토 중','홍길동','3','—'],
]) + '''
    <div class="card" style="padding:9px 12px;">
      <div class="row"><div style="font-size:11px;">2건 선택됨</div><div style="flex-grow:1"></div>
        <div class="btn2" style="padding:4px 9px;">담당</div><div class="btn2" style="padding:4px 9px;">상태</div>
        <div class="btn2" style="padding:4px 9px;">에픽</div><div class="btn2" style="padding:4px 9px;">주기로 보내기</div>
        <div class="btn2" style="padding:4px 9px;">라벨</div><div class="btn2" style="padding:4px 9px;">삭제</div></div>
    </div>
    <div class="note">일괄 처리는 <strong style="color:#71717a;">부분 성공</strong>이다 — 전이 조건에 걸린 건은 제외하고 «성공 9 · 제외 3»과 사유를 보여준다</div>
  </div>
</div>'''))

# ── 5. 이슈 한 장
P("Issue.dc.html").write_text(page("issues", '''
<div class="row" style="justify-content:space-between;align-items:flex-start;">
  <div class="col" style="gap:5px;">
    <div class="row" style="gap:8px;"><span class="k" style="border:1px solid #e4e4e7;border-radius:4px;padding:2px 6px;">WGL-142</span>
      <span class="tag">스토리</span><span class="hint">복사</span></div>
    <div class="h1">로그인 착지 판정 구현</div>
  </div>
  <div class="row"><div class="btn2">만들기</div><div class="btn">AI로 짓기</div></div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;">
  <div class="col" style="flex-grow:1;gap:12px;min-width:0;">
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:8px;">
        <div class="hint">설명</div><div class="row"><div class="btn2" style="padding:3px 8px;">AI로 채우기</div></div></div>
      <div style="font-size:11px;line-height:1.7;color:#3f3f46;">로그인 성공 후 복귀 대상이 있으면 그 화면으로, 없으면 「오늘」로 보낸다. 팀 구성 여부는 보지 않는다.</div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:8px;"><div class="hint">완료의 뜻</div><div class="tag">근거</div></div>
      <div class="col" style="gap:6px;font-size:11px;">
        <div class="row" style="gap:7px;"><span style="width:12px;height:12px;border:1.5px solid #52525b;border-radius:3px;"></span>복귀 대상이 있으면 그 화면으로 간다</div>
        <div class="row" style="gap:7px;"><span style="width:12px;height:12px;border:1.5px solid #52525b;border-radius:3px;"></span>세션 유효 시 로그인 화면이 깜빡이지 않는다</div>
        <div class="row" style="gap:7px;"><span style="width:12px;height:12px;border:1.5px solid #d4d4d8;border-radius:3px;"></span>두 오류 문구가 서로 다르다</div>
      </div>
    </div>
    <div class="row" style="gap:6px;">
      <div class="tag" style="background:#f4f4f5;">하위태스크 3</div><div class="tag">링크 1</div><div class="tag">활동</div><div class="tag">코멘트 4</div><div class="tag">첨부 2</div>
    </div>
    <div class="card">
      <div class="row" style="padding:9px 12px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;">
        <div class="hint" style="flex-grow:1">하위태스크</div><div class="hint">2/3</div><div class="btn2" style="padding:3px 8px;">하위 이슈 등록</div></div>
      <div class="row" style="padding:9px 12px;border-bottom:1px solid #f4f4f5;font-size:11px;"><span style="width:12px;height:12px;border:1.5px solid #52525b;border-radius:3px;"></span>&nbsp;착지 분기 구현<span style="flex-grow:1"></span><span class="hint">::</span></div>
      <div class="row" style="padding:9px 12px;border-bottom:1px solid #f4f4f5;font-size:11px;"><span style="width:12px;height:12px;border:1.5px solid #52525b;border-radius:3px;"></span>&nbsp;복귀 대상 저장<span style="flex-grow:1"></span><span class="hint">::</span></div>
      <div class="row" style="padding:9px 12px;font-size:11px;"><span style="width:12px;height:12px;border:1.5px solid #d4d4d8;border-radius:3px;"></span>&nbsp;오류 문구 분리<span style="flex-grow:1"></span><span class="hint">::</span></div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="hint" style="margin-bottom:8px;">코멘트</div>
      <div class="col" style="gap:9px;">
        <div class="row" style="align-items:flex-start;gap:8px;"><div style="width:20px;height:20px;border-radius:50%;border:1px solid #d4d4d8;flex:none;"></div>
          <div class="col"><div class="row" style="gap:6px;"><span style="font-size:11px;color:#27272a;">김철수</span><span class="hint">2시간 전</span></div>
            <div style="font-size:11px;color:#3f3f46;">@홍길동 팀 미구성 분기 빼도 되나요?</div></div></div>
        <div class="in" style="height:auto;padding:9px 10px;color:#a1a1aa;">코멘트 · @로 멘션 · 파일 드롭</div>
      </div>
      <div class="hint" style="margin-top:8px;">코멘트는 자리의 맥락에 함께 실린다 — 사람 논의를 AI가 모르는 상태를 만들지 않는다</div>
    </div>
  </div>
  <div class="col" style="width:290px;gap:10px;flex:none;">
    <div class="card" style="padding:12px;">
      <div class="col" style="gap:9px;font-size:11px;">
        <div class="row"><div class="hint" style="width:74px;">상태</div><div style="flex-grow:1">진행 중 ▾</div></div>
        <div class="row"><div class="hint" style="width:74px;">담당</div><div style="flex-grow:1">홍길동 ▾</div><span class="hint">나에게</span></div>
        <div class="row"><div class="hint" style="width:74px;">상위 에픽</div><div style="flex-grow:1;color:#52525b;border-bottom:1px solid #d4d4d8;">온보딩 개선</div></div>
        <div class="row"><div class="hint" style="width:74px;">우선순위</div><div style="flex-grow:1">높음 ▾</div></div>
        <div class="row"><div class="hint" style="width:74px;">크기</div><div style="flex-grow:1">3</div><span class="btn2" style="padding:2px 7px;">추정</span></div>
        <div class="row"><div class="hint" style="width:74px;">주기</div><div style="flex-grow:1">2026-08 2주차 ▾</div></div>
        <div class="row"><div class="hint" style="width:74px;">컴포넌트</div><div style="flex-grow:1">앱</div></div>
        <div class="row"><div class="hint" style="width:74px;">포함 버전</div><div style="flex-grow:1">v0.3</div></div>
        <div class="row"><div class="hint" style="width:74px;">라벨</div><div style="flex-grow:1">인증 ×</div></div>
        <div class="row"><div class="hint" style="width:74px;">마감</div><div style="flex-grow:1">—</div></div>
        <div class="row" style="padding-top:7px;border-top:1px dashed #e4e4e7;"><div class="hint" style="width:74px;">재현 절차</div><div class="hint" style="flex-grow:1">버그 타입에만 노출</div></div>
      </div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="hint" style="margin-bottom:7px;">AI 관여</div>
      <div class="col" style="gap:5px;font-size:11px;">
        <div class="row"><div style="flex-grow:1">실행 3회 · 초안 2건 반영</div><div class="tag">되짚기</div></div>
        <div class="hint">쪼개기로 생성 · 크기 추정 1회 · 설명 채우기 1회</div>
      </div>
    </div>
    <div class="row" style="gap:6px;"><div class="btn2" style="padding:4px 9px;">워치 2</div><div class="btn2" style="padding:4px 9px;">투표 1</div><div class="btn2" style="padding:4px 9px;">복제</div><div class="btn2" style="padding:4px 9px;">보관</div></div>
    <div class="note">삭제는 되돌릴 수 없어 <strong style="color:#71717a;">자동 승인 대상에서 제외</strong>된다 · 키는 재사용하지 않는다</div>
  </div>
</div>'''))

# ── 6. 판
P("Board.dc.html").write_text(page("board", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">판 · 2026-08 2주차</div><div class="sub">목표: 관문과 오늘을 붙인다 · 남은 4일</div></div>
  <div class="row"><div class="hint">스윔레인 에픽 ▾</div><div class="btn2">주기 닫기</div></div>
</div>
<div class="row" style="gap:6px;flex-wrap:wrap;">
  <div class="tag" style="background:#f4f4f5;color:#27272a;">내 것</div><div class="tag">마감 임박</div><div class="tag">블로킹됨</div>
  <div class="hint" style="align-self:center;margin-left:6px;">필터 적용 중 — 전체 24건 중 7건</div>
</div>
<div class="card" style="padding:0;flex-grow:1;overflow:hidden;">
  <div class="row" style="padding:9px 12px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;gap:0;">
    <div class="hint" style="flex:1">할 일 &nbsp;<span style="color:#3f3f46;">5</span></div>
    <div class="hint" style="flex:1">진행 중 &nbsp;<span style="color:#3f3f46;">4 / 3</span>
      &nbsp;<span class="row" style="display:inline-flex;gap:3px;"><span style="width:10px;height:10px;border:1.5px solid #52525b;border-radius:50%;"></span>상한 초과</span></div>
    <div class="hint" style="flex:1">검토 중 &nbsp;<span style="color:#3f3f46;">2</span></div>
    <div class="hint" style="flex:1">완료 &nbsp;<span style="color:#3f3f46;">8</span></div>
  </div>
  <div style="padding:8px 12px;border-bottom:1px solid #e4e4e7;background:#fafafa;" class="row">
    <div style="font-size:11px;color:#27272a;">온보딩 개선</div><div class="hint">12/30 (40%)</div><div class="hint" style="margin-left:auto;">▾ 접기</div></div>
  <div class="row" style="align-items:flex-start;gap:0;padding:10px 12px;">
    <div class="col" style="flex:1;gap:7px;padding-right:8px;">
      <div class="card" style="padding:9px;"><div class="k">WGL-138</div><div style="font-size:11px;margin:3px 0;">상태 삭제 시 이동 대상 누락</div>
        <div class="row" style="gap:5px;"><span class="tag">버그</span><span class="tag">높음</span>
        <span class="row" style="gap:3px;"><span style="width:10px;height:10px;border:1.5px solid #52525b;border-radius:50%;"></span><span class="hint">블로킹됨</span></span></div></div>
      <div class="card" style="padding:9px;"><div class="k">WGL-131</div><div style="font-size:11px;margin:3px 0;">전이 조건 편집기</div>
        <div class="row" style="gap:5px;"><span class="tag">태스크</span><span class="tag">5</span></div></div>
      <div class="btn2" style="justify-content:center;">+ 이슈</div>
    </div>
    <div class="col" style="flex:1;gap:7px;padding:0 8px;">
      <div class="card" style="padding:9px;"><div class="k">WGL-142</div><div style="font-size:11px;margin:3px 0;">로그인 착지 판정</div>
        <div class="row" style="gap:5px;"><span class="tag">스토리</span><span class="tag">3</span><span class="hint">홍</span></div></div>
    </div>
    <div class="col" style="flex:1;gap:7px;padding:0 8px;">
      <div class="card" style="padding:9px;"><div class="k">WGL-129</div><div style="font-size:11px;margin:3px 0;">근거 칩 → 문단 앵커</div>
        <div class="row" style="gap:5px;"><span class="tag">스토리</span></div></div>
    </div>
    <div class="col" style="flex:1;gap:7px;padding-left:8px;">
      <div class="card" style="padding:9px;background:#fafafa;"><div class="k">WGL-120</div><div style="font-size:11px;margin:3px 0;">레일 도달성</div></div>
    </div>
  </div>
  <div style="padding:8px 12px;border-top:1px solid #e4e4e7;background:#fafafa;" class="row">
    <div style="font-size:11px;color:#71717a;">에픽 없음</div><div class="hint">2</div></div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;">
  <div class="note" style="flex:1"><strong style="color:#71717a;">완료로 옮길 때</strong> — 전이 검증이 돈다. 미충족이면 막히고 «무엇이 왜 안 됐는지» 목록이 뜬다. 카드는 부드럽게 원위치. «이번은 예외로»는 사유 필수.</div>
  <div class="note" style="flex:1"><strong style="color:#71717a;">에픽은 카드가 아니다</strong> — 스윔레인 머리로만 나타난다. 이슈 줄에 섞이지 않는다.</div>
  <div class="note" style="flex:1"><strong style="color:#71717a;">AI는 제안만</strong> — 자리의 AI가 카드를 직접 옮기지 않는다. 사람이 «옮기기»를 눌러야 움직인다.</div>
</div>'''))

# ── 7. 짓는 자리
P("CodeSession.dc.html").write_text(page("code-session", '''
<div class="row" style="gap:12px;align-items:stretch;flex-grow:1;min-height:0;">
  <div class="col" style="width:190px;flex:none;gap:8px;">
    <div class="row" style="justify-content:space-between;"><div class="h2">내 자리</div><div class="btn2" style="padding:3px 8px;">새 자리</div></div>
    <div class="card" style="padding:0;">
      <div style="padding:7px 10px;font-size:10px;color:#a1a1aa;border-bottom:1px solid #f4f4f5;">온보딩 개선 ▸ 3</div>
      <div style="padding:8px 10px;font-size:11px;background:#f4f4f5;border-bottom:1px solid #f4f4f5;">착지 분기 구현</div>
      <div style="padding:8px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">오류 문구 분리</div>
      <div style="padding:8px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">새 자리</div>
      <div style="padding:7px 10px;font-size:10px;color:#a1a1aa;border-bottom:1px solid #f4f4f5;">검색 고도화 ▸ 1</div>
      <div style="padding:8px 10px;font-size:11px;">인덱스 설계</div>
    </div>
    <div class="note">남의 자리는 보이지 않는다. 한 에픽에 사람 수 × N개가 병존한다.</div>
  </div>
  <div class="col" style="flex-grow:1;gap:8px;min-width:0;">
    <div class="card" style="padding:9px 12px;">
      <div class="row" style="flex-wrap:wrap;gap:6px;">
        <div class="hint">실린 것</div><div class="tag">문서 3</div><div class="tag">이슈 12</div><div class="tag">코멘트 8</div><div class="tag">내 메모 2</div>
        <div style="flex-grow:1"></div><div class="hint">에픽 «온보딩 개선» 단위로 자동 적재 · 스냅샷 8/18 승인본</div>
      </div>
    </div>
    <div class="row" style="gap:0;border-bottom:1px solid #e4e4e7;">
      <div style="padding:6px 11px;font-size:11px;border:1px solid #e4e4e7;border-bottom:none;border-radius:5px 5px 0 0;background:#fff;">auth/session.ts</div>
      <div style="padding:6px 11px;font-size:11px;color:#71717a;">router.tsx</div>
      <div style="padding:6px 11px;font-size:11px;color:#71717a;">entry.tsx</div>
      <div class="hint" style="align-self:center;margin-left:auto;">AI가 열어본 파일 — 무엇을 보고 판단했는지</div>
    </div>
    <div class="card" style="flex-grow:1;padding:12px;overflow:hidden;">
      <div class="col" style="gap:10px;">
        <div class="row" style="align-items:flex-start;gap:8px;"><div class="tag">나</div>
          <div style="font-size:11px;flex-grow:1;">세션 만료 후 복귀 대상으로 되돌아가게 해줘</div></div>
        <div class="row" style="align-items:flex-start;gap:8px;"><div class="tag">AI</div>
          <div class="col" style="flex-grow:1;gap:7px;">
            <div style="font-size:11px;">router.tsx 와 session.ts 를 봤습니다. 복귀 대상을 저장할 자리가 없습니다.</div>
            <div class="card" style="padding:10px;background:#fafafa;">
              <div class="row" style="justify-content:space-between;margin-bottom:7px;"><div class="hint">계획</div><div class="hint">쓰기 봉인 중</div></div>
              <div class="col" style="gap:4px;font-size:11px;">
                <div>1. session.ts 에 returnTo 저장</div><div>2. router.tsx 진입 가드에서 복원</div><div>3. entry.tsx 로그인 성공 후 분기</div></div>
              <div class="row" style="gap:6px;margin-top:9px;"><div class="btn">이대로 진행</div><div class="btn2">이건 빼고</div><div class="btn2">다시 계획</div>
                <div class="hint" style="align-self:center;">계획 승인은 자동 승인에서 언제나 제외</div></div>
            </div>
            <div class="card" style="padding:10px;">
              <div class="row" style="justify-content:space-between;margin-bottom:7px;"><div class="hint">session.ts — 변경 제안</div><div class="hint">전 / 후</div></div>
              <div class="row" style="gap:8px;">
                <div style="flex:1;border:1px solid #e4e4e7;border-radius:4px;padding:8px;font-size:10px;color:#71717a;font-family:ui-monospace,monospace;">export function save(t) {<br>&nbsp;&nbsp;store.set('token', t)<br>}</div>
                <div style="flex:1;border:1.5px solid #52525b;border-radius:4px;padding:8px;font-size:10px;color:#3f3f46;font-family:ui-monospace,monospace;">export function save(t, returnTo) {<br>&nbsp;&nbsp;store.set('token', t)<br>&nbsp;&nbsp;store.set('returnTo', returnTo)<br>}</div>
              </div>
              <div class="row" style="gap:6px;margin-top:9px;"><div class="btn">반영</div><div class="btn2">이 줄만 빼기</div>
                <div class="row" style="gap:5px;align-self:center;"><span style="width:11px;height:11px;border:1px solid #a1a1aa;border-radius:3px;"></span><span class="hint">이 자리에서는 다음부터 묻지 않기</span></div></div>
            </div>
            <div class="card" style="padding:10px;">
              <div class="hint" style="margin-bottom:6px;">명령 실행 요청</div>
              <div style="font-family:ui-monospace,monospace;font-size:10px;color:#3f3f46;background:#f4f4f5;padding:7px 9px;border-radius:4px;">pnpm --filter @waggle/ui test auth</div>
              <div class="row" style="gap:6px;margin-top:8px;"><div class="btn">실행</div><div class="btn2">건너뛰기</div><div class="hint" style="align-self:center;">전문 그대로 · 되돌릴 수 없는 명령은 자동 승인 제외</div></div>
            </div>
            <div class="card" style="padding:10px;">
              <div class="row"><div style="font-size:11px;flex-grow:1;">이 이슈를 «검토 중»으로 옮길까요?</div>
                <div class="btn">옮기기</div><div class="btn2">아직</div></div>
              <div class="hint" style="margin-top:6px;">AI는 제안만 한다 — 판의 카드는 사람이 눌러야 움직인다</div>
            </div>
          </div></div>
        <div class="in" style="height:auto;padding:9px 10px;color:#a1a1aa;">무엇을 할지 말로 입력</div>
      </div>
    </div>
  </div>
  <div class="col" style="width:210px;flex:none;gap:8px;">
    <div class="card" style="padding:11px;"><div class="hint" style="margin-bottom:6px;">작업 폴더</div>
      <div style="font-size:10px;font-family:ui-monospace,monospace;color:#3f3f46;">~/work/waggle</div>
      <div class="hint" style="margin-top:6px;">참고 폴더 1 · 읽기만</div>
      <div class="btn2" style="margin-top:8px;padding:4px 9px;">폴더 바꾸기</div></div>
    <div class="card" style="padding:11px;"><div class="hint" style="margin-bottom:6px;">자동 승인</div>
      <div class="row"><div style="font-size:11px;flex-grow:1;">파일 쓰기 켜짐</div><div class="btn2" style="padding:3px 8px;">끄기</div></div>
      <div class="hint" style="margin-top:6px;">이 자리에만 적용 · 다른 자리는 꺼진 채로 시작</div></div>
    <div class="card" style="padding:11px;"><div class="hint" style="margin-bottom:6px;">진행 메모</div>
      <div style="font-size:10px;color:#3f3f46;line-height:1.6;">returnTo 저장까지 끝. 라우터 가드 남음.</div>
      <div class="btn2" style="margin-top:8px;padding:4px 9px;">내 메모로 저장</div></div>
    <div class="note">AI가 불안정해도 자리를 닫지 않는다 — 읽는 일과 맥락 원문 열람은 계속되고 만들어내는 턴만 보류·재시도한다</div>
  </div>
</div>''', topextra='<div class="chip">에픽 온보딩 개선</div>'))

# ── 8. 만드는 자리
P("CraftSession.dc.html").write_text(page("craft-session", '''
<div class="row" style="gap:12px;align-items:stretch;flex-grow:1;min-height:0;">
  <div class="col" style="width:210px;flex:none;gap:8px;">
    <div class="h2">만드는 법</div>
    <div class="card" style="padding:0;">
      <div style="padding:7px 10px;font-size:10px;color:#a1a1aa;border-bottom:1px solid #f4f4f5;">공통</div>
      <div style="padding:8px 10px;font-size:11px;background:#f4f4f5;border-bottom:1px solid #f4f4f5;">기획서 초안</div>
      <div style="padding:8px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">회고 정리</div>
      <div style="padding:8px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">리서치 요약</div>
      <div style="padding:7px 10px;font-size:10px;color:#a1a1aa;border-bottom:1px solid #f4f4f5;">내 것</div>
      <div style="padding:8px 10px;font-size:11px;">주간 보고</div>
    </div>
    <div class="note">앞에 보이는 것이 파일 탭이 아니라 만드는 법 목록이다 — 짓는 자리와 다른 셋 중 하나</div>
  </div>
  <div class="col" style="flex-grow:1;gap:8px;min-width:0;">
    <div class="card" style="padding:9px 12px;">
      <div class="row" style="flex-wrap:wrap;gap:6px;">
        <div class="hint">실린 것</div><div class="tag">문서 3</div><div class="tag">이슈 12건 중 3건 사용 중</div>
        <div class="btn2" style="padding:3px 8px;">범위 좁히기</div>
        <div style="flex-grow:1"></div><div class="hint">로컬 폴더를 한 번도 묻지 않는다</div>
      </div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:9px;"><div class="h2">기획서 초안</div><div class="hint">입력 2개</div></div>
      <div class="col" style="gap:9px;">
        <div class="col" style="gap:4px;"><div class="hint">대상 기능</div><div class="in">로그인 착지</div></div>
        <div class="col" style="gap:4px;"><div class="hint">읽는 사람</div><div class="in">팀 전체</div></div>
        <div class="row"><div class="btn">실행</div><div class="hint" style="align-self:center;">그 절차가 선언한 입력만 묻는다</div></div>
      </div>
    </div>
    <div class="card" style="padding:12px;flex-grow:1;">
      <div class="col" style="gap:10px;">
        <div class="row" style="gap:8px;"><div class="tag">1/4</div><div style="font-size:11px;flex-grow:1;">팀 지식에서 근거 수집</div><div class="hint">완료</div></div>
        <div class="row" style="gap:8px;"><div class="tag">2/4</div><div style="font-size:11px;flex-grow:1;">목차 구성</div><div class="hint">완료</div></div>
        <div class="card" style="padding:10px;background:#fafafa;">
          <div class="row" style="gap:8px;margin-bottom:7px;"><div class="tag">3/4</div><div style="font-size:11px;flex-grow:1;">사람에게 되묻기</div></div>
          <div style="font-size:11px;margin-bottom:7px;">이 문서를 어느 에픽에 붙일까요?</div>
          <div class="row"><div class="in" style="flex-grow:1;">온보딩 개선 ▾</div><div class="btn">답하기</div></div>
          <div class="hint" style="margin-top:6px;">답하지 않으면 실행이 대기 상태로 남습니다 — 「오늘」에도 나타난다</div>
        </div>
        <div class="row" style="gap:8px;"><div class="tag">4/4</div><div style="font-size:11px;flex-grow:1;color:#a1a1aa;">초안 작성</div><div class="hint">대기</div></div>
      </div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:8px;"><div class="hint">데이터 파일 실행 결과</div><div class="row"><div class="btn2" style="padding:3px 8px;">쓴 코드 보기</div><div class="btn2" style="padding:3px 8px;">내려받기</div></div></div>
      <div class="row" style="gap:10px;">
        <div style="flex:1;border:1px solid #e4e4e7;border-radius:5px;padding:9px;">
          <div class="hint" style="margin-bottom:5px;">표</div>
          <div style="font-size:10px;color:#3f3f46;line-height:1.8;">주차 · 완료 수<br>1주 · 8<br>2주 · 12</div></div>
        <div style="flex:1;border:1px solid #e4e4e7;border-radius:5px;padding:9px;">
          <div class="hint" style="margin-bottom:5px;">그래프</div>
          <div class="row" style="align-items:flex-end;gap:6px;height:44px;">
            <div style="width:18px;height:40%;background:#d4d4d8;"></div><div style="width:18px;height:70%;background:#a1a1aa;"></div></div></div>
      </div>
      <div class="row" style="gap:6px;margin-top:9px;"><div class="btn2">내 메모로 저장</div><div class="btn2">팀에 올리기</div>
        <div class="hint" style="align-self:center;">격리된 곳에서 실행 · 바깥과 통신 차단 · 쓴 코드가 함께 보인다</div></div>
    </div>
  </div>
</div>''', topextra='<div class="chip">에픽 온보딩 개선</div>'))

# ── 9. 팀이 아는 것
P("Knowledge.dc.html").write_text(page("knowledge", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">팀이 아는 것</div><div class="sub">승인된 문서만 전원의 자리에 흐릅니다.</div></div>
  <div class="btn">새 문서</div>
</div>
<div class="row" style="gap:6px;">
  <div class="tag" style="background:#f4f4f5;color:#27272a;">팀 문서 6</div><div class="tag">내 메모 3</div><div class="tag">검토 중 2</div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;flex-grow:1;min-height:0;">
  <div class="col" style="flex-grow:1;gap:10px;min-width:0;">
''' + tbl(["1fr","90px","110px","90px","80px"], [
    ["제목","상태","소속 에픽","마지막 승인","작성"],
    ['API 컨벤션','<span class="tag">팀 문서</span>','전체 공통','8/18','홍길동'],
    ['온보딩 흐름','<span class="tag">팀 문서</span>','온보딩 개선','8/15','김철수'],
    ['검색 설계 메모','<span class="tag">내 메모</span>','검색 고도화','—','홍길동'],
    ['배포 절차','<span class="tag">검토 중</span>','전체 공통','—','김철수'],
]) + '''
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:9px;">
        <div class="row" style="gap:8px;"><div class="h2">배포 절차</div><div class="tag">검토 중</div><div class="hint">고치는 중 — 김철수</div></div>
        <div class="row"><div class="btn2" style="padding:3px 8px;">원래 것</div><div class="btn2" style="padding:3px 8px;background:#f4f4f5;">고치는 중</div></div></div>
      <div class="row" style="gap:10px;">
        <div style="flex:1;border:1px solid #e4e4e7;border-radius:5px;padding:9px;font-size:10px;color:#71717a;line-height:1.7;">
          <div class="hint" style="margin-bottom:5px;">이전 승인본 8/12</div>
          ## 배포<br>1. 태그를 단다<br>2. 파이프라인을 돌린다</div>
        <div style="flex:1;border:1.5px solid #52525b;border-radius:5px;padding:9px;font-size:10px;color:#3f3f46;line-height:1.7;">
          <div class="hint" style="margin-bottom:5px;">수정본</div>
          ## 배포<br>1. 태그를 단다<br>2. <strong>체크리스트를 확인한다</strong><br>3. 파이프라인을 돌린다</div>
      </div>
      <div class="row" style="gap:6px;margin-top:10px;"><div class="btn">올리기</div><div class="btn2">반려</div>
        <div class="hint" style="align-self:center;">반려는 사유 필수 · 팀장 부재 시 관리자가 대신 승인</div></div>
    </div>
  </div>
  <div class="col" style="width:300px;flex:none;gap:9px;">
    <div class="note"><strong style="color:#71717a;">불변식</strong><br>AI가 읽는 것은 살아 있는 문서가 아니라 <strong style="color:#71717a;">승인 시점의 스냅샷</strong>이다.<br>문서를 고쳐도 승인 전까지 AI의 근거는 바뀌지 않는다.</div>
    <div class="note"><strong style="color:#71717a;">승격이 유일한 팀장 승인</strong><br>AI 도구 호출은 자가승인. 팀 지식 승격만 팀장이 누른다.</div>
    <div class="card" style="padding:11px;"><div class="hint" style="margin-bottom:6px;">스냅샷 이력</div>
      <div class="col" style="gap:5px;font-size:10px;color:#3f3f46;">
        <div class="row"><div style="flex-grow:1">8/18 승인</div><div class="hint">그때 것 보기</div></div>
        <div class="row"><div style="flex-grow:1">8/12 승인</div><div class="hint">그때 것 보기</div></div></div></div>
    <div class="card" style="padding:11px;"><div class="hint" style="margin-bottom:6px;">첨부</div>
      <div class="col" style="gap:5px;font-size:10px;color:#3f3f46;"><div>배포_체크리스트.xlsx</div><div>구성도.png</div></div>
      <div class="hint" style="margin-top:6px;">본문이 아니라 내려받기·미리보기 대상 — 맥락에 본문으로 실리지 않는다</div></div>
  </div>
</div>'''))

# ── 10. 만드는 법
P("Skills.dc.html").write_text(page("skills", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">만드는 법</div><div class="sub">같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정합니다.</div></div>
  <div class="btn">새 만드는 법</div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;flex-grow:1;min-height:0;">
  <div class="col" style="width:260px;flex:none;gap:8px;">
    <div class="card" style="padding:0;">
      <div style="padding:7px 10px;font-size:10px;color:#a1a1aa;border-bottom:1px solid #f4f4f5;">공통 (관리자 배포)</div>
      <div style="padding:9px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">기획서 초안 <span class="hint">실행 24</span></div>
      <div style="padding:9px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">회고 정리 <span class="hint">실행 11</span></div>
      <div style="padding:7px 10px;font-size:10px;color:#a1a1aa;border-bottom:1px solid #f4f4f5;">내 것</div>
      <div style="padding:9px 10px;font-size:11px;background:#f4f4f5;">주간 보고</div>
    </div>
    <div class="note">공통 항목은 팀원에게 <strong style="color:#71717a;">편집 컨트롤이 렌더되지 않는다</strong> — «복제해서 내 것으로»만 있다</div>
  </div>
  <div class="col" style="flex-grow:1;gap:10px;min-width:0;">
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:9px;">
        <div class="h2">주간 보고</div>
        <div class="row"><div class="btn2">검사</div><div class="btn2">한 번 돌려보기</div><div class="btn">저장</div></div></div>
      <div class="col" style="gap:8px;">
        <div class="card" style="padding:10px;">
          <div class="row" style="gap:8px;margin-bottom:7px;"><div class="tag">1</div><div style="font-size:11px;flex-grow:1;">지난 주 완료 이슈 수집</div><div class="hint">::</div></div>
          <div class="row" style="gap:14px;font-size:10px;color:#71717a;">
            <div>입력 — 없음</div><div>근거 — 이슈 목록</div><div>되묻기 — 없음</div><div>검사 — 0건이면 중단</div></div>
        </div>
        <div class="card" style="padding:10px;">
          <div class="row" style="gap:8px;margin-bottom:7px;"><div class="tag">2</div><div style="font-size:11px;flex-grow:1;">보고 문단 작성</div><div class="hint">::</div></div>
          <div class="row" style="gap:14px;font-size:10px;color:#71717a;">
            <div>입력 — 대상 독자</div><div>근거 — 팀 문서 · 이슈</div><div>되묻기 — 초안 확인</div><div>검사 — 근거 칩 필수</div></div>
        </div>
        <div class="btn2" style="justify-content:center;">단계 추가</div>
      </div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="hint" style="margin-bottom:7px;">검사 결과</div>
      <div class="row" style="gap:8px;align-items:flex-start;">
        <span style="width:14px;height:14px;border:1.5px solid #52525b;border-radius:50%;flex:none;"></span>
        <div class="col"><div style="font-size:11px;">2단계 — 근거 선언이 비어 있습니다.</div><div class="hint">어느 줄이 왜 틀렸는지 지목한다 · 클릭하면 그 줄로 이동</div></div></div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:7px;"><div class="hint">한 번 돌려보기</div><div class="hint">소요 3.2초</div></div>
      <div style="font-size:11px;color:#3f3f46;line-height:1.7;">이번 주 완료 12건. 온보딩 개선이 8건으로 가장 많았습니다.</div>
      <div class="row" style="gap:6px;margin-top:8px;"><div class="tag">근거 · 이슈 12건</div><div class="hint">시험 결과는 저장되지 않고 버려진다</div></div>
    </div>
  </div>
</div>'''))

# ── 11. 흐름
P("Flow.dc.html").write_text(page("flow", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">흐름</div><div class="sub">주기가 어떻게 흘렀나</div></div>
  <div class="row"><div class="hint">2026-08 2주차 ▾</div><div class="btn2">내보내기</div><div class="btn">회고 초안</div></div>
</div>
<div class="row" style="gap:6px;flex-wrap:wrap;">
  <div class="tag" style="background:#f4f4f5;color:#27272a;">남은 양</div><div class="tag">처리량</div><div class="tag">상태별 정체</div>
  <div class="tag">컨트롤</div><div class="tag">에픽</div><div class="tag">버전</div><div class="tag">주기 리포트</div>
</div>
<div class="row" style="gap:12px;align-items:stretch;">
  <div class="card" style="flex:2;padding:14px;">
    <div class="row" style="justify-content:space-between;margin-bottom:10px;"><div class="h2">남은 양 추이</div><div class="hint">기준: 크기</div></div>
    <div style="position:relative;height:170px;border-left:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7;">
      <div style="position:absolute;left:0;top:14px;width:88%;height:1px;background:#e4e4e7;"></div>
      <div style="position:absolute;left:4%;top:18px;width:26%;height:2px;background:#a1a1aa;transform:rotate(8deg);transform-origin:left;"></div>
      <div style="position:absolute;left:30%;top:52px;width:20%;height:2px;background:#a1a1aa;"></div>
      <div style="position:absolute;left:50%;top:52px;width:34%;height:2px;background:#a1a1aa;transform:rotate(14deg);transform-origin:left;"></div>
      <div style="position:absolute;left:29%;top:44px;width:15px;height:15px;border:1.5px solid #52525b;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;font-size:9px;">!</div>
      <div style="position:absolute;left:33%;top:26px;font-size:9px;color:#3f3f46;">8일차 — 꺾임</div>
    </div>
    <div class="hint" style="margin-top:8px;">꺾인 지점을 클릭하면 그때 무슨 일이 있었는지 나온다</div>
  </div>
  <div class="col" style="flex:1;gap:10px;">
    <div class="card" style="padding:12px;">
      <div class="hint" style="margin-bottom:8px;">8일차에 있었던 일</div>
      <div class="col" style="gap:6px;font-size:11px;color:#3f3f46;">
        <div class="row"><div style="flex-grow:1">이슈 5건 추가</div><div class="hint">→</div></div>
        <div class="row"><div style="flex-grow:1">WGL-138 되돌아감 (검토 중 → 할 일)</div><div class="hint">→</div></div>
        <div class="row"><div style="flex-grow:1">예외 완료 1건</div><div class="hint">→</div></div>
      </div>
    </div>
    <div class="card" style="padding:12px;">
      <div class="hint" style="margin-bottom:8px;">회고 초안</div>
      <div style="font-size:11px;color:#3f3f46;line-height:1.8;">
        8일차에 이슈 5건이 추가되었다.<br>WGL-138이 한 번 되돌아갔다.<br>예외 완료가 1건 있었다.</div>
      <div class="hint" style="margin-top:8px;">사실까지만 쓴다 — «속도가 느렸다» 같은 평가·해석은 하지 않는다</div>
      <div class="btn2" style="margin-top:9px;padding:4px 9px;">내 메모로 저장</div>
    </div>
  </div>
</div>
<div class="note">개인별 집계 화면은 만들지 않는다 · 지표 점을 클릭하면 그것을 구성한 이슈 목록으로 간다</div>'''))

# ── 12. 내보내기
P("Releases.dc.html").write_text(page("releases", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">내보내기</div><div class="sub">무엇을 언제 내보냈나</div></div>
  <div class="btn">새 내보내기</div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;flex-grow:1;min-height:0;">
  <div class="col" style="width:240px;flex:none;gap:8px;">
    <div class="card" style="padding:0;">
      <div style="padding:9px 10px;font-size:11px;background:#f4f4f5;border-bottom:1px solid #f4f4f5;">v0.3 <span class="hint">진행 · 8/28 예정</span></div>
      <div style="padding:9px 10px;font-size:11px;border-bottom:1px solid #f4f4f5;">v0.2 <span class="hint">내보냄 · 8/12</span></div>
      <div style="padding:9px 10px;font-size:11px;">v0.1 <span class="hint">내보냄 · 7/29</span></div>
    </div>
    <div class="note">이슈의 «포함 버전» 필드와 <strong style="color:#71717a;">양방향</strong>이다 — 어느 쪽에서 바꿔도 반대쪽에 반영된다</div>
  </div>
  <div class="col" style="flex-grow:1;gap:10px;min-width:0;">
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:9px;">
        <div class="row" style="gap:8px;"><div class="h2">v0.3</div><div class="tag">진행</div><div class="hint">예정 8/28</div></div>
        <div class="row"><div class="btn2">이슈 담기</div><div class="btn">설명 초안</div></div></div>
''' + tbl(["76px","1fr","70px","80px"], [
    ["키","제목","상태","작업"],
    ['<span class="k">WGL-142</span>','로그인 착지 판정','완료','<span class="hint">빼기</span>'],
    ['<span class="k">WGL-129</span>','근거 칩 → 문단 앵커','완료','<span class="hint">빼기</span>'],
    ['<span class="k">WGL-131</span>','전이 조건 편집기','할 일','<span class="hint">빼기</span>'],
]) + '''
    </div>
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:8px;"><div class="hint">설명 초안</div><div class="btn2" style="padding:3px 8px;">확정</div></div>
      <div class="col" style="gap:7px;">
        <div class="row" style="align-items:flex-start;gap:8px;"><div style="font-size:11px;flex-grow:1;">세션이 만료돼도 보던 화면으로 돌아옵니다.</div><div class="tag">근거 WGL-142</div></div>
        <div class="row" style="align-items:flex-start;gap:8px;"><div style="font-size:11px;flex-grow:1;">AI 초안의 근거를 눌러 원문 문단으로 갈 수 있습니다.</div><div class="tag">근거 WGL-129</div></div>
      </div>
      <div class="hint" style="margin-top:8px;">완료 이슈를 근거로 만든 초안 — 사람이 고쳐 확정한다</div>
    </div>
    <div class="note">미완료 이슈가 남은 채 «내보냄»으로 바꾸려 하면 경고하고 이동 대상을 묻는다</div>
  </div>
</div>'''))

# ── 13. 되짚기
P("Trace.dc.html").write_text(page("trace", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">되짚기</div><div class="sub">근거를 끝까지 따라간다</div></div>
  <div class="row"><div class="hint">기간 ▾</div><div class="hint">사람 ▾</div><div class="hint">행위 ▾</div>
    <div class="hint" style="border-left:1px solid #e4e4e7;padding-left:10px;">전체 조회는 팀장 이상</div></div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;flex-grow:1;min-height:0;">
  <div class="col" style="width:300px;flex:none;gap:8px;">
''' + tbl(["1fr","70px"], [
    ["실행","시각"],
    ['에픽 채우기 · 온보딩 개선','8/19 10:12'],
    ['이슈로 쪼개기 · 12건','8/18 16:40'],
    ['크기 추정 · WGL-142','8/18 11:03'],
    ['회고 초안 · 2주차','8/17 18:20'],
]) + '''
  </div>
  <div class="col" style="flex-grow:1;gap:10px;min-width:0;">
    <div class="card" style="padding:12px;">
      <div class="row" style="justify-content:space-between;margin-bottom:10px;">
        <div class="h2">에픽 채우기 · 온보딩 개선</div><div class="hint">8/19 10:12 · 홍길동 · 4.1초</div></div>
      <div class="col" style="gap:10px;">
        <div class="col" style="gap:5px;"><div class="hint">그때 실린 문서 스냅샷</div>
          <div class="card" style="padding:9px;">
            <div class="row" style="font-size:11px;"><div style="flex-grow:1">API 컨벤션 · 8/18 승인본</div><div class="tag">그때 것 보기</div><div class="hint">지금 것과 대조</div></div>
            <div class="row" style="font-size:11px;margin-top:6px;"><div style="flex-grow:1">온보딩 흐름 · 8/15 승인본</div><div class="tag">그때 것 보기</div><div class="hint">지금 것과 대조</div></div></div></div>
        <div class="col" style="gap:5px;"><div class="hint">그때의 만드는 법</div>
          <div class="card" style="padding:9px;"><div class="row" style="font-size:11px;"><div style="flex-grow:1">에픽 채우기 · v3</div><div class="tag">그때 것 보기</div></div></div></div>
        <div class="col" style="gap:5px;"><div class="hint">입력값</div>
          <div class="card" style="padding:9px;font-size:10px;font-family:ui-monospace,monospace;color:#3f3f46;">epic: 온보딩 개선 / scope: 목표·범위·완료의 뜻</div></div>
        <div class="col" style="gap:5px;"><div class="hint">도구 호출 4건</div>
          <div class="card" style="padding:0;">
            <div class="row" style="padding:8px 10px;border-bottom:1px solid #f4f4f5;font-size:11px;"><div style="flex-grow:1">문서 검색</div><div class="hint">입출력 펼치기 ▾</div></div>
            <div class="row" style="padding:8px 10px;border-bottom:1px solid #f4f4f5;font-size:11px;"><div style="flex-grow:1">문단 읽기 ×2</div><div class="hint">▾</div></div>
            <div class="row" style="padding:8px 10px;font-size:11px;"><div style="flex-grow:1">초안 생성</div><div class="hint">▾</div></div></div></div>
        <div class="col" style="gap:5px;"><div class="hint">승인</div>
          <div class="card" style="padding:9px;font-size:11px;">자가승인 · 홍길동 · 8/19 10:12 <span class="hint">— 자동 승인을 누가 켰는지까지 남는다</span></div></div>
      </div>
    </div>
    <div class="note"><strong style="color:#71717a;">불변식 둘</strong> — 기록은 지워지지 않는다(관리자도 못 고친다). 기록에 실패하면 그 행위 자체가 실패한다.<br>이 화면에 수정·삭제 컨트롤이 없는 것은 권한 문제가 아니라 <strong style="color:#71717a;">경로 부재</strong>다.</div>
  </div>
</div>'''))

# ── 14. 캘린더
P("Calendar.dc.html").write_text(page("calendar", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">캘린더</div><div class="sub">2026년 8월</div></div>
  <div class="row"><div class="btn2">월</div><div class="btn2">주</div><div class="hint" style="align-self:center;padding:0 6px;">레이어</div>
    <div class="tag" style="background:#f4f4f5;color:#27272a;">팀 일정</div><div class="tag">내 이슈 마감</div><div class="btn">새 일정</div></div>
</div>
<div class="card" style="flex-grow:1;padding:0;overflow:hidden;">
  <div class="row" style="border-bottom:1px solid #e4e4e7;background:#f4f4f5;">
    ''' + "".join('<div class="hint" style="flex:1;padding:8px 10px;">%s</div>' % d for d in ["월","화","수","목","금","토","일"]) + '''
  </div>
  <div class="row" style="align-items:stretch;border-bottom:1px solid #f4f4f5;min-height:100px;">
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">17</div>
      <div style="margin-top:6px;border-left:3px solid #52525b;padding:3px 6px;font-size:10px;background:#f4f4f5;">주기 시작</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">18</div>
      <div style="margin-top:6px;border-left:3px solid #52525b;padding:3px 6px;font-size:10px;background:#f4f4f5;">10:00 주기 계획</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">19</div>
      <div style="margin-top:6px;border-left:3px dashed #a1a1aa;padding:3px 6px;font-size:10px;">WGL-138 마감</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">20</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">21</div>
      <div style="margin-top:6px;border-left:3px solid #52525b;padding:3px 6px;font-size:10px;background:#f4f4f5;">14:00 팀 리뷰</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;background:#fafafa;"><div class="k">22</div></div>
    <div style="flex:1;padding:8px;background:#fafafa;"><div class="k">23</div></div>
  </div>
  <div class="row" style="align-items:stretch;min-height:100px;">
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">24</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">25</div>
      <div style="margin-top:6px;border-left:3px dashed #a1a1aa;padding:3px 6px;font-size:10px;">WGL-131 마감</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">26</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">27</div>
      <div style="margin-top:6px;border-left:3px solid #52525b;padding:3px 6px;font-size:10px;background:#f4f4f5;">17:00 회고</div>
      <div style="margin-top:4px;border-left:3px solid #52525b;padding:3px 6px;font-size:10px;background:#f4f4f5;">주기 종료</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;"><div class="k">28</div>
      <div style="margin-top:6px;border-left:3px solid #52525b;padding:3px 6px;font-size:10px;background:#f4f4f5;">v0.3 내보내기 예정</div></div>
    <div style="flex:1;padding:8px;border-right:1px solid #f4f4f5;background:#fafafa;"><div class="k">29</div></div>
    <div style="flex:1;padding:8px;background:#fafafa;"><div class="k">30</div></div>
  </div>
</div>
<div class="row" style="gap:14px;">
  <div class="note" style="flex:1"><strong style="color:#71717a;">자동 등록</strong> — 주기 시작·종료·계획·회고·내보내기 예정일은 사람이 옮겨 적지 않는다. 주기를 시작하면 막대가 생긴다.</div>
  <div class="note" style="flex:1"><strong style="color:#71717a;">마감 레이어</strong> — 이슈를 다른 날짜로 끌면 마감이 바뀌고 활동 이력에 남는다. 이슈 한 장의 날짜 입력이 대체 경로.</div>
  <div class="note" style="flex:1"><strong style="color:#71717a;">회사 일정 없음</strong> — M365 연동 없이 진행. 자체 캘린더가 팀 일정의 정본이다.</div>
</div>'''))

# ── 15. 프로젝트 설정 (워크플로 탭)
P("Settings.dc.html").write_text(page("project-settings", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">프로젝트 설정</div><div class="sub">이 프로젝트가 어떻게 굴러가는지의 정의 · 팀장 이상</div></div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;flex-grow:1;min-height:0;">
  <div class="col" style="width:170px;flex:none;gap:2px;">
    <div class="ri">일반</div><div class="ri">상태</div><div class="ri on">워크플로</div>
    <div class="ri">이슈 타입</div><div class="ri">필드</div><div class="ri">화면 배치</div>
    <div class="ri">판</div><div class="ri">권한</div><div class="ri">알림</div><div class="ri">자동화</div><div class="ri">컴포넌트</div>
  </div>
  <div class="col" style="flex-grow:1;gap:10px;min-width:0;">
    <div class="row" style="justify-content:space-between;">
      <div class="col"><div class="h2">워크플로</div><div class="sub">어느 상태에서 어느 상태로 갈 수 있는지, 그때 무엇을 보고 무엇이 따라 일어나는지.</div></div>
      <div class="row"><div class="btn2">되돌리기</div><div class="btn">저장</div></div></div>
    <div class="row" style="gap:12px;align-items:stretch;">
      <div class="card" style="flex:1.4;padding:14px;">
        <div class="row" style="justify-content:space-between;margin-bottom:10px;"><div class="hint">그래프</div><div class="hint">모든 상태 간 이동 허용 ☐</div></div>
        <div style="position:relative;height:180px;">
          <div style="position:absolute;left:0;top:70px;border:1.5px solid #52525b;border-radius:5px;padding:7px 12px;font-size:11px;background:#fff;">할 일</div>
          <div style="position:absolute;left:110px;top:74px;font-size:11px;color:#a1a1aa;">──▶</div>
          <div style="position:absolute;left:160px;top:70px;border:1.5px solid #52525b;border-radius:5px;padding:7px 12px;font-size:11px;background:#fff;">진행 중</div>
          <div style="position:absolute;left:275px;top:74px;font-size:11px;color:#a1a1aa;">──▶</div>
          <div style="position:absolute;left:325px;top:70px;border:2px solid #27272a;border-radius:5px;padding:7px 12px;font-size:11px;background:#f4f4f5;">검토 중</div>
          <div style="position:absolute;left:440px;top:74px;font-size:11px;color:#a1a1aa;">──▶</div>
          <div style="position:absolute;left:490px;top:70px;border:1.5px solid #52525b;border-radius:5px;padding:7px 12px;font-size:11px;background:#fff;">완료</div>
          <div style="position:absolute;left:200px;top:130px;font-size:10px;color:#a1a1aa;">◀── 되돌리기 (진행 중 ← 검토 중)</div>
        </div>
        <div class="hint">그래프는 드래그 · <strong style="color:#71717a;">전이 표로도 같은 편집</strong>이 가능하다(키보드 완주)</div>
      </div>
      <div class="card" style="flex:1;padding:14px;">
        <div class="row" style="gap:6px;margin-bottom:10px;"><div class="tag" style="background:#f4f4f5;color:#27272a;">조건</div><div class="tag">검증</div><div class="tag">후처리</div></div>
        <div class="hint" style="margin-bottom:8px;">전이: 검토 중 → 완료</div>
        <div class="col" style="gap:7px;">
          <div class="card" style="padding:9px;font-size:11px;">역할 = 팀장 <span class="hint">— 팀원에게는 이 전이가 보이지 않는다</span></div>
          <div class="btn2" style="justify-content:center;padding:5px;">조건 추가</div>
          <div class="hint" style="margin-top:6px;">검증 (미충족이면 막고 사유 목록)</div>
          <div class="card" style="padding:9px;font-size:11px;">담당 필수</div>
          <div class="card" style="padding:9px;font-size:11px;">하위태스크 전부 완료</div>
          <div class="card" style="padding:9px;font-size:11px;">완료의 뜻 대조</div>
          <div class="hint" style="margin-top:6px;">후처리 (실패하면 전이 롤백)</div>
          <div class="card" style="padding:9px;font-size:11px;">완료 일시 기록 · 워처에게 알림</div>
        </div>
      </div>
    </div>
    <div class="card" style="padding:12px;border:1.5px solid #52525b;background:#f4f4f5;">
      <div class="hint" style="margin-bottom:5px;">저장 시 영향</div>
      <div style="font-size:12px;color:#27272a;">이슈 12건의 상태가 바뀝니다. 3건이 갈 곳이 없어집니다.</div>
    </div>
    <div class="note">조건 미충족은 <strong style="color:#71717a;">선택지 비노출</strong>, 검증 미충족은 <strong style="color:#71717a;">차단 + 사유 목록</strong> — 둘을 섞지 않는다 · 저장하면 판 · 이슈 한 장 · 흐름 축이 동시에 바뀐다</div>
  </div>
</div>'''))

# ── 16. 공통 만드는 법 (관리자)
P("TeamSkills.dc.html").write_text(page("team-skills", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">공통 만드는 법</div><div class="sub">전원이 쓸 수 있는 절차입니다. 팀원은 실행만 하고 고치지 못합니다.</div></div>
  <div class="hint">관리자만</div>
</div>
<div class="col" style="gap:8px;">
  <div class="row"><div class="h2">배포됨</div><div class="hint">2</div></div>
''' + tbl(["1fr","90px","80px","70px","70px"], [
    ["이름","만든 사람","배포일","실행 수","작업"],
    ['기획서 초안','홍길동','8/10','24','<span class="hint">내리기</span>'],
    ['회고 정리','김철수','8/12','11','<span class="hint">내리기</span>'],
]) + '''
</div>
<div class="col" style="gap:8px;">
  <div class="row"><div class="h2">배포 후보</div><div class="hint">3</div></div>
''' + tbl(["1fr","90px","1fr"], [
    ["이름","만든 사람","작업"],
    ['주간 보고','홍길동','<span class="hint">내용 보기</span> &nbsp; <span class="btn2" style="padding:3px 9px;">전원에게 배포</span>'],
    ['리서치 요약','김철수','<span class="hint">내용 보기</span> &nbsp; <span class="btn2" style="padding:3px 9px;">전원에게 배포</span>'],
    ['릴리스 노트','홍길동','<span class="hint">내용 보기</span> &nbsp; <span class="btn2" style="padding:3px 9px;">전원에게 배포</span>'],
]) + '''
</div>
<div class="row" style="gap:14px;">
  <div class="note" style="flex:1"><strong style="color:#71717a;">왜 관리자만인가</strong><br>문서는 읽히지만 만드는 법은 <strong style="color:#71717a;">실행된다</strong>. 잘못된 절차가 전원에게 퍼지면 산출물이 전부 같은 방향으로 틀어진다.</div>
  <div class="note" style="flex:1"><strong style="color:#71717a;">내려도 근거는 남는다</strong><br>배포를 내리면 목록에서 사라지되, 이미 그 절차로 만든 산출물의 근거는 되짚기에 그대로 있다.</div>
  <div class="note" style="flex:1"><strong style="color:#71717a;">여기 없는 것</strong><br>AI 설정 · 모델 선택 · 계정 관리 · 설치 마법사. 전부 서버 구축 시점에 정해진다.</div>
</div>'''))

# ── canvas.json
pages = [
    ("in", "들어오기", [("Entry.dc.html","관문"),("Today.dc.html","오늘")]),
    ("work", "일", [("Epics.dc.html","에픽"),("Issues.dc.html","이슈 목록"),("Issue.dc.html","이슈 한 장"),("Board.dc.html","판")]),
    ("make", "만들기", [("CodeSession.dc.html","짓는 자리"),("CraftSession.dc.html","만드는 자리"),("Skills.dc.html","만드는 법")]),
    ("know", "지식", [("Knowledge.dc.html","팀이 아는 것")]),
    ("back", "되돌아보기", [("Flow.dc.html","흐름"),("Releases.dc.html","내보내기"),("Trace.dc.html","되짚기")]),
    ("cal", "일정", [("Calendar.dc.html","캘린더")]),
    ("set", "설정", [("Settings.dc.html","프로젝트 설정"),("TeamSkills.dc.html","공통 만드는 법")]),
]
arts, plist = [], []
for pid, pname, items in pages:
    plist.append({"id": pid, "name": pname})
    for i,(f,t) in enumerate(items):
        arts.append({"file": f, "title": t, "page": pid, "x": (i%3)*1520, "y": (i//3)*980, "w": W, "h": H})
# Main 필요 — Entry 를 Main 으로
P("Main.dc.html").write_text(P("Entry.dc.html").read_text())
P("Entry.dc.html").unlink()
for a in arts:
    if a["file"] == "Entry.dc.html": a["file"] = "Main.dc.html"

P("canvas.json").write_text(json.dumps({
  "pages": plist,
  "artboards": arts,
  "annotations": [
    {"id":"fixed","x":3040,"y":0,"w":460,"page":"in",
     "text":"서버 구축 시점에 정해지는 것\\n\\n앱 안에 설정 화면이 없다.\\n\\n· 서버 주소 — 앱 배포 형상\\n· 팀 — 서버 1대 = 팀 1개\\n· AI 엔드포인트 · 인증\\n· 용도별 모델 (코드 / 글)\\n· 계정과 역할\\n· 프로젝트 참여 (전원 자동)\\n\\n앱이 하는 일은 받은 계정으로 로그인해서 일하는 것뿐이다."},
    {"id":"context","x":3040,"y":0,"w":460,"page":"make",
     "text":"맥락 단위는 에픽\\n\\n자리를 열면 그 에픽의\\n· 팀 문서 승인 스냅샷\\n· 하위 이슈 전부\\n· 이슈 코멘트\\n· 내 개인 메모\\n가 통째로 실린다.\\n\\n복붙 0회. 이게 제품의 존재 이유다.\\n\\n자리는 전부 개인 소유 — 남의 자리는 보이지 않는다."},
    {"id":"approve","x":3040,"y":980,"w":460,"page":"make",
     "text":"승인은 두 갈래뿐\\n\\n1. 자가승인 — 내 로컬에만 영향을 주는 것\\n   (파일 쓰기 · 명령 실행)\\n   «이 자리에서는 다음부터 묻지 않기» 가능\\n\\n2. 팀장 승인 — 팀 지식 승격 하나뿐\\n\\n자동 승인에서 언제나 제외:\\n· 계획 승인\\n· 되돌릴 수 없는 명령\\n· 팀 지식 승격 확정\\n· 공유 상태 변경(판의 카드)"},
    {"id":"level","x":3040,"y":0,"w":460,"page":"work",
     "text":"레벨 3단 고정\\n\\n에픽\\n └ 스토리 · 태스크 · 버그   (등록 시 셋 중 선택)\\n    └ 하위태스크            (하위 등록 시 자동)\\n\\n타입은 늘어도 레벨은 안 는다.\\n에픽은 이슈 줄에 섞이지 않는다 — 스윔레인 머리로만."},
  ],
  "launch": {"view":"canvas","page":"in"}
}, ensure_ascii=False, indent=2))

# ── 17. 짓는 자리 — 로컬 접근 승인 내역
P("LocalAccess.dc.html").write_text(page("code-session", '''
<div class="row" style="justify-content:space-between;">
  <div class="col"><div class="h1">로컬 접근</div><div class="sub">탐색은 승인받은 범위 안에서만 진행합니다. 범위 밖은 도구가 거부합니다.</div></div>
  <div class="row"><div class="btn2">제외 경로</div><div class="btn">폴더 승인</div></div>
</div>
<div class="row" style="gap:14px;align-items:flex-start;flex-grow:1;min-height:0;">
  <div class="col" style="flex-grow:1;gap:12px;min-width:0;">
    <div class="col" style="gap:7px;">
      <div class="row"><div class="h2">승인된 폴더</div><div class="hint">2</div></div>
''' + tbl(["1.6fr","90px","80px","90px","1fr"], [
    ["경로","권한","등급","승인","작업"],
    ['<span style="font-family:ui-monospace,monospace;font-size:10px;">~/work/waggle</span>','읽기 + 쓰기','작업 폴더','8/19 09:40<br><span class="hint">홍길동</span>','<span class="hint">권한 바꾸기 · 철회</span>'],
    ['<span style="font-family:ui-monospace,monospace;font-size:10px;">~/work/design-tokens</span>','읽기','참고 폴더','8/19 09:42<br><span class="hint">홍길동</span>','<span class="hint">권한 바꾸기 · 철회</span>'],
]) + '''
      <div class="hint">참고 폴더에는 <strong style="color:#71717a;">쓰기 도구가 유효 집합에서 빠진다</strong> — 승인 거부가 아니라 호출 자체가 불가능</div>
    </div>

    <div class="col" style="gap:7px;">
      <div class="row"><div class="h2">제외 경로</div><div class="hint">승인해도 읽히지 않는다</div></div>
      <div class="card" style="padding:12px;">
        <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:9px;">
          <div class="tag">.env <span class="hint">기본</span></div>
          <div class="tag">*.pem <span class="hint">기본</span></div>
          <div class="tag">.ssh/ <span class="hint">기본</span></div>
          <div class="tag">*credential* <span class="hint">기본</span></div>
          <div class="tag">*secret* <span class="hint">기본</span></div>
          <div class="tag">infra/compose/.env.local ×</div>
        </div>
        <div class="row"><div class="in" style="flex-grow:1;color:#a1a1aa;">경로 또는 패턴 추가</div><div class="btn2">추가</div></div>
      </div>
    </div>

    <div class="col" style="gap:7px;">
      <div class="row"><div class="h2">차단된 접근</div><div class="hint">3</div></div>
''' + tbl(["90px","1.6fr","1fr"], [
    ["시각","경로","사유"],
    ['8/19 10:14','<span style="font-family:ui-monospace,monospace;font-size:10px;">~/other-project/src</span>','승인 범위 밖'],
    ['8/19 10:12','<span style="font-family:ui-monospace,monospace;font-size:10px;">~/work/waggle/.env</span>','제외 경로 (기본)'],
    ['8/19 09:58','<span style="font-family:ui-monospace,monospace;font-size:10px;">~/work/waggle/../secrets</span>','정규화 후 범위 밖 (상대 경로)'],
]) + '''
      <div class="hint">무엇을 읽으려 했는지 사람이 확인할 수 있다 — 조용히 실패하지 않는다</div>
    </div>
  </div>

  <div class="col" style="width:330px;flex:none;gap:10px;">
    <div class="card" style="padding:12px;">
      <div class="hint" style="margin-bottom:8px;">자리에서 범위 밖을 읽으려 할 때</div>
      <div class="card" style="padding:10px;background:#fafafa;">
        <div class="row" style="align-items:flex-start;gap:8px;margin-bottom:8px;">
          <span style="width:14px;height:14px;border:1.5px solid #52525b;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:9px;">!</span>
          <div class="col"><div style="font-size:11px;color:#3f3f46;">승인 범위 밖입니다</div>
            <div style="font-size:10px;font-family:ui-monospace,monospace;color:#71717a;">~/other-project/src</div></div></div>
        <div class="row" style="gap:6px;"><div class="btn" style="padding:4px 9px;">이 폴더 승인</div><div class="btn2" style="padding:4px 9px;">건너뛰기</div></div>
      </div>
    </div>

    <div class="note"><strong style="color:#71717a;">왜 폴더 단위인가</strong><br>
      파일마다 승인 → 조사 한 번에 수십 번 묻는다. 아무도 안 쓴다.<br>
      무제한 읽기 → 홈·다른 프로젝트·비밀 파일까지 읽힌다.<br>
      <strong style="color:#71717a;">폴더 단위 승인 내역</strong> → 한 번 승인, 범위가 화면에 보이고, 밖은 거부.</div>

    <div class="note"><strong style="color:#71717a;">읽기가 «무승인»인 이유</strong><br>
      아무 데나 읽어도 된다는 뜻이 아니다. <strong style="color:#71717a;">폴더 승인이 이미 그 권한을 준 것</strong>이고, 승인 내역이 곧 읽기 권한의 경계다.</div>

    <div class="note"><strong style="color:#71717a;">기록</strong><br>
      승인 · 권한 변경 · 철회 · 차단이 전부 기록에 남는다. 철회하면 그 폴더의 파일이 다음 턴부터 맥락에서 빠진다.</div>

    <div class="note"><strong style="color:#71717a;">이미지 입력 없음</strong><br>
      사내 모델이 지원하지 않는다. 첨부 UI를 만들지 않는다 — 무반응 버튼을 두지 않기 위해서다.</div>
  </div>
</div>''', topextra='<div class="chip">에픽 온보딩 개선</div>'))
