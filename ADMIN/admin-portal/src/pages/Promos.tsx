import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { formatDateTime, formatUsd, truncate } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import { ConfirmDialog } from '../components/Modal'
import { ReviewStatus } from '../components/review/ReviewStatus'
import { resolveAssetUrl } from '../components/review/assets'
import { Button, Card, DataTable, LoadState, PageTitle, StatCard, Tabs, type Column } from '../components/ui'
import type { ActionResult, PromoAction, PromoSubmission, PromosResponse } from '../types/review'

const FILTERS = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'hold', label: 'Hold' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
]

const ACTIONS: Record<PromoAction, { label: string; title: string; danger?: boolean }> = {
  approve: { label: 'Approve', title: 'Approve promo' },
  hold: { label: 'Hold', title: 'Put promo on hold' },
  reject: { label: 'Reject', title: 'Reject promo', danger: true },
}

function Preview({ row, assetBase }: { row: PromoSubmission; assetBase: string }) {
  const raw = row.assetPath || row.mediaUrl || ''
  if (!raw) return <span className="text-ink-2">No media</span>
  const src = resolveAssetUrl(raw, assetBase)
  if (!src) return <span className="text-bad">Unsupported link</span>
  if (row.mediaType === 'image') {
    return (
      <a href={src} target="_blank" rel="noopener noreferrer">
        <img
          src={src}
          alt={`Preview of ${row.title || 'promo'}`}
          referrerPolicy="no-referrer"
          className="h-20 w-20 rounded-lg border border-line object-cover"
        />
      </a>
    )
  }
  if (row.mediaType === 'audio') {
    return <audio controls src={src} className="max-w-56" />
  }
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
      Open link
    </a>
  )
}

export default function Promos() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') || 'pending'
  const state = useApi<PromosResponse>('/review/promos', { status })
  const [pending, setPending] = useState<{ row: PromoSubmission; action: PromoAction } | null>(null)
  const [run] = useAction(
    (id: string, action: PromoAction, adminNotes: string) =>
      api.post<ActionResult>(`/review/promos/${encodeURIComponent(id)}/${action}`, { adminNotes }),
    (result) => `Promo ${result.status ?? 'updated'}.`,
  )

  const columns = (assetBase: string): Column<PromoSubmission>[] => [
    {
      key: 'campaign',
      header: 'Campaign',
      render: (r) => (
        <>
          {r.title || '—'}
          <div className="mt-1 text-xs text-ink-2">{truncate(r.description, 140)}</div>
        </>
      ),
    },
    {
      key: 'user',
      header: 'User',
      render: (r) => (
        <>
          {r.username || r.email || '—'}
          <div className="text-xs text-ink-2">{r.contactEmail || '—'}</div>
        </>
      ),
    },
    { key: 'type', header: 'Type', render: (r) => r.submissionType || '—' },
    { key: 'media', header: 'Media', render: (r) => r.mediaType || '—' },
    { key: 'preview', header: 'Preview', render: (r) => <Preview row={r} assetBase={assetBase} /> },
    { key: 'target', header: 'Target Drop', render: (r) => r.targetPostId || '—' },
    { key: 'budget', header: 'Budget', render: (r) => formatUsd(r.budgetCredits ?? 0) },
    { key: 'status', header: 'Status', render: (r) => <ReviewStatus status={r.status} /> },
    { key: 'submitted', header: 'Submitted', className: 'whitespace-nowrap text-xs text-ink-2', render: (r) => formatDateTime(r.created_at) },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setPending({ row: r, action: 'approve' })}>
            Approve
          </Button>
          <Button variant="outline" size="sm" onClick={() => setPending({ row: r, action: 'hold' })}>
            Hold
          </Button>
          <Button variant="danger" size="sm" onClick={() => setPending({ row: r, action: 'reject' })}>
            Reject
          </Button>
        </div>
      ),
    },
  ]

  return (
    <>
      <PageTitle>📣 Ads & Promo Review</PageTitle>
      <LoadState state={state}>
        {(data) => (
          <>
            <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Total" value={data.counts.total} sub="All submissions" />
              <StatCard label="Pending" value={data.counts.pending} sub="Awaiting review" tone="warn" />
              <StatCard label="Approved" value={data.counts.approved} sub="Ready to run" tone="good" />
              <StatCard label="Rejected" value={data.counts.rejected} sub="Declined items" tone="bad" />
            </div>
            <Card title="Promo queue">
              <Tabs tabs={FILTERS} value={status} onChange={(value) => setParams(value === 'pending' ? {} : { status: value })} />
              <DataTable columns={columns(data.assetBase)} rows={data.rows} rowKey={(r) => r.id} empty="No promo submissions found." />
            </Card>
          </>
        )}
      </LoadState>
      {pending && (
        <ConfirmDialog
          title={`${ACTIONS[pending.action].title}: ${pending.row.title || pending.row.id}`}
          reasonLabel="Optional admin note"
          reasonRequired={false}
          confirmLabel={ACTIONS[pending.action].label}
          danger={ACTIONS[pending.action].danger}
          onConfirm={async (note) => {
            const result = await run(pending.row.id, pending.action, note)
            if (result) state.reload()
          }}
          onClose={() => setPending(null)}
        />
      )}
    </>
  )
}
