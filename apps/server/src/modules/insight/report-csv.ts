/**
 * 지표 → **표** → CSV. DB 도 Nest 도 모른다(`report-csv.unit.ts` 가 함께 본다).
 *
 * 열은 **화면의 표와 같다**(`flow.tsx` — 남은 양 · 처리량 · 상태별 정체 · 스프린트 비교 · 에픽).
 * 파일을 연 사람이 화면에서 본 것과 같은 칸을 보아야 «내보내기»다.
 *
 * 예전에는 배열만 CSV 로 바꾸고 객체는 `JSON.stringify` 했다. 지표 응답은 전부 객체라
 * «.csv» 이름으로 JSON 한 줄이 나갔다 — 표 프로그램에서 열면 칸 하나였다.
 */

export type Cell = string | number | null | undefined
export interface Table { header: string[]; rows: Cell[][] }

/** 날짜 칸 — Prisma 는 `Date`, JSON 을 지난 것은 ISO 문자열이다. 화면과 같이 `YYYY-MM-DD` 로. */
function ymd(v: unknown): string {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)
  if (typeof v === 'string') return v.slice(0, 10)
  return ''
}

/** 지표 응답 하나를 화면의 표 모양으로. 모르는 종류는 칸 이름 그대로 편다. */
export function reportTable(data: any): Table {
  switch (data?.kind) {
    case 'burndown':
      return {
        header: ['일차', '날짜', '담긴 양', '남은 양'],
        rows: (data.points ?? []).map((p: any) => [p.day, p.date, p.scope, p.remaining]),
      }
    case 'throughput':
      return {
        header: ['날짜', '추가', '완료'],
        rows: (data.byDay ?? []).map((d: any) => [d.date, d.created, d.done]),
      }
    case 'cfd': {
      // 화면처럼 **나온 차례**대로 열을 세운다 — 상태 이름은 서버가 함께 준 `columns` 에서.
      const points: Array<{ date: string; counts: Record<string, number> }> = data.points ?? []
      const cols = [...new Set(points.flatMap((p) => Object.keys(p.counts ?? {})))]
      const names = new Map<string, string>((data.columns ?? []).map((c: any) => [c.id, c.name]))
      const nameOf = (id: string) => names.get(id) ?? (id === 'none' ? '상태 없음' : id)
      return {
        header: ['날짜', ...cols.map(nameOf)],
        rows: points.map((p) => [p.date, ...cols.map((c) => p.counts?.[c] ?? 0)]),
      }
    }
    case 'sprint':
      return {
        header: ['스프린트', '기간', '담긴 크기', '끝낸 크기', '끝낸 비율', '이슈'],
        rows: (data.sprints ?? []).map((s: any) => [
          s.name,
          `${ymd(s.startsOn) || '미정'} ~ ${ymd(s.endsOn) || '미정'}`,
          s.committed,
          s.done,
          // 담은 것이 0이면 «0%» 가 아니라 «없음» 이다 — 붙임표로 시작하는 칸은 수식 막기에 걸려 따옴표가 붙는다.
          s.rate === null || s.rate === undefined ? '없음' : `${s.rate}%`,
          `${s.doneCount} / ${s.issueCount}`,
        ]),
      }
    case 'epic':
      return {
        header: ['에픽', '진척', '잔여', '지연'],
        rows: (data.epics ?? []).map((e: any) => [
          e.title,
          // 하위가 없으면 0% 가 아니라 «하위 이슈 없음»(화면과 같다).
          e.progress ? `${e.progress.done}/${e.progress.total} (${e.progress.percent}%)` : '하위 이슈 없음',
          e.remaining ?? '없음',
          e.late ? '지연' : '',
        ]),
      }
    default:
      return genericTable(data)
  }
}

/** 화면에 표가 없는 종류(`control` · `version`) — 배열 칸이 있으면 그 줄들을, 없으면 값 칸 한 줄을. */
function genericTable(data: any): Table {
  const list = data && typeof data === 'object'
    ? Object.values(data).find((v): v is any[] => Array.isArray(v) && v.length > 0 && typeof v[0] === 'object')
    : undefined
  if (list) {
    const header = Object.keys(list[0])
    return { header, rows: list.map((row) => header.map((k) => scalar(row[k]))) }
  }
  const header = data && typeof data === 'object'
    ? Object.keys(data).filter((k) => k !== 'kind' && !Array.isArray(data[k]) && (data[k] === null || typeof data[k] !== 'object'))
    : []
  return { header, rows: header.length > 0 ? [header.map((k) => scalar(data[k]))] : [] }
}

function scalar(v: unknown): Cell {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number' || typeof v === 'string') return v
  if (v instanceof Date) return ymd(v)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  return JSON.stringify(v)
}

/**
 * 칸 하나 — RFC 4180. 쉼표·따옴표·줄바꿈이 든 칸은 따옴표로 묶고 안의 따옴표는 둘로.
 * 글자 칸이 `=`·`+`·`-`·`@` 로 시작하면 앞에 `'` 를 붙인다 — 표 프로그램이 이슈 제목을 수식으로 실행하지 않게.
 */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return ''
  let text = typeof v === 'number' ? String(v) : v
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** 표 → CSV 글. 머리줄이 첫 줄이고 줄 끝은 CRLF(표 프로그램이 기대하는 모양). 줄이 없어도 머리줄은 낸다. */
export function toCsv(table: Table): string {
  return [table.header, ...table.rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}
