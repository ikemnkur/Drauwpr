import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button, Card, DataTable, LoadState, PageTitle, StatCard, StatusBadge, type Column } from '../components/ui'
import { ConfirmDialog } from '../components/Modal'
import { FilterChips, Mono, SearchSortBar, StatGrid } from '../components/payments/controls'
import { compare, dollars, includesTerm, normalizeDate, num, short, timeOf, upper, type SortDirection } from '../components/payments/utils'
import { api } from '../lib/api'
import { formatDateTime, formatNumber } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import type { ActionResult, RedeemRow, RedeemsResponse } from '../types/payments'

type RedeemAction = 'processing' | 'complete' | 'reject'
type SortKey = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'credits-desc' | 'credits-asc' | 'user-asc'

const STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'completed', label: 'Completed' },
]

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'date-desc', label: 'Date (Newest First)' },
  { value: 'date-asc', label: 'Date (Oldest First)' },
  { value: 'amount-desc', label: 'USD Amount (High to Low)' },
  { value: 'amount-asc', label: 'USD Amount (Low to High)' },
  { value: 'credits-desc', label: 'Credits (High to Low)' },
  { value: 'credits-asc', label: 'Credits (Low to High)' },
  { value: 'user-asc', label: 'User (A-Z)' },
]

const ACTION_COPY: Record<RedeemAction, { title: string; label: string; danger: boolean; success: string }> = {
  processing: { title: 'Mark redeem as processing', label: 'Mark Processing', danger: false, success: 'Redeem request marked as processing' },
  complete: { title: 'Mark redeem as paid', label: 'Mark Paid', danger: false, success: 'Redeem request marked as paid' },
  reject: { title: 'Reject & refund redeem request', label: 'Reject & Refund', danger: true, success: 'Redeem request rejected and credits returned' },
}

const userOf = (row: RedeemRow) => row.username || row.userId || '—'
const requestedAt = (row: RedeemRow) => row.created_at || row.date

export default function Redeems() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('date-desc')
  const [pending, setPending] = useState<{ row: RedeemRow; action: RedeemAction } | null>(null)

  const state = useApi<RedeemsResponse>('/review/redeems', { status })
  const [run] = useAction(
    (id: string, action: RedeemAction) => api.post<ActionResult>(`/review/redeem/${encodeURIComponent(id)}/${action}`),
    pending ? ACTION_COPY[pending.action].success : undefined,
  )

  const setStatus = (value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set('status', value)
    else next.delete('status')
    setParams(next)
  }

  const rows = useMemo(() => {
    const [field, direction] = sort.split('-') as [string, SortDirection]
    const filtered = (state.data?.redeems ?? []).filter((row) => includesTerm(search, row.id, userOf(row), row.chain, row.walletAddress, row.status))
    return [...filtered].sort((a, b) => {
      switch (field) {
        case 'amount':
          return compare(num(a.amountUSD), num(b.amountUSD), direction)
        case 'credits':
          return compare(num(a.credits), num(b.credits), direction)
        case 'user':
          return compare(userOf(a).toLowerCase(), userOf(b).toLowerCase(), direction)
        default:
          return compare(timeOf(requestedAt(a)), timeOf(requestedAt(b)), direction)
      }
    })
  }, [state.data, search, sort])

  const columns: Column<RedeemRow>[] = [
    { key: 'id', header: 'ID', render: (row) => <Mono>{row.id}</Mono> },
    { key: 'user', header: 'User', render: userOf },
    { key: 'chain', header: 'Chain', render: (row) => upper(row.chain) || '—' },
    { key: 'credits', header: 'Credits', className: 'text-right tabular-nums', render: (row) => formatNumber(num(row.credits)) },
    { key: 'usd', header: 'USD', className: 'tabular-nums', render: (row) => dollars(row.amountUSD) },
    { key: 'wallet', header: 'Wallet', render: (row) => <Mono title={row.walletAddress ?? undefined}>{short(row.walletAddress, 18) || '—'}</Mono> },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'requested', header: 'Requested', className: 'text-xs text-ink-2', render: (row) => formatDateTime(normalizeDate(requestedAt(row))) },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" aria-label={`Mark redeem ${row.id} processing`} onClick={() => setPending({ row, action: 'processing' })}>
            Mark Processing
          </Button>
          <Button size="sm" aria-label={`Mark redeem ${row.id} paid`} onClick={() => setPending({ row, action: 'complete' })}>
            Mark Paid
          </Button>
          <Button size="sm" variant="danger" aria-label={`Reject and refund redeem ${row.id}`} onClick={() => setPending({ row, action: 'reject' })}>
            Reject &amp; Refund
          </Button>
        </div>
      ),
    },
  ]

  return (
    <>
      <PageTitle>💸 Redeem Request Review</PageTitle>
      <LoadState state={state}>
        {(data) => (
          <>
            <StatGrid>
              <StatCard label="Total Requests" value={formatNumber(data.counts.total)} sub="All redemption requests" />
              <StatCard label="Pending" value={formatNumber(data.counts.pending)} sub="New payout requests" tone="warn" />
              <StatCard label="Processing" value={formatNumber(data.counts.processing)} sub="Marked for payout" tone="accent" />
              <StatCard label="Completed" value={formatNumber(data.counts.completed)} sub="Sent out successfully" tone="good" />
            </StatGrid>

            <Card title="Redeem Queue">
              <FilterChips label="Status" options={STATUS_OPTIONS} value={status} onChange={setStatus} />
              <SearchSortBar searchLabel="Search redeem requests" placeholder="Search by user, ID, or wallet address..." search={search} onSearch={setSearch} sort={sort} sortOptions={SORT_OPTIONS} onSort={setSort} />
              <div className="mt-3">
                <DataTable columns={columns} rows={rows} rowKey={(row) => row.id} empty="No redemption requests found" />
              </div>
              <p className="mt-3 text-xs text-ink-2">Showing the 100 most recently updated requests matching the filter; search and sort apply to those rows.</p>
            </Card>
          </>
        )}
      </LoadState>

      {pending && (
        <ConfirmDialog
          title={ACTION_COPY[pending.action].title}
          danger={ACTION_COPY[pending.action].danger}
          confirmLabel={ACTION_COPY[pending.action].label}
          message={
            <>
              <p>
                Proceed with <strong>{pending.action}</strong> for redeem request <Mono>{pending.row.id}</Mono> ({userOf(pending.row)}, {formatNumber(num(pending.row.credits))} credits ={' '}
                {dollars(pending.row.amountUSD)} in {upper(pending.row.chain)})?
              </p>
              {pending.action === 'reject' && (
                <p className="mt-2">
                  The {formatNumber(num(pending.row.credits))} credits will be returned to the user&apos;s balance and a wallet adjustment will be recorded. Rejecting a request more than once returns the credits
                  again, so only reject each request once.
                </p>
              )}
              {pending.action === 'complete' && <p className="mt-2">Only mark as paid after the payout has been sent to {short(pending.row.walletAddress, 18) || 'the wallet'}.</p>}
            </>
          }
          onClose={() => setPending(null)}
          onConfirm={async () => {
            const result = await run(pending.row.id, pending.action)
            if (result?.ok) state.reload()
          }}
        />
      )}
    </>
  )
}
