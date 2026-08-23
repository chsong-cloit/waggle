import pathlib, json, re
P = pathlib.Path
W, H = 2020, 1060
SCR_W, SCR_H = 1480, 990

CSS = """
 body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif}
 a{color:#52525b}
 .wrap{width:%dpx;height:%dpx;box-sizing:border-box;display:flex;background:#e7e5e4;padding:22px;gap:20px}
 .spec{width:474px;flex:none;display:flex;flex-direction:column;gap:11px;overflow:hidden}
 .sbadge{align-self:flex-start;background:#27272a;color:#fafafa;font-size:9px;padding:3px 9px;border-radius:3px;letter-spacing:.05em}
 .stitle{font-size:19px;color:#1c1917;line-height:1.3}
 .sstate{font-size:12px;color:#44403c;line-height:1.6}
 .sec{background:#fafaf9;border:1px solid #d6d3d1;border-radius:6px;padding:11px 13px}
 .sech{font-size:9px;color:#78716c;letter-spacing:.06em;margin-bottom:7px}
 .sli{font-size:10px;color:#292524;line-height:1.65;padding-left:11px;position:relative;margin-bottom:5px}
 .sli:before{content:"·";position:absolute;left:2px;color:#a8a29e}
 .frame{flex-grow:1;display:flex;flex-direction:column;min-width:0}
 .flabel{font-size:9px;color:#78716c;letter-spacing:.06em;margin-bottom:7px}
 .win{width:%dpx;height:%dpx;background:#fafafa;display:flex;border:2px solid #27272a;border-radius:3px;overflow:hidden}
 .rail{width:170px;flex:none;background:#fff;border-right:1px solid #e4e4e7;padding:12px 9px;display:flex;flex-direction:column;gap:1px}
 .rg{font-size:8px;color:#a1a1aa;padding:9px 8px 3px;letter-spacing:.05em}
 .ri{font-size:11px;color:#52525b;padding:5px 8px;border-radius:4px}
 .ri.on{background:#f4f4f5;color:#27272a;border:1px solid #d4d4d8}
 .main{flex-grow:1;display:flex;flex-direction:column;min-width:0}
 .top{height:42px;flex:none;border-bottom:1px solid #e4e4e7;background:#fff;display:flex;align-items:center;gap:10px;padding:0 16px}
 .search{width:260px;height:26px;border:1px solid #e4e4e7;border-radius:5px;display:flex;align-items:center;padding:0 9px;font-size:10px;color:#a1a1aa}
 .body{flex-grow:1;padding:16px 20px;display:flex;flex-direction:column;gap:13px;overflow:hidden}
 .h1{font-size:16px;color:#27272a}
 .h2{font-size:12px;color:#27272a}
 .sub{font-size:10px;color:#71717a}
 .hint{font-size:9px;color:#a1a1aa}
 .card{border:1px solid #e4e4e7;border-radius:7px;background:#fff}
 .btn{border:1.5px solid #52525b;border-radius:5px;background:#f4f4f5;padding:5px 11px;font-size:10px;color:#27272a;display:inline-flex;align-items:center}
 .btn2{border:1px solid #d4d4d8;border-radius:5px;background:#fff;padding:5px 11px;font-size:10px;color:#52525b;display:inline-flex;align-items:center}
 .in{border:1.5px solid #a1a1aa;border-radius:5px;background:#fff;height:29px;display:flex;align-items:center;padding:0 9px;font-size:11px;color:#3f3f46}
 .note{border:1px dashed #d4d4d8;border-radius:5px;padding:8px 10px;font-size:9px;color:#a1a1aa;line-height:1.65}
 .row{display:flex;gap:7px;align-items:center}
 .col{display:flex;flex-direction:column}
 .tag{border:1px solid #d4d4d8;border-radius:3px;padding:1px 5px;font-size:8px;color:#52525b}
 .k{font-size:9px;color:#71717a;font-variant-numeric:tabular-nums}
 .warn{border-left:3px solid #52525b;background:#f4f4f5;padding:7px 10px}
 .mono{font-family:ui-monospace,monospace;font-size:9px}
""" % (W, H, SCR_W, SCR_H)

RAIL = [("일",[("epics","에픽"),("issues","이슈"),("board","보드"),("flow","리포트"),("releases","릴리스")]),
        ("지식",[("knowledge","팀 문서"),("skills","스킬")]),
        ("세션",[("code","코딩 세션"),("gen","일반 세션")]),
        ("기록",[("trace","실행 이력")]),
        ("일정",[("calendar","캘린더")]),
        ("설정",[("settings","프로젝트 설정"),("org","조직 설정")])]

def rail(a):
    o=['<div class="rail">','<div class="row" style="padding:2px 8px 10px;gap:7px"><div style="width:19px;height:19px;border:1.5px dashed #a1a1aa;border-radius:5px"></div><div style="font-size:12px;color:#3f3f46">Waggle</div></div>',
       '<div class="ri%s">홈</div>'%(" on" if a=="home" else "")]
    for g,items in RAIL:
        o.append('<div class="rg">%s</div>'%g)
        for sid,nm in items: o.append('<div class="ri%s">%s</div>'%(" on" if a==sid else "",nm))
    o.append('<div style="margin-top:auto;padding:7px;font-size:9px;color:#a1a1aa">홍길동 · 팀원</div></div>')
    return "".join(o)

def top(extra=""):
    return ('<div class="top"><div class="search">검색<span style="margin-left:auto">/</span></div><div style="flex-grow:1"></div>%s'
            '<div class="tag">실행 1</div><div class="tag">대기 3</div><div class="tag" style="border-color:#52525b">보내지 못한 변경 2</div><div style="width:21px;height:21px;border-radius:50%%;border:1px solid #d4d4d8"></div></div>')%extra

SCREENS = []
NOTE_RE = re.compile(r'<div class="note"[^>]*>((?:(?!</div>).)*?)</div>', re.S)

def _strip(h):
    h = re.sub(r"<br\s*/?>", " / ", h)
    h = re.sub(r"<[^>]+>", "", h)
    return re.sub(r"\s+", " ", h).strip()

def screen(fid, page, title, state, when, reqs, body, active="", chrome=True, topextra="", does=None, careful=None):
    # 화면 안에 섞인 설명 박스를 뽑아 설명 패널로 옮긴다 — 화면에는 UI만 남는다
    rules = [_strip(m) for m in NOTE_RE.findall(body)]
    body = NOTE_RE.sub("", body)
    prev = None
    while prev != body:                      # 빈 껍데기를 안쪽부터 반복 제거
        prev = body
        body = re.sub(r'<div[^>]*>\s*</div>', "", body)

    inner = (rail(active)+'<div class="main">'+top(topextra)+'<div class="body">'+body+'</div></div>') if chrome else ('<div class="main" style="align-items:center;justify-content:center">'+body+'</div>')

    def sec(h, items):
        if not items: return ""
        return '<div class="sec"><div class="sech">%s</div>%s</div>' % (h, "".join('<div class="sli">%s</div>'%i for i in items))

    spec = ('<div class="spec">'
      '<div class="sbadge">설명 — 화면에 넣지 않습니다</div>'
      '<div class="stitle">%s</div>'
      '<div class="sstate">%s</div>'
      '%s%s%s%s</div>') % (
        title, state,
        sec("언제 나타나나", [when]),
        sec("여기서 할 수 있는 것", does or DOES.get(fid, [])),
        sec("설계 규칙 — 왜 이렇게 만드나", rules),
        sec("담당 요구사항", [reqs]) + (sec("주의", careful) if careful else ""))

    html = ('<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<script src="./support.js"></script>\n</head>\n<body>\n<x-dc>\n'
            '<helmet><style>%s</style></helmet>\n'
            '<div class="wrap">%s'
            '<div class="frame"><div class="flabel">▼ 이 테두리 안이 실제 화면입니다</div><div class="win">%s</div></div>'
            '</div>\n</x-dc>\n'
            '<script data-dc-script data-props=\'{}\'>\nclass Component extends DCLogic { renderVals(){return {}} }\n</script>\n</body>\n</html>\n'
            % (CSS, spec, inner))
    P(fid+".dc.html").write_text(html)
    SCREENS.append((fid+".dc.html", page, title))

def tbl(cols, rows, head=True):
    g="grid-template-columns:%s;"%" ".join(cols)
    o=['<div class="card">']
    if head:
        o.append('<div style="display:grid;%sgap:9px;padding:7px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5">%s</div>'%(g,"".join('<div class="hint">%s</div>'%c for c in rows[0]))); rows=rows[1:]
    for r in rows:
        o.append('<div style="display:grid;%sgap:9px;padding:9px 11px;border-bottom:1px solid #f4f4f5;font-size:10px;color:#3f3f46;align-items:center">%s</div>'%(g,"".join('<div>%s</div>'%c for c in r)))
    o.append('</div>'); return "".join(o)


DOES = {
"Login1":["아이디·비밀번호를 입력한다","비밀번호 표시 토글로 평문 확인","Enter로 폼 어디서든 제출","상단 내 계정 → 로그아웃(세션·로컬 캐시 삭제)"],
"Login2":["같은 자격 증명으로 재시도","오류 문구를 읽고 기다릴지 판단","(서버 주소를 고치는 컨트롤은 없다 — 앱이 서버를 안다)"],
"Login3":["비밀번호를 다시 입력한다","아이디를 고친다"],
"Login4":["아무것도 — 대기 화면이다","세션이 유효하면 자동으로 홈으로 넘어간다"],
"Home1":["대기 항목을 인라인으로 승인·반려한다","대기 항목을 눌러 처리 지점으로 간다","내 이슈를 눌러 이슈 한 장으로 간다","일정·스프린트 요약에서 캘린더·보드로 간다"],
"Home2":["이슈 목록으로 이동","스프린트 시작으로 이동","(각 섹션의 빈 상태 카피가 다음 행동을 준다)"],
"Home3":["AI가 필요 없는 모든 일을 그대로 한다","배너를 읽고 관리자에게 문의한다","(재연결·설정 버튼은 없다)"],
"Home4":["마지막으로 받은 내용을 열람한다","재연결을 시도한다","(인라인 승인은 비활성)"],
"Epic1":["기간 범위를 분기/반기/연으로 전환","막대를 눌러 상세 패널을 연다","막대 양끝을 끌어 기간을 바꾼다","진척 막대를 눌러 그 에픽의 이슈 목록으로 간다","의존 화살표를 걸고 뗀다"],
"Epic2":["첫 에픽 세우기"],
"Epic3":["제목을 입력해 에픽을 만든다","(기간은 나중에 — 미정 트레이로 간다)"],
"Epic4":["AI로 채우기를 실행한다","근거 칩을 눌러 인용 문단을 본다","원문 열기로 팀 문서 해당 절로 간다","이 값을 만든 실행으로 간다","항목별로 넣기·버리기","전부 넣기(모두 펼친 뒤에만)"],
"Epic5":["에픽 열람·기간 조정 등 AI 아닌 모든 일","(AI 버튼은 비활성 — 팀 문서를 하나 승인하면 열린다)"],
"Epic6":["후보 제목을 즉석에서 고친다","후보를 지운다","후보별 타입을 스토리/태스크/버그로 바꾼다","중복 후보를 다시 체크해 강제로 포함시킨다","선택한 N건을 한 번에 만든다"],
"Issues1":["조건 칩을 걸고 뗀다","저장 조건을 고른다","팀 공유 조건을 구독한다","열 구성·정렬을 바꾼다","행을 눌러 이슈 한 장으로 간다"],
"Issues2":["필드·연산자·값으로 조건을 조립한다","AND/OR·괄호로 묶는다","텍스트 질의식으로 직접 쓴다","오류 토큰을 눌러 그 자리로 이동"],
"Issues3":["문장으로 조건을 말한다","해석 결과를 확인한다","고치거나 그대로 적용한다"],
"Issues4":["체크박스로 여러 건을 고른다","담당·상태·에픽·스프린트·우선순위·라벨·마감을 일괄 변경","일괄 삭제(확인 절차를 그대로 탄다)","제외된 건과 사유를 확인한다"],
"Issues5":["조건을 초기화한다","마지막 조건 하나만 뺀다"],
"Issue1":["제목·설명·완료 조건을 손으로 고친다","담당·상태·우선순위·크기·라벨·시작/종료 예정일을 바꾼다","관련 일정을 확인한다","상위 에픽을 배정·변경한다","AI로 채우기·크기 추정을 실행한다","AI로 짓기 / 일반 세션을 연다"],
"Issue2":["재현 절차·환경·심각도를 입력한다","스크린샷을 클립보드에서 붙여넣는다","첨부를 미리보기·내려받기한다"],
"Issue3":["하위 이슈를 등록한다(자동으로 하위태스크)","체크박스로 상태를 옮긴다","드래그 또는 위/아래 메뉴로 순서를 바꾼다","하위태스크 상세로 들어간다"],
"Issue4":["유형을 골라 링크를 추가한다","링크를 제거한다","상대 이슈로 이동한다"],
"Issue5":["주체·필드·기간으로 이력을 좁힌다","AI 항목에서 실행 이력으로 간다","전이 후처리 항목에서 어느 전이인지 확인한다"],
"Issue6":["코멘트를 쓴다(md)","@로 멘션한다","본인 코멘트를 수정·삭제한다","코멘트에 파일을 드롭한다"],
"Issue7":["미충족 항목을 눌러 그 필드·이슈로 이동","보완 후 다시 시도","이번은 예외로(사유 필수)"],
"Board1":["카드를 끌어 상태를 옮긴다","카드 포커스 + 대괄호 키로 옮긴다(키보드)","카드 메뉴에서 상태·담당·에픽을 바꾼다","스윔레인 기준을 바꾼다","퀵필터 칩을 켜고 끈다","레인을 접는다"],
"Board2":["레인 기준을 담당으로 바꾼다","레인 간 드래그로 담당을 옮긴다"],
"Board3":["초과 상태에서도 카드를 계속 옮긴다","열 머리의 초과 표시를 확인한다"],
"Board4":["미충족 항목을 눌러 해당 필드·이슈로 이동","보완 후 다시 옮긴다","이번은 예외로"],
"Board5":["사유를 적고 예외로 완료한다","취소하고 보완하러 간다"],
"Board6":["백로그에서 이슈를 고른다","스프린트로 보내기(드래그 없이)","담긴 크기와 지난 처리량을 비교한다","스프린트를 시작한다"],
"Board7":["미완료를 다음 스프린트/백로그로 일괄 지정","개별로 다르게 지정","스프린트를 닫는다"],
"Code1":["말로 무엇을 할지 입력한다","컨텍스트 칩을 눌러 실린 것을 확인한다","실린 항목의 원문을 연다","로컬 접근 승인 내역을 연다"],
"Code2":["색인 진행을 확인한다","색인 중에도 문자열 검색으로 대화한다","다시 색인을 건다"],
"Code3":["탐색 작업별 결론과 근거를 펼쳐 본다","탐색을 중간에 멈춘다"],
"Code4":["계획 단계를 확인한다","이대로 진행 / 이건 빼고 / 다시 계획","건드릴 파일과 검증 계획을 미리 본다"],
"Code5":["전/후를 나란히 비교한다","줄 단위로 빼고 반영한다","영향 목록의 파일을 연다","영향 범위까지 함께 고치기","이 세션에서 자동 승인 켜기"],
"Code6":["명령 전문을 읽고 실행/건너뛰기","비가역 명령을 확인 후 실행"],
"Code7":["돌린 명령과 실패 출력 원문을 본다","여기서 멈춰로 루프를 끊는다","반복 상한 도달 시 직접 이어받는다"],
"Code8":["폴더를 승인한다(읽기 / 읽기+쓰기)","권한을 바꾸거나 철회한다","제외 경로를 추가한다","차단된 접근 기록을 확인한다","세션에서 범위 밖을 만나면 그 자리에서 승인한다"],
"Code9":["턴 단위로 되돌린다","되돌린 것을 다시 적용한다","돌고 있는 프로세스의 출력을 본다","프로세스를 멈춘다"],
"Gen1":["스킬을 고른다","그 스킬이 선언한 입력을 채운다","무엇을 근거로 보는지 확인한다","실행한다"],
"Gen2":["단계 진행을 본다","되묻기에 답한다","(답하지 않고 나가면 홈에 대기로 남는다)"],
"Gen3":["데이터 파일을 올린다","표·그래프 결과를 본다","쓴 코드를 확인한다","결과를 내려받는다"],
"Gen4":["결과를 개인 문서로 저장한다","팀에 올리기로 승격 요청한다","근거를 확인한다"],
"Know1":["탭으로 팀 문서/개인 문서/검토 중을 전환","문서를 연다","새 문서를 만든다"],
"Know2":["md로 본문을 쓴다","소속 에픽을 지정한다","파일을 첨부한다","팀에 올린다"],
"Know3":["본문을 확인한다","올리기(승인) / 반려","승인 시 무엇이 일어나는지 확인한다"],
"Know4":["원래 것 / 고치는 중을 토글한다","변경 대조를 확인한다","승인 / 반려"],
"Know5":["반려 사유를 적는다","스냅샷 이력을 연다","그때 것 보기 / 지금 것과 대조"],
"Skill1":["공통/내 것 목록을 본다","스킬을 실행한다","복제해서 내 것으로 만든다","단계와 입력·근거를 확인한다"],
"Skill2":["지난 산출물로 초안을 만든다","단계를 추가·삭제·정렬한다","단계별 입력·근거·되묻기·검사를 정한다"],
"Skill3":["검사를 돌린다","오류 항목을 눌러 그 줄로 이동","고친 뒤 다시 검사한다"],
"Skill4":["샘플로 1회 실행한다","결과·소요·근거를 확인한다","고치거나 저장한다"],
"Flow1":["스프린트를 전환한다","꺾임 표식을 눌러 그때 사건을 본다","사건 항목에서 그 이슈로 간다"],
"Flow2":["지표 탭을 전환한다","점을 눌러 그 이슈 목록으로 간다"],
"Flow3":["회고 초안을 만든다","각 문장의 근거를 확인한다","개인 문서로 저장한다"],
"Flow4":["이번 스프린트 현황만 본다","(비교 지표는 스프린트를 한 번 닫아야 생긴다)"],
"Rel1":["릴리스를 고른다","이슈를 담고 뺀다","설명 초안을 만든다","상태를 계획/진행/릴리스됨으로 바꾼다"],
"Rel2":["조건으로 완료 이슈를 좁힌다","체크해서 한 번에 담는다","다른 릴리스에 담긴 것을 확인한다"],
"Rel3":["초안 문장의 근거를 확인한다","고쳐서 확정한다","다시 만들기"],
"Trace1":["실행을 고른다","그때 실린 스냅샷·스킬·입력값을 본다","도구 호출의 입출력을 펼친다","승인 주체와 시각을 확인한다"],
"Trace2":["그때 것 / 지금 것을 전환한다","대조로 무엇이 바뀌었는지 본다"],
"Trace3":["기간·사람·행위로 조회한다","항목에서 실행 상세로 간다"],
"Cal1":["월/주 뷰를 전환한다","레이어를 켜고 끈다","일정을 눌러 상세를 연다","새 일정을 만든다"],
"Cal2":["제목·날짜·시각·참석자를 입력한다","관련 이슈·에픽을 건다","일정을 만든다"],
"Cal3":["이슈 기간 레이어를 켠다","막대 양끝을 끌어 시작·종료를 바꾼다","막대 본체를 끌어 기간을 통째로 옮긴다","내 것만 / 전체를 전환한다"],
"Set1":["프로젝트 이름·키 접두사·설명을 고친다","새 프로젝트를 만든다"],
"Set2":["상태를 추가한다","이름·범주를 바꾼다","드래그 또는 위/아래 메뉴로 순서를 바꾼다","상태를 삭제하고 이슈 이동 대상을 고른다","저장 영향을 확인하고 저장한다"],
"Set3":["그래프에서 화살표로 전이를 연결한다","전이 표에서 같은 편집을 한다(키보드)","모든 상태 간 이동 허용을 켜고 끈다","전이를 눌러 상세로 들어간다"],
"Set4":["조건을 추가·제거한다","검증을 추가·제거한다","후처리를 추가·제거한다"],
"Set5":["이슈 타입을 추가한다","레벨(standard/subtask)을 고른다","타입을 비활성화한다"],
"Set6":["필드를 추가한다(9종 타입)","적용 이슈 타입을 고른다","선택형 옵션을 편집한다","필수 여부를 정한다"],
"Set7":["이슈 타입 탭을 전환한다","필드를 드래그 또는 메뉴로 정렬한다","필드를 숨긴다","미리보기로 확인한다"],
"Set8":["기본 스윔레인 기준을 고른다","상태별 WIP 상한을 입력한다","저장 조건을 퀵필터로 올린다","카드 표시 필드를 켜고 끈다"],
"Set9":["역할×행위 격자를 체크한다","기본값으로 되돌린다","(우회 불가 행위에는 체크박스가 없다)"],
"Set10":["이벤트×수신자 격자를 체크한다","수신자 유형을 고른다"],
"Set11":["규칙을 추가한다(트리거·조건·액션)","자연어로 규칙 초안을 만든다","시험 실행으로 영향을 본다","활성화한다","실행 이력을 연다"],
"Set12":["컴포넌트를 추가한다","기본 담당자를 지정한다","삭제한다"],
"Org1":["배포 후보의 내용을 본다","전원에게 배포한다","배포를 내린다"],
}

# ═══ 로그인 (4) ═══
def login_card(status, body_extra=""):
    return ('<div class="col" style="width:380px;gap:20px;align-items:center">'
      '<div class="col" style="align-items:center;gap:7px"><div style="width:36px;height:36px;border:1.5px dashed #a1a1aa;border-radius:8px"></div><div style="font-size:15px;color:#3f3f46">Waggle</div></div>'
      '<div class="card" style="width:100%">'
      + status +
      '<div class="col" style="padding:18px;gap:14px">'
      '<div class="h2">로그인</div>'
      '<div class="col" style="gap:4px"><div class="hint">아이디</div><div class="in">hong</div></div>'
      '<div class="col" style="gap:4px"><div class="hint">비밀번호</div><div class="in" style="justify-content:space-between">••••••••<span class="tag">표시</span></div></div>'
      '<div class="btn" style="justify-content:center;padding:8px">로그인</div>'
      '</div></div>' + body_extra + '</div>')

screen("Login1","in","로그인 — 기본",
  "받은 계정으로 아이디·비밀번호만 입력한다. 컨트롤 4개.",
  "앱을 켰고 유효 세션이 없을 때", "R-1 · R-2",
  login_card('<div style="min-height:46px;padding:11px 18px;border-bottom:1px dashed #e4e4e7" class="col"><div class="hint">상태 영역 — 오류가 떠도 카드가 흔들리지 않게 자리를 항상 차지한다</div></div>',
   '<div class="note" style="width:100%"><strong style="color:#71717a">묻지 않는 것</strong> — 서버 주소 · 팀 · AI 설정 · 모델 · 계정 · 프로젝트. 전부 서버 구축 시점에 정해져 배포된다.</div>'),
  chrome=False)

screen("Login2","in","로그인 — 서버 무응답",
  "서버가 응답하지 않는다. 사용자가 할 일은 «기다리기»다.",
  "네트워크·서버 장애", "R-1",
  login_card('<div style="min-height:46px;padding:11px 18px;border-bottom:1px dashed #e4e4e7;background:#f4f4f5" class="col" ><div class="row" style="align-items:flex-start;gap:7px;border-left:3px solid #52525b;padding-left:9px"><span style="width:14px;height:14px;border:1.5px solid #52525b;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:9px">!</span><div class="col"><div style="font-size:11px;color:#3f3f46">서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.</div><div class="hint">계속되면 관리자에게 문의하세요.</div></div></div></div>',
   '<div class="note" style="width:100%">주소를 고칠 방법이 없다 — 앱이 서버를 알고 있으므로 «서버 주소 변경» 링크가 존재하지 않는다. 관리자 문의로 안내한다.</div>'),
  chrome=False)

screen("Login3","in","로그인 — 자격 증명 오류",
  "아이디·비밀번호가 틀렸다. 사용자가 할 일은 «다시 치기»다.",
  "인증 실패", "R-1",
  login_card('<div style="min-height:46px;padding:11px 18px;border-bottom:1px dashed #e4e4e7;background:#f4f4f5" class="col"><div class="row" style="align-items:flex-start;gap:7px;border-left:3px solid #52525b;padding-left:9px"><span style="width:14px;height:14px;border:1.5px solid #52525b;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:9px">!</span><div class="col"><div style="font-size:11px;color:#3f3f46">아이디 또는 비밀번호가 올바르지 않습니다.</div><div class="hint">비밀번호를 비우고 포커스를 옮긴다</div></div></div></div>',
   '<div class="note" style="width:100%"><strong style="color:#71717a">두 오류를 뭉치지 않는 이유</strong> — 사용자가 할 수 있는 일이 다르다. 서버 무응답은 기다리는 것, 자격 증명은 다시 치는 것. «로그인 실패» 한 문장이면 둘 다 못 한다.</div>'),
  chrome=False)

screen("Login4","in","로그인 — 세션 확인 중",
  "부팅 중. 카드 자체를 렌더하지 않는다.",
  "앱 실행 직후, 저장된 세션을 검증하는 동안", "R-1",
  '<div class="col" style="align-items:center;gap:12px">'
  '<div style="font-size:12px;color:#71717a">세션을 확인하고 있습니다</div>'
  '<div style="width:150px;height:3px;border-radius:2px;background:#e4e4e7;overflow:hidden"><div style="width:56px;height:100%;background:#a1a1aa"></div></div>'
  '<div class="note" style="max-width:430px;margin-top:14px;text-align:center">로그인 화면을 <strong style="color:#71717a">깜빡이지 않는다</strong> — 세션이 유효하면 그대로 「홈」으로 넘어간다. aria-live=polite</div></div>',
  chrome=False)

# ═══ 홈 (4) ═══
HOME_WAIT = ('<div class="card">'
 '<div class="row" style="padding:9px 11px;border-bottom:1px solid #f4f4f5;border-left:3px solid #52525b"><div class="tag">승격</div><div style="flex-grow:1;font-size:10px">홍길동 · «API 컨벤션»을 팀에 올렸습니다</div><div class="btn2" style="padding:3px 8px">반려</div><div class="btn" style="padding:3px 8px">승인</div></div>'
 '<div class="row" style="padding:9px 11px;border-bottom:1px solid #f4f4f5;border-left:3px solid #52525b"><div class="tag">되묻기</div><div class="col" style="flex-grow:1"><div style="font-size:10px">«회고 정리» 실행이 질문을 기다립니다</div><div class="hint">답하지 않으면 실행이 대기 상태로 남습니다.</div></div><div class="hint">→</div></div>'
 '<div class="row" style="padding:9px 11px;border-left:3px solid #52525b"><div class="tag">멘션</div><div style="flex-grow:1;font-size:10px">WGL-142 코멘트에서 나를 언급했습니다</div><div class="hint">→</div></div></div>')

def home_body(banner="", wait=HOME_WAIT, mine=None, sched=None, sprint=None, foot=""):
    mine = mine if mine is not None else tbl(["70px","1fr","70px","80px","70px"],[
      ["키","제목","상태","에픽","마감"],
      ['<span class="k">WGL-142</span>','로그인 착지 판정','진행 중','온보딩 개선','—'],
      ['<span class="k">WGL-138</span>','상태 삭제 이동 대상','할 일','온보딩 개선','<span class="row" style="gap:3px"><span style="width:10px;height:10px;border:1.5px solid #52525b;border-radius:50%"></span>마감 지남</span>']])
    sched = sched if sched is not None else tbl(["60px","1fr","60px"],[["시각","일정","출처"],['10:00','스프린트 계획','<span class="hint">팀</span>'],['17:00','스프린트 종료 · 회고','<span class="hint">팀</span>']])
    sprint = sprint if sprint is not None else '<div class="card" style="padding:11px"><div class="row" style="justify-content:space-between"><div class="col"><div style="font-size:10px">2026-08 2주차 · 남은 4일</div><div class="hint">담긴 크기 21 · 완료 8</div></div><div class="btn2" style="padding:3px 8px">보드로</div></div></div>'
    return (banner +
      '<div class="row" style="justify-content:space-between;align-items:baseline"><div class="h1">홈</div><div class="hint">2026년 8월 19일</div></div>'
      '<div class="col" style="gap:6px"><div class="row"><div class="h2">나를 기다리는 것</div><div class="hint">3</div></div>' + wait + '<div class="hint">처리 전까지 상단에 남는다 — 읽어도 내려가지 않는다</div></div>'
      '<div class="col" style="gap:6px"><div class="row"><div class="h2">내 이슈</div><div class="hint">2</div></div>' + mine + '</div>'
      '<div class="row" style="gap:12px;align-items:flex-start">'
      '<div class="col" style="gap:6px;flex-grow:1"><div class="h2">오늘 일정</div>' + sched + '</div>'
      '<div class="col" style="gap:6px;width:330px"><div class="h2">이번 스프린트</div>' + sprint + '</div></div>' + foot)

screen("Home1","in","홈 — 기본","로그인 후 착지 화면. 섹션 순서가 고정이다 — 기다리는 것이 맨 위.",
  "로그인 직후 · 레일 최상단", "R-3 · R-4 · R-5", home_body(), active="home")

screen("Home2","in","홈 — 전부 빈 상태",
  "담당 배정(3순위)·캘린더(12순위) 전이라 세 섹션이 비는 것이 정상이다. 빈 화면이 아니라 섹션별 카피가 뜬다.",
  "1순위 시점 · 맡은 이슈도 대기도 일정도 없을 때", "R-3",
  home_body(
    wait='<div class="card" style="padding:26px;text-align:center;font-size:11px;color:#71717a">처리할 것이 없습니다.</div>',
    mine='<div class="card" style="padding:14px;font-size:11px;color:#71717a">지금 맡은 이슈가 없습니다. <span style="color:#52525b;border-bottom:1px solid #d4d4d8">이슈 목록</span></div>',
    sched='<div class="card" style="padding:14px;font-size:11px;color:#71717a">오늘 일정이 없습니다.</div>',
    sprint='<div class="card" style="padding:14px;font-size:11px;color:#71717a">진행 중인 스프린트가 없습니다. <span style="color:#52525b;border-bottom:1px solid #d4d4d8">스프린트 시작</span></div>',
    foot='<div class="note">섹션이 전부 비면 «오늘 처리할 것이 없습니다»가 뜬다. 한 섹션이 실패해도 나머지는 보인다 — 착지 화면이 통째로 죽지 않는다.</div>'),
  active="home")

screen("Home3","in","홈 — AI 미연결",
  "서버가 AI에 붙지 못했다. 앱은 정상 동작하고 AI 자리에만 배너가 뜬다. 재연결 컨트롤이 없다 — 서버 설정이다.",
  "서버의 AI 엔드포인트가 응답하지 않을 때", "R-6",
  home_body(banner='<div class="card warn" style="padding:9px 11px"><div class="row" style="gap:7px"><span style="width:13px;height:13px;border:1.5px solid #52525b;border-radius:50%;flex:none"></span><div style="font-size:10px;color:#3f3f46">AI가 연결되지 않았습니다. 관리자에게 문의하세요. 나머지 기능은 정상 동작합니다.</div></div></div>',
    foot='<div class="note">배너에 <strong style="color:#71717a">재연결·설정 버튼이 없다</strong>. 앱에서 고칠 수 없는 것에 버튼을 두지 않는다. 서버 쪽이 복구되면 자동으로 사라진다.</div>'),
  active="home")

screen("Home4","in","홈 — 오프라인 저하",
  "마지막으로 받은 내용을 보여준다. 인라인 승인은 비활성.",
  "서버 연결이 끊겼을 때", "R-9",
  home_body(banner='<div class="card warn" style="padding:9px 11px"><div class="row" style="gap:7px"><span style="width:13px;height:13px;border:1.5px solid #52525b;border-radius:50%;flex:none"></span><div style="font-size:10px;color:#3f3f46">오프라인 — 10:32에 받은 내용입니다. 연결되면 처리할 수 있습니다.</div><div class="btn2" style="padding:3px 8px;margin-left:auto">재연결</div></div></div>',
    wait=HOME_WAIT.replace('<div class="btn" style="padding:3px 8px">승인</div>','<div class="btn2" style="padding:3px 8px;color:#d4d4d8">승인</div>'),
    foot='<div class="note">빈 화면이 아니라 마지막 동기화본을 보여준다 · 재연결되면 배지가 자동으로 사라진다(새로고침 요구 금지)</div>'),
  active="home")

# ═══ 에픽 (6) ═══
AXIS = ('<div class="card" style="padding:0;overflow:hidden">'
 '<div class="row" style="padding:6px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5">'
 + "".join('<div class="hint" style="flex:1">%s월</div>'%m for m in [8,9,10,11]) + '</div>'
 '<div style="position:relative;padding:12px;height:168px">'
 '<div style="position:absolute;left:38%;top:0;bottom:0;width:1px;background:#a1a1aa"></div>'
 '<div style="position:absolute;left:38%;top:2px;font-size:8px;color:#a1a1aa">오늘</div>'
 '<div style="position:absolute;left:2%;top:22px;width:34%;height:30px;border:1.5px solid #52525b;border-radius:4px;background:#fff;display:flex;align-items:center;padding:0 9px;gap:8px">'
 '<div style="font-size:10px;color:#27272a">온보딩 개선</div><div style="flex-grow:1;height:4px;background:#e4e4e7;border-radius:2px;overflow:hidden"><div style="width:40%;height:100%;background:#a1a1aa"></div></div><div class="k">12/30 (40%)</div></div>'
 '<div style="position:absolute;left:22%;top:66px;width:40%;height:30px;border:1.5px solid #52525b;border-radius:4px;background:#fff;display:flex;align-items:center;padding:0 9px;gap:8px">'
 '<div style="font-size:10px;color:#27272a">검색 고도화</div><div style="flex-grow:1;height:4px;background:#e4e4e7;border-radius:2px;overflow:hidden"><div style="width:17%;height:100%;background:#a1a1aa"></div></div><div class="k">3/18 (17%)</div>'
 '<div class="row" style="gap:2px"><span style="width:10px;height:10px;border:1.5px solid #52525b;border-radius:50%"></span><span class="hint" style="color:#3f3f46">지연</span></div></div>'
 '<div style="position:absolute;left:62%;top:70px;font-size:10px;color:#a1a1aa">→</div>'
 '<div style="position:absolute;left:66%;top:112px;width:28%;height:30px;border:1.5px dashed #a1a1aa;border-radius:4px;background:#fff;display:flex;align-items:center;padding:0 9px;gap:8px">'
 '<div style="font-size:10px;color:#71717a">리포트 v2</div><div class="hint">하위 이슈 없음</div></div>'
 '<div style="position:absolute;left:78%;top:150px" class="hint">▽ 릴리스 마커 v0.3</div></div></div>')

TRAY = '<div class="card" style="padding:8px 11px"><div class="row"><div class="hint">기간 미정 2</div><div class="tag">결제 개편</div><div class="tag">알림 정리</div></div></div>'

def epic_head(btn='<div class="btn">새 에픽</div>'):
    return ('<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">에픽</div>'
    '<div class="sub">AI가 볼 컨텍스트의 단위입니다. 에픽이 없으면 AI를 켤 수 없습니다.</div></div>'
    '<div class="row"><div class="btn2">분기</div><div class="btn2">반기</div>%s</div></div>'%btn)

screen("Epic1","work","에픽 — 시간축","기간 막대·진척·지연·의존 화살표·릴리스 마커. 겹치면 아래 행으로 자동 배치.",
 "레일 «에픽»", "R-27 · R-29 · R-33",
 epic_head()+TRAY+AXIS+
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">진척</strong> — 색 채움 단독 금지. 숫자를 동반한다. 하위 이슈 0건은 0%가 아니라 «하위 이슈 없음».</div>'
 '<div class="note" style="flex:1"><strong style="color:#71717a">지연</strong> — 기간 경과율 − 진척률 &gt; 25%p. 아이콘 + «지연» 텍스트 이중 부호화.</div>'
 '<div class="note" style="flex:1"><strong style="color:#71717a">기간 지정</strong> — 막대 양끝 드래그 + 상세의 날짜 입력. 두 경로.</div></div>', active="epics")

screen("Epic2","work","에픽 — 빈 상태","에픽이 하나도 없을 때. 빈 표가 아니라 화면 중앙 큰 CTA 하나.",
 "프로젝트를 막 만들었을 때", "R-27",
 epic_head()+
 '<div class="card" style="flex-grow:1;display:flex;align-items:center;justify-content:center">'
 '<div class="col" style="align-items:center;gap:12px;max-width:420px;text-align:center">'
 '<div style="font-size:15px;color:#27272a">첫 에픽을 세우세요.</div>'
 '<div style="font-size:11px;color:#71717a;line-height:1.7">에픽은 AI가 볼 컨텍스트의 단위입니다.<br>에픽이 없으면 AI를 켤 수 없습니다.</div>'
 '<div class="btn" style="padding:8px 16px">첫 에픽 세우기</div></div></div>', active="epics")

screen("Epic3","work","에픽 — 생성","제목만으로 만든다. 기간은 미정 상태로 트레이에 올라간다.",
 "«새 에픽»을 눌렀을 때", "R-28",
 epic_head()+TRAY+AXIS+
 '<div style="position:relative"><div class="card" style="position:absolute;right:0;bottom:0;width:380px;padding:14px;box-shadow:0 4px 16px rgba(0,0,0,.08)">'
 '<div class="h2" style="margin-bottom:10px">새 에픽</div>'
 '<div class="col" style="gap:4px;margin-bottom:12px"><div class="hint">제목</div><div class="in">온보딩 개선</div></div>'
 '<div class="note" style="margin-bottom:11px">담당자·우선순위 필드가 <strong style="color:#71717a">없다</strong>. 흐름이 요구하지 않았다.</div>'
 '<div class="row" style="justify-content:flex-end"><div class="btn2">취소</div><div class="btn">만들기</div></div></div></div>', active="epics")

screen("Epic4","work","에픽 — AI로 채우기 (초안 + 근거)",
 "팀 문서를 근거로 목표·범위·완료 조건 초안을 받는다. 통짜로 덮어쓰지 않고 항목별로 넣거나 버린다.",
 "에픽 상세에서 «AI로 채우기»를 눌렀을 때", "R-30 · R-31 · R-32",
 epic_head()+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1.2;padding:13px">'
 '<div class="row" style="justify-content:space-between;margin-bottom:9px"><div class="h2">온보딩 개선</div><div class="row"><div class="btn2">AI로 채우기</div><div class="btn">이슈로 쪼개기</div></div></div>'
 '<div class="col" style="gap:9px">'
 '<div class="row" style="align-items:flex-start;gap:7px"><div class="hint" style="width:56px">목표</div><div style="flex-grow:1;font-size:10px">첫 로그인 후 30분 안에 산출물 하나를 만든다</div></div>'
 '<div class="row" style="align-items:flex-start;gap:7px"><div class="hint" style="width:56px">범위</div><div style="flex-grow:1;font-size:10px;color:#a1a1aa">비어 있음</div></div>'
 '<div class="row" style="align-items:flex-start;gap:7px"><div class="hint" style="width:56px">완료 조건</div><div style="flex-grow:1;font-size:10px;color:#a1a1aa">비어 있음</div></div></div></div>'
 '<div class="card" style="flex:1;padding:13px">'
 '<div class="row" style="justify-content:space-between;margin-bottom:9px"><div class="h2">AI 초안</div><div class="hint">사람 확정 전</div></div>'
 '<div class="col" style="gap:9px">'
 '<div class="card" style="padding:10px"><div class="hint" style="margin-bottom:4px">목표</div><div style="font-size:10px;margin-bottom:7px">첫 로그인 후 30분 안에 산출물 하나를 만든다</div>'
 '<div class="row"><div class="tag">근거 · 온보딩 흐름 §2</div><div style="flex-grow:1"></div><div class="btn2" style="padding:3px 8px">버리기</div><div class="btn" style="padding:3px 8px">넣기</div></div></div>'
 '<div class="card" style="padding:10px"><div class="hint" style="margin-bottom:4px">범위</div><div style="font-size:10px;margin-bottom:7px">로그인 · 홈 · 팀 문서 안내</div>'
 '<div class="row"><div class="tag">근거 · 온보딩 흐름 §3</div><div style="flex-grow:1"></div><div class="btn2" style="padding:3px 8px">버리기</div><div class="btn" style="padding:3px 8px">넣기</div></div></div>'
 '<div class="card" style="padding:10px"><div class="hint" style="margin-bottom:4px">완료 조건</div><div style="font-size:10px;margin-bottom:7px;color:#a1a1aa">만들지 않음</div>'
 '<div class="row"><div class="hint">근거 없음 — 팀 문서에 판단 기준이 없습니다</div></div></div>'
 '<div class="row" style="margin-top:3px"><div class="btn2" style="padding:4px 9px;color:#d4d4d8">전부 넣기</div><div class="hint">항목을 모두 펼쳐 본 뒤에 활성화된다</div></div></div></div>'
 '<div class="col" style="width:280px;gap:9px">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:6px">근거 패널 (칩 클릭)</div>'
 '<div style="font-size:10px;color:#27272a;margin-bottom:5px">온보딩 흐름 §2</div>'
 '<div style="font-size:10px;color:#3f3f46;line-height:1.7;border-left:2px solid #d4d4d8;padding-left:8px">"신규 인원이 첫날에 팀 기준이 반영된 산출물 초안을 스스로 하나 뽑는다."</div>'
 '<div class="row" style="gap:6px;margin-top:9px"><div class="btn2" style="padding:3px 8px">원문 열기</div><div class="btn2" style="padding:3px 8px">이 값을 만든 실행</div></div></div>'
 '<div class="note"><strong style="color:#71717a">근거가 없으면 만들지 않는다</strong> — 문장을 지어내는 대신 «근거 없음»을 반환한다. 칩을 생략해 부재를 숨기지 않는다.</div></div></div>', active="epics")

screen("Epic5","work","에픽 — AI 불가 (팀 문서 0건)",
 "근거로 삼을 팀 문서가 없으면 AI 버튼이 비활성이고 사유가 붙는다.",
 "팀 문서가 아직 하나도 승인되지 않았을 때", "R-30 · R-11",
 epic_head()+TRAY+AXIS+
 '<div class="card" style="padding:13px">'
 '<div class="row" style="justify-content:space-between;margin-bottom:9px"><div class="h2">온보딩 개선</div>'
 '<div class="row"><div class="btn2" style="color:#d4d4d8">AI로 채우기</div><div class="btn2" style="color:#d4d4d8">이슈로 쪼개기</div></div></div>'
 '<div class="warn" style="font-size:10px;color:#3f3f46">이 팀에 아직 공유된 문서가 없습니다. <span class="hint">— 팀 문서를 하나 승인하면 AI를 쓸 수 있습니다</span></div></div>'
 '<div class="note">없는 근거로 그럴듯한 문장을 만들지 않는다. 이것이 제품의 불변식이다 — 무반응 버튼 대신 비활성 + 사유.</div>', active="epics")

screen("Epic6","work","에픽 — 이슈로 쪼개기 (후보)",
 "후보를 나열만 한다. 아직 아무것도 생성되지 않았다. 중복은 자동으로 체크가 풀린다.",
 "«이슈로 쪼개기»를 눌렀을 때", "R-34 · R-35 · R-36",
 epic_head('<div class="btn">선택한 4건 만들기</div>')+
 '<div class="warn" style="font-size:10px;color:#3f3f46">후보 6건 — <strong>아직 만들어지지 않았습니다.</strong> 체크한 것만 생성됩니다.</div>'+
 tbl(["22px","1fr","1.1fr","50px","70px","1fr"],[
  ["","제목","완료 조건","크기","타입","근거 · 중복"],
  ['☑','착지 분기 구현','복귀 대상이 있으면 그 화면으로','3','스토리 ▾','<span class="tag">근거 · 온보딩 흐름 §3</span>'],
  ['☑','오류 문구 분리','두 오류가 서로 다른 문구','2','스토리 ▾','<span class="tag">근거 · 온보딩 흐름 §3</span>'],
  ['☑','세션 복원 깜빡임 제거','재실행 시 로그인 화면이 안 보인다','2','스토리 ▾','<span class="tag">근거 · API 컨벤션 §5</span>'],
  ['☐','상태 삭제 이동 대상','—','2','버그 ▾','<span class="tag" style="border-color:#52525b">이미 있음 · WGL-138</span>'],
  ['☑','홈 섹션 순서 고정','기다리는 것이 맨 위','1','태스크 ▾','<span class="tag">근거 · 온보딩 흐름 §4</span>'],
  ['☐','로그인 디자인','—','—','스토리 ▾','<span class="hint">근거 없음 — 만들지 않음</span>'],
 ])+
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">중복 판정은 조언이지 차단이 아니다</strong> — 사용자가 다시 체크하면 허용한다.</div>'
 '<div class="note" style="flex:1">생성하면 전부 그 에픽 소속이고 <strong style="color:#71717a">근거가 부착된 채로</strong> 만들어진다. 10초 안에 일괄 되돌리기.</div>'
 '<div class="note" style="flex:1">제목은 인라인으로 고칠 수 있고, 고치면 중복 판정이 다시 계산된다.</div></div>', active="epics")

# ═══ 이슈 목록 (5) ═══
def iss_head(right='<div class="row"><div class="btn2">내보내기</div><div class="btn">새 이슈</div></div>'):
    return '<div class="row" style="justify-content:space-between"><div class="h1">이슈</div>%s</div>'%right
SAVED = ('<div class="col" style="width:150px;gap:5px">'
 '<div class="hint">내 조건</div><div class="card" style="padding:0">'
 '<div style="padding:7px 9px;font-size:10px;background:#f4f4f5;border-bottom:1px solid #f4f4f5">내 미완료</div>'
 '<div style="padding:7px 9px;font-size:10px;border-bottom:1px solid #f4f4f5">마감 임박</div>'
 '<div style="padding:7px 9px;font-size:10px">버그만</div></div>'
 '<div class="hint">팀 공유</div><div class="card" style="padding:7px 9px;font-size:10px">리뷰 대기 <span class="hint">구독 중</span></div></div>')
ROWS = tbl(["20px","68px","52px","1fr","70px","70px","44px","60px"],[
  ["","키","타입","제목","상태","담당","크기","마감"],
  ['☐','<span class="k">WGL-142</span>','스토리','로그인 착지 판정 구현','진행 중','홍길동','3','—'],
  ['☐','<span class="k">WGL-138</span>','버그','상태 삭제 시 이동 대상 누락','할 일','—','2','8/20'],
  ['☐','<span class="k">WGL-131</span>','태스크','전이 조건 편집기','할 일','김철수','5','8/25'],
  ['☐','<span class="k">WGL-129</span>','스토리','근거 칩 → 문단 앵커','검토 중','홍길동','3','—']])

screen("Issues1","work","이슈 목록 — 기본","조건 칩으로 걸러 본다. 저장 조건은 내 것과 팀 공유로 나뉜다.",
 "레일 «이슈»", "R-55 · R-57 · R-58 · R-59",
 iss_head()+
 '<div class="card" style="padding:9px 11px"><div class="row" style="flex-wrap:wrap;gap:5px">'
 '<div class="tag">에픽 = 온보딩 개선 ×</div><div class="tag">상태 ≠ 완료 ×</div>'
 '<div class="btn2" style="padding:3px 8px">조건 추가</div><div style="flex-grow:1"></div>'
 '<div class="hint">텍스트로 보기</div><div class="btn2" style="padding:3px 8px">자연어로 조건 만들기</div><div class="btn2" style="padding:3px 8px">조건 저장</div></div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start">'+SAVED+
 '<div class="col" style="flex-grow:1;gap:7px"><div class="row"><div class="hint">24건 중 4건</div><div style="flex-grow:1"></div><div class="hint">정렬: 순위</div><div class="hint">·</div><div class="hint">열 구성</div></div>'+ROWS+'</div></div>'
 '<div class="note">저장 조건은 개인 소유이되 «팀에 공유»할 수 있고, 공유된 조건은 구독하면 결과 변화가 홈에 알림으로 온다</div>', active="issues")

screen("Issues2","work","이슈 목록 — 조건 빌더 / 질의식",
 "필드·연산자·값을 조립한다. 빌더와 텍스트 질의식이 양방향으로 동기화된다.",
 "«조건 추가» 또는 «텍스트로 보기»를 눌렀을 때", "R-56",
 iss_head()+
 '<div class="card" style="padding:12px">'
 '<div class="row" style="justify-content:space-between;margin-bottom:10px"><div class="h2">조건</div><div class="row"><div class="btn2" style="padding:3px 8px;background:#f4f4f5">빌더</div><div class="btn2" style="padding:3px 8px">텍스트</div></div></div>'
 '<div class="col" style="gap:7px">'
 '<div class="row" style="gap:6px"><div class="tag">(</div><div class="in" style="width:110px">에픽 ▾</div><div class="in" style="width:70px">= ▾</div><div class="in" style="flex-grow:1">온보딩 개선</div><div class="hint">×</div></div>'
 '<div class="row" style="gap:6px"><div class="in" style="width:56px">AND ▾</div><div class="in" style="width:110px">상태 ▾</div><div class="in" style="width:70px">≠ ▾</div><div class="in" style="flex-grow:1">완료</div><div class="hint">×</div></div>'
 '<div class="row" style="gap:6px"><div class="in" style="width:56px">OR ▾</div><div class="in" style="width:110px">우선순위 ▾</div><div class="in" style="width:70px">~중 하나 ▾</div><div class="in" style="flex-grow:1">최고, 높음</div><div class="tag">)</div><div class="hint">×</div></div>'
 '<div class="row" style="gap:6px"><div class="btn2" style="padding:4px 9px">조건 추가</div><div class="btn2" style="padding:4px 9px">괄호 묶기</div></div></div>'
 '<div style="margin-top:11px;border-top:1px dashed #e4e4e7;padding-top:10px">'
 '<div class="hint" style="margin-bottom:5px">텍스트 질의식 — 양방향 동기화</div>'
 '<div class="in mono" style="height:auto;padding:9px">epic = "온보딩 개선" AND (status != 완료 OR priority in (최고, 높음))</div></div>'
 '<div class="warn" style="margin-top:9px;font-size:10px;color:#3f3f46">«상테»는 알 수 없는 필드입니다. <span class="hint">— 어느 토큰이 왜 틀렸는지 지목한다</span></div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">연산자는 필드 타입별로 다르다 — 날짜: 이전/이후/사이 · 선택: ~중 하나 · 텍스트: 포함/일치</div>'
 '<div class="note" style="flex:1">질의 결과는 본인 권한 범위 내로 제한된다</div></div>', active="issues")

screen("Issues3","work","이슈 목록 — 자연어 → 조건 초안",
 "문장으로 말하면 조건 초안이 나온다. 실행 전에 사람이 확인·수정한다. 자동 실행하지 않는다.",
 "«자연어로 조건 만들기»를 눌렀을 때", "R-56",
 iss_head()+
 '<div class="card" style="padding:12px">'
 '<div class="h2" style="margin-bottom:9px">자연어로 조건 만들기</div>'
 '<div class="in" style="height:auto;padding:9px;margin-bottom:11px">이번 스프린트에서 내가 맡은 것 중 아직 안 끝난 버그</div>'
 '<div class="card" style="padding:11px;background:#fafafa">'
 '<div class="row" style="justify-content:space-between;margin-bottom:8px"><div class="hint">초안 — 사람 확정 전</div><div class="tag">근거 · 필드 정의</div></div>'
 '<div class="in mono" style="height:auto;padding:9px;margin-bottom:9px">sprint = 현재 AND assignee = 나 AND type = 버그 AND status.category != done</div>'
 '<div class="col" style="gap:4px;margin-bottom:10px">'
 '<div class="row" style="gap:6px"><div class="hint" style="width:80px">이번 스프린트</div><div style="font-size:10px">sprint = 현재</div></div>'
 '<div class="row" style="gap:6px"><div class="hint" style="width:80px">내가 맡은</div><div style="font-size:10px">assignee = 나</div></div>'
 '<div class="row" style="gap:6px"><div class="hint" style="width:80px">안 끝난</div><div style="font-size:10px">status.category != done</div></div></div>'
 '<div class="row"><div class="btn2">고치기</div><div class="btn">적용</div><div class="hint" style="align-self:center">실행 전에 사람이 확인한다</div></div></div></div>', active="issues")

screen("Issues4","work","이슈 목록 — 다중 선택 · 일괄 편집",
 "여러 건을 한 번에 바꾼다. 전이 조건에 걸린 건은 제외하고 부분 성공으로 처리한다.",
 "체크박스로 2건 이상 골랐을 때", "R-60",
 iss_head()+
 '<div class="row" style="gap:12px;align-items:flex-start">'+SAVED+
 '<div class="col" style="flex-grow:1;gap:7px">'+
 tbl(["20px","68px","52px","1fr","70px","70px","44px","60px"],[
  ["","키","타입","제목","상태","담당","크기","마감"],
  ['☑','<span class="k">WGL-142</span>','스토리','로그인 착지 판정 구현','진행 중','홍길동','3','—'],
  ['☑','<span class="k">WGL-138</span>','버그','상태 삭제 시 이동 대상 누락','할 일','—','2','8/20'],
  ['☑','<span class="k">WGL-131</span>','태스크','전이 조건 편집기','할 일','김철수','5','8/25'],
  ['☐','<span class="k">WGL-129</span>','스토리','근거 칩 → 문단 앵커','검토 중','홍길동','3','—']])+
 '<div class="card" style="padding:9px 11px;border:1.5px solid #52525b"><div class="row" style="flex-wrap:wrap"><div style="font-size:10px;color:#27272a">3건 선택됨</div><div style="flex-grow:1"></div>'
 + "".join('<div class="btn2" style="padding:3px 8px">%s</div>'%x for x in ["담당","상태","에픽","스프린트","우선순위","라벨","마감","삭제"]) + '</div></div>'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:6px">«상태 → 완료» 적용 결과</div>'
 '<div style="font-size:11px;color:#27272a;margin-bottom:7px">성공 2 · 제외 1</div>'
 '<div class="warn" style="font-size:10px;color:#3f3f46">WGL-138 — 담당자가 비어 있습니다 (전이 검증) <span class="hint">→ 이동</span></div></div>'
 '</div></div>'
 '<div class="note">전부 실패로 처리하지 않는다 — 가능한 것만 처리하고 제외 목록과 사유를 보여준다. 모든 변경이 활동 이력에 개별로 남는다.</div>', active="issues")

screen("Issues5","work","이슈 목록 — 결과 0건",
 "조건에 맞는 이슈가 없을 때. 조건 초기화 링크를 함께 준다.",
 "필터가 너무 좁을 때", "R-55",
 iss_head()+
 '<div class="card" style="padding:9px 11px"><div class="row" style="flex-wrap:wrap;gap:5px">'
 '<div class="tag">에픽 = 리포트 v2 ×</div><div class="tag">상태 = 완료 ×</div><div class="tag">담당 = 나 ×</div>'
 '<div style="flex-grow:1"></div><div class="hint">조건 3개</div></div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1">'+SAVED+
 '<div class="card" style="flex-grow:1;display:flex;align-items:center;justify-content:center;min-height:260px">'
 '<div class="col" style="align-items:center;gap:10px"><div style="font-size:12px;color:#3f3f46">조건에 맞는 이슈가 없습니다.</div>'
 '<div class="hint">전체 24건 중 0건</div>'
 '<div class="row" style="gap:6px"><div class="btn2">조건 초기화</div><div class="btn2">마지막 조건 하나 빼기</div></div></div></div></div>', active="issues")

# ═══ 이슈 한 장 (7) ═══
def issue_head(key="WGL-142", typ="스토리", title="로그인 착지 판정 구현", right='<div class="row"><div class="btn2">일반 세션</div><div class="btn">AI로 짓기</div></div>'):
    return ('<div class="row" style="justify-content:space-between;align-items:flex-start">'
      '<div class="col" style="gap:4px"><div class="row" style="gap:7px">'
      '<span class="k" style="border:1px solid #e4e4e7;border-radius:3px;padding:2px 6px">%s</span>'
      '<span class="tag">%s</span><span class="hint">키 복사</span></div>'
      '<div class="h1">%s</div></div>%s</div>')%(key,typ,title,right)

def side(rows, extra=""):
    return ('<div class="col" style="width:266px;flex:none;gap:9px"><div class="card" style="padding:11px">'
      '<div class="col" style="gap:8px;font-size:10px">' + rows + '</div></div>' + extra + '</div>')

SIDE_STORY = side("".join('<div class="row"><div class="hint" style="width:66px">%s</div><div style="flex-grow:1">%s</div></div>'%(k,v) for k,v in [
  ("상태","진행 중 ▾"),("담당","홍길동 ▾ &nbsp;<span class='hint'>나에게</span>"),("상위 에픽","<span style='color:#52525b;border-bottom:1px solid #d4d4d8'>온보딩 개선</span>"),
  ("우선순위","높음 ▾"),("크기","3 &nbsp;<span class='tag'>추정</span>"),("스프린트","2026-08 2주차 ▾"),
  ("컴포넌트","앱"),("포함 버전","v0.3"),("라벨","인증 ×"),("시작 예정","8/19"),("종료 예정","8/23")]),
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:6px">관련 일정</div>'
 '<div class="col" style="gap:4px;font-size:10px;color:#3f3f46">'
 '<div class="row"><div style="flex-grow:1">8/26 15:00 배포 리허설</div><div class="hint">→</div></div>'
 '<div class="row"><div style="flex-grow:1">8/27 17:00 회고</div><div class="hint">→</div></div></div>'
 '<div class="hint" style="margin-top:5px">캘린더에서 건 일정이 여기 상호 표시된다</div></div>'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:6px">AI 관여</div>'
 '<div class="row" style="font-size:10px"><div style="flex-grow:1">실행 3회 · 초안 2건 반영</div><div class="tag">실행 이력</div></div>'
 '<div class="hint" style="margin-top:5px">쪼개기로 생성 · 크기 추정 1회 · 설명 채우기 1회</div></div>'
 '<div class="row" style="gap:5px;flex-wrap:wrap">' + "".join('<div class="btn2" style="padding:3px 8px">%s</div>'%x for x in ["워치 2","투표 1","복제","보관","삭제"]) + '</div>'
 '<div class="note">삭제는 되돌릴 수 없어 <strong style="color:#71717a">자동 승인 대상에서 제외</strong>된다 · 키는 재사용하지 않는다</div>')

TABS = lambda on: '<div class="row" style="gap:5px">' + "".join(
  '<div class="tag" style="%s">%s</div>'%("background:#f4f4f5;color:#27272a;border-color:#52525b" if t==on else "",t)
  for t in ["본문","하위태스크 3","링크 2","활동","코멘트 4","첨부 2"]) + '</div>'

screen("Issue1","work","이슈 — 본문 (스토리)","전 필드가 오른쪽에, 본문·완료 조건이 가운데. 상위 에픽이 있어야 «AI로 짓기»가 열린다.",
 "보드 카드·목록 행·검색 결과에서 진입", "R-39 · R-40 · R-41 · R-42 · R-52 · R-53",
 issue_head()+TABS("본문")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:11px"><div class="row" style="justify-content:space-between;margin-bottom:7px"><div class="hint">설명</div><div class="btn2" style="padding:3px 8px">AI로 채우기</div></div>'
 '<div style="font-size:10px;line-height:1.7;color:#3f3f46">로그인 성공 후 복귀 대상이 있으면 그 화면으로, 없으면 「홈」으로 보낸다. 팀 구성 여부는 보지 않는다.</div></div>'
 '<div class="card" style="padding:11px"><div class="row" style="justify-content:space-between;margin-bottom:7px"><div class="hint">완료 조건</div><div class="tag">근거 · 온보딩 흐름 §3</div></div>'
 '<div class="col" style="gap:5px;font-size:10px">'
 + "".join('<div class="row" style="gap:6px"><span style="width:11px;height:11px;border:1.5px solid %s;border-radius:2px"></span>%s</div>'%(c,t) for c,t in [
   ("#52525b","복귀 대상이 있으면 그 화면으로 간다"),("#52525b","세션 유효 시 로그인 화면이 깜빡이지 않는다"),("#d4d4d8","두 오류 문구가 서로 다르다")]) +
 '</div></div></div>'+SIDE_STORY+'</div>', active="issues")

screen("Issue2","work","이슈 — 버그 타입 (화면 배치 다름)",
 "타입마다 필드 순서·묶음이 다르다. 버그에는 재현 절차·환경이 앞에 온다.",
 "타입이 «버그»인 이슈를 열었을 때", "R-20 · R-39",
 issue_head("WGL-138","버그","상태 삭제 시 이동 대상 누락")+TABS("본문")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">재현 절차 <span class="tag">버그 전용</span></div>'
 '<div style="font-size:10px;line-height:1.8;color:#3f3f46">1. 프로젝트 설정 › 상태<br>2. 이슈가 남은 상태에서 «삭제»<br>3. 이동 대상을 묻지 않고 바로 지워짐</div></div>'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">환경 <span class="tag">버그 전용</span></div>'
 '<div style="font-size:10px;color:#3f3f46">데스크탑 앱 0.3.1 · macOS 15</div></div>'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">첨부</div>'
 '<div class="row" style="gap:7px"><div style="width:70px;height:48px;border:1px solid #e4e4e7;border-radius:4px;display:flex;align-items:center;justify-content:center" class="hint">화면</div>'
 '<div style="width:70px;height:48px;border:1px solid #e4e4e7;border-radius:4px;display:flex;align-items:center;justify-content:center" class="hint">로그</div>'
 '<div class="hint">클립보드 이미지를 바로 붙여넣는다 — 파일 저장 왕복 없음</div></div></div>'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">설명</div>'
 '<div style="font-size:10px;color:#3f3f46">이동 대상 선택 다이얼로그가 뜨지 않는다.</div></div></div>'
 + side("".join('<div class="row"><div class="hint" style="width:66px">%s</div><div style="flex-grow:1">%s</div></div>'%(k,v) for k,v in [
   ("상태","할 일 ▾"),("담당","담당 없음 ▾"),("상위 에픽","<span style='color:#52525b;border-bottom:1px solid #d4d4d8'>온보딩 개선</span>"),
   ("심각도","높음 ▾ <span class='tag'>버그 전용</span>"),("우선순위","높음 ▾"),("크기","2"),("마감","8/20")]),
   '<div class="note">필드 집합과 순서는 <strong style="color:#71717a">화면 배치</strong>(프로젝트 설정)가 타입별로 정한다. 여기 없는 필드는 값이 있어도 렌더되지 않는다.</div>')
 +'</div>', active="issues")

screen("Issue3","work","이슈 — 하위태스크",
 "이슈에 하위 이슈를 등록하면 자동으로 «하위태스크» 타입이 된다. 타입을 고르는 절차가 없다.",
 "하위태스크 탭", "R-38",
 issue_head()+TABS("하위태스크 3")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card"><div class="row" style="padding:8px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5">'
 '<div class="hint" style="flex-grow:1">하위태스크</div><div class="hint">2 / 3</div><div class="btn2" style="padding:3px 8px">하위 이슈 등록</div></div>'
 + "".join('<div class="row" style="padding:9px 11px;border-bottom:1px solid #f4f4f5;font-size:10px"><span style="width:11px;height:11px;border:1.5px solid %s;border-radius:2px"></span>&nbsp;<span class="k">%s</span>&nbsp;%s<span style="flex-grow:1"></span><span class="hint">%s</span><span class="hint">&nbsp;::</span></div>'%(c,k,t,s) for c,k,t,s in [
   ("#52525b","WGL-145","착지 분기 구현","완료"),("#52525b","WGL-146","복귀 대상 저장","완료"),("#d4d4d8","WGL-147","오류 문구 분리","진행 중")]) + '</div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">등록 시 <strong style="color:#71717a">타입 선택지가 없다</strong> — 하위 이슈는 곧 하위태스크다.</div>'
 '<div class="note" style="flex:1">하위태스크 상세에는 «하위 이슈 등록»이 <strong style="color:#71717a">렌더되지 않는다</strong> — 레벨 2가 바닥.</div>'
 '<div class="note" style="flex:1">순서 변경은 드래그(::) + «위로/아래로» 메뉴 두 경로.</div></div></div>'+SIDE_STORY+'</div>', active="issues")

screen("Issue4","work","이슈 — 링크",
 "블로킹 / 관련 / 중복 세 유형. 양쪽 화면에 상호 표시되고 블로킹은 보드 카드에도 뜬다.",
 "링크 탭", "R-46",
 issue_head()+TABS("링크 2")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 + tbl(["90px","70px","1fr","70px","60px"],[
   ["관계","키","제목","상태","작업"],
   ['블로킹됨','<span class="k">WGL-138</span>','상태 삭제 시 이동 대상 누락','할 일','<span class="hint">제거</span>'],
   ['관련','<span class="k">WGL-129</span>','근거 칩 → 문단 앵커','검토 중','<span class="hint">제거</span>']]) +
 '<div class="card" style="padding:11px"><div class="h2" style="margin-bottom:8px">링크 추가</div>'
 '<div class="row" style="gap:6px"><div class="in" style="width:110px">블로킹 ▾</div><div class="in" style="flex-grow:1">키 또는 제목으로 검색</div><div class="btn">추가</div></div>'
 '<div class="hint" style="margin-top:6px">자기 자신 · 같은 쌍의 같은 유형 중복은 거부된다</div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">A → B «블로킹»을 만들면 B의 링크 탭에 «A에 의해 블로킹됨»이 나타난다.</div>'
 '<div class="note" style="flex:1">블로킹된 카드는 보드에서 <strong style="color:#71717a">아이콘 + 텍스트 라벨</strong> 이중 부호화. 블로커가 완료되면 표식이 사라진다.</div></div></div>'+SIDE_STORY+'</div>', active="issues")

screen("Issue5","work","이슈 — 활동 이력 (3주체 병합)",
 "사람 · 전이 후처리 · AI 실행이 하나의 목록에 주체 표시와 함께 나온다.",
 "활동 탭", "R-47",
 issue_head()+TABS("활동")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="row" style="gap:5px"><div class="hint">필터</div><div class="tag">주체 ▾</div><div class="tag">필드 ▾</div><div class="tag">기간 ▾</div></div>'
 + tbl(["80px","80px","1fr","70px"],[
   ["시각","주체","변경","보기"],
   ['8/19 10:14','<span class="tag">사람</span> 홍길동','담당: 담당 없음 → 홍길동','—'],
   ['8/19 10:12','<span class="tag">AI 실행</span>','설명: 비어 있음 → (초안 반영)','<span class="hint">실행 이력</span>'],
   ['8/19 09:58','<span class="tag">전이 후처리</span>','담당: 김철수 → 담당 없음','<span class="hint">어느 전이</span>'],
   ['8/18 16:40','<span class="tag">AI 실행</span>','생성: 이슈로 쪼개기 · 12건 중 1건','<span class="hint">실행 이력</span>'],
   ['8/18 16:40','<span class="tag">자동화</span> «기한 임박»','우선순위: 보통 → 높음','<span class="hint">규칙 이력</span>']]) +
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">활동 이력도 <strong style="color:#71717a">append-only</strong> — 수정·삭제 컨트롤이 없다.</div>'
 '<div class="note" style="flex:1">코멘트는 활동 이력이 아니라 <strong style="color:#71717a">별개 표면</strong>이다 — 이력은 필드 변경, 코멘트는 대화.</div></div></div>'+SIDE_STORY+'</div>', active="issues")

screen("Issue6","work","이슈 — 코멘트 · 멘션",
 "팀이 한 이슈에 대해 나누는 유일한 대화 자리. 코멘트가 세션 컨텍스트에 함께 실린다.",
 "코멘트 탭", "R-44",
 issue_head()+TABS("코멘트 4")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:12px"><div class="col" style="gap:11px">'
 + "".join('<div class="row" style="align-items:flex-start;gap:7px"><div style="width:19px;height:19px;border-radius:50%%;border:1px solid #d4d4d8;flex:none"></div>'
   '<div class="col" style="flex-grow:1"><div class="row" style="gap:5px"><span style="font-size:10px;color:#27272a">%s</span><span class="hint">%s</span>%s</div>'
   '<div style="font-size:10px;color:#3f3f46;line-height:1.6">%s</div></div></div>'%(n,t,e,c) for n,t,e,c in [
   ("김철수","2시간 전","","@홍길동 팀 미구성 분기 빼도 되나요?"),
   ("홍길동","1시간 전","<span class='hint'>수정됨</span>","네. 서버 구축 시점에 이미 구성돼 있어서 볼 필요가 없습니다."),
   ("김철수","40분 전","","그럼 착지 분기가 둘로 줄겠네요.")]) +
 '<div class="in" style="height:auto;padding:9px;color:#a1a1aa">코멘트 · @로 멘션 · 파일 드롭</div></div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">코멘트가 AI 컨텍스트에 실린다</strong> — 사람이 나눈 논의를 AI가 모르는 상태를 만들지 않는다.</div>'
 '<div class="note" style="flex:1">타인의 코멘트는 수정·삭제 컨트롤이 <strong style="color:#71717a">렌더되지 않는다</strong>. 멘션은 그 사람 「홈」의 «나를 기다리는 것»으로 간다.</div></div></div>'+SIDE_STORY+'</div>', active="issues")

screen("Issue7","work","이슈 — 완료 전이 차단",
 "전이 검증에 걸려 완료로 못 간다. 무엇이 왜 안 됐는지 목록으로 보여준다.",
 "상태를 «완료»로 바꾸려 했으나 검증 미충족", "R-15 · R-69",
 issue_head()+TABS("본문")+
 '<div class="card warn" style="padding:11px">'
 '<div class="row" style="gap:8px;align-items:flex-start;margin-bottom:9px">'
 '<span style="width:15px;height:15px;border:1.5px solid #52525b;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:9px">!</span>'
 '<div class="col"><div style="font-size:11px;color:#27272a">«완료»로 옮길 수 없습니다</div><div class="hint">전이 «검토 중 → 완료»의 검증 3건 중 2건이 충족되지 않았습니다</div></div></div>'
 '<div class="col" style="gap:6px;margin-left:23px">'
 '<div class="row" style="gap:6px;font-size:10px"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:2px"></span>담당자가 지정되어 있다 <span class="hint">— 충족</span></div>'
 '<div class="row" style="gap:6px;font-size:10px"><span style="width:11px;height:11px;border:1.5px solid #d4d4d8;border-radius:2px"></span>하위태스크가 전부 완료 <span class="hint">— WGL-147 진행 중</span> <span style="color:#52525b;border-bottom:1px solid #d4d4d8">이동</span></div>'
 '<div class="row" style="gap:6px;font-size:10px"><span style="width:11px;height:11px;border:1.5px solid #d4d4d8;border-radius:2px"></span>완료 조건 대조 <span class="hint">— 3항목 중 1항목 미체크</span> <span style="color:#52525b;border-bottom:1px solid #d4d4d8">이동</span></div></div>'
 '<div class="row" style="gap:6px;margin-top:11px;margin-left:23px"><div class="btn2">이번은 예외로</div><div class="hint" style="align-self:center">사유 필수 · 기록에 남는다</div></div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">완료 조건</div>'
 '<div class="col" style="gap:5px;font-size:10px">'
 '<div class="row" style="gap:6px"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:2px"></span>복귀 대상이 있으면 그 화면으로 간다</div>'
 '<div class="row" style="gap:6px"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:2px"></span>세션 유효 시 로그인 화면이 깜빡이지 않는다</div>'
 '<div class="row" style="gap:6px;color:#27272a"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:2px;background:#f4f4f5"></span>두 오류 문구가 서로 다르다 <span class="hint">— 미체크</span></div></div></div>'
 '<div class="note">카드는 <strong style="color:#71717a">부드럽게 원위치</strong>로 돌아간다. 오류처럼 보이지 않게 한다 — 사람이 잘못한 게 아니라 아직 안 끝난 것이다.</div></div>'+SIDE_STORY+'</div>', active="issues")

# ═══ 보드 (7) ═══
def card(k,t,tags,extra=""):
    return ('<div class="card" style="padding:8px"><div class="k">%s</div><div style="font-size:10px;margin:3px 0">%s</div>'
            '<div class="row" style="gap:4px;flex-wrap:wrap">%s</div>%s</div>')%(k,t,"".join('<div class="tag">%s</div>'%x for x in tags),extra)

def cols(c1,c2,c3,c4,heads=None):
    heads = heads or ['할 일 <span style="color:#3f3f46">5</span>','진행 중 <span style="color:#3f3f46">3</span>','검토 중 <span style="color:#3f3f46">2</span>','완료 <span style="color:#3f3f46">8</span>']
    return ('<div class="card" style="padding:0;flex-grow:1;overflow:hidden">'
      '<div class="row" style="padding:8px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;gap:0">'
      + "".join('<div class="hint" style="flex:1">%s</div>'%h for h in heads) + '</div>'
      '<div class="row" style="align-items:flex-start;gap:0;padding:9px 11px">'
      + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in [c1,c2,c3,c4]) + '</div></div>')

def board_head(right='<div class="row"><div class="hint">스윔레인 에픽 ▾</div><div class="btn2">스프린트 닫기</div></div>'):
    return ('<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">보드 · 2026-08 2주차</div>'
      '<div class="sub">목표: 로그인과 홈을 붙인다 · 남은 4일</div></div>%s</div>')%right
QF = ('<div class="row" style="gap:5px;flex-wrap:wrap"><div class="tag" style="background:#f4f4f5;color:#27272a;border-color:#52525b">내 것</div>'
 '<div class="tag">마감 임박</div><div class="tag">블로킹됨</div><div class="hint" style="align-self:center;margin-left:5px">필터 적용 중 — 전체 24건 중 7건</div></div>')
LANE = lambda name,prog: '<div style="padding:7px 11px;border-bottom:1px solid #e4e4e7;background:#fafafa" class="row"><div style="font-size:10px;color:#27272a">%s</div><div class="hint">%s</div><div class="hint" style="margin-left:auto">▾ 접기</div></div>'%(name,prog)

C1 = card("WGL-138","상태 삭제 시 이동 대상 누락",["버그","높음"],'<div class="row" style="gap:3px;margin-top:4px"><span style="width:10px;height:10px;border:1.5px solid #52525b;border-radius:50%"></span><span class="hint">블로킹됨</span></div>')+card("WGL-131","전이 조건 편집기",["태스크","5"])+'<div class="btn2" style="justify-content:center">+ 이슈</div>'
C2 = card("WGL-142","로그인 착지 판정",["스토리","3","홍"])
C3 = card("WGL-129","근거 칩 → 문단 앵커",["스토리"])
C4 = card("WGL-120","레일 도달성",["태스크"])

screen("Board1","work","보드 — 에픽 스윔레인","에픽별로 가로 줄이 선다. 에픽은 카드가 아니라 레인 머리로만 나타난다.",
 "레일 «보드»", "R-65 · R-66 · R-68",
 board_head()+QF+
 '<div class="card" style="padding:0;flex-grow:1;overflow:hidden">'
 '<div class="row" style="padding:8px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;gap:0">'
 + "".join('<div class="hint" style="flex:1">%s</div>'%h for h in ['할 일 <span style="color:#3f3f46">5</span>','진행 중 <span style="color:#3f3f46">3</span>','검토 중 <span style="color:#3f3f46">2</span>','완료 <span style="color:#3f3f46">8</span>']) + '</div>'
 + LANE("온보딩 개선","12/30 (40%)") +
 '<div class="row" style="align-items:flex-start;padding:9px 11px">'
 + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in [C1,C2,C3,C4]) + '</div>'
 + LANE("검색 고도화","3/18 (17%)") +
 '<div class="row" style="align-items:flex-start;padding:9px 11px">'
 + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in [card("WGL-151","인덱스 설계",["스토리","8"]),"","",""]) + '</div>'
 + '<div style="padding:7px 11px;border-top:1px solid #e4e4e7;background:#fafafa" class="row"><div style="font-size:10px;color:#71717a">에픽 없음</div><div class="hint">2</div></div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">에픽은 카드가 아니다</strong> — 이슈 줄에 섞이지 않는다. 레인 머리로만.</div>'
 '<div class="note" style="flex:1">레인 간 드래그로 에픽을 바꿀 수 있고, <strong style="color:#71717a">카드 메뉴 → 에픽 변경</strong>이 키보드 대체 경로다.</div>'
 '<div class="note" style="flex:1">퀵필터가 켜지면 «24건 중 7건»을 고지한다 — 숨겨진 카드를 모르게 하지 않는다.</div></div>', active="board")

screen("Board2","work","보드 — 스윔레인 없음 / 담당 기준",
 "레인 기준은 에픽 / 담당 / 우선순위 / 없음 중 고른다.",
 "스윔레인 드롭다운을 바꿨을 때", "R-66",
 board_head('<div class="row"><div class="hint">스윔레인 담당 ▾</div><div class="btn2">스프린트 닫기</div></div>')+QF+
 '<div class="card" style="padding:0;flex-grow:1;overflow:hidden">'
 '<div class="row" style="padding:8px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;gap:0">'
 + "".join('<div class="hint" style="flex:1">%s</div>'%h for h in ['할 일','진행 중','검토 중','완료']) + '</div>'
 + LANE("홍길동","3건") + '<div class="row" style="align-items:flex-start;padding:9px 11px">'
 + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in ["",C2,C3,""]) + '</div>'
 + LANE("김철수","2건") + '<div class="row" style="align-items:flex-start;padding:9px 11px">'
 + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in [card("WGL-131","전이 조건 편집기",["태스크","5"]),"","",""]) + '</div>'
 + LANE("담당 없음","1건") + '<div class="row" style="align-items:flex-start;padding:9px 11px">'
 + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in [card("WGL-138","상태 삭제 시 이동 대상 누락",["버그"]),"","",""]) + '</div></div>'
 '<div class="note">담당 기준일 때 «담당 없음» 레인이 항상 마지막에 선다 — 배정 안 된 것을 눈에 띄게 두기 위해서</div>', active="board")

screen("Board3","work","보드 — WIP 초과",
 "상태별 동시 진행 상한을 넘으면 경고한다. 막지는 않는다.",
 "진행 중 열이 상한을 넘었을 때", "R-67",
 board_head()+QF+
 '<div class="card" style="padding:0;flex-grow:1;overflow:hidden">'
 '<div class="row" style="padding:8px 11px;border-bottom:1px solid #e4e4e7;background:#f4f4f5;gap:0">'
 '<div class="hint" style="flex:1">할 일 <span style="color:#3f3f46">5</span></div>'
 '<div class="hint" style="flex:1">진행 중 <span style="color:#3f3f46">4 / 3</span> &nbsp;<span class="row" style="display:inline-flex;gap:3px"><span style="width:10px;height:10px;border:1.5px solid #52525b;border-radius:50%"></span><span style="color:#3f3f46">상한 3 초과</span></span></div>'
 '<div class="hint" style="flex:1">검토 중 <span style="color:#3f3f46">2</span></div>'
 '<div class="hint" style="flex:1">완료 <span style="color:#3f3f46">8</span></div></div>'
 + LANE("온보딩 개선","12/30 (40%)") +
 '<div class="row" style="align-items:flex-start;padding:9px 11px">'
 + "".join('<div class="col" style="flex:1;gap:6px;padding:0 6px">%s</div>'%c for c in [C1,C2+card("WGL-147","오류 문구 분리",["하위태스크"])+card("WGL-151","인덱스 설계",["스토리"])+card("WGL-155","캐시 정리",["태스크"]),C3,C4]) + '</div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">초과해도 <strong style="color:#71717a">카드 이동은 막히지 않는다</strong> — 팀이 스스로 보게 하는 장치이지 통제 장치가 아니다.</div>'
 '<div class="note" style="flex:1">색 단독이 아니라 아이콘 + «상한 3 초과» 텍스트.</div>'
 '<div class="note" style="flex:1">상한은 프로젝트 설정 › 보드에서 상태별로 정한다. 비우면 제한 없음.</div></div>', active="board")

screen("Board4","work","보드 — 완료 이동 차단",
 "완료 열로 끌었으나 전이 검증에 걸렸다. 카드는 원위치로 돌아가고 사유 목록이 뜬다.",
 "검증 미충족 상태로 «완료»로 끌었을 때", "R-15 · R-69",
 board_head()+QF+
 '<div style="position:relative;flex-grow:1;display:flex;flex-direction:column">'
 + cols(C1,C2,C3,C4) +
 '<div class="card" style="position:absolute;right:14px;top:56px;width:360px;padding:13px;box-shadow:0 4px 16px rgba(0,0,0,.10);border:1.5px solid #52525b">'
 '<div class="row" style="gap:8px;align-items:flex-start;margin-bottom:9px">'
 '<span style="width:15px;height:15px;border:1.5px solid #52525b;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:9px">!</span>'
 '<div class="col"><div style="font-size:11px;color:#27272a">WGL-129를 «완료»로 옮길 수 없습니다</div><div class="hint">검증 2건이 충족되지 않았습니다</div></div></div>'
 '<div class="col" style="gap:6px;margin-left:23px;margin-bottom:11px">'
 '<div class="row" style="gap:6px;font-size:10px"><span style="width:11px;height:11px;border:1.5px solid #d4d4d8;border-radius:2px"></span>담당자가 비어 있습니다 <span style="color:#52525b;border-bottom:1px solid #d4d4d8">담당 필드로</span></div>'
 '<div class="row" style="gap:6px;font-size:10px"><span style="width:11px;height:11px;border:1.5px solid #d4d4d8;border-radius:2px"></span>완료 조건 2항목 미체크 <span style="color:#52525b;border-bottom:1px solid #d4d4d8">이슈 열기</span></div></div>'
 '<div class="row" style="gap:6px"><div class="btn2">이번은 예외로</div><div class="btn">닫기</div></div></div></div>'
 '<div class="note">카드가 <strong style="color:#71717a">부드럽게 원위치</strong>로 돌아간다 — 오류 화면이 아니다. 조건 미충족은 «선택지 비노출», 검증 미충족은 «차단 + 사유 목록». 둘을 섞지 않는다.</div>', active="board")

screen("Board5","work","보드 — 예외 처리",
 "검증을 못 채웠지만 넘겨야 할 때. 사유가 필수이고 기록에 남는다.",
 "«이번은 예외로»를 눌렀을 때", "R-15",
 board_head()+QF+
 '<div style="position:relative;flex-grow:1;display:flex;flex-direction:column">'
 + cols(C1,C2,C3,C4) +
 '<div class="card" style="position:absolute;left:50%;top:60px;transform:translateX(-50%);width:400px;padding:14px;box-shadow:0 4px 16px rgba(0,0,0,.10)">'
 '<div class="h2" style="margin-bottom:9px">이번은 예외로</div>'
 '<div style="font-size:10px;color:#3f3f46;line-height:1.7;margin-bottom:11px">WGL-129를 검증 미충족 상태로 «완료»로 옮깁니다.<br>충족되지 않은 항목 — 담당자 · 완료 조건 2항목</div>'
 '<div class="col" style="gap:4px;margin-bottom:11px"><div class="hint">사유 (필수)</div><div class="in" style="height:auto;padding:9px">배포 일정상 다음 스프린트로 미룰 수 없어 담당 없이 마감. 후속 WGL-160으로 분리.</div></div>'
 '<div class="row" style="justify-content:flex-end;gap:6px"><div class="btn2">취소</div><div class="btn">예외로 완료</div></div>'
 '<div class="hint" style="margin-top:9px">사유가 비면 버튼이 활성화되지 않는다 · 카드에 예외 표식이 남고 리포트에서 예외 건수로 집계된다</div></div></div>', active="board")

screen("Board6","work","보드 — 스프린트 계획 탭",
 "백로그에서 스프린트로 담는다. 담은 크기와 지난 스프린트 처리량을 나란히 보여준다.",
 "보드 › 계획 탭 · 스프린트 시작 전", "R-62 · R-63 · R-64",
 board_head('<div class="row"><div class="btn2">활성</div><div class="btn2" style="background:#f4f4f5">계획</div><div class="btn">스프린트 시작</div></div>')+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex:1.3;gap:7px;min-width:0"><div class="row"><div class="h2">백로그</div><div class="hint">18</div>'
 '<div style="flex-grow:1"></div><div class="hint">정렬: 순위</div></div>'
 + tbl(["20px","64px","1fr","44px","70px"],[["","키","제목","크기","에픽"],
   ['☑','<span class="k">WGL-151</span>','인덱스 설계','8','검색 고도화'],
   ['☑','<span class="k">WGL-155</span>','캐시 정리','3','검색 고도화'],
   ['☐','<span class="k">WGL-160</span>','담당 없는 완료 후속','2','온보딩 개선'],
   ['☐','<span class="k">WGL-162</span>','리포트 축 정리','5','리포트 v2']]) +
 '<div class="row" style="gap:6px"><div class="btn">스프린트로 보내기 (2건)</div><div class="hint" style="align-self:center">드래그 말고도 경로가 있다</div></div></div>'
 '<div class="col" style="flex:1;gap:7px;min-width:0"><div class="row"><div class="h2">2026-08 3주차</div><div class="hint">담긴 6건</div></div>'
 + tbl(["64px","1fr","44px"],[["키","제목","크기"],
   ['<span class="k">WGL-142</span>','로그인 착지 판정','3'],
   ['<span class="k">WGL-138</span>','상태 삭제 이동 대상','2'],
   ['<span class="k">WGL-131</span>','전이 조건 편집기','5']]) +
 '<div class="card" style="padding:12px"><div class="hint" style="margin-bottom:8px">담긴 양</div>'
 '<div class="row" style="gap:10px;align-items:flex-end;height:52px;margin-bottom:7px">'
 '<div class="col" style="align-items:center;gap:4px"><div style="width:44px;height:38px;background:#a1a1aa;border-radius:2px"></div><div class="hint">이번 21</div></div>'
 '<div class="col" style="align-items:center;gap:4px"><div style="width:44px;height:30px;background:#e4e4e7;border-radius:2px"></div><div class="hint">지난 17</div></div>'
 '<div class="col" style="align-items:center;gap:4px"><div style="width:44px;height:26px;background:#e4e4e7;border-radius:2px"></div><div class="hint">2주 전 15</div></div></div>'
 '<div style="font-size:10px;color:#3f3f46">지난 스프린트 실제 처리량 17 · 이번에 담긴 것 21</div>'
 '<div class="hint" style="margin-top:5px">숫자 비교만 한다 — 담을 양을 AI가 조언하지 않는다</div></div></div></div>', active="board")

screen("Board7","work","보드 — 스프린트 닫기",
 "미완료 이슈를 다음 스프린트로 보낼지 백로그로 뺄지 먼저 고른다.",
 "«스프린트 닫기»를 눌렀을 때", "R-72",
 board_head()+
 '<div style="position:relative;flex-grow:1;display:flex;flex-direction:column">'
 + cols(C1,C2,C3,C4) +
 '<div class="card" style="position:absolute;left:50%;top:40px;transform:translateX(-50%);width:520px;padding:15px;box-shadow:0 4px 16px rgba(0,0,0,.10)">'
 '<div class="h2" style="margin-bottom:5px">2026-08 2주차 닫기</div>'
 '<div class="sub" style="margin-bottom:12px">미완료 6건을 어디로 보낼지 먼저 고르세요.</div>'
 '<div class="row" style="gap:6px;margin-bottom:11px"><div class="btn" style="padding:5px 11px">전부 다음 스프린트로</div><div class="btn2" style="padding:5px 11px">전부 백로그로</div></div>'
 + tbl(["64px","1fr","70px","1fr"],[["키","제목","상태","보낼 곳"],
   ['<span class="k">WGL-138</span>','상태 삭제 이동 대상','할 일','다음 스프린트 ▾'],
   ['<span class="k">WGL-131</span>','전이 조건 편집기','할 일','백로그 ▾'],
   ['<span class="k">WGL-129</span>','근거 칩 → 문단 앵커','검토 중','다음 스프린트 ▾']]) +
 '<div class="row" style="justify-content:space-between;margin-top:12px"><div class="hint">닫으면 리포트에서 이 스프린트를 볼 수 있습니다</div>'
 '<div class="row" style="gap:6px"><div class="btn2">취소</div><div class="btn">닫기</div></div></div></div></div>', active="board")

# ═══ 코딩 세션 (9) ═══
SESS_LIST = ('<div class="col" style="width:168px;flex:none;gap:7px">'
 '<div class="row" style="justify-content:space-between"><div class="h2">내 세션</div><div class="btn2" style="padding:3px 7px">새 세션</div></div>'
 '<div class="card" style="padding:0">'
 '<div style="padding:6px 9px;font-size:9px;color:#a1a1aa;border-bottom:1px solid #f4f4f5">온보딩 개선 ▸ 3</div>'
 '<div style="padding:7px 9px;font-size:10px;background:#f4f4f5;border-bottom:1px solid #f4f4f5">착지 분기 구현</div>'
 '<div style="padding:7px 9px;font-size:10px;border-bottom:1px solid #f4f4f5">오류 문구 분리</div>'
 '<div style="padding:7px 9px;font-size:10px;border-bottom:1px solid #f4f4f5;color:#a1a1aa">새 세션</div>'
 '<div style="padding:6px 9px;font-size:9px;color:#a1a1aa;border-bottom:1px solid #f4f4f5">검색 고도화 ▸ 1</div>'
 '<div style="padding:7px 9px;font-size:10px">인덱스 설계</div></div>'
 '<div class="note">남의 세션은 보이지 않는다. 한 에픽에 사람 수 × N개가 병존한다.</div></div>')

CTX_CHIP = ('<div class="card" style="padding:8px 11px"><div class="row" style="flex-wrap:wrap;gap:5px">'
 '<div class="hint">컨텍스트</div><div class="tag">문서 3</div><div class="tag">이슈 12</div><div class="tag">코멘트 8</div><div class="tag">개인 문서 2</div>'
 '<div class="tag">코드 인덱스 · 심볼 1,842</div><div class="tag">컨벤션 6</div>'
 '<div style="flex-grow:1"></div><div class="hint">에픽 «온보딩 개선» 단위 · 스냅샷 8/18 승인본</div></div></div>')

FILETABS = ('<div class="row" style="gap:0;border-bottom:1px solid #e4e4e7">'
 '<div style="padding:5px 10px;font-size:10px;border:1px solid #e4e4e7;border-bottom:none;border-radius:4px 4px 0 0;background:#fff">auth/session.ts</div>'
 '<div style="padding:5px 10px;font-size:10px;color:#71717a">router.tsx</div>'
 '<div style="padding:5px 10px;font-size:10px;color:#71717a">entry.tsx</div>'
 '<div class="hint" style="align-self:center;margin-left:auto">AI가 열어본 파일 — 무엇을 보고 판단했는지</div></div>')

def sess(body, right="", ctx=CTX_CHIP, tabs=FILETABS):
    return ('<div class="row" style="gap:11px;align-items:stretch;flex-grow:1;min-height:0">' + SESS_LIST +
      '<div class="col" style="flex-grow:1;gap:7px;min-width:0">' + ctx + tabs +
      '<div class="card" style="flex-grow:1;padding:11px;overflow:hidden">' + body + '</div></div>' + right + '</div>')

RIGHT_BASE = ('<div class="col" style="width:196px;flex:none;gap:7px">'
 '<div class="card" style="padding:10px"><div class="hint" style="margin-bottom:5px">로컬 접근</div>'
 '<div style="font-size:9px;font-family:ui-monospace,monospace;color:#3f3f46">~/work/waggle</div>'
 '<div class="hint" style="margin-top:4px">참고 폴더 1 · 읽기만</div>'
 '<div class="btn2" style="margin-top:7px;padding:3px 8px">승인 내역</div></div>'
 '<div class="card" style="padding:10px"><div class="hint" style="margin-bottom:5px">자동 승인</div>'
 '<div class="row"><div style="font-size:10px;flex-grow:1">파일 쓰기 켜짐</div><div class="btn2" style="padding:2px 7px">끄기</div></div>'
 '<div class="hint" style="margin-top:4px">이 세션에만 적용</div></div>'
 '<div class="card" style="padding:10px"><div class="hint" style="margin-bottom:5px">이어가기 메모</div>'
 '<div style="font-size:9px;color:#3f3f46;line-height:1.6">returnTo 저장까지 끝. 라우터 가드 남음.</div></div></div>')

def bubble(who, content):
    return '<div class="row" style="align-items:flex-start;gap:7px"><div class="tag">%s</div><div class="col" style="flex-grow:1;gap:6px">%s</div></div>'%(who,content)

screen("Code1","make","코딩 세션 — 기본","컨텍스트가 이미 실린 상태로 시작한다. 첫 질문 전에 AI가 그 에픽을 안다.",
 "이슈 한 장의 «AI로 짓기» · 레일 «코딩 세션»", "R-73 · R-74 · R-75",
 sess('<div class="col" style="gap:9px">'
  + bubble("나",'<div style="font-size:10px">세션 만료 후 복귀 대상으로 되돌아가게 해줘</div>')
  + bubble("AI",'<div style="font-size:10px">router.tsx 와 session.ts 를 봤습니다. 복귀 대상을 저장할 자리가 없습니다.</div>'
    '<div class="hint">읽는 일은 승인을 묻지 않는다 — 폴더 승인이 이미 그 권한을 줬다</div>')
  + '<div class="in" style="height:auto;padding:9px;color:#a1a1aa">무엇을 할지 말로 입력</div></div>', RIGHT_BASE),
 active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code2","make","코딩 세션 — 코드 인덱스 색인",
 "폴더를 연결하면 심볼·참조·import 그래프를 색인한다. 다 될 때까지 세션이 막히지 않는다.",
 "작업 폴더를 처음 연결했을 때", "R-4.1 (AI-CODING §4.1)",
 sess('<div class="col" style="gap:11px">'
  '<div class="card" style="padding:11px"><div class="row" style="justify-content:space-between;margin-bottom:8px">'
  '<div class="h2">코드 인덱스</div><div class="hint">1,842 / 약 2,400 심볼</div></div>'
  '<div style="height:4px;background:#e4e4e7;border-radius:2px;overflow:hidden;margin-bottom:9px"><div style="width:76%;height:100%;background:#a1a1aa"></div></div>'
  '<div class="col" style="gap:4px;font-size:10px;color:#3f3f46">'
  + "".join('<div class="row"><div style="flex-grow:1">%s</div><div class="hint">%s</div></div>'%(a,b) for a,b in [
    ("심볼 (함수·클래스·타입)","1,842"),("참조 관계","4,301"),("import 그래프","완료"),("테스트 ↔ 대상 매핑","진행 중")]) + '</div></div>'
  '<div class="warn" style="font-size:10px;color:#3f3f46">색인이 끝나기 전에도 <strong>문자열 검색으로 먼저 동작</strong>합니다. 심볼·참조 질의는 색인 후 열립니다.</div>'
  '<div class="note">파일이 바뀌면 <strong style="color:#71717a">그 파일만 다시 색인</strong>한다 · 색인이 실패하면 문자열 검색으로 저하되고 그 사실이 배너로 뜬다</div></div>',
  RIGHT_BASE), active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code3","make","코딩 세션 — 병렬 탐색",
 "조사 단계에서 서로 다른 각도의 탐색 작업을 동시에 돌린다.",
 "«무엇을 고쳐줘»라고 말한 직후 조사 단계", "AI-CODING §4.2",
 sess('<div class="col" style="gap:9px">'
  + bubble("나",'<div style="font-size:10px">로그인 착지 판정을 고쳐줘</div>')
  + bubble("AI",'<div style="font-size:10px;margin-bottom:3px">네 갈래로 나눠 조사합니다.</div>'
    '<div class="card" style="padding:10px"><div class="row" style="justify-content:space-between;margin-bottom:8px"><div class="hint">탐색 작업 4</div><div class="btn2" style="padding:2px 7px">탐색 그만</div></div>'
    '<div class="col" style="gap:7px">'
    + "".join('<div class="row" style="gap:7px;align-items:flex-start"><div class="tag">%s</div><div class="col" style="flex-grow:1"><div style="font-size:10px">%s</div><div class="hint">%s</div></div><div class="hint">%s</div></div>'%(n,q,r,s) for n,q,r,s in [
      ("1","현재 착지 로직이 어디서 갈라지나","router.tsx:42 · session.ts:18 — 분기 2곳","완료"),
      ("2","비슷한 분기를 이미 어디서 하나","guard.ts 에 동일 패턴 존재","완료"),
      ("3","팀 문서가 이 동작을 뭐라고 정의했나","온보딩 흐름 §3 — 복귀 대상 우선","완료"),
      ("4","이걸 건드리면 무엇이 깨지나","호출부 7곳 · 테스트 4개","진행 중")]) + '</div></div>')
  + '</div>', RIGHT_BASE), active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code4","make","코딩 세션 — 계획 (쓰기 봉인)",
 "큰 작업은 쓰기를 봉인한 채 조사만 하고 계획 카드를 내놓는다. 계획 승인은 자동 승인에서 언제나 제외된다.",
 "«먼저 계획 세우기»를 켰거나 AI가 큰 작업으로 판단했을 때", "AI-CODING §5",
 sess('<div class="col" style="gap:9px">'
  '<div class="warn" style="font-size:10px;color:#3f3f46">계획 모드 — <strong>쓰기 도구가 유효 집합에서 빠졌습니다.</strong> 승인 거부가 아니라 호출 자체가 불가능합니다.</div>'
  + bubble("AI",'<div class="card" style="padding:11px">'
    '<div class="row" style="justify-content:space-between;margin-bottom:9px"><div class="h2">계획</div><div class="hint">근거 · 탐색 작업 4갈래</div></div>'
    '<div class="col" style="gap:6px;margin-bottom:10px">'
    + "".join('<div class="row" style="gap:7px;align-items:flex-start"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:2px;flex:none;margin-top:2px"></span>'
      '<div class="col" style="flex-grow:1"><div style="font-size:10px">%s</div><div class="hint">%s</div></div></div>'%(t,f) for t,f in [
      ("session.ts 에 returnTo 저장","auth/session.ts · 호출부 3곳"),
      ("router.tsx 진입 가드에서 복원","router.tsx · guard.ts"),
      ("entry.tsx 로그인 성공 후 분기","entry.tsx"),
      ("테스트 추가","auth/session.test.ts (신규)")]) + '</div>'
    '<div class="card" style="padding:9px;background:#fafafa;margin-bottom:10px"><div class="hint" style="margin-bottom:4px">검증 계획</div>'
    '<div class="mono" style="color:#3f3f46">pnpm typecheck · pnpm test auth · pnpm lint</div></div>'
    '<div class="row" style="gap:6px"><div class="btn">이대로 진행</div><div class="btn2">이건 빼고</div><div class="btn2">다시 계획</div></div>'
    '<div class="hint" style="margin-top:7px">자동 승인이 켜져 있어도 <strong style="color:#71717a">계획 승인은 사람이 누른다</strong></div></div>')
  + '</div>', RIGHT_BASE), active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code5","make","코딩 세션 — 변경 전/후 · 영향 분석",
 "바뀌기 전과 후를 나란히. 반영 전에 무엇을 건드리는지 함께 보여준다.",
 "쓰기 도구가 변경을 제안했을 때", "AI-CODING §4.4 · §9",
 sess('<div class="col" style="gap:9px">'
  + bubble("AI",'<div class="card" style="padding:11px">'
    '<div class="row" style="justify-content:space-between;margin-bottom:8px"><div class="hint">auth/session.ts</div><div class="hint">전 / 후</div></div>'
    '<div class="row" style="gap:7px;margin-bottom:9px">'
    '<div style="flex:1;border:1px solid #e4e4e7;border-radius:4px;padding:8px" class="mono">export function save(t) {<br>&nbsp;&nbsp;store.set(\'token\', t)<br>}</div>'
    '<div style="flex:1;border:1.5px solid #52525b;border-radius:4px;padding:8px" class="mono">export function save(t, returnTo) {<br>&nbsp;&nbsp;store.set(\'token\', t)<br>&nbsp;&nbsp;store.set(\'returnTo\', returnTo)<br>}</div></div>'
    '<div class="card" style="padding:9px;background:#fafafa;margin-bottom:9px">'
    '<div class="hint" style="margin-bottom:5px">영향</div>'
    '<div style="font-size:10px;color:#3f3f46;margin-bottom:5px">이 함수는 <strong>7곳</strong>에서 쓰입니다 · 테스트 <strong>4개</strong>가 걸립니다</div>'
    '<div class="row" style="gap:5px;flex-wrap:wrap">' + "".join('<div class="tag">%s</div>'%x for x in ["entry.tsx:31","router.tsx:42","guard.ts:9","+4곳","session.test.ts"]) + '</div>'
    '<div class="hint" style="margin-top:5px">항목을 클릭하면 그 파일이 탭으로 열린다</div></div>'
    '<div class="row" style="gap:6px"><div class="btn">반영</div><div class="btn2">이 줄만 빼기</div><div class="btn2">영향 범위까지 함께 고치기</div>'
    '<div class="row" style="gap:4px;align-self:center;margin-left:4px"><span style="width:10px;height:10px;border:1px solid #a1a1aa;border-radius:2px"></span><span class="hint">이 세션에서는 다음부터 묻지 않기</span></div></div></div>')
  + '</div>', RIGHT_BASE), active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code6","make","코딩 세션 — 명령 실행 승인",
 "명령 전문을 그대로 보여준다. 되돌릴 수 없는 명령은 자동 승인에서 제외된다.",
 "실행 도구가 호출됐을 때", "AI-CODING §8",
 sess('<div class="col" style="gap:9px">'
  + bubble("AI",'<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:6px">명령 실행 요청</div>'
    '<div class="mono" style="color:#3f3f46;background:#f4f4f5;padding:8px;border-radius:4px;margin-bottom:7px">pnpm --filter @waggle/ui test auth</div>'
    '<div class="row" style="gap:12px;margin-bottom:9px"><div class="hint">작업 폴더 — ~/work/waggle</div><div class="hint">예상 영향 — 읽기만</div></div>'
    '<div class="row" style="gap:6px"><div class="btn">실행</div><div class="btn2">건너뛰기</div></div></div>')
  + bubble("AI",'<div class="card" style="padding:11px;border:1.5px solid #52525b"><div class="row" style="gap:6px;margin-bottom:6px">'
    '<span style="width:13px;height:13px;border:1.5px solid #52525b;border-radius:50%;flex:none"></span><div class="hint" style="color:#3f3f46">되돌릴 수 없는 명령</div></div>'
    '<div class="mono" style="color:#3f3f46;background:#f4f4f5;padding:8px;border-radius:4px;margin-bottom:7px">git push --force origin feat/entry</div>'
    '<div style="font-size:10px;color:#3f3f46;margin-bottom:8px">자동 승인이 켜져 있어도 <strong>사람이 눌러야</strong> 합니다.</div>'
    '<div class="row" style="gap:6px"><div class="btn">실행</div><div class="btn2">건너뛰기</div></div>'
    '<div class="hint" style="margin-top:6px">분류표에 없는 새 패턴은 <strong style="color:#71717a">보수적으로 비가역 취급</strong>한다</div></div>')
  + '</div>', RIGHT_BASE), active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code7","make","코딩 세션 — 검증 루프",
 "변경 후 타입체크·테스트·린트를 스스로 돌리고, 실패하면 원인을 읽고 고쳐 다시 돈다.",
 "변경이 반영된 직후 (사람이 시키지 않아도)", "AI-CODING §4.3",
 sess('<div class="col" style="gap:9px">'
  + bubble("AI",'<div class="card" style="padding:11px">'
    '<div class="row" style="justify-content:space-between;margin-bottom:9px"><div class="h2">검증</div><div class="row"><div class="hint">2회차</div><div class="btn2" style="padding:2px 7px">여기서 멈춰</div></div></div>'
    '<div class="col" style="gap:7px">'
    + "".join('<div class="row" style="gap:7px;align-items:flex-start"><span style="width:11px;height:11px;border:1.5px solid %s;border-radius:2px;flex:none;margin-top:2px"></span>'
      '<div class="col" style="flex-grow:1"><div class="mono" style="color:#3f3f46">%s</div><div class="hint">%s</div></div><div class="hint">%s</div></div>'%(c,cmd,note,st) for c,cmd,note,st in [
      ("#52525b","pnpm typecheck","4개 패키지","통과 · 12.4초"),
      ("#52525b","pnpm test auth","코드 인덱스가 고른 관련 테스트 4개","통과 · 3.1초"),
      ("#d4d4d8","pnpm lint","","실패")]) + '</div>'
    '<div class="card" style="padding:9px;background:#fafafa;margin-top:9px">'
    '<div class="hint" style="margin-bottom:5px">실패 출력 (원문)</div>'
    '<div class="mono" style="color:#3f3f46;line-height:1.7">auth/session.ts:4:22<br>&nbsp;&nbsp;error: \'returnTo\' is defined but never used before assignment</div></div>'
    '<div class="warn" style="margin-top:9px;font-size:10px;color:#3f3f46">1회차에서 고쳤지만 같은 위치가 다시 실패했습니다. 한 번 더 시도합니다 (상한 3회).</div></div>')
  + '</div>', RIGHT_BASE + '<div class="note" style="width:196px">전체가 아니라 <strong style="color:#71717a">관련된 것만</strong> 돌린다 — 코드 인덱스의 테스트 매핑을 쓴다. 검증 명령이 정의되지 않았으면 건너뛰되 <strong style="color:#71717a">그 사실을 말한다</strong>.</div>'),
 active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code8","make","코딩 세션 — 로컬 접근 승인 내역",
 "탐색은 승인받은 폴더 범위 안에서만. 범위 밖은 도구가 거부하고 차단 기록이 남는다.",
 "상단 «로컬 접근» 칩 · 범위 밖 접근 시도", "AI-CODING §4.8",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">로컬 접근</div>'
 '<div class="sub">탐색은 승인받은 범위 안에서만 진행합니다. 범위 밖은 도구가 거부합니다.</div></div>'
 '<div class="row"><div class="btn2">제외 경로</div><div class="btn">폴더 승인</div></div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:11px;min-width:0">'
 '<div class="col" style="gap:6px"><div class="row"><div class="h2">승인된 폴더</div><div class="hint">2</div></div>'
 + tbl(["1.5fr","80px","70px","80px","1fr"],[["경로","권한","등급","승인","작업"],
   ['<span class="mono">~/work/waggle</span>','읽기 + 쓰기','작업 폴더','8/19 09:40','<span class="hint">권한 바꾸기 · 철회</span>'],
   ['<span class="mono">~/work/design-tokens</span>','읽기','참고 폴더','8/19 09:42','<span class="hint">권한 바꾸기 · 철회</span>']]) +
 '<div class="hint">참고 폴더에는 <strong style="color:#71717a">쓰기 도구가 유효 집합에서 빠진다</strong> — 승인 거부가 아니라 호출 자체가 불가능</div></div>'
 '<div class="col" style="gap:6px"><div class="row"><div class="h2">제외 경로</div><div class="hint">승인해도 읽히지 않는다</div></div>'
 '<div class="card" style="padding:11px"><div class="row" style="flex-wrap:wrap;gap:5px;margin-bottom:8px">'
 + "".join('<div class="tag">%s <span class="hint">기본</span></div>'%x for x in [".env","*.pem",".ssh/","*credential*","*secret*"])
 + '<div class="tag">infra/compose/.env.local ×</div></div>'
 '<div class="row"><div class="in" style="flex-grow:1;color:#a1a1aa">경로 또는 패턴 추가</div><div class="btn2">추가</div></div></div></div>'
 '<div class="col" style="gap:6px"><div class="row"><div class="h2">차단된 접근</div><div class="hint">3</div></div>'
 + tbl(["80px","1.6fr","1fr"],[["시각","경로","사유"],
   ['8/19 10:14','<span class="mono">~/other-project/src</span>','승인 범위 밖'],
   ['8/19 10:12','<span class="mono">~/work/waggle/.env</span>','제외 경로 (기본)'],
   ['8/19 09:58','<span class="mono">~/work/waggle/../secrets</span>','정규화 후 범위 밖 (상대 경로)']]) +
 '<div class="hint">무엇을 읽으려 했는지 사람이 확인할 수 있다 — 조용히 실패하지 않는다</div></div></div>'
 '<div class="col" style="width:300px;flex:none;gap:9px">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">세션에서 범위 밖을 읽으려 할 때</div>'
 '<div class="card" style="padding:10px;background:#fafafa"><div class="row" style="align-items:flex-start;gap:7px;margin-bottom:8px">'
 '<span style="width:13px;height:13px;border:1.5px solid #52525b;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:8px">!</span>'
 '<div class="col"><div style="font-size:10px;color:#3f3f46">승인 범위 밖입니다</div><div class="mono" style="color:#71717a">~/other-project/src</div></div></div>'
 '<div class="row" style="gap:5px"><div class="btn" style="padding:3px 8px">이 폴더 승인</div><div class="btn2" style="padding:3px 8px">건너뛰기</div></div></div></div>'
 '<div class="note"><strong style="color:#71717a">왜 폴더 단위인가</strong><br>파일마다 승인 → 조사 한 번에 수십 번 묻는다.<br>무제한 읽기 → 홈·다른 프로젝트·비밀 파일까지 읽힌다.<br><strong style="color:#71717a">폴더 단위 승인 내역</strong> → 한 번 승인, 범위가 보이고, 밖은 거부.</div>'
 '<div class="note"><strong style="color:#71717a">읽기가 «무승인»인 이유</strong><br>아무 데나 읽어도 된다는 뜻이 아니다. 폴더 승인이 이미 그 권한을 준 것이고, 승인 내역이 곧 읽기 권한의 경계다.</div>'
 '<div class="note">승인·권한 변경·철회·차단이 전부 기록에 남는다. 철회하면 다음 턴부터 컨텍스트에서 빠진다.</div></div></div>',
 active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

screen("Code9","make","코딩 세션 — 체크포인트 · 장기 프로세스",
 "턴 단위로 되돌릴 수 있다. 개발 서버 같은 끝나지 않는 명령은 따로 관리한다.",
 "여러 턴이 쌓였을 때 · 개발 서버를 띄웠을 때", "AI-CODING §4.5 · §4.6",
 sess('<div class="col" style="gap:11px">'
  '<div class="card" style="padding:11px"><div class="h2" style="margin-bottom:9px">체크포인트</div>'
  '<div class="col" style="gap:0">'
  + "".join('<div class="row" style="gap:8px;padding:8px 0;border-bottom:1px solid #f4f4f5"><div class="hint" style="width:70px">%s</div>'
    '<div class="col" style="flex-grow:1"><div style="font-size:10px">%s</div><div class="hint">%s</div></div>%s</div>'%(t,d,f,b) for t,d,f,b in [
    ("10:14","오류 문구 분리","entry.tsx · messages.ts",'<div class="btn2" style="padding:2px 7px">이 턴 되돌리기</div>'),
    ("10:02","복귀 대상 저장","session.ts · router.tsx · guard.ts",'<div class="btn2" style="padding:2px 7px">이 턴 되돌리기</div>'),
    ("09:48","착지 분기 구현","entry.tsx",'<div class="hint">되돌림 · 다시 하기</div>')]) + '</div>'
  '<div class="hint" style="margin-top:8px">명령 실행이 만든 부작용(DB 변경 등)은 <strong style="color:#71717a">되돌려지지 않는다</strong> — 확인 다이얼로그가 명시한다</div></div>'
  '<div class="card" style="padding:11px"><div class="row" style="justify-content:space-between;margin-bottom:9px"><div class="h2">돌고 있는 것</div><div class="hint">2</div></div>'
  + "".join('<div class="row" style="gap:8px;padding:8px 0;border-bottom:1px solid #f4f4f5">'
    '<span style="width:9px;height:9px;border-radius:50%%;border:1.5px solid #52525b;flex:none"></span>'
    '<div class="col" style="flex-grow:1"><div class="mono" style="color:#3f3f46">%s</div><div class="hint">%s</div></div>'
    '<div class="btn2" style="padding:2px 7px">출력</div><div class="btn2" style="padding:2px 7px">멈추기</div></div>'%(c,s) for c,s in [
    ("pnpm dev","09:41 시작 · 포트 5173"),("pnpm test --watch","10:03 시작 · 통과 42 / 실패 0")]) + 
  '<div class="hint" style="margin-top:8px">끝나지 않는 명령은 <strong style="color:#71717a">턴을 붙잡지 않는다</strong> · AI가 출력을 읽고 오류를 발견하면 알린다 · 세션을 닫을 때 정리 여부를 묻는다</div></div></div>',
  RIGHT_BASE), active="code", topextra='<div class="tag">에픽 온보딩 개선</div>')

# ═══ 일반 세션 (4) ═══
SKILL_LIST = ('<div class="col" style="width:186px;flex:none;gap:7px"><div class="h2">스킬</div>'
 '<div class="card" style="padding:0">'
 '<div style="padding:6px 9px;font-size:9px;color:#a1a1aa;border-bottom:1px solid #f4f4f5">공통</div>'
 '<div style="padding:7px 9px;font-size:10px;background:#f4f4f5;border-bottom:1px solid #f4f4f5">기획서 초안</div>'
 '<div style="padding:7px 9px;font-size:10px;border-bottom:1px solid #f4f4f5">회고 정리</div>'
 '<div style="padding:7px 9px;font-size:10px;border-bottom:1px solid #f4f4f5">리서치 요약</div>'
 '<div style="padding:6px 9px;font-size:9px;color:#a1a1aa;border-bottom:1px solid #f4f4f5">내 것</div>'
 '<div style="padding:7px 9px;font-size:10px">주간 보고</div></div>'
 '<div class="note">앞에 보이는 것이 파일 탭이 아니라 <strong style="color:#71717a">스킬 목록</strong>이다 — 코딩 세션과 다른 셋 중 하나</div></div>')
GCTX = ('<div class="card" style="padding:8px 11px"><div class="row" style="flex-wrap:wrap;gap:5px">'
 '<div class="hint">컨텍스트</div><div class="tag">문서 3</div><div class="tag">이슈 12건 중 3건 사용 중</div><div class="tag">코멘트 8</div>'
 '<div class="btn2" style="padding:2px 7px">범위 좁히기</div><div style="flex-grow:1"></div>'
 '<div class="hint">로컬 폴더를 한 번도 묻지 않는다</div></div></div>')
def gsess(body, right=""):
    return ('<div class="row" style="gap:11px;align-items:stretch;flex-grow:1;min-height:0">' + SKILL_LIST +
      '<div class="col" style="flex-grow:1;gap:7px;min-width:0">' + GCTX +
      '<div class="card" style="flex-grow:1;padding:11px;overflow:hidden">' + body + '</div></div>' + right + '</div>')

screen("Gen1","make","일반 세션 — 스킬 선택 · 입력",
 "코드 아닌 것을 만든다. 그 스킬이 선언한 입력만 폼으로 묻는다.",
 "이슈 한 장의 «일반 세션» · 레일 «일반 세션»", "R-87 · R-89",
 gsess('<div class="col" style="gap:11px">'
  '<div class="row" style="justify-content:space-between"><div class="h2">기획서 초안</div><div class="hint">입력 2개 · 단계 4</div></div>'
  '<div class="col" style="gap:9px">'
  '<div class="col" style="gap:4px"><div class="hint">대상 기능</div><div class="in">로그인 착지</div></div>'
  '<div class="col" style="gap:4px"><div class="hint">읽는 사람</div><div class="in">팀 전체</div></div>'
  '<div class="row"><div class="btn">실행</div><div class="hint" style="align-self:center">공통 폼을 재사용하지 않는다 — 스킬마다 다르다</div></div></div>'
  '<div class="card" style="padding:10px;background:#fafafa"><div class="hint" style="margin-bottom:5px">이 스킬이 무엇을 근거로 보는가</div>'
  '<div class="row" style="gap:5px;flex-wrap:wrap"><div class="tag">팀 문서 (승인본)</div><div class="tag">에픽 하위 이슈</div><div class="tag">이슈 코멘트</div></div></div></div>'), active="gen")

screen("Gen2","make","일반 세션 — 실행 · 되묻기",
 "단계가 돌다가 사람에게 물어야 할 지점에서 멈춘다. 답하지 않으면 홈에 대기로 남는다.",
 "«실행»을 눌러 진행 중", "R-90",
 gsess('<div class="col" style="gap:9px">'
  + "".join('<div class="row" style="gap:8px;align-items:center"><div class="tag">%s</div><div style="font-size:10px;flex-grow:1;color:%s">%s</div><div class="hint">%s</div></div>'%(n,c,t,s) for n,t,s,c in [
    ("1/4","팀 문서에서 근거 수집","완료 · 문서 3건","#3f3f46"),("2/4","목차 구성","완료","#3f3f46")]) +
  '<div class="card" style="padding:11px;background:#fafafa"><div class="row" style="gap:8px;margin-bottom:8px"><div class="tag">3/4</div><div style="font-size:10px;flex-grow:1">사람에게 되묻기</div></div>'
  '<div style="font-size:10px;margin-bottom:8px">이 문서를 어느 에픽에 붙일까요?</div>'
  '<div class="row"><div class="in" style="flex-grow:1">온보딩 개선 ▾</div><div class="btn">답하기</div></div>'
  '<div class="hint" style="margin-top:6px">답하지 않으면 실행이 대기 상태로 남습니다 — <strong style="color:#71717a">「홈」에도 나타난다</strong></div></div>'
  '<div class="row" style="gap:8px;align-items:center"><div class="tag">4/4</div><div style="font-size:10px;flex-grow:1;color:#a1a1aa">초안 작성</div><div class="hint">대기</div></div></div>'), active="gen")

screen("Gen3","make","일반 세션 — 격리 실행 결과",
 "데이터 파일을 올리면 격리된 곳에서 돈다. 표·그래프와 함께 쓴 코드가 반드시 보인다.",
 "데이터 파일을 올리고 «정리해줘»라고 했을 때", "R-91",
 gsess('<div class="col" style="gap:11px">'
  '<div class="row" style="justify-content:space-between"><div class="h2">스프린트 완료 추이</div>'
  '<div class="row"><div class="btn2" style="padding:3px 8px">쓴 코드 보기</div><div class="btn2" style="padding:3px 8px">내려받기</div></div></div>'
  '<div class="row" style="gap:10px">'
  '<div style="flex:1;border:1px solid #e4e4e7;border-radius:5px;padding:10px"><div class="hint" style="margin-bottom:6px">표</div>'
  '<div style="font-size:10px;color:#3f3f46;line-height:1.9">주차 · 완료 수 · 크기<br>1주 · 8 · 17<br>2주 · 12 · 21<br>3주 · 9 · 19</div></div>'
  '<div style="flex:1;border:1px solid #e4e4e7;border-radius:5px;padding:10px"><div class="hint" style="margin-bottom:6px">그래프</div>'
  '<div class="row" style="align-items:flex-end;gap:8px;height:56px">'
  '<div style="width:22px;height:47%;background:#d4d4d8"></div><div style="width:22px;height:70%;background:#a1a1aa"></div><div style="width:22px;height:53%;background:#d4d4d8"></div></div></div></div>'
  '<div class="card" style="padding:10px;background:#fafafa"><div class="hint" style="margin-bottom:5px">쓴 코드</div>'
  '<div class="mono" style="color:#3f3f46;line-height:1.7">import pandas as pd<br>df = pd.read_csv(src)<br>weekly = df.groupby("week").agg(...)</div></div>'
  '<div class="row" style="gap:6px"><div class="btn2">개인 문서로 저장</div><div class="btn2">팀에 올리기</div>'
  '<div class="hint" style="align-self:center">격리된 곳에서 실행 · <strong style="color:#71717a">바깥과 통신 차단</strong> · 블랙박스 금지</div></div></div>'), active="gen")

screen("Gen4","make","일반 세션 — 결과를 개인 문서로",
 "결과는 «개인 문서»로 저장된다. 아직 팀 것이 아니다.",
 "«개인 문서로 저장»을 눌렀을 때", "R-92",
 gsess('<div class="col" style="gap:11px">'
  '<div class="card" style="padding:12px"><div class="row" style="justify-content:space-between;margin-bottom:9px">'
  '<div class="h2">스프린트 완료 추이 정리</div><div class="tag">개인 문서</div></div>'
  '<div style="font-size:10px;color:#3f3f46;line-height:1.7;margin-bottom:9px">3주 평균 완료 9.7건 · 크기 19.0. 2주차가 가장 많았고 3주차에 소폭 감소.</div>'
  '<div class="row" style="gap:5px;flex-wrap:wrap"><div class="tag">근거 · 이슈 29건</div><div class="tag">근거 · 실행 8/19 11:04</div></div></div>'
  '<div class="row" style="gap:6px"><div class="btn2">팀에 올리기</div><div class="hint" style="align-self:center">팀장 승인을 거쳐야 팀 문서가 된다</div></div>'
  '<div class="note">저장된 문서는 <strong style="color:#71717a">어느 실행에서 나왔는지 근거가 붙어</strong> 있다 · 개인 문서는 나만 보고 내 세션에만 실린다</div></div>'), active="gen")

# ═══ 팀 문서 (5) ═══
def kn_head(right='<div class="btn">새 문서</div>'):
    return ('<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">팀 문서</div>'
      '<div class="sub">승인된 문서만 전원의 세션에 흐릅니다.</div></div>%s</div>')%right
KN_TABS = lambda on: '<div class="row" style="gap:5px">' + "".join('<div class="tag" style="%s">%s</div>'%("background:#f4f4f5;color:#27272a;border-color:#52525b" if t.startswith(on) else "",t) for t in ["팀 문서 6","개인 문서 3","검토 중 2"]) + '</div>'

screen("Know1","know","팀 문서 — 목록","상태 배지가 항상 동행한다. 팀 문서 · 개인 문서 · 검토 중.",
 "레일 «팀 문서»", "R-99 · R-100",
 kn_head()+KN_TABS("팀 문서")+
 tbl(["1fr","80px","100px","80px","70px"],[["제목","상태","소속 에픽","마지막 승인","작성"],
  ['API 컨벤션','<span class="tag">팀 문서</span>','전체 공통','8/18','홍길동'],
  ['온보딩 흐름','<span class="tag">팀 문서</span>','온보딩 개선','8/15','김철수'],
  ['검색 설계 메모','<span class="tag">개인 문서</span>','검색 고도화','—','홍길동'],
  ['배포 절차','<span class="tag">검토 중</span>','전체 공통','—','김철수']])+
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">소속 에픽</strong>이 승격 후 어느 세션에 흐를지를 정한다. «전체 공통»이면 모든 에픽에.</div>'
 '<div class="note" style="flex:1">개인 문서는 <strong style="color:#71717a">나만 보고 내 세션에만</strong> 실린다.</div>'
 '<div class="note" style="flex:1">문서 내용이 보이는 모든 자리에 상태 배지가 동행한다.</div></div>', active="knowledge")

screen("Know2","know","팀 문서 — 작성 · 편집",
 "md로 쓴다. 소속 에픽을 지정해야 «팀에 올리기»가 열린다.",
 "«새 문서» 또는 문서 편집", "R-99 · R-100 · R-101",
 kn_head('<div class="row"><div class="btn2">미리보기</div><div class="btn">팀에 올리기</div></div>')+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:9px;min-width:0">'
 '<div class="in" style="height:34px;font-size:13px">배포 절차</div>'
 '<div class="card" style="flex-grow:1;padding:12px"><div class="mono" style="color:#3f3f46;line-height:1.9">'
 '## 배포<br><br>1. 태그를 단다<br>2. 체크리스트를 확인한다<br>3. 파이프라인을 돌린다<br><br>### 롤백<br>...</div></div></div>'
 '<div class="col" style="width:250px;flex:none;gap:9px">'
 '<div class="card" style="padding:11px"><div class="col" style="gap:8px;font-size:10px">'
 '<div class="row"><div class="hint" style="width:66px">상태</div><div class="tag">개인 문서</div></div>'
 '<div class="row"><div class="hint" style="width:66px">소속 에픽</div><div style="flex-grow:1">전체 공통 ▾</div></div>'
 '<div class="row"><div class="hint" style="width:66px">작성</div><div style="flex-grow:1">김철수</div></div></div></div>'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:6px">첨부</div>'
 '<div class="col" style="gap:4px;font-size:10px;color:#3f3f46"><div>배포_체크리스트.xlsx</div><div>구성도.png</div></div>'
 '<div class="btn2" style="margin-top:7px;padding:3px 8px">파일 첨부</div>'
 '<div class="hint" style="margin-top:6px">본문이 아니라 내려받기·미리보기 대상 — <strong style="color:#71717a">컨텍스트에 본문으로 실리지 않는다</strong></div></div></div></div>', active="knowledge")

screen("Know3","know","팀 문서 — 승격 요청 (검토 중)",
 "«팀에 올리기»를 누르면 검토 중이 되고 팀장의 홈으로 간다.",
 "승격 요청 직후 · 팀장이 검토할 때", "R-102",
 kn_head('<div class="row"><div class="btn2">반려</div><div class="btn">올리기</div></div>')+KN_TABS("검토 중")+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="card" style="flex-grow:1;padding:12px"><div class="row" style="gap:7px;margin-bottom:9px">'
 '<div class="h2">배포 절차</div><div class="tag">검토 중</div><div class="hint">김철수가 8/19 10:20에 올림</div></div>'
 '<div style="font-size:10px;color:#3f3f46;line-height:1.9">## 배포<br>1. 태그를 단다<br>2. 체크리스트를 확인한다<br>3. 파이프라인을 돌린다</div></div>'
 '<div class="col" style="width:280px;flex:none;gap:9px">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">승인하면</div>'
 '<div class="col" style="gap:5px;font-size:10px;color:#3f3f46">'
 '<div>· 이 시점의 내용이 <strong>스냅샷</strong>으로 굳는다</div><div>· 전원의 세션에 즉시 편입된다</div><div>· 작성자에게 알림이 간다</div></div></div>'
 '<div class="note"><strong style="color:#71717a">팀장 승인이 유일한 팀 승인</strong>이다. AI 도구 호출은 자가승인이고, 팀장이 누르는 것은 이것 하나뿐이다.</div>'
 '<div class="note">팀장 부재 시 <strong style="color:#71717a">관리자가 대신 승인</strong>할 수 있다 — 승인이 통째로 멈추지 않게.</div></div></div>', active="knowledge")

screen("Know4","know","팀 문서 — 변경 승인 (대조)",
 "이미 승인된 문서를 고치면 수정본이 된다. 승인 전까지 AI는 원래 것만 읽는다.",
 "팀 문서를 «고치기»로 열어 수정 후 승인 요청", "R-104 · R-105 · R-106",
 kn_head('<div class="row"><div class="btn2">반려</div><div class="btn">승인</div></div>')+
 '<div class="row" style="gap:7px"><div class="h2">배포 절차</div><div class="tag">검토 중</div><div class="hint">고치는 중 — 김철수</div>'
 '<div style="flex-grow:1"></div><div class="row"><div class="btn2" style="padding:3px 8px">원래 것</div><div class="btn2" style="padding:3px 8px;background:#f4f4f5">고치는 중</div></div></div>'
 '<div class="row" style="gap:10px;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1;padding:11px"><div class="hint" style="margin-bottom:7px">이전 승인본 · 8/12</div>'
 '<div class="mono" style="color:#71717a;line-height:1.9">## 배포<br>1. 태그를 단다<br>2. 파이프라인을 돌린다</div></div>'
 '<div class="card" style="flex:1;padding:11px;border:1.5px solid #52525b"><div class="hint" style="margin-bottom:7px">수정본</div>'
 '<div class="mono" style="color:#3f3f46;line-height:1.9">## 배포<br>1. 태그를 단다<br><strong>2. 체크리스트를 확인한다</strong><br>3. 파이프라인을 돌린다</div></div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">불변식</strong> — AI가 읽는 것은 살아 있는 문서가 아니라 승인 시점의 스냅샷이다. 고치는 중에도 세션의 근거는 안 바뀐다.</div>'
 '<div class="note" style="flex:1">승인하면 새 스냅샷이 발행되고 이전 것은 이력에 보관된다. 열린 세션에는 «근거가 갱신됨» 배너가 뜨되 <strong style="color:#71717a">자동 교체하지 않는다</strong>.</div></div>', active="knowledge")

screen("Know5","know","팀 문서 — 반려 · 스냅샷 이력",
 "반려는 사유가 필수다. 스냅샷 이력에서 «그때 것 보기»로 과거 판을 재현한다.",
 "팀장이 반려했을 때 · 이력을 열었을 때", "R-103 · R-106",
 kn_head('')+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="flex-grow:1;gap:11px;min-width:0">'
 '<div class="card" style="padding:12px"><div class="h2" style="margin-bottom:9px">반려</div>'
 '<div class="col" style="gap:4px;margin-bottom:10px"><div class="hint">사유 (필수)</div>'
 '<div class="in" style="height:auto;padding:9px">체크리스트 항목이 어디 있는지 링크가 없습니다. 첨부를 본문에서 참조해 주세요.</div></div>'
 '<div class="row" style="justify-content:flex-end;gap:6px"><div class="btn2">취소</div><div class="btn">반려</div></div>'
 '<div class="hint" style="margin-top:8px">사유가 비면 버튼이 활성화되지 않는다 · 상태가 «개인 문서»로 돌아가고 사유가 이력에 남는다</div></div>'
 '<div class="card" style="padding:12px"><div class="h2" style="margin-bottom:9px">스냅샷 이력</div>'
 + tbl(["90px","1fr","80px","1fr"],[["시각","행위","주체","보기"],
   ['8/19 10:34','반려 — 사유 있음','홍길동','<span class="hint">사유 보기</span>'],
   ['8/18 14:02','승인 — 스냅샷 발행','홍길동','<span class="hint">그때 것 보기 · 지금 것과 대조</span>'],
   ['8/12 09:10','승인 — 스냅샷 발행','홍길동','<span class="hint">그때 것 보기 · 지금 것과 대조</span>']]) + '</div></div>'
 '<div class="col" style="width:280px;flex:none;gap:9px">'
 '<div class="note">반려되면 작성자에게 <strong style="color:#71717a">사유가 전달</strong>된다 — «거절됨»으로 끝내지 않는다.</div>'
 '<div class="note">스냅샷은 실행 이력에서도 «그때 것 보기»로 재현된다 — 어느 판으로 AI가 답했는지 되짚을 수 있다.</div></div></div>', active="knowledge")

# ═══ 스킬 (4) ═══
def sk_head(right='<div class="btn">새 스킬</div>'):
    return ('<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">스킬</div>'
      '<div class="sub">같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정합니다.</div></div>%s</div>')%right
SK_SIDE = ('<div class="col" style="width:230px;flex:none;gap:7px"><div class="card" style="padding:0">'
 '<div style="padding:6px 9px;font-size:9px;color:#a1a1aa;border-bottom:1px solid #f4f4f5">공통 (관리자 배포)</div>'
 '<div style="padding:8px 9px;font-size:10px;border-bottom:1px solid #f4f4f5">기획서 초안 <span class="hint">실행 24</span></div>'
 '<div style="padding:8px 9px;font-size:10px;border-bottom:1px solid #f4f4f5">회고 정리 <span class="hint">실행 11</span></div>'
 '<div style="padding:6px 9px;font-size:9px;color:#a1a1aa;border-bottom:1px solid #f4f4f5">내 것</div>'
 '<div style="padding:8px 9px;font-size:10px;background:#f4f4f5">주간 보고</div></div>'
 '<div class="note">공통 항목은 팀원에게 <strong style="color:#71717a">편집 컨트롤이 렌더되지 않는다</strong> — «복제해서 내 것으로»만 있다</div></div>')

screen("Skill1","know","스킬 — 목록","공통(관리자 배포)과 내 것으로 나뉜다. 실행 수가 함께 보인다.",
 "레일 «스킬»", "R-93 · R-98",
 sk_head()+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'+SK_SIDE+
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:12px"><div class="row" style="justify-content:space-between;margin-bottom:9px">'
 '<div class="row" style="gap:7px"><div class="h2">기획서 초안</div><div class="tag">공통</div></div>'
 '<div class="row"><div class="btn2">복제해서 내 것으로</div><div class="btn">실행</div></div></div>'
 '<div class="col" style="gap:6px;font-size:10px;color:#3f3f46">'
 + "".join('<div class="row" style="gap:7px"><div class="tag">%s</div><div style="flex-grow:1">%s</div></div>'%(n,t) for n,t in [
   ("1","팀 문서에서 근거 수집"),("2","목차 구성"),("3","사람에게 되묻기 — 소속 에픽"),("4","초안 작성")]) + '</div>'
 '<div class="row" style="gap:5px;margin-top:9px;flex-wrap:wrap"><div class="hint">입력</div><div class="tag">대상 기능</div><div class="tag">읽는 사람</div>'
 '<div class="hint" style="margin-left:8px">근거</div><div class="tag">팀 문서</div><div class="tag">에픽 하위 이슈</div></div>'
 '<div class="hint" style="margin-top:8px">팀원은 실행만 하고 고치지 못한다 — 편집 버튼이 없다</div></div>'
 '<div class="note">문서는 읽히지만 스킬은 <strong style="color:#71717a">실행된다</strong>. 잘못된 절차가 전원에게 퍼지면 산출물이 전부 같은 방향으로 틀어진다 — 그래서 공통 배포는 관리자만.</div></div></div>', active="skills")

screen("Skill2","know","스킬 — 단계 편집기",
 "단계마다 네 가지를 정한다 — 무엇을 입력받고 / 무엇을 근거로 보고 / 어디서 되묻고 / 무엇으로 검사할지.",
 "«새 스킬» 또는 내 스킬 편집", "R-94",
 sk_head('<div class="row"><div class="btn2">검사</div><div class="btn2">한 번 돌려보기</div><div class="btn">저장</div></div>')+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'+SK_SIDE+
 '<div class="col" style="flex-grow:1;gap:9px;min-width:0">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">지난 산출물에서 초안 만들기</div>'
 '<div class="row" style="gap:6px;flex-wrap:wrap"><div class="tag">8/12 주간 보고</div><div class="tag">8/05 주간 보고</div><div class="tag">7/29 주간 보고</div>'
 '<div class="btn2" style="padding:3px 8px">이 산출물들로 초안</div></div></div>'
 + "".join('<div class="card" style="padding:11px"><div class="row" style="gap:7px;margin-bottom:7px"><div class="tag">%s</div><div style="font-size:10px;flex-grow:1">%s</div><div class="hint">::</div></div>'
   '<div class="row" style="gap:12px;flex-wrap:wrap">'
   '<div class="col" style="gap:2px"><div class="hint">입력</div><div style="font-size:10px">%s</div></div>'
   '<div class="col" style="gap:2px"><div class="hint">근거</div><div style="font-size:10px">%s</div></div>'
   '<div class="col" style="gap:2px"><div class="hint">되묻기</div><div style="font-size:10px">%s</div></div>'
   '<div class="col" style="gap:2px"><div class="hint">검사</div><div style="font-size:10px">%s</div></div></div></div>'%(n,t,i,g,a,c) for n,t,i,g,a,c in [
   ("1","지난 주 완료 이슈 수집","없음","이슈 목록","없음","0건이면 중단"),
   ("2","보고 문단 작성","대상 독자","팀 문서 · 이슈","초안 확인","근거 칩 필수")]) +
 '<div class="btn2" style="justify-content:center">단계 추가</div></div></div>', active="skills")

screen("Skill3","know","스킬 — 검사 결과",
 "형식 위반을 어느 줄이 왜 틀렸는지로 지목한다. 통과하지 않으면 저장되지 않는다.",
 "«검사»를 눌렀을 때", "R-95",
 sk_head('<div class="row"><div class="btn2" style="background:#f4f4f5">검사</div><div class="btn2">한 번 돌려보기</div><div class="btn2" style="color:#d4d4d8">저장</div></div>')+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'+SK_SIDE+
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:12px"><div class="h2" style="margin-bottom:9px">검사 결과 — 2건</div>'
 '<div class="col" style="gap:9px">'
 + "".join('<div class="row" style="gap:8px;align-items:flex-start"><span style="width:14px;height:14px;border:1.5px solid #52525b;border-radius:50%%;flex:none;display:flex;align-items:center;justify-content:center;font-size:8px">!</span>'
   '<div class="col" style="flex-grow:1"><div style="font-size:10px;color:#3f3f46">%s</div><div class="hint">%s</div></div>'
   '<div class="hint">그 줄로 이동</div></div>'%(m,d) for m,d in [
   ("2단계 — 근거 선언이 비어 있습니다.","근거 없는 단계는 «근거 없음»만 반환하게 된다"),
   ("3단계 — 검사 규칙이 없습니다.","산출물이 형식을 지켰는지 판정할 방법이 없다")]) + '</div>'
 '<div class="hint" style="margin-top:10px">«형식이 올바르지 않습니다»로 끝내지 않는다 — <strong style="color:#71717a">어느 줄이 왜 틀렸는지</strong> 지목한다</div></div>'
 '<div class="note">검사를 통과하지 않으면 저장이 거부된다 · 저장 버튼이 비활성이고 사유가 붙는다</div></div></div>', active="skills")

screen("Skill4","know","스킬 — 한 번 돌려보기",
 "저장 전에 샘플로 1회 실행해 결과·소요·근거를 본다. 시험 결과는 저장되지 않는다.",
 "«한 번 돌려보기»를 눌렀을 때", "R-96",
 sk_head('<div class="row"><div class="btn2">검사</div><div class="btn2" style="background:#f4f4f5">한 번 돌려보기</div><div class="btn">저장</div></div>')+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'+SK_SIDE+
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:12px"><div class="row" style="justify-content:space-between;margin-bottom:9px">'
 '<div class="h2">시험 실행</div><div class="hint">소요 3.2초</div></div>'
 '<div class="col" style="gap:5px;margin-bottom:10px;font-size:10px;color:#3f3f46">'
 + "".join('<div class="row" style="gap:7px"><span style="width:11px;height:11px;border:1.5px solid #52525b;border-radius:2px"></span>%s <span class="hint">%s</span></div>'%(t,s) for t,s in [
   ("지난 주 완료 이슈 수집","12건"),("보고 문단 작성","근거 3건")]) + '</div>'
 '<div class="card" style="padding:11px;background:#fafafa;margin-bottom:9px">'
 '<div style="font-size:10px;color:#3f3f46;line-height:1.7">이번 주 완료 12건. 온보딩 개선이 8건으로 가장 많았습니다. 검색 고도화는 3건으로 지난 주 대비 감소했습니다.</div>'
 '<div class="row" style="gap:5px;margin-top:8px"><div class="tag">근거 · 이슈 12건</div><div class="tag">근거 · 리포트 8/19</div></div></div>'
 '<div class="hint">시험 결과는 <strong style="color:#71717a">저장되지 않고 버려진다</strong> — 초안 오염 금지</div></div>'
 '<div class="note">시험 없이 저장할 수 있되 권유 표시가 붙는다</div></div></div>', active="skills")

# ═══ 리포트 (4) ═══
def fl_head(right='<div class="row"><div class="hint">2026-08 2주차 ▾</div><div class="btn2">내보내기</div><div class="btn">회고 초안</div></div>'):
    return ('<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">리포트</div>'
      '<div class="sub">스프린트가 어떻게 흘렀나</div></div>%s</div>')%right
FL_TABS = lambda on: '<div class="row" style="gap:5px;flex-wrap:wrap">' + "".join('<div class="tag" style="%s">%s</div>'%("background:#f4f4f5;color:#27272a;border-color:#52525b" if t==on else "",t) for t in ["남은 양","처리량","상태별 정체","컨트롤","에픽","버전","스프린트 리포트"]) + '</div>'

screen("Flow1","back","리포트 — 남은 양 추이",
 "꺾인 구간에 표식이 붙는다. 클릭하면 그때 무슨 일이 있었는지 나온다.",
 "레일 «리포트»", "R-113 · R-114",
 fl_head()+FL_TABS("남은 양")+
 '<div class="row" style="gap:12px;align-items:stretch;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:2;padding:13px"><div class="row" style="justify-content:space-between;margin-bottom:9px">'
 '<div class="h2">남은 양 추이</div><div class="hint">기준: 크기</div></div>'
 '<div style="position:relative;height:200px;border-left:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7">'
 '<div style="position:absolute;left:0;top:12px;width:88%;height:1px;background:#e4e4e7"></div>'
 '<div style="position:absolute;left:4%;top:16px;width:26%;height:2px;background:#a1a1aa;transform:rotate(8deg);transform-origin:left"></div>'
 '<div style="position:absolute;left:30%;top:56px;width:20%;height:2px;background:#a1a1aa"></div>'
 '<div style="position:absolute;left:50%;top:56px;width:34%;height:2px;background:#a1a1aa;transform:rotate(14deg);transform-origin:left"></div>'
 '<div style="position:absolute;left:29%;top:48px;width:15px;height:15px;border:1.5px solid #52525b;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;font-size:9px">!</div>'
 '<div style="position:absolute;left:33%;top:28px;font-size:9px;color:#3f3f46">8일차 — 꺾임</div></div>'
 '<div class="hint" style="margin-top:8px">지표 점을 클릭하면 그것을 구성한 이슈 목록으로 간다 — 블랙박스 금지</div></div>'
 '<div class="col" style="flex:1;gap:9px">'
 '<div class="card" style="padding:11px"><div class="hint" style="margin-bottom:7px">8일차에 있었던 일</div>'
 '<div class="col" style="gap:5px;font-size:10px;color:#3f3f46">'
 + "".join('<div class="row"><div style="flex-grow:1">%s</div><div class="hint">→</div></div>'%x for x in [
   "이슈 5건 추가","WGL-138 되돌아감 (검토 중 → 할 일)","예외 완료 1건"]) + '</div></div>'
 '<div class="note">추이가 꺾이면 표식이 <strong style="color:#71717a">자동으로</strong> 붙는다 · 개인별 집계 화면은 만들지 않는다</div></div></div>', active="flow")

screen("Flow2","back","리포트 — 지표 탭 전환",
 "7종 지표를 탭으로 전환한다. 전부 팀 단위 집계다.",
 "탭을 눌렀을 때", "R-116",
 fl_head()+FL_TABS("컨트롤")+
 '<div class="row" style="gap:12px;align-items:stretch;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1;padding:13px"><div class="h2" style="margin-bottom:9px">컨트롤 차트 — 이슈별 소요 분포</div>'
 '<div style="position:relative;height:180px;border-left:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7">'
 + "".join('<div style="position:absolute;left:%d%%;top:%dpx;width:7px;height:7px;border-radius:50%%;background:#a1a1aa"></div>'%(x,y) for x,y in [(8,120),(16,90),(24,140),(33,60),(41,100),(50,45),(58,110),(66,75),(74,130),(82,85)])
 + '<div style="position:absolute;left:0;top:96px;width:88%;height:1px;background:#52525b"></div>'
 '<div style="position:absolute;left:60%;top:80px;font-size:9px;color:#3f3f46">이동 평균</div></div>'
 '<div class="hint" style="margin-top:8px">점 하나가 이슈 하나 · 클릭하면 그 이슈로 간다</div></div>'
 '<div class="card" style="flex:1;padding:13px"><div class="h2" style="margin-bottom:9px">에픽 리포트</div>'
 + tbl(["1fr","70px","60px","70px"],[["에픽","진척","잔여","추세"],
   ['온보딩 개선','12/30 (40%)','18','↗'],
   ['검색 고도화','3/18 (17%)','15','→ <span class="hint">지연</span>'],
   ['리포트 v2','—','—','<span class="hint">하위 이슈 없음</span>']]) + '</div></div>'
 '<div class="note">모든 지표는 <strong style="color:#71717a">팀 단위 집계</strong>다. 개인별 축을 제공하지 않는다 — 기록은 되짚기용이지 감시용이 아니다.</div>', active="flow")

screen("Flow3","back","리포트 — 회고 초안",
 "사실까지만 쓴다. «속도가 느렸다» 같은 평가·해석은 하지 않는다.",
 "«회고 초안»을 눌렀을 때", "R-115",
 fl_head()+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1.4;padding:13px"><div class="row" style="justify-content:space-between;margin-bottom:10px">'
 '<div class="h2">회고 초안</div><div class="btn2" style="padding:3px 8px">개인 문서로 저장</div></div>'
 '<div class="col" style="gap:8px">'
 + "".join('<div class="row" style="align-items:flex-start;gap:8px"><div style="font-size:10px;flex-grow:1;color:#3f3f46">%s</div><div class="tag">%s</div></div>'%(t,g) for t,g in [
   ("8일차에 이슈 5건이 추가되었다.","근거 · 활동 이력"),
   ("WGL-138이 «검토 중»에서 «할 일»로 한 번 되돌아갔다.","근거 · WGL-138"),
   ("예외 완료가 1건 있었다. 사유 — 배포 일정.","근거 · WGL-129"),
   ("담긴 크기 21 중 17이 완료되었다.","근거 · 스프린트 집계")]) + '</div>'
 '<div class="warn" style="margin-top:11px;font-size:10px;color:#3f3f46">평가·해석은 쓰지 않습니다. «속도가 느렸다»가 아니라 «8일차에 이슈 5건이 추가되었다»까지.</div></div>'
 '<div class="col" style="flex:1;gap:9px">'
 '<div class="note"><strong style="color:#71717a">왜 사실까지만인가</strong><br>해석은 팀이 대화로 만든다. AI가 결론을 먼저 내놓으면 회고가 그 결론을 검증하는 자리가 되어버린다.</div>'
 '<div class="note">근거가 부족한 항목은 <strong style="color:#71717a">쓰지 않는다</strong> — 문장을 채우려고 추측하지 않는다.</div></div></div>', active="flow")

screen("Flow4","back","리포트 — 데이터 부족",
 "스프린트가 한 번도 안 돌았으면 비교할 것이 없다.",
 "첫 스프린트 진행 중 · 지난 스프린트 없음", "R-113",
 fl_head()+FL_TABS("남은 양")+
 '<div class="card" style="flex-grow:1;display:flex;align-items:center;justify-content:center">'
 '<div class="col" style="align-items:center;gap:10px;max-width:400px;text-align:center">'
 '<div style="font-size:12px;color:#3f3f46">비교할 데이터가 아직 없습니다.</div>'
 '<div style="font-size:10px;color:#71717a;line-height:1.7">스프린트를 한 번 닫으면 추이·처리량·정체를 볼 수 있습니다.<br>지금은 이번 스프린트의 현재 상태만 있습니다.</div>'
 '<div class="btn2">이번 스프린트 현황 보기</div></div></div>'
 '<div class="note">빈 차트를 그리지 않는다 — 0으로 채운 그래프는 «데이터가 있는데 나쁜 것»처럼 보인다</div>', active="flow")

# ═══ 릴리스 (3) · 실행 이력 (3) · 캘린더 (3) ═══
REL_SIDE = ('<div class="col" style="width:220px;flex:none;gap:7px"><div class="card" style="padding:0">'
 '<div style="padding:8px 10px;font-size:10px;background:#f4f4f5;border-bottom:1px solid #f4f4f5">v0.3 <span class="hint">진행 · 8/28 예정</span></div>'
 '<div style="padding:8px 10px;font-size:10px;border-bottom:1px solid #f4f4f5">v0.2 <span class="hint">릴리스됨 · 8/12</span></div>'
 '<div style="padding:8px 10px;font-size:10px">v0.1 <span class="hint">릴리스됨 · 7/29</span></div></div>'
 '<div class="note">이슈의 «포함 버전» 필드와 <strong style="color:#71717a">양방향</strong>이다 — 어느 쪽에서 바꿔도 반대쪽에 반영된다</div></div>')

screen("Rel1","back","릴리스 — 목록 · 상세","이번에 끝난 이슈로 묶음을 구성한다. 상태는 계획 / 진행 / 릴리스됨.",
 "레일 «릴리스»", "R-117 · R-119",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">릴리스</div><div class="sub">무엇을 언제 내보냈나</div></div><div class="btn">새 릴리스</div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'+REL_SIDE+
 '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
 '<div class="card" style="padding:12px"><div class="row" style="justify-content:space-between;margin-bottom:9px">'
 '<div class="row" style="gap:7px"><div class="h2">v0.3</div><div class="tag">진행</div><div class="hint">예정 8/28</div></div>'
 '<div class="row"><div class="btn2">이슈 담기</div><div class="btn">설명 초안</div></div></div>'
 + tbl(["66px","1fr","60px","60px"],[["키","제목","상태","작업"],
   ['<span class="k">WGL-142</span>','로그인 착지 판정','완료','<span class="hint">빼기</span>'],
   ['<span class="k">WGL-129</span>','근거 칩 → 문단 앵커','완료','<span class="hint">빼기</span>'],
   ['<span class="k">WGL-131</span>','전이 조건 편집기','할 일','<span class="hint">빼기</span>']]) + '</div>'
 '<div class="warn" style="font-size:10px;color:#3f3f46">미완료 1건이 남아 있습니다. «릴리스됨»으로 바꾸면 이동 대상을 묻습니다.</div></div></div>', active="releases")

screen("Rel2","back","릴리스 — 이슈 담기",
 "완료 이슈가 후보로 제시된다. 다른 릴리스에 이미 담긴 것은 중복 표시된다.",
 "«이슈 담기»를 눌렀을 때", "R-117",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">릴리스 · v0.3</div><div class="sub">이슈 담기</div></div>'
 '<div class="row"><div class="btn2">취소</div><div class="btn">선택한 3건 담기</div></div></div>'
 '<div class="card" style="padding:9px 11px"><div class="row" style="gap:5px;flex-wrap:wrap">'
 '<div class="tag">이번 스프린트 ×</div><div class="tag">상태 = 완료 ×</div><div class="tag">포함 버전 = 없음 ×</div>'
 '<div style="flex-grow:1"></div><div class="hint">12건 중 5건</div></div></div>'
 + tbl(["20px","66px","1fr","70px","1fr"],[["","키","제목","완료일","비고"],
   ['☑','<span class="k">WGL-142</span>','로그인 착지 판정','8/19','—'],
   ['☑','<span class="k">WGL-129</span>','근거 칩 → 문단 앵커','8/18','—'],
   ['☑','<span class="k">WGL-120</span>','레일 도달성','8/17','—'],
   ['☐','<span class="k">WGL-115</span>','토큰 정리','8/14','<span class="tag" style="border-color:#52525b">v0.2에 담김</span>'],
   ['☐','<span class="k">WGL-111</span>','로그 포맷','8/13','<span class="tag" style="border-color:#52525b">v0.2에 담김</span>']]) +
 '<div class="note">이슈 한 장의 «포함 버전» 필드에서 지정해도 <strong style="color:#71717a">이 목록에 즉시 나타난다</strong> — 단방향이 아니다</div>', active="releases")

screen("Rel3","back","릴리스 — 설명 초안",
 "담긴 완료 이슈를 근거로 초안이 나온다. 사람이 고쳐 확정한다.",
 "«설명 초안»을 눌렀을 때", "R-118",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">릴리스 · v0.3</div><div class="sub">설명 초안</div></div>'
 '<div class="row"><div class="btn2">다시 만들기</div><div class="btn">확정</div></div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1.4;padding:12px"><div class="col" style="gap:9px">'
 + "".join('<div class="row" style="align-items:flex-start;gap:8px"><div style="font-size:10px;flex-grow:1;color:#3f3f46">%s</div><div class="tag">%s</div></div>'%(t,g) for t,g in [
   ("세션이 만료돼도 보던 화면으로 돌아옵니다.","근거 WGL-142"),
   ("AI 초안의 근거를 눌러 원문 문단으로 갈 수 있습니다.","근거 WGL-129"),
   ("모든 화면을 마우스만으로 열 수 있습니다.","근거 WGL-120")]) + '</div>'
 '<div class="hint" style="margin-top:11px">각 문장에 어느 이슈에서 왔는지 근거가 붙는다 · 담긴 이슈가 없으면 초안 생성이 비활성</div></div>'
 '<div class="col" style="flex:1;gap:9px">'
 '<div class="note">완료 이슈의 <strong style="color:#71717a">제목이 아니라 내용</strong>을 근거로 쓴다 — 티켓 제목을 나열하지 않는다.</div>'
 '<div class="note">확정 후 변경은 이력에 남는다.</div></div></div>', active="releases")

screen("Trace1","back","실행 이력 — 목록 · 실행 상세",
 "그때 실린 스냅샷 · 그때의 스킬 · 입력값 · 도구 호출 · 승인 주체가 전부 남는다.",
 "AI 산출물의 «근거» → «이 값을 만든 실행» · 레일 «실행 이력»", "R-109 · R-110",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">실행 이력</div><div class="sub">근거를 끝까지 따라간다</div></div>'
 '<div class="row"><div class="hint">기간 ▾</div><div class="hint">사람 ▾</div><div class="hint">행위 ▾</div><div class="hint" style="border-left:1px solid #e4e4e7;padding-left:9px">전체 조회는 팀장 이상</div></div></div>'
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="col" style="width:280px;flex:none">'
 + tbl(["1fr","64px"],[["실행","시각"],
   ['에픽 채우기 · 온보딩 개선','8/19 10:12'],['이슈로 쪼개기 · 12건','8/18 16:40'],
   ['크기 추정 · WGL-142','8/18 11:03'],['회고 초안 · 2주차','8/17 18:20']]) + '</div>'
 '<div class="card" style="flex-grow:1;padding:12px;min-width:0">'
 '<div class="row" style="justify-content:space-between;margin-bottom:11px"><div class="h2">에픽 채우기 · 온보딩 개선</div>'
 '<div class="hint">8/19 10:12 · 홍길동 · 4.1초</div></div>'
 '<div class="col" style="gap:10px">'
 '<div class="col" style="gap:5px"><div class="hint">그때 실린 문서 스냅샷</div><div class="card" style="padding:9px">'
 '<div class="row" style="font-size:10px"><div style="flex-grow:1">API 컨벤션 · 8/18 승인본</div><div class="tag">그때 것 보기</div><div class="hint">지금 것과 대조</div></div>'
 '<div class="row" style="font-size:10px;margin-top:6px"><div style="flex-grow:1">온보딩 흐름 · 8/15 승인본</div><div class="tag">그때 것 보기</div><div class="hint">지금 것과 대조</div></div></div></div>'
 '<div class="col" style="gap:5px"><div class="hint">그때의 스킬</div><div class="card" style="padding:9px"><div class="row" style="font-size:10px"><div style="flex-grow:1">에픽 채우기 · v3</div><div class="tag">그때 것 보기</div></div></div></div>'
 '<div class="col" style="gap:5px"><div class="hint">입력값</div><div class="card mono" style="padding:9px;color:#3f3f46">epic: 온보딩 개선 / scope: 목표·범위·완료 조건</div></div>'
 '<div class="col" style="gap:5px"><div class="hint">도구 호출 4건</div><div class="card" style="padding:0">'
 + "".join('<div class="row" style="padding:7px 10px;border-bottom:1px solid #f4f4f5;font-size:10px"><div style="flex-grow:1">%s</div><div class="hint">입출력 펼치기 ▾</div></div>'%x for x in ["문서 검색","문단 읽기 ×2","초안 생성"]) + '</div></div>'
 '<div class="col" style="gap:5px"><div class="hint">승인</div><div class="card" style="padding:9px;font-size:10px">자가승인 · 홍길동 · 8/19 10:12 <span class="hint">— 자동 승인을 누가 켰는지까지 남는다</span></div></div>'
 '</div></div></div>', active="trace")

screen("Trace2","back","실행 이력 — 그때 것 보기",
 "지금 버전이 아니라 실행 당시 버전 원문을 그대로 재현한다.",
 "«그때 것 보기» 또는 «지금 것과 대조»", "R-111",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">API 컨벤션</div>'
 '<div class="sub">8/18 승인본 — 실행 «에픽 채우기»가 읽은 판</div></div>'
 '<div class="row"><div class="btn2" style="background:#f4f4f5">그때 것</div><div class="btn2">지금 것</div><div class="btn2">대조</div></div></div>'
 '<div class="row" style="gap:10px;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1;padding:12px"><div class="hint" style="margin-bottom:8px">8/18 승인본 (실행이 읽은 것)</div>'
 '<div class="mono" style="color:#3f3f46;line-height:1.9">## 에러 응답<br>{ code, message }<br><br>## 네이밍<br>camelCase</div></div>'
 '<div class="card" style="flex:1;padding:12px"><div class="hint" style="margin-bottom:8px">지금 (8/20 승인본)</div>'
 '<div class="mono" style="color:#3f3f46;line-height:1.9">## 에러 응답<br>{ code, message, <strong>detail</strong> }<br><br>## 네이밍<br>camelCase<br><br><strong>## 페이지네이션</strong><br><strong>커서 기반</strong></div></div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">문서가 이후 갱신됐어도 <strong style="color:#71717a">그때 것은 당시 내용 그대로</strong> 나온다.</div>'
 '<div class="note" style="flex:1">스킬도 당시 판으로 재현된다 — «어느 절차 어느 판이 이 산출물을 만들었나»가 재구성된다.</div></div>', active="trace")

screen("Trace3","back","실행 이력 — 전체 조회 (팀장 이상)",
 "기간·사람·행위로 조회한다. 팀원에게는 이 필터가 렌더되지 않는다.",
 "팀장·관리자가 레일 «실행 이력»에 들어왔을 때", "R-112 · R-10",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">실행 이력</div><div class="sub">전체 조회</div></div>'
 '<div class="row"><div class="in" style="width:120px">2026-08 ▾</div><div class="in" style="width:100px">전체 ▾</div><div class="in" style="width:110px">전체 행위 ▾</div></div></div>'
 + tbl(["80px","80px","1fr","90px","1fr"],[["시각","주체","행위","대상","보기"],
   ['8/19 10:34','홍길동','문서 반려 — 사유 있음','배포 절차','<span class="hint">상세</span>'],
   ['8/19 10:12','홍길동 <span class="tag">AI</span>','에픽 채우기','온보딩 개선','<span class="hint">상세</span>'],
   ['8/19 09:40','홍길동','로컬 폴더 승인','~/work/waggle','<span class="hint">상세</span>'],
   ['8/18 16:40','홍길동 <span class="tag">AI</span>','이슈로 쪼개기 · 12건','온보딩 개선','<span class="hint">상세</span>'],
   ['8/18 14:02','홍길동','문서 승격 승인','API 컨벤션','<span class="hint">상세</span>'],
   ['8/18 11:20','김철수','전이 조건 변경 <span class="tag">구성</span>','검토 중 → 완료','<span class="hint">상세</span>']]) +
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">불변식 둘</strong><br>기록은 지워지지 않는다 — 관리자도 못 고친다.<br>기록에 실패하면 그 행위 자체가 실패한다.</div>'
 '<div class="note" style="flex:1">수정·삭제 컨트롤이 없는 것은 권한 문제가 아니라 <strong style="color:#71717a">경로 부재</strong>다.</div>'
 '<div class="note" style="flex:1">무장식 표다 — <strong style="color:#71717a">개인별 성과 집계 뷰를 제공하지 않는다</strong>.</div></div>', active="trace")

# ═══ 캘린더 (3) ═══
def cal_head(right='<div class="row"><div class="btn2" style="background:#f4f4f5">월</div><div class="btn2">주</div><div class="hint" style="align-self:center;padding:0 5px">레이어</div><div class="tag" style="background:#f4f4f5;color:#27272a">팀 일정</div><div class="tag">내 이슈 기간</div><div class="btn">새 일정</div></div>'):
    return '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">캘린더</div><div class="sub">2026년 8월</div></div>%s</div>'%right
def cell(d, items=""):
    return '<div style="flex:1;padding:7px;border-right:1px solid #f4f4f5;min-height:88px"><div class="k">%s</div>%s</div>'%(d,items)
def ev(t, dashed=False):
    return '<div style="margin-top:5px;border-left:3px %s #52525b;padding:2px 6px;font-size:9px;%s">%s</div>'%("dashed" if dashed else "solid","" if dashed else "background:#f4f4f5",t)

screen("Cal1","cal","캘린더 — 월 뷰",
 "스프린트 시작·종료·계획·회고·릴리스 예정일이 자동으로 등록된다. 사람이 옮겨 적지 않는다.",
 "레일 «캘린더»", "R-120",
 cal_head()+
 '<div class="card" style="flex-grow:1;padding:0;overflow:hidden">'
 '<div class="row" style="border-bottom:1px solid #e4e4e7;background:#f4f4f5">'
 + "".join('<div class="hint" style="flex:1;padding:7px 9px">%s</div>'%d for d in ["월","화","수","목","금","토","일"]) + '</div>'
 '<div class="row" style="align-items:stretch;border-bottom:1px solid #f4f4f5">'
 + cell(17, ev("스프린트 시작")) + cell(18, ev("10:00 스프린트 계획")) + cell(19, ev("WGL-138 · 8/19~8/21", True))
 + cell(20, ev("WGL-138 (계속)", True)) + cell(21, ev("14:00 팀 리뷰")+ev("WGL-138 종료", True)) + cell(22) + cell(23) + '</div>'
 '<div class="row" style="align-items:stretch">'
 + cell(24, ev("WGL-142 · 8/24~8/28", True)) + cell(25, ev("WGL-142 (계속)", True)) + cell(26, ev("WGL-142 (계속)", True)) + cell(27, ev("17:00 회고")+ev("스프린트 종료"))
 + cell(28, ev("v0.3 릴리스 예정")+ev("WGL-142 종료", True)) + cell(29) + cell(30) + '</div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1"><strong style="color:#71717a">자동 등록</strong> — 스프린트를 시작하면 막대가 생긴다. 닫으면 종료일이 실제 종료일로 갱신된다.</div>'
 '<div class="note" style="flex:1">실선 = 팀 일정 · 파선 = 이슈 마감. 레이어로 껐다 켤 수 있다.</div>'
 '<div class="note" style="flex:1"><strong style="color:#71717a">회사 일정 연동 없음</strong> — 자체 캘린더가 팀 일정의 정본이다.</div></div>', active="calendar")

screen("Cal2","cal","캘린더 — 일정 등록 · 이슈 연결",
 "팀 행사는 사람이 등록한다. 일정에 이슈·에픽을 걸면 양쪽에 상호 표시된다.",
 "«새 일정» 또는 일정 클릭", "R-120",
 cal_head()+
 '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">'
 '<div class="card" style="flex:1.3;padding:0;overflow:hidden">'
 '<div class="row" style="border-bottom:1px solid #e4e4e7;background:#f4f4f5">'
 + "".join('<div class="hint" style="flex:1;padding:7px 9px">%s</div>'%d for d in ["월","화","수","목","금"]) + '</div>'
 '<div class="row" style="align-items:stretch">'
 + cell(24, ev("WGL-142 · 8/24~8/28", True)) + cell(25, ev("WGL-142 (계속)", True)) + cell(26, ev("WGL-142 (계속)", True)) + cell(27, ev("17:00 회고")) + cell(28, ev("v0.3 릴리스")) + '</div></div>'
 '<div class="card" style="width:340px;flex:none;padding:13px">'
 '<div class="h2" style="margin-bottom:10px">새 일정</div>'
 '<div class="col" style="gap:9px">'
 '<div class="col" style="gap:4px"><div class="hint">제목</div><div class="in">배포 리허설</div></div>'
 '<div class="row" style="gap:7px"><div class="col" style="gap:4px;flex:1"><div class="hint">날짜</div><div class="in">8/26</div></div>'
 '<div class="col" style="gap:4px;flex:1"><div class="hint">시각</div><div class="in">15:00</div></div></div>'
 '<div class="col" style="gap:4px"><div class="hint">참석자</div><div class="in">홍길동, 김철수</div></div>'
 '<div class="col" style="gap:4px"><div class="hint">관련 이슈 · 에픽</div>'
 '<div class="row" style="gap:5px;flex-wrap:wrap"><div class="tag">WGL-142 ×</div><div class="tag">에픽 온보딩 개선 ×</div>'
 '<div class="btn2" style="padding:2px 7px">걸기</div></div></div>'
 '<div class="row" style="justify-content:flex-end;gap:6px"><div class="btn2">취소</div><div class="btn">만들기</div></div></div>'
 '<div class="hint" style="margin-top:9px">건 이슈의 상세에 «관련 일정»이 상호 표시된다</div></div></div>', active="calendar")

screen("Cal3","cal","캘린더 — 마감 레이어 · 드래그 변경",
 "이슈를 다른 날짜로 끌면 마감이 바뀐다. 이슈 한 장의 날짜 입력이 대체 경로다.",
 "«내 이슈 마감» 레이어를 켰을 때", "R-121",
 cal_head('<div class="row"><div class="btn2">월</div><div class="btn2" style="background:#f4f4f5">주</div><div class="hint" style="align-self:center;padding:0 5px">레이어</div><div class="tag">팀 일정</div><div class="tag" style="background:#f4f4f5;color:#27272a">내 이슈 기간</div><div class="hint" style="align-self:center">내 것만 ▾</div></div>')+
 '<div class="card" style="flex-grow:1;padding:0;overflow:hidden">'
 '<div class="row" style="border-bottom:1px solid #e4e4e7;background:#f4f4f5">'
 + "".join('<div class="hint" style="flex:1;padding:7px 9px">%s</div>'%d for d in ["8/19 월","8/20 화","8/21 수","8/22 목","8/23 금"]) + '</div>'
 '<div class="row" style="align-items:stretch;min-height:180px">'
 + cell("", ev("WGL-138 · 시작", True) + '<div class="row" style="gap:3px;margin-top:3px"><span style="width:9px;height:9px;border:1.5px solid #52525b;border-radius:50%"></span><span class="hint">마감 지남</span></div>')
 + cell("", ev("WGL-138 (계속)", True))
 + cell("", '<div style="margin-top:5px;border:1.5px dashed #52525b;border-radius:4px;padding:4px 6px;font-size:9px;background:#fafafa">WGL-138 종료 (끄는 중)</div>')
 + cell("", ev("WGL-142 · 시작", True)) + cell("", ev("14:00 팀 리뷰")+ev("WGL-142 (계속)", True)) + '</div></div>'
 '<div class="row" style="gap:12px"><div class="note" style="flex:1">끌어서 옮기면 마감이 바뀌고 <strong style="color:#71717a">활동 이력에 남는다</strong>.</div>'
 '<div class="note" style="flex:1">드래그 말고 <strong style="color:#71717a">이슈 한 장의 날짜 입력</strong>으로도 같은 변경이 된다 — 키보드 완주.</div>'
 '<div class="note" style="flex:1">지난 마감은 아이콘 + «마감 지남» 텍스트 이중 부호화.</div></div>', active="calendar")

# ═══ 프로젝트 설정 (11) + 조직 설정 (1) ═══
TABS_S = ["일반","상태","워크플로","이슈 타입","필드","화면 배치","보드","권한","알림","자동화","컴포넌트"]
def st_side(on):
    return '<div class="col" style="width:150px;flex:none;gap:1px">' + "".join('<div class="ri%s">%s</div>'%(" on" if t==on else "",t) for t in TABS_S) + '</div>'
def st(on, title, sub, body, right=""):
    return ('<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">프로젝트 설정</div>'
      '<div class="sub">이 프로젝트가 어떻게 굴러가는지의 정의 · 팀장 이상</div></div>'
      '<div class="row"><div class="btn2">되돌리기</div><div class="btn">저장</div></div></div>'
      '<div class="row" style="gap:12px;align-items:flex-start;flex-grow:1;min-height:0">' + st_side(on) +
      '<div class="col" style="flex-grow:1;gap:10px;min-width:0">'
      '<div class="col"><div class="h2">%s</div><div class="sub">%s</div></div>' % (title, sub) + body + '</div>' + right + '</div>')

screen("Set1","set","프로젝트 설정 — 일반","프로젝트 이름과 이슈 키 접두사. 새 프로젝트를 만들면 기본 상태 3개가 자동으로 선다.",
 "레일 «프로젝트 설정» › 일반", "R-12",
 st("일반","일반","프로젝트의 이름과 이슈 키 형식을 정합니다.",
  '<div class="card" style="padding:13px"><div class="col" style="gap:11px">'
  '<div class="col" style="gap:4px"><div class="hint">프로젝트 이름</div><div class="in">Waggle</div></div>'
  '<div class="col" style="gap:4px"><div class="hint">이슈 키 접두사</div><div class="in" style="width:160px">WGL</div>'
  '<div class="hint">이슈에 <span class="mono">WGL-142</span> 형식의 이름이 붙습니다 · 키는 재사용하지 않습니다</div></div>'
  '<div class="col" style="gap:4px"><div class="hint">설명</div><div class="in" style="height:auto;padding:9px">팀 컨텍스트가 흐르는 개발 플랫폼</div></div>'
  '<div style="border-top:1px dashed #e4e4e7;padding-top:11px"><div class="btn2">새 프로젝트</div>'
  '<div class="hint" style="margin-top:5px">만들면 <strong style="color:#71717a">기본 상태 3개(할 일·진행 중·완료)</strong>가 자동으로 섭니다 — 빈 보드가 아닙니다</div></div></div></div>'), active="settings")

screen("Set2","set","프로젝트 설정 — 상태","이슈가 놓일 자리를 정한다. 여기서 정한 것이 보드의 열이 된다.",
 "› 상태", "R-12",
 st("상태","상태","이슈가 놓일 자리를 정합니다. 여기서 정한 것이 보드의 열이 됩니다.",
  tbl(["36px","1.4fr","1fr","70px","1fr"],[["순서","이름","범주","이슈","작업"],
   ['<span class="hint">::</span>','할 일','할 일 ▾','8','<span class="hint">위로 · 아래로 · 삭제</span>'],
   ['<span class="hint">::</span>','진행 중','진행 중 ▾','4','<span class="hint">위로 · 아래로 · 삭제</span>'],
   ['<span class="hint">::</span>','<span style="border-bottom:1px solid #52525b">검토 중</span>','진행 중 ▾','0','<span class="hint">위로 · 아래로 · 삭제</span>'],
   ['<span class="hint">::</span>','완료','완료 ▾','12','<span class="hint">위로 · 아래로 · 삭제</span>']]) +
  '<div class="row" style="gap:8px"><div class="btn2" style="padding:4px 9px">상태 추가</div>'
  '<div class="hint" style="align-self:center">드래그 핸들(::)과 «위로/아래로» 메뉴 <strong style="color:#71717a">두 경로</strong></div></div>'
  '<div class="card" style="padding:12px;border:1.5px solid #52525b;background:#f4f4f5">'
  '<div class="hint" style="margin-bottom:5px">저장 시 영향</div>'
  '<div style="font-size:11px;color:#27272a">저장하면 보드의 열이 3 → 4개가 됩니다.</div></div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note"><strong style="color:#71717a">완료 범주가 최소 하나</strong> 있어야 저장된다 — 없으면 완료 판정이 불가능하다.</div>'
  '<div class="note">이슈가 남은 상태를 삭제하려 하면 <strong style="color:#71717a">이동 대상을 먼저</strong> 고르게 한다.</div>'
  '<div class="note">이름을 바꾸면 보드 · 이슈 한 장 · 리포트 축이 <strong style="color:#71717a">함께</strong> 바뀐다.</div></div>'), active="settings")

screen("Set3","set","프로젝트 설정 — 워크플로 (그래프)","어느 상태에서 어느 상태로 갈 수 있는지. 정의에 없는 전이는 선택지에 나타나지 않는다.",
 "› 워크플로", "R-13 · R-17",
 st("워크플로","워크플로","전이 규칙과 각 전이의 조건·검증·후처리를 정합니다.",
  '<div class="card" style="padding:13px"><div class="row" style="justify-content:space-between;margin-bottom:10px">'
  '<div class="hint">그래프</div><div class="row" style="gap:5px"><span style="width:11px;height:11px;border:1px solid #a1a1aa;border-radius:2px"></span><span class="hint">모든 상태 간 이동 허용</span></div></div>'
  '<div style="position:relative;height:190px">'
  + "".join('<div style="position:absolute;left:%dpx;top:%dpx;border:%s;border-radius:5px;padding:6px 11px;font-size:10px;background:%s">%s</div>'%(x,y,b,bg,t) for x,y,b,bg,t in [
    (0,74,"1.5px solid #52525b","#fff","할 일"),(150,74,"1.5px solid #52525b","#fff","진행 중"),
    (305,74,"2px solid #27272a","#f4f4f5","검토 중"),(460,74,"1.5px solid #52525b","#fff","완료")])
  + "".join('<div style="position:absolute;left:%dpx;top:78px;font-size:10px;color:#a1a1aa">──▶</div>'%x for x in [95,255,410])
  + '<div style="position:absolute;left:190px;top:132px;font-size:9px;color:#a1a1aa">◀── 되돌리기 (진행 중 ← 검토 중)</div>'
  + '<div style="position:absolute;left:0;top:150px" class="hint">드래그로 화살표 연결 · 아래 전이 표로도 같은 편집(키보드 완주)</div></div></div>'
  + tbl(["1fr","1fr","1fr","1fr"],[["출발","도착","이름","조건 · 검증 · 후처리"],
    ['할 일','진행 중','시작','<span class="hint">— · — · 담당을 실행자로</span>'],
    ['진행 중','검토 중','리뷰 요청','<span class="hint">담당 본인 · — · 워처 알림</span>'],
    ['검토 중','완료','승인','<span class="tag">팀장만</span> <span class="tag">검증 3</span> <span class="tag">후처리 2</span>'],
    ['검토 중','진행 중','되돌리기','<span class="hint">— · — · —</span>']]),
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note">기본값은 «모든 상태 간 이동 허용»이고, <strong style="color:#71717a">규칙을 하나라도 정의하면 화이트리스트</strong>로 전환된다.</div>'
  '<div class="note">어느 상태로도 갈 수 없는 <strong style="color:#71717a">고립 상태</strong>가 생기면 저장 전에 경고한다.</div></div>'), active="settings")

screen("Set4","set","프로젝트 설정 — 전이 상세 (조건·검증·후처리)",
 "조건은 «누가», 검증은 «무엇이 채워져야», 후처리는 «옮기면 무엇이 따라 일어나나».",
 "› 워크플로 → 전이 화살표 클릭", "R-14 · R-15 · R-16",
 st("워크플로","전이 · 검토 중 → 완료","조건 미충족은 선택지 비노출, 검증 미충족은 차단 + 사유 목록. 둘을 섞지 않습니다.",
  '<div class="row" style="gap:5px"><div class="tag" style="background:#f4f4f5;color:#27272a;border-color:#52525b">조건</div><div class="tag">검증</div><div class="tag">후처리</div></div>'
  '<div class="card" style="padding:13px"><div class="hint" style="margin-bottom:9px">조건 — 누가 이 전이를 실행할 수 있나</div>'
  '<div class="col" style="gap:7px">'
  '<div class="card" style="padding:9px;font-size:10px">역할 = 팀장 <span class="hint">— 팀원의 드롭다운에 «완료»가 나타나지 않는다</span> <span style="float:right" class="hint">×</span></div>'
  '<div class="btn2" style="justify-content:center;padding:5px">조건 추가</div>'
  '<div class="hint">조건 여럿은 AND로 결합된다 · 유형 — 역할 / 담당자 본인 / 보고자 본인</div></div></div>'
  '<div class="card" style="padding:13px"><div class="hint" style="margin-bottom:9px">검증 — 무엇이 채워져야 옮겨지나</div>'
  '<div class="col" style="gap:7px">'
  + "".join('<div class="card" style="padding:9px;font-size:10px">%s <span style="float:right" class="hint">×</span></div>'%x for x in ["담당 필수","하위태스크 전부 완료","완료 조건 대조"])
  + '<div class="btn2" style="justify-content:center;padding:5px">검증 추가</div>'
  '<div class="hint"><strong style="color:#71717a">완료 조건 대조는 이 체계의 한 종류</strong>다 — 별도 경로를 만들지 않는다</div></div></div>'
  '<div class="card" style="padding:13px"><div class="hint" style="margin-bottom:9px">후처리 — 옮기면 무엇이 따라 일어나나</div>'
  '<div class="col" style="gap:7px">'
  + "".join('<div class="card" style="padding:9px;font-size:10px">%s <span style="float:right" class="hint">×</span></div>'%x for x in ["완료 일시 기록","워처에게 알림 (알림 스킴 경유)"])
  + '<div class="btn2" style="justify-content:center;padding:5px">후처리 추가</div>'
  '<div class="hint"><strong style="color:#71717a">후처리가 실패하면 전이 자체가 롤백</strong>된다 — 부분 적용 금지</div></div></div>'), active="settings")

screen("Set5","set","프로젝트 설정 — 이슈 타입","타입은 늘어도 레벨은 안 는다. standard 또는 subtask 중 하나에 속한다.",
 "› 이슈 타입", "R-18",
 st("이슈 타입","이슈 타입","타입을 추가해도 계층은 3단 그대로입니다.",
  tbl(["50px","1fr","90px","70px","1fr"],[["아이콘","이름","레벨","사용","작업"],
   ['<span class="tag">S</span>','스토리','standard','24','<span class="hint">편집</span>'],
   ['<span class="tag">T</span>','태스크','standard','18','<span class="hint">편집</span>'],
   ['<span class="tag">B</span>','버그','standard','9','<span class="hint">편집</span>'],
   ['<span class="tag">·</span>','하위태스크','subtask','31','<span class="hint">편집</span>'],
   ['<span class="tag">?</span>','스파이크','standard ▾','0','<span class="hint">편집 · 비활성화</span>']]) +
  '<div class="btn2" style="width:90px;justify-content:center">타입 추가</div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note"><strong style="color:#71717a">레벨은 3단 고정</strong><br>에픽 → 스토리·태스크·버그 → 하위태스크.<br>새 레벨을 만들 수 없다.</div>'
  '<div class="note">추가하면 등록 선택지 · 화면 배치 탭 · 질의 조건에 <strong style="color:#71717a">동시에</strong> 나타난다.</div>'
  '<div class="note">비활성화하면 기존 이슈는 그대로 두고 <strong style="color:#71717a">신규 등록에서만</strong> 사라진다.</div>'
  '<div class="note">에픽 레벨에는 타입을 추가할 수 없다.</div></div>'), active="settings")

screen("Set6","set","프로젝트 설정 — 필드","커스텀 필드 9종 타입. 정의하면 이슈 한 장에 즉시 나타난다.",
 "› 필드", "R-19",
 st("필드","필드","팀이 직접 정의하는 필드입니다.",
  tbl(["1fr","90px","1fr","60px","1fr"],[["이름","타입","적용 타입","필수","작업"],
   ['재현 절차','여러 줄','버그','예','<span class="hint">편집 · 삭제</span>'],
   ['환경','텍스트','버그','아니오','<span class="hint">편집 · 삭제</span>'],
   ['심각도','선택','버그','예','<span class="hint">편집 · 삭제</span>'],
   ['리뷰어','사용자','스토리 · 태스크','아니오','<span class="hint">편집 · 삭제</span>'],
   ['설계 링크','URL','전체','아니오','<span class="hint">편집 · 삭제</span>']]) +
  '<div class="row" style="gap:8px"><div class="btn2" style="padding:4px 9px">필드 추가</div>'
  '<div class="hint" style="align-self:center">타입 9종 — 텍스트 · 여러 줄 · 숫자 · 선택 · 다중 선택 · 날짜 · 사용자 · 체크박스 · URL</div></div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note">필수로 지정하면 전이 검증에서 <strong style="color:#71717a">«필수 필드» 조건</strong>으로 걸 수 있다.</div>'
  '<div class="note">삭제하면 기존 값은 <strong style="color:#71717a">보존되되</strong> 입력 UI에서 사라진다. 그 사실이 경고된다.</div>'
  '<div class="note">정의 변경은 기록에 «구성 변경»으로 남는다.</div></div>'), active="settings")

screen("Set7","set","프로젝트 설정 — 화면 배치","타입마다 필드 순서·묶음이 다르다. 버그에는 재현 절차가 앞에 온다.",
 "› 화면 배치", "R-20",
 st("화면 배치","화면 배치","이슈 타입마다 어떤 필드를 어느 순서로 보일지 정합니다.",
  '<div class="row" style="gap:5px">' + "".join('<div class="tag" style="%s">%s</div>'%("background:#f4f4f5;color:#27272a;border-color:#52525b" if t=="버그" else "",t) for t in ["스토리","태스크","버그","하위태스크"]) + '</div>'
  '<div class="row" style="gap:11px;align-items:flex-start">'
  '<div class="card" style="flex:1;padding:12px"><div class="hint" style="margin-bottom:8px">필드 순서 · 버그</div>'
  '<div class="col" style="gap:5px">'
  + "".join('<div class="row" style="gap:7px;padding:6px 8px;border:1px solid #f4f4f5;border-radius:4px;font-size:10px"><span class="hint">::</span><div style="flex-grow:1">%s</div>%s<span class="hint">위/아래</span></div>'%(f,b) for f,b in [
    ("재현 절차",'<span class="tag">필수</span>'),("환경",""),("심각도",'<span class="tag">필수</span>'),("설명",""),("완료 조건",""),("첨부",""),("크기",'<span class="hint">숨김</span>')]) + '</div></div>'
  '<div class="card" style="flex:1;padding:12px"><div class="hint" style="margin-bottom:8px">미리보기</div>'
  '<div class="col" style="gap:7px;font-size:10px;color:#3f3f46">'
  '<div class="card" style="padding:8px"><div class="hint">재현 절차</div><div style="margin-top:3px">1. 설정 › 상태 …</div></div>'
  '<div class="card" style="padding:8px"><div class="hint">환경</div><div style="margin-top:3px">데스크탑 0.3.1</div></div>'
  '<div class="card" style="padding:8px"><div class="hint">심각도</div><div style="margin-top:3px">높음</div></div></div></div></div>',
  '<div class="col" style="width:230px;flex:none;gap:9px">'
  '<div class="note">드래그 정렬은 <strong style="color:#71717a">«위/아래로» 메뉴로도</strong> 가능하다 — 키보드 완주.</div>'
  '<div class="note">숨긴 필드는 렌더되지 않되 <strong style="color:#71717a">값은 보존</strong>된다.</div>'
  '<div class="note">필수 필드는 숨길 수 없다 — 시도하면 사유가 뜬다.</div></div>'), active="settings")

screen("Set8","set","프로젝트 설정 — 보드","스윔레인 기준 · WIP 상한 · 퀵필터 · 카드 표시 필드.",
 "› 보드", "R-21",
 st("보드","보드","보드의 구성을 정합니다. 바꾸면 보드에 즉시 반영됩니다.",
  '<div class="row" style="gap:11px;align-items:flex-start">'
  '<div class="col" style="flex:1;gap:10px">'
  '<div class="card" style="padding:12px"><div class="hint" style="margin-bottom:8px">기본 스윔레인</div>'
  '<div class="row" style="gap:5px">' + "".join('<div class="tag" style="%s">%s</div>'%("background:#f4f4f5;color:#27272a;border-color:#52525b" if t=="에픽" else "",t) for t in ["에픽","담당","우선순위","없음"]) + '</div></div>'
  '<div class="card" style="padding:12px"><div class="hint" style="margin-bottom:8px">WIP 상한 (상태별)</div>'
  '<div class="col" style="gap:6px;font-size:10px">'
  + "".join('<div class="row"><div style="width:70px">%s</div><div class="in" style="width:60px;height:26px">%s</div></div>'%(s,v) for s,v in [("할 일","—"),("진행 중","3"),("검토 중","2"),("완료","—")]) + '</div>'
  '<div class="hint" style="margin-top:6px">비우면 제한 없음 · 초과해도 <strong style="color:#71717a">막지 않고 경고만</strong></div></div></div>'
  '<div class="col" style="flex:1;gap:10px">'
  '<div class="card" style="padding:12px"><div class="hint" style="margin-bottom:8px">퀵필터</div>'
  '<div class="col" style="gap:5px;font-size:10px">'
  + "".join('<div class="row"><div style="flex-grow:1">%s</div><div class="hint">%s</div></div>'%(a,b) for a,b in [("내 것","기본 제공"),("마감 임박","저장 조건에서 승격"),("블로킹됨","저장 조건에서 승격")]) + '</div>'
  '<div class="btn2" style="margin-top:8px;padding:3px 8px">저장 조건에서 추가</div></div>'
  '<div class="card" style="padding:12px"><div class="hint" style="margin-bottom:8px">카드 표시 필드</div>'
  '<div class="row" style="gap:5px;flex-wrap:wrap">' + "".join('<div class="tag" style="%s">%s</div>'%("background:#f4f4f5;color:#27272a;border-color:#52525b" if c else "",t) for t,c in [
    ("키",1),("타입",1),("담당",1),("크기",1),("우선순위",1),("라벨",0),("마감",1),("에픽 칩",1),("컴포넌트",0)]) + '</div>'
  '<div class="card" style="padding:8px;margin-top:9px"><div class="k">WGL-142</div><div style="font-size:10px;margin:3px 0">로그인 착지 판정</div>'
  '<div class="row" style="gap:4px"><div class="tag">스토리</div><div class="tag">3</div><div class="tag">높음</div><div class="tag">홍</div></div></div>'
  '<div class="hint" style="margin-top:6px">미리보기 — 다 꺼도 제목과 키는 남는다</div></div></div></div>'), active="settings")

screen("Set9","set","프로젝트 설정 — 권한","역할 × 행위 격자. 우회 불가 행위에는 «허용» 체크박스 자체가 없다.",
 "› 권한", "R-22",
 st("권한","권한","역할마다 어떤 행위가 허용되는지 정합니다. 승인 파이프라인의 선행 평가자입니다.",
  tbl(["1.6fr","80px","80px","80px"],[["행위","관리자","팀장","팀원"],
   ['이슈 생성 · 편집','☑','☑','☑'],
   ['이슈 삭제','☑','☑','☐'],
   ['상태 전이','☑','☑','☑'],
   ['코멘트','☑','☑','☑'],
   ['스프린트 생성 · 닫기','☑','☑','☑'],
   ['프로젝트 설정 변경','☑ <span class="hint">잠김</span>','☑','☐'],
   ['팀 문서 승격 승인','☑','☑','☐'],
   ['<span style="color:#71717a">계획 승인</span>','<span class="hint">우회 불가</span>','<span class="hint">우회 불가</span>','<span class="hint">우회 불가</span>'],
   ['<span style="color:#71717a">되돌릴 수 없는 명령</span>','<span class="hint">우회 불가</span>','<span class="hint">우회 불가</span>','<span class="hint">우회 불가</span>'],
   ['<span style="color:#71717a">공유 상태 변경 (AI)</span>','<span class="hint">우회 불가</span>','<span class="hint">우회 불가</span>','<span class="hint">우회 불가</span>']]) +
  '<div class="btn2" style="width:130px;justify-content:center">기본값으로 되돌리기</div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note"><strong style="color:#71717a">«허용» 체크박스가 렌더되지 않는다</strong><br>우회 불가 행위 3종은 비활성이 아니라 <strong style="color:#71717a">부재</strong>다. 설정으로 열 수 없다.</div>'
  '<div class="note">끄면 그 역할의 화면에서 해당 <strong style="color:#71717a">버튼이 렌더되지 않는다</strong> — 비활성이 아니다.</div>'
  '<div class="note">마지막 관리자의 «설정 변경»은 끌 수 없다 — 잠금 방지.</div>'
  '<div class="note">순서는 <strong style="color:#71717a">스킴 → 승인</strong> 고정. 스킴에서 막히면 승인에 도달하지 않는다.</div></div>'), active="settings")

screen("Set10","set","프로젝트 설정 — 알림","이벤트 × 수신자 격자. 개인 설정은 이 안에서 줄이는 방향으로만 작동한다.",
 "› 알림", "R-23",
 st("알림","알림","어떤 이벤트가 누구에게 가는지 정합니다. 별도 발송 채널을 만들지 않습니다.",
  tbl(["1.4fr","70px","70px","70px","70px","70px"],[["이벤트","담당자","보고자","워처","멘션 대상","팀장"],
   ['이슈 생성','—','☑','—','—','☐'],
   ['상태 전이','☑','☑','☑','—','☐'],
   ['코멘트','☑','☐','☑','☑','☐'],
   ['담당 변경','☑','☑','☑','—','☐'],
   ['마감 임박','☑','☐','☐','—','☐'],
   ['문서 승격 요청','—','—','—','—','☑'],
   ['문서 승격 결과','☑ <span class="hint">작성자</span>','—','—','—','—'],
   ['실행 완료 · 되묻기','☑ <span class="hint">실행자</span>','—','—','—','—']]) +
  '<div class="hint">수신자 유형 — 담당자 · 보고자 · 워처 · 멘션 대상 · 팀장 · 역할 · 전원</div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note">개인이 끌 수는 있어도 <strong style="color:#71717a">스킴이 안 보낸 것을 켤 수는 없다</strong> — 개인 설정에 «스킴에서 제외됨»으로 표시된다.</div>'
  '<div class="note">한 사람이 여러 조건에 걸려도 알림은 <strong style="color:#71717a">1건으로 합쳐진다</strong>.</div>'
  '<div class="note">전이 후처리 알림도 이 스킴을 탄다 — 별도 경로가 없다.</div>'
  '<div class="note">모든 알림은 「홈」의 «나를 기다리는 것»으로 간다. <strong style="color:#71717a">이메일 발송 없음</strong>.</div></div>'), active="settings")

screen("Set11","set","프로젝트 설정 — 자동화","트리거 → 조건 → 액션. AI 초안은 비활성으로 생기고 사람이 켠다.",
 "› 자동화", "R-24 · R-25",
 st("자동화","자동화","규칙이 일으키는 행위도 승인 파이프라인을 그대로 지납니다.",
  '<div class="row" style="justify-content:space-between"><div class="row" style="gap:6px">'
  '<div class="btn2" style="padding:4px 9px">규칙 추가</div><div class="btn2" style="padding:4px 9px">자연어로 규칙 만들기</div></div>'
  '<div class="hint" style="align-self:center">3개 중 2개 활성</div></div>'
  + tbl(["1.4fr","1fr","1fr","70px","1fr"],[["이름","트리거","액션","상태","작업"],
   ['기한 임박 알림','마감 D-1','알림 · 우선순위 높임','<span class="tag">활성</span>','<span class="hint">이력 · 편집</span>'],
   ['버그 자동 배정','이슈 생성 · 타입=버그','담당 = 컴포넌트 기본 담당','<span class="tag">활성</span>','<span class="hint">이력 · 편집</span>'],
   ['완료 시 릴리스 담기','상태 전이 → 완료','포함 버전 = 진행 중 릴리스','<span class="tag" style="border-color:#52525b">초안 · 비활성</span>','<span class="hint">시험 실행 · 활성화</span>']]) +
  '<div class="card" style="padding:12px"><div class="row" style="justify-content:space-between;margin-bottom:9px">'
  '<div class="hint">규칙 «완료 시 릴리스 담기» — 시험 실행 결과</div><div class="hint">실제로 바꾸지 않음</div></div>'
  '<div style="font-size:10px;color:#3f3f46;margin-bottom:7px">영향받을 이슈 <strong>7건</strong></div>'
  '<div class="row" style="gap:5px;flex-wrap:wrap">' + "".join('<div class="tag">%s</div>'%x for x in ["WGL-142","WGL-129","WGL-120","+4건"]) + '</div>'
  '<div class="row" style="gap:6px;margin-top:10px"><div class="btn">활성화</div><div class="btn2">고치기</div></div></div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note">AI 초안은 <strong style="color:#71717a">비활성 상태로</strong> 생기고 사람이 켜야 돈다.</div>'
  '<div class="note">액션이 우회 불가 행위면 자동 실행되지 않고 <strong style="color:#71717a">승인 요청</strong>이 만들어진다.</div>'
  '<div class="note">규칙이 자기 트리거를 다시 발화시키면 <strong style="color:#71717a">루프가 감지되어 중단</strong>되고 사유가 이력에 남는다.</div>'
  '<div class="note">규칙 변경은 활동 이력에 «자동화 규칙 «이름»»이 주체로 남는다.</div></div>'), active="settings")

screen("Set12","set","프로젝트 설정 — 컴포넌트","프로젝트를 구획으로 나눈다. 기본 담당자는 담당이 비어 있을 때만 배정된다.",
 "› 컴포넌트", "R-26",
 st("컴포넌트","컴포넌트","프로젝트 내부 구획입니다. 질의·자동화 조건으로 쓸 수 있습니다.",
  tbl(["1fr","1.4fr","1fr","70px","1fr"],[["이름","설명","기본 담당","이슈","작업"],
   ['앱','데스크탑 클라이언트','홍길동','18','<span class="hint">편집 · 삭제</span>'],
   ['서버','API · 워커','김철수','24','<span class="hint">편집 · 삭제</span>'],
   ['인프라','배포 · 모니터링','—','6','<span class="hint">편집 · 삭제</span>']]) +
  '<div class="btn2" style="width:110px;justify-content:center">컴포넌트 추가</div>',
  '<div class="col" style="width:250px;flex:none;gap:9px">'
  '<div class="note">기본 담당은 <strong style="color:#71717a">담당이 비어 있을 때만</strong> 자동 배정된다 — 기존 담당을 덮어쓰지 않는다.</div>'
  '<div class="note">삭제하면 이슈의 값이 비워지고 활동 이력에 남는다.</div>'
  '<div class="note">리포트의 컴포넌트별 집계는 <strong style="color:#71717a">개인이 아니라 구획 단위</strong>다.</div></div>'), active="settings")

screen("Org1","set","조직 설정 — 공통 스킬 배포","관리자만. 스킬을 전원에게 배포한다. 여기 있는 것이 전부다.",
 "레일 «조직 설정» (관리자에게만 노출)", "R-98",
 '<div class="row" style="justify-content:space-between"><div class="col"><div class="h1">조직 설정</div>'
 '<div class="sub">전원이 쓸 수 있는 스킬을 배포합니다. 팀원은 실행만 하고 고치지 못합니다.</div></div><div class="hint">관리자만</div></div>'
 '<div class="col" style="gap:7px"><div class="row"><div class="h2">배포됨</div><div class="hint">2</div></div>'
 + tbl(["1fr","80px","70px","60px","70px"],[["이름","만든 사람","배포일","실행 수","작업"],
   ['기획서 초안','홍길동','8/10','24','<span class="hint">내리기</span>'],
   ['회고 정리','김철수','8/12','11','<span class="hint">내리기</span>']]) + '</div>'
 '<div class="col" style="gap:7px"><div class="row"><div class="h2">배포 후보</div><div class="hint">3</div></div>'
 + tbl(["1fr","80px","1.2fr"],[["이름","만든 사람","작업"],
   ['주간 보고','홍길동','<span class="hint">내용 보기</span> &nbsp; <span class="btn2" style="padding:2px 8px">전원에게 배포</span>'],
   ['리서치 요약','김철수','<span class="hint">내용 보기</span> &nbsp; <span class="btn2" style="padding:2px 8px">전원에게 배포</span>'],
   ['릴리스 노트','홍길동','<span class="hint">내용 보기</span> &nbsp; <span class="btn2" style="padding:2px 8px">전원에게 배포</span>']]) + '</div>'
 '<div class="row" style="gap:12px">'
 '<div class="note" style="flex:1"><strong style="color:#71717a">왜 관리자만인가</strong><br>문서는 읽히지만 스킬은 <strong style="color:#71717a">실행된다</strong>. 잘못된 절차가 전원에게 퍼지면 산출물이 전부 같은 방향으로 틀어진다.</div>'
 '<div class="note" style="flex:1"><strong style="color:#71717a">내려도 근거는 남는다</strong><br>배포를 내리면 목록에서 사라지되, 이미 그 스킬로 만든 산출물의 근거는 실행 이력에 그대로 있다.</div>'
 '<div class="note" style="flex:1"><strong style="color:#71717a">여기 없는 것</strong><br>AI 설정 · 모델 선택 · 계정 관리 · 설치 마법사. 전부 <strong style="color:#71717a">서버 구축 시점</strong>에 정해진다.</div></div>', active="org")

# ═══ canvas.json ═══
PAGES = [("in","들어오기"),("work","일"),("make","세션"),("know","지식"),("back","되돌아보기"),("cal","일정"),("set","설정")]
arts, byp = [], {}
for f,pg,t in SCREENS: byp.setdefault(pg,[]).append((f,t))
for pid,_ in PAGES:
    for i,(f,t) in enumerate(byp.get(pid,[])):
        arts.append({"file":f,"title":t,"page":pid,"x":(i%4)*2100,"y":(i//4)*1110,"w":W,"h":H})
# Main 필요
first = byp["in"][0][0]
P("Main.dc.html").write_text(P(first).read_text()); P(first).unlink()
for a in arts:
    if a["file"]==first: a["file"]="Main.dc.html"
P("canvas.json").write_text(json.dumps({
 "pages":[{"id":p,"name":n} for p,n in PAGES],
 "artboards":arts,
 "annotations":[
  {"id":"fixed","x":0,"y":-260,"w":520,"page":"in","text":"서버 구축 시점에 정해지는 것 — 앱 화면이 아니다\\n\\n· 서버 주소 (앱 배포 형상)\\n· 팀 (서버 1대 = 팀 1개)\\n· AI 엔드포인트 · 인증\\n· 용도별 모델 (코드 짓기 / 글 만들기)\\n· 계정과 역할 (관리자 / 팀장 / 팀원)\\n· 프로젝트 참여 (전원 자동)\\n\\n앱이 하는 일은 받은 계정으로 로그인해서 일하는 것뿐이다."},
  {"id":"level","x":0,"y":-260,"w":520,"page":"work","text":"레벨 3단 고정\\n\\n에픽\\n └ 스토리 · 태스크 · 버그   (등록 시 셋 중 선택)\\n    └ 하위태스크            (하위 등록 시 자동)\\n\\n타입은 늘어도 레벨은 안 는다.\\n에픽은 이슈 줄에 섞이지 않는다 — 스윔레인 머리로만.\\n\\n상태는 폐쇄 목록이 아니다 — 프로젝트가 소유한다."},
  {"id":"ctx","x":0,"y":-300,"w":520,"page":"make","text":"컨텍스트 단위는 에픽\\n\\n세션을 열면 그 에픽의\\n· 팀 문서 승인 스냅샷\\n· 하위 이슈 전부\\n· 이슈 코멘트\\n· 내 개인 문서\\n· 코드 인덱스 · 컨벤션\\n가 통째로 실린다. 복붙 0회.\\n\\n승인은 두 갈래뿐\\n· 자가승인 — 내 로컬에만 영향 (자리 스코프 자동화 가능)\\n· 팀장 승인 — 팀 문서 승격 하나뿐\\n\\n자동 승인 절대 불가: 계획 승인 · 되돌릴 수 없는 명령 · 파일 지우기 · 승격 확정 · 공유 상태 변경"},
  {"id":"snap","x":0,"y":-240,"w":520,"page":"know","text":"불변식\\n\\nAI가 읽는 것은 살아 있는 문서가 아니라 승인 시점의 스냅샷이다.\\n문서를 고쳐도 승인 전까지 AI의 근거는 바뀌지 않는다.\\n\\n열린 세션에는 «근거가 갱신됨» 배너가 뜨되 자동 교체하지 않는다 — 대화 중간에 근거가 바뀌면 앞뒤가 안 맞는다."},
  {"id":"rec","x":0,"y":-240,"w":520,"page":"back","text":"기록 불변식 둘\\n\\n1. 기록은 지워지지 않는다. 관리자도 못 고친다.\\n2. 기록에 실패하면 그 행위 자체가 실패한다.\\n\\n수정·삭제 컨트롤이 없는 것은 권한 문제가 아니라 경로 부재다.\\n\\n개인별 성과 집계 뷰를 제공하지 않는다 — 기록은 되짚기용이지 감시용이 아니다."},
  {"id":"cal","x":0,"y":-200,"w":520,"page":"cal","text":"자체 캘린더만\\n\\n회사 일정(M365) 연동 없이 진행한다.\\n자체 캘린더가 팀 일정의 정본이다.\\n\\n스프린트 시작·종료·계획·회고·릴리스 예정일이 자동 등록된다 — 사람이 옮겨 적지 않는다."},
  {"id":"set","x":0,"y":-260,"w":520,"page":"set","text":"모든 설정 탭의 공통 규칙\\n\\n저장은 «저장됐다»로 끝나지 않는다.\\n그 설정이 바꾸는 화면의 변화를 수용 기준이 지목한다.\\n\\n· 상태 추가 → 보드의 열이 즉시 늘어난다\\n· 전이 정의 → 상태 드롭다운 선택지가 바뀐다\\n· 필드 정의 → 이슈 한 장에 즉시 나타난다\\n· 권한 끄기 → 그 버튼이 렌더되지 않는다\\n\\n저장만 되고 안 읽히는 설정을 만들지 않는다."},
 ],
 "launch":{"view":"canvas","page":"in"}}, ensure_ascii=False, indent=2))
print("canvas:", len(arts), "artboards /", len(PAGES), "pages")
