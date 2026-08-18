import { useState } from 'react'
import type {
  NotificationEvent,
  NotificationRule,
  Permission,
  PermissionScheme,
  UpdateNotificationScheme,
  UpdatePermissionScheme,
} from '@waggle/contracts'
import { Button } from '@/components/button'
import { cn } from '@/lib/cn'
import {
  ALL_NOTIFICATION_EVENTS,
  ALL_PERMISSIONS,
  ALL_ROLES,
  NOTIFICATION_EVENT_LABEL,
  PERMISSION_LABEL,
  RECIPIENT_TYPE_LABEL,
  ROLE_LABEL,
  useSchemes,
} from '@/lib/use-schemes'

type SubTab = 'permission' | 'notification'

/**
 * FR-36: 권한·알림 스킴 패널.
 *
 * 권한 스킴은 역할×권한 매트릭스(체크박스 그리드)로,
 * 알림 스킴은 이벤트→수신자 목록으로 관리한다.
 * 관리자만 접근한다 — admin.tsx 에서 권한 검사 후 렌더한다.
 */
export function SchemePanel() {
  const schemes = useSchemes()
  const [tab, setTab] = useState<SubTab>('permission')

  if (schemes.loading) {
    return <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 max-w-[74ch] text-body-sm text-ink-secondary">
        프로젝트의 권한과 알림 규칙을 관리합니다. 역할별 권한 매트릭스와 이벤트별 알림 수신자를 설정합니다.
      </p>

      {/* 서브 탭 */}
      <div className="flex items-center gap-0.5 border-b border-line">
        {([
          { id: 'permission' as const, label: '권한 스킴' },
          { id: 'notification' as const, label: '알림 스킴' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px cursor-pointer border-b-2 px-3.5 py-2.5 text-body-sm transition-colors',
              tab === t.id
                ? 'border-accent font-semibold text-ink'
                : 'border-transparent text-ink-secondary hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'permission' && (
        <PermissionSchemeEditor
          scheme={schemes.permissionScheme}
          onSave={schemes.updatePermissionScheme}
        />
      )}
      {tab === 'notification' && (
        <NotificationSchemeEditor
          scheme={schemes.notificationScheme}
          onSave={schemes.updateNotificationScheme}
        />
      )}

      {schemes.offline && (
        <p className="m-0 text-mono-sm text-ink-muted">서버에 연결할 수 없습니다. 나중에 다시 시도하세요.</p>
      )}
    </div>
  )
}

/**
 * 권한 스킴 에디터 — 역할×권한 체크박스 매트릭스.
 *
 * owner 역할은 모든 권한이 필수이므로 비활성화한다 — 권한 박탈 불가.
 */
function PermissionSchemeEditor({
  scheme,
  onSave,
}: {
  scheme: PermissionScheme
  onSave: (input: UpdatePermissionScheme) => Promise<void>
}) {
  const [matrix, setMatrix] = useState(scheme.rolePermissions)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  const toggle = (role: (typeof ALL_ROLES)[number], perm: Permission) => {
    setMatrix((prev) => {
      const current = prev[role]
      const next = current.includes(perm)
        ? current.filter((p) => p !== perm)
        : [...current, perm]
      return { ...prev, [role]: next }
    })
    setDirty(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      await onSave({ rolePermissions: matrix })
      setDirty(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="text-body-sm font-medium text-ink">역할 × 권한 매트릭스</span>
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          aria-disabled={!dirty || saving}
          onClick={() => void save()}
        >
          {saving ? '저장 중…' : '저장'}
        </Button>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[680px] overflow-hidden rounded-lg border border-line bg-line">
          {/* 헤더 행 */}
          <div className="grid grid-cols-[180px_1fr] bg-panel">
            <div className="px-3.5 py-2.5 text-label font-semibold uppercase tracking-[0.04em] text-ink-muted">
              권한
            </div>
            <div className="flex">
              {ALL_ROLES.map((role) => (
                <div
                  key={role}
                  className="flex-1 px-2 py-2.5 text-center text-label font-semibold text-ink-secondary"
                >
                  {ROLE_LABEL[role]}
                </div>
              ))}
            </div>
          </div>

          {/* 권한별 행 */}
          {ALL_PERMISSIONS.map((perm) => (
            <div key={perm} className="grid grid-cols-[180px_1fr] bg-panel">
              <div className="border-t border-line px-3.5 py-2.5 text-body-sm text-ink">
                {PERMISSION_LABEL[perm]}
              </div>
              <div className="flex border-t border-line">
                {ALL_ROLES.map((role) => {
                  const checked = matrix[role]?.includes(perm) ?? false
                  const locked = role === 'owner' // 소유자는 모든 권한 필수
                  return (
                    <div
                      key={role}
                      className="flex flex-1 items-center justify-center border-l border-line px-2 py-2.5"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        aria-label={`${ROLE_LABEL[role]} ${PERMISSION_LABEL[perm]}`}
                        onChange={() => toggle(role, perm)}
                        className="h-4 w-4 cursor-pointer accent-accent disabled:cursor-default"
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <p className="m-0 text-mono-sm text-ink-muted">
        소유자 역할은 모든 권한이 필수이므로 변경할 수 없습니다.
      </p>
    </div>
  )
}

/**
 * 알림 스킴 에디터 — 이벤트→수신자 매핑.
 *
 * 각 이벤트에 대해 수신자 종류를 선택하고, custom 수신자의 경우 사용자 ID를 입력한다.
 */
function NotificationSchemeEditor({
  scheme,
  onSave,
}: {
  scheme: { rules: NotificationRule[]; projectId: string }
  onSave: (input: UpdateNotificationScheme) => Promise<void>
}) {
  const [rules, setRules] = useState<NotificationRule[]>(scheme.rules)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  const addRule = () => {
    setRules([...rules, { event: 'item_created', recipientType: 'assignee', recipientId: null }])
    setDirty(true)
  }

  const updateRule = (index: number, patch: Partial<NotificationRule>) => {
    setRules((prev) =>
      prev.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    )
    setDirty(true)
  }

  const removeRule = (index: number) => {
    setRules((prev) => prev.filter((_, i) => i !== index))
    setDirty(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      await onSave({ rules })
      setDirty(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="text-body-sm font-medium text-ink">이벤트 → 수신자 매핑</span>
        <Button variant="outline" size="sm" onClick={addRule}>
          + 규칙 추가
        </Button>
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          aria-disabled={!dirty || saving}
          onClick={() => void save()}
        >
          {saving ? '저장 중…' : '저장'}
        </Button>
      </div>

      {rules.length === 0 ? (
        <p className="m-0 rounded-md border border-dashed border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
          알림 규칙이 없습니다. "+ 규칙 추가"로 만들어 보세요.
        </p>
      ) : (
        <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
          {/* 헤더 */}
          <div className="grid grid-cols-[200px_200px_1fr_auto] bg-panel px-3.5 py-2.5 text-label font-semibold uppercase tracking-[0.04em] text-ink-muted">
            <span>이벤트</span>
            <span>수신자 종류</span>
            <span>사용자 ID (custom)</span>
            <span />
          </div>

          {rules.map((rule, i) => (
            <div
              key={i}
              className="grid grid-cols-[200px_200px_1fr_auto] items-center bg-panel px-3.5 py-2"
            >
              <select
                aria-label="알림 이벤트"
                value={rule.event}
                onChange={(e) => updateRule(i, { event: e.target.value as NotificationEvent })}
                className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink focus:border-accent focus:outline-none"
              >
                {ALL_NOTIFICATION_EVENTS.map((ev) => (
                  <option key={ev} value={ev}>
                    {NOTIFICATION_EVENT_LABEL[ev]}
                  </option>
                ))}
              </select>

              <select
                aria-label="수신자 종류"
                value={rule.recipientType}
                onChange={(e) =>
                  updateRule(i, {
                    recipientType: e.target.value as NotificationRule['recipientType'],
                  })
                }
                className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink focus:border-accent focus:outline-none"
              >
                {(Object.keys(RECIPIENT_TYPE_LABEL) as Array<NotificationRule['recipientType']>).map(
                  (rt) => (
                    <option key={rt} value={rt}>
                      {RECIPIENT_TYPE_LABEL[rt]}
                    </option>
                  ),
                )}
              </select>

              <input
                aria-label="수신자 사용자 ID"
                value={rule.recipientId ?? ''}
                onChange={(e) => updateRule(i, { recipientId: e.target.value || null })}
                placeholder={rule.recipientType === 'custom' ? '사용자 ID' : 'custom 일 때만 사용'}
                disabled={rule.recipientType !== 'custom'}
                className="rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none disabled:opacity-50"
              />

              <button
                type="button"
                onClick={() => removeRule(i)}
                className="ml-2 cursor-pointer text-label text-ink-muted hover:text-danger"
              >
                삭제
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
