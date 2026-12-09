import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ResultTable } from '../components/core/Cell'
import { Button, Card, DataTable, LoadState, PageTitle, StatCard, type Column } from '../components/ui'
import { api } from '../lib/api'
import { useApi } from '../lib/hooks'
import { formatNumber } from '../lib/format'
import type { DbOverviewResponse, DbTableSummary, QueryResult } from '../types/core'

const columns: Column<DbTableSummary>[] = [
  {
    key: 'name',
    header: 'Name',
    render: (t) => (
      <Link to={`/db/table/${encodeURIComponent(t.name)}`} className="text-accent hover:underline">
        {t.name}
      </Link>
    ),
  },
  { key: 'rows', header: 'Rows', render: (t) => formatNumber(t.rows) },
  { key: 'size', header: 'Size', render: (t) => (t.sizeMb === null ? '—' : `${t.sizeMb} MB`) },
  { key: 'engine', header: 'Engine', render: (t) => t.engine || '—' },
]

function QueryRunner() {
  const [sql, setSql] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<QueryResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async () => {
    const query = sql.trim()
    if (!query) return
    setBusy(true)
    setError(null)
    try {
      setResult(await api.post<QueryResult>('/db/query', { query }))
    } catch (err) {
      setResult(null)
      setError(err instanceof Error ? err.message : 'Query failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Run query (read-only)">
      <label htmlFor="sql-input" className="sr-only">
        SQL query
      </label>
      <textarea
        id="sql-input"
        rows={4}
        value={sql}
        onChange={(e) => setSql(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            void run()
          }
        }}
        placeholder="SELECT * FROM users LIMIT 10"
        spellCheck={false}
        className="w-full resize-y font-mono"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button onClick={() => void run()} busy={busy} disabled={!sql.trim()}>
          Execute
        </Button>
        <span className="text-xs text-ink-2">Ctrl/⌘ + Enter · a single SELECT, SHOW, DESCRIBE or EXPLAIN SELECT statement</span>
      </div>
      <div className="mt-4" aria-live="polite">
        {error && (
          <div role="alert" className="text-sm text-bad">
            {error}
          </div>
        )}
        {result && result.results.length === 0 && <div className="text-sm text-ink-2">No results</div>}
        {result && result.results.length > 0 && (
          <>
            <div className="mb-2 text-xs text-ink-2">
              {result.rowCount.toLocaleString()} row(s)
              {result.truncated && ` · showing the first ${result.results.length.toLocaleString()}`}
            </div>
            <ResultTable columns={result.columns} rows={result.results} />
          </>
        )}
      </div>
    </Card>
  )
}

function Overview({ data }: { data: DbOverviewResponse }) {
  const [filter, setFilter] = useState('')
  const tables = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return needle ? data.tables.filter((t) => t.name.toLowerCase().includes(needle)) : data.tables
  }, [data.tables, filter])

  return (
    <>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard label="Size" value={`${formatNumber(data.databaseSize)} MB`} />
        <StatCard label="Tables" value={formatNumber(data.totalTables)} />
        <StatCard label="Connections" value={data.activeConnections === null ? '—' : formatNumber(data.activeConnections)} />
      </div>
      <Card
        title={`Tables in ${data.database}`}
        actions={<input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter tables…" aria-label="Filter tables" className="w-48" />}
      >
        <DataTable columns={columns} rows={tables} rowKey={(t) => t.name} empty="No matching tables." />
      </Card>
    </>
  )
}

export default function Database() {
  const state = useApi<DbOverviewResponse>('/db')

  return (
    <>
      <PageTitle>Database manager</PageTitle>
      <LoadState state={state}>{(data) => <Overview data={data} />}</LoadState>
      <QueryRunner />
    </>
  )
}
