import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ResultTable } from '../components/core/Cell'
import { Badge, Button, Card, LoadState, Pagination } from '../components/ui'
import { useApi } from '../lib/hooks'
import type { TableData } from '../types/core'

const PAGE_SIZES = [25, 50, 100, 250, 500]

export default function TableBrowser() {
  const { name = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const search = params.get('search') ?? ''
  const offset = Math.max(0, parseInt(params.get('offset') ?? '0', 10) || 0)
  const limit = PAGE_SIZES.includes(Number(params.get('limit'))) ? Number(params.get('limit')) : 50
  const [draft, setDraft] = useState(search)

  useEffect(() => setDraft(search), [search])

  const state = useApi<TableData>(`/db/table/${encodeURIComponent(name)}`, { search, limit, offset })

  const update = (next: Record<string, string | number>) => {
    const merged = new URLSearchParams(params)
    for (const [key, value] of Object.entries(next)) {
      if (value === '' || value === 0) merged.delete(key)
      else merged.set(key, String(value))
    }
    setParams(merged)
  }

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    update({ search: draft.trim(), offset: 0 })
  }

  return (
    <>
      <h1 className="mb-6 text-2xl font-bold">
        <Link to="/db" className="text-ink-2 hover:text-ink">
          Database
        </Link>{' '}
        <span className="text-ink-2">/</span> {name}
      </h1>
      <LoadState state={state}>
        {(data) => (
          <>
            <form onSubmit={submitSearch} className="mb-4 flex flex-wrap items-center gap-3">
              <input
                type="search"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Search all columns…"
                aria-label="Search all columns"
                className="w-64"
              />
              <Button type="submit" variant="outline">
                Search
              </Button>
              {search && (
                <Button type="button" variant="ghost" onClick={() => update({ search: '', offset: 0 })}>
                  Clear
                </Button>
              )}
              <label className="flex items-center gap-2 text-xs text-ink-2">
                Rows per page
                <select value={limit} onChange={(e) => update({ limit: Number(e.target.value), offset: 0 })}>
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-sm text-ink-2">
                {data.total.toLocaleString()} record(s) total
                {data.total > 0 && ` · showing ${(data.offset + 1).toLocaleString()}–${Math.min(data.offset + data.limit, data.total).toLocaleString()}`}
              </span>
            </form>

            <div className="mb-3 flex flex-wrap gap-2 text-xs text-ink-2">
              {data.columns.map((column) => (
                <span key={column.name} title={column.type} className="rounded border border-line px-2 py-0.5 font-mono">
                  {column.name} <span className="opacity-70">{column.type}</span>
                  {column.key && (
                    <>
                      {' '}
                      <Badge tone="accent">{column.key}</Badge>
                    </>
                  )}
                </span>
              ))}
            </div>

            <Card>
              <ResultTable columns={data.columns.map((c) => c.name)} rows={data.records} empty="No records" />
              <Pagination total={data.total} limit={data.limit} offset={data.offset} onChange={(next) => update({ offset: next })} />
            </Card>
          </>
        )}
      </LoadState>
    </>
  )
}
