#!/usr/bin/env node
/**
 * 첨부를 DB 밖으로 옮긴다 — `data` 열의 내용을 파일로 쓰고 `sha256` 을 채운다.
 *
 * 왜 SQL 마이그레이션이 아닌가
 * ───────────────────────────
 * SQL 은 파일을 쓸 수 없다. 그래서 열을 만드는 일(마이그레이션)과 내용을 옮기는 일(이 스크립트)을
 * 나눴다. 나눠 두면 **옮기는 동안에도 내려받기가 된다** — 서비스는 `sha256` 이 있으면 파일에서,
 * 없으면 `data` 에서 읽으므로 멈추는 구간이 없다.
 *
 * 몇 번을 돌려도 안전하다. 이미 옮긴 행은 건너뛰고, 같은 내용은 같은 해시라 덮어써도 그대로다.
 *
 * 쓰기 (api 컨테이너 안에서 — 첨부 볼륨이 붙어 있는 곳이다):
 *   docker compose -f infra/compose/docker-compose.yml run --rm api node prisma/migrate-attachments.mjs
 *
 * 옵션:
 *   --dry     쓰지 않고 몇 건인지만 센다
 *   --purge   옮긴 뒤 `data` 를 비운다 (파일을 확인한 다음에만 — 되돌릴 수 없다)
 */

import { createHash } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PrismaClient } from '@prisma/client'

const ROOT = process.env.ATTACHMENT_DIR || '/data/attachments'
const DRY = process.argv.includes('--dry')
const PURGE = process.argv.includes('--purge')
const BATCH = 50

const prisma = new PrismaClient()

function pathFor(sha) {
  return join(ROOT, sha.slice(0, 2), sha)
}

async function exists(path) {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

async function main() {
  const total = await prisma.attachment.count({ where: { sha256: null, NOT: { data: null } } })
  console.log(`옮길 첨부 ${total}건 · 저장 위치 ${ROOT}${DRY ? ' · 세기만 합니다' : ''}`)
  if (total === 0 || DRY) {
    if (PURGE && !DRY) await purge()
    return
  }

  let moved = 0
  let bytes = 0
  for (;;) {
    // 한 번에 조금씩 읽는다 — 첨부는 건당 최대 10MB 라 전부 메모리에 올리면 터진다.
    const rows = await prisma.attachment.findMany({
      where: { sha256: null, NOT: { data: null } },
      select: { id: true, data: true, filename: true },
      take: BATCH,
    })
    if (rows.length === 0) break

    for (const row of rows) {
      const buf = Buffer.from(row.data)
      const sha = createHash('sha256').update(buf).digest('hex')
      const path = pathFor(sha)
      if (!(await exists(path))) {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, buf)
      }
      // **파일을 먼저 쓰고 그다음 DB 를 고친다.** 순서가 반대면 중간에 죽었을 때
      // 「해시는 있는데 파일이 없는」 행이 남는다 — 내려받기가 그 자리에서 깨진다.
      await prisma.attachment.update({ where: { id: row.id }, data: { sha256: sha } })
      moved += 1
      bytes += buf.length
    }
    process.stdout.write(`\r  ${moved}/${total}`)
  }
  process.stdout.write('\n')
  console.log(`옮겼습니다 — ${moved}건 · ${(bytes / 1024 / 1024).toFixed(1)}MB`)

  if (PURGE) await purge()
  else {
    console.log('\n`data` 열은 그대로 두었습니다. 파일이 잘 읽히는지 확인한 뒤에 비우세요:')
    console.log('  node prisma/migrate-attachments.mjs --purge')
  }
}

/** 파일이 실제로 있는 행만 비운다 — 없는 것을 비우면 그 첨부가 사라진다. */
async function purge() {
  const rows = await prisma.attachment.findMany({
    where: { NOT: [{ sha256: null }, { data: null }] },
    select: { id: true, sha256: true },
  })
  let cleared = 0
  let skipped = 0
  for (const row of rows) {
    if (!row.sha256 || !(await exists(pathFor(row.sha256)))) { skipped += 1; continue }
    await prisma.attachment.update({ where: { id: row.id }, data: { data: null } })
    cleared += 1
  }
  console.log(`DB 안의 내용을 비웠습니다 — ${cleared}건${skipped > 0 ? ` · 파일이 없어 건너뜀 ${skipped}건` : ''}`)
  if (skipped > 0) console.log('건너뛴 것은 파일이 없습니다. 먼저 옮기기를 다시 돌리세요.')
  console.log('\n비운 공간은 VACUUM FULL 전까지 파일 시스템으로 돌아오지 않습니다:')
  console.log('  docker compose -f infra/compose/docker-compose.db.yml exec postgres psql -U waggle -d waggle -c \'VACUUM FULL attachment;\'')
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
