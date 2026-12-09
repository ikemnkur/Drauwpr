import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, DataTable, LoadState, PageTitle, StatCard, StatusBadge, type Column } from '../components/ui'
import { FilterChips, Mono, StatGrid } from '../components/payments/controls'
import { CHAIN_COLORS, dollars, explorerUrl, includesTerm, num } from '../components/payments/utils'
import { formatDateTime, formatNumber, timeAgo } from '../lib/format'
import { useApi } from '../lib/hooks'
import type { CryptoResponse, CryptoRow } from '../types/payments'

const CHAIN_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'BTC', label: 'BTC' },
  { value: 'ETH', label: 'ETH' },
  { value: 'LTC', label: 'LTC' },
  { value: 'SOL', label: 'SOL' },
]

const STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'processing', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
  { value: 'no_purchase', label: 'No Purchase' },
]

function HashCell({ row }: { row: CryptoRow }) {
  if (!row.txHash) return <>—</>
  const text = row.txHash.length > 18 ? `${row.txHash.slice(0, 18)}…` : row.txHash
  const url = explorerUrl(row.chain, row.txHash)
  if (!url) return <Mono title={row.txHash}>{text}</Mono>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" title={`View ${row.chain} transaction ${row.txHash}`} className="font-mono text-xs text-accent hover:underline">
      {text}
    </a>
  )
}

export default function Crypto() {
  const [params, setParams] = useSearchParams()
  const chain = (params.get('chain') ?? '').toUpperCase()
  const status = params.get('status') ?? ''
  const [search, setSearch] = useState('')

  const state = useApi<CryptoResponse>('/review/crypto', { chain, status })

  const setFilter = (key: 'chain' | 'status', value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  const rows = useMemo(
    () => (state.data?.rows ?? []).filter((row) => includesTerm(search, row.username, row.txHash, row.fromAddress, row.toAddress, row.chain, row.status)),
    [state.data, search],
  )

  const columns: Column<CryptoRow>[] = [
    { key: 'chain', header: 'Chain', render: (row) => <span className="font-bold" style={{ color: CHAIN_COLORS[row.chain] }}>{row.chain}</span> },
    { key: 'hash', header: 'Tx Hash', render: (row) => <HashCell row={row} /> },
    { key: 'direction', header: 'Direction', render: (row) => <span className={`text-xs ${row.direction === 'inbound' ? 'text-good' : 'text-bad'}`}>{row.direction}</span> },
    { key: 'crypto', header: 'Amount (crypto)', className: 'font-mono text-xs tabular-nums', render: (row) => (row.amountCrypto != null ? num(row.amountCrypto).toFixed(6) : '—') },
    { key: 'usd', header: 'Amount USD', className: 'font-mono tabular-nums', render: (row) => (row.amountUSD != null ? dollars(row.amountUSD) : '—') },
    { key: 'user', header: 'User', render: (row) => row.username || '—' },
    { key: 'credits', header: 'Credits', className: 'font-mono tabular-nums', render: (row) => (row.credits != null ? formatNumber(num(row.credits)) : '—') },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'date', header: 'Date', className: 'text-xs text-ink-2', render: (row) => <span title={timeAgo(row.created_at)}>{formatDateTime(row.created_at)}</span> },
  ]

  return (
    <>
      <PageTitle>🪙 Crypto Blockchain Transactions</PageTitle>
      <p className="-mt-3 mb-5 text-sm text-ink-2">
        Raw data from the BTC_TX, ETH_TX, LTC_TX and SOL_TX tables, enriched with purchase records where available. For payment approval, see the{' '}
        <Link to="/review/purchases" className="text-accent underline">
          Purchases
        </Link>{' '}
        page.
      </p>
      <LoadState state={state}>
        {(data) => (
          <>
            <StatGrid>
              <StatCard label="Total TX" value={formatNumber(data.counts.total)} sub="Across all chains" />
              <StatCard label="Pending" value={formatNumber(data.counts.pending)} sub="Awaiting approval" tone="warn" />
              <StatCard label="Completed" value={formatNumber(data.counts.completed)} sub="Credits applied" tone="good" />
              <StatCard label="Unmatched" value={formatNumber(data.counts.noPurchase)} sub="No purchase record" />
            </StatGrid>

            <Card title="Blockchain TX Ledger">
              <div className="flex flex-col gap-2">
                <FilterChips label="Chain" options={CHAIN_OPTIONS} value={chain} onChange={(value) => setFilter('chain', value)} />
                <FilterChips label="Status" options={STATUS_OPTIONS} value={status} onChange={(value) => setFilter('status', value)} />
              </div>
              <div className="mt-3">
                <input
                  type="search"
                  aria-label="Search transactions"
                  placeholder="Search by user, tx hash, address..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full max-w-md"
                />
              </div>
              <div className="mt-3">
                <DataTable columns={columns} rows={rows} rowKey={(row) => `${row.chain}:${row.txHash ?? ''}:${row.direction}:${row.amountCrypto ?? ''}:${row.created_at ?? ''}`} empty="No transactions found" />
              </div>
              {data.counts.total > data.rows.length && (
                <p className="mt-3 text-xs text-ink-2">
                  Showing the newest {data.rows.length} of {formatNumber(data.counts.total)} transactions.
                </p>
              )}
            </Card>
          </>
        )}
      </LoadState>
    </>
  )
}
