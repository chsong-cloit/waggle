import { dialog, expect, gotoSurface, test } from './fixtures.ts'

/**
 * 검색 (R-141 · R-142) — 상단 검색 상자(`src/components/search-box.tsx`) · «새 이슈» 의 비슷한 이슈(`src/screens/issues.tsx`).
 *
 * 출처 → 시험 (`docs-v2/06-screens/issues.md` «찾기 · 비슷한 이슈»)
 *  - R-141 «낱말이 떨어져 있어도 찾는다 · 설명에서 맞은 것은 어디서 맞았는지 보인다»   → 「검색 상자」 1
 *  - R-141 «전부 맞은 것이 없으면 일부 맞은 것을 내고 그렇다고 말한다»                 → 「검색 상자」 2
 *  - R-142 «제목을 쓰는 동안 비슷한 이슈가 보인다 — 막지 않는다 · 끝난 것도 보인다»      → 「새 이슈」 1 · 2
 *
 * 줄 세우기와 비슷함 판정 자체는 서버 시험이 본다(`search-rank.unit.ts` · `search.e2e.mjs`) — 여기는 화면이 그것을 말하는지만 본다.
 */

const box = (page: import('@playwright/test').Page) => page.getByRole('textbox', { name: '에픽, 이슈, 팀 문서, 스킬 검색' })

test.describe('검색 상자', () => {
  test('낱말이 떨어져 있어도 찾고, 설명에서 맞았으면 «설명 · …» 을 보인다 (R-141)', async ({ page, api, tag }) => {
    const word = `zq${tag}`
    const apart = await api.member.createIssue({ type: 'task', title: `${word} 오류가 나는 로그인` })
    await api.member.createIssue({ type: 'task', title: `${word} 로그인 화면 정리` })
    const inBody = await api.member.createIssue({ type: 'task', title: `${word} 결제 정리`, description: '사파리에서만 반올림이 다르다' })

    await gotoSurface(page, 'today')
    await box(page).fill(`${word} 로그인 오류`)
    // 붙어 있지 않아도 찾는다 — 그리고 한 낱말만 맞은 줄은 섞이지 않는다
    await expect(page.getByRole('button', { name: new RegExp(`${apart.key}.*오류가 나는 로그인`) })).toBeVisible()
    await expect(page.getByRole('button', { name: /로그인 화면 정리/ })).toHaveCount(0)

    await box(page).fill(`${word} 반올림`)
    const hit = page.getByRole('button', { name: new RegExp(inBody.key) })
    await expect(hit).toContainText('설명: ')
    await expect(hit).toContainText('반올림')
    // Enter 로 그 이슈가 열린다(키보드 완주)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`#/issue\\?key=${inBody.key}`))
  })

  test('전부 맞은 것이 없으면 일부 맞은 것을 내고 «낱말 일부만 맞은 것» 이라고 말한다 (R-141)', async ({ page, api, tag }) => {
    const word = `zq${tag}`
    const it = await api.member.createIssue({ type: 'task', title: `${word} 보드 열 순서` })
    await gotoSurface(page, 'today')
    await box(page).fill(`${word} 없는낱말${tag}`)
    await expect(page.getByRole('button', { name: new RegExp(it.key) })).toBeVisible()
    await expect(page.getByText('낱말 일부만 맞은 것')).toBeVisible()
  })
})

test.describe('새 이슈 — 비슷한 이슈', () => {
  test('제목을 쓰는 동안 비슷한 이슈가 보이고, 만들기는 막지 않는다 (R-142)', async ({ page, api, tag }) => {
    const word = `zq${tag}`
    const there = await api.member.createIssue({ type: 'bug', title: `${word} 환불 금액 계산` })
    await gotoSurface(page, 'issues')
    await page.getByRole('button', { name: '새 이슈', exact: true }).click()
    const dlg = dialog(page, '새 이슈')

    // 낱말 하나로는 뜨지 않는다 — 모든 이슈가 비슷해진다
    await dlg.getByLabel('제목', { exact: true }).fill(word)
    await expect(dlg.getByRole('region', { name: '비슷한 이슈' })).toHaveCount(0)

    await dlg.getByLabel('제목', { exact: true }).fill(`${word} 환불 금액 계산이 틀린다`)
    const similar = dlg.getByRole('region', { name: '비슷한 이슈' })
    await expect(similar).toContainText('비슷한 이슈가 있습니다. 같은 일이면 그 이슈를 여세요.')
    await expect(similar.getByRole('link', { name: `${word} 환불 금액 계산` })).toHaveAttribute('href', `#/issue?key=${there.key}`)
    await expect(similar).toContainText(there.key)

    // 막지 않는다 — 그대로 만들 수 있다
    await expect(dlg.getByRole('button', { name: '만들기' })).toBeEnabled()
    // 제목을 지우면 사라진다
    await dlg.getByLabel('제목', { exact: true }).fill('')
    await expect(similar).toHaveCount(0)
  })

  test('끝난 이슈도 보인다 — 상태를 글자로 말한다 (R-142)', async ({ page, api, tag }) => {
    const word = `zq${tag}`
    const fixed = await api.member.createIssue({ type: 'bug', title: `${word} 로그인 오류 문구` })
    // 정의된 길을 따라 «완료» 범주까지 옮긴다 — 상태 이름을 박지 않는다(A-13)
    const statuses: Array<{ id: string; name: string; category: string }> = await api.member.statuses()
    for (const category of ['doing', 'done']) {
      const now = await api.member.ok<{ version: number }>('GET', `/api/issues/${fixed.id}`)
      const ways = await api.member.ok<Array<{ to: string }>>('GET', `/api/issues/${fixed.id}/transitions`)
      const to = ways.find((w) => statuses.find((s) => s.id === w.to)?.category === category)
      if (to) await api.member.ok('POST', `/api/issues/${fixed.id}/transition`, { to: to.to, version: now.version })
    }
    const doneName = statuses.find((s) => s.category === 'done')!.name

    await gotoSurface(page, 'issues')
    await page.getByRole('button', { name: '새 이슈', exact: true }).click()
    const dlg = dialog(page, '새 이슈')
    await dlg.getByLabel('제목', { exact: true }).fill(`${word} 로그인 오류 문구가 또 틀렸다`)
    const line = dlg.getByRole('region', { name: '비슷한 이슈' }).getByRole('listitem').filter({ hasText: fixed.key })
    await expect(line).toContainText(doneName)
  })
})
