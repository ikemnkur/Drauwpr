import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { BanDialog } from '../components/moderation/BanDialog'
import { moderationApi } from '../components/moderation/api'
import { ConfirmDialog } from '../components/Modal'
import { Button, Card, DataTable, LoadState, PageTitle, StatCard, StatusBadge, Tabs, type Column } from '../components/ui'
import { formatDateTime } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import type { BannedUser, FeedbackItem, ModerationOverview, ModerationReport, NotificationCategory, NotificationPriority, ReportStatus } from '../types/moderation'

type ReportFilter = 'all' | ReportStatus

const emptyNotice = { target: '', title: '', message: '', priority: 'info' as NotificationPriority, category: 'moderation' as NotificationCategory, actionUrl: '' }

export default function Moderation() {
  const state = useApi<ModerationOverview>('/moderation')
  const { reload } = state

  const [notes, setNotes] = useState<Record<number, string>>({})
  const [filter, setFilter] = useState<ReportFilter>('all')
  const [banReport, setBanReport] = useState<ModerationReport | null>(null)
  const [unbanTarget, setUnbanTarget] = useState<BannedUser | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<FeedbackItem | null>(null)
  const [notice, setNotice] = useState(emptyNotice)

  const [updateReport, updating] = useAction(moderationApi.updateReport, 'Report updated.')
  const [banUser] = useAction(moderationApi.banUser, 'User banned.')
  const [unbanUser] = useAction(moderationApi.unbanUser, 'User unbanned.')
  const [archiveFeedback] = useAction(moderationApi.archiveFeedback, 'Feedback archived.')
  const [sendNotification, sending] = useAction(moderationApi.sendNotification, 'Notification sent.')

  const setStatus = async (report: ModerationReport, status: ReportStatus) => {
    const result = await updateReport(report.id, status, notes[report.id] ?? report.moderatorNote ?? '')
    if (result) {
      setNotes((current) => {
        const next = { ...current }
        delete next[report.id]
        return next
      })
      reload()
    }
  }

  const submitNotice = async (event: FormEvent) => {
    event.preventDefault()
    if (await sendNotification(notice)) setNotice(emptyNotice)
  }

  const reportColumns: Column<ModerationReport>[] = [
    { key: 'id', header: 'ID', render: (r) => `#${r.id}` },
    { key: 'reporter', header: 'Reporter', render: (r) => r.reporterUsername || r.reporterId || 'Unknown' },
    {
      key: 'target',
      header: 'Target',
      render: (r) => (
        <div>
          <div>{r.targetType === 'user' ? `${r.targetUsername || 'Unknown'} (${r.targetId})` : `${r.targetType}:${r.targetId}`}</div>
          {r.targetType === 'user' && r.targetId && (
            <Link className="text-xs text-accent-2 hover:underline" to={`/moderation/accounts?q=${encodeURIComponent(r.targetId)}`}>
              Open account
            </Link>
          )}
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (r) => <StatusBadge status={r.type} /> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'created', header: 'Reported', render: (r) => <span className="text-xs text-ink-2">{formatDateTime(r.created_at)}</span> },
    { key: 'description', header: 'Description', className: 'max-w-xs whitespace-pre-wrap', render: (r) => r.description || '—' },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => (
        <div className="min-w-56">
          <textarea
            aria-label={`Moderator note for report ${r.id}`}
            rows={3}
            className="w-full resize-y"
            value={notes[r.id] ?? r.moderatorNote ?? ''}
            onChange={(e) => setNotes((current) => ({ ...current, [r.id]: e.target.value }))}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={updating} onClick={() => setStatus(r, 'reviewed')}>
              Review
            </Button>
            <Button size="sm" disabled={updating} onClick={() => setStatus(r, 'resolved')}>
              Resolve
            </Button>
            <Button size="sm" variant="outline" disabled={updating} onClick={() => setStatus(r, 'dismissed')}>
              Dismiss
            </Button>
            {r.targetType === 'user' && r.targetId && (
              <Button size="sm" variant="danger" onClick={() => setBanReport(r)}>
                Ban user
              </Button>
            )}
          </div>
          {Boolean(r.targetIsBanned) && <div className="mt-2 text-xs text-bad">Banned{r.targetBanReason ? `: ${r.targetBanReason}` : ''}</div>}
        </div>
      ),
    },
  ]

  const bannedColumns: Column<BannedUser>[] = [
    { key: 'user', header: 'User', render: (u) => u.username || u.id },
    { key: 'email', header: 'Email', render: (u) => u.email || '—' },
    { key: 'reason', header: 'Reason', render: (u) => u.banReason || '—' },
    { key: 'date', header: 'Banned At', render: (u) => formatDateTime(u.banDate) },
    { key: 'duration', header: 'Duration', render: (u) => (u.banDuration ? `${u.banDuration} days` : 'Permanent') },
    {
      key: 'action',
      header: 'Action',
      render: (u) => (
        <Button size="sm" variant="outline" onClick={() => setUnbanTarget(u)}>
          Unban
        </Button>
      ),
    },
  ]

  const feedbackColumns: Column<FeedbackItem>[] = [
    { key: 'id', header: 'ID', render: (f) => `#${f.id}` },
    { key: 'from', header: 'From', render: (f) => f.username || 'Anonymous' },
    { key: 'title', header: 'Title', render: (f) => f.title || 'Untitled' },
    { key: 'type', header: 'Type', render: (f) => <StatusBadge status={f.feedbackType || 'other'} /> },
    { key: 'created', header: 'Sent', render: (f) => <span className="text-xs text-ink-2">{formatDateTime(f.created_at)}</span> },
    { key: 'message', header: 'Message', className: 'max-w-sm whitespace-pre-wrap', render: (f) => f.message || '—' },
    {
      key: 'contact',
      header: 'Contact / Action',
      render: (f) => (
        <div>
          <div>{f.contactInfo || '—'}</div>
          {(f.targetId || f.targetUsername) && (
            <div className="mt-1 text-xs text-ink-2">
              Target: {f.targetUsername || 'Unknown'}
              {f.targetId ? ` (${f.targetId})` : ''}
              {f.targetId && (
                <>
                  {' · '}
                  <Link className="text-accent-2 hover:underline" to={`/moderation/accounts?q=${encodeURIComponent(f.targetId)}`}>
                    Open account
                  </Link>
                </>
              )}
            </div>
          )}
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={() => setArchiveTarget(f)}>
              Archive
            </Button>
          </div>
        </div>
      ),
    },
  ]

  const visibleReports = useMemo(
    () => (state.data ? (filter === 'all' ? state.data.reports : state.data.reports.filter((r) => r.status === filter)) : []),
    [state.data, filter],
  )
  const countBy = (status: ReportStatus) => state.data?.reports.filter((r) => r.status === status).length ?? 0

  return (
    <>
      <PageTitle>🛡️ Moderation</PageTitle>
      <LoadState state={state}>
        {(data) => (
          <>
            <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Open Reports" value={data.stats.openReports} tone={data.stats.openReports ? 'warn' : 'neutral'} />
              <StatCard label="Feedback" value={data.stats.feedback} />
              <StatCard label="Banned Users" value={data.stats.bannedUsers} />
              <StatCard label="Admin Notice" value="Ready" tone="good" />
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <Card title="Send Admin Notification">
                <form onSubmit={submitNotice} className="grid gap-3 text-sm">
                  <input aria-label="User ID or username" placeholder="User ID or username" required value={notice.target} onChange={(e) => setNotice({ ...notice, target: e.target.value })} />
                  <input aria-label="Title" placeholder="Title" required value={notice.title} onChange={(e) => setNotice({ ...notice, title: e.target.value })} />
                  <textarea aria-label="Message" placeholder="Message" rows={4} required value={notice.message} onChange={(e) => setNotice({ ...notice, message: e.target.value })} />
                  <div className="grid grid-cols-2 gap-3">
                    <select aria-label="Priority" value={notice.priority} onChange={(e) => setNotice({ ...notice, priority: e.target.value as NotificationPriority })}>
                      <option value="info">Info</option>
                      <option value="success">Success</option>
                      <option value="warning">Warning</option>
                      <option value="error">Error</option>
                    </select>
                    <select aria-label="Category" value={notice.category} onChange={(e) => setNotice({ ...notice, category: e.target.value as NotificationCategory })}>
                      <option value="moderation">Moderation</option>
                      <option value="account">Account</option>
                      <option value="system">System</option>
                    </select>
                  </div>
                  <input aria-label="Optional action URL" placeholder="Optional action URL" value={notice.actionUrl} onChange={(e) => setNotice({ ...notice, actionUrl: e.target.value })} />
                  <div>
                    <Button type="submit" busy={sending}>
                      Send
                    </Button>
                  </div>
                </form>
              </Card>

              <Card title="Banned Users">
                <DataTable columns={bannedColumns} rows={data.bannedUsers} rowKey={(u) => u.id} empty="No banned users." />
              </Card>
            </div>

            <Card title="Formal Reports">
              <Tabs<ReportFilter>
                value={filter}
                onChange={setFilter}
                tabs={[
                  { value: 'all', label: `All (${data.reports.length})` },
                  { value: 'pending', label: `Pending (${countBy('pending')})` },
                  { value: 'reviewed', label: `Reviewed (${countBy('reviewed')})` },
                  { value: 'resolved', label: `Resolved (${countBy('resolved')})` },
                  { value: 'dismissed', label: `Dismissed (${countBy('dismissed')})` },
                ]}
              />
              <DataTable columns={reportColumns} rows={visibleReports} rowKey={(r) => r.id} empty="No reports found." />
            </Card>

            <Card title="Feedback & Abuse Tips">
              <DataTable columns={feedbackColumns} rows={data.feedback} rowKey={(f) => f.id} empty="No feedback found." />
            </Card>
          </>
        )}
      </LoadState>

      {banReport && (
        <BanDialog
          title={`Ban user ${banReport.targetUsername || banReport.targetId}`}
          defaultReason="Banned by admin moderation review"
          onClose={() => setBanReport(null)}
          onSubmit={async (reason, durationDays) => {
            const result = await banUser(banReport.targetId, reason, durationDays, banReport.id)
            if (result) reload()
            return Boolean(result)
          }}
        />
      )}

      {unbanTarget && (
        <ConfirmDialog
          title="Unban user"
          message={`Lift the ban on ${unbanTarget.username || unbanTarget.id}? They will be notified.`}
          confirmLabel="Unban"
          onClose={() => setUnbanTarget(null)}
          onConfirm={async () => {
            if (await unbanUser(unbanTarget.id)) reload()
          }}
        />
      )}

      {archiveTarget && (
        <ConfirmDialog
          title="Archive feedback"
          message="Archive this feedback entry?"
          confirmLabel="Archive"
          danger
          onClose={() => setArchiveTarget(null)}
          onConfirm={async () => {
            if (await archiveFeedback(archiveTarget.id)) reload()
          }}
        />
      )}
    </>
  )
}
