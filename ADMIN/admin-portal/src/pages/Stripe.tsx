import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button, Card, DataTable, EmptyState, LoadState, PageTitle, StatCard, StatusBadge, type Column } from '../components/ui'
import { FilterChips, Mono, SearchSortBar, StatGrid, Sub } from '../components/payments/controls'
import { compare, formatMinor, includesTerm, num, short, timeOf, type SortDirection } from '../components/payments/utils'
import { api } from '../lib/api'
import { formatDateTime, formatNumber } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import type { StripePaymentRow, StripeResponse, StripeSyncResult, SubscriptionRow } from '../types/payments'

type PaymentSort = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc' | 'customer-asc'
type SubSort = 'date-desc' | 'date-asc' | 'user-asc' | 'plan-asc'

const PAYMENT_STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'processing', label: 'Pending' },
  { value: 'succeeded', label: 'Approved' },
  { value: 'canceled', label: 'Rejected' },
]

const SUBSCRIPTION_STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'incomplete', label: 'Hold' },
  { value: 'canceled', label: 'Canceled' },
]

const PAYMENT_SORTS: { value: PaymentSort; label: string }[] = [
  { value: 'date-desc', label: 'Date (Newest First)' },
  { value: 'date-asc', label: 'Date (Oldest First)' },
  { value: 'amount-desc', label: 'Amount (High to Low)' },
  { value: 'amount-asc', label: 'Amount (Low to High)' },
  { value: 'customer-asc', label: 'Customer (A-Z)' },
]

const SUB_SORTS: { value: SubSort; label: string }[] = [
  { value: 'date-desc', label: 'Period End (Latest First)' },
  { value: 'date-asc', label: 'Period End (Earliest First)' },
  { value: 'user-asc', label: 'User (A-Z)' },
  { value: 'plan-asc', label: 'Plan (A-Z)' },
]

const customerOf = (row: StripePaymentRow) => row.customerEmail || row.receiptEmail || '—'
const primaryIdOf = (row: StripePaymentRow) => row.stripeBalanceTransactionId || row.stripePaymentIntentId || row.stripeChargeId || row.stripeSourceId || '—'
const sourceOf = (row: StripePaymentRow) => row.stripeSourceId || row.stripeChargeId || '—'
const subUserOf = (row: SubscriptionRow) => row.username || row.user_id || '—'
const subPlanOf = (row: SubscriptionRow) => row.plan_name || row.plan_id || '—'

export default function Stripe() {
  const [params, setParams] = useSearchParams()
  const paymentStatus = params.get('paymentStatus') ?? ''
  const subscriptionStatus = params.get('subscriptionStatus') ?? ''
  const [paymentSearch, setPaymentSearch] = useState('')
  const [paymentSort, setPaymentSort] = useState<PaymentSort>('date-desc')
  const [subSearch, setSubSearch] = useState('')
  const [subSort, setSubSort] = useState<SubSort>('date-desc')

  const state = useApi<StripeResponse>('/review/stripe', { paymentStatus, subscriptionStatus })
  const [sync, syncing] = useAction(
    () => api.post<StripeSyncResult>('/review/stripe/sync'),
    (result) => `Stripe sync finished: ${result.scanned} records scanned.`,
  )

  const setFilter = (key: 'paymentStatus' | 'subscriptionStatus', value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  const runSync = async () => {
    const result = await sync()
    if (result?.ok) state.reload()
  }

  const payments = useMemo(() => {
    const [field, direction] = paymentSort.split('-') as [string, SortDirection]
    const filtered = (state.data?.payments ?? []).filter((row) =>
      includesTerm(paymentSearch, primaryIdOf(row), row.stripePaymentIntentId, row.stripeChargeId, customerOf(row), sourceOf(row), row.status),
    )
    return [...filtered].sort((a, b) => {
      switch (field) {
        case 'amount':
          return compare(num(a.amount), num(b.amount), direction)
        case 'customer':
          return compare(customerOf(a).toLowerCase(), customerOf(b).toLowerCase(), direction)
        default:
          return compare(timeOf(a.stripeCreatedAt || a.created_at), timeOf(b.stripeCreatedAt || b.created_at), direction)
      }
    })
  }, [state.data, paymentSearch, paymentSort])

  const subscriptions = useMemo(() => {
    const [field, direction] = subSort.split('-') as [string, SortDirection]
    const filtered = (state.data?.subscriptions ?? []).filter((row) =>
      includesTerm(subSearch, row.stripe_subscription_id, subUserOf(row), subPlanOf(row), row.status),
    )
    return [...filtered].sort((a, b) => {
      switch (field) {
        case 'user':
          return compare(subUserOf(a).toLowerCase(), subUserOf(b).toLowerCase(), direction)
        case 'plan':
          return compare(subPlanOf(a).toLowerCase(), subPlanOf(b).toLowerCase(), direction)
        default:
          return compare(timeOf(a.current_period_end), timeOf(b.current_period_end), direction)
      }
    })
  }, [state.data, subSearch, subSort])

  const paymentColumns: Column<StripePaymentRow>[] = [
    {
      key: 'id',
      header: 'Stripe ID',
      render: (row) => (
        <>
          <Mono title={primaryIdOf(row)}>{short(primaryIdOf(row), 24)}</Mono>
          <Sub>{row.stripeObjectType || 'payment_intent'}</Sub>
        </>
      ),
    },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'customer', header: 'Customer', render: customerOf },
    {
      key: 'amount',
      header: 'Amount',
      className: 'tabular-nums',
      render: (row) => (
        <>
          {formatMinor(row.amount, row.currency)}
          <Sub>{String(row.currency || 'USD').toUpperCase()}</Sub>
        </>
      ),
    },
    { key: 'source', header: 'Source', render: (row) => <Mono title={sourceOf(row)}>{short(sourceOf(row), 24)}</Mono> },
    { key: 'net', header: 'Net', className: 'tabular-nums', render: (row) => (row.net != null ? formatMinor(row.net, row.currency) : '—') },
    {
      key: 'purchase',
      header: 'Purchase Row',
      render: (row) =>
        row.linkedPurchase ? (
          <Link to={`/review/purchases?status=${encodeURIComponent(row.linkedPurchase.status ?? '')}`} aria-label={`View purchases with status ${row.linkedPurchase.status}`}>
            <StatusBadge status={row.linkedPurchase.status} />
          </Link>
        ) : (
          <span className="text-ink-2">—</span>
        ),
    },
    { key: 'created', header: 'Created', className: 'text-xs text-ink-2', render: (row) => formatDateTime(row.stripeCreatedAt || row.created_at) },
  ]

  const subscriptionColumns: Column<SubscriptionRow>[] = [
    { key: 'sub', header: 'Subscription', render: (row) => <Mono title={row.stripe_subscription_id ?? undefined}>{short(row.stripe_subscription_id, 24) || '—'}</Mono> },
    { key: 'user', header: 'User', render: subUserOf },
    { key: 'plan', header: 'Plan', render: subPlanOf },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'end', header: 'Period End', className: 'text-xs text-ink-2', render: (row) => formatDateTime(row.current_period_end) },
  ]

  return (
    <>
      <PageTitle>💳 Stripe Data Reference</PageTitle>
      <p className="-mt-3 mb-5 text-sm text-ink-2">
        View Stripe payment intents and subscriptions pulled from the Stripe API. For payment approval/review, see the{' '}
        <Link to="/review/purchases" className="text-accent underline">
          Purchases
        </Link>{' '}
        page.
      </p>
      <LoadState state={state}>
        {(data) => (
          <>
            <StatGrid>
              <StatCard label="Stripe Payments" value={formatNumber(data.paymentCounts.total)} sub="Tracked payment intents" />
              <StatCard label="Payment Queue" value={formatNumber(data.paymentCounts.pending)} sub="Pending or processing" tone="warn" />
              <StatCard label="Active Subs" value={formatNumber(data.subscriptionCounts.active)} sub="Current active subscriptions" tone="good" />
              <StatCard label="Canceled Subs" value={formatNumber(data.subscriptionCounts.canceled)} sub="Canceled or canceling" tone="bad" />
            </StatGrid>

            <Card
              title="Stripe Payments"
              actions={
                <Button size="sm" busy={syncing} disabled={!data.stripeConfigured} title={data.stripeConfigured ? undefined : 'Stripe secret key is not configured'} onClick={runSync}>
                  Sync Stripe Now
                </Button>
              }
            >
              {!data.stripeConfigured && <p className="mb-3 text-xs text-warn">Stripe is not configured on the admin server (STRIPE_SECRET_KEY missing); sync is unavailable.</p>}
              <FilterChips label="Status" options={PAYMENT_STATUS_OPTIONS} value={paymentStatus} onChange={(value) => setFilter('paymentStatus', value)} />
              {!data.stripeTableExists ? (
                <p className="mt-3 text-sm text-ink-2">The Stripe tracking table is not available yet.</p>
              ) : (
                <>
                  <SearchSortBar
                    searchLabel="Search Stripe payments"
                    placeholder="Search by ID, customer, or source..."
                    search={paymentSearch}
                    onSearch={setPaymentSearch}
                    sort={paymentSort}
                    sortOptions={PAYMENT_SORTS}
                    onSort={setPaymentSort}
                  />
                  <div className="mt-3">
                    <DataTable columns={paymentColumns} rows={payments} rowKey={(row) => row.id} empty="No Stripe payments found" />
                  </div>
                </>
              )}
            </Card>

            <Card title="Stripe Subscriptions">
              <FilterChips label="Status" options={SUBSCRIPTION_STATUS_OPTIONS} value={subscriptionStatus} onChange={(value) => setFilter('subscriptionStatus', value)} />
              <SearchSortBar
                searchLabel="Search Stripe subscriptions"
                placeholder="Search by subscription ID, user, or plan..."
                search={subSearch}
                onSearch={setSubSearch}
                sort={subSort}
                sortOptions={SUB_SORTS}
                onSort={setSubSort}
              />
              <div className="mt-3">
                {data.subscriptions.length === 0 && !subscriptionStatus ? (
                  <EmptyState>No subscriptions found yet</EmptyState>
                ) : (
                  <DataTable columns={subscriptionColumns} rows={subscriptions} rowKey={(row) => row.id} empty="No subscriptions found" />
                )}
              </div>
            </Card>
          </>
        )}
      </LoadState>
    </>
  )
}
