import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, DataTable, LoadState, PageTitle, StatCard, StatusBadge, Button, type Column } from '../components/ui'
import { ConfirmDialog } from '../components/Modal'
import { FilterChips, Mono, SearchSortBar, StatGrid, Sub } from '../components/payments/controls'
import { compare, dollars, includesTerm, num, short, timeOf, upper, type SortDirection } from '../components/payments/utils'
import { api } from '../lib/api'
import { formatDateTime, formatNumber } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import type { ActionResult, PurchaseRow, PurchasesResponse } from '../types/payments'

type PurchaseAction = 'approve' | 'processing' | 'reject'
type SortKey = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'credits-desc' | 'credits-asc' | 'user-asc'

const STATUS_OPTIONS = [
  { value: '', label: 'All Status' },
  { value: 'processing', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
]

const METHOD_OPTIONS = [
  { value: '', label: 'All Methods' },
  { value: 'stripe', label: 'Stripe' },
  { value: 'btc', label: 'BTC' },
  { value: 'eth', label: 'ETH' },
  { value: 'ltc', label: 'LTC' },
  { value: 'sol', label: 'SOL' },
]

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'date-desc', label: 'Date (Newest First)' },
  { value: 'date-asc', label: 'Date (Oldest First)' },
  { value: 'amount-desc', label: 'Amount (High to Low)' },
  { value: 'amount-asc', label: 'Amount (Low to High)' },
  { value: 'credits-desc', label: 'Credits (High to Low)' },
  { value: 'credits-asc', label: 'Credits (Low to High)' },
  { value: 'user-asc', label: 'User (A-Z)' },
]

const ACTION_COPY: Record<PurchaseAction, { title: string; label: string; danger: boolean; success: string }> = {
  approve: { title: 'Approve purchase', label: 'Approve', danger: false, success: 'Purchase approved' },
  processing: { title: 'Put purchase on hold', label: 'Hold', danger: false, success: 'Purchase set to processing' },
  reject: { title: 'Reject purchase', label: 'Reject', danger: true, success: 'Purchase rejected' },
}

function userOf(row: PurchaseRow): string {
  return row.username || row.userId || '—'
}

function TransactionCell({ row }: { row: PurchaseRow }) {
  if (row.paymentMethod === 'stripe') {
    const id = row.stripeCheckoutSessionId || row.stripePaymentIntentId
    return (
      <>
        <Mono title={id ?? undefined}>{short(id, 24) || '—'}</Mono>
        <Sub>{row.stripeCheckoutSessionId ? 'checkout_session' : 'payment_intent'}</Sub>
      </>
    )
  }
  return (
    <>
      <Mono title={row.txHash ?? undefined}>{short(row.txHash, 20) || '—'}</Mono>
      <Sub>tx_hash</Sub>
    </>
  )
}

export default function Purchases() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const paymentMethod = params.get('paymentMethod') ?? ''
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('date-desc')
  const [pending, setPending] = useState<{ row: PurchaseRow; action: PurchaseAction } | null>(null)

  const state = useApi<PurchasesResponse>('/review/purchases', { status, paymentMethod })
  const [run] = useAction(
    (id: string, action: PurchaseAction) => api.post<ActionResult>(`/review/purchases/${encodeURIComponent(id)}/${action}`),
    pending ? ACTION_COPY[pending.action].success : undefined,
  )

  const setFilter = (key: 'status' | 'paymentMethod', value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  const rows = useMemo(() => {
    const [field, direction] = sort.split('-') as [string, SortDirection]
    const filtered = (state.data?.purchases ?? []).filter((row) =>
      includesTerm(search, row.id, userOf(row), row.paymentMethod, row.txHash, row.stripeCheckoutSessionId, row.stripePaymentIntentId, row.status),
    )
    return [...filtered].sort((a, b) => {
      switch (field) {
        case 'amount':
          return compare(num(a.amountPaid), num(b.amountPaid), direction)
        case 'credits':
          return compare(num(a.credits), num(b.credits), direction)
        case 'user':
          return compare(userOf(a).toLowerCase(), userOf(b).toLowerCase(), direction)
        default:
          return compare(timeOf(a.created_at), timeOf(b.created_at), direction)
      }
    })
  }, [state.data, search, sort])

  const columns: Column<PurchaseRow>[] = [
    { key: 'id', header: 'ID', render: (row) => <Mono>{row.id}</Mono> },
    { key: 'user', header: 'User', render: userOf },
    { key: 'method', header: 'Method', render: (row) => upper(row.paymentMethod) || '—' },
    { key: 'tx', header: 'Transaction ID', render: (row) => <TransactionCell row={row} /> },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'credits', header: 'Credits', className: 'text-right tabular-nums', render: (row) => formatNumber(num(row.credits)) },
    { key: 'usd', header: 'USD', className: 'tabular-nums', render: (row) => dollars(row.amountPaid) },
    { key: 'created', header: 'Created', className: 'text-xs text-ink-2', render: (row) => formatDateTime(row.created_at) },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" aria-label={`Approve purchase ${row.id}`} onClick={() => setPending({ row, action: 'approve' })}>
            Approve
          </Button>
          <Button size="sm" variant="outline" aria-label={`Hold purchase ${row.id}`} onClick={() => setPending({ row, action: 'processing' })}>
            Hold
          </Button>
          <Button size="sm" variant="danger" aria-label={`Reject purchase ${row.id}`} onClick={() => setPending({ row, action: 'reject' })}>
            Reject
          </Button>
        </div>
      ),
    },
  ]

  return (
    <>
      <PageTitle>💰 Credit Purchases Review</PageTitle>
      <LoadState state={state}>
        {(data) => (
          <>
            <StatGrid>
              <StatCard label="Total Purchases" value={formatNumber(data.counts.total)} sub="All payment methods" />
              <StatCard label="Pending" value={formatNumber(data.counts.pending)} sub="Awaiting approval" tone="warn" />
              <StatCard label="Completed" value={formatNumber(data.counts.completed)} sub="Credits applied" tone="good" />
              <StatCard label="Failed" value={formatNumber(data.counts.failed)} sub="Rejected or refunded" tone="bad" />
            </StatGrid>

            <Card title="All Credit Purchases">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <FilterChips label="Status" options={STATUS_OPTIONS} value={status} onChange={(value) => setFilter('status', value)} />
                <FilterChips label="Method" options={METHOD_OPTIONS} value={paymentMethod} onChange={(value) => setFilter('paymentMethod', value)} />
              </div>
              <SearchSortBar searchLabel="Search purchases" placeholder="Search by ID, user, or tx..." search={search} onSearch={setSearch} sort={sort} sortOptions={SORT_OPTIONS} onSort={setSort} />
              <div className="mt-3">
                <DataTable columns={columns} rows={rows} rowKey={(row) => row.id} empty="No purchases found" />
              </div>
              <p className="mt-3 text-xs text-ink-2">Showing the 100 most recent purchases matching the filters; search and sort apply to those rows.</p>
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
                Proceed with <strong>{pending.action}</strong> for purchase <Mono>{pending.row.id}</Mono> ({userOf(pending.row)}, {upper(pending.row.paymentMethod)},{' '}
                {formatNumber(num(pending.row.credits))} credits, {dollars(pending.row.amountPaid)})?
              </p>
              {pending.action === 'approve' && <p className="mt-2">The user will be credited {formatNumber(num(pending.row.credits))} credits and a wallet transaction will be recorded.</p>}
              {pending.action === 'reject' && <p className="mt-2">The purchase is marked as failed and the user is notified.</p>}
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
